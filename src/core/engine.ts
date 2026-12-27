import { existsSync, mkdirSync, copyFileSync, readFileSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import { z } from 'zod'
import {
  AGENT_INSTRUCTIONS_MAX_LENGTH,
  normalizeAgentInstructions
} from '../shared/instructions'
import { isReasoningEffort, type ReasoningEffort } from '../shared/reasoning'
import { resolveContextWindow } from '../shared/usage'
import type {
  AgentInput,
  AgentPublic,
  ApprovalDecisionInput,
  AssignmentDetail,
  AssignmentInfo,
  AssignmentStatus,
  AssignmentReport,
  EngineEvent,
  GroupCreateInput,
  GroupDetail,
  GroupInfo,
  GroupListItem,
  GroupMemberInfo,
  GroupMode,
  GroupUpdateInput,
  MessageInfo,
  ProviderInput,
  ProviderPublic,
  ProviderTestInput,
  ProviderTestResult,
  SendMessageInput,
  StreamPhase,
  TaskOverview,
  ToolPolicy,
  TurnUsageInfo,
  UsagePhase,
  WorkItemInfo
} from '../shared/types'
import { AgentRunner, type ToolAgentResult, type UsageSummary } from './agents'
import { ApprovalBroker } from './approvals'
import {
  planSchema,
  reportSchema,
  reviewSchema,
  validatePlanDraft,
  validateReportDraft,
  type PlanDraft,
  type ReportDraft,
  type ReviewDraft
} from './plans'
import {
  finalSummaryPrompt,
  finalSummarySystemPrompt,
  memberSystemPrompt,
  memberUserPrompt,
  plannerSystemPrompt,
  plannerUserPrompt,
  renderTranscript,
  reviewerPrompt,
  reviewerSystemPrompt
} from './prompts'
import { listProviderModels, normalizeBaseUrl, validateBaseUrl, type SecretCodec } from './providers'
import type { ProviderRecord, Store } from './store'
import {
  formatError,
  hashText,
  newId,
  normalizeColor,
  nowIso,
  titleFromMessage,
  truncateText
} from './util'
import { Workspace } from './workspace'

const MAX_PLAN_ASSIGNMENTS = 8
const MAX_REWORKS = 2
const READ_CONCURRENCY = 2
const EXECUTION_MAX_TURNS = 12
const EXECUTION_MAX_TOOLS = 30
const PLANNING_MAX_TURNS = 8
const PLANNING_MAX_TOOLS = 8
const REVIEW_MAX_TURNS = 6
const REVIEW_MAX_TOOLS = 8
const EXECUTION_TIMEOUT_MS = 10 * 60 * 1000
const MASTER_TIMEOUT_MS = 5 * 60 * 1000
const MAX_ATTACHMENTS = 8

class AsyncMutex {
  private tail: Promise<void> = Promise.resolve()

  async run<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void
    const previous = this.tail
    this.tail = new Promise<void>((resolveTail) => {
      release = resolveTail
    })
    await previous
    try {
      return await fn()
    } finally {
      release()
    }
  }
}

interface ActiveWorker {
  controller: AbortController
  promise: Promise<void>
  runId: string | null
}

interface WorkRuntime {
  workItemId: string
  groupId: string
  cancelled: boolean
  active: Map<string, ActiveWorker>
  finalizeController: AbortController | null
  finalizePromise: Promise<void> | null
  finishing: boolean
  pumpRunning: boolean
  pumpRequested: boolean
}

interface StreamHandle {
  onText: (text: string) => void
  finish: (error?: string) => void
}

export interface AppEngineOptions {
  store: Store
  secrets: SecretCodec
  defaultWorkspaceRoot: string
  emit?: (event: EngineEvent) => void
}

export class AppEngine {
  readonly store: Store
  private readonly secrets: SecretCodec
  private readonly defaultWorkspaceRoot: string
  private readonly emitEvent: (event: EngineEvent) => void
  private readonly runner: AgentRunner
  private readonly broker: ApprovalBroker
  private readonly groupLocks = new Map<string, AsyncMutex>()
  private readonly masterLocks = new Map<string, AsyncMutex>()
  private readonly workRuntimes = new Map<string, WorkRuntime>()
  private readonly planningGroups = new Set<string>()
  private disposed = false

  constructor(options: AppEngineOptions) {
    this.store = options.store
    this.secrets = options.secrets
    this.defaultWorkspaceRoot = options.defaultWorkspaceRoot
    this.emitEvent = options.emit ?? (() => undefined)
    this.broker = new ApprovalBroker(this.store, (event) => this.emitEvent(event))
    this.runner = new AgentRunner(this.store, this.broker, (event) => this.emitEvent(event))
  }

  private emit(event: EngineEvent): void {
    try {
      this.emitEvent(event)
    } catch {
      // A listener failure must never break orchestration.
    }
  }

  private groupLock(groupId: string): AsyncMutex {
    let lock = this.groupLocks.get(groupId)
    if (!lock) {
      lock = new AsyncMutex()
      this.groupLocks.set(groupId, lock)
    }
    return lock
  }

  private masterLock(groupId: string): AsyncMutex {
    let lock = this.masterLocks.get(groupId)
    if (!lock) {
      lock = new AsyncMutex()
      this.masterLocks.set(groupId, lock)
    }
    return lock
  }

  private requireGroup(groupId: string): GroupInfo {
    const group = this.store.getGroup(groupId)
    if (!group) throw new Error('群聊不存在。')
    return group
  }

  private requireGroupDetail(groupId: string): GroupDetail {
    const detail = this.store.getGroupDetail(groupId)
    if (!detail) throw new Error('群聊不存在。')
    return detail
  }

  private decryptProviderKey(provider: ProviderRecord): string | null {
    if (!provider.apiKeyEnc) return null
    try {
      return this.secrets.decrypt(provider.apiKeyEnc)
    } catch {
      throw new Error('无法解密模型 API Key，请到“模型服务”重新填写。')
    }
  }

  private resolveAgentRuntime(agent: AgentPublic): {
    provider: ProviderRecord
    apiKey: string | null
  } {
    const provider = this.store.getProviderRecord(agent.providerId)
    if (!provider) throw new Error(`成员「${agent.name}」使用的模型服务已不存在。`)
    return { provider, apiKey: this.decryptProviderKey(provider) }
  }

  private usageRecorder(input: {
    groupId: string
    roundId: string
    phase: UsagePhase
    workItemId?: string | null
    assignmentId?: string | null
    runId?: string | null
    memberId: string
    memberName: string
    model: string
    providerName: string
    contextWindow?: number | null
  }): (usage: UsageSummary | null) => void {
    return (usage) => {
      const tokenCount = (value: number | undefined): number | null =>
        typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null
      const inputTokens = tokenCount(usage?.inputTokens)
      const outputTokens = tokenCount(usage?.outputTokens)
      const hasBreakdown = inputTokens !== null || outputTokens !== null
      const contextTokens = hasBreakdown ? (inputTokens ?? 0) + (outputTokens ?? 0) : null
      this.store.recordUsage({
        groupId: input.groupId,
        roundId: input.roundId,
        workItemId: input.workItemId ?? null,
        assignmentId: input.assignmentId ?? null,
        runId: input.runId ?? null,
        memberId: input.memberId,
        memberName: input.memberName,
        model: input.model,
        providerName: input.providerName,
        phase: input.phase,
        inputTokens,
        outputTokens,
        totalTokens: tokenCount(usage?.totalTokens) ?? (hasBreakdown ? contextTokens : null),
        contextTokens,
        contextWindow: contextTokens !== null ? resolveContextWindow(input.model, input.contextWindow) : null
      })
    }
  }

  // ---------------------------------------------------------------------------
  // Provider and member management
  // ---------------------------------------------------------------------------

  listProviders(): ProviderPublic[] {
    return this.store.listProviders()
  }

  saveProvider(input: ProviderInput): ProviderPublic {
    const name = input.name.trim()
    if (!name) throw new Error('请填写模型服务名称。')
    if (!['openai', 'anthropic', 'google'].includes(input.flavor)) throw new Error('不支持的模型服务类型。')
    const baseUrl = normalizeBaseUrl(input.flavor, input.baseUrl)
    const urlError = validateBaseUrl(baseUrl)
    if (urlError) throw new Error(urlError)
    const existing = input.id ? this.store.getProviderRecord(input.id) : null
    if (input.id && !existing) throw new Error('要编辑的模型服务不存在。')
    let apiKeyEnc = existing?.apiKeyEnc ?? null
    if (input.clearApiKey) apiKeyEnc = null
    else if (input.apiKey && input.apiKey.trim()) apiKeyEnc = this.secrets.encrypt(input.apiKey.trim())
    const modelIds = [...new Set((input.modelIds ?? existing?.modelIds ?? []).map((value) => value.trim()).filter(Boolean))]
    const saved = this.store.upsertProvider({
      id: input.id,
      name,
      flavor: input.flavor,
      baseUrl,
      apiKeyEnc,
      modelIds
    })
    return {
      id: saved.id,
      name: saved.name,
      flavor: saved.flavor,
      baseUrl: saved.baseUrl,
      modelIds: saved.modelIds,
      hasKey: Boolean(saved.apiKeyEnc),
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt
    }
  }

  removeProvider(id: string): void {
    this.store.removeProvider(id)
  }

  async testProvider(input: ProviderTestInput): Promise<ProviderTestResult> {
    if (!['openai', 'anthropic', 'google'].includes(input.flavor)) throw new Error('不支持的模型服务类型。')
    const baseUrl = normalizeBaseUrl(input.flavor, input.baseUrl)
    const urlError = validateBaseUrl(baseUrl)
    if (urlError) throw new Error(urlError)
    let storedKey: string | null = null
    if (input.id && (!input.apiKey || !input.apiKey.trim())) {
      const existing = this.store.getProviderRecord(input.id)
      if (existing) storedKey = this.decryptProviderKey(existing)
    }
    return listProviderModels({ ...input, baseUrl }, storedKey)
  }

  listAgents(): AgentPublic[] {
    return this.store.listAgents()
  }

  saveAgent(input: AgentInput): AgentPublic {
    const name = input.name.trim()
    if (!name) throw new Error('请给成员起个名字。')
    if (name.length > 40) throw new Error('成员名字不能超过 40 个字符。')
    const providerId = input.providerId.trim()
    const model = input.model.trim()
    if (!providerId) throw new Error('请选择模型服务。')
    if (!model) throw new Error('请填写或选择模型 ID。')
    if (input.id && !this.store.getAgent(input.id)) throw new Error('要编辑的 AI 成员不存在。')
    if (
      input.contextWindow !== undefined &&
      input.contextWindow !== null &&
      (!Number.isInteger(input.contextWindow) || input.contextWindow < 1 || input.contextWindow > 1_000_000_000)
    ) {
      throw new Error('上下文窗口必须是 1 到 10 亿之间的整数。')
    }
    const instructions =
      input.instructions === undefined ? undefined : normalizeAgentInstructions(input.instructions)
    if (instructions !== undefined && instructions.length > AGENT_INSTRUCTIONS_MAX_LENGTH) {
      throw new Error(`调用说明不能超过 ${AGENT_INSTRUCTIONS_MAX_LENGTH} 个字符。`)
    }
    return this.store.upsertAgent({
      id: input.id,
      name,
      role: input.role.trim().slice(0, 60),
      persona: input.persona.trim().slice(0, 4000),
      instructions,
      providerId,
      model,
      reasoningEffort: input.reasoningEffort ?? 'auto',
      contextWindow: input.contextWindow,
      avatarColor: normalizeColor(input.avatarColor, name)
    })
  }

  setAgentReasoningEffort(id: string, reasoningEffort: ReasoningEffort): AgentPublic {
    if (!isReasoningEffort(reasoningEffort)) throw new Error('不支持的推理强度。')
    if (!this.store.getAgent(id)) throw new Error('AI 成员不存在。')
    return this.store.setAgentReasoningEffort(id, reasoningEffort)
  }

  setAgentInstructions(id: string, instructions: string): AgentPublic {
    const normalized = normalizeAgentInstructions(instructions)
    if (normalized.length > AGENT_INSTRUCTIONS_MAX_LENGTH) {
      throw new Error(`调用说明不能超过 ${AGENT_INSTRUCTIONS_MAX_LENGTH} 个字符。`)
    }
    if (!this.store.getAgent(id)) throw new Error('AI 成员不存在。')
    return this.store.setAgentInstructions(id, normalized)
  }

  removeAgent(id: string): void {
    this.store.removeAgent(id)
  }

  // ---------------------------------------------------------------------------
  // Groups
  // ---------------------------------------------------------------------------

  listGroups(): GroupListItem[] {
    return this.store.listGroups()
  }

  getGroupDetail(groupId: string): GroupDetail {
    return this.requireGroupDetail(groupId)
  }

  createGroup(input: GroupCreateInput): GroupDetail {
    const name = input.name.trim()
    if (!name) throw new Error('请填写群名。')
    if (name.length > 60) throw new Error('群名不能超过 60 个字符。')
    const memberIds = [...new Set(input.memberIds)]
    if (memberIds.length < 2) throw new Error('至少需要主控和一名执行成员。')
    if (!memberIds.includes(input.masterMemberId)) throw new Error('主控必须是群成员。')
    const workspacePath = this.resolveNewWorkspacePath(input.workspacePath, name)
    const created = this.store.createGroup(
      {
        name,
        topic: input.topic.trim().slice(0, 2000),
        memberIds,
        masterMemberId: input.masterMemberId,
        mode: input.mode,
        toolPolicy: input.toolPolicy
      },
      workspacePath
    )
    try {
      new Workspace(workspacePath)
    } catch (error) {
      this.store.removeGroup(created.id)
      throw error
    }
    const detail = this.requireGroupDetail(created.id)
    this.emit({ type: 'groups-changed' })
    return detail
  }

  updateGroup(groupId: string, input: GroupUpdateInput): GroupDetail {
    const current = this.requireGroup(groupId)
    const changingMembers = Boolean(input.memberIds || input.masterMemberId)
    if (changingMembers && this.planningGroups.has(groupId)) {
      throw new Error('主控正在规划这个群的任务，请等它给出计划后再更换主控或调整成员。')
    }
    if (changingMembers && this.store.hasUnresolvedWork(groupId)) {
      throw new Error('当前群有未结束的工作项，暂时不能更换主控或调整成员。请先完成、重试或取消该工作项。')
    }
    if (input.name !== undefined && !input.name.trim()) throw new Error('群名不能为空。')
    if (input.name && input.name.length > 60) throw new Error('群名不能超过 60 个字符。')
    if (input.memberIds && input.masterMemberId && !input.memberIds.includes(input.masterMemberId)) {
      throw new Error('主控必须是群成员。')
    }
    if (input.memberIds && input.masterMemberId === undefined && !input.memberIds.includes(current.masterMemberId)) {
      throw new Error('更换成员时也要保留或重新指定主控。')
    }
    if (input.memberIds) {
      for (const memberId of input.memberIds) {
        if (!this.store.getAgent(memberId)) throw new Error('所选 AI 成员不存在。')
      }
      if (new Set(input.memberIds).size < 2) throw new Error('至少需要主控和一名执行成员。')
    }
    const updated = this.store.updateGroup(groupId, {
      ...input,
      name: input.name?.trim(),
      topic: input.topic?.trim()
    })
    if (input.masterMemberId && input.masterMemberId !== current.masterMemberId) {
      this.emit({ type: 'group-changed', groupId })
    }
    // Touch the detail so callers get the recomposed member list with the new master.
    this.emit({ type: 'groups-changed' })
    return this.requireGroupDetail(groupId)
  }

  removeGroup(groupId: string): void {
    this.requireGroup(groupId)
    if (this.planningGroups.has(groupId)) {
      throw new Error('主控正在规划这个群的任务，请稍后再删除。')
    }
    if (this.store.hasUnresolvedWork(groupId)) {
      throw new Error('当前群有未结束的工作项，请先完成或取消后再删除群。')
    }
    if (this.activeRuntimeForGroup(groupId)) {
      throw new Error('当前群仍有任务在收尾，请稍后再删除。')
    }
    this.store.removeGroup(groupId)
    this.groupLocks.delete(groupId)
    this.masterLocks.delete(groupId)
    this.emit({ type: 'groups-changed' })
  }

  private safeFolderName(name: string): string {
    const cleaned = name
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/g, '')
    return cleaned.slice(0, 36) || '无限'
  }

  private pathRelation(first: string, second: string): boolean {
    const left = resolve(first)
    const right = resolve(second)
    const rel = relative(process.platform === 'win32' ? left.toLowerCase() : left, process.platform === 'win32' ? right.toLowerCase() : right)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  }

  private resolveNewWorkspacePath(inputPath: string | undefined, groupName: string): string {
    const existingGroups = this.store.listGroups()
    if (inputPath && inputPath.trim()) {
      const target = resolve(inputPath.trim())
      if (!existsSync(target)) throw new Error('所选工作区文件夹不存在，请重新选择。')
      if (!statSync(target).isDirectory()) throw new Error('所选工作区不是文件夹。')
      for (const group of existingGroups) {
        if (this.pathRelation(target, group.workspacePath) || this.pathRelation(group.workspacePath, target)) {
          throw new Error(`这个工作区与群「${group.name}」的工作区重叠，请换一个文件夹。`)
        }
      }
      return target
    }
    mkdirSync(this.defaultWorkspaceRoot, { recursive: true })
    const base = join(this.defaultWorkspaceRoot, this.safeFolderName(groupName))
    let candidate = base
    let index = 2
    while (existsSync(candidate) || existingGroups.some((group) => this.pathRelation(candidate, group.workspacePath))) {
      candidate = `${base} ${index}`
      index += 1
    }
    new Workspace(candidate)
    return candidate
  }

  // ---------------------------------------------------------------------------
  // Messages
  // ---------------------------------------------------------------------------

  async sendMessage(input: SendMessageInput): Promise<MessageInfo> {
    const group = this.requireGroup(input.groupId)
    const text = input.text.trim()
    if (!text) throw new Error('消息不能为空。')
    if (text.length > 30_000) throw new Error('消息太长，请控制在 30000 字以内。')
    const messageId = newId('msg')
    const mentionIds = this.resolveMentionIds(group, text, input.mentionIds ?? [])
    const attachments = this.copyAttachments(group, messageId, input.attachments ?? [])
    const message = this.store.appendMessage({
      id: messageId,
      groupId: group.id,
      authorType: 'user',
      authorId: null,
      authorName: '你',
      authorColor: null,
      kind: 'text',
      content: text,
      payload: { mentions: mentionIds, attachments },
      handled: false
    })
    this.emit({ type: 'group-changed', groupId: group.id })
    void this.kickGroup(group.id)
    return message
  }

  private resolveMentionIds(group: GroupInfo, text: string, explicit: string[]): string[] {
    const result = new Set<string>()
    const valid = new Set(group.members.map((member) => member.memberId))
    for (const id of explicit) {
      if (valid.has(id)) result.add(id)
    }
    if (text.includes('@主控')) result.add(group.masterMemberId)
    for (const member of group.members) {
      if (member.name && text.includes(`@${member.name}`)) result.add(member.memberId)
    }
    return [...result]
  }

  private copyAttachments(group: GroupInfo, messageId: string, paths: string[]): Array<{ name: string; relativePath: string; size: number }> {
    if (!paths.length) return []
    if (paths.length > MAX_ATTACHMENTS) throw new Error(`一次最多添加 ${MAX_ATTACHMENTS} 个附件。`)
    const targetDir = join(group.workspacePath, '.ai-group', 'inbox', messageId)
    mkdirSync(targetDir, { recursive: true })
    return paths.map((rawPath) => {
      if (!isAbsolute(rawPath)) throw new Error('附件路径必须是绝对路径。')
      if (!existsSync(rawPath)) throw new Error(`附件不存在：${rawPath}`)
      const stat = statSync(rawPath)
      if (!stat.isFile()) throw new Error(`附件不是文件：${rawPath}`)
      if (stat.size > 80 * 1024 * 1024) throw new Error(`附件超过 80 MB：${basename(rawPath)}`)
      const safeName = basename(rawPath).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') || 'attachment'
      const target = join(targetDir, safeName)
      copyFileSync(rawPath, target)
      return {
        name: safeName,
        relativePath: `.ai-group/inbox/${messageId}/${safeName}`,
        size: stat.size
      }
    })
  }

  private activeRuntimeForGroup(groupId: string): WorkRuntime | null {
    for (const runtime of this.workRuntimes.values()) {
      if (runtime.groupId === groupId) return runtime
    }
    return null
  }

  private openStream(
    groupId: string,
    phase: StreamPhase,
    author: { id: string; name: string; color: string | null }
  ): StreamHandle {
    const streamId = newId('stream')
    let lastText = ''
    let finished = false
    const emitUpdate = (text: string, done: boolean, error?: string): void => {
      this.emit({
        type: 'stream',
        groupId,
        streamId,
        phase,
        authorId: author.id,
        authorName: author.name,
        authorColor: author.color,
        text,
        done,
        ...(error ? { error } : {})
      })
    }
    emitUpdate('', false)
    return {
      onText: (text: string) => {
        if (finished || text === lastText) return
        lastText = text
        emitUpdate(text, false)
      },
      finish: (error?: string) => {
        if (finished) return
        finished = true
        emitUpdate(lastText, true, error)
      }
    }
  }

  private postSystemMessage(groupId: string, content: string, usage?: TurnUsageInfo | null): MessageInfo {
    const message = this.store.appendMessage({
      groupId,
      authorType: 'system',
      authorId: null,
      authorName: '系统',
      authorColor: null,
      kind: 'system',
      content: truncateText(content, 4000),
      payload: { error: content, ...(usage ? { usage } : {}) },
      handled: true
    })
    this.emit({ type: 'group-changed', groupId })
    return message
  }

  private postMasterText(groupId: string, text: string, usage?: TurnUsageInfo | null): MessageInfo {
    const group = this.requireGroup(groupId)
    const master = group.members.find((member) => member.memberId === group.masterMemberId)
    if (!master) throw new Error('群主控不存在。')
    const message = this.store.appendMessage({
      groupId,
      authorType: 'member',
      authorId: master.memberId,
      authorName: master.name,
      authorColor: master.avatarColor,
      kind: 'text',
      content: text,
      payload: { ...(usage ? { usage } : {}) },
      handled: true
    })
    this.emit({ type: 'group-changed', groupId })
    return message
  }

  private workspaceTreeSafe(workspaceRoot: string): string {
    try {
      return new Workspace(workspaceRoot).list('.')
    } catch (error) {
      return `（无法读取工作区：${formatError(error)}）`
    }
  }

  private transcriptBefore(groupId: string, seq: number, limit = 24): string {
    const messages = this.store
      .listMessages(groupId)
      .filter((message) => message.seq < seq)
      .slice(-limit)
    return renderTranscript(messages)
  }

  private currentTranscript(groupId: string, limit = 20): string {
    const messages = this.store
      .recentMessages(groupId, limit + 8)
      .filter((message) => message.kind !== 'plan')
      .filter((message) => !(message.authorType === 'user' && !message.handled))
      .slice(-limit)
    return renderTranscript(messages)
  }

  // ---------------------------------------------------------------------------
  // Planning turn and message queue
  // ---------------------------------------------------------------------------

  private async kickGroup(groupId: string): Promise<void> {
    if (this.disposed) return
    const lock = this.groupLock(groupId)
    await lock.run(async () => {
      for (;;) {
        if (this.disposed) return
        if (!this.store.getGroup(groupId)) return
        if (this.activeRuntimeForGroup(groupId)) return
        const unresolved = this.store.getUnresolvedWorkItem(groupId)
        if (unresolved) return
        const queued = this.store.listQueuedUserMessages(groupId)
        if (!queued.length) return
        const message = queued[0]
        this.store.markMessageHandled(message.id)
        this.emit({ type: 'group-changed', groupId })
        try {
          await this.planForMessage(groupId, message)
        } catch (error) {
          this.postSystemMessage(groupId, `主控规划失败：${formatError(error)}`, this.store.summarizeRound(message.id))
        }
      }
    })
  }

  private async planForMessage(groupId: string, message: MessageInfo): Promise<void> {
    const group = this.requireGroup(groupId)
    const masterMember = group.members.find((member) => member.memberId === group.masterMemberId)
    if (!masterMember) throw new Error('找不到主控成员。')
    const masterAgent = this.store.getAgent(group.masterMemberId)
    if (!masterAgent) throw new Error('主控成员的资料不存在。')
    const { provider, apiKey } = this.resolveAgentRuntime(masterAgent)
    const recordPlanUsage = this.usageRecorder({
      groupId,
      roundId: message.id,
      phase: 'plan',
      memberId: masterMember.memberId,
      memberName: masterMember.name,
      model: masterAgent.model,
      providerName: masterAgent.providerName,
      contextWindow: masterAgent.contextWindow
    })
    const mentions = (message.payload.mentions ?? []).filter((id) => group.members.some((member) => member.memberId === id))
    const mentionedMembers = group.members.filter((member) => mentions.includes(member.memberId))
    const transcript = this.transcriptBefore(groupId, message.seq)
    const workspaceTree = this.workspaceTreeSafe(group.workspacePath)
    const attachments = (message.payload.attachments ?? []).map((attachment) => attachment.relativePath)
    const stream = this.openStream(groupId, 'plan', {
      id: masterMember.memberId,
      name: masterMember.name,
      color: masterMember.avatarColor
    })
    let acceptedPlan: PlanDraft | null = null
    let lastPlanError: string | null = null

    this.planningGroups.add(groupId)
    let result: ToolAgentResult
    try {
      result = await this.masterLock(groupId).run(async () => {
        return this.runner.runToolAgent({
          provider,
          apiKey,
          modelId: masterAgent.model,
          reasoningEffort: masterAgent.reasoningEffort,
          onUsage: recordPlanUsage,
          system: plannerSystemPrompt(
            masterMember.name,
            masterMember.role,
            masterAgent.persona,
            masterAgent.instructions
          ),
          prompt: plannerUserPrompt({
            groupName: group.name,
            groupTopic: group.topic,
            workspaceRoot: group.workspacePath,
            workspaceTree,
            members: group.members,
            masterId: group.masterMemberId,
            userMessage: message,
            mentionedMembers,
            transcript,
            attachments
          }),
          workspaceRoot: group.workspacePath,
          groupId,
          workItemId: '',
          assignmentId: '',
          runId: newId('planrun'),
          memberId: masterMember.memberId,
          memberName: masterMember.name,
          memberColor: masterMember.avatarColor,
          readOnly: true,
          toolPolicy: 'standard',
          terminal: {
            name: 'submit_plan',
            description:
              '提交本次派工计划。只有用户要求动手工作时才调用；计划会展示成带 @成员 的派工卡。若信息不足或只是闲聊，请直接用文字回复并不要调用本工具。',
            schema: planSchema,
            handle: async (input) => {
              const parsed = planSchema.safeParse(input)
              if (!parsed.success) {
                lastPlanError = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('；')
                return { accepted: false, message: `计划格式不完整：${lastPlanError}` }
              }
              const fresh = this.store.getGroup(groupId)
              if (!fresh) {
                lastPlanError = '群聊已经不存在。'
                return { accepted: false, message: lastPlanError }
              }
              const freshMentions = (message.payload.mentions ?? []).filter((id) =>
                fresh.members.some((member) => member.memberId === id)
              )
              const errors = validatePlanDraft(parsed.data, {
                members: fresh.members,
                masterMemberId: fresh.masterMemberId,
                mentionedMemberIds: freshMentions
              })
              if (errors.length) {
                lastPlanError = errors.join(' ')
                return { accepted: false, message: `计划未通过校验：${errors.map((error) => `- ${error}`).join(' ')} 请修正后重新调用 submit_plan。` }
              }
              acceptedPlan = parsed.data
              lastPlanError = null
              return {
                accepted: true,
                message: `计划已校验通过：${parsed.data.assignments.length} 个子任务。`
              }
            }
          },
          maxTurns: PLANNING_MAX_TURNS,
          maxToolCalls: PLANNING_MAX_TOOLS,
          abortSignal: AbortSignal.timeout(MASTER_TIMEOUT_MS),
          onText: stream.onText
        })
      })
      stream.finish()
    } catch (error) {
      stream.finish(formatError(error))
      this.planningGroups.delete(groupId)
      throw error
    } finally {
      this.planningGroups.delete(groupId)
    }

    const plan = acceptedPlan as PlanDraft | null
    if (!result.terminalAccepted || !plan) {
      const usage = this.store.summarizeRound(message.id)
      if (lastPlanError) {
        this.postSystemMessage(groupId, `主控生成的计划没有通过校验：${lastPlanError}`, usage)
      } else if (result.text.trim()) {
        this.postMasterText(groupId, result.text.trim(), usage)
      } else {
        this.postSystemMessage(
          groupId,
          '主控这次没有给出文字回复，也没有提交计划。请再发一次，或检查主控模型是否支持工具调用。',
          usage
        )
      }
      return
    }

    const freshGroup = this.requireGroup(groupId)
    const status = freshGroup.mode === 'auto' ? 'active' : 'awaiting_approval'
    const workItem = this.store.createPlanWorkItem({
      groupId,
      title: titleFromMessage(message.content),
      summary: plan.summary,
      sourceMessageId: message.id,
      masterMemberId: freshGroup.masterMemberId,
      status,
      plan
    })
    this.emit({ type: 'group-changed', groupId })
    if (status === 'active') {
      this.startScheduler(workItem.id)
    }
  }

  // ---------------------------------------------------------------------------
  // Scheduler
  // ---------------------------------------------------------------------------

  private startScheduler(workItemId: string): void {
    if (this.disposed) return
    if (this.workRuntimes.has(workItemId)) return
    const item = this.store.getWorkItem(workItemId)
    if (!item || item.status !== 'active') return
    const runtime: WorkRuntime = {
      workItemId,
      groupId: item.groupId,
      cancelled: false,
      active: new Map(),
      finalizeController: null,
      finalizePromise: null,
      finishing: false,
      pumpRunning: false,
      pumpRequested: false
    }
    this.workRuntimes.set(workItemId, runtime)
    this.schedulePump(workItemId)
  }

  private schedulePump(workItemId: string): void {
    const runtime = this.workRuntimes.get(workItemId)
    if (!runtime || runtime.cancelled || runtime.finishing) return
    if (runtime.pumpRunning) {
      runtime.pumpRequested = true
      return
    }
    runtime.pumpRunning = true
    try {
      let safely = 0
      do {
        runtime.pumpRequested = false
        this.pumpWork(runtime)
        safely += 1
      } while (runtime.pumpRequested && safely < 30 && !runtime.finishing && !runtime.cancelled)
    } finally {
      runtime.pumpRunning = false
    }
  }

  private pumpWork(runtime: WorkRuntime): void {
    if (runtime.cancelled || runtime.finishing) return
    const item = this.store.getWorkItem(runtime.workItemId)
    if (!item || item.status !== 'active') return
    const group = this.store.getGroup(item.groupId)
    if (!group) return

    // Propagate blocked dependencies transitively before starting new work.
    for (let pass = 0; pass <= item.assignments.length; pass += 1) {
      const assignments = this.store.listAssignments(item.id)
      const byKey = new Map(assignments.map((assignment) => [assignment.key, assignment]))
      let changed = false
      for (const assignment of assignments) {
        if (assignment.status !== 'pending') continue
        const missing = assignment.dependsOn
          .map((key) => byKey.get(key))
          .filter((dependency) => dependency && (dependency.status === 'blocked' || dependency.status === 'cancelled'))
        if (!missing.length) continue
        const names = missing.map((dependency) => dependency!.key).join('、')
        this.store.updateAssignment(assignment.id, {
          status: 'blocked',
          error: `前置任务 ${names} 未完成，无法开始。`,
          completedAt: nowIso()
        })
        changed = true
        this.emit({ type: 'group-changed', groupId: group.id })
      }
      if (!changed) break
    }

    let assignments = this.store.listAssignments(item.id)
    const byKey = new Map(assignments.map((assignment) => [assignment.key, assignment]))
    const readOnlyById = new Map(assignments.map((assignment) => [assignment.id, assignment]))
    let activeReads = 0
    let activeWrite = false
    for (const assignmentId of runtime.active.keys()) {
      const assignment = readOnlyById.get(assignmentId)
      if (!assignment) continue
      if (assignment.readOnly) activeReads += 1
      else activeWrite = true
    }

    for (const assignment of assignments) {
      if (assignment.status !== 'pending' || runtime.active.has(assignment.id)) continue
      const deps = assignment.dependsOn.map((key) => byKey.get(key))
      if (deps.some((dependency) => !dependency || dependency.status !== 'done')) continue
      if (assignment.readOnly) {
        if (activeReads >= READ_CONCURRENCY) continue
        this.launchAssignment(runtime, assignment)
        activeReads += 1
      } else {
        if (activeWrite) continue
        this.launchAssignment(runtime, assignment)
        activeWrite = true
      }
    }

    if (runtime.active.size > 0) return

    assignments = this.store.listAssignments(item.id)
    const stuck = assignments.filter((assignment) => assignment.status === 'pending')
    if (stuck.length) {
      for (const assignment of stuck) {
        this.store.updateAssignment(assignment.id, {
          status: 'blocked',
          error: '依赖关系无法满足，调度已停止。',
          completedAt: nowIso()
        })
      }
      assignments = this.store.listAssignments(item.id)
      this.emit({ type: 'group-changed', groupId: group.id })
    }

    const allDone = assignments.every((assignment) => assignment.status === 'done')
    if (allDone) {
      this.beginFinalization(runtime)
      return
    }
    const allSettled = assignments.every((assignment) =>
      ['done', 'blocked', 'cancelled'].includes(assignment.status)
    )
    if (allSettled) {
      this.markWorkNeedsAttention(runtime, '存在未完成的子任务，请查看任务详情后重试或取消这个工作项。')
    }
  }

  private launchAssignment(runtime: WorkRuntime, assignment: AssignmentInfo): void {
    const entry: ActiveWorker = {
      controller: new AbortController(),
      promise: Promise.resolve(),
      runId: null
    }
    runtime.active.set(assignment.id, entry)
    entry.promise = this.runAssignmentWorker(runtime, assignment, entry)
      .catch((error) => {
        if (runtime.cancelled) return
        const current = this.store.getAssignment(assignment.id)
        if (!current || ['done', 'blocked', 'cancelled'].includes(current.status)) return
        this.store.updateAssignment(assignment.id, {
          status: 'blocked',
          error: `执行异常：${formatError(error)}`,
          completedAt: nowIso()
        })
        this.emit({ type: 'group-changed', groupId: runtime.groupId })
        this.postSystemMessage(
          runtime.groupId,
          `子任务 ${assignment.key}「${assignment.title}」执行异常：${formatError(error)}`
        )
      })
      .finally(() => {
        runtime.active.delete(assignment.id)
        this.schedulePump(runtime.workItemId)
      })
  }

  private beginFinalization(runtime: WorkRuntime): void {
    if (runtime.finishing || runtime.cancelled) return
    runtime.finishing = true
    const item = this.store.getWorkItem(runtime.workItemId)
    if (!item) return
    this.store.updateWorkItem(item.id, { status: 'finalizing', error: null })
    this.emit({ type: 'group-changed', groupId: runtime.groupId })
    const controller = new AbortController()
    runtime.finalizeController = controller
    runtime.finalizePromise = this.generateFinalSummary(runtime, controller)
  }

  private markWorkNeedsAttention(runtime: WorkRuntime, reason: string): void {
    if (runtime.cancelled) return
    const item = this.store.getWorkItem(runtime.workItemId)
    if (!item) return
    if (item.status !== 'active' && item.status !== 'finalizing') return
    this.store.updateWorkItem(item.id, { status: 'needs_attention', error: reason })
    this.emit({ type: 'group-changed', groupId: runtime.groupId })
    this.postSystemMessage(runtime.groupId, `工作项「${item.title}」需要处理：${reason}`)
    this.releaseRuntime(runtime)
  }

  private releaseRuntime(runtime: WorkRuntime): void {
    if (this.workRuntimes.get(runtime.workItemId) === runtime) {
      this.workRuntimes.delete(runtime.workItemId)
    }
  }

  private blockAssignment(
    runtime: WorkRuntime,
    assignmentId: string,
    message: string,
    options: { notify?: boolean } = {}
  ): void {
    if (runtime.cancelled) return
    const assignment = this.store.getAssignment(assignmentId)
    if (!assignment || ['done', 'cancelled', 'blocked'].includes(assignment.status)) return
    this.store.updateAssignment(assignmentId, {
      status: 'blocked',
      error: message,
      completedAt: nowIso()
    })
    this.emit({ type: 'group-changed', groupId: runtime.groupId })
    if (options.notify !== false) {
      this.postSystemMessage(
        runtime.groupId,
        `子任务 ${assignment.key}「${assignment.title}」需要处理：${message}`
      )
    }
  }

  private async runAssignmentWorker(
    runtime: WorkRuntime,
    initialAssignment: AssignmentInfo,
    active: ActiveWorker
  ): Promise<void> {
    const assignmentId = initialAssignment.id
    try {
      for (;;) {
        if (runtime.cancelled || active.controller.signal.aborted) return
        const current = this.store.getAssignment(assignmentId)
        if (!current || ['done', 'blocked', 'cancelled'].includes(current.status)) return
        const workItem = this.store.getWorkItem(runtime.workItemId)
        if (!workItem || workItem.status !== 'active') return
        const group = this.store.getGroup(runtime.groupId)
        if (!group) {
          this.blockAssignment(runtime, assignmentId, '群聊不存在，无法继续执行。')
          return
        }

        const attempt = current.attempt + 1
        this.store.updateAssignment(assignmentId, {
          status: 'running',
          attempt,
          error: null,
          startedAt: nowIso(),
          completedAt: null
        })
        const run = this.store.createRun({
          groupId: group.id,
          workItemId: workItem.id,
          assignmentId,
          memberId: current.assigneeId,
          memberName: current.assigneeName,
          attempt
        })
        active.runId = run.id
        this.emit({ type: 'group-changed', groupId: group.id })

        const stream = this.openStream(group.id, 'execute', {
          id: current.assigneeId,
          name: current.assigneeName,
          color: current.assigneeColor
        })
        const timeoutSignal = AbortSignal.timeout(EXECUTION_TIMEOUT_MS)
        const abortSignal = AbortSignal.any([active.controller.signal, timeoutSignal])
        let acceptedReport: ReportDraft | null = null
        let lastReportError: string | null = null
        let result: ToolAgentResult

        try {
          const assignee = this.store.getAgent(current.assigneeId)
          if (!assignee) throw new Error('执行成员的资料不存在。')
          const { provider, apiKey } = this.resolveAgentRuntime(assignee)
          const recordWorkerUsage = this.usageRecorder({
            groupId: group.id,
            roundId: workItem.sourceMessageId,
            phase: 'execute',
            workItemId: workItem.id,
            assignmentId,
            runId: run.id,
            memberId: assignee.id,
            memberName: assignee.name,
            model: assignee.model,
            providerName: assignee.providerName,
            contextWindow: assignee.contextWindow
          })
          const workspace = new Workspace(group.workspacePath)
          const sourceMessage = workItem.sourceMessageId
            ? this.store.getMessage(workItem.sourceMessageId)
            : null
          const allAssignments = this.store.listAssignments(workItem.id)
          const dependencyReports = current.dependsOn
            .map((key) => allAssignments.find((assignment) => assignment.key === key))
            .filter((assignment): assignment is AssignmentInfo => Boolean(assignment))
            .map((assignment) => ({
              key: assignment.key,
              title: assignment.title,
              assigneeName: assignment.assigneeName,
              status: assignment.status,
              summary: assignment.report?.summary ?? '（没有可用的报告）',
              artifacts: (assignment.report?.artifacts ?? []).map((artifact) => artifact.path)
            }))
          const workspaceTree = this.workspaceTreeSafe(group.workspacePath)
          result = await this.runner.runToolAgent({
            provider,
            apiKey,
            modelId: assignee.model,
            reasoningEffort: assignee.reasoningEffort,
            onUsage: recordWorkerUsage,
            system: memberSystemPrompt({
              name: current.assigneeName,
              role: current.assigneeRole,
              persona: assignee.persona,
              instructions: assignee.instructions,
              groupName: group.name,
              groupTopic: group.topic,
              readOnly: current.readOnly,
              toolPolicy: group.toolPolicy
            }),
            prompt: memberUserPrompt({
              assignment: current,
              workItemTitle: workItem.title,
              workItemSummary: workItem.summary,
              sourceMessage: sourceMessage?.content ?? workItem.title,
              previousReviewNote: current.reviewNote,
              transcript: this.currentTranscript(group.id, 16),
              dependencyReports,
              workspaceTree,
              attachments: (sourceMessage?.payload.attachments ?? []).map((attachment) => attachment.relativePath)
            }),
            workspaceRoot: group.workspacePath,
            groupId: group.id,
            workItemId: workItem.id,
            assignmentId,
            runId: run.id,
            memberId: current.assigneeId,
            memberName: current.assigneeName,
            memberColor: current.assigneeColor,
            readOnly: current.readOnly,
            toolPolicy: group.toolPolicy,
            terminal: {
              name: 'submit_report',
              description:
                '提交本次子任务的完成报告。必须调用它来结束任务；如果卡住，把 status 设为 blocked。产物必须列出真实存在的工作区相对路径文件。',
              schema: reportSchema,
              handle: async (input) => {
                const parsed = reportSchema.safeParse(input)
                if (!parsed.success) {
                  lastReportError = parsed.error.issues
                    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
                    .join('；')
                  return { accepted: false, message: `报告格式不符合要求：${lastReportError}` }
                }
                const draftErrors = validateReportDraft(parsed.data)
                if (draftErrors.length) {
                  lastReportError = draftErrors.join(' ')
                  return { accepted: false, message: `报告未通过校验：${lastReportError}` }
                }
                const normalizedArtifacts: Array<{ path: string; note?: string }> = []
                for (const artifact of parsed.data.artifacts) {
                  try {
                    const resolved = workspace.resolvePath(artifact.path)
                    if (!existsSync(resolved.absolute) || !statSync(resolved.absolute).isFile()) {
                      lastReportError = `产物文件不存在：${artifact.path}`
                      return { accepted: false, message: lastReportError }
                    }
                    normalizedArtifacts.push({
                      path: resolved.relative,
                      ...(artifact.note ? { note: artifact.note } : {})
                    })
                  } catch (error) {
                    lastReportError = `产物路径不合法：${artifact.path}（${formatError(error)}）`
                    return { accepted: false, message: lastReportError }
                  }
                }
                lastReportError = null
                acceptedReport = { ...parsed.data, artifacts: normalizedArtifacts }
                return { accepted: true, message: '报告已通过格式校验。' }
              }
            },
            maxTurns: EXECUTION_MAX_TURNS,
            maxToolCalls: EXECUTION_MAX_TOOLS,
            abortSignal,
            onText: stream.onText
          })
          stream.finish()
        } catch (error) {
          stream.finish(formatError(error))
          if (active.controller.signal.aborted) {
            this.store.finishRun(run.id, { status: 'cancelled', error: '执行已中止。' })
            return
          }
          if (timeoutSignal.aborted) {
            const message = '单次执行超过 10 分钟，已中断。请重试或缩小任务范围。'
            this.store.finishRun(run.id, { status: 'error', error: message })
            this.blockAssignment(runtime, assignmentId, message)
            return
          }
          const message = formatError(error)
          this.store.finishRun(run.id, { status: 'error', error: message })
          this.blockAssignment(runtime, assignmentId, `执行失败：${message}`)
          return
        }

        if (runtime.cancelled || active.controller.signal.aborted) {
          this.store.finishRun(run.id, { status: 'cancelled', error: '执行已中止。' })
          return
        }
        if (timeoutSignal.aborted && !result.terminalAccepted) {
          const message = '单次执行超过 10 分钟，已中断。请重试或缩小任务范围。'
          this.store.finishRun(run.id, { status: 'error', error: message })
          this.blockAssignment(runtime, assignmentId, message)
          return
        }

        if (lastReportError) {
          const message = `成员提交的报告未通过校验：${lastReportError}`
          this.store.finishRun(run.id, { status: 'error', error: message })
          this.blockAssignment(runtime, assignmentId, message)
          return
        }
        if (!result.terminalAccepted || !acceptedReport) {
          if (result.text.trim()) {
            acceptedReport = { summary: result.text.trim(), status: 'done', artifacts: [] }
          } else {
            const message = '成员这次没有提交报告，也没有留下文字结果。请检查模型是否支持工具调用后重试。'
            this.store.finishRun(run.id, { status: 'error', error: message })
            this.blockAssignment(runtime, assignmentId, message)
            return
          }
        }

        const report: AssignmentReport = {
          summary: acceptedReport.summary,
          status: acceptedReport.status,
          artifacts: acceptedReport.artifacts,
          createdAt: nowIso(),
          runId: run.id,
          attempt
        }
        this.store.finishRun(run.id, { status: 'done', usage: result.usage ?? undefined })
        this.store.transaction(() => {
          this.store.updateAssignment(assignmentId, {
            status: 'awaiting_review',
            report,
            error: null
          })
          this.store.appendMessage({
            groupId: group.id,
            authorType: 'member',
            authorId: current.assigneeId,
            authorName: current.assigneeName,
            authorColor: current.assigneeColor,
            kind: 'report',
            content: report.summary,
            payload: { report },
            workItemId: workItem.id,
            assignmentId,
            handled: true
          })
        })
        this.emit({ type: 'group-changed', groupId: group.id })

        if (runtime.cancelled || active.controller.signal.aborted) return
        const outcome = await this.reviewAssignment(runtime, assignmentId, group, report, active)
        if (!outcome) return
        if (outcome.decision === 'rework' && !outcome.blocked) continue
        return
      }
    } catch (error) {
      if (runtime.cancelled || active.controller.signal.aborted) return
      const message = formatError(error)
      const activeRunId = active.runId
      if (activeRunId) this.store.finishRun(activeRunId, { status: 'error', error: message })
      this.blockAssignment(runtime, assignmentId, `执行异常：${message}`)
    } finally {
      active.runId = null
    }
  }

  private async reviewAssignment(
    runtime: WorkRuntime,
    assignmentId: string,
    group: GroupInfo,
    report: AssignmentReport,
    active: ActiveWorker
  ): Promise<{ decision: 'accept' | 'rework' | 'escalate'; blocked: boolean } | null> {
    const current = this.store.getAssignment(assignmentId)
    const workItem = this.store.getWorkItem(runtime.workItemId)
    if (!current || !workItem) return null
    if (runtime.cancelled || active.controller.signal.aborted) return null
    const masterMember = group.members.find((member) => member.memberId === group.masterMemberId)
    const masterAgent = this.store.getAgent(group.masterMemberId)
    if (!masterMember || !masterAgent) {
      this.blockAssignment(runtime, assignmentId, '找不到主控，无法验收子任务。')
      return null
    }
    let acceptedReview: ReviewDraft | null = null
    let lastReviewError: string | null = null
    const stream = this.openStream(group.id, 'review', {
      id: masterMember.memberId,
      name: masterMember.name,
      color: masterMember.avatarColor
    })
    const timeoutSignal = AbortSignal.timeout(MASTER_TIMEOUT_MS)
    const signal = AbortSignal.any([active.controller.signal, timeoutSignal])
    const reviewRunId = newId('reviewrun')
    const recordReviewUsage = this.usageRecorder({
      groupId: group.id,
      roundId: workItem.sourceMessageId,
      phase: 'review',
      workItemId: workItem.id,
      assignmentId,
      runId: reviewRunId,
      memberId: masterMember.memberId,
      memberName: masterMember.name,
      model: masterAgent.model,
      providerName: masterAgent.providerName,
      contextWindow: masterAgent.contextWindow
    })

    try {
      const result = await this.masterLock(group.id).run(async () => {
        if (signal.aborted) throw new Error('验收已中止。')
        const latestAssignment = this.store.getAssignment(assignmentId)
        const latestWorkItem = this.store.getWorkItem(runtime.workItemId)
        if (!latestAssignment || !latestWorkItem) throw new Error('任务数据不存在。')
        const { provider, apiKey } = this.resolveAgentRuntime(masterAgent)
        const toolLog = this.store
          .listToolCallsByAssignment(assignmentId)
          .filter((call) => call.runId === report.runId)
        return this.runner.runToolAgent({
          provider,
          apiKey,
          modelId: masterAgent.model,
          reasoningEffort: masterAgent.reasoningEffort,
          onUsage: recordReviewUsage,
          system: reviewerSystemPrompt(
            masterMember.name,
            masterMember.role,
            masterAgent.persona,
            masterAgent.instructions
          ),
          prompt: reviewerPrompt({
            groupName: group.name,
            groupTopic: group.topic,
            workspaceRoot: group.workspacePath,
            workspaceTree: this.workspaceTreeSafe(group.workspacePath),
            workItemTitle: latestWorkItem.title,
            workItemSummary: latestWorkItem.summary,
            assignment: latestAssignment,
            assigneeInstructions:
              this.store.getAgent(latestAssignment.assigneeId)?.instructions ?? '',
            reportSummary: report.summary,
            reportStatus: report.status,
            artifacts: report.artifacts,
            toolLog,
            reworkCount: latestAssignment.reworkCount,
            previousReviewNote: latestAssignment.reviewNote
          }),
          workspaceRoot: group.workspacePath,
          groupId: group.id,
          workItemId: workItem.id,
          assignmentId,
          runId: reviewRunId,
          memberId: masterMember.memberId,
          memberName: masterMember.name,
          memberColor: masterMember.avatarColor,
          readOnly: true,
          toolPolicy: 'standard',
          terminal: {
            name: 'submit_review',
            description:
              '提交对这个子任务的验收结论。blocked 报告不能 accept；rework 和 escalate 必须填写具体 feedback。',
            schema: reviewSchema,
            handle: async (input) => {
              const parsed = reviewSchema.safeParse(input)
              if (!parsed.success) {
                lastReviewError = parsed.error.issues
                  .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
                  .join('；')
                return { accepted: false, message: `验收结果格式不正确：${lastReviewError}` }
              }
              const feedback = (parsed.data.feedback ?? '').trim()
              if (parsed.data.decision !== 'accept' && !feedback) {
                lastReviewError = '要求返工或升级给用户时必须写 feedback。'
                return { accepted: false, message: lastReviewError }
              }
              if (parsed.data.decision === 'accept' && report.status === 'blocked') {
                lastReviewError = '成员的报告状态是 blocked，不能直接通过验收。'
                return { accepted: false, message: lastReviewError }
              }
              lastReviewError = null
              acceptedReview = { decision: parsed.data.decision, feedback }
              return { accepted: true, message: '验收结果已记录。' }
            }
          },
          maxTurns: REVIEW_MAX_TURNS,
          maxToolCalls: REVIEW_MAX_TOOLS,
          abortSignal: signal,
          onText: stream.onText
        })
      })
      stream.finish()
      if (runtime.cancelled || active.controller.signal.aborted) return null
      if (!result.terminalAccepted || !acceptedReview) {
        const reason =
          lastReviewError ||
          result.terminalMessage ||
          '主控没有提交验收结论。请确认主控模型支持工具调用。'
        this.blockAssignment(runtime, assignmentId, `主控验收失败：${reason}`)
        return null
      }
      const review = acceptedReview as ReviewDraft
      const feedback = (review.feedback ?? '').trim()
      if (review.decision === 'accept') {
        this.store.updateAssignment(assignmentId, {
          status: 'done',
          reviewDecision: 'accept',
          reviewNote: feedback || null,
          error: null,
          completedAt: nowIso()
        })
        this.emit({ type: 'group-changed', groupId: group.id })
        return { decision: 'accept', blocked: false }
      }
      if (review.decision === 'rework') {
        const latest = this.store.getAssignment(assignmentId)
        if (!latest) return null
        if (latest.reworkCount >= MAX_REWORKS) {
          const message = `主控已经要求返工 ${MAX_REWORKS} 次，仍未通过验收，需要用户介入。`
          this.store.updateAssignment(assignmentId, {
            status: 'blocked',
            reviewDecision: 'rework',
            reviewNote: feedback,
            error: message,
            completedAt: nowIso()
          })
          this.emit({ type: 'group-changed', groupId: group.id })
          this.postSystemMessage(group.id, `子任务 ${latest.key}「${latest.title}」需要处理：${message}`)
          return { decision: 'rework', blocked: true }
        }
        this.store.updateAssignment(assignmentId, {
          status: 'rework',
          reworkCount: latest.reworkCount + 1,
          reviewDecision: 'rework',
          reviewNote: feedback,
          error: null,
          completedAt: null
        })
        this.emit({ type: 'group-changed', groupId: group.id })
        return { decision: 'rework', blocked: false }
      }
      const latest = this.store.getAssignment(assignmentId)
      const message = feedback || '主控请求用户介入。'
      this.store.updateAssignment(assignmentId, {
        status: 'blocked',
        reviewDecision: 'escalate',
        reviewNote: feedback || null,
        error: message,
        completedAt: nowIso()
      })
      this.emit({ type: 'group-changed', groupId: group.id })
      this.postSystemMessage(
        group.id,
        `子任务 ${latest?.key ?? ''}「${latest?.title ?? ''}」被主控升级：${message}`
      )
      return { decision: 'escalate', blocked: true }
    } catch (error) {
      stream.finish(formatError(error))
      if (runtime.cancelled || active.controller.signal.aborted) return null
      if (timeoutSignal.aborted) {
        this.blockAssignment(runtime, assignmentId, '主控验收超过 5 分钟，已中断，不能视为通过。')
      } else {
        this.blockAssignment(runtime, assignmentId, `主控验收失败：${formatError(error)}`)
      }
      return null
    }
  }

  private async generateFinalSummary(runtime: WorkRuntime, controller: AbortController): Promise<void> {
    let stream: StreamHandle | null = null
    try {
      const workItem = this.store.getWorkItem(runtime.workItemId)
      if (!workItem || workItem.status !== 'finalizing' || runtime.cancelled) return
      const group = this.store.getGroup(runtime.groupId)
      if (!group) throw new Error('群聊不存在。')
      const masterMember = group.members.find((member) => member.memberId === group.masterMemberId)
      const masterAgent = this.store.getAgent(group.masterMemberId)
      if (!masterMember || !masterAgent) throw new Error('找不到主控。')
      const { provider, apiKey } = this.resolveAgentRuntime(masterAgent)
      const recordSummaryUsage = this.usageRecorder({
        groupId: group.id,
        roundId: workItem.sourceMessageId,
        phase: 'summary',
        workItemId: workItem.id,
        memberId: masterMember.memberId,
        memberName: masterMember.name,
        model: masterAgent.model,
        providerName: masterAgent.providerName,
        contextWindow: masterAgent.contextWindow
      })
      const sourceMessage = this.store.getMessage(workItem.sourceMessageId)
      stream = this.openStream(group.id, 'summary', {
        id: masterMember.memberId,
        name: masterMember.name,
        color: masterMember.avatarColor
      })
      const timeoutSignal = AbortSignal.timeout(MASTER_TIMEOUT_MS)
      const signal = AbortSignal.any([controller.signal, timeoutSignal])
      const result = await this.masterLock(group.id).run(async () => {
        if (signal.aborted) throw new Error('主控汇总已中止。')
        return this.runner.completeText({
          provider,
          apiKey,
          modelId: masterAgent.model,
          reasoningEffort: masterAgent.reasoningEffort,
          onUsage: recordSummaryUsage,
          system: finalSummarySystemPrompt(masterAgent.instructions),
          prompt: finalSummaryPrompt({
            groupName: group.name,
            userRequest: sourceMessage?.content ?? workItem.title,
            workItem
          }),
          abortSignal: signal,
          onText: stream!.onText
        })
      })
      stream.finish()
      if (runtime.cancelled || controller.signal.aborted) return
      const text = result.text.trim()
      if (!text) throw new Error('主控没有生成最终汇报。')
      const usage = this.store.summarizeRound(workItem.sourceMessageId)
      this.store.transaction(() => {
        this.store.updateWorkItem(runtime.workItemId, {
          status: 'completed',
          error: null,
          completedAt: nowIso()
        })
        this.store.appendMessage({
          groupId: group.id,
          authorType: 'member',
          authorId: masterMember.memberId,
          authorName: masterMember.name,
          authorColor: masterMember.avatarColor,
          kind: 'summary',
          content: text,
          payload: usage ? { usage } : {},
          workItemId: runtime.workItemId,
          handled: true
        })
      })
      this.emit({ type: 'group-changed', groupId: group.id })
      this.releaseRuntime(runtime)
      void this.kickGroup(group.id)
    } catch (error) {
      const message = formatError(error)
      stream?.finish(message)
      if (runtime.cancelled || controller.signal.aborted) return
      const workItem = this.store.getWorkItem(runtime.workItemId)
      if (workItem) {
        this.store.updateWorkItem(runtime.workItemId, {
          status: 'needs_attention',
          error: `主控生成最终汇报失败：${message}`
        })
        this.emit({ type: 'group-changed', groupId: runtime.groupId })
        this.postSystemMessage(runtime.groupId, `主控生成最终汇报失败：${message}`)
      }
      this.releaseRuntime(runtime)
    }
  }

  // ---------------------------------------------------------------------------
  // Work item actions
  // ---------------------------------------------------------------------------

  approvePlan(workItemId: string): void {
    const item = this.store.getWorkItem(workItemId)
    if (!item) throw new Error('工作项不存在。')
    if (item.status !== 'awaiting_approval') throw new Error('这个计划已经不在等待确认状态。')
    this.store.updateWorkItem(workItemId, { status: 'active', error: null })
    this.emit({ type: 'group-changed', groupId: item.groupId })
    this.startScheduler(workItemId)
  }

  requestChanges(workItemId: string, feedback: string): void {
    const item = this.store.getWorkItem(workItemId)
    if (!item) throw new Error('工作项不存在。')
    if (item.status !== 'awaiting_approval') throw new Error('只有等待确认的计划才能提交调整意见。')
    const note = feedback.trim()
    if (!note) throw new Error('请填写调整意见。')
    const previousUsage = this.store.summarizeRound(item.sourceMessageId)
    if (previousUsage && item.planMessageId) {
      this.store.attachUsageToMessage(item.planMessageId, previousUsage)
    }
    this.store.transaction(() => {
      for (const assignment of this.store.listAssignments(workItemId)) {
        if (['pending', 'blocked'].includes(assignment.status)) {
          this.store.updateAssignment(assignment.id, {
            status: 'cancelled',
            error: '主控正在按用户意见调整计划。',
            completedAt: nowIso()
          })
        }
      }
      this.store.updateWorkItem(workItemId, {
        status: 'cancelled',
        error: '用户要求调整计划。',
        completedAt: nowIso()
      })
      this.store.appendMessage({
        groupId: item.groupId,
        authorType: 'user',
        authorId: null,
        authorName: '你',
        authorColor: null,
        kind: 'text',
        content: `请调整刚才的工作计划：${note}`,
        payload: {},
        handled: false
      })
    })
    this.emit({ type: 'group-changed', groupId: item.groupId })
    void this.kickGroup(item.groupId)
  }

  async cancelWork(workItemId: string): Promise<void> {
    const item = this.store.getWorkItem(workItemId)
    if (!item) throw new Error('工作项不存在。')
    if (item.status === 'cancelled') return
    if (item.status === 'completed') throw new Error('这个工作项已经完成，不能中止。')
    const runtime = this.workRuntimes.get(workItemId)
    if (runtime) {
      runtime.cancelled = true
      for (const worker of runtime.active.values()) {
        if (worker.runId) this.broker.cancelRun(worker.runId)
        worker.controller.abort()
      }
      runtime.finalizeController?.abort()
    }
    this.store.transaction(() => {
      for (const assignment of this.store.listAssignments(workItemId)) {
        if (!['done', 'cancelled', 'blocked'].includes(assignment.status)) {
          this.store.updateAssignment(assignment.id, {
            status: 'cancelled',
            error: '用户中止了工作项。',
            completedAt: nowIso()
          })
        }
      }
      this.store.updateWorkItem(workItemId, {
        status: 'cancelled',
        error: '用户中止了工作项。',
        completedAt: nowIso()
      })
    })
    this.emit({ type: 'group-changed', groupId: item.groupId })
    if (runtime) {
      const waits: Promise<unknown>[] = [...runtime.active.values()].map((worker) => worker.promise)
      if (runtime.finalizePromise) waits.push(runtime.finalizePromise)
      await Promise.allSettled(waits)
      this.releaseRuntime(runtime)
    }
    this.postSystemMessage(
      item.groupId,
      `你中止了工作项「${item.title}」。`,
      this.store.summarizeRound(item.sourceMessageId)
    )
    void this.kickGroup(item.groupId)
  }

  retryWork(workItemId: string): void {
    const item = this.store.getWorkItem(workItemId)
    if (!item) throw new Error('工作项不存在。')
    if (item.status !== 'needs_attention') throw new Error('只有“需处理”的工作项可以重试。')
    if (this.workRuntimes.has(workItemId)) throw new Error('这个工作项还在收尾，请稍后再重试。')
    this.store.transaction(() => {
      for (const assignment of this.store.listAssignments(workItemId)) {
        if (['blocked', 'cancelled', 'running', 'awaiting_review', 'rework'].includes(assignment.status)) {
          this.store.updateAssignment(assignment.id, {
            status: 'pending',
            report: null,
            error: null,
            startedAt: null,
            completedAt: null
          })
        }
      }
      this.store.updateWorkItem(workItemId, {
        status: 'active',
        error: null,
        completedAt: null
      })
    })
    this.emit({ type: 'group-changed', groupId: item.groupId })
    this.startScheduler(workItemId)
  }

  async stopAssignment(assignmentId: string): Promise<void> {
    const assignment = this.store.getAssignment(assignmentId)
    if (!assignment) throw new Error('子任务不存在。')
    if (assignment.status === 'done' || assignment.status === 'cancelled') return
    const item = this.store.getWorkItem(assignment.workItemId)
    if (!item) throw new Error('工作项不存在。')
    if (item.status !== 'active') throw new Error('只有执行中的工作项可以中止单个子任务。')
    const runtime = this.workRuntimes.get(item.id)
    const worker = runtime?.active.get(assignmentId)
    if (worker) {
      if (worker.runId) this.broker.cancelRun(worker.runId)
      worker.controller.abort()
    }
    this.store.updateAssignment(assignmentId, {
      status: 'cancelled',
      error: '用户中止了这个子任务。',
      completedAt: nowIso()
    })
    this.emit({ type: 'group-changed', groupId: item.groupId })
    if (worker) await worker.promise.catch(() => undefined)
    this.postSystemMessage(item.groupId, `你中止了子任务 ${assignment.key}「${assignment.title}」。`)
    if (runtime && !runtime.cancelled) this.schedulePump(runtime.workItemId)
  }

  assignmentDetail(assignmentId: string): AssignmentDetail {
    const detail = this.store.getAssignmentDetail(assignmentId)
    if (!detail) throw new Error('子任务不存在。')
    return detail
  }

  respondApproval(input: ApprovalDecisionInput): void {
    this.broker.respond(input)
  }

  taskOverview(): TaskOverview {
    return this.store.getTaskOverview()
  }

  hasInFlightActivity(): boolean {
    return this.workRuntimes.size > 0 || this.planningGroups.size > 0
  }

  restoreSnapshot(snapshotId: string): { status: 'restored' | 'conflict' | 'missing'; message: string } {
    const snapshot = this.store.getSnapshotRecord(snapshotId)
    if (!snapshot) return { status: 'missing', message: '没有找到这条文件快照。' }
    const group = this.store.getGroup(snapshot.groupId)
    if (!group) return { status: 'missing', message: '所属群聊已不存在。' }
    if (!existsSync(group.workspacePath)) {
      return { status: 'missing', message: '群工作区文件夹已不存在。' }
    }
    try {
      const workspace = new Workspace(group.workspacePath)
      const resolved = workspace.resolvePath(snapshot.path, { forWrite: true })
      if (!existsSync(resolved.absolute) || !statSync(resolved.absolute).isFile()) {
        return { status: 'conflict', message: '文件在写入后又被删除或替换，无法安全恢复。' }
      }
      const current = readFileSync(resolved.absolute, 'utf8')
      if (!snapshot.afterHash || hashText(current) !== snapshot.afterHash) {
        return { status: 'conflict', message: '文件在这次写入后又被修改过，无法安全恢复。请先手动检查文件。' }
      }
      if (snapshot.existed) {
        if (snapshot.beforeText === null) return { status: 'missing', message: '原始快照内容缺失。' }
        workspace.writeTextAt(resolved.absolute, snapshot.beforeText)
      } else {
        workspace.deleteAt(resolved.absolute)
      }
      this.store.deleteSnapshot(snapshot.id)
      this.emit({ type: 'group-changed', groupId: group.id })
      return {
        status: 'restored',
        message: snapshot.existed ? `已恢复 ${snapshot.path} 到修改前的内容。` : `已删除本次新建的 ${snapshot.path}。`
      }
    } catch (error) {
      return { status: 'conflict', message: `恢复失败：${formatError(error)}` }
    }
  }

  recover(): void {
    this.store.recoverInterruptedWork()
    for (const group of this.store.listGroups()) {
      if (this.store.hasUnresolvedWork(group.id)) continue
      void this.kickGroup(group.id)
    }
  }

  shutdown(): void {
    if (this.disposed) return
    this.disposed = true
    this.broker.cancelAll()
    for (const runtime of this.workRuntimes.values()) {
      runtime.cancelled = true
      for (const worker of runtime.active.values()) worker.controller.abort()
      runtime.finalizeController?.abort()
    }
    this.workRuntimes.clear()
    try {
      this.store.recoverInterruptedWork()
    } catch {
      // The database may already be closing.
    }
  }
}
