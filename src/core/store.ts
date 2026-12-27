import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  AgentInput,
  AgentPublic,
  ApprovalInfo,
  AssignmentDetail,
  AssignmentInfo,
  AssignmentReport,
  AssignmentStatus,
  GroupCreateInput,
  GroupDetail,
  GroupInfo,
  GroupListItem,
  GroupMemberInfo,
  GroupMode,
  GroupTaskProgress,
  GroupUpdateInput,
  MessageInfo,
  MessageKind,
  MessagePayload,
  MessageAuthorType,
  ProviderFlavor,
  ProviderPublic,
  RunInfo,
  SnapshotInfo,
  TaskOverview,
  TurnUsageInfo,
  ToolCallInfo,
  ToolPolicy,
  UsagePhase,
  WorkItemInfo,
  WorkItemStatus,
  WorkOverviewItem
} from '../shared/types'
import { DEFAULT_REASONING_EFFORT, isReasoningEffort, type ReasoningEffort } from '../shared/reasoning'
import {
  AGENT_INSTRUCTIONS_MAX_LENGTH,
  normalizeAgentInstructions
} from '../shared/instructions'
import { contextUsagePercent } from '../shared/usage'
import type { PlanDraft } from './plans'
import { newId, nowIso, parseJson, truncateText } from './util'

type DbParam = null | number | bigint | string | NodeJS.ArrayBufferView

export interface ProviderRecord {
  id: string
  name: string
  flavor: ProviderFlavor
  baseUrl: string
  apiKeyEnc: string | null
  modelIds: string[]
  createdAt: string
  updatedAt: string
}

export interface WriteProviderInput {
  id?: string
  name: string
  flavor: ProviderFlavor
  baseUrl: string
  apiKeyEnc: string | null
  modelIds: string[]
}

export interface WriteAgentInput extends AgentInput {
  id?: string
}

export interface AppendMessageInput {
  id?: string
  groupId: string
  authorType: MessageAuthorType
  authorId: string | null
  authorName: string
  authorColor: string | null
  kind: MessageKind
  content: string
  payload?: MessagePayload
  workItemId?: string | null
  assignmentId?: string | null
  handled?: boolean
}

export interface CreatePlanWorkInput {
  groupId: string
  title: string
  summary: string
  sourceMessageId: string
  masterMemberId: string
  status: 'awaiting_approval' | 'active'
  plan: PlanDraft
}

export interface WorkItemPatch {
  status?: WorkItemStatus
  error?: string | null
  title?: string
  summary?: string
  completedAt?: string | null
}

export interface AssignmentPatch {
  status?: AssignmentStatus
  attempt?: number
  reworkCount?: number
  report?: AssignmentReport | null
  reviewNote?: string | null
  reviewDecision?: 'accept' | 'rework' | 'escalate' | null
  error?: string | null
  startedAt?: string | null
  completedAt?: string | null
}

export interface CreateApprovalInput {
  id?: string
  groupId: string
  runId: string | null
  assignmentId: string | null
  memberId: string | null
  memberName: string
  memberColor: string | null
  toolCallId: string | null
  toolName: string
  title: string
  detail: string
}

export interface SnapshotRecord extends SnapshotInfo {
  beforeText: string | null
  afterHash: string | null
}

interface SnapshotRow {
  id: string
  groupId: string
  runId: string | null
  assignmentId: string | null
  path: string
  existed: number
  beforeText: string | null
  afterHash: string | null
  createdAt: string
}

interface ProviderRow {
  id: string
  name: string
  flavor: ProviderFlavor
  base_url: string
  api_key_enc: string | null
  model_ids: string
  created_at: string
  updated_at: string
}

interface AgentRow {
  id: string
  name: string
  role: string
  persona: string
  instructions: string | null
  provider_id: string
  provider_name: string
  flavor: ProviderFlavor
  model: string
  reasoning_effort: string | null
  context_window: number | null
  avatar_color: string
  created_at: string
  updated_at: string
}

interface MessageRow {
  id: string
  group_id: string
  seq: number
  author_type: MessageAuthorType
  author_id: string | null
  author_name: string
  author_color: string | null
  kind: MessageKind
  content: string
  payload: string
  work_item_id: string | null
  assignment_id: string | null
  handled: number
  created_at: string
}

interface WorkItemRow {
  id: string
  group_id: string
  group_name: string | null
  title: string
  summary: string
  plan_message_id: string | null
  source_message_id: string
  master_member_id: string
  master_name: string
  master_color: string
  status: WorkItemStatus
  error: string | null
  created_at: string
  updated_at: string
  completed_at: string | null
}

interface AssignmentRow {
  id: string
  work_item_id: string
  key: string
  order_index: number
  title: string
  brief: string
  assignee_id: string
  assignee_name: string
  assignee_role: string
  assignee_color: string
  read_only: number
  depends_on: string
  acceptance: string
  status: AssignmentStatus
  attempt: number
  rework_count: number
  report: string | null
  review_note: string | null
  review_decision: 'accept' | 'rework' | 'escalate' | null
  error: string | null
  started_at: string | null
  completed_at: string | null
  updated_at: string
}

interface ApprovalRow {
  id: string
  group_id: string
  group_name: string | null
  run_id: string | null
  assignment_id: string | null
  member_id: string | null
  member_name: string
  member_color: string | null
  tool_call_id: string | null
  tool_name: string
  title: string
  detail: string
  status: ApprovalInfo['status']
  note: string | null
  created_at: string
  decided_at: string | null
}

const MIGRATION_1 = `
CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  flavor TEXT NOT NULL,
  base_url TEXT NOT NULL DEFAULT '',
  api_key_enc TEXT,
  model_ids TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  persona TEXT NOT NULL DEFAULT '',
  provider_id TEXT NOT NULL REFERENCES providers(id),
  model TEXT NOT NULL,
  avatar_color TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  topic TEXT NOT NULL DEFAULT '',
  workspace_path TEXT NOT NULL UNIQUE,
  master_member_id TEXT NOT NULL REFERENCES agents(id),
  mode TEXT NOT NULL DEFAULT 'confirm',
  tool_policy TEXT NOT NULL DEFAULT 'standard',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES agents(id),
  joined_at TEXT NOT NULL,
  PRIMARY KEY (group_id, member_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  author_type TEXT NOT NULL,
  author_id TEXT,
  author_name TEXT NOT NULL,
  author_color TEXT,
  kind TEXT NOT NULL,
  content TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  work_item_id TEXT,
  assignment_id TEXT,
  handled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (group_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_messages_group_seq ON messages(group_id, seq);

CREATE TABLE IF NOT EXISTS work_items (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  plan_message_id TEXT,
  source_message_id TEXT NOT NULL,
  master_member_id TEXT NOT NULL,
  master_name TEXT NOT NULL,
  master_color TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_work_items_group ON work_items(group_id, created_at);
CREATE INDEX IF NOT EXISTS idx_work_items_status ON work_items(status);

CREATE TABLE IF NOT EXISTS assignments (
  id TEXT PRIMARY KEY,
  work_item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  order_index INTEGER NOT NULL,
  title TEXT NOT NULL,
  brief TEXT NOT NULL,
  assignee_id TEXT NOT NULL,
  assignee_name TEXT NOT NULL,
  assignee_role TEXT NOT NULL DEFAULT '',
  assignee_color TEXT NOT NULL,
  read_only INTEGER NOT NULL DEFAULT 0,
  depends_on TEXT NOT NULL DEFAULT '[]',
  acceptance TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 0,
  rework_count INTEGER NOT NULL DEFAULT 0,
  report TEXT,
  review_note TEXT,
  review_decision TEXT,
  error TEXT,
  started_at TEXT,
  completed_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (work_item_id, key)
);
CREATE INDEX IF NOT EXISTS idx_assignments_work_item ON assignments(work_item_id, order_index);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  work_item_id TEXT NOT NULL,
  assignment_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  member_name TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  usage TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_assignment ON runs(assignment_id, started_at);

CREATE TABLE IF NOT EXISTS tool_calls (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  tool_call_id TEXT NOT NULL,
  name TEXT NOT NULL,
  args_preview TEXT NOT NULL DEFAULT '',
  result_preview TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tool_calls_run ON tool_calls(run_id, created_at);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  run_id TEXT,
  assignment_id TEXT,
  member_id TEXT,
  member_name TEXT NOT NULL,
  member_color TEXT,
  tool_call_id TEXT,
  tool_name TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  status TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_approvals_group ON approvals(group_id, created_at);

CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  run_id TEXT,
  assignment_id TEXT,
  path TEXT NOT NULL,
  existed INTEGER NOT NULL,
  before_text TEXT,
  after_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snapshots_assignment ON snapshots(assignment_id);
`

const MIGRATION_2 = `
ALTER TABLE agents ADD COLUMN reasoning_effort TEXT NOT NULL DEFAULT 'auto';
`

const MIGRATION_3 = `
ALTER TABLE agents ADD COLUMN context_window INTEGER;
CREATE TABLE IF NOT EXISTS usage_events (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  round_id TEXT NOT NULL,
  work_item_id TEXT,
  assignment_id TEXT,
  run_id TEXT,
  member_id TEXT NOT NULL,
  member_name TEXT NOT NULL,
  model TEXT NOT NULL,
  provider_name TEXT NOT NULL,
  phase TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  total_tokens INTEGER,
  context_tokens INTEGER,
  context_window INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_events_round ON usage_events(group_id, round_id, created_at);
`

const MIGRATION_4 = `
ALTER TABLE agents ADD COLUMN instructions TEXT NOT NULL DEFAULT '';
`

export interface RecordUsageInput {
  groupId: string
  roundId: string
  workItemId?: string | null
  assignmentId?: string | null
  runId?: string | null
  memberId: string
  memberName: string
  model: string
  providerName: string
  phase: UsagePhase
  inputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
  contextTokens: number | null
  contextWindow: number | null
}

interface UsageEventRow {
  id: string
  group_id: string
  round_id: string
  work_item_id: string | null
  assignment_id: string | null
  run_id: string | null
  member_id: string
  member_name: string
  model: string
  provider_name: string
  phase: UsagePhase
  input_tokens: number | null
  output_tokens: number | null
  total_tokens: number | null
  context_tokens: number | null
  context_window: number | null
  created_at: string
}

export class Store {
  readonly db: DatabaseSync
  private transactionDepth = 0

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA foreign_keys = ON;')
    if (path !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;')
      this.db.exec('PRAGMA synchronous = NORMAL;')
    }
    this.migrate()
  }

  close(): void {
    this.db.close()
  }

  transaction<T>(fn: () => T): T {
    const nested = this.transactionDepth > 0
    const savepoint = `dsh_sp_${this.transactionDepth}`
    this.db.exec(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN IMMEDIATE')
    this.transactionDepth += 1
    try {
      const result = fn()
      this.db.exec(nested ? `RELEASE ${savepoint}` : 'COMMIT')
      return result
    } catch (error) {
      try {
        this.db.exec(nested ? `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}` : 'ROLLBACK')
      } catch {
        // Preserve the original error.
      }
      throw error
    } finally {
      this.transactionDepth -= 1
    }
  }

  private migrate(): void {
    const version = Number(
      (this.db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined)?.user_version ?? 0
    )
    if (version < 1) {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db.exec(MIGRATION_1)
        this.db.exec('PRAGMA user_version = 1')
        this.db.exec('COMMIT')
      } catch (error) {
        try {
          this.db.exec('ROLLBACK')
        } catch {
          // ignore
        }
        throw error
      }
    }
    if (version < 2) {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db.exec(MIGRATION_2)
        this.db.exec('PRAGMA user_version = 2')
        this.db.exec('COMMIT')
      } catch (error) {
        try {
          this.db.exec('ROLLBACK')
        } catch {
          // ignore
        }
        throw error
      }
    }
    if (version < 3) {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db.exec(MIGRATION_3)
        this.db.exec('PRAGMA user_version = 3')
        this.db.exec('COMMIT')
      } catch (error) {
        try {
          this.db.exec('ROLLBACK')
        } catch {
          // ignore
        }
        throw error
      }
    }
    if (version < 4) {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db.exec(MIGRATION_4)
        this.db.exec('PRAGMA user_version = 4')
        this.db.exec('COMMIT')
      } catch (error) {
        try {
          this.db.exec('ROLLBACK')
        } catch {
          // ignore
        }
        throw error
      }
    }
  }

  private all<T>(sql: string, params: DbParam[] = []): T[] {
    return this.db.prepare(sql).all(...params) as unknown as T[]
  }

  private get<T>(sql: string, params: DbParam[] = []): T | undefined {
    return this.db.prepare(sql).get(...params) as unknown as T | undefined
  }

  private run(sql: string, params: DbParam[] = []): void {
    this.db.prepare(sql).run(...params)
  }

  // ---------------------------------------------------------------------------
  // Providers and members
  // ---------------------------------------------------------------------------

  listProviders(): ProviderPublic[] {
    return this.all<ProviderRow>('SELECT * FROM providers ORDER BY created_at ASC').map((row) => this.toProviderPublic(row))
  }

  getProviderRecord(id: string): ProviderRecord | null {
    const row = this.get<ProviderRow>('SELECT * FROM providers WHERE id = ?', [id])
    return row ? this.toProviderRecord(row) : null
  }

  providerUsedByAgents(id: string): boolean {
    return (this.get<{ count: number }>('SELECT COUNT(*) AS count FROM agents WHERE provider_id = ?', [id])?.count ?? 0) > 0
  }

  upsertProvider(input: WriteProviderInput): ProviderRecord {
    const now = nowIso()
    if (!input.id) {
      const id = newId('prov')
      this.run(
        `INSERT INTO providers (id, name, flavor, base_url, api_key_enc, model_ids, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, input.name, input.flavor, input.baseUrl, input.apiKeyEnc, JSON.stringify(input.modelIds), now, now]
      )
      return this.getProviderRecord(id)!
    }
    const existing = this.getProviderRecord(input.id)
    if (!existing) throw new Error('模型服务不存在。')
    this.run(
      `UPDATE providers SET name = ?, flavor = ?, base_url = ?, api_key_enc = ?, model_ids = ?, updated_at = ? WHERE id = ?`,
      [input.name, input.flavor, input.baseUrl, input.apiKeyEnc, JSON.stringify(input.modelIds), now, input.id]
    )
    return this.getProviderRecord(input.id)!
  }

  removeProvider(id: string): void {
    if (this.providerUsedByAgents(id)) {
      throw new Error('这个模型服务仍被 AI 成员使用，请先删除相关成员或改用其他服务。')
    }
    this.run('DELETE FROM providers WHERE id = ?', [id])
  }

  private toProviderRecord(row: ProviderRow): ProviderRecord {
    return {
      id: row.id,
      name: row.name,
      flavor: row.flavor,
      baseUrl: row.base_url,
      apiKeyEnc: row.api_key_enc,
      modelIds: parseJson<string[]>(row.model_ids, []),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  private toProviderPublic(row: ProviderRow): ProviderPublic {
    const record = this.toProviderRecord(row)
    return {
      id: record.id,
      name: record.name,
      flavor: record.flavor,
      baseUrl: record.baseUrl,
      modelIds: record.modelIds,
      hasKey: Boolean(record.apiKeyEnc),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt
    }
  }

  listAgents(): AgentPublic[] {
    return this.all<AgentRow>(
      `SELECT a.*, p.name AS provider_name, p.flavor AS flavor
       FROM agents a JOIN providers p ON p.id = a.provider_id
       ORDER BY a.created_at ASC`
    ).map((row) => this.toAgent(row))
  }

  getAgent(id: string): AgentPublic | null {
    const row = this.get<AgentRow>(
      `SELECT a.*, p.name AS provider_name, p.flavor AS flavor
       FROM agents a JOIN providers p ON p.id = a.provider_id
       WHERE a.id = ?`,
      [id]
    )
    return row ? this.toAgent(row) : null
  }

  upsertAgent(input: WriteAgentInput): AgentPublic {
    const provider = this.getProviderRecord(input.providerId)
    if (!provider) throw new Error('所选模型服务不存在。')
    const now = nowIso()
    const instructions =
      input.instructions === undefined ? '' : normalizeAgentInstructions(input.instructions).slice(0, AGENT_INSTRUCTIONS_MAX_LENGTH)
    if (!input.id) {
      const id = newId('agent')
      this.run(
        `INSERT INTO agents (id, name, role, persona, instructions, provider_id, model, reasoning_effort, context_window, avatar_color, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.name,
          input.role,
          input.persona,
          instructions,
          input.providerId,
          input.model,
          input.reasoningEffort ?? DEFAULT_REASONING_EFFORT,
          input.contextWindow ?? null,
          input.avatarColor,
          now,
          now
        ]
      )
      return this.getAgent(id)!
    }
    const existing = this.getAgent(input.id)
    if (!existing) throw new Error('AI 成员不存在。')
    const contextWindow = input.contextWindow === undefined ? existing.contextWindow : input.contextWindow
    const nextInstructions =
      input.instructions === undefined
        ? existing.instructions
        : normalizeAgentInstructions(input.instructions).slice(0, AGENT_INSTRUCTIONS_MAX_LENGTH)
    this.run(
      `UPDATE agents SET name = ?, role = ?, persona = ?, instructions = ?, provider_id = ?, model = ?, reasoning_effort = ?, context_window = ?, avatar_color = ?, updated_at = ? WHERE id = ?`,
      [
        input.name,
        input.role,
        input.persona,
        nextInstructions,
        input.providerId,
        input.model,
        input.reasoningEffort ?? DEFAULT_REASONING_EFFORT,
        contextWindow,
        input.avatarColor,
        now,
        input.id
      ]
    )
    return this.getAgent(input.id)!
  }

  setAgentInstructions(id: string, instructions: string): AgentPublic {
    const existing = this.getAgent(id)
    if (!existing) throw new Error('AI 成员不存在。')
    const normalized = normalizeAgentInstructions(instructions).slice(0, AGENT_INSTRUCTIONS_MAX_LENGTH)
    this.run('UPDATE agents SET instructions = ?, updated_at = ? WHERE id = ?', [normalized, nowIso(), id])
    return this.getAgent(id)!
  }

  setAgentReasoningEffort(id: string, effort: ReasoningEffort): AgentPublic {
    if (!isReasoningEffort(effort)) throw new Error('不支持的推理强度。')
    const existing = this.getAgent(id)
    if (!existing) throw new Error('AI 成员不存在。')
    this.run('UPDATE agents SET reasoning_effort = ?, updated_at = ? WHERE id = ?', [effort, nowIso(), id])
    return this.getAgent(id)!
  }

  agentInAnyGroup(id: string): boolean {
    return (this.get<{ count: number }>('SELECT COUNT(*) AS count FROM group_members WHERE member_id = ?', [id])?.count ?? 0) > 0
  }

  removeAgent(id: string): void {
    if (this.agentInAnyGroup(id)) {
      throw new Error('这个 AI 成员还在群聊里，请先从群聊移除后再删除。')
    }
    this.run('DELETE FROM agents WHERE id = ?', [id])
  }

  private toAgent(row: AgentRow): AgentPublic {
    return {
      id: row.id,
      name: row.name,
      role: row.role,
      persona: row.persona,
      instructions: row.instructions ?? '',
      providerId: row.provider_id,
      providerName: row.provider_name,
      flavor: row.flavor,
      model: row.model,
      reasoningEffort: isReasoningEffort(row.reasoning_effort) ? row.reasoning_effort : DEFAULT_REASONING_EFFORT,
      contextWindow: row.context_window ?? null,
      avatarColor: row.avatar_color,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  // ---------------------------------------------------------------------------
  // Groups
  // ---------------------------------------------------------------------------

  workspaceInUse(path: string, exceptGroupId?: string): boolean {
    const row = this.get<{ id: string }>('SELECT id FROM groups WHERE workspace_path = ?', [path])
    return Boolean(row && row.id !== exceptGroupId)
  }

  createGroup(input: GroupCreateInput, workspacePath: string): GroupInfo {
    return this.transaction(() => {
      const members = this.validateMembers(input.memberIds, input.masterMemberId)
      if (members.length < 2) throw new Error('一个群至少需要主控和一名执行成员。')
      if (this.workspaceInUse(workspacePath)) throw new Error('这个工作区已经被另一个群使用。')
      const id = newId('group')
      const now = nowIso()
      this.run(
        `INSERT INTO groups (id, name, topic, workspace_path, master_member_id, mode, tool_policy, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, input.name, input.topic, workspacePath, input.masterMemberId, input.mode, input.toolPolicy, now, now]
      )
      for (const memberId of input.memberIds) {
        this.run('INSERT OR IGNORE INTO group_members (group_id, member_id, joined_at) VALUES (?, ?, ?)', [
          id,
          memberId,
          now
        ])
      }
      return this.getGroup(id)!
    })
  }

  updateGroup(id: string, input: GroupUpdateInput): GroupInfo {
    return this.transaction(() => {
      const current = this.getGroup(id)
      if (!current) throw new Error('群聊不存在。')
      const memberIds = input.memberIds ? [...new Set(input.memberIds)] : current.members.map((member) => member.memberId)
      const masterId = input.masterMemberId ?? current.masterMemberId
      const members = this.validateMembers(memberIds, masterId)
      if (members.length < 2) throw new Error('一个群至少需要主控和一名执行成员。')
      if (input.memberIds) {
        this.run('DELETE FROM group_members WHERE group_id = ?', [id])
        for (const memberId of memberIds) {
          this.run('INSERT INTO group_members (group_id, member_id, joined_at) VALUES (?, ?, ?)', [id, memberId, nowIso()])
        }
      }
      const now = nowIso()
      this.run(
        `UPDATE groups SET name = ?, topic = ?, master_member_id = ?, mode = ?, tool_policy = ?, updated_at = ? WHERE id = ?`,
        [
          input.name ?? current.name,
          input.topic ?? current.topic,
          masterId,
          input.mode ?? current.mode,
          input.toolPolicy ?? current.toolPolicy,
          now,
          id
        ]
      )
      return this.getGroup(id)!
    })
  }

  private validateMembers(memberIds: string[], masterMemberId: string): AgentPublic[] {
    const uniqueIds = [...new Set(memberIds)]
    if (!uniqueIds.includes(masterMemberId)) throw new Error('主控必须是群成员。')
    const members: AgentPublic[] = []
    for (const memberId of uniqueIds) {
      const agent = this.getAgent(memberId)
      if (!agent) throw new Error('所选 AI 成员不存在。')
      members.push(agent)
    }
    return members
  }

  removeGroup(id: string): void {
    this.transaction(() => {
      this.run('DELETE FROM snapshots WHERE group_id = ?', [id])
      this.run('DELETE FROM approvals WHERE group_id = ?', [id])
      this.run('DELETE FROM tool_calls WHERE group_id = ?', [id])
      this.run('DELETE FROM runs WHERE group_id = ?', [id])
      this.run('DELETE FROM groups WHERE id = ?', [id])
    })
  }

  getGroup(id: string): GroupInfo | null {
    const row = this.get<{
      id: string
      name: string
      topic: string
      workspace_path: string
      master_member_id: string
      mode: GroupMode
      tool_policy: ToolPolicy
      created_at: string
      updated_at: string
    }>('SELECT * FROM groups WHERE id = ?', [id])
    if (!row) return null
    return {
      id: row.id,
      name: row.name,
      topic: row.topic,
      workspacePath: row.workspace_path,
      masterMemberId: row.master_member_id,
      mode: row.mode,
      toolPolicy: row.tool_policy,
      members: this.listGroupMembers(id),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  listGroupMembers(groupId: string): GroupMemberInfo[] {
    const rows = this.all<AgentRow & { is_master: number }>(
      `SELECT a.*, p.name AS provider_name, p.flavor AS flavor,
              CASE WHEN g.master_member_id = a.id THEN 1 ELSE 0 END AS is_master
       FROM group_members gm
       JOIN groups g ON g.id = gm.group_id
       JOIN agents a ON a.id = gm.member_id
       JOIN providers p ON p.id = a.provider_id
       WHERE gm.group_id = ?
       ORDER BY is_master DESC, gm.joined_at ASC`,
      [groupId]
    )
    return rows.map((row) => ({
      memberId: row.id,
      name: row.name,
      role: row.role,
      persona: row.persona,
      instructions: row.instructions ?? '',
      model: row.model,
      providerName: row.provider_name,
      reasoningEffort: isReasoningEffort(row.reasoning_effort) ? row.reasoning_effort : DEFAULT_REASONING_EFFORT,
      avatarColor: row.avatar_color,
      updatedAt: row.updated_at,
      isMaster: Boolean(row.is_master)
    }))
  }

  getGroupDetail(id: string): GroupDetail | null {
    const group = this.getGroup(id)
    if (!group) return null
    return {
      group,
      messages: this.listMessages(id),
      workItems: this.listWorkItems(id),
      approvals: this.listApprovalsByGroup(id)
    }
  }

  listGroups(): GroupListItem[] {
    const rows = this.all<{
      id: string
      name: string
      topic: string
      workspace_path: string
      master_member_id: string
      master_name: string
      master_color: string
      mode: GroupMode
      tool_policy: ToolPolicy
      created_at: string
      updated_at: string
    }>(
      `SELECT g.id, g.name, g.topic, g.workspace_path, g.master_member_id, g.mode, g.tool_policy,
              g.created_at, g.updated_at, a.name AS master_name, a.avatar_color AS master_color
       FROM groups g JOIN agents a ON a.id = g.master_member_id
       ORDER BY g.updated_at DESC`
    )
    return rows.map((row) => {
      const last = this.get<MessageRow>(
        'SELECT * FROM messages WHERE group_id = ? ORDER BY seq DESC LIMIT 1',
        [row.id]
      )
      const activeWork = this.getUnresolvedWorkItem(row.id)
      const memberCount = this.get<{ count: number }>('SELECT COUNT(*) AS count FROM group_members WHERE group_id = ?', [
        row.id
      ])?.count ?? 0
      return {
        id: row.id,
        name: row.name,
        topic: row.topic,
        workspacePath: row.workspace_path,
        masterMemberId: row.master_member_id,
        masterName: row.master_name,
        masterColor: row.master_color,
        mode: row.mode,
        toolPolicy: row.tool_policy,
        memberCount,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        lastMessage: last
          ? {
              content: last.content,
              authorName: last.author_name,
              authorType: last.author_type,
              kind: last.kind,
              createdAt: last.created_at
            }
          : null,
        activeWork: activeWork ? this.toTaskProgress(activeWork) : null
      }
    })
  }

  private toTaskProgress(item: WorkItemInfo): GroupTaskProgress {
    return {
      id: item.id,
      title: item.title,
      status: item.status,
      total: item.assignments.length,
      done: item.assignments.filter((assignment) => assignment.status === 'done').length,
      running: item.assignments.filter((assignment) => assignment.status === 'running').length
    }
  }

  // ---------------------------------------------------------------------------
  // Messages
  // ---------------------------------------------------------------------------

  appendMessage(input: AppendMessageInput): MessageInfo {
    return this.transaction(() => {
      const id = input.id ?? newId('msg')
      const seq =
        (this.get<{ maxSeq: number | null }>('SELECT MAX(seq) AS maxSeq FROM messages WHERE group_id = ?', [
          input.groupId
        ])?.maxSeq ?? 0) + 1
      const now = nowIso()
      this.run(
        `INSERT INTO messages
          (id, group_id, seq, author_type, author_id, author_name, author_color, kind, content, payload,
           work_item_id, assignment_id, handled, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.groupId,
          seq,
          input.authorType,
          input.authorId,
          input.authorName,
          input.authorColor,
          input.kind,
          input.content,
          JSON.stringify(input.payload ?? {}),
          input.workItemId ?? null,
          input.assignmentId ?? null,
          input.handled === false ? 0 : 1,
          now
        ]
      )
      this.run('UPDATE groups SET updated_at = ? WHERE id = ?', [now, input.groupId])
      return this.getMessage(id)!
    })
  }

  listMessages(groupId: string): MessageInfo[] {
    return this.all<MessageRow>('SELECT * FROM messages WHERE group_id = ? ORDER BY seq ASC', [groupId]).map((row) =>
      this.toMessage(row)
    )
  }

  recentMessages(groupId: string, limit: number): MessageInfo[] {
    const rows = this.all<MessageRow>(
      'SELECT * FROM (SELECT * FROM messages WHERE group_id = ? ORDER BY seq DESC LIMIT ?) ORDER BY seq ASC',
      [groupId, limit]
    )
    return rows.map((row) => this.toMessage(row))
  }

  listQueuedUserMessages(groupId: string): MessageInfo[] {
    return this.all<MessageRow>(
      `SELECT * FROM messages WHERE group_id = ? AND author_type = 'user' AND handled = 0 ORDER BY seq ASC`,
      [groupId]
    ).map((row) => this.toMessage(row))
  }

  getMessage(id: string): MessageInfo | null {
    const row = this.get<MessageRow>('SELECT * FROM messages WHERE id = ?', [id])
    return row ? this.toMessage(row) : null
  }

  markMessageHandled(id: string): void {
    this.run('UPDATE messages SET handled = 1 WHERE id = ?', [id])
  }

  recordUsage(input: RecordUsageInput): void {
    this.run(
      `INSERT INTO usage_events
        (id, group_id, round_id, work_item_id, assignment_id, run_id, member_id, member_name, model,
         provider_name, phase, input_tokens, output_tokens, total_tokens, context_tokens, context_window, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId('usage'),
        input.groupId,
        input.roundId,
        input.workItemId ?? null,
        input.assignmentId ?? null,
        input.runId ?? null,
        input.memberId,
        input.memberName,
        input.model,
        input.providerName,
        input.phase,
        input.inputTokens,
        input.outputTokens,
        input.totalTokens,
        input.contextTokens,
        input.contextWindow,
        nowIso()
      ]
    )
  }

  summarizeRound(roundId: string): TurnUsageInfo | null {
    const rows = this.all<UsageEventRow>(
      'SELECT * FROM usage_events WHERE round_id = ? ORDER BY created_at ASC, rowid ASC',
      [roundId]
    )
    if (!rows.length) return null

    const models = new Map<string, TurnUsageInfo['models'][number]>()
    const phases = new Map<UsagePhase, TurnUsageInfo['phases'][number]>()
    let inputTokens = 0
    let outputTokens = 0
    let totalTokens = 0
    let partial = false
    let reported = 0

    for (const row of rows) {
      const key = `${row.member_id}\u0000${row.model}`
      let model = models.get(key)
      if (!model) {
        model = {
          memberId: row.member_id,
          memberName: row.member_name,
          model: row.model,
          providerName: row.provider_name,
          calls: 0,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          context: null
        }
        models.set(key, model)
      }

      const hasUsage = row.input_tokens != null || row.output_tokens != null || row.total_tokens != null
      if (!hasUsage || row.input_tokens == null || row.output_tokens == null || row.total_tokens == null) partial = true
      if (hasUsage) reported += 1

      const rowInput = row.input_tokens ?? 0
      const rowOutput = row.output_tokens ?? 0
      const rowTotal = row.total_tokens ?? 0
      model.calls += 1
      model.inputTokens += rowInput
      model.outputTokens += rowOutput
      model.totalTokens += rowTotal
      inputTokens += rowInput
      outputTokens += rowOutput
      totalTokens += rowTotal

      let phase = phases.get(row.phase)
      if (!phase) {
        phase = { phase: row.phase, calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 }
        phases.set(row.phase, phase)
      }
      phase.calls += 1
      phase.inputTokens += rowInput
      phase.outputTokens += rowOutput
      phase.totalTokens += rowTotal

      if (row.context_tokens != null && row.context_window != null) {
        const percentages = contextUsagePercent(row.context_tokens, row.context_window)
        if (percentages) {
          model.context = {
            tokens: row.context_tokens,
            window: row.context_window,
            ...percentages,
            phase: row.phase,
            recordedAt: row.created_at
          }
        }
      }
    }

    return {
      roundId,
      calls: rows.length,
      inputTokens,
      outputTokens,
      totalTokens,
      models: [...models.values()],
      phases: [...phases.values()],
      partial,
      unavailable: reported === 0,
      updatedAt: rows[rows.length - 1].created_at
    }
  }

  attachUsageToMessage(messageId: string, usage: TurnUsageInfo): MessageInfo | null {
    const row = this.get<MessageRow>('SELECT * FROM messages WHERE id = ?', [messageId])
    if (!row) return null
    const payload = parseJson<MessagePayload>(row.payload, {})
    this.run('UPDATE messages SET payload = ? WHERE id = ?', [JSON.stringify({ ...payload, usage }), messageId])
    return this.getMessage(messageId)
  }

  private toMessage(row: MessageRow): MessageInfo {
    return {
      id: row.id,
      groupId: row.group_id,
      seq: row.seq,
      authorType: row.author_type,
      authorId: row.author_id,
      authorName: row.author_name,
      authorColor: row.author_color,
      kind: row.kind,
      content: row.content,
      payload: parseJson<MessagePayload>(row.payload, {}),
      workItemId: row.work_item_id,
      assignmentId: row.assignment_id,
      createdAt: row.created_at,
      handled: Boolean(row.handled)
    }
  }

  // ---------------------------------------------------------------------------
  // Work items and assignments
  // ---------------------------------------------------------------------------

  createPlanWorkItem(input: CreatePlanWorkInput): WorkItemInfo {
    return this.transaction(() => {
      const group = this.getGroup(input.groupId)
      if (!group) throw new Error('群聊不存在。')
      const master = group.members.find((member) => member.memberId === input.masterMemberId)
      if (!master) throw new Error('主控不在群里。')
      const memberById = new Map(group.members.map((member) => [member.memberId, member]))
      const now = nowIso()
      const workItemId = newId('work')
      this.run(
        `INSERT INTO work_items
          (id, group_id, title, summary, plan_message_id, source_message_id, master_member_id,
           master_name, master_color, status, error, created_at, updated_at, completed_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`,
        [
          workItemId,
          input.groupId,
          input.title,
          input.summary,
          input.sourceMessageId,
          input.masterMemberId,
          master.name,
          master.avatarColor,
          input.status,
          now,
          now
        ]
      )
      input.plan.assignments.forEach((item, index) => {
        const assignee = memberById.get(item.assigneeMemberId)
        if (!assignee) throw new Error(`执行成员不在群里：${item.assigneeMemberId}`)
        this.run(
          `INSERT INTO assignments
            (id, work_item_id, key, order_index, title, brief, assignee_id, assignee_name, assignee_role,
             assignee_color, read_only, depends_on, acceptance, status, attempt, rework_count, report,
             review_note, review_decision, error, started_at, completed_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, 0, NULL, NULL, NULL, NULL, NULL, NULL, ?)`,
          [
            newId('assign'),
            workItemId,
            item.key,
            index,
            item.title,
            item.brief,
            assignee.memberId,
            assignee.name,
            assignee.role,
            assignee.avatarColor,
            item.readOnly ? 1 : 0,
            JSON.stringify(item.dependsOn),
            JSON.stringify(item.acceptance),
            now
          ]
        )
      })
      const planMessage = this.appendMessage({
        groupId: input.groupId,
        authorType: 'member',
        authorId: master.memberId,
        authorName: master.name,
        authorColor: master.avatarColor,
        kind: 'plan',
        content: input.summary,
        payload: { title: input.title },
        workItemId,
        handled: true
      })
      this.run('UPDATE work_items SET plan_message_id = ? WHERE id = ?', [planMessage.id, workItemId])
      return this.getWorkItem(workItemId)!
    })
  }

  getWorkItem(id: string): WorkItemInfo | null {
    const row = this.get<WorkItemRow>(
      `SELECT w.*, g.name AS group_name
       FROM work_items w LEFT JOIN groups g ON g.id = w.group_id
       WHERE w.id = ?`,
      [id]
    )
    if (!row) return null
    return this.toWorkItem(row, this.listAssignments(id))
  }

  listWorkItems(groupId: string): WorkItemInfo[] {
    return this.all<WorkItemRow>(
      `SELECT w.*, g.name AS group_name
       FROM work_items w LEFT JOIN groups g ON g.id = w.group_id
       WHERE w.group_id = ? ORDER BY w.created_at ASC`,
      [groupId]
    ).map((row) => this.toWorkItem(row, this.listAssignments(row.id)))
  }

  listAllWorkItems(): WorkItemInfo[] {
    return this.all<WorkItemRow>(
      `SELECT w.*, g.name AS group_name
       FROM work_items w LEFT JOIN groups g ON g.id = w.group_id
       ORDER BY w.created_at DESC LIMIT 500`
    ).map((row) => this.toWorkItem(row, this.listAssignments(row.id)))
  }

  getUnresolvedWorkItem(groupId: string): WorkItemInfo | null {
    const row = this.get<WorkItemRow>(
      `SELECT w.*, g.name AS group_name
       FROM work_items w LEFT JOIN groups g ON g.id = w.group_id
       WHERE w.group_id = ? AND w.status IN ('awaiting_approval','active','finalizing','needs_attention')
       ORDER BY w.created_at DESC LIMIT 1`,
      [groupId]
    )
    return row ? this.toWorkItem(row, this.listAssignments(row.id)) : null
  }

  hasUnresolvedWork(groupId: string): boolean {
    return Boolean(this.get<{ id: string }>(
      `SELECT id FROM work_items WHERE group_id = ? AND status IN ('awaiting_approval','active','finalizing','needs_attention') LIMIT 1`,
      [groupId]
    ))
  }

  updateWorkItem(id: string, patch: WorkItemPatch): WorkItemInfo | null {
    const existing = this.getWorkItem(id)
    if (!existing) return null
    const now = nowIso()
    this.run(
      `UPDATE work_items SET status = ?, error = ?, title = ?, summary = ?, completed_at = ?, updated_at = ? WHERE id = ?`,
      [
        patch.status ?? existing.status,
        patch.error !== undefined ? patch.error : existing.error,
        patch.title ?? existing.title,
        patch.summary ?? existing.summary,
        patch.completedAt !== undefined ? patch.completedAt : existing.completedAt,
        now,
        id
      ]
    )
    return this.getWorkItem(id)
  }

  listAssignments(workItemId: string): AssignmentInfo[] {
    return this.all<AssignmentRow>(
      'SELECT * FROM assignments WHERE work_item_id = ? ORDER BY order_index ASC',
      [workItemId]
    ).map((row) => this.toAssignment(row))
  }

  getAssignment(id: string): AssignmentInfo | null {
    const row = this.get<AssignmentRow>('SELECT * FROM assignments WHERE id = ?', [id])
    return row ? this.toAssignment(row) : null
  }

  updateAssignment(id: string, patch: AssignmentPatch): AssignmentInfo | null {
    const existing = this.getAssignment(id)
    if (!existing) return null
    const now = nowIso()
    this.run(
      `UPDATE assignments SET status = ?, attempt = ?, rework_count = ?, report = ?, review_note = ?,
        review_decision = ?, error = ?, started_at = ?, completed_at = ?, updated_at = ? WHERE id = ?`,
      [
        patch.status ?? existing.status,
        patch.attempt ?? existing.attempt,
        patch.reworkCount ?? existing.reworkCount,
        patch.report !== undefined ? (patch.report ? JSON.stringify(patch.report) : null) : existing.report ? JSON.stringify(existing.report) : null,
        patch.reviewNote !== undefined ? patch.reviewNote : existing.reviewNote,
        patch.reviewDecision !== undefined ? patch.reviewDecision : existing.reviewDecision,
        patch.error !== undefined ? patch.error : existing.error,
        patch.startedAt !== undefined ? patch.startedAt : existing.startedAt,
        patch.completedAt !== undefined ? patch.completedAt : existing.completedAt,
        now,
        id
      ]
    )
    return this.getAssignment(id)
  }

  private toAssignment(row: AssignmentRow): AssignmentInfo {
    return {
      id: row.id,
      workItemId: row.work_item_id,
      key: row.key,
      orderIndex: row.order_index,
      title: row.title,
      brief: row.brief,
      assigneeId: row.assignee_id,
      assigneeName: row.assignee_name,
      assigneeRole: row.assignee_role,
      assigneeColor: row.assignee_color,
      readOnly: Boolean(row.read_only),
      dependsOn: parseJson<string[]>(row.depends_on, []),
      acceptance: parseJson<string[]>(row.acceptance, []),
      status: row.status,
      attempt: row.attempt,
      reworkCount: row.rework_count,
      report: row.report ? parseJson<AssignmentReport | null>(row.report, null) : null,
      reviewNote: row.review_note,
      reviewDecision: row.review_decision,
      error: row.error,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      updatedAt: row.updated_at
    }
  }

  private toWorkItem(row: WorkItemRow, assignments: AssignmentInfo[]): WorkItemInfo {
    return {
      id: row.id,
      groupId: row.group_id,
      groupName: row.group_name ?? '未命名群',
      title: row.title,
      summary: row.summary,
      planMessageId: row.plan_message_id ?? '',
      sourceMessageId: row.source_message_id,
      masterMemberId: row.master_member_id,
      masterName: row.master_name,
      masterColor: row.master_color,
      status: row.status,
      error: row.error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at,
      assignments
    }
  }

  // ---------------------------------------------------------------------------
  // Runs, tool calls, snapshots
  // ---------------------------------------------------------------------------

  createRun(input: {
    id?: string
    groupId: string
    workItemId: string
    assignmentId: string
    memberId: string
    memberName: string
    attempt: number
  }): RunInfo {
    const id = input.id ?? newId('run')
    const now = nowIso()
    this.run(
      `INSERT INTO runs (id, group_id, work_item_id, assignment_id, member_id, member_name, attempt, status, error, usage, started_at, ended_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'running', NULL, NULL, ?, NULL)`,
      [id, input.groupId, input.workItemId, input.assignmentId, input.memberId, input.memberName, input.attempt, now]
    )
    return this.getRun(id)!
  }

  getRun(id: string): RunInfo | null {
    const row = this.get<{
      id: string
      group_id: string
      work_item_id: string
      assignment_id: string
      member_id: string
      member_name: string
      attempt: number
      status: RunInfo['status']
      error: string | null
      usage: string | null
      started_at: string
      ended_at: string | null
    }>('SELECT * FROM runs WHERE id = ?', [id])
    return row ? this.toRun(row) : null
  }

  finishRun(
    id: string,
    input: {
      status: RunInfo['status']
      error?: string | null
      usage?: RunInfo['usage']
    }
  ): void {
    this.run(
      `UPDATE runs SET status = ?, error = ?, usage = ?, ended_at = ? WHERE id = ?`,
      [
        input.status,
        input.error ?? null,
        input.usage ? JSON.stringify(input.usage) : null,
        nowIso(),
        id
      ]
    )
  }

  listRuns(assignmentId: string): RunInfo[] {
    return this.all<{
      id: string
      group_id: string
      work_item_id: string
      assignment_id: string
      member_id: string
      member_name: string
      attempt: number
      status: RunInfo['status']
      error: string | null
      usage: string | null
      started_at: string
      ended_at: string | null
    }>('SELECT * FROM runs WHERE assignment_id = ? ORDER BY started_at ASC', [assignmentId]).map((row) => this.toRun(row))
  }

  private toRun(row: {
    id: string
    group_id: string
    work_item_id: string
    assignment_id: string
    member_id: string
    member_name: string
    attempt: number
    status: RunInfo['status']
    error: string | null
    usage: string | null
    started_at: string
    ended_at: string | null
  }): RunInfo {
    return {
      id: row.id,
      groupId: row.group_id,
      workItemId: row.work_item_id,
      assignmentId: row.assignment_id,
      memberId: row.member_id,
      memberName: row.member_name,
      attempt: row.attempt,
      status: row.status,
      error: row.error,
      usage: row.usage ? parseJson<RunInfo['usage']>(row.usage, null) : null,
      startedAt: row.started_at,
      endedAt: row.ended_at
    }
  }

  insertToolCall(input: {
    id?: string
    runId: string
    groupId: string
    toolCallId: string
    name: string
    argsPreview: string
    status: ToolCallInfo['status']
  }): ToolCallInfo {
    const id = input.id ?? newId('tool')
    this.run(
      `INSERT INTO tool_calls (id, run_id, group_id, tool_call_id, name, args_preview, result_preview, status, created_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`,
      [id, input.runId, input.groupId, input.toolCallId, input.name, truncateText(input.argsPreview, 3000), input.status, nowIso()]
    )
    return this.getToolCall(id)!
  }

  finishToolCall(id: string, input: { status: ToolCallInfo['status']; resultPreview?: string }): void {
    this.run('UPDATE tool_calls SET status = ?, result_preview = ?, finished_at = ? WHERE id = ?', [
      input.status,
      input.resultPreview ? truncateText(input.resultPreview, 4000) : null,
      nowIso(),
      id
    ])
  }

  markToolCallRunning(id: string): void {
    this.run(`UPDATE tool_calls SET status = 'running' WHERE id = ?`, [id])
  }

  private getToolCall(id: string): ToolCallInfo {
    const row = this.get<{
      id: string
      run_id: string
      group_id: string
      tool_call_id: string
      name: string
      args_preview: string
      result_preview: string | null
      status: ToolCallInfo['status']
      created_at: string
      finished_at: string | null
    }>('SELECT * FROM tool_calls WHERE id = ?', [id])!
    return {
      id: row.id,
      runId: row.run_id,
      groupId: row.group_id,
      toolCallId: row.tool_call_id,
      name: row.name,
      argsPreview: row.args_preview,
      resultPreview: row.result_preview,
      status: row.status,
      createdAt: row.created_at,
      finishedAt: row.finished_at
    }
  }

  listToolCallsByAssignment(assignmentId: string): ToolCallInfo[] {
    const rows = this.all<{
      id: string
      run_id: string
      group_id: string
      tool_call_id: string
      name: string
      args_preview: string
      result_preview: string | null
      status: ToolCallInfo['status']
      created_at: string
      finished_at: string | null
    }>(
      `SELECT tc.* FROM tool_calls tc JOIN runs r ON r.id = tc.run_id
       WHERE r.assignment_id = ? ORDER BY tc.created_at ASC`,
      [assignmentId]
    )
    return rows.map((row) => ({
      id: row.id,
      runId: row.run_id,
      groupId: row.group_id,
      toolCallId: row.tool_call_id,
      name: row.name,
      argsPreview: row.args_preview,
      resultPreview: row.result_preview,
      status: row.status,
      createdAt: row.created_at,
      finishedAt: row.finished_at
    }))
  }

  getSnapshotRecord(id: string): SnapshotRecord | null {
    const row = this.get<SnapshotRow>(
      'SELECT id, group_id AS groupId, run_id AS runId, assignment_id AS assignmentId, path, existed, before_text AS beforeText, after_hash AS afterHash, created_at AS createdAt FROM snapshots WHERE id = ?',
      [id]
    )
    return row ? this.toSnapshotRecord(row) : null
  }

  findSnapshot(runId: string, path: string): SnapshotRecord | null {
    const row = this.get<SnapshotRow>(
      `SELECT id, group_id AS groupId, run_id AS runId, assignment_id AS assignmentId, path, existed,
              before_text AS beforeText, after_hash AS afterHash, created_at AS createdAt
       FROM snapshots WHERE run_id = ? AND path = ? LIMIT 1`,
      [runId, path]
    )
    return row ? this.toSnapshotRecord(row) : null
  }

  private toSnapshotRecord(row: SnapshotRow): SnapshotRecord {
    return {
      id: row.id,
      groupId: row.groupId,
      runId: row.runId,
      assignmentId: row.assignmentId,
      path: row.path,
      existed: Boolean(row.existed),
      createdAt: row.createdAt,
      beforeText: row.beforeText,
      afterHash: row.afterHash
    }
  }

  insertSnapshot(input: {
    groupId: string
    runId: string
    assignmentId: string
    path: string
    existed: boolean
    beforeText: string | null
    afterHash: string | null
  }): SnapshotRecord {
    const id = newId('snap')
    this.run(
      `INSERT INTO snapshots (id, group_id, run_id, assignment_id, path, existed, before_text, after_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.groupId,
        input.runId,
        input.assignmentId,
        input.path,
        input.existed ? 1 : 0,
        input.beforeText,
        input.afterHash,
        nowIso()
      ]
    )
    return this.getSnapshotRecord(id)!
  }

  updateSnapshotAfterHash(id: string, afterHash: string | null): void {
    this.run('UPDATE snapshots SET after_hash = ? WHERE id = ?', [afterHash, id])
  }

  deleteSnapshot(id: string): void {
    this.run('DELETE FROM snapshots WHERE id = ?', [id])
  }

  listSnapshotsByAssignment(assignmentId: string): SnapshotInfo[] {
    const rows = this.all<{
      id: string
      groupId: string
      runId: string | null
      assignmentId: string | null
      path: string
      existed: number
      createdAt: string
    }>(
      `SELECT id, group_id AS groupId, run_id AS runId, assignment_id AS assignmentId, path, existed,
              created_at AS createdAt
       FROM snapshots WHERE assignment_id = ? ORDER BY created_at ASC`,
      [assignmentId]
    )
    return rows.map((row) => ({ ...row, existed: Boolean(row.existed) }))
  }

  getAssignmentDetail(id: string): AssignmentDetail | null {
    const assignment = this.getAssignment(id)
    if (!assignment) return null
    const workItem = this.getWorkItem(assignment.workItemId)
    if (!workItem) return null
    const group = this.getGroup(workItem.groupId)
    if (!group) return null
    return {
      assignment,
      workItem,
      group: { id: group.id, name: group.name, workspacePath: group.workspacePath },
      runs: this.listRuns(id),
      toolCalls: this.listToolCallsByAssignment(id),
      snapshots: this.listSnapshotsByAssignment(id)
    }
  }

  // ---------------------------------------------------------------------------
  // Approvals
  // ---------------------------------------------------------------------------

  createApproval(input: CreateApprovalInput): ApprovalInfo {
    const id = input.id ?? newId('approval')
    this.run(
      `INSERT INTO approvals
        (id, group_id, run_id, assignment_id, member_id, member_name, member_color, tool_call_id, tool_name, title, detail, status, note, created_at, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)`,
      [
        id,
        input.groupId,
        input.runId,
        input.assignmentId,
        input.memberId,
        input.memberName,
        input.memberColor,
        input.toolCallId,
        input.toolName,
        input.title,
        input.detail,
        nowIso()
      ]
    )
    return this.getApproval(id)!
  }

  updateApproval(id: string, status: ApprovalInfo['status'], note?: string | null): ApprovalInfo | null {
    this.run('UPDATE approvals SET status = ?, note = ?, decided_at = ? WHERE id = ?', [
      status,
      note ?? null,
      nowIso(),
      id
    ])
    return this.getApproval(id)
  }

  getApproval(id: string): ApprovalInfo | null {
    const row = this.get<ApprovalRow>(
      `SELECT ap.*, g.name AS group_name
       FROM approvals ap LEFT JOIN groups g ON g.id = ap.group_id
       WHERE ap.id = ?`,
      [id]
    )
    return row ? this.toApproval(row) : null
  }

  listApprovalsByGroup(groupId: string): ApprovalInfo[] {
    return this.all<ApprovalRow>(
      `SELECT ap.*, g.name AS group_name
       FROM approvals ap LEFT JOIN groups g ON g.id = ap.group_id
       WHERE ap.group_id = ? ORDER BY ap.created_at ASC`,
      [groupId]
    ).map((row) => this.toApproval(row))
  }

  listPendingApprovals(groupId?: string): ApprovalInfo[] {
    const rows = groupId
      ? this.all<ApprovalRow>(
          `SELECT ap.*, g.name AS group_name
           FROM approvals ap LEFT JOIN groups g ON g.id = ap.group_id
           WHERE ap.status = 'pending' AND ap.group_id = ? ORDER BY ap.created_at ASC`,
          [groupId]
        )
      : this.all<ApprovalRow>(
          `SELECT ap.*, g.name AS group_name
           FROM approvals ap LEFT JOIN groups g ON g.id = ap.group_id
           WHERE ap.status = 'pending' ORDER BY ap.created_at ASC`
        )
    return rows.map((row) => this.toApproval(row))
  }

  private toApproval(row: ApprovalRow): ApprovalInfo {
    return {
      id: row.id,
      groupId: row.group_id,
      groupName: row.group_name ?? '未命名群',
      runId: row.run_id,
      assignmentId: row.assignment_id,
      memberId: row.member_id,
      memberName: row.member_name,
      memberColor: row.member_color,
      toolCallId: row.tool_call_id,
      toolName: row.tool_name,
      title: row.title,
      detail: row.detail,
      status: row.status,
      note: row.note,
      createdAt: row.created_at,
      decidedAt: row.decided_at
    }
  }

  // ---------------------------------------------------------------------------
  // Startup recovery and overviews
  // ---------------------------------------------------------------------------

  recoverInterruptedWork(): void {
    const now = nowIso()
    this.transaction(() => {
      this.run(
        `UPDATE runs SET status = 'interrupted', error = COALESCE(error, '应用退出，执行中断。'), ended_at = ? WHERE status = 'running'`,
        [now]
      )
      this.run(
        `UPDATE tool_calls SET status = 'error', result_preview = COALESCE(result_preview, '应用退出，工具执行中断。'), finished_at = ?
         WHERE status IN ('running','awaiting_approval')`,
        [now]
      )
      this.run(
        `UPDATE assignments SET status = 'blocked', error = COALESCE(error, '应用退出，执行中断；请重试这个工作项。'), updated_at = ?
         WHERE status IN ('running','awaiting_review','rework')`,
        [now]
      )
      this.run(
        `UPDATE work_items SET status = 'needs_attention', error = COALESCE(error, '应用退出，工作项执行中断；可重试。'), updated_at = ?
         WHERE status IN ('active','finalizing')`,
        [now]
      )
      this.run(
        `UPDATE approvals SET status = 'expired', note = COALESCE(note, '应用退出，待确认操作已失效。'), decided_at = ? WHERE status = 'pending'`,
        [now]
      )
    })
  }

  getTaskOverview(): TaskOverview {
    const workItems: WorkOverviewItem[] = this.listAllWorkItems().map((item) => ({
      id: item.id,
      groupId: item.groupId,
      groupName: item.groupName,
      title: item.title,
      summary: item.summary,
      status: item.status,
      masterName: item.masterName,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      total: item.assignments.length,
      done: item.assignments.filter((assignment) => assignment.status === 'done').length,
      running: item.assignments.filter((assignment) => assignment.status === 'running').length,
      blocked: item.assignments.filter((assignment) => assignment.status === 'blocked').length
    }))
    return { workItems, approvals: this.listPendingApprovals() }
  }

}
