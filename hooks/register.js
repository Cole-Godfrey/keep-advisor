import { prompt } from './conversation.js'

const TOOL = 'mcp__keep-advisor__ask'

const WHAT = `ask the advisor, a second model, to check your thinking. it reads this whole conversation, including every tool call and result, and answers in a few sentences. put your plan or your problem in "question".

take the advice seriously. if something you've seen contradicts it, ask once more and name the conflict instead of quietly picking a side.`

// goes at the start of the conversation, because the tool description wasn't
// enough: on the same test task haiku never asked without this and asked
// twice with it
const WHEN = `you have an advisor: a second model that reads this whole conversation and tells you what it thinks. ask it with the ${TOOL} tool. on any task that takes more than a few steps, ask at least twice:
1. after you've looked around and before you write anything. reading files first is fine, editing is not.
2. before you tell the user it's done, with the work saved and the checks run.

also ask when the same error keeps coming back or you're about to change your approach. skip it for questions and one-line edits. if you don't have the tool, ignore this.`

const HELP = `/advice shows which model is advising and what it has cost this session.
/advice fable changes the model. it takes fable, opus, sonnet, haiku or a full model id.
/advice off stops claude from asking, and /advice on brings the advisor back.
/advice agents lets subagents ask too, and running it again stops them.
/advice limit 5 lets claude ask up to 5 times a session, and /advice limit 0 removes the limit.`

const ALIASES = ['fable', 'opus', 'sonnet', 'haiku']

const total = { asks: 0, read: 0, cached: 0, wrote: 0, usd: 0 }

// how much of each conversation the advisor had read when it was last asked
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

function times(n) {
  return n === 1 ? '1 time' : `${n} times`
}

function counts(t) {
  const cached = t.cached ? ` (${Math.round((100 * t.cached) / t.read)}% from cache)` : ''
  return {
    read: `read ${short(t.read)} tokens${cached}`,
    wrote: `wrote ${short(t.wrote)}`,
    cost: `about $${t.usd.toFixed(2)}`,
  }
}

function status(now) {
  const { read, wrote, cost } = counts(total)
  const asked = total.asks ? `claude asked it ${times(total.asks)} this session.` : "claude hasn't asked it this session."
  return [
    now.off ? 'the advisor is off.' : `the advisor is ${now.model}.`,
    total.read ? `${asked} it ${read} and ${wrote}, which is ${cost} at api prices.` : asked,
    `subagents ${now.agents ? 'can' : "can't"} ask, and ${now.limit ? `the limit is ${times(now.limit)} a session` : "there's no limit"}.`,
  ].join('\n')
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
  return `${reply.text.trim()}\n\n${[model, ...Object.values(counts(one))].join(' · ')}`
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    // first run: carry over the model picked for the built-in advisor
    if (!(await $.store.get('settings'))) {
      const model = await $.settings.read({ key: 'advisorModel' })
      if (model) {
        await save($, { model })
        $.ui.log(`the advisor is ${model}, the model you had picked for the built-in one. if that one is still on, turn it off with /advisor off, because otherwise claude has two to ask.`)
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
      return { result: `the user lets you ask the advisor ${times(limit)} a session, and that's used up. carry on without it.` }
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

    if (!word) return { text: status(now) }
    if (word === 'off') {
      await save($, { off: true })
      return { text: "the advisor is off, so claude won't ask it until you run /advice on." }
    }
    if (word === 'on') {
      await save($, { off: false })
      return { text: `the advisor is on again and uses ${now.model}. if this session started with it off, run /clear so claude can see it.` }
    }
    if (word === 'agents') {
      await save($, { agents: !now.agents })
      return { text: now.agents ? "subagents can't ask the advisor." : 'subagents can ask the advisor too.' }
    }
    if (word === 'limit' && /^\d+$/.test(value)) {
      await save($, { limit: Number(value) })
      return { text: Number(value) ? `claude can ask the advisor up to ${times(Number(value))} a session.` : 'claude can ask the advisor as often as it wants.' }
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
