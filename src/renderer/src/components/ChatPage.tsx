import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  Circle,
  CircleAlert,
  Crown,
  FolderOpen,
  ListChecks,
  PanelRightClose,
  PanelRightOpen,
  PlugZap,
  Plus,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  UsersRound
} from 'lucide-react'
import type { ReasoningEffort } from '../../../shared/reasoning'
import type {
  AgentPublic,
  GroupDetail,
  GroupInfo,
  GroupListItem,
  GroupMemberInfo,
  LastMessageInfo,
  MessageInfo,
  WorkItemInfo,
  WorkItemStatus
} from '../../../shared/types'
import {
  formatTime,
  getErrorMessage,
  modeLabel,
  toolPolicyLabel,
  toolPolicyShort,
  workStatusLabel,
  workTone,
  type AppView,
  type LiveStream
} from '../api'
import { useApiMutation } from '../hooks'
import { ApprovalCard } from './ApprovalCard'
import { Composer } from './Composer'
import { GroupDialog } from './GroupDialog'
import { GroupQuickControls } from './GroupQuickControls'
import { MemberInstructionsEditor } from './MemberInstructionsEditor'
import { MessageList, type PlanActions } from './Messages'
import { ReasoningEffortControl, reasoningEffortLabel } from './ReasoningEffortControl'
import {
  Avatar,
  BrandMark,
  Button,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Modal,
  Spinner,
  StatusBadge,
  cx,
  useToast
} from './ui'
import { WorkspaceFile } from './WorkspaceFile'

interface ChatPageProps {
  groups: GroupListItem[]
  agents: AgentPublic[]
  selectedGroupId: string | null
  providerCount: number
  streams: LiveStream[]
  onSelectGroup: (groupId: string | null) => void
  onNewGroup: () => void
  onOpenAssignment: (assignmentId: string) => void
  onNavigate: (view: AppView) => void
}

const UNRESOLVED: WorkItemStatus[] = ['awaiting_approval', 'active', 'finalizing', 'needs_attention']

function latestUnresolved(items: WorkItemInfo[]): WorkItemInfo | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (UNRESOLVED.includes(items[index].status)) return items[index]
  }
  return null
}

function groupPreview(message: LastMessageInfo | null): string {
  if (!message) return '还没有消息，发一条任务开始吧'
  const text = message.content.replace(/\s+/g, ' ').trim()
  const clipped = text.length > 72 ? `${text.slice(0, 72)}…` : text
  if (message.authorType === 'system') return clipped
  if (message.authorType === 'user') return `你：${clipped}`
  return `${message.authorName}：${clipped}`
}

function GroupList({
  groups,
  selectedGroupId,
  onSelect,
  onNewGroup
}: {
  groups: GroupListItem[]
  selectedGroupId: string | null
  onSelect: (groupId: string) => void
  onNewGroup: () => void
}): React.JSX.Element {
  const [search, setSearch] = useState('')
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return groups
    return groups.filter(
      (group) =>
        group.name.toLowerCase().includes(query) ||
        group.topic.toLowerCase().includes(query) ||
        group.masterName.toLowerCase().includes(query)
    )
  }, [groups, search])

  return (
    <aside className="agc-group-list">
      <div className="agc-group-list__header">
        <div>
          <span className="agc-eyebrow">消息</span>
          <h1>群聊</h1>
        </div>
        <Button variant="primary" size="sm" onClick={onNewGroup}>
          <Plus size={15} /> 新建群聊
        </Button>
      </div>
      <label className="agc-search">
        <Search size={15} />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索群名、主控"
          aria-label="搜索群聊"
        />
      </label>
      <div className="agc-group-list__items">
        {filtered.map((group) => {
          const activeWork = group.activeWork
          return (
            <button
              key={group.id}
              type="button"
              className={cx('agc-group-item', selectedGroupId === group.id && 'is-active')}
              onClick={() => onSelect(group.id)}
            >
              <Avatar name={group.name} color={group.masterColor} size={44} square />
              <span className="agc-group-item__main">
                <span className="agc-group-item__top">
                  <strong>{group.name}</strong>
                  <time>{formatTime(group.lastMessage?.createdAt ?? group.updatedAt)}</time>
                </span>
                <span className="agc-group-item__preview">{groupPreview(group.lastMessage)}</span>
                <span className="agc-group-item__meta">
                  <span className="agc-group-item__master">
                    <Crown size={11} /> {group.masterName}
                  </span>
                  {activeWork ? (
                    <StatusBadge tone={workTone(activeWork.status)} dot={activeWork.status === 'active'}>
                      {activeWork.status === 'active'
                        ? `${activeWork.done}/${activeWork.total}`
                        : workStatusLabel(activeWork.status)}
                    </StatusBadge>
                  ) : null}
                </span>
              </span>
            </button>
          )
        })}
        {groups.length > 0 && filtered.length === 0 ? (
          <div className="agc-group-list__empty">没有匹配的群聊。换个关键词试试。</div>
        ) : null}
        {groups.length === 0 ? (
          <div className="agc-group-list__empty">
            还没有群聊。
            <br />
            拉一个群，把多个模型放进来。
          </div>
        ) : null}
      </div>
      <div className="agc-group-list__foot">
        <Sparkles size={13} />
        <span>主控负责拆解与验收，你始终负责最后的决定。</span>
      </div>
    </aside>
  )
}

function Onboarding({
  agents,
  providerCount,
  onNavigate,
  onNewGroup
}: {
  agents: AgentPublic[]
  providerCount: number
  onNavigate: (view: AppView) => void
  onNewGroup: () => void
}): React.JSX.Element {
  const providerDone = providerCount > 0
  const agentsDone = agents.length >= 2
  return (
    <div className="agc-onboarding">
      <div className="agc-onboarding__glow" />
      <div className="agc-onboarding__content">
        <BrandMark size={62} />
        <span className="agc-eyebrow">WUXIAN</span>
        <h1>
          把多个模型拉进一个群，
          <br />
          <em>让主控 AI 替你派工。</em>
        </h1>
        <p className="agc-onboarding__lead">
          像 QQ 群一样聊天，像 DSH 一样执行任务。主控先拆解，再逐个 @ 成员派工；成员真实读写文件、运行命令，最后由主控验收并向你汇报。
        </p>
        <div className="agc-onboarding__steps">
          <div className={cx('agc-step', providerDone && 'is-done')}>
            <span className="agc-step__mark">{providerDone ? <CheckCircle2 size={20} /> : <Circle size={20} />}</span>
            <div className="agc-step__body">
              <strong>01 · 接入模型服务</strong>
              <span>DeepSeek、OpenAI、Claude、Gemini、OpenRouter，或本机 Ollama。</span>
            </div>
            <Button variant={providerDone ? 'ghost' : 'secondary'} size="sm" onClick={() => onNavigate('providers')}>
              {providerDone ? '管理服务' : '去配置'}
            </Button>
          </div>
          <div className={cx('agc-step', agentsDone && 'is-done')}>
            <span className="agc-step__mark">{agentsDone ? <CheckCircle2 size={20} /> : <Circle size={20} />}</span>
            <div className="agc-step__body">
              <strong>02 · 创建角色成员</strong>
              <span>每个成员绑定一个模型和角色，至少准备主控 + 一名执行者。</span>
            </div>
            <Button variant={agentsDone ? 'ghost' : 'secondary'} size="sm" onClick={() => onNavigate('agents')}>
              {agentsDone ? '管理成员' : '去添加'}
            </Button>
          </div>
          <div className="agc-step">
            <span className="agc-step__mark">
              <Circle size={20} />
            </span>
            <div className="agc-step__body">
              <strong>03 · 拉一个群，指定主控</strong>
              <span>选好成员和群工作区，就可以把第一个任务交给主控。</span>
            </div>
            <Button
              variant="primary"
              size="sm"
              disabled={!agentsDone}
              title={agentsDone ? undefined : '至少需要两个 AI 成员'}
              onClick={onNewGroup}
            >
              新建群聊
            </Button>
          </div>
        </div>
        <div className="agc-onboarding__features">
          <div>
            <ListChecks size={17} />
            <strong>主控拆解，@派工</strong>
            <span>计划会以派工卡的形式出现在群里，每个执行成员都看得到自己的任务与验收标准。</span>
          </div>
          <div>
            <FolderOpen size={17} />
            <strong>真实动手，可核对</strong>
            <span>成员能读写群工作区和运行 PowerShell，执行记录、产物和文件快照都可以复查。</span>
          </div>
          <div>
            <ShieldCheck size={17} />
            <strong>权限在你手里</strong>
            <span>先确认计划、逐条确认命令，或者显式切到全自动；文件工具永远被限制在群工作区内。</span>
          </div>
        </div>
      </div>
    </div>
  )
}

function WorkBar({
  work,
  busy,
  onRetry,
  onStop,
  onOpen
}: {
  work: WorkItemInfo
  busy: boolean
  onRetry: () => void
  onStop: () => void
  onOpen: (assignmentId: string) => void
}): React.JSX.Element {
  const done = work.assignments.filter((assignment) => assignment.status === 'done').length
  const total = work.assignments.length
  const firstProblem = work.assignments.find((assignment) =>
    ['blocked', 'cancelled'].includes(assignment.status)
  )
  const firstRunning = work.assignments.find((assignment) => assignment.status === 'running')
  const target = firstProblem ?? firstRunning
  const percent = total ? Math.round((done / total) * 100) : 0
  return (
    <div className={cx('agc-workbar', `is-${work.status}`)}>
      <div className="agc-workbar__main">
        <div className="agc-workbar__line">
          <StatusBadge tone={workTone(work.status)} dot={work.status === 'active'}>
            {workStatusLabel(work.status)}
          </StatusBadge>
          <strong>{work.title}</strong>
          <span className="agc-workbar__count">
            {done}/{total}
          </span>
        </div>
        <div className="agc-workbar__progress">
          <span style={{ width: `${percent}%` }} />
        </div>
        {work.status === 'awaiting_approval' ? (
          <span className="agc-workbar__hint">主控的计划在等你确认。成员还不会开始执行。</span>
        ) : null}
        {work.status === 'active' ? (
          <span className="agc-workbar__hint">主控正在监督执行。新消息会排在当前工作项之后。</span>
        ) : null}
        {work.status === 'finalizing' ? (
          <span className="agc-workbar__hint">所有子任务已结束，主控正在写最终汇报。</span>
        ) : null}
        {work.status === 'needs_attention' ? (
          <span className="agc-workbar__hint agc-workbar__hint--error">
            <CircleAlert size={13} />
            {work.error || '有子任务没有完成，需要你处理。'}
          </span>
        ) : null}
      </div>
      <div className="agc-workbar__actions">
        {target ? (
          <Button variant="ghost" size="sm" onClick={() => onOpen(target.id)}>
            查看
          </Button>
        ) : null}
        {work.status === 'needs_attention' ? (
          <>
            <Button variant="primary" size="sm" disabled={busy} onClick={onRetry}>
              {busy ? <Spinner size={14} /> : <RotateCcw size={14} />} 重试
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={onStop}>
              结束
            </Button>
          </>
        ) : null}
        {work.status === 'active' || work.status === 'finalizing' ? (
          <Button variant="ghost" size="sm" disabled={busy} onClick={onStop}>
            <Square size={13} /> 中止
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function GroupAside({
  detail,
  currentWork,
  onOpenAssignment,
  onOpenSettings,
  onOpenWorkspace
}: {
  detail: GroupDetail
  currentWork: WorkItemInfo | null
  onOpenAssignment: (assignmentId: string) => void
  onOpenSettings: () => void
  onOpenWorkspace: () => void
}): React.JSX.Element {
  const { group, workItems } = detail
  const effortMutation = useApiMutation({
    mutationFn: (input: { id: string; name: string; effort: ReasoningEffort }) =>
      window.api.agents.setReasoningEffort(input.id, input.effort),
    successMessage: (_, input) =>
      `已将「${input.name}」的推理强度设为「${reasoningEffortLabel(input.effort)}」`,
    invalidate: [['group', group.id], ['agents'], ['groups-list']]
  })
  const artifacts = new Map<string, { path: string; note?: string }>()
  for (const work of [...workItems].reverse()) {
    for (const assignment of work.assignments) {
      for (const artifact of assignment.report?.artifacts ?? []) {
        if (!artifacts.has(artifact.path)) {
          artifacts.set(artifact.path, { path: artifact.path, ...(artifact.note ? { note: artifact.note } : {}) })
        }
      }
    }
  }
  const fileList = [...artifacts.values()].slice(0, 6)
  const latestWork = currentWork ?? [...workItems].reverse().find(() => true) ?? null
  return (
    <aside className="agc-group-aside">
      <section className="agc-aside-section">
        <div className="agc-aside-heading">
          <h3>群信息</h3>
          <IconButton label="群设置" onClick={onOpenSettings}>
            <Settings size={15} />
          </IconButton>
        </div>
        {group.topic ? <p className="agc-aside-topic">{group.topic}</p> : null}
        <div className="agc-aside-tags">
          <StatusBadge tone="neutral">{modeLabel(group.mode)}</StatusBadge>
          <StatusBadge tone={group.toolPolicy === 'auto' ? 'danger' : 'neutral'}>
            {toolPolicyShort(group.toolPolicy)}
          </StatusBadge>
        </div>
        <button type="button" className="agc-workspace-link" onClick={onOpenWorkspace} title={group.workspacePath}>
          <FolderOpen size={15} />
          <span>{group.workspacePath}</span>
        </button>
      </section>

      <section className="agc-aside-section">
        <div className="agc-aside-heading">
          <h3>成员</h3>
          <span className="agc-aside-count">{group.members.length}</span>
        </div>
        <div className="agc-aside-members">
          {group.members.map((member) => (
            <div key={member.memberId} className="agc-aside-member">
              <Avatar name={member.name} color={member.avatarColor} size={30} crown={member.isMaster} />
              <div>
                <div className="agc-aside-member__top">
                  <strong>
                    {member.name}
                    {member.isMaster ? (
                      <span className="agc-mini-crown">
                        <Crown size={10} /> 主控
                      </span>
                    ) : null}
                  </strong>
                  <MemberInstructionsEditor
                    id={member.memberId}
                    name={member.name}
                    instructions={member.instructions}
                    variant="aside"
                    placeholder="写说明…"
                  />
                </div>
                <div className="agc-aside-member__bottom">
                  <span className="agc-aside-member__meta">
                    {member.isMaster ? member.model : member.role || member.model}
                  </span>
                  <ReasoningEffortControl
                    value={member.reasoningEffort}
                    onChange={(effort) =>
                      effortMutation.mutate({ id: member.memberId, name: member.name, effort })
                    }
                    disabled={effortMutation.isPending && effortMutation.variables?.id === member.memberId}
                    label={`${member.name} 的推理强度：${reasoningEffortLabel(member.reasoningEffort)}`}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="agc-aside-section">
        <div className="agc-aside-heading">
          <h3>{currentWork ? '当前工作' : '最近任务'}</h3>
        </div>
        {latestWork ? (
          <div className="agc-aside-work">
            <div className="agc-aside-work__title">
              <strong>{latestWork.title}</strong>
              <StatusBadge tone={workTone(latestWork.status)}>{workStatusLabel(latestWork.status)}</StatusBadge>
            </div>
            <div className="agc-aside-work__list">
              {latestWork.assignments.map((assignment) => (
                <button
                  key={assignment.id}
                  type="button"
                  className="agc-mini-assignment"
                  onClick={() => onOpenAssignment(assignment.id)}
                >
                  <span className={cx('agc-mini-assignment__dot', `is-${assignment.status}`)} />
                  <span className="agc-mini-assignment__key">{assignment.key}</span>
                  <span className="agc-mini-assignment__title">{assignment.title}</span>
                  <span className="agc-mini-assignment__name">@{assignment.assigneeName}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="agc-aside-placeholder">还没有工作项。发一条消息，主控会在需要时为你拆解任务。</div>
        )}
      </section>

      {fileList.length ? (
        <section className="agc-aside-section">
          <div className="agc-aside-heading">
            <h3>最近产物</h3>
          </div>
          <div className="agc-aside-files">
            {fileList.map((artifact) => (
              <WorkspaceFile
                key={artifact.path}
                relativePath={artifact.path}
                workspacePath={group.workspacePath}
                note={artifact.note}
              />
            ))}
          </div>
        </section>
      ) : null}
    </aside>
  )
}

export function ChatPage({
  groups,
  agents,
  selectedGroupId,
  providerCount,
  streams,
  onSelectGroup,
  onNewGroup,
  onOpenAssignment,
  onNavigate
}: ChatPageProps): React.JSX.Element {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [asideOpen, setAsideOpen] = useState(() => window.innerWidth >= 1320)
  const [adjustTarget, setAdjustTarget] = useState<string | null>(null)
  const [adjustFeedback, setAdjustFeedback] = useState('')
  const [adjustError, setAdjustError] = useState('')
  const [cancelTarget, setCancelTarget] = useState<WorkItemInfo | null>(null)

  const detailQuery = useQuery({
    queryKey: ['group', selectedGroupId],
    queryFn: () => window.api.groups.get(selectedGroupId!),
    enabled: Boolean(selectedGroupId),
    refetchInterval: (query) => {
      const data = query.state.data as GroupDetail | undefined
      if (!data) return false
      return data.workItems.some((work) => ['active', 'finalizing'].includes(work.status)) ? 5000 : false
    }
  })
  const detail = detailQuery.data

  const approve = useApiMutation({
    mutationFn: window.api.work.approvePlan,
    successMessage: '计划已批准，主控开始派工',
    invalidate: [['groups-list'], ['tasks'], ['group']]
  })
  const requestChanges = useApiMutation({
    mutationFn: (input: { id: string; feedback: string }) =>
      window.api.work.requestChanges(input.id, input.feedback),
    successMessage: '已把调整意见交给主控',
    invalidate: [['groups-list'], ['tasks'], ['group']]
  })
  const retry = useApiMutation({
    mutationFn: window.api.work.retry,
    successMessage: '已重新开始工作项',
    invalidate: [['groups-list'], ['tasks'], ['group']]
  })
  const cancel = useApiMutation({
    mutationFn: window.api.work.cancel,
    successMessage: '已中止工作项',
    invalidate: [['groups-list'], ['tasks'], ['group']]
  })

  const group = detail?.group ?? null
  const unresolved = detail ? latestUnresolved(detail.workItems) : null
  const pendingApprovals = detail?.approvals.filter((approval) => approval.status === 'pending') ?? []
  const groupStreams = streams.filter((stream) => stream.groupId === selectedGroupId)
  const planningNow = groupStreams.some((stream) => stream.phase === 'plan')
  const adjustWork = detail?.workItems.find((work) => work.id === adjustTarget) ?? null
  const busyWorkId = approve.isPending
    ? (approve.variables ?? null)
    : requestChanges.isPending
      ? adjustTarget
      : null

  const planActions: PlanActions = {
    onOpenAssignment,
    onApprovePlan: (workItemId) => approve.mutate(workItemId),
    onAdjustPlan: (workItemId) => {
      setAdjustTarget(workItemId)
      setAdjustFeedback('')
      setAdjustError('')
    },
    busyWorkId
  }

  function handleSelectGroup(groupId: string | null): void {
    setSettingsOpen(false)
    setAdjustTarget(null)
    setCancelTarget(null)
    onSelectGroup(groupId)
  }

  async function submitAdjustment(): Promise<void> {
    if (!adjustTarget) return
    if (!adjustFeedback.trim()) {
      setAdjustError('请先写下你想让主控怎么调整。')
      return
    }
    setAdjustError('')
    try {
      await requestChanges.mutateAsync({ id: adjustTarget, feedback: adjustFeedback.trim() })
      setAdjustTarget(null)
      setAdjustFeedback('')
    } catch (error) {
      setAdjustError(getErrorMessage(error))
    }
  }

  async function confirmCancel(): Promise<void> {
    if (!cancelTarget) return
    try {
      await cancel.mutateAsync(cancelTarget.id)
      setCancelTarget(null)
    } catch {
      // toast from hook
    }
  }

  return (
    <div className="agc-chat-layout">
      <GroupList
        groups={groups}
        selectedGroupId={selectedGroupId}
        onSelect={handleSelectGroup}
        onNewGroup={onNewGroup}
      />

      {groups.length === 0 ? (
        <Onboarding
          agents={agents}
          providerCount={providerCount}
          onNavigate={onNavigate}
          onNewGroup={onNewGroup}
        />
      ) : !selectedGroupId ? (
        <div className="agc-chat-empty-panel">
          <EmptyState
            icon={<UsersRound size={28} />}
            title="选择一个群聊"
            description="从左边选择一个群，或者新建一个群聊开始协作。"
            actions={
              <Button variant="primary" onClick={onNewGroup}>
                <Plus size={15} /> 新建群聊
              </Button>
            }
          />
        </div>
      ) : detailQuery.isLoading && !detail ? (
        <div className="agc-chat-empty-panel">
          <Spinner size={22} />
          <span className="agc-loading-text">正在进入群聊…</span>
        </div>
      ) : detailQuery.isError || !group || !detail ? (
        <div className="agc-chat-empty-panel">
          <EmptyState
            icon={<CircleAlert size={28} />}
            title="无法打开这个群聊"
            description={detailQuery.error ? getErrorMessage(detailQuery.error) : '群聊可能已经被删除。'}
            actions={
              <Button variant="secondary" onClick={() => void detailQuery.refetch()}>
                重试
              </Button>
            }
          />
        </div>
      ) : (
        <>
          <section className="agc-chat">
            <header className="agc-chat-header">
              <Avatar name={group.name} color={group.members.find((member) => member.isMaster)?.avatarColor ?? '#5B8CFF'} size={40} square />
              <div className="agc-chat-header__title">
                <div className="agc-chat-header__line">
                  <h2>{group.name}</h2>
                  <span className="agc-master-line">
                    <Crown size={12} />
                    {group.members.find((member) => member.isMaster)?.name ?? '主控'}
                  </span>
                </div>
                <div className="agc-chat-header__sub">
                  <span className="agc-header-members">
                    <span className="agc-member-stack" aria-hidden="true">
                      {group.members.slice(0, 3).map((member) => (
                        <Avatar
                          key={member.memberId}
                          name={member.name}
                          color={member.avatarColor}
                          size={18}
                          className="agc-member-stack__item"
                        />
                      ))}
                    </span>
                    {group.members.length} 位成员
                  </span>
                  <span>{group.topic || '还没有填写群说明'}</span>
                </div>
              </div>
              <div className="agc-chat-header__actions">
                <IconButton
                  label="打开群工作区"
                  onClick={() =>
                    void window.api.app.openPath(group.workspacePath).catch((error) => toast.error(getErrorMessage(error)))
                  }
                >
                  <FolderOpen size={17} />
                </IconButton>
                <IconButton label={asideOpen ? '收起群信息' : '展开群信息'} onClick={() => setAsideOpen((open) => !open)}>
                  {asideOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
                </IconButton>
                <IconButton label="群设置" onClick={() => setSettingsOpen(true)}>
                  <Settings size={17} />
                </IconButton>
              </div>
            </header>

            <GroupQuickControls key={group.id} groupId={group.id} mode={group.mode} toolPolicy={group.toolPolicy} />

            {unresolved ? (
              <WorkBar
                work={unresolved}
                busy={
                  (retry.isPending && retry.variables === unresolved.id) ||
                  (cancel.isPending && cancel.variables === unresolved.id)
                }
                onRetry={() => retry.mutate(unresolved.id)}
                onStop={() => setCancelTarget(unresolved)}
                onOpen={onOpenAssignment}
              />
            ) : null}

            <MessageList
              key={group.id}
              messages={detail.messages}
              group={group}
              workItems={detail.workItems}
              streams={groupStreams}
              actions={planActions}
            />

            {pendingApprovals.length ? (
              <div className="agc-approval-zone">
                <div className="agc-approval-zone__label">
                  <ShieldCheck size={14} />
                  等待你确认的操作
                </div>
                <div className="agc-approval-zone__list">
                  {pendingApprovals.map((approval) => (
                    <ApprovalCard key={approval.id} approval={approval} />
                  ))}
                </div>
              </div>
            ) : null}

            <Composer
              groupId={group.id}
              members={group.members}
              disabledReason={
                unresolved?.status === 'awaiting_approval'
                  ? '请先在上方计划卡中批准或调整计划。'
                  : null
              }
              queueHint={
                unresolved && unresolved.status !== 'awaiting_approval'
                  ? unresolved.status === 'needs_attention'
                    ? '当前工作项需要处理，新消息会先排队；重试或结束后再交给主控。'
                    : unresolved.status === 'finalizing'
                      ? '主控正在写最终汇报，新消息会排在它之后。'
                      : '主控正在监督执行，新消息会排在当前工作项之后。'
                  : null
              }
            />
          </section>

          {asideOpen ? (
            <GroupAside
              detail={detail}
              currentWork={unresolved}
              onOpenAssignment={onOpenAssignment}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenWorkspace={() =>
                void window.api.app.openPath(group.workspacePath).catch((error) => toast.error(getErrorMessage(error)))
              }
            />
          ) : null}
        </>
      )}

      {group ? (
        <GroupDialog
          open={settingsOpen}
          mode="edit"
          group={group}
          agents={agents}
          hasUnresolvedWork={Boolean(unresolved) || planningNow}
          onClose={() => setSettingsOpen(false)}
          onSaved={() => setSettingsOpen(false)}
          onDeleted={() => {
            setSettingsOpen(false)
            handleSelectGroup(null)
          }}
          onGoMembers={() => onNavigate('agents')}
        />
      ) : null}

      <Modal
        open={Boolean(adjustTarget)}
        title="让主控调整计划"
        subtitle={adjustWork?.title}
        size="md"
        onClose={() => {
          if (!requestChanges.isPending) setAdjustTarget(null)
        }}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAdjustTarget(null)} disabled={requestChanges.isPending}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={requestChanges.isPending}
              onClick={() => void submitAdjustment()}
            >
              交给主控重排
            </Button>
          </>
        }
      >
        <p className="agc-modal-lead">
          写下你想调整的地方。主控会重新生成一版计划；在批准新计划之前，执行成员不会开始工作。上一版计划会标记为作废并保留在群记录里。
        </p>
        <label className="agc-field">
          <span className="agc-field__label">调整意见</span>
          <textarea
            className="agc-textarea"
            rows={4}
            autoFocus
            value={adjustFeedback}
            maxLength={3000}
            placeholder="例如：把界面工作和数据迁移合并成一个子任务，并让研究员先给出接口清单。"
            onChange={(event) => setAdjustFeedback(event.target.value)}
          />
        </label>
        {adjustError ? <div className="agc-form-error">{adjustError}</div> : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={cancelTarget?.status === 'needs_attention' ? '结束这个工作项？' : '中止这个工作项？'}
        message={
          cancelTarget
            ? `「${cancelTarget.title}」会立即停止，正在执行的模型和命令会被中断。已完成的记录保留，但工作项不会继续。`
            : ''
        }
        confirmLabel={cancelTarget?.status === 'needs_attention' ? '结束工作项' : '中止工作项'}
        danger
        busy={cancel.isPending}
        onCancel={() => {
          if (!cancel.isPending) setCancelTarget(null)
        }}
        onConfirm={() => void confirmCancel()}
      />
    </div>
  )
}
