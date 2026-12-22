const INTRO = `below is a conversation between a user and a coding assistant. you are the advisor: a second model the assistant asks to check its thinking. read it all, then answer the question at the end.`

function brief(question) {
  return `that's the conversation so far. now advise the assistant. talk to it, not to the user. you can't use tools and you won't be doing the work, so don't write out the code.

say what it should do next and why. if its plan is wrong, start with that and point to what in the conversation shows it. if the plan is fine, say so in one line and name the thing most likely to go wrong. name files, functions and commands. keep it under 120 words, no headings.

the assistant asks: ${question || 'is this going in the right direction?'}`
}

function render(content, names) {
  if (typeof content === 'string') return content
  const parts = content.map(block => {
    if (block.type === 'text') return block.text
    if (block.type === 'image') return '[image]'
    if (block.type === 'tool_use') return `[${block.name}] ${JSON.stringify(block.input)}`
    if (block.type === 'tool_result') {
      const label = `[${names.get(block.tool_use_id) ?? 'tool'} ${block.is_error ? 'failed' : 'result'}]`
      return `${label}\n${render(block.content ?? '', names)}`
    }
    return ''
  })
  return parts.filter(Boolean).join('\n\n')
}

// turns the conversation into the text blocks the advisor reads. everything
// before the current question stays the same the next time claude asks, so the
// prompt cache can reuse it. the marks go there and where the last question
// ended.
export function prompt(rows, callId, question, lastEnd) {
  const names = new Map()
  let end = rows.length
  rows.forEach((row, i) => {
    if (typeof row.content === 'string') return
    for (const block of row.content) {
      if (block.type === 'tool_use') names.set(block.id, block.name)
      if (block.id === callId) end = i
    }
  })

  const blocks = rows.map((row, i) => {
    const content = i < end || typeof row.content === 'string' ? row.content : row.content.filter(b => b.id !== callId)
    const text = `<${row.role}>\n${render(content, names)}\n</${row.role}>\n\n`
    return i === end - 1 || i === lastEnd - 1 ? { text, cache: true } : { text }
  })
  return { end, blocks: [{ text: INTRO + '\n\n' }, ...blocks, { text: brief(question) }] }
}
