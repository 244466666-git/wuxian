import { stepCountIs, streamText, tool, type ToolSet } from 'ai'
import { z } from 'zod'
import type { ReasoningEffort } from '../shared/reasoning'
import type { EngineEvent, ToolPolicy } from '../shared/types'
import type { ApprovalBroker } from './approvals'
import { createLanguageModel, reasoningProviderOptions } from './providers'
import type { ProviderRecord, Store } from './store'
import { formatError, hashText, newId, truncateText } from './util'
import { Workspace } from './workspace'

const COMMAND_SHELL = process.platform === 'win32' ? 'PowerShell' : 'Bash'

export interface UsageSummary {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
}

export interface TerminalToolSpec {
  name: string
  description: string
  schema: z.ZodTypeAny
  handle: (input: unknown) => Promise<{ accepted: boolean; message: string }>
}

export interface ToolAgentInput {
  provider: ProviderRecord
  apiKey: string | null
  modelId: string
  reasoningEffort?: ReasoningEffort
  system: string
  prompt: string
  workspaceRoot: string
  groupId: string
  workItemId: string
  assignmentId: string
  runId: string
  memberId: string
  memberName: string
  memberColor: string | null
  readOnly: boolean
  toolPolicy: ToolPolicy
  terminal: TerminalToolSpec
  maxTurns: number
  maxToolCalls: number
  abortSignal: AbortSignal
  onText?: (text: string) => void
  onUsage?: (usage: UsageSummary | null) => void
}

export interface ToolAgentResult {
  text: string
  terminalAccepted: boolean
  terminalAttempted: number
  terminalMessage: string | null
  usage: UsageSummary | null
}

export interface CompleteTextInput {
  provider: ProviderRecord
  apiKey: string | null
  modelId: string
  reasoningEffort?: ReasoningEffort
  system: string
  prompt: string
  abortSignal: AbortSignal
  onText?: (text: string) => void
  onUsage?: (usage: UsageSummary | null) => void
}

interface WorkspaceToolOptions {
  toolCallId: string
  abortSignal?: AbortSignal
}

interface ApprovalDescription {
  title: string
  detail: string
}

function toUsage(usage: unknown): UsageSummary | null {
  if (!usage || typeof usage !== 'object') return null
  const value = usage as { inputTokens?: number; outputTokens?: number; totalTokens?: number }
  const mapped: UsageSummary = {}
  if (typeof value.inputTokens === 'number') mapped.inputTokens = value.inputTokens
  if (typeof value.outputTokens === 'number') mapped.outputTokens = value.outputTokens
  if (typeof value.totalTokens === 'number') mapped.totalTokens = value.totalTokens
  return Object.keys(mapped).length ? mapped : null
}

function reportUsage(input: { onUsage?: (usage: UsageSummary | null) => void }, usage: UsageSummary | null): void {
  try {
    input.onUsage?.(usage)
  } catch {
    // Usage display is auxiliary and must not interrupt the model stream.
  }
}

const EXTRA_TOOL_LIMIT_MESSAGE = '本轮已经达到工具调用次数上限。请停止调用工具，直接给出最终答复或提交报告。'

export class AgentRunner {
  constructor(
    private readonly store: Store,
    private readonly broker: ApprovalBroker,
    private readonly emit: (event: EngineEvent) => void
  ) {}

  async completeText(input: CompleteTextInput): Promise<{ text: string; usage: UsageSummary | null }> {
    const model = createLanguageModel(input.provider, input.apiKey, input.modelId)
    const providerOptions = reasoningProviderOptions(input.provider.flavor, input.reasoningEffort)
    let text = ''
    let usage: UsageSummary | null = null
    let streamError: unknown = null
    let reportedSteps = 0
    try {
      const result = streamText({
        model,
        system: input.system,
        prompt: input.prompt,
        maxRetries: 2,
        abortSignal: input.abortSignal,
        ...(providerOptions ? { providerOptions } : {})
      })
      for await (const part of result.fullStream) {
        if (part.type === 'text-delta') {
          text += part.text
          input.onText?.(text)
        } else if (part.type === 'finish-step') {
          reportedSteps += 1
          reportUsage(input, toUsage(part.usage))
        } else if (part.type === 'finish') {
          usage = toUsage(part.totalUsage)
        } else if (part.type === 'error') {
          streamError = part.error
        } else if (part.type === 'abort') {
          throw new Error(part.reason || '模型请求已中止。')
        }
      }
    } catch (error) {
      if (input.abortSignal.aborted) throw error
      throw error
    }
    if (reportedSteps === 0) reportUsage(input, usage)
    if (streamError) throw streamError
    return { text, usage }
  }

  async runToolAgent(input: ToolAgentInput): Promise<ToolAgentResult> {
    const workspace = new Workspace(input.workspaceRoot)
    const model = createLanguageModel(input.provider, input.apiKey, input.modelId)
    const providerOptions = reasoningProviderOptions(input.provider.flavor, input.reasoningEffort)
    let terminalAccepted = false
    let terminalAttempted = 0
    let terminalMessage: string | null = null
    let toolCount = 0
    let usage: UsageSummary | null = null
    let streamError: unknown = null
    let reportedSteps = 0
    let text = ''

    const describePaths = (path: string): string => path.trim() || '.'

    const resolveToolApproval = (name: string, args: Record<string, unknown>): ApprovalDescription => {
      if (name === 'run_command') {
        return {
          title: '运行命令',
          detail: `工作目录：${describePaths(String(args.cwd ?? '.'))}\n命令：\n${String(args.command ?? '')}`
        }
      }
      if (name === 'write_file') {
        const content = String(args.content ?? '')
        return {
          title: '写入文件',
          detail: `文件：${String(args.path ?? '')}\n字符数：${content.length}\n写入前，应用会保存一份原文快照。\n\n--- 内容预览 ---\n${truncateText(content, 900)}`
        }
      }
      return {
        title: '修改文件',
        detail: `文件：${String(args.path ?? '')}\n替换前：\n${truncateText(String(args.oldText ?? ''), 700)}\n\n替换为：\n${truncateText(String(args.newText ?? ''), 700)}`
      }
    }

    const needsApproval = (name: string): boolean => {
      if (name === 'run_command') return input.toolPolicy !== 'auto'
      if (name === 'write_file' || name === 'edit_file') return input.toolPolicy === 'conservative'
      return false
    }

    const executeWorkspaceTool = async (
      name: string,
      args: Record<string, unknown>,
      options: WorkspaceToolOptions,
      action: (signal?: AbortSignal) => Promise<string> | string
    ): Promise<string> => {
      if (terminalAccepted) return '终端结果已经提交，这次工具调用被忽略。'
      toolCount += 1
      if (toolCount > input.maxToolCalls) return EXTRA_TOOL_LIMIT_MESSAGE
      if (options.abortSignal?.aborted || input.abortSignal.aborted) return '执行已中止。'

      const needsApprovalNow = needsApproval(name)
      const toolRowId = newId('tool')
      this.store.insertToolCall({
        id: toolRowId,
        runId: input.runId,
        groupId: input.groupId,
        toolCallId: options.toolCallId,
        name,
        argsPreview: JSON.stringify(args),
        status: needsApprovalNow ? 'awaiting_approval' : 'running'
      })
      this.emit({ type: 'group-changed', groupId: input.groupId })

      try {
        if (needsApprovalNow) {
          const description = resolveToolApproval(name, args)
          const result = await this.broker.request({
            groupId: input.groupId,
            runId: input.runId,
            assignmentId: input.assignmentId,
            memberId: input.memberId,
            memberName: input.memberName,
            memberColor: input.memberColor,
            toolCallId: options.toolCallId,
            toolName: name,
            title: description.title,
            detail: description.detail
          })
          if (!result.approved) {
            this.store.finishToolCall(toolRowId, {
              status: 'denied',
              resultPreview: result.note ? `用户拒绝：${result.note}` : '用户拒绝了这次操作。'
            })
            this.emit({ type: 'group-changed', groupId: input.groupId })
            return `用户拒绝了这次操作${result.note ? `，说明：${result.note}` : ''}。请调整方案，不要重复同一操作。`
          }
          this.store.markToolCallRunning(toolRowId)
        }

        if (options.abortSignal?.aborted || input.abortSignal.aborted) {
          this.store.finishToolCall(toolRowId, { status: 'error', resultPreview: '执行已中止。' })
          this.emit({ type: 'group-changed', groupId: input.groupId })
          return '执行已中止。'
        }

        const result = await action(options.abortSignal)
        this.store.finishToolCall(toolRowId, { status: 'done', resultPreview: result })
        this.emit({ type: 'group-changed', groupId: input.groupId })
        return result
      } catch (error) {
        const message = formatError(error)
        this.store.finishToolCall(toolRowId, { status: 'error', resultPreview: message })
        this.emit({ type: 'group-changed', groupId: input.groupId })
        return `工具执行失败：${message}`
      }
    }

    const snapshotBeforeWrite = (rawPath: string): { path: string; snapshotId: string } => {
      const before = workspace.readForSnapshot(rawPath)
      const existing = this.store.findSnapshot(input.runId, before.resolved.relative)
      if (existing) return { path: before.resolved.relative, snapshotId: existing.id }
      const created = this.store.insertSnapshot({
        groupId: input.groupId,
        runId: input.runId,
        assignmentId: input.assignmentId,
        path: before.resolved.relative,
        existed: before.existed,
        beforeText: before.text,
        afterHash: null
      })
      return { path: before.resolved.relative, snapshotId: created.id }
    }

    const writeWithSnapshot = async (rawPath: string, content: string): Promise<string> => {
      const { snapshotId, path } = snapshotBeforeWrite(rawPath)
      const resolved = workspace.write(rawPath, content)
      const after = workspace.readFileRelative(resolved.relative)
      this.store.updateSnapshotAfterHash(snapshotId, hashText(after))
      return `已写入 ${resolved.relative}（${content.length} 字符）。`
    }

    const editWithSnapshot = async (rawPath: string, oldText: string, newText: string): Promise<string> => {
      const { snapshotId } = snapshotBeforeWrite(rawPath)
      const resolved = workspace.edit(rawPath, oldText, newText)
      const after = workspace.readFileRelative(resolved.relative)
      this.store.updateSnapshotAfterHash(snapshotId, hashText(after))
      return `已修改 ${resolved.relative}。`
    }

    const readTools: ToolSet = {
      list_dir: tool({
        description:
          '列出群工作区中某个目录的文件和子目录（两层，自动跳过 node_modules/.git 等目录）。用于先了解工作区结构。',
        inputSchema: z.object({
          path: z.string().optional().describe('相对群工作区的目录路径，省略表示根目录')
        }),
        execute: async (args, options) =>
          executeWorkspaceTool('list_dir', args, options, () => workspace.list(args.path ?? '.'))
      }),
      read_file: tool({
        description:
          '读取群工作区内的文本文件。大文件请用 startLine/endLine 分段读取；一次最多返回 400 行。必须先读再改。',
        inputSchema: z.object({
          path: z.string().describe('相对群工作区的文件路径'),
          startLine: z.number().int().min(1).optional().describe('起始行号（从 1 开始）'),
          endLine: z.number().int().min(1).optional().describe('结束行号（包含）')
        }),
        execute: async (args, options) =>
          executeWorkspaceTool('read_file', args, options, () =>
            workspace.read(args.path, args.startLine, args.endLine)
          )
      }),
      search_files: tool({
        description: '在群工作区中按字面量搜索文本内容，返回匹配的文件、行号和该行内容。适合定位代码和文档。',
        inputSchema: z.object({
          query: z.string().min(1).describe('要搜索的字面量文本'),
          path: z.string().optional().describe('限定目录（相对工作区），省略表示整个工作区')
        }),
        execute: async (args, options) =>
          executeWorkspaceTool('search_files', args, options, () => workspace.search(args.query, args.path ?? '.'))
      })
    }

    const writeTools: ToolSet = {
      write_file: tool({
        description:
          '在群工作区内创建或覆盖一个文本文件。会自动创建父目录。写文件前应用会保存原文快照，便于撤销。优先使用 edit_file 做局部修改。',
        inputSchema: z.object({
          path: z.string().describe('相对群工作区的文件路径'),
          content: z.string().describe('完整的文件内容')
        }),
        execute: async (args, options) =>
          executeWorkspaceTool('write_file', args, options, async () => writeWithSnapshot(args.path, args.content))
      }),
      edit_file: tool({
        description:
          '对群工作区内的文本文件做精确替换：oldText 必须在文件中恰好出现一次。修改前应用会保存原文快照。',
        inputSchema: z.object({
          path: z.string().describe('相对群工作区的文件路径'),
          oldText: z.string().min(1).describe('要替换的原文，必须唯一且精确匹配'),
          newText: z.string().describe('替换后的文本')
        }),
        execute: async (args, options) =>
          executeWorkspaceTool('edit_file', args, options, async () =>
            editWithSnapshot(args.path, args.oldText, args.newText)
          )
      }),
      run_command: tool({
        description: `在群工作区内用 ${COMMAND_SHELL} 运行一条命令并返回退出码和输出。命令以工作区为当前目录，但 ${COMMAND_SHELL} 本身不是硬沙箱。适合运行测试、构建、搜索命令等。`,
        inputSchema: z.object({
          command: z.string().min(1).describe(`要执行的 ${COMMAND_SHELL} 命令`),
          cwd: z.string().optional().describe('命令的工作目录，省略表示工作区根目录')
        }),
        execute: async (args, options) =>
          executeWorkspaceTool('run_command', args, options, async (signal) => {
            const result = await workspace.runCommand(args.command, args.cwd, signal)
            return result.output
          })
      })
    }

    const tools: ToolSet = input.readOnly ? { ...readTools } : { ...readTools, ...writeTools }

    tools[input.terminal.name] = tool({
      description: input.terminal.description,
      inputSchema: input.terminal.schema,
      execute: async (args: any) => {
        if (terminalAccepted) return { accepted: true, message: '已经收到结果。' }
        terminalAttempted += 1
        try {
          const outcome = await input.terminal.handle(args)
          terminalMessage = outcome.message
          if (outcome.accepted) terminalAccepted = true
          return outcome
        } catch (error) {
          terminalMessage = `提交失败：${formatError(error)}`
          return { accepted: false, message: terminalMessage }
        }
      }
    })

    try {
      const result = streamText({
        model,
        system: input.system,
        prompt: input.prompt,
        tools,
        toolCallConcurrency: 1,
        stopWhen: [stepCountIs(input.maxTurns), () => terminalAccepted],
        maxRetries: 2,
        abortSignal: input.abortSignal,
        ...(providerOptions ? { providerOptions } : {})
      })
      for await (const part of result.fullStream) {
        if (part.type === 'text-delta') {
          text += part.text
          input.onText?.(text)
        } else if (part.type === 'finish-step') {
          reportedSteps += 1
          reportUsage(input, toUsage(part.usage))
        } else if (part.type === 'finish') {
          usage = toUsage(part.totalUsage)
        } else if (part.type === 'error') {
          streamError = part.error
        } else if (part.type === 'abort') {
          throw new Error(part.reason || '模型请求已中止。')
        }
      }
    } catch (error) {
      throw error
    }
    if (reportedSteps === 0) reportUsage(input, usage)
    if (streamError) throw streamError
    return { text, terminalAccepted, terminalAttempted, terminalMessage, usage }
  }
}
