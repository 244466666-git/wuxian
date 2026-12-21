import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Crown,
  Info,
  MessageSquareText,
  Pencil,
  Play,
  Sparkles
} from 'lucide-react'
import type {
  AssignmentInfo,
  AssignmentStatus,
  GroupInfo,
  MessageInfo,
  WorkItemInfo
} from '../../../shared/types'
import {
  assignmentStatusLabel,
  assignmentTone,
  formatTime,
  phaseLabel,
  workStatusLabel,
  workTone,
  type LiveStream
} from '../api'
import { Avatar, Button, EmptyState, Markdown, Spinner, StatusBadge, cx } from './ui'
import { WorkspaceFile } from './WorkspaceFile'
import { TokenUsageFooter } from './TokenUsage'

export interface PlanActions {
  onOpenAssignment: (assignmentId: string) => void
  onApprovePlan: (workItemId: string) => void
  onAdjustPlan: (workItemId: string) => void
  busyWorkId: string | null
}

function likelySystemError(content: string): boolean {
  return /失败|异常|无法|错误|超时|校验|需要处理|中断|不存在|未通过/.test(content)
}

function dayKey(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

function dayLabel(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const now = new Date()
  if (date.toDateString() === now.toDateString()) return '今天'
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return '昨天'
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日`
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

function findAssignment(workItems: WorkItemInfo[], assignmentId: string | null): AssignmentInfo | null {
  if (!assignmentId) return null
  for (const item of workItems) {
    const assignment = item.assignments.find((entry) => entry.id === assignmentId)
    if (assignment) return assignment
  }
  return null
}

function MessageBubble({
  message,
  group,
  workItems,
  actions
}: {
  message: MessageInfo
  group: GroupInfo
  workItems: WorkItemInfo[]
  actions: PlanActions
}): React.JSX.Element {
  const workItem = workItems.find((item) => item.id === message.workItemId) ?? null
  const assignment = workItem?.masterMemberId === group.masterMemberId
    ? findAssignment(workItems, message.assignmentId)
    : findAssignment(workItems, message.assignmentId)
  const isMaster =
    message.authorType === 'member' &&
    (message.authorId === group.masterMemberId || (workItem?.masterMemberId ?? null) === message.authorId)

  if (message.kind === 'system') {
    const error = likelySystemError(message.content)
    return (
      <div className="agc-system-block">
        <div className={cx('agc-system-line', error && 'is-error')}>
          {error ? <CircleAlert size={14} /> : <Info size={14} />}
          <span>{message.content}</span>
        </div>
        {message.payload.usage ? <TokenUsageFooter usage={message.payload.usage} /> : null}
      </div>
    )
  }

  if (message.kind === 'plan') {
    if (!workItem) return <NormalTextBubble message={message} isMaster={isMaster} group={group} />
    return (
      <article className="agc-message agc-message--plan">
        <Avatar name={message.authorName} color={message.authorColor} size={34} crown />
        <div className="agc-message__body">
          <div className="agc-message__meta">
            <span className="agc-message__author">{message.authorName}</span>
            <span className="agc-role-tag agc-role-tag--master">
              <Crown size={11} /> 主控
            </span>
            <span className="agc-role-tag">工作计划</span>
            <time>{formatTime(message.createdAt)}</time>
          </div>
          <PlanCard workItem={workItem} actions={actions} />
          {message.payload.usage ? <TokenUsageFooter usage={message.payload.usage} /> : null}
        </div>
      </article>
    )
  }

  if (message.authorType === 'user') {
    return (
      <article className="agc-message agc-message--user">
        <div className="agc-message__body">
          <div className="agc-message__meta agc-message__meta--user">
            <time>{formatTime(message.createdAt)}</time>
            <span className="agc-message__author">你</span>
          </div>
          <div className="agc-bubble agc-bubble--user">
            <div className="agc-usermessage-text">{message.content}</div>
            {message.payload.attachments?.length ? (
              <div className="agc-message-files">
                {message.payload.attachments.map((attachment) => (
                  <WorkspaceFile
                    key={attachment.relativePath}
                    relativePath={attachment.relativePath}
                    workspacePath={group.workspacePath}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <Avatar name="你" color="var(--accent)" size={34} square />
      </article>
    )
  }

  if (message.kind === 'summary') {
    return (
      <article className="agc-message agc-message--summary">
        <Avatar name={message.authorName} color={message.authorColor} size={34} crown />
        <div className="agc-message__body">
          <div className="agc-message__meta">
            <span className="agc-message__author">{message.authorName}</span>
            <span className="agc-role-tag agc-role-tag--master">
              <Crown size={11} /> 主控
            </span>
            <span className="agc-role-tag agc-role-tag--summary">
              <Sparkles size={11} /> 最终汇报
            </span>
            <time>{formatTime(message.createdAt)}</time>
          </div>
          <div className="agc-bubble agc-bubble--summary">
            <Markdown>{message.content}</Markdown>
          </div>
          {message.payload.usage ? <TokenUsageFooter usage={message.payload.usage} /> : null}
        </div>
      </article>
    )
  }

  const report = message.payload.report
  const isReport = message.kind === 'report' && report
  const memberIsMaster = isMaster && !isReport
  const assignmentStatus: AssignmentStatus | null = assignment?.status ?? null

  return (
    <article className={cx('agc-message', isReport && 'agc-message--report')}>
      <Avatar name={message.authorName} color={message.authorColor} size={34} crown={isMaster} />
      <div className="agc-message__body">
        <div className="agc-message__meta">
          <span className="agc-message__author">{message.authorName}</span>
          {memberIsMaster ? (
            <span className="agc-role-tag agc-role-tag--master">
              <Crown size={11} /> 主控
            </span>
          ) : null}
          {isReport ? (
            <span className={cx('agc-role-tag', report.status === 'blocked' && 'agc-role-tag--danger')}>
              {report.status === 'blocked' ? '阻塞报告' : '交付报告'}
            </span>
          ) : null}
          {isReport && assignmentStatus ? (
            <StatusBadge tone={assignmentTone(assignmentStatus)}>
              {assignmentStatusLabel(assignmentStatus)}
            </StatusBadge>
          ) : null}
          <time>{formatTime(message.createdAt)}</time>
        </div>
        <div className={cx('agc-bubble', isReport && 'agc-bubble--report')}>
          <Markdown>{message.content}</Markdown>
          {isReport && report.artifacts.length ? (
            <div className="agc-message-files">
              {report.artifacts.map((artifact) => (
                <WorkspaceFile
                  key={`${message.id}-${artifact.path}`}
                  relativePath={artifact.path}
                  workspacePath={group.workspacePath}
                  note={artifact.note}
                />
              ))}
            </div>
          ) : null}
        </div>
        {message.payload.usage ? <TokenUsageFooter usage={message.payload.usage} /> : null}
      </div>
    </article>
  )
}

function NormalTextBubble({
  message,
  isMaster,
  group
}: {
  message: MessageInfo
  isMaster: boolean
  group: GroupInfo
}): React.JSX.Element {
  return (
    <article className="agc-message">
      <Avatar name={message.authorName} color={message.authorColor} size={34} crown={isMaster} />
      <div className="agc-message__body">
        <div className="agc-message__meta">
          <span className="agc-message__author">{message.authorName}</span>
          {isMaster ? (
            <span className="agc-role-tag agc-role-tag--master">
              <Crown size={11} /> 主控
            </span>
          ) : null}
          <time>{formatTime(message.createdAt)}</time>
        </div>
        <div className="agc-bubble">
          <Markdown>{message.content}</Markdown>
        </div>
        {message.payload.usage ? <TokenUsageFooter usage={message.payload.usage} /> : null}
      </div>
    </article>
  )
}

function PlanCard({ workItem, actions }: { workItem: WorkItemInfo; actions: PlanActions }): React.JSX.Element {
  const done = workItem.assignments.filter((assignment) => assignment.status === 'done').length
  const total = workItem.assignments.length
  const busy = actions.busyWorkId === workItem.id
  const actionable = workItem.status === 'awaiting_approval'
  const showError = Boolean(workItem.error) && ['needs_attention', 'cancelled'].includes(workItem.status)
  return (
    <div className={cx('agc-plan-card', `is-${workItem.status}`)}>
      <div className="agc-plan-card__head">
        <div className="agc-plan-card__title">
          <span className="agc-plan-card__eyebrow">主控拆解</span>
          <strong>{workItem.title}</strong>
        </div>
        <StatusBadge tone={workTone(workItem.status)} dot>
          {workStatusLabel(workItem.status)}
        </StatusBadge>
      </div>
      <p className="agc-plan-card__summary">{workItem.summary}</p>
      {total > 0 ? (
        <div className="agc-plan-card__progress">
          <div className="agc-progress">
            <span style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} />
          </div>
          <span>
            {done}/{total} 已完成
          </span>
        </div>
      ) : null}
      <div className="agc-plan-card__assignments">
        {workItem.assignments.map((assignment) => (
          <button
            key={assignment.id}
            type="button"
            className="agc-assignment"
            onClick={() => actions.onOpenAssignment(assignment.id)}
            title="查看子任务详情、执行记录与文件"
          >
            <div className="agc-assignment__top">
              <span className="agc-assignment__key">{assignment.key}</span>
              <span className="agc-assignment__mention">
                @<strong>{assignment.assigneeName}</strong>
                {assignment.assigneeRole ? (
                  <span className="agc-assignment__role">{assignment.assigneeRole}</span>
                ) : null}
              </span>
              <span className="agc-assignment__spacer" />
              <StatusBadge tone={assignmentTone(assignment.status)} dot={assignment.status === 'running'}>
                {assignmentStatusLabel(assignment.status)}
              </StatusBadge>
            </div>
            <div className="agc-assignment__title">{assignment.title}</div>
            <div className="agc-assignment__brief">{assignment.brief}</div>
            <div className="agc-assignment__meta">
              <span>{assignment.readOnly ? '只读任务' : '可写工作区'}</span>
              {assignment.dependsOn.length ? <span>依赖 {assignment.dependsOn.join('、')}</span> : null}
              {assignment.attempt > 1 ? <span>第 {assignment.attempt} 次执行</span> : null}
              <span>验收：{assignment.acceptance.join('；')}</span>
            </div>
            {assignment.reviewNote ? (
              <div
                className={cx(
                  'agc-assignment__review',
                  assignment.reviewDecision === 'rework' && 'is-warn',
                  assignment.reviewDecision === 'accept' && 'is-ok'
                )}
              >
                {assignment.reviewDecision === 'accept' ? <CheckCircle2 size={13} /> : <CircleAlert size={13} />}
                <span>
                  {assignment.reviewDecision === 'accept'
                    ? '主控验收通过'
                    : assignment.reviewDecision === 'rework'
                      ? '主控要求返工'
                      : '主控请求用户介入'}
                  ：{assignment.reviewNote}
                </span>
              </div>
            ) : null}
            {assignment.error ? (
              <div className="agc-assignment__error">
                <CircleAlert size={13} />
                <span>{assignment.error}</span>
              </div>
            ) : null}
          </button>
        ))}
      </div>
      {actionable ? (
        <div className="agc-plan-card__actions">
          <div>
            <strong>确认后成员才会开始执行</strong>
            <span>主控会按 @ 的顺序把任务派给上面的成员。</span>
          </div>
          <div className="agc-plan-card__buttons">
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => actions.onAdjustPlan(workItem.id)}
            >
              <Pencil size={14} />
              调整计划
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() => actions.onApprovePlan(workItem.id)}
            >
              {busy ? <Spinner size={14} /> : <Play size={14} />}
              批准并开始
            </Button>
          </div>
        </div>
      ) : null}
      {showError ? (
        <div className="agc-plan-card__error">
          <CircleAlert size={14} />
          <span>{workItem.error}</span>
        </div>
      ) : null}
    </div>
  )
}

function LiveStreamRow({ stream }: { stream: LiveStream }): React.JSX.Element {
  const compact = stream.phase === 'plan' || stream.phase === 'review'
  if (compact) {
    return (
      <div className="agc-live-indicator">
        <Avatar name={stream.authorName} color={stream.authorColor} size={28} crown={stream.phase === 'review'} />
        <div>
          <strong>{phaseLabel(stream.phase)}</strong>
          <span className="agc-typing">
            <i />
            <i />
            <i />
          </span>
        </div>
      </div>
    )
  }
  return (
    <article className={cx('agc-message', stream.phase === 'summary' && 'agc-message--summary')}>
      <Avatar
        name={stream.authorName}
        color={stream.authorColor}
        size={34}
        crown={stream.phase === 'summary'}
      />
      <div className="agc-message__body">
        <div className="agc-message__meta">
          <span className="agc-message__author">{stream.authorName}</span>
          <span className={cx('agc-role-tag', stream.phase === 'summary' && 'agc-role-tag--summary')}>
            {stream.phase === 'summary' ? '最终汇报' : '正在执行'}
          </span>
          <span className="agc-typing">
            <i />
            <i />
            <i />
          </span>
        </div>
        <div className={cx('agc-bubble', stream.phase === 'summary' && 'agc-bubble--summary')}>
          {stream.text.trim() ? (
            <Markdown>{stream.text}</Markdown>
          ) : (
            <span className="agc-live-placeholder">正在思考并准备下一步…</span>
          )}
        </div>
        {stream.error ? <div className="agc-review-line is-warn">{stream.error}</div> : null}
      </div>
    </article>
  )
}

export function MessageList({
  messages,
  group,
  workItems,
  streams,
  actions
}: {
  messages: MessageInfo[]
  group: GroupInfo
  workItems: WorkItemInfo[]
  streams: LiveStream[]
  actions: PlanActions
}): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  const userIntentUntilRef = useRef(0)
  const [atBottom, setAtBottom] = useState(true)
  const liveSignature = useMemo(
    () => streams.map((stream) => `${stream.streamId}:${stream.text.length}`).join('|'),
    [streams]
  )

  const scrollToBottom = (smooth = true): void => {
    const element = scrollRef.current
    if (!element) return
    element.scrollTo({ top: element.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  }

  useLayoutEffect(() => {
    if (stickToBottomRef.current) scrollToBottom(false)
  }, [messages.length, liveSignature])

  useEffect(() => {
    stickToBottomRef.current = true
    setAtBottom(true)
    const frame = requestAnimationFrame(() => scrollToBottom(false))
    return () => cancelAnimationFrame(frame)
  }, [group.id])

  useEffect(() => {
    const scrollElement = scrollRef.current
    const contentElement = contentRef.current
    if (!scrollElement || !contentElement) return
    const keepPinned = (): void => {
      if (stickToBottomRef.current) scrollElement.scrollTop = scrollElement.scrollHeight
    }
    const observer = new ResizeObserver(keepPinned)
    observer.observe(scrollElement)
    observer.observe(contentElement)
    return () => observer.disconnect()
  }, [])

  const markScrollIntent = (): void => {
    userIntentUntilRef.current = Date.now() + 500
  }

  const empty = messages.length === 0 && streams.length === 0

  return (
    <div className="agc-message-area">
      <div
        className="agc-message-scroll"
        ref={scrollRef}
        onWheel={markScrollIntent}
        onPointerDown={markScrollIntent}
        onKeyDown={(event) => {
          if (['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' '].includes(event.key)) {
            markScrollIntent()
          }
        }}
        onScroll={(event) => {
          const element = event.currentTarget
          const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 90
          setAtBottom(nearBottom)
          if (nearBottom) stickToBottomRef.current = true
          else if (Date.now() < userIntentUntilRef.current) stickToBottomRef.current = false
        }}
      >
        <div className="agc-message-content" ref={contentRef}>
          {empty ? (
            <EmptyState
              icon={<MessageSquareText size={30} />}
              title="这个群还没有对话"
              description="发一条任务或问题，主控会先判断是直接回答、向你澄清，还是拆成带 @成员 的工作计划。"
            />
          ) : (
            <div className="agc-message-stack">
              {messages.map((message, index) => {
                const previous = messages[index - 1]
                const beginsNewDay = !previous || dayKey(previous.createdAt) !== dayKey(message.createdAt)
                return (
                  <Fragment key={message.id}>
                    {beginsNewDay ? <div className="agc-date-divider">{dayLabel(message.createdAt)}</div> : null}
                    <MessageBubble message={message} group={group} workItems={workItems} actions={actions} />
                  </Fragment>
                )
              })}
              {streams.map((stream) => (
                <LiveStreamRow key={stream.streamId} stream={stream} />
              ))}
            </div>
          )}
        </div>
      </div>
      {!atBottom && !empty ? (
        <button
          type="button"
          className="agc-jump-bottom"
          onClick={() => {
            stickToBottomRef.current = true
            scrollToBottom(true)
          }}
        >
          <ChevronDown size={16} />
          回到底部
        </button>
      ) : null}
    </div>
  )
}
