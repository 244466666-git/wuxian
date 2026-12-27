import type { ReasoningEffort } from './reasoning'

export type ProviderFlavor = 'openai' | 'anthropic' | 'google'

export interface ProviderPublic {
  id: string
  name: string
  flavor: ProviderFlavor
  baseUrl: string
  modelIds: string[]
  hasKey: boolean
  createdAt: string
  updatedAt: string
}

export interface ProviderInput {
  id?: string
  name: string
  flavor: ProviderFlavor
  baseUrl: string
  apiKey?: string
  clearApiKey?: boolean
  modelIds?: string[]
}

export interface ProviderTestInput {
  id?: string
  name?: string
  flavor: ProviderFlavor
  baseUrl: string
  apiKey?: string
}

export interface ProviderTestResult {
  models: string[]
}

export interface AgentPublic {
  id: string
  name: string
  role: string
  persona: string
  instructions: string
  providerId: string
  providerName: string
  flavor: ProviderFlavor
  model: string
  reasoningEffort: ReasoningEffort
  contextWindow: number | null
  avatarColor: string
  createdAt: string
  updatedAt: string
}

export interface AgentInput {
  id?: string
  name: string
  role: string
  persona: string
  instructions?: string
  providerId: string
  model: string
  reasoningEffort: ReasoningEffort
  contextWindow?: number | null
  avatarColor: string
}

export type GroupMode = 'confirm' | 'auto'
export type ToolPolicy = 'conservative' | 'standard' | 'auto'

export interface GroupMemberInfo {
  memberId: string
  name: string
  role: string
  persona: string
  instructions: string
  model: string
  providerName: string
  reasoningEffort: ReasoningEffort
  avatarColor: string
  updatedAt: string
  isMaster: boolean
}

export interface GroupInfo {
  id: string
  name: string
  topic: string
  workspacePath: string
  masterMemberId: string
  mode: GroupMode
  toolPolicy: ToolPolicy
  members: GroupMemberInfo[]
  createdAt: string
  updatedAt: string
}

export interface LastMessageInfo {
  content: string
  authorName: string
  authorType: MessageAuthorType
  kind: MessageKind
  createdAt: string
}

export interface GroupTaskProgress {
  id: string
  title: string
  status: WorkItemStatus
  total: number
  done: number
  running: number
}

export interface GroupListItem {
  id: string
  name: string
  topic: string
  workspacePath: string
  masterMemberId: string
  masterName: string
  masterColor: string
  mode: GroupMode
  toolPolicy: ToolPolicy
  memberCount: number
  createdAt: string
  updatedAt: string
  lastMessage: LastMessageInfo | null
  activeWork: GroupTaskProgress | null
}

export interface GroupCreateInput {
  name: string
  topic: string
  workspacePath?: string
  memberIds: string[]
  masterMemberId: string
  mode: GroupMode
  toolPolicy: ToolPolicy
}

export interface GroupUpdateInput {
  name?: string
  topic?: string
  memberIds?: string[]
  masterMemberId?: string
  mode?: GroupMode
  toolPolicy?: ToolPolicy
}

export interface AttachmentInfo {
  name: string
  relativePath: string
  size: number
}

export interface SendMessageInput {
  groupId: string
  text: string
  mentionIds?: string[]
  attachments?: string[]
}

export type MessageAuthorType = 'user' | 'member' | 'system'
export type MessageKind = 'text' | 'plan' | 'report' | 'summary' | 'system'

export interface ArtifactInfo {
  path: string
  note?: string
}

export interface AssignmentReport {
  summary: string
  status: 'done' | 'blocked'
  artifacts: ArtifactInfo[]
  createdAt: string
  runId?: string
  attempt?: number
}

export interface MessagePayload {
  mentions?: string[]
  attachments?: AttachmentInfo[]
  report?: AssignmentReport
  error?: string
  title?: string
  usage?: TurnUsageInfo
}

export interface MessageInfo {
  id: string
  groupId: string
  seq: number
  authorType: MessageAuthorType
  authorId: string | null
  authorName: string
  authorColor: string | null
  kind: MessageKind
  content: string
  payload: MessagePayload
  workItemId: string | null
  assignmentId: string | null
  createdAt: string
  handled: boolean
}

export type WorkItemStatus =
  | 'awaiting_approval'
  | 'active'
  | 'finalizing'
  | 'completed'
  | 'needs_attention'
  | 'cancelled'

export type AssignmentStatus =
  | 'pending'
  | 'running'
  | 'awaiting_review'
  | 'rework'
  | 'done'
  | 'blocked'
  | 'cancelled'

export interface AssignmentInfo {
  id: string
  workItemId: string
  key: string
  orderIndex: number
  title: string
  brief: string
  assigneeId: string
  assigneeName: string
  assigneeRole: string
  assigneeColor: string
  readOnly: boolean
  dependsOn: string[]
  acceptance: string[]
  status: AssignmentStatus
  attempt: number
  reworkCount: number
  report: AssignmentReport | null
  reviewNote: string | null
  reviewDecision: 'accept' | 'rework' | 'escalate' | null
  error: string | null
  startedAt: string | null
  completedAt: string | null
  updatedAt: string
}

export interface WorkItemInfo {
  id: string
  groupId: string
  groupName: string
  title: string
  summary: string
  planMessageId: string
  sourceMessageId: string
  masterMemberId: string
  masterName: string
  masterColor: string
  status: WorkItemStatus
  error: string | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
  assignments: AssignmentInfo[]
}

export interface ApprovalInfo {
  id: string
  groupId: string
  groupName: string
  runId: string | null
  assignmentId: string | null
  memberId: string | null
  memberName: string
  memberColor: string | null
  toolCallId: string | null
  toolName: string
  title: string
  detail: string
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'cancelled'
  note: string | null
  createdAt: string
  decidedAt: string | null
}

export interface GroupDetail {
  group: GroupInfo
  messages: MessageInfo[]
  workItems: WorkItemInfo[]
  approvals: ApprovalInfo[]
}

export interface RunInfo {
  id: string
  groupId: string
  workItemId: string
  assignmentId: string
  memberId: string
  memberName: string
  attempt: number
  status: 'running' | 'done' | 'error' | 'blocked' | 'interrupted' | 'cancelled'
  error: string | null
  usage: {
    inputTokens?: number
    outputTokens?: number
    totalTokens?: number
  } | null
  startedAt: string
  endedAt: string | null
}

export type UsagePhase = 'plan' | 'execute' | 'review' | 'summary'

export interface ContextUsageInfo {
  tokens: number
  window: number
  usedPercent: number
  remainingPercent: number
  phase: UsagePhase
  recordedAt: string
}

export interface ModelUsageInfo {
  memberId: string
  memberName: string
  model: string
  providerName: string
  calls: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  context: ContextUsageInfo | null
}

export interface UsagePhaseInfo {
  phase: UsagePhase
  calls: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
}

export interface TurnUsageInfo {
  roundId: string
  calls: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  models: ModelUsageInfo[]
  phases: UsagePhaseInfo[]
  partial: boolean
  unavailable: boolean
  updatedAt: string
}

export interface ToolCallInfo {
  id: string
  runId: string
  groupId: string
  toolCallId: string
  name: string
  argsPreview: string
  resultPreview: string | null
  status: 'running' | 'done' | 'error' | 'denied' | 'awaiting_approval'
  createdAt: string
  finishedAt: string | null
}

export interface SnapshotInfo {
  id: string
  groupId: string
  runId: string | null
  assignmentId: string | null
  path: string
  existed: boolean
  createdAt: string
}

export interface AssignmentDetail {
  assignment: AssignmentInfo
  workItem: WorkItemInfo
  group: {
    id: string
    name: string
    workspacePath: string
  }
  runs: RunInfo[]
  toolCalls: ToolCallInfo[]
  snapshots: SnapshotInfo[]
}

export interface WorkOverviewItem {
  id: string
  groupId: string
  groupName: string
  title: string
  summary: string
  status: WorkItemStatus
  masterName: string
  createdAt: string
  updatedAt: string
  total: number
  done: number
  running: number
  blocked: number
}

export interface TaskOverview {
  workItems: WorkOverviewItem[]
  approvals: ApprovalInfo[]
}

export interface AppInfo {
  version: string
  dataPath: string
  platform: string
  defaultWorkspaceRoot: string
}

export type StreamPhase = 'plan' | 'review' | 'execute' | 'summary' | 'reply'

export type EngineEvent =
  | { type: 'group-changed'; groupId: string }
  | { type: 'groups-changed' }
  | {
      type: 'stream'
      groupId: string
      streamId: string
      phase: StreamPhase
      authorId: string
      authorName: string
      authorColor: string | null
      text: string
      done: boolean
      error?: string
    }

export interface ApprovalDecisionInput {
  approvalId: string
  decision: 'approved' | 'denied'
  note?: string
}

export interface ProviderTypes {
  list: () => Promise<ProviderPublic[]>
  save: (input: ProviderInput) => Promise<ProviderPublic>
  remove: (id: string) => Promise<void>
  test: (input: ProviderTestInput) => Promise<ProviderTestResult>
}

export interface AgentTypes {
  list: () => Promise<AgentPublic[]>
  save: (input: AgentInput) => Promise<AgentPublic>
  setInstructions: (id: string, instructions: string) => Promise<AgentPublic>
  setReasoningEffort: (id: string, effort: ReasoningEffort) => Promise<AgentPublic>
  remove: (id: string) => Promise<void>
}

export interface GroupTypes {
  list: () => Promise<GroupListItem[]>
  get: (id: string) => Promise<GroupDetail>
  create: (input: GroupCreateInput) => Promise<GroupDetail>
  update: (id: string, input: GroupUpdateInput) => Promise<GroupDetail>
  remove: (id: string) => Promise<void>
}

export interface WorkTypes {
  approvePlan: (workItemId: string) => Promise<void>
  requestChanges: (workItemId: string, feedback: string) => Promise<void>
  cancel: (workItemId: string) => Promise<void>
  retry: (workItemId: string) => Promise<void>
  stopAssignment: (assignmentId: string) => Promise<void>
  assignmentDetail: (assignmentId: string) => Promise<AssignmentDetail>
}

export interface AppApi {
  providers: ProviderTypes
  agents: AgentTypes
  groups: GroupTypes
  messages: {
    send: (input: SendMessageInput) => Promise<MessageInfo>
  }
  work: WorkTypes
  approvals: {
    respond: (input: ApprovalDecisionInput) => Promise<void>
  }
  tasks: {
    overview: () => Promise<TaskOverview>
  }
  snapshots: {
    restore: (snapshotId: string) => Promise<{ status: 'restored' | 'conflict' | 'missing'; message: string }>
  }
  app: {
    info: () => Promise<AppInfo>
    chooseDirectory: () => Promise<string | null>
    chooseFiles: () => Promise<string[]>
    openPath: (target: string) => Promise<void>
    revealPath: (target: string) => Promise<void>
    openExternal: (url: string) => Promise<void>
  }
  onEngineEvent: (callback: (event: EngineEvent) => void) => () => void
}
