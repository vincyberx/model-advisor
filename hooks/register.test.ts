import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { LEVELS, SCALE, configFolder, effortOn, isConfirmation, isItalian, parseAdvice, propose } from './register'

const OPUS_XHIGH = { model: 'claude-opus-5-5', effort: 'xhigh' } as const

type Options = {
  level?: number
  answer?: 'take' | 'alternative' | 'wider' | 'keep'
  surfaces?: string[]
  turns?: number
  context?: number
  model?: string
  switches?: Record<string, unknown>
  // The language Claude Code is set to, as its /config row holds it.
  language?: string
  // The classifier says the request corrects the work just done.
  correction?: boolean
  // The transcript, when a test needs its own.
  messages?: object[]
  // The system the engine runs on, and the variables it finds there.
  platform?: 'macos' | 'windows' | 'wsl' | 'linux'
  env?: Record<string, string>
  // No command can start, as `sh` and `mkdir -p` on Windows.
  noCommands?: boolean
}

// Nothing sits below the mod: these hooks play the engine.
function engine(on: On, options: Options) {
  const seen = {
    assessments: 0,
    text: '',
    context: [] as string[],
    log: '',
    prompt: '',
    system: '',
    questions: [] as string[],
    options: [] as string[][],
    steps: [] as { model: string; effort?: unknown; agentId?: string }[],
    subagentModel: undefined as string | undefined,
    lines: [] as string[],
    written: [] as string[],
    looked: [] as string[],
    ran: [] as string[][],
    status: undefined as string | undefined,
  }
  on('session.surfaces', () => ({ value: (options.surfaces ?? ['desktop']) as never }))
  on('session.turns', () => ({ value: options.turns ?? 0 }))
  on('clock.now', () => ({ value: 0 }))
  on('fs.exists', (_, e: any) => {
    const path = String(e.path ?? e)
    seen.looked.push(path)
    return { value: path.endsWith('.jsonl') ? seen.log !== '' : path.endsWith('switches.json') && !!options.switches }
  })
  on('fs.read', (_, e: any) => ({
    value: (String(e.path ?? e).endsWith('.jsonl') ? seen.log : JSON.stringify(options.switches ?? {})) as never,
  }))
  on('fs.write', (_, e: any) => {
    seen.written.push(String(e.path))
    if (String(e.path).endsWith('.jsonl')) seen.log = e.text
    return { value: undefined }
  })
  on('process.run', (_, e: any) => {
    seen.ran.push([...e.argv])
    if (options.noCommands) throw new Error(`spawn ${e.argv[0]} ENOENT`)
    return { value: { exitCode: 0, stdout: '', stderr: '' } as never }
  })
  on('session.info', () => ({ value: { platform: options.platform ?? 'macos' } as never }))
  on('env.get', (_, e: any) => ({ value: (options.env ?? { HOME: '/home/test' })[String(e.name)] }))
  on('config.list', () => ({
    value: (options.language ? [{ key: 'language', label: 'Language', kind: 'text', value: options.language }] : []) as never,
  }))
  on('session.id', () => ({ value: 'test-session' }))
  on('session.cwd', () => ({ value: '/project' }))
  on('session.messages', () => ({
    value: (options.messages ?? [{ role: 'assistant', text: 'I propose to implement phase 3: API and package.', toolUses: [] }]) as never,
  }))
  on('session.model', () => ({ value: options.model ?? 'claude-opus-5-5' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: options.context ?? 120_000, window: 1_000_000 }, rateLimits: [] } }))
  on('model.complete', (_, e: any) => {
    seen.assessments += 1
    seen.prompt = String(e.prompt)
    seen.system = String(e.system)
    return {
      value: {
        isAnswered: true,
        text: `{"profile": ${options.level ?? 3}, "reason": "routine with a clear scope", "ultracode": false, "correction": ${!!options.correction}}`,
        usage: { input_tokens: 1, output_tokens: 1 },
      } as never,
    }
  })
  // $.ui.ask goes through the AskUserQuestion dialog: here the fake user answers.
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e: any) => {
    const q = e.questions[0]
    seen.questions.push(q.question)
    const labels: string[] = q.options.map((o: { label: string }) => o.label)
    seen.options.push(labels)
    const look = {
      take: ['(recommended)', '(consigliato)'],
      alternative: ['(same model)', '(stesso modello)'],
      wider: ['for the whole session', 'per tutta la sessione'],
      keep: ['Keep ', 'Tieni '],
    }[options.answer ?? 'take']
    const picked = labels.find(l => look.some(x => l.includes(x))) ?? ''
    return { result: { questions: e.questions, answers: { [q.question]: picked } } as never }
  })
  on('prompt.compose', () => ({
    sections: [{ id: 'intro', text: 'You are powered by Opus 5.5.', scope: 'shared' as const }],
  }))
  on('attribution.text', (_, e) => ({ text: e.text }))
  on('prompt.section', (_, e) => ({ text: e.text }))
  on('ui.status', (_, e: any) => {
    seen.status = e.text
    return { value: undefined }
  })
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', (_, e: any) => {
    seen.lines.push(e.text)
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => {
    seen.text = e.text
    seen.context = [...(e.context ?? [])]
    return { text: e.text }
  })
  on('agent.spawn', (_, e) => {
    seen.subagentModel = e.model
    return { model: e.model ?? e.parentModel, agentId: 'agent-1' }
  })
  on('turn.step', async function* (_, e) {
    seen.steps.push({ model: e.model, effort: e.effort, agentId: e.agentId })
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: null, usage: null }
  })
  return seen
}

async function request($: any, text: string) {
  await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
}

async function step($: any, turnId: string, session: object = OPUS_XHIGH, agentId?: string) {
  const stream = $.turn.step({ turnId, index: 0, messageCount: 1, ...session, ...(agentId ? { agentId } : {}) })
  for await (const _ of stream) {
    // no chunks: the fake engine's answer is empty
  }
}

async function subagent($: any, fields: object = {}) {
  await $.agent.spawn({
    tool_use_id: 'tu-1',
    prompt: 'search the project files for where the logger is configured',
    description: 'Find the logger',
    subagentType: 'general-purpose',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-opus-5-5',
    background: false,
    fork: false,
    ...fields,
  })
}

test('recognises short confirmations and lets real requests through', () => {
  expect(isConfirmation('ok go ahead')).toBe(true)
  expect(isConfirmation('yes, do it all')).toBe(true)
  expect(isConfirmation('Ok, perfect, proceed!')).toBe(true)
  expect(isConfirmation('ok procedi')).toBe(true)
  expect(isConfirmation('Va bene, continua pure')).toBe(true)
  expect(isConfirmation("d'accordo, avanti")).toBe(true)
  expect(isConfirmation('va bene ma prima controlla i test')).toBe(false)
  expect(isConfirmation('where did we leave off?')).toBe(false)
  expect(isConfirmation('update and push the vualt')).toBe(false)
  expect(isConfirmation('ok close it all then update the notes with commit and push')).toBe(false)
})

test('reads the advice JSON even with text around it', () => {
  expect(parseAdvice('{"profile": 4, "reason": "needs judgment", "ultracode": true}')).toEqual({ level: 4, reason: 'needs judgment', ultracode: true })
  expect(parseAdvice('Here: {"level": 2, "reason": "x"} end')?.level).toBe(2)
  expect(parseAdvice('{"profilo": 5, "motivo": "serve giudizio", "ultracode": false}')).toEqual({ level: 5, reason: 'serve giudizio', ultracode: false })
  expect(parseAdvice('{"level": 9}')).toBe(null)
  expect(parseAdvice('nothing')).toBe(null)
})

test('mid-session it proposes only the effort, a different model only if stronger', () => {
  expect(propose(2, 'claude-opus-5-5', false)?.recommended).toEqual({
    model: 'claude-opus-5-5', effort: 'low', name: 'Opus 5.5 · low',
  })
  expect(propose(3, 'claude-sonnet-5-5', false)?.switchesModel).toBe(false)
  expect(propose(5, 'claude-sonnet-5-5', false)?.recommended.model).toBe('claude-opus-5-5')
  expect(propose(5, 'claude-sonnet-5-5', false)?.alternative?.name).toBe('Sonnet 5.5 · high')
  expect(propose(2, 'claude-opus-5-5', true)?.recommended.model).toBe('claude-haiku-5-5')
})

test('on the first request it applies model and effort and keeps them on confirmations', async ($, on) => {
  const seen = engine(on, { level: 4, turns: 0 })

  await request($, "update the notes with today's changes and push")
  await step($, 't1')
  expect(seen.questions.length).toBe(1)
  expect(seen.steps[0]).toEqual({ model: 'claude-sonnet-5-5', effort: 'high', agentId: undefined })

  await request($, 'ok go ahead')
  await step($, 't2')
  expect(seen.assessments).toBe(1)
  expect(seen.questions.length).toBe(1)
  expect(seen.steps[1]?.model).toBe('claude-sonnet-5-5')
})

test('mid-session it changes only the effort on the model in use, without asking', async ($, on) => {
  const seen = engine(on, { level: 2, turns: 5 })

  await request($, 'commit and push')
  await step($, 't1')
  expect(seen.questions.length).toBe(0)
  expect(seen.steps[0]).toEqual({ model: 'claude-opus-5-5', effort: 'low', agentId: undefined })
})

test('effort goes up at once and comes down only after two light requests', async ($, on) => {
  const options: Options = { level: 6, turns: 5 }
  const seen = engine(on, options)
  const OPUS_MEDIUM = { model: 'claude-opus-5-5', effort: 'medium' }

  await request($, 'why does the deploy fail at random?')
  await step($, 't1', OPUS_MEDIUM)
  expect(seen.steps[0]?.effort).toBe('high')

  options.level = 2
  await request($, 'and where is the log?')
  await step($, 't2', OPUS_MEDIUM)
  expect(seen.steps[1]?.effort).toBe('high')

  await request($, 'rename the log file')
  await step($, 't3', OPUS_MEDIUM)
  expect(seen.steps[2]?.effort).toBe('low')
  expect(seen.questions.length).toBe(0)
})

test('an opening greeting does not decide the model: the first real request does', async ($, on) => {
  const HAIKU_LOW = { model: 'claude-haiku-5-5', effort: 'low' }
  const options: Options = { level: 1, turns: 0, model: HAIKU_LOW.model }
  const seen = engine(on, options)

  await request($, 'hi')
  await step($, 't1', HAIKU_LOW)
  expect(seen.questions.length).toBe(0)
  expect(seen.steps[0]).toEqual({ ...HAIKU_LOW, agentId: undefined })

  options.turns = 1
  options.level = 6
  await request($, 'write the closed form of this recurrence and prove it')
  await step($, 't2', HAIKU_LOW)
  expect(seen.questions.length).toBe(1)
  expect(seen.questions[0]).toContain('I recommend Opus 5.5 · high')
  expect(seen.questions[0]).not.toContain('without the cache')
  expect(seen.steps[1]).toEqual({ model: 'claude-opus-5-5', effort: 'high', agentId: undefined })
})

test('with a short conversation, switching models is presented as cheap', async ($, on) => {
  const seen = engine(on, { level: 5, turns: 5, context: 10_000, model: 'claude-sonnet-5-5' })

  await request($, 'why does the live server keep going down?')
  await step($, 't1', { model: 'claude-sonnet-5-5', effort: 'medium' })
  expect(seen.questions[0]).toContain('switching now is cheap')
})

test('mid-session it proposes a stronger model, with the cost of the re-read', async ($, on) => {
  const seen = engine(on, { level: 6, turns: 5, model: 'claude-sonnet-5-5' })

  await request($, 'why does the live server keep going down?')
  await step($, 't1', { model: 'claude-sonnet-5-5', effort: 'medium' })
  expect(seen.questions[0]).toContain('needs a stronger model')
  expect(seen.questions[0]).toContain('120k tokens')
  expect(seen.steps[0]).toEqual({ model: 'claude-opus-5-5', effort: 'high', agentId: undefined })
})

test('the same proposal can stay on the model in use, with more effort', async ($, on) => {
  const seen = engine(on, { level: 6, turns: 5, answer: 'alternative', model: 'claude-sonnet-5-5' })

  await request($, 'why does the live server keep going down?')
  await step($, 't1', { model: 'claude-sonnet-5-5', effort: 'medium' })
  expect(seen.steps[0]).toEqual({ model: 'claude-sonnet-5-5', effort: 'high', agentId: undefined })
})

test('keeping the current level changes nothing', async ($, on) => {
  const seen = engine(on, { level: 2, answer: 'keep' })

  await request($, 'commit and push')
  await step($, 't1')
  expect(seen.questions.length).toBe(1)
  expect(seen.steps[0]).toEqual({ ...OPUS_XHIGH, agentId: undefined })
})

test('it asks nothing if the advice matches the level in use', async ($, on) => {
  const seen = engine(on, { level: 7 })

  await request($, 'redesign the architecture of the deployment pipeline')
  await step($, 't1')
  expect(seen.questions.length).toBe(0)
  expect(seen.steps[0]).toEqual({ ...OPUS_XHIGH, agentId: undefined })
})

test('if the session changes model with /model, that choice wins', async ($, on) => {
  const seen = engine(on, { level: 2 })

  await request($, 'commit and push')
  await step($, 't1')
  expect(seen.steps[0]?.model).toBe('claude-haiku-5-5')

  await request($, 'ok')
  await step($, 't2', { model: 'claude-fable-5-2', effort: 'high' })
  expect(seen.steps[1]).toEqual({ model: 'claude-fable-5-2', effort: 'high', agentId: undefined })
})

const COMPOSE = {
  model: 'claude-opus-5-5',
  promptModel: 'claude-opus-5-5',
  surfaces: ['desktop'],
  tools: [],
  outputStyle: null,
  traits: [],
} as const

test('with a model chosen by the mod, the model knows which model it is and signs with it', async ($, on) => {
  const seen = engine(on, { level: 3, turns: 0 })

  await request($, "update the notes with today's changes and push")
  expect(seen.context.at(-1)).toContain('runs on Sonnet 5.5 (ID claude-sonnet-5-5)')
  await step($, 't1')

  const section = await $.prompt.section({
    name: 'env_info_model',
    text: 'You are powered by the model named Opus 5.5. The exact model ID is claude-opus-5-5.',
  })
  expect(section.text).toBe('You are powered by the model named Sonnet 5.5. The exact model ID is claude-sonnet-5-5.')

  const signature = await $.attribution.text({
    kind: 'commit',
    text: 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>',
  })
  expect(signature.text).toBe('Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>')

  await request($, 'ok go ahead')
  expect(seen.context.length).toBe(0)
})

test("the main session's prompt teaches it to pick the subagents' model", async ($, on) => {
  engine(on, {})

  const r = await $.prompt.compose(COMPOSE)
  expect(r.sections.at(-1)?.id).toBe('model-advisor:orchestrate')
  const nobody = await $.prompt.compose({ ...COMPOSE, surfaces: [] })
  expect(nobody.sections.length).toBe(1)
})

test('generic subagents get model and effort without questions', async ($, on) => {
  const seen = engine(on, { level: 2 })

  await subagent($)
  expect(seen.subagentModel).toBe('claude-haiku-5-5')
  expect(seen.questions.length).toBe(0)
  expect(seen.lines.some(l => l.includes('«Find the logger» on Haiku 5.5 · medium, chosen by the mod'))).toBe(true)

  await step($, 't9', OPUS_XHIGH, 'agent-1')
  expect(seen.steps[0]).toEqual({ model: 'claude-opus-5-5', effort: 'medium', agentId: 'agent-1' })
})

test("if the session picks the subagent's model, the mod keeps it and adds the effort", async ($, on) => {
  const seen = engine(on, { level: 5 })

  await subagent($, { model: 'sonnet' })
  expect(seen.subagentModel).toBe('sonnet')
  expect(seen.lines.some(l => l.includes('Sonnet · high, model chosen by the session'))).toBe(true)
  await step($, 't9', OPUS_XHIGH, 'agent-1')
  expect(seen.steps[0]?.effort).toBe('high')
})

test('a subagent does not go above Opus high on its own, and types with their own model stay as they were', async ($, on) => {
  const seen = engine(on, { level: 7 })

  await subagent($)
  expect(seen.subagentModel).toBe('claude-opus-5-5')
  await step($, 't9', OPUS_XHIGH, 'agent-1')
  expect(seen.steps[0]?.effort).toBe('high')

  await subagent($, { subagentType: 'claude-code-guide' })
  expect(seen.assessments).toBe(1)
})

test('with nobody watching (claude -p) it neither assesses nor asks', async ($, on) => {
  const seen = engine(on, { surfaces: [] })

  await request($, 'update the notes and push')
  await step($, 't1')
  await subagent($)
  expect(seen.assessments).toBe(0)
  expect(seen.steps[0]).toEqual({ ...OPUS_XHIGH, agentId: undefined })
})

test('a request starting with ~ skips the advice', async ($, on) => {
  const seen = engine(on, {})

  await request($, '~ update the notes and push')
  await step($, 't1')
  expect(seen.assessments).toBe(0)
  expect(seen.text).toBe('update the notes and push')
})

test('turned off from the /mods panel it neither assesses, asks nor touches the steps', async ($, on) => {
  const seen = engine(on, { level: 2, switches: { 'model-advisor': false } })

  await request($, 'commit and push')
  await step($, 't1')
  await subagent($)
  expect(seen.assessments).toBe(0)
  expect(seen.questions.length).toBe(0)
  expect(seen.steps[0]).toEqual({ ...OPUS_XHIGH, agentId: undefined })
})

test('every decision ends up in the log, with level, reason and outcome', async ($, on) => {
  const options: Options = { level: 4, turns: 0 }
  const seen = engine(on, options)

  await request($, "update the notes with today's changes and push")
  await step($, 't1')
  await request($, 'ok go ahead')
  options.turns = 2
  options.level = 2
  await subagent($)

  const lines = seen.log.trim().split('\n').map(l => JSON.parse(l))
  expect(lines.length).toBe(3)
  expect(lines[0]).toMatchObject({
    kind: 'request',
    cwd: '/project',
    level: 4,
    reason: 'routine with a clear scope',
    outcome: 'question for Sonnet 5.5 · high: chose Sonnet 5.5 · high',
  })
  expect(lines[1]?.outcome).toBe('confirmation: level in use kept')
  expect(lines[2]).toMatchObject({ kind: 'subagent', level: 2, outcome: 'Haiku 5.5 · medium, chosen by the mod' })
})

test('the log lives in the Claude Code config folder', async ($, on) => {
  const seen = engine(on, { level: 3, turns: 0 })

  await request($, "update the notes with today's changes and push")
  expect(seen.written).toContain('/home/test/.claude/mods/model-advisor/test-session.jsonl')
  // Its folder is made as before, and no shell is asked where the config folder is.
  expect(seen.ran).toEqual([['mkdir', '-p', '/home/test/.claude/mods/model-advisor']])
})

test('CLAUDE_CONFIG_DIR, when set, is the config folder', async ($, on) => {
  const seen = engine(on, { level: 3, turns: 0, env: { HOME: '/home/test', CLAUDE_CONFIG_DIR: '/srv/claude' } })

  await request($, "update the notes with today's changes and push")
  expect(seen.looked).toContain('/srv/claude/mods/switches.json')
  expect(seen.written).toContain('/srv/claude/mods/model-advisor/test-session.jsonl')
})

const WINDOWS = { platform: 'windows', noCommands: true, env: { USERPROFILE: 'C:\\Users\\Anna' } } as const

// The tests run on the author's system, whose engine takes a path starting with a drive
// letter for a relative one and puts its own working folder before it: cut that off, so
// the path is the one the mod asked for.
const asked = (paths: string[]) => paths.map(p => p.slice(Math.max(0, p.search(/[A-Za-z]:\\/))))

test('on Windows the log is written under the user profile, with no command run', async ($, on) => {
  const seen = engine(on, { ...WINDOWS, level: 3, turns: 0 })

  await request($, "update the notes with today's changes and push")
  expect(asked(seen.written)).toEqual(['C:\\Users\\Anna\\.claude\\mods\\model-advisor\\test-session.jsonl'])
  expect(JSON.parse(seen.log.trim())).toMatchObject({ kind: 'request', level: 3 })
  expect(seen.ran).toEqual([])
})

test('on Windows the /mods switch is read and turns the mod off', async ($, on) => {
  const seen = engine(on, { ...WINDOWS, level: 2, switches: { 'model-advisor': false } })

  await request($, 'commit and push')
  await step($, 't1')
  expect(asked(seen.looked)).toContain('C:\\Users\\Anna\\.claude\\mods\\switches.json')
  expect(seen.assessments).toBe(0)
  expect(seen.questions.length).toBe(0)
})

test('on Windows CLAUDE_CONFIG_DIR wins over the user profile', async ($, on) => {
  const seen = engine(on, { ...WINDOWS, level: 3, turns: 0, env: { ...WINDOWS.env, CLAUDE_CONFIG_DIR: 'D:\\claude' } })

  await request($, "update the notes with today's changes and push")
  expect(asked(seen.written)).toEqual(['D:\\claude\\mods\\model-advisor\\test-session.jsonl'])
})

test('on Windows HOME stands in for a missing user profile', async ($, on) => {
  const seen = engine(on, { ...WINDOWS, level: 3, turns: 0, env: { HOME: 'C:\\Users\\Anna' } })

  await request($, "update the notes with today's changes and push")
  expect(asked(seen.written)).toEqual(['C:\\Users\\Anna\\.claude\\mods\\model-advisor\\test-session.jsonl'])
})

test('where mkdir cannot start the log is written all the same', async ($, on) => {
  const seen = engine(on, { level: 3, turns: 0, noCommands: true })

  await request($, "update the notes with today's changes and push")
  expect(seen.written).toContain('/home/test/.claude/mods/model-advisor/test-session.jsonl')
})

test('with no variable to go by, the config folder is the one the plugin is installed under', () => {
  const windows = 'C:\\Users\\Anna\\.claude\\plugins\\cache\\model-advisor\\model-advisor\\0.3.1'
  expect(configFolder({ root: windows, isWindows: true })).toEqual({ dir: 'C:\\Users\\Anna\\.claude', separator: '\\' })
  // Not told the system: the path itself says it is a Windows one.
  expect(configFolder({ root: windows, isWindows: false })).toEqual({ dir: 'C:\\Users\\Anna\\.claude', separator: '\\' })
  expect(configFolder({ root: 'C:/Users/Anna/.claude/plugins/cache/model-advisor', isWindows: true }).dir).toBe('C:/Users/Anna\\.claude')
  expect(configFolder({ root: '/home/test/.claude/plugins/cache/model-advisor/0.3.1', isWindows: false })).toEqual({
    dir: '/home/test/.claude',
    separator: '/',
  })
  expect(configFolder({ set: ' ', home: '/home/test/', root: '/elsewhere', isWindows: false }).dir).toBe('/home/test/.claude')
  expect(configFolder({ set: '/srv/claude', home: '/home/test', root: '/elsewhere', isWindows: false }).dir).toBe('/srv/claude')
})

test('the classifier sees the end of the previous reply', async ($, on) => {
  const seen = engine(on, { level: 5, turns: 3 })

  await request($, 'go ahead with that part please')
  expect(seen.prompt).toContain('I propose to implement phase 3')
})

test('the two languages describe the same eight profiles', () => {
  for (const scale of [SCALE.en, SCALE.it]) {
    const lines = scale.split('\n')
    expect(lines.length).toBe(Object.keys(LEVELS).length)
    lines.forEach((line, i) => expect(line.startsWith(`${i + 1} = ${LEVELS[i + 1]?.name}: `)).toBe(true))
  }
})

test('recognises Italian among the ways Claude Code names a language', () => {
  expect(isItalian('Italian')).toBe(true)
  expect(isItalian(' italiano ')).toBe(true)
  expect(isItalian('it-IT')).toBe(true)
  expect(isItalian('English')).toBe(false)
  expect(isItalian(undefined)).toBe(false)
})

test('with Claude Code set to Italian, the classifier and the question are in Italian', async ($, on) => {
  const seen = engine(on, { level: 6, turns: 5, model: 'claude-sonnet-5-5', language: 'Italian' })

  await request($, 'perché il server live continua a cadere?')
  await step($, 't1', { model: 'claude-sonnet-5-5', effort: 'medium' })
  expect(seen.system).toContain('Sei il consigliere di modello ed effort')
  expect(seen.prompt).toContain("Richiesta dell'utente")
  expect(seen.questions[0]).toContain('serve un modello più forte: consiglio Opus 5.5 · high')
  expect(seen.questions[0]).toContain('circa 120k token')
  expect(seen.steps[0]).toEqual({ model: 'claude-opus-5-5', effort: 'high', agentId: undefined })

  const lines = seen.log.trim().split('\n').map(l => JSON.parse(l))
  expect(lines[0]?.outcome).toBe('question for Opus 5.5 · high: chose Opus 5.5 · high')
})

test('the language option wins over the language Claude Code is set to', { options: { language: 'en' } }, async ($, on) => {
  const seen = engine(on, { level: 6, turns: 5, model: 'claude-sonnet-5-5', language: 'Italian' })

  await request($, 'perché il server live continua a cadere?')
  expect(seen.system).toContain('You advise Claude Code on model and effort')
  expect(seen.questions[0]).toContain('needs a stronger model')
})

test('set to Italian by option, it speaks Italian whatever Claude Code is set to', { options: { language: 'it' } }, async ($, on) => {
  const seen = engine(on, { level: 2 })

  await subagent($)
  expect(seen.system).toContain('Ricevi il brief')
  expect(seen.lines.some(l => l.includes('sotto-agente «Find the logger» su Haiku 5.5 · medium, scelto dal mod'))).toBe(true)

  const r = await $.prompt.compose(COMPOSE)
  expect(r.sections.at(-1)?.text).toContain('# Modello per sotto-agenti e sessioni')
})

test("the person's note about their work reaches the classifier, before the rules", { options: { context: 'I edit video in Resolve; a final render is production work.' } }, async ($, on) => {
  const seen = engine(on, { level: 5, turns: 3 })

  await request($, 'render the final cut')
  const note = seen.system.indexOf('I edit video in Resolve')
  expect(note).toBeGreaterThan(seen.system.indexOf('8 = Fable 5.2'))
  expect(note).toBeLessThan(seen.system.indexOf('Rules:'))
})

test('with no note, the classifier gets the instructions alone', async ($, on) => {
  const seen = engine(on, { level: 5, turns: 3 })

  await request($, 'render the final cut')
  expect(seen.system).not.toContain('A note from the person')
  expect(seen.system).toContain('Never for ordinary work.\n\nRules:')
})

test('the status line says what is running in place of the session, and only what differs', async ($, on) => {
  const seen = engine(on, { level: 2, turns: 5 })

  await request($, 'commit and push')
  expect(seen.status).toBe('In use: effort low')
  await step($, 't1')
  expect(seen.status).toBe('In use: effort low (session: xhigh)')
})

test('with another model the status line names it and the model of the session', async ($, on) => {
  const seen = engine(on, { level: 3, turns: 0, language: 'Italian' })

  await request($, 'aggiorna le note e fai push')
  await step($, 't1')
  expect(seen.status).toBe('In uso: Sonnet 5.5 · medium (sessione: Opus 5.5)')
})

test('when the level matches the session there is no status line', async ($, on) => {
  const seen = engine(on, { level: 7, turns: 5 })

  await request($, 'audit the whole system')
  await step($, 't1')
  await request($, 'audit the rest too, module by module')
  expect(seen.status).toBe(undefined)
})

test('a stronger model goes to low effort only for mechanical work', () => {
  for (const model of ['claude-opus-5-5', 'claude-fable-5-2']) {
    expect(effortOn(model, 3)).toBe('low')
    expect(effortOn(model, 4)).toBe('medium')
  }
  expect(effortOn('claude-opus-5-5', 5)).toBe('medium')
  // Fable's default: below it only where quality has been shown to hold.
  expect(effortOn('claude-fable-5-2', 5)).toBe('high')
})

test('between two profiles the classifier is told to pick the higher', async ($, on) => {
  const seen = engine(on, { level: 4, turns: 5 })

  await request($, 'update the notes')
  expect(seen.system).toContain('pick the higher one')
})

test('the Italian instructions carry the same rule for doubtful requests', async ($, on) => {
  const seen = engine(on, { level: 4, turns: 5, language: 'Italian' })

  await request($, 'aggiorna le note')
  expect(seen.system).toContain('scegli il più alto')
})

test('raising the level by hand after the mod chose is logged as a raise', async ($, on) => {
  const seen = engine(on, { level: 2, turns: 5 })

  await request($, 'commit and push')
  await step($, 't1')
  await step($, 't2', { model: 'claude-opus-5-5', effort: 'high' })
  const last = JSON.parse(seen.log.trim().split('\n').pop() ?? '{}')
  expect(last.kind).toBe('session')
  expect(last.outcome).toBe('session set to Opus 5.5 · high over Opus 5.5 · low: raised')
})

test('a request that corrects the work just done is logged with the level that work ran on', async ($, on) => {
  const options: Options = { level: 2, turns: 5 }
  const seen = engine(on, options)

  await request($, 'commit and push')
  await step($, 't1')
  options.correction = true
  await request($, 'no, you pushed the wrong branch: redo it')
  const lines = seen.log.trim().split('\n').map(l => JSON.parse(l))
  expect(lines[0].corrects).toBe(undefined)
  expect(lines[1].corrects).toBe('Opus 5.5 · low')
})

test('reads the correction flag in both languages and leaves it out when false', () => {
  expect(parseAdvice('{"profilo": 4, "motivo": "x", "correzione": true}')?.correction).toBe(true)
  expect(parseAdvice('{"profile": 4, "reason": "x", "correction": false}')?.correction).toBe(undefined)
})

test('a light opening request is answered but does not fix the model of the session', async ($, on) => {
  const options: Options = { level: 2, turns: 0, context: 10_000 }
  const seen = engine(on, options)

  await request($, 'is the vault in sync?')
  await step($, 't1')
  expect(seen.steps[0]).toEqual({ model: 'claude-haiku-5-5', effort: 'medium', agentId: undefined })

  options.turns = 1
  options.level = 3
  await request($, 'commit the note and push')
  await step($, 't2')
  expect(seen.questions.length).toBe(2)
  expect(seen.questions[1]).toContain('I recommend Sonnet 5.5 · medium')
  expect(seen.questions[1]).not.toContain('without the cache')
  expect(seen.steps[1]).toEqual({ model: 'claude-sonnet-5-5', effort: 'medium', agentId: undefined })
})

test('the classifier is given the question the user is answering', async ($, on) => {
  const seen = engine(on, {
    level: 5,
    turns: 5,
    messages: [
      { role: 'user', text: 'how do we calibrate it better?', toolUses: [] },
      { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'a', tool: 'wrap_up', input: { ask: 'Add the two signals to the log?' } }] },
      { role: 'assistant', text: 'Nothing committed and nothing pushed.', toolUses: [] },
    ],
  })

  await request($, 'Yes, add them')
  expect(seen.prompt).toContain('asked the user: «Add the two signals to the log?»')
})

test('a question from an earlier turn is not passed on', async ($, on) => {
  const seen = engine(on, {
    level: 5,
    turns: 5,
    messages: [
      { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'a', tool: 'wrap_up', input: { ask: 'Publish it?' } }] },
      { role: 'user', text: 'no, first look at the logs', toolUses: [] },
      { role: 'assistant', text: 'The logs look right.', toolUses: [] },
    ],
  })

  await request($, 'and the subagents?')
  expect(seen.prompt).not.toContain('Publish it?')
})

test('after a light request a confirmation is assessed, after real work it keeps the level', async ($, on) => {
  const options: Options = { level: 2, turns: 5 }
  const seen = engine(on, options)

  await request($, 'is it pushed?')
  await request($, 'ok go ahead')
  expect(seen.assessments).toBe(2)

  options.level = 5
  await request($, 'merge the two branches and publish')
  await request($, 'ok go ahead')
  expect(seen.assessments).toBe(3)
})

const FABLE_HIGH = { model: 'claude-fable-5-2', effort: 'high' } as const

test('when the session would settle on Sonnet, Opus for the whole session is offered too', async ($, on) => {
  const options: Options = { level: 4, turns: 0, model: 'claude-fable-5-2', answer: 'wider' }
  const seen = engine(on, options)

  await request($, 'check the inbox and tell me which emails are noise')
  await step($, 't1', FABLE_HIGH)
  expect(seen.options[0]).toEqual([
    'Sonnet 5.5 · high (recommended)',
    'Opus 5.5 · medium for the whole session',
    'Keep Fable 5.2',
    seen.options[0]?.[3] ?? '',
  ])
  expect(seen.questions[0]).toContain('Opus avoids a model switch later')
  expect(seen.steps[0]).toEqual({ model: 'claude-opus-5-5', effort: 'medium', agentId: undefined })

  // Heavier work then needs no question: only the effort moves.
  options.turns = 1
  options.level = 6
  await request($, 'delete the noise and the ads')
  await step($, 't2', FABLE_HIGH)
  expect(seen.questions.length).toBe(1)
  expect(seen.steps[1]).toEqual({ model: 'claude-opus-5-5', effort: 'high', agentId: undefined })
})

test('a session already on Opus is not offered Opus again', async ($, on) => {
  const seen = engine(on, { level: 4, turns: 0 })

  await request($, 'check the inbox and tell me which emails are noise')
  expect(seen.options[0]?.some(o => o.includes('for the whole session'))).toBe(false)
})

test('a request that settles on Opus or stronger gets no extra option', async ($, on) => {
  const seen = engine(on, { level: 5, turns: 0, model: 'claude-fable-5-2' })

  await request($, 'implement the export feature')
  expect(seen.options[0]?.some(o => o.includes('for the whole session'))).toBe(false)
})

test('the Italian question offers Opus for the whole session in Italian', async ($, on) => {
  const seen = engine(on, { level: 3, turns: 0, model: 'claude-fable-5-2', language: 'Italian' })

  await request($, 'fai commit e push')
  expect(seen.options[0]).toContain('Opus 5.5 · low per tutta la sessione')
})

const OPUS_HIGH = { model: 'claude-opus-5-5', effort: 'high' } as const

test('after "keep", the effort goes up but not below the level that was kept', async ($, on) => {
  const options: Options = { level: 4, turns: 0, answer: 'keep' }
  const seen = engine(on, options)

  await request($, 'put the project in a section with an icon')
  await step($, 't1', OPUS_HIGH)
  expect(seen.steps[0]).toEqual({ ...OPUS_HIGH, agentId: undefined })

  // Profile 4 on Opus is medium: without the kept level it would drop at once.
  options.turns = 1
  await request($, 'find the base texture of the arch')
  await step($, 't2', OPUS_HIGH)
  expect(seen.steps[1]?.effort).toBe('high')
  expect(JSON.parse(seen.log.trim().split('\n').pop() ?? '{}').outcome).toBe(
    'stays on Opus 5.5 · high: not below the level you kept',
  )

  options.level = 7
  await request($, 'audit the whole pipeline')
  await step($, 't3', OPUS_HIGH)
  expect(seen.steps[2]?.effort).toBe('xhigh')

  options.level = 2
  await request($, 'which version is it?')
  await request($, 'and where is the log?')
  await step($, 't4', OPUS_HIGH)
  expect(seen.steps[3]?.effort).toBe('high')
  expect(seen.questions.length).toBe(1)
})

test('setting the effort by hand releases the level that was kept', async ($, on) => {
  const options: Options = { level: 4, turns: 0, answer: 'keep' }
  const seen = engine(on, options)

  await request($, 'put the project in a section with an icon')
  await step($, 't1', OPUS_HIGH)
  await step($, 't2', { model: 'claude-opus-5-5', effort: 'medium' })

  options.turns = 2
  options.level = 2
  await request($, 'which version is it?')
  await request($, 'and where is the log?')
  await step($, 't3', { model: 'claude-opus-5-5', effort: 'medium' })
  expect(seen.steps[2]?.effort).toBe('low')
})
