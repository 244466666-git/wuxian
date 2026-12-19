import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, CircleAlert, ListChecks, RefreshCcw, ShieldCheck } from 'lucide-react'
import type { WorkItemStatus } from '../../../shared/types'
import {
  formatTime,
  getErrorMessage,
  workStatusLabel,
  workTone
} from '../api'
import { ApprovalCard } from './ApprovalCard'
import { Button, EmptyState, Spinner, StatusBadge, cx } from './ui'

type TaskTab = 'all' | 'active' | 'needs_attention' | 'completed'

const ACTIVE_STATUSES: WorkItemStatus[] = ['awaiting_approval', 'active', 'finalizing']

export function TasksPage({
  onOpenGroup,
  onGoGroups
}: {
  onOpenGroup: (groupId: string) => void
  onGoGroups: () => void
}): React.JSX.Element {
  const [tab, setTab] = useState<TaskTab>('all')
  const query = useQuery({
    queryKey: ['tasks'],
    queryFn: window.api.tasks.overview,
    refetchInterval: (state) => {
      const data = state.state.data
      if (!data) return false
      return data.approvals.length || data.workItems.some((work) => ACTIVE_STATUSES.includes(work.status)) ? 6000 : false
    }
  })
  const data = query.data
  const counts = useMemo(() => {
    const items = data?.workItems ?? []
    return {
      all: items.length,
      active: items.filter((item) => ACTIVE_STATUSES.includes(item.status)).length,
      needs_attention: items.filter((item) => item.status === 'needs_attention').length,
      completed: items.filter((item) => item.status === 'completed').length
    }
  }, [data])
  const workItems = useMemo(() => {
    const items = data?.workItems ?? []
    if (tab === 'all') return items
    if (tab === 'active') return items.filter((item) => ACTIVE_STATUSES.includes(item.status))
    if (tab === 'needs_attention') return items.filter((item) => item.status === 'needs_attention')
    return items.filter((item) => item.status === 'completed')
  }, [data, tab])

  return (
    <div className="agc-page">
      <header className="agc-page-header">
        <div>
          <span className="agc-eyebrow">Tasks & approvals</span>
          <h1>任务</h1>
          <p>跨群查看主控拆出的工作项、执行进度，以及正在等你的工具确认。</p>
        </div>
        <Button variant="secondary" loading={query.isFetching && !query.isLoading} onClick={() => void query.refetch()}>
          <RefreshCcw size={14} /> 刷新
        </Button>
      </header>

      {query.isLoading ? (
        <div className="agc-page-loading">
          <Spinner size={22} />
        </div>
      ) : query.isError ? (
        <EmptyState
          icon={<CircleAlert size={28} />}
          title="读取任务失败"
          description={getErrorMessage(query.error)}
          actions={<Button onClick={() => void query.refetch()}>重试</Button>}
        />
      ) : (
        <>
          {data?.approvals.length ? (
            <section className="agc-tasks-section">
              <div className="agc-section-title">
                <ShieldCheck size={16} />
                <h2>等待你确认</h2>
                <span>{data.approvals.length}</span>
              </div>
              <div className="agc-approval-list">
                {data.approvals.map((approval) => (
                  <ApprovalCard key={approval.id} approval={approval} />
                ))}
              </div>
            </section>
          ) : null}

          <div className="agc-tabs" role="tablist" aria-label="工作项筛选">
            {(
              [
                ['all', '全部', counts.all],
                ['active', '进行中', counts.active],
                ['needs_attention', '需处理', counts.needs_attention],
                ['completed', '已完成', counts.completed]
              ] as Array<[TaskTab, string, number]>
            ).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                className={cx('agc-tab', tab === value && 'is-active')}
                onClick={() => setTab(value)}
              >
                {label}
                <span>{count}</span>
              </button>
            ))}
          </div>

          {workItems.length === 0 ? (
            <EmptyState
              icon={<ListChecks size={30} />}
              title={counts.all === 0 ? '还没有工作项' : '这个筛选下没有任务'}
              description={
                counts.all === 0
                  ? '进入一个群聊，把任务发给主控。主控拆解出的计划和子任务会出现在这里。'
                  : '切换到其他标签，或回到群聊里发起一个新任务。'
              }
              actions={
                counts.all === 0 ? (
                  <Button variant="primary" onClick={onGoGroups}>
                    去群聊
                  </Button>
                ) : null
              }
            />
          ) : (
            <div className="agc-task-list">
              {workItems.map((work) => {
                const percent = work.total ? Math.round((work.done / work.total) * 100) : 0
                return (
                  <button
                    key={work.id}
                    type="button"
                    className="agc-task-card"
                    onClick={() => onOpenGroup(work.groupId)}
                  >
                    <div className="agc-task-card__main">
                      <div className="agc-task-card__head">
                        <StatusBadge tone={workTone(work.status)} dot={work.status === 'active'}>
                          {workStatusLabel(work.status)}
                        </StatusBadge>
                        <span className="agc-task-card__group">{work.groupName}</span>
                        <time>{formatTime(work.updatedAt)}</time>
                      </div>
                      <h3>{work.title}</h3>
                      <p>{work.summary || '主控还没有写计划摘要。'}</p>
                      <div className="agc-task-card__progress">
                        <div className="agc-progress">
                          <span style={{ width: `${percent}%` }} />
                        </div>
                        <span>
                          {work.done}/{work.total} 完成
                        </span>
                        {work.running ? <span>{work.running} 个执行中</span> : null}
                        {work.blocked ? <span className="is-danger">{work.blocked} 个需处理</span> : null}
                        <span>主控 · {work.masterName}</span>
                      </div>
                    </div>
                    <span className="agc-task-card__open" aria-hidden="true">
                      <ArrowUpRight size={18} />
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </>
      )}
    </div>
  )
}
