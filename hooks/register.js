import { prompt } from './conversation.js'

const TOOL = 'mcp__keep-advisor__ask'

const WHAT = `ask the advisor, a second model, to check your thinking. it reads this whole conversation, including every tool call and result, and answers in a few sentences. put your plan or your problem in "question".

take the advice seriously. if something you've seen contradicts it, ask once more and name the conflict instead of quietly picking a side.`

// a tool description alone isn't enough: claude rarely asks unless this is
// in the conversation too
const WHEN = `you have an advisor: a second model that reads this whole conversation and tells you what it thinks. ask it with the ${TOOL} tool. on any task that takes more than a few steps, ask at least twice:
1. after you've looked around and before you write anything. reading files first is fine, editing is not.
2. before you tell the user it's done, with the work saved and the checks run.

also ask when the same error keeps coming back or you're about to change your approach. skip it for questions and one-line edits. if you don't have the tool, ignore this.`

const HELP = `/advice              show the model and what it has cost so far
/advice fable        change the model: fable, opus, sonnet, haiku or a full model id
/advice off          stop asking (/advice on to start again)
/advice agents       let subagents ask too (again to undo)
/advice limit 5      ask at most 5 times a session (0 for no limit)`

const ALIASES = ['fable', 'opus', 'sonnet', 'haiku']

const total = { asks: 0, read: 0, cached: 0, wrote: 0, usd: 0 }

// how far into each conversation the last ask read
const lastEnd = new Map()

async function load($) {
  const saved = await $.store.get('settings')
  return { model: 'opus', off: false, agents: false, limit: 0, ...saved }
}

async function save($, change) {
  await $.store.set('settings', { ...(await load($)), ...change })
}

async function spent($) {
  const usage = await $.session.usage()
  return usage.cost?.usd ?? 0
}

function short(n) {
  return n < 1000 ? String(n) : (n / 1000).toFixed(1) + 'k'
}

function numbers(t) {
  const cached = t.cached ? ` (${Math.round((100 * t.cached) / t.read)}% from cache)` : ''
  return `read ${short(t.read)} tokens${cached} · wrote ${short(t.wrote)} · about $${t.usd.toFixed(2)}`
}

function why(reply) {
  if (reply.reason !== 'api-error') return reply.reason
  return `api error ${reply.status ?? ''} ${reply.error ?? ''}`.trim()
}

async function ask($, e, model, signal) {
  const rows = await $.session.messages({ as: 'api', agentId: e.agentId })
  if (!Array.isArray(rows)) throw new Error(rows.deny)
  const who = e.agentId ?? 'main'
  const { blocks, end } = prompt(rows, e.tool_use_id, e.question, lastEnd.get(who))
  lastEnd.set(who, end)

  const before = await spent($)
  const reply = await $.model.complete({ model, prompt: blocks, thinking: true, maxTokens: 16000 }, { signal })
  if (!reply.isAnswered) throw new Error(why(reply))

  const u = reply.usage
  const one = {
    read: u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens,
    cached: u.cache_read_input_tokens,
    wrote: u.output_tokens,
    usd: Math.max(0, (await spent($)) - before),
  }
  for (const key of Object.keys(one)) total[key] += one[key]
  return `${reply.text.trim()}\n\n${model} · ${numbers(one)}`
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    // first run: carry over the model picked for the built-in advisor
    if (!(await $.store.get('settings'))) {
      const model = await $.settings.read({ key: 'advisorModel' })
      if (model) {
        await save($, { model })
        $.ui.log(`using ${model}, the model you had set for the built-in advisor. run /advisor off so claude doesn't ask both.`)
      }
    }
    await $.tool.register({
      name: 'ask',
      title: 'advisor',
      description: WHAT,
      inputSchema: {
        type: 'object',
        properties: { question: { type: 'string', description: 'your plan or your problem, in a sentence or two' } },
        required: ['question'],
      },
      isDeferred: false,
      isReadOnly: true,
    })
    await $.command.register({
      name: 'advice',
      description: 'see or change the advisor',
      argumentHint: '[model | on | off | agents | limit n]',
      immediate: true,
    })
    return next(e)
  })

  on('prompt.context', async ($, e, next) => {
    const { off } = await load($)
    if (off) return next(e)
    return next({ ...e, blocks: [...e.blocks, { name: 'advisor', text: WHEN }] })
  })

  on('tool.offer', { tool: TOOL }, async ($, e, next) => {
    const { off, agents } = await load($)
    if (off || (e.agentId && !agents)) return { isOffered: false }
    return next(e)
  })

  on('tool.call', { tool: TOOL }, async ($, e, next) => {
    const { model, limit } = await load($)
    if (limit && total.asks >= limit) {
      return { result: `the user allows ${limit} asks a session and they're used up. carry on without the advisor.` }
    }
    total.asks += 1
    try {
      return { result: await ask($, e, model, next.signal) }
    } catch (error) {
      return { result: `the advisor (${model}) didn't answer: ${error.message}. carry on without it.` }
    }
  })

  on('command.run', { command: 'advice' }, async ($, e) => {
    const [word, value] = e.args.trim().split(/\s+/)
    const now = await load($)

    if (!word) {
      const lines = [
        now.off ? 'the advisor is off.' : `the advisor is ${now.model}.`,
        `asked ${total.asks} ${total.asks === 1 ? 'time' : 'times'} this session` + (total.read ? ` · ${numbers(total)}` : ''),
        `subagents: ${now.agents ? 'can ask too' : "can't ask"} · limit: ${now.limit || 'none'}`,
      ]
      return { text: lines.join('\n') }
    }
    if (word === 'off') {
      await save($, { off: true })
      return { text: 'the advisor is off.' }
    }
    if (word === 'on') {
      await save($, { off: false })
      return { text: `the advisor is ${now.model}. if this session started with it off, it comes back after /clear.` }
    }
    if (word === 'agents') {
      await save($, { agents: !now.agents })
      return { text: now.agents ? "subagents can't ask the advisor." : 'subagents can ask the advisor too.' }
    }
    if (word === 'limit' && /^\d+$/.test(value)) {
      await save($, { limit: Number(value) })
      return { text: Number(value) ? `at most ${value} asks a session.` : 'no limit on asks.' }
    }
    if (ALIASES.includes(word) || /[-:]/.test(word)) {
      await save($, { model: word, off: false })
      return { text: `the advisor is ${word}.` }
    }
    return { text: HELP }
  })

  on('ui.render', { component: 'ToolUse', props: { tool: TOOL } }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const { input, isRunning, isExpanded } = e.props
    return Box({
      marginTop: 1,
      columnGap: 1,
      children: [
        Box({
          columnGap: 1,
          flexShrink: 0,
          children: [
            Text({ color: isRunning ? 'inactive' : 'success', children: ['⏺'] }),
            Text({ bold: true, children: ['advisor'] }),
          ],
        }),
        Text({ dimColor: true, maxLines: isExpanded ? 100 : 2, children: [input?.question ?? ''] }),
      ],
    })
  })

  on('ui.render', { component: 'ToolResult', props: { tool: TOOL } }, async ($, e, next) => {
    if (e.props.isErrored || typeof e.props.output !== 'string') return next(e)
    const { Box, Text, Markdown } = $.ui.resolve(e)
    const cut = e.props.output.lastIndexOf('\n\n')
    if (cut < 0) return next(e)
    return Box({
      flexDirection: 'column',
      borderStyle: 'quote',
      borderColor: 'suggestion',
      children: [
        Markdown({ text: e.props.output.slice(0, cut) }),
        Text({ dimColor: true, children: [e.props.output.slice(cut + 2)] }),
      ],
    })
  })
}
