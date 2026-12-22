import { describe, expect, mock, test } from 'claude-code/testing'
import { prompt } from '../hooks/conversation.js'

const TOOL = 'mcp__keep-advisor__ask'

const rows = [
  { role: 'user', content: 'fix the failing test' },
  {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: 'secret', signature: 'x' },
      { type: 'text', text: 'looking' },
      { type: 'tool_use', id: 'a', name: 'Read', input: { file_path: 'prices.py' } },
    ],
  },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'def parse(line):' }] },
  {
    role: 'assistant',
    content: [
      { type: 'text', text: 'my plan is to change parse' },
      { type: 'tool_use', id: 'now', name: TOOL, input: { question: 'good plan?' } },
    ],
  },
]

const answered = {
  isAnswered: true,
  text: 'the plan is fine.',
  usage: { input_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 1800, output_tokens: 90 },
}

function world(on, { settings = {}, saved = {}, reply = answered as object } = {}) {
  const asked: any[] = []
  let usd = 1
  mock.store(on, saved)
  on('session.start', () => ({ cwd: '/work' }))
  on('settings.read', () => ({ value: settings }))
  on('tool.register', () => ({ value: { tool: TOOL } }))
  on('command.register', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('tool.offer', () => ({ isOffered: true }))
  on('session.messages', () => ({ value: rows }))
  on('session.usage', () => ({ value: { cost: { usd } } }))
  on('model.complete', ($, e) => {
    asked.push(e)
    usd += 0.02
    return { value: reply }
  })
  return asked
}

const start = $ => $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
const ask = ($, extra = {}) => $.tool.call({ tool: TOOL, tool_use_id: 'now', question: 'good plan?', ...extra })
const advice = async ($, args = '') => (await $.command.run({ command: 'advice', args })).text

describe('asking', () => {
  test('sends the conversation and returns the advice with its cost', async ($, on) => {
    const asked = world(on)
    const { result } = await ask($)
    expect(result).toBe('the plan is fine.\n\nopus · read 2.0k tokens (90% from cache) · wrote 90 · about $0.02')
    expect(asked[0].model).toBe('opus')
    expect(asked[0].prompt).toContain('fix the failing test')
    expect(asked[0].prompt).toContain('[Read result]\ndef parse(line):')
    expect(asked[0].prompt).toContain('my plan is to change parse')
    expect(asked[0].prompt).toContain('the assistant asks: good plan?')
    expect(asked[0].prompt).not.toContain('secret')
  })

  test('tells claude to carry on when the model fails', async ($, on) => {
    world(on, { reply: { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded' } })
    const { result } = await ask($)
    expect(result).toBe("the advisor (opus) didn't answer: api error 529 overloaded. carry on without it.")
  })

  test('stops at the limit', async ($, on) => {
    const asked = world(on, { saved: { settings: { limit: 1 } } })
    await ask($)
    const { result } = await ask($)
    expect(result).toContain('used up')
    expect(asked).toHaveLength(1)
  })
})

describe('who can ask', () => {
  const offer = ($, agentId?) => $.tool.offer({ tool: TOOL, for: 'list', provider: { kind: 'plugin', name: 'keep-advisor' }, agentId })

  test('only the main session, until you allow subagents', async ($, on) => {
    world(on)
    expect((await offer($)).isOffered).toBe(true)
    expect((await offer($, 'sub1')).isOffered).toBe(false)
    await advice($, 'agents')
    expect((await offer($, 'sub1')).isOffered).toBe(true)
  })

  test('nobody when it is off', async ($, on) => {
    world(on)
    on('prompt.context', ($, e) => ({ blocks: e.blocks }))
    const names = async () => (await $.prompt.context({ blocks: [] })).blocks.map(b => b.name)
    expect(await names()).toEqual(['advisor'])
    await advice($, 'off')
    expect(await names()).toEqual([])
    expect((await offer($)).isOffered).toBe(false)
  })
})

describe('/advice', () => {
  test('starts with the model set for the built-in advisor', async ($, on) => {
    world(on, { settings: { advisorModel: 'fable' } })
    await start($)
    expect(await advice($)).toContain('the advisor is fable.')
  })

  test('changes the model', async ($, on) => {
    const asked = world(on)
    expect(await advice($, 'sonnet')).toBe('the advisor is sonnet.')
    await ask($)
    expect(asked[0].model).toBe('sonnet')
  })

  test('adds up the cost', async ($, on) => {
    world(on)
    await ask($)
    await ask($)
    expect(await advice($)).toContain(
      'claude asked it 2 times this session. it read 4.0k tokens (90% from cache) and wrote 180, which is about $0.04 at api prices.',
    )
  })

  test('shows help for anything else', async ($, on) => {
    world(on)
    expect(await advice($, 'wat')).toContain('/advice limit 5')
  })
})

describe('drawing', () => {
  const draw = ($, component, props) =>
    $.ui.mount({
      plugin: 'keep-advisor',
      surface: 'terminal',
      component,
      requestId: 'now',
      viewport: { columns: 100, rows: 30 },
      props: { tool: TOOL, tool_use_id: 'now', isErrored: false, ...props },
    })

  test('shows the question, the advice and the cost', async ($, on) => {
    world(on)
    const row = await draw($, 'ToolUse', { input: { question: 'good plan?' }, isRunning: false, isInterrupted: false })
    expect(await row.find({ type: 'Text', text: 'good plan?' })).toBeDefined()

    const output = 'one.\n\ntwo.\n\nopus · read 2.0k tokens · wrote 90 · about $0.02'
    const result = await draw($, 'ToolResult', { output })
    expect((await result.find({ type: 'Markdown' })).props.text).toBe('one.\n\ntwo.')
    expect(await result.find({ type: 'Text', text: /^opus · read/ })).toBeDefined()
  })
})

describe('caching', () => {
  test('what the advisor already read stays the same for the next question', () => {
    const first = prompt(rows, 'now', 'good plan?', undefined)
    const later = [
      ...rows,
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'now', content: 'the plan is fine.' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'again', name: TOOL, input: { question: 'done?' } }] },
    ]
    const second = prompt(later, 'again', 'done?', first.end)
    expect(second.blocks.slice(0, first.end + 1)).toEqual(first.blocks.slice(0, first.end + 1))
    expect(second.blocks.filter(b => b.cache)).toHaveLength(2)
  })
})
