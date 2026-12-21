import { createServer } from 'node:http'

function textOf(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object') return part.text ?? part.content ?? JSON.stringify(part)
        return String(part)
      })
      .join('\n')
  }
  return content == null ? '' : JSON.stringify(content)
}

function requestText(body) {
  return (body.messages ?? []).map((message) => textOf(message.content)).join('\n')
}

function findWorkerMemberId(body) {
  const lines = requestText(body)
    .split('\n')
    .filter((line) => line.includes('memberId:') && !line.includes('不能领取执行任务'))
  for (const line of lines) {
    const match = line.match(/memberId:\s*([^；\n]+)/)
    if (match) return match[1].trim()
  }
  return ''
}

function toolNames(body) {
  return (body.tools ?? [])
    .map((item) => item?.function?.name ?? item?.name)
    .filter((name) => typeof name === 'string')
}

function hasToolResult(body) {
  return (body.messages ?? []).some((message) => message.role === 'tool')
}

function chunk(model, delta, finishReason = null) {
  return {
    id: `chatcmpl-${Math.random().toString(36).slice(2)}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  }
}

function usageForModel(model) {
  if (model === 'master-model') return { prompt_tokens: 500, completion_tokens: 50, total_tokens: 550 }
  if (model === 'worker-model') return { prompt_tokens: 300, completion_tokens: 30, total_tokens: 330 }
  return { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 }
}

function sendSse(res, model, chunks, usage) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive'
  })
  for (const payload of chunks) {
    res.write(`data: ${JSON.stringify(payload)}\n\n`)
  }
  if (usage) {
    res.write(
      `data: ${JSON.stringify({
        id: `chatcmpl-${Math.random().toString(36).slice(2)}`,
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [],
        usage
      })}\n\n`
    )
  }
  res.write('data: [DONE]\n\n')
  res.end()
}

function textResponse(res, model, text, usage) {
  sendSse(res, model, [
    chunk(model, { role: 'assistant', content: '' }),
    chunk(model, { content: text }),
    chunk(model, {}, 'stop')
  ], usage)
}

function toolResponse(res, model, name, args, usage) {
  const callId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  sendSse(res, model, [
    chunk(model, { role: 'assistant', content: '' }),
    chunk(model, {
      tool_calls: [
        {
          index: 0,
          id: callId,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) }
        }
      ]
    }),
    chunk(model, {}, 'tool_calls')
  ], usage)
}

function planResponse(res, model, body, usage) {
  const workerId = findWorkerMemberId(body)
  if (!workerId) {
    textResponse(res, model, '我没有找到可派工的执行成员。', usage)
    return
  }
  const userText = requestText(body)
  const task = userText.match(/用户刚刚发来的消息[^：]*：\n([^\n]+)/)?.[1] ?? '完成用户的任务'
  toolResponse(res, model, 'submit_plan', {
    summary: '由执行成员写一份说明文件，主控负责验收。',
    assignments: [
      {
        key: 'T1',
        title: '写交付说明',
        brief: `根据用户要求完成工作，并在群工作区写入 notes.txt。用户任务：${task}`,
        assigneeMemberId: workerId,
        readOnly: false,
        dependsOn: [],
        acceptance: ['notes.txt 存在且包含群聊用途说明']
      }
    ]
  }, usage)
}

function reportResponse(res, model, body, usage) {
  const names = toolNames(body)
  if (names.includes('write_file') && !hasToolResult(body)) {
    const reworkRequested = requestText(body).includes('主控上一轮验收意见')
    toolResponse(res, model, 'write_file', {
      path: 'notes.txt',
      content: reworkRequested
        ? '无限：把多个模型拉进一个群，由主控拆解任务并 @ 派工，成员执行，主控验收。\n\n已按主控反馈补充。\n'
        : '无限：把多个模型拉进一个群，由主控拆解任务并 @ 派工，成员执行，主控验收。\n'
    }, usage)
    return
  }
  if (hasToolResult(body) && requestText(body).includes('用户拒绝了')) {
    toolResponse(res, model, 'submit_report', {
      summary: '写入文件的操作被用户拒绝，无法生成 notes.txt，需要用户决定是否允许写入。',
      status: 'blocked',
      artifacts: []
    }, usage)
    return
  }
  toolResponse(res, model, 'submit_report', {
    summary: '已写入 notes.txt，说明这个群聊的用途。',
    status: 'done',
    artifacts: [{ path: 'notes.txt', note: '交付说明' }]
  }, usage)
}

function reviewResponse(res, model, decision, usage) {
  if (decision === 'rework') {
    toolResponse(res, model, 'submit_review', {
      decision: 'rework',
      feedback: '请在文件中补充“已按主控反馈补充”后再提交。'
    }, usage)
    return
  }
  if (decision === 'escalate') {
    toolResponse(res, model, 'submit_review', {
      decision: 'escalate',
      feedback: '执行成员的写文件操作被拒绝，需要用户决定是否继续。'
    }, usage)
    return
  }
  toolResponse(res, model, 'submit_review', {
    decision: 'accept',
    feedback: '产物已确认，通过验收。'
  }, usage)
}

function summaryResponse(res, model, usage) {
  textResponse(
    res,
    model,
    '任务已完成。\n\n- 执行成员在群工作区写入了 `notes.txt`，说明了无限的用途。\n- 主控已核对产物并通过验收。\n\n仍需用户注意：无。',
    usage
  )
}

export function startMockOpenAI(options = {}) {
  const requests = []
  const reviewDecisions = [...(options.reviewDecisions ?? ['accept'])]
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (req.method === 'GET' && (url.pathname === '/v1/models' || url.pathname.endsWith('/models'))) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          object: 'list',
          data: ['master-model', 'worker-model', 'reviewer-model'].map((id) => ({
            id,
            object: 'model',
            owned_by: 'mock'
          }))
        })
      )
      return
    }
    if (req.method !== 'POST' || !url.pathname.endsWith('/chat/completions')) {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: `mock: unsupported ${req.method} ${url.pathname}` } }))
      return
    }
    let raw = ''
    for await (const part of req) raw += part
    let body
    try {
      body = JSON.parse(raw)
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'mock: invalid JSON' } }))
      return
    }
    requests.push(body)
    const model = body.model ?? 'mock'
    const names = toolNames(body)
    const usage = usageForModel(model)
    try {
      if (names.includes('submit_plan')) {
        planResponse(res, model, body, usage)
      } else if (names.includes('submit_report')) {
        reportResponse(res, model, body, usage)
      } else if (names.includes('submit_review')) {
        const decision = reviewDecisions.length > 1 ? reviewDecisions.shift() : (reviewDecisions[0] ?? 'accept')
        reviewResponse(res, model, decision, usage)
      } else {
        summaryResponse(res, model, usage)
      }
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: String(error?.message ?? error) } }))
    }
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        reject(new Error('mock server has no port'))
        return
      }
      resolve({
        port: address.port,
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        requests,
        close: () =>
          new Promise((resolveClose) => {
            server.close(() => resolveClose())
          })
      })
    })
  })
}
