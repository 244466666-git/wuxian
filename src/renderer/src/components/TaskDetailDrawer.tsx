import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  CircleAlert,
  FileText,
  History,
  Square,
  Terminal,
  Wrench,
  X
} from 'lucide-react'
import type { AssignmentStatus, RunInfo, SnapshotInfo, ToolCallInfo } from '../../../shared/types'
import {
  assignmentStatusLabel,
  assignmentTone,
  formatFullTime,
  formatTime,
  formatTokens,
  getErrorMessage,
  workStatusLabel,
  workTone
} from '../api'
import { useApiMutation } from '../hooks'
import {
  Avatar,
  Button,
  ConfirmDialog,
  Spinner,
  StatusBadge,
  cx,
  useToast
} from './ui'
import { WorkspaceFile } from './WorkspaceFile'

function toolLabel(name: string): string {
  switch (name) {
    case 'list_dir':
      return '查看目录'
    case 'read_file':
      return '读取文件'
    case 'search_files':
      return '搜索文件'
    case 'write_file':
      return '写入文件'
    case 'edit_file':
      return '修改文件'
    case 'run_command':
      return '运行命令'
    default:
      return name
  }
}

function toolStatusLabel(status: ToolCallInfo['status']): string {
  switch (status) {
    case 'running':
      return '运行中'
    case 'done':
      return '完成'
    case 'error':
      return '失败'
    case 'denied':
      return '被拒绝'
    case 'awaiting_approval':
      return '等待确认'
  }
}

function runStatusLabel(status: RunInfo['status']): string {
  switch (status) {
    case 'running':
      return '运行中'
    case 'done':
      return '已完成'
    case 'error':
      return '失败'
    case 'blocked':
      return '阻塞'
    case 'interrupted':
      return '已中断'
    case 'cancelled':
      return '已取消'
  }
}

function runTone(status: RunInfo['status']): 'info' | 'success' | 'danger' | 'warning' | 'neutral' {
  if (status === 'done') return 'success'
  if (status === 'running') return 'info'
  if (status === 'error' || status === 'blocked') return 'danger'
  if (status === 'interrupted') return 'warning'
  return 'neutral'
}

export function TaskDetailDrawer({
  assignmentId,
  onClose
}: {
  assignmentId: string | null
  onClose: () => void
}): React.JSX.Element | null {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [confirmStop, setConfirmStop] = useState(false)
  const [restoreTarget, setRestoreTarget] = useState<SnapshotInfo | null>(null)
  const [restoring, setRestoring] = useState(false)

  const query = useQuery({
    queryKey: ['assignment', assignmentId],
    queryFn: () => window.api.work.assignmentDetail(assignmentId!),
    enabled: Boolean(assignmentId),
    refetchInterval: (state) => {
      const detail = state.state.data
      if (!detail) return false
      return ['running', 'awaiting_review', 'rework'].includes(detail.assignment.status) ? 3000 : false
    }
  })
  const detail = query.data
  const stopMutation = useApiMutation({
    mutationFn: window.api.work.stopAssignment,
    successMessage: '已中止这个子任务',
    invalidate: [['assignment'], ['group', detail?.group.id], ['groups-list'], ['tasks']]
  })

  useEffect(() => {
    if (!assignmentId) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
    }
  }, [assignmentId, onClose])

  useEffect(() => {
    setConfirmStop(false)
    setRestoreTarget(null)
  }, [assignmentId])

  async function stopAssignment(): Promise<void> {
    if (!detail) return
    try {
      await stopMutation.mutateAsync(detail.assignment.id)
      setConfirmStop(false)
    } catch {
      // toast from hook
    }
  }

  async function restore(snapshot: SnapshotInfo): Promise<void> {
    setRestoring(true)
    try {
      const result = await window.api.snapshots.restore(snapshot.id)
      if (result.status === 'restored') toast.success(result.message)
      else toast.error(result.message)
      setRestoreTarget(null)
      void queryClient.invalidateQueries({ queryKey: ['assignment', assignmentId] })
      void queryClient.invalidateQueries({ queryKey: ['group'] })
      void queryClient.invalidateQueries({ queryKey: ['groups-list'] })
    } catch (error) {
      toast.error(getErrorMessage(error))
    } finally {
      setRestoring(false)
    }
  }

  if (!assignmentId) return null

  return createPortal(
    <>
      <div
        className="agc-drawer-overlay"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose()
        }}
      >
        <aside className="agc-drawer" role="dialog" aria-modal="true" aria-label="子任务详情">
          <header className="agc-drawer__header">
            <div>
              <span className="agc-eyebrow">Sub-task</span>
              <h2>子任务详情</h2>
            </div>
            <button type="button" className="agc-icon-button" aria-label="关闭" title="关闭" onClick={onClose}>
              <X size={18} />
            </button>
          </header>

          {query.isLoading ? (
            <div className="agc-drawer__loading">
              <Spinner size={22} />
            </div>
          ) : query.isError || !detail ? (
            <div className="agc-drawer__loading">
              <CircleAlert size={22} />
              <span>{query.error ? getErrorMessage(query.error) : '没有找到这个子任务。'}</span>
            </div>
          ) : (
            <div className="agc-drawer__scroll">
              <section className="agc-drawer-hero">
                <div className="agc-drawer-hero__top">
                  <span className="agc-assignment__key">{detail.assignment.key}</span>
                  <StatusBadge tone={assignmentTone(detail.assignment.status)} dot={detail.assignment.status === 'running'}>
                    {assignmentStatusLabel(detail.assignment.status)}
                  </StatusBadge>
                  {detail.assignment.readOnly ? <StatusBadge tone="neutral">只读</StatusBadge> : <StatusBadge tone="neutral">可写</StatusBadge>}
                </div>
                <h3>{detail.assignment.title}</h3>
                <div className="agc-drawer-hero__people">
                  <Avatar name={detail.assignment.assigneeName} color={detail.assignment.assigneeColor} size={28} />
                  <span>
                    执行成员 <strong>{detail.assignment.assigneeName}</strong>
                    {detail.assignment.assigneeRole ? ` · ${detail.assignment.assigneeRole}` : ''}
                  </span>
                </div>
                <div className="agc-drawer-hero__context">
                  <span>所属群：{detail.group.name}</span>
                  <span>工作项：{detail.workItem.title}</span>
                  <span>主控：{detail.workItem.masterName}</span>
                  <StatusBadge tone={workTone(detail.workItem.status)}>{workStatusLabel(detail.workItem.status)}</StatusBadge>
                </div>
              </section>

              {detail.assignment.error ? (
                <div className="agc-drawer-alert">
                  <CircleAlert size={15} />
                  <span>{detail.assignment.error}</span>
                </div>
              ) : null}

              <section className="agc-drawer-section">
                <h3>任务说明</h3>
                <div className="agc-drawer-brief">{detail.assignment.brief}</div>
                <div className="agc-drawer-acceptance">
                  <strong>验收标准</strong>
                  <ul>
                    {detail.assignment.acceptance.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
                <dl className="agc-drawer-meta">
                  <div>
                    <dt>执行次数</dt>
                    <dd>{detail.assignment.attempt}</dd>
                  </div>
                  <div>
                    <dt>返工次数</dt>
                    <dd>{detail.assignment.reworkCount}</dd>
                  </div>
                  <div>
                    <dt>前置依赖</dt>
                    <dd>{detail.assignment.dependsOn.length ? detail.assignment.dependsOn.join('、') : '无'}</dd>
                  </div>
                  <div>
                    <dt>开始时间</dt>
                    <dd>{detail.assignment.startedAt ? formatFullTime(detail.assignment.startedAt) : '尚未开始'}</dd>
                  </div>
                  <div>
                    <dt>完成时间</dt>
                    <dd>{detail.assignment.completedAt ? formatFullTime(detail.assignment.completedAt) : '尚未完成'}</dd>
                  </div>
                </dl>
              </section>

              {detail.assignment.reviewNote ? (
                <section className="agc-drawer-section">
                  <h3>主控验收</h3>
                  <div
                    className={cx(
                      'agc-drawer-review',
                      detail.assignment.reviewDecision === 'accept' && 'is-ok',
                      detail.assignment.reviewDecision === 'rework' && 'is-warn'
                    )}
                  >
                    {detail.assignment.reviewDecision === 'accept' ? <CheckCircle2 size={15} /> : <CircleAlert size={15} />}
                    <span>
                      {detail.assignment.reviewDecision === 'accept'
                        ? '通过'
                        : detail.assignment.reviewDecision === 'rework'
                          ? '要求返工'
                          : '升级给用户'}
                      ：{detail.assignment.reviewNote}
                    </span>
                  </div>
                </section>
              ) : null}

              <section className="agc-drawer-section">
                <h3>成员报告</h3>
                {detail.assignment.report ? (
                  <div className="agc-drawer-report">
                    <div className="agc-drawer-report__head">
                      <StatusBadge tone={detail.assignment.report.status === 'blocked' ? 'danger' : 'neutral'}>
                        {detail.assignment.report.status === 'blocked' ? '阻塞报告' : '完成报告'}
                      </StatusBadge>
                      <span>{formatTime(detail.assignment.report.createdAt)}</span>
                    </div>
                    <div className="agc-drawer-report__summary">{detail.assignment.report.summary}</div>
                    {detail.assignment.report.artifacts.length ? (
                      <div className="agc-drawer-files">
                        {detail.assignment.report.artifacts.map((artifact) => (
                          <WorkspaceFile
                            key={artifact.path}
                            relativePath={artifact.path}
                            workspacePath={detail.group.workspacePath}
                            note={artifact.note}
                          />
                        ))}
                      </div>
                    ) : (
                      <span className="agc-muted">这次报告没有列出产物文件。</span>
                    )}
                  </div>
                ) : (
                  <div className="agc-muted">成员还没有提交报告。</div>
                )}
              </section>

              <section className="agc-drawer-section">
                <h3>
                  <History size={15} /> 执行记录
                </h3>
                {detail.runs.length ? (
                  <div className="agc-run-list">
                    {detail.runs.map((run) => {
                      const toolCalls = detail.toolCalls.filter((call) => call.runId === run.id)
                      return (
                        <article key={run.id} className="agc-run">
                          <header className="agc-run__head">
                            <strong>第 {run.attempt} 次尝试</strong>
                            <StatusBadge tone={runTone(run.status)}>{runStatusLabel(run.status)}</StatusBadge>
                            <span>{formatTime(run.startedAt)}</span>
                            {run.usage?.totalTokens ? <span>{formatTokens(run.usage)}</span> : null}
                          </header>
                          {run.error ? <div className="agc-run__error">{run.error}</div> : null}
                          {toolCalls.length ? (
                            <div className="agc-tool-list">
                              {toolCalls.map((call) => (
                                <details key={call.id} className="agc-tool">
                                  <summary>
                                    {call.name === 'run_command' ? (
                                      <Terminal size={14} />
                                    ) : call.name === 'write_file' || call.name === 'edit_file' || call.name === 'read_file' ? (
                                      <FileText size={14} />
                                    ) : (
                                      <Wrench size={14} />
                                    )}
                                    <span className="agc-tool__name">{toolLabel(call.name)}</span>
                                    <span className={cx('agc-tool__status', `is-${call.status}`)}>
                                      {toolStatusLabel(call.status)}
                                    </span>
                                    <span className="agc-tool__time">{formatTime(call.createdAt)}</span>
                                  </summary>
                                  <div className="agc-tool__body">
                                    <span className="agc-tool__label">参数</span>
                                    <pre>{call.argsPreview}</pre>
                                    {call.resultPreview ? (
                                      <>
                                        <span className="agc-tool__label">结果</span>
                                        <pre>{call.resultPreview}</pre>
                                      </>
                                    ) : null}
                                  </div>
                                </details>
                              ))}
                            </div>
                          ) : (
                            <div className="agc-muted">这次执行没有工作区工具记录。</div>
                          )}
                        </article>
                      )
                    })}
                  </div>
                ) : (
                  <div className="agc-muted">尚未开始执行，所以还没有运行记录。</div>
                )}
              </section>

              <section className="agc-drawer-section">
                <h3>文件快照</h3>
                <p className="agc-drawer-hint">
                  文件工具每次改写前都会保存第一版原文；只记录通过文件工具写入的文件，运行命令造成的修改不在快照内。如果文件之后又被改过，恢复会被拒绝。
                </p>
                {detail.snapshots.length ? (
                  <div className="agc-snapshot-list">
                    {detail.snapshots.map((snapshot) => (
                      <div key={snapshot.id} className="agc-snapshot">
                        <FileText size={15} />
                        <div>
                          <strong>{snapshot.path}</strong>
                          <span>
                            {snapshot.existed ? '修改前文件存在' : '本次新建的文件'} · {formatTime(snapshot.createdAt)}
                          </span>
                        </div>
                        <Button variant="secondary" size="sm" onClick={() => setRestoreTarget(snapshot)}>
                          恢复
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="agc-muted">还没有文件工具写入的快照。</div>
                )}
              </section>

              {['running', 'awaiting_review', 'rework'].includes(detail.assignment.status) ? (
                <section className="agc-drawer-section agc-drawer-section--actions">
                  <Button
                    variant="danger"
                    loading={stopMutation.isPending}
                    disabled={stopMutation.isPending}
                    onClick={() => setConfirmStop(true)}
                  >
                    <Square size={14} /> 中止这个子任务
                  </Button>
                </section>
              ) : null}
            </div>
          )}
        </aside>
      </div>
      <ConfirmDialog
        open={confirmStop}
        title="中止这个子任务？"
        message="执行成员的模型调用和正在运行的命令会被中断，这个子任务会标记为已取消。你可以之后在群工作区里重试整个工作项。"
        confirmLabel="中止子任务"
        danger
        busy={stopMutation.isPending}
        onCancel={() => setConfirmStop(false)}
        onConfirm={() => void stopAssignment()}
      />
      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title="恢复文件快照？"
        message={
          restoreTarget
            ? `将把 ${restoreTarget.path} 恢复到这个子任务第一次改写前的内容。只有当文件在那之后没有被再次改动时，恢复才会成功。`
            : ''
        }
        confirmLabel="恢复文件"
        busy={restoring}
        onCancel={() => setRestoreTarget(null)}
        onConfirm={() => {
          if (!restoreTarget) return
          if (restoreTarget) void restore(restoreTarget)
        }}
      />
    </>,
    document.body
  )
}
