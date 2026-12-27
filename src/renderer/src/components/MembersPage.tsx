import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Bot, Plus, UsersRound } from 'lucide-react'
import type { AgentPublic } from '../../../shared/types'
import { getErrorMessage, type AppView } from '../api'
import { useApiMutation } from '../hooks'
import { MemberCardDialog } from './MemberCardDialog'
import { reasoningEffortLabel } from './ReasoningEffortControl'
import { RoleCard } from './RoleCard'
import { Button, ConfirmDialog, EmptyState, Spinner, StatusBadge } from './ui'

export function MembersPage({ onNavigate }: { onNavigate: (view: AppView) => void }): React.JSX.Element {
  const agentsQuery = useQuery({ queryKey: ['agents'], queryFn: window.api.agents.list })
  const providersQuery = useQuery({ queryKey: ['providers'], queryFn: window.api.providers.list })
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<AgentPublic | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AgentPublic | null>(null)

  const removeMutation = useApiMutation({
    mutationFn: window.api.agents.remove,
    successMessage: '成员已删除',
    invalidate: [['agents'], ['groups-list'], ['group']]
  })
  const agents = agentsQuery.data ?? []
  const providers = providersQuery.data ?? []
  const loading = agentsQuery.isLoading || providersQuery.isLoading

  function openCreate(): void {
    setEditing(null)
    setDialogOpen(true)
  }

  function openEdit(agent: AgentPublic): void {
    setEditing(agent)
    setDialogOpen(true)
  }

  return (
    <div className="agc-page">
      <header className="agc-page-header">
        <div>
          <span className="agc-eyebrow">AI members</span>
          <h1>AI 成员</h1>
          <p>每个成员是一个带名字与角色设定的模型身份，可以重复拉到不同群里。</p>
        </div>
        <Button variant="primary" onClick={openCreate}>
          <Plus size={15} /> 添加成员
        </Button>
      </header>

      {providers.length === 0 && !loading ? (
        <div className="agc-page-note agc-page-note--action">
          <Bot size={15} />
          <span>成员需要绑定模型服务。先接入模型，才能让它们进入群聊工作。</span>
          <Button variant="soft" size="sm" onClick={() => onNavigate('providers')}>
            去配置模型服务
          </Button>
        </div>
      ) : null}

      {loading ? (
        <div className="agc-page-loading">
          <Spinner size={22} />
        </div>
      ) : agentsQuery.isError ? (
        <EmptyState
          icon={<UsersRound size={28} />}
          title="读取成员失败"
          description={getErrorMessage(agentsQuery.error)}
          actions={<Button onClick={() => void agentsQuery.refetch()}>重试</Button>}
        />
      ) : agents.length === 0 ? (
        <EmptyState
          icon={<UsersRound size={30} />}
          title="还没有 AI 成员"
          description="创建两个以上成员：一个做主控负责拆解和验收，其他做执行者负责动手完成工作。"
          actions={
            <Button variant="primary" disabled={providers.length === 0} onClick={openCreate}>
              <Plus size={15} /> 添加第一个成员
            </Button>
          }
        />
      ) : (
        <div className="agc-card-grid agc-card-grid--members">
          {agents.map((agent) => (
            <RoleCard
              key={agent.id}
              card={agent}
              variant="grid"
              badge={
                <StatusBadge tone={agent.reasoningEffort === 'auto' ? 'neutral' : 'info'}>
                  推理 · {reasoningEffortLabel(agent.reasoningEffort)}
                </StatusBadge>
              }
              onOpen={() => openEdit(agent)}
              onDelete={() => setDeleteTarget(agent)}
            />
          ))}
        </div>
      )}

      {dialogOpen ? (
        <MemberCardDialog
          key={editing?.id ?? 'new'}
          agent={editing}
          providers={providers}
          onClose={() => setDialogOpen(false)}
          onSaved={() => setDialogOpen(false)}
          onNavigate={onNavigate}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除 AI 成员？"
        message={
          deleteTarget
            ? `将删除成员「${deleteTarget.name}」。如果它还在任何群里，应用会阻止删除；请先从群设置里移除它。`
            : ''
        }
        confirmLabel="删除成员"
        danger
        busy={removeMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return
          void removeMutation
            .mutateAsync(deleteTarget.id)
            .then(() => setDeleteTarget(null))
            .catch(() => undefined)
        }}
      />
    </div>
  )
}
