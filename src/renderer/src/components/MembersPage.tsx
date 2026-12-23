import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Bot, Check, Pencil, Plus, Trash2, UsersRound } from 'lucide-react'
import {
  AGENT_INSTRUCTIONS_MAX_LENGTH,
  normalizeAgentInstructions
} from '../../../shared/instructions'
import type { ReasoningEffort } from '../../../shared/reasoning'
import { autoContextWindow } from '../../../shared/usage'
import type { AgentPublic, ProviderPublic } from '../../../shared/types'
import { AVATAR_COLORS, getErrorMessage, type AppView } from '../api'
import { useApiMutation } from '../hooks'
import { MemberInstructionsEditor } from './MemberInstructionsEditor'
import { ReasoningEffortControl, reasoningEffortLabel } from './ReasoningEffortControl'
import {
  Avatar,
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

function MemberDialog({
  open,
  agent,
  providers,
  onClose,
  onSaved,
  onNavigate
}: {
  open: boolean
  agent: AgentPublic | null
  providers: ProviderPublic[]
  onClose: () => void
  onSaved: () => void
  onNavigate: (view: AppView) => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [instructions, setInstructions] = useState('')
  const [persona, setPersona] = useState('')
  const [providerId, setProviderId] = useState('')
  const [model, setModel] = useState('')
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>('auto')
  const [contextWindow, setContextWindow] = useState('')
  const [color, setColor] = useState(AVATAR_COLORS[0])
  const [error, setError] = useState('')

  const saveMutation = useApiMutation({
    mutationFn: window.api.agents.save,
    successMessage: '成员已保存',
    invalidate: [['agents'], ['groups-list'], ['group']]
  })
  const selectedProvider = providers.find((provider) => provider.id === providerId) ?? null

  useEffect(() => {
    if (!open) return
    if (agent) {
      setName(agent.name)
      setRole(agent.role)
      setInstructions(agent.instructions)
      setPersona(agent.persona)
      setProviderId(agent.providerId)
      setModel(agent.model)
      setReasoningEffort(agent.reasoningEffort)
      setContextWindow(agent.contextWindow == null ? '' : String(agent.contextWindow))
      setColor(agent.avatarColor)
    } else {
      setName('')
      setRole('')
      setInstructions('')
      setPersona('')
      setProviderId(providers[0]?.id ?? '')
      setModel('')
      setReasoningEffort('auto')
      setContextWindow('')
      setColor(AVATAR_COLORS[providers.length % AVATAR_COLORS.length])
    }
    setError('')
  }, [open, agent?.id])

  async function save(): Promise<void> {
    if (!name.trim()) {
      setError('请填写成员名字。')
      return
    }
    if (!providerId) {
      setError('请选择模型服务。')
      return
    }
    if (!model.trim()) {
      setError('请选择或填写模型 ID。')
      return
    }
    if (normalizeAgentInstructions(instructions).length > AGENT_INSTRUCTIONS_MAX_LENGTH) {
      setError(`调用说明不能超过 ${AGENT_INSTRUCTIONS_MAX_LENGTH} 个字符。`)
      return
    }
    const windowText = contextWindow.trim()
    const windowValue = windowText ? Number(windowText) : null
    if (
      windowValue !== null &&
      (!/^\d+$/.test(windowText) || !Number.isSafeInteger(windowValue) || windowValue < 1 || windowValue > 1_000_000_000)
    ) {
      setError('上下文窗口必须是 1 到 10 亿之间的整数。')
      return
    }
    setError('')
    try {
      await saveMutation.mutateAsync({
        id: agent?.id,
        name: name.trim(),
        role: role.trim(),
        instructions: normalizeAgentInstructions(instructions),
        persona: persona.trim(),
        providerId,
        model: model.trim(),
        reasoningEffort,
        contextWindow: windowValue,
        avatarColor: color
      })
      onSaved()
    } catch (reason) {
      setError(getErrorMessage(reason))
    }
  }

  const busy = saveMutation.isPending
  const listId = `agc-models-${agent?.id ?? 'new'}`
  const autoWindow = autoContextWindow(model.trim())

  return (
    <Modal
      open={open}
      title={agent ? `编辑成员 · ${agent.name}` : '添加 AI 成员'}
      subtitle="成员是群里可被 @ 的角色。给它选择模型、职责与说话方式。"
      size="md"
      onClose={() => {
        if (!busy) onClose()
      }}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={providers.length === 0}
            onClick={() => void save()}
          >
            保存成员
          </Button>
        </>
      }
    >
      {providers.length === 0 ? (
        <div className="agc-notice agc-notice--info">
          <span>还没有可用的模型服务。先接入一个模型，才能给成员绑定模型。</span>
          <Button
            variant="soft"
            size="sm"
            onClick={() => {
              onClose()
              onNavigate('providers')
            }}
          >
            去配置模型服务
          </Button>
        </div>
      ) : null}
      {error ? <div className="agc-form-error">{error}</div> : null}
      <div className="agc-form-grid">
        <label className="agc-field">
          <span className="agc-field__label">名字</span>
          <input
            className="agc-input"
            value={name}
            maxLength={40}
            autoFocus
            placeholder="例如：研究员小深"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="agc-field">
          <span className="agc-field__label">
            角色 <em>会显示在派工卡上</em>
          </span>
          <input
            className="agc-input"
            value={role}
            maxLength={40}
            placeholder="例如：架构师 / 研究员 / 实现工程师"
            onChange={(event) => setRole(event.target.value)}
          />
        </label>
      </div>
      <label className="agc-field">
        <span className="agc-field__label">
          调用说明 <em>可选 · 与成员卡片上名字后的输入框同步</em>
        </span>
        <input
          className="agc-input"
          value={instructions}
          maxLength={AGENT_INSTRUCTIONS_MAX_LENGTH}
          autoComplete="off"
          spellCheck={false}
          placeholder="例如：复杂任务优先交给我；回答时先给出可核对的事实。"
          onChange={(event) => setInstructions(event.target.value)}
        />
        <span className="agc-field__hint">
          主控在规划、分派前会读取各成员的调用说明；成员执行、验收和最终汇总时也会参考。留空则不额外加入。说明不能覆盖本轮用户请求、权限与安全规则。
        </span>
      </label>
      <div className="agc-field">
        <span className="agc-field__label">头像颜色</span>
        <div className="agc-color-row">
          {AVATAR_COLORS.map((item) => (
            <button
              key={item}
              type="button"
              className={cx('agc-color-dot', color === item && 'is-active')}
              style={{ backgroundColor: item }}
              aria-label={`选择颜色 ${item}`}
              onClick={() => setColor(item)}
            >
              {color === item ? <Check size={14} /> : null}
            </button>
          ))}
        </div>
      </div>
      <div className="agc-form-grid">
        <label className="agc-field">
          <span className="agc-field__label">模型服务</span>
          <select
            className="agc-select"
            value={providerId}
            onChange={(event) => {
              setProviderId(event.target.value)
              setError('')
            }}
          >
            <option value="">选择服务…</option>
            {providers.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.name}
              </option>
            ))}
          </select>
        </label>
        <label className="agc-field">
          <span className="agc-field__label">模型 ID</span>
          <input
            className="agc-input agc-input--mono"
            value={model}
            list={listId}
            spellCheck={false}
            placeholder={selectedProvider?.modelIds[0] ?? 'deepseek-chat'}
            onChange={(event) => setModel(event.target.value)}
          />
          <datalist id={listId}>
            {(selectedProvider?.modelIds ?? []).map((id) => (
              <option key={id} value={id} />
            ))}
          </datalist>
          <span className="agc-field__hint">
            {selectedProvider
              ? selectedProvider.modelIds.length
                ? `来自「${selectedProvider.name}」的 ${selectedProvider.modelIds.length} 个候选模型；也可以直接输入。`
                : '这个服务没有保存候选模型，直接输入模型 ID。'
              : '先选择模型服务。'}
          </span>
        </label>
      </div>
      <div className="agc-field">
        <span className="agc-field__label">
          推理强度 <em>控制模型思考的深度与耗时</em>
        </span>
        <ReasoningEffortControl
          variant="field"
          value={reasoningEffort}
          onChange={setReasoningEffort}
          label={`推理强度：${reasoningEffortLabel(reasoningEffort)}`}
        />
        <span className="agc-field__hint">
          自动表示不额外传参数；选择档位后会传给支持推理强度的模型，耗时可能随之增加。
        </span>
      </div>
      <label className="agc-field">
        <span className="agc-field__label">
          上下文窗口 <em>可选，用于计算每轮的上下文占用百分比</em>
        </span>
        <input
          className="agc-input agc-input--mono"
          value={contextWindow}
          inputMode="numeric"
          spellCheck={false}
          placeholder={autoWindow ? `自动识别：${autoWindow}` : '留空自动识别，或填写例如 200000'}
          onChange={(event) => setContextWindow(event.target.value.replace(/[^\d]/g, ''))}
        />
        <span className="agc-field__hint">
          {contextWindow.trim()
            ? '将按你填写的 tokens 数计算上下文占比；留空可恢复自动识别。'
            : autoWindow
              ? `当前模型将按 ${autoWindow.toLocaleString('zh-CN')} tokens 自动计算；如果与实际窗口不同，可以直接填写覆盖。`
              : '该模型未能自动识别。填写上下文窗口后，对话下方才会显示已用与剩余百分比。'}
        </span>
      </label>
      <label className="agc-field">
        <span className="agc-field__label">
          角色设定 <em>作为系统提示的一部分，影响拆解、派工、验收或执行风格</em>
        </span>
        <textarea
          className="agc-textarea"
          rows={6}
          value={persona}
          maxLength={4000}
          placeholder="例如：你是一位严谨的架构师。优先提出可验证的方案，明确前后端接口和风险；不要直接修改代码。"
          onChange={(event) => setPersona(event.target.value)}
        />
      </label>
      <div className="agc-notice agc-notice--subtle">
        <Bot size={15} />
        主控和执行成员都需要支持工具调用的模型。模型能力不足时，第一次规划或执行会明确报错，不会静默降级。
      </div>
    </Modal>
  )
}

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

  return (
    <div className="agc-page">
      <header className="agc-page-header">
        <div>
          <span className="agc-eyebrow">AI members</span>
          <h1>AI 成员</h1>
          <p>每个成员是一个带名字与角色设定的模型身份，可以重复拉到不同群里。</p>
        </div>
        <Button
          variant="primary"
          onClick={() => {
            setEditing(null)
            setDialogOpen(true)
          }}
        >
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
            <Button
              variant="primary"
              disabled={providers.length === 0}
              onClick={() => {
                setEditing(null)
                setDialogOpen(true)
              }}
            >
              <Plus size={15} /> 添加第一个成员
            </Button>
          }
        />
      ) : (
        <div className="agc-card-grid agc-card-grid--members">
          {agents.map((agent) => (
            <article key={agent.id} className="agc-member-card">
              <div className="agc-member-card__stripe" style={{ backgroundColor: agent.avatarColor }} />
              <div className="agc-member-card__head">
                <Avatar name={agent.name} color={agent.avatarColor} size={44} />
                <div className="agc-member-card__names">
                  <div className="agc-member-card__name-line">
                    <h3>{agent.name}</h3>
                    <MemberInstructionsEditor
                      id={agent.id}
                      name={agent.name}
                      instructions={agent.instructions}
                    />
                  </div>
                  <span>{agent.role || '未设置角色'}</span>
                </div>
                <span className="agc-member-card__actions">
                  <IconButton
                    label="编辑成员"
                    onClick={() => {
                      setEditing(agent)
                      setDialogOpen(true)
                    }}
                  >
                    <Pencil size={15} />
                  </IconButton>
                  <IconButton label="删除成员" onClick={() => setDeleteTarget(agent)}>
                    <Trash2 size={15} />
                  </IconButton>
                </span>
              </div>
              <div className="agc-member-card__model">
                <StatusBadge tone="neutral">{agent.providerName}</StatusBadge>
                <code>{agent.model}</code>
              </div>
              <p className="agc-member-card__persona">{agent.persona || '没有填写角色设定。主控会只按默认规则使用它。'}</p>
            </article>
          ))}
        </div>
      )}

      <MemberDialog
        open={dialogOpen}
        agent={editing}
        providers={providers}
        onClose={() => setDialogOpen(false)}
        onSaved={() => setDialogOpen(false)}
        onNavigate={onNavigate}
      />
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
