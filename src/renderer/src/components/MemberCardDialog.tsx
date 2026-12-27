import { useEffect, useRef, useState } from 'react'
import { Bot, Check } from 'lucide-react'
import {
  AGENT_INSTRUCTIONS_MAX_LENGTH,
  normalizeAgentInstructions
} from '../../../shared/instructions'
import type { ReasoningEffort } from '../../../shared/reasoning'
import { autoContextWindow } from '../../../shared/usage'
import type { AgentPublic, ProviderPublic } from '../../../shared/types'
import { AVATAR_COLORS, formatFullTime, getErrorMessage, type AppView } from '../api'
import { useApiMutation } from '../hooks'
import { ReasoningEffortControl, reasoningEffortLabel } from './ReasoningEffortControl'
import { shortAgentId } from './RoleCard'
import { Button, Modal, cx } from './ui'

interface MemberFormState {
  name: string
  role: string
  instructions: string
  persona: string
  providerId: string
  model: string
  reasoningEffort: ReasoningEffort
  contextWindow: string
  color: string
}

function initialFormState(agent: AgentPublic | null, providers: ProviderPublic[]): MemberFormState {
  if (agent) {
    return {
      name: agent.name,
      role: agent.role,
      instructions: agent.instructions,
      persona: agent.persona,
      providerId: agent.providerId,
      model: agent.model,
      reasoningEffort: agent.reasoningEffort,
      contextWindow: agent.contextWindow == null ? '' : String(agent.contextWindow),
      color: agent.avatarColor
    }
  }
  return {
    name: '',
    role: '',
    instructions: '',
    persona: '',
    providerId: providers[0]?.id ?? '',
    model: '',
    reasoningEffort: 'auto',
    contextWindow: '',
    color: AVATAR_COLORS[providers.length % AVATAR_COLORS.length]
  }
}

export function MemberCardDialog({
  agent,
  providers,
  onClose,
  onSaved,
  onNavigate
}: {
  agent: AgentPublic | null
  providers: ProviderPublic[]
  onClose: () => void
  onSaved: () => void
  onNavigate: (view: AppView) => void
}): React.JSX.Element {
  const [form, setForm] = useState<MemberFormState>(() => initialFormState(agent, providers))
  const initialSignature = useRef(JSON.stringify(form))
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const pendingLeave = useRef<(() => void) | null>(null)
  const hadDiscardPrompt = useRef(false)

  const saveMutation = useApiMutation({
    mutationFn: window.api.agents.save,
    successMessage: '成员已保存',
    invalidate: [['agents'], ['groups-list'], ['group']]
  })
  const busy = saveMutation.isPending
  const dirty = JSON.stringify(form) !== initialSignature.current

  useEffect(() => {
    if (discardOpen) hadDiscardPrompt.current = true
  }, [discardOpen])

  function patch(partial: Partial<MemberFormState>): void {
    setForm((previous) => ({ ...previous, ...partial }))
    setError('')
  }

  async function save(): Promise<void> {
    if (!form.name.trim()) {
      setError('请填写成员名字。')
      return
    }
    if (!form.providerId) {
      setError('请选择模型服务。')
      return
    }
    if (!form.model.trim()) {
      setError('请选择或填写模型 ID。')
      return
    }
    if (normalizeAgentInstructions(form.instructions).length > AGENT_INSTRUCTIONS_MAX_LENGTH) {
      setError(`调用说明不能超过 ${AGENT_INSTRUCTIONS_MAX_LENGTH} 个字符。`)
      return
    }
    const windowText = form.contextWindow.trim()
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
        name: form.name.trim(),
        role: form.role.trim(),
        instructions: normalizeAgentInstructions(form.instructions),
        persona: form.persona.trim(),
        providerId: form.providerId,
        model: form.model.trim(),
        reasoningEffort: form.reasoningEffort,
        contextWindow: windowValue,
        avatarColor: form.color
      })
      onSaved()
    } catch (reason) {
      setError(getErrorMessage(reason))
    }
  }

  function requestClose(): void {
    if (busy) return
    if (discardOpen) {
      setDiscardOpen(false)
      pendingLeave.current = null
      return
    }
    pendingLeave.current = null
    if (!dirty) {
      onClose()
      return
    }
    setDiscardOpen(true)
  }

  function keepEditing(): void {
    pendingLeave.current = null
    setDiscardOpen(false)
  }

  function discardAndLeave(): void {
    const leave = pendingLeave.current
    pendingLeave.current = null
    setDiscardOpen(false)
    if (leave) leave()
    else onClose()
  }

  function goToProviders(): void {
    if (busy) return
    const leave = (): void => {
      onClose()
      onNavigate('providers')
    }
    if (!dirty) {
      leave()
      return
    }
    pendingLeave.current = leave
    setDiscardOpen(true)
  }

  const selectedProvider = providers.find((provider) => provider.id === form.providerId) ?? null
  const listId = `agc-role-models-${agent?.id ?? 'new'}`
  const autoWindow = autoContextWindow(form.model.trim())
  const title = agent ? form.name.trim() || '未命名成员' : '添加 AI 成员'
  const subtitle = agent
    ? form.role.trim() || '未设置角色'
    : '新建一个可被 @ 派工的成员，保存后会出现在成员库中。'
  const eyebrow = agent ? `MEMBER · ${shortAgentId(agent.id)}` : 'NEW MEMBER'

  return (
    <Modal
      open
      eyebrow={eyebrow}
      title={title}
      subtitle={subtitle}
      size="lg"
      onClose={requestClose}
      footer={
        discardOpen ? (
          <div className="agc-role-detail__discard" role="alert">
            <span>有未保存的修改，确定放弃吗？</span>
            <span className="agc-role-detail__discard-actions">
              <Button variant="ghost" autoFocus onClick={keepEditing}>
                继续编辑
              </Button>
              <Button variant="danger" onClick={discardAndLeave}>
                放弃修改
              </Button>
            </span>
          </div>
        ) : (
          <>
            {agent ? (
              <span className="agc-role-detail__sync">修改会同步到所有使用该成员的群聊。</span>
            ) : null}
            <Button
              variant="ghost"
              autoFocus={hadDiscardPrompt.current && !discardOpen}
              disabled={busy}
              onClick={requestClose}
            >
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
        )
      }
    >
      <div className="agc-role-detail">
        {providers.length === 0 ? (
          <div className="agc-notice agc-notice--info">
            <span>还没有可用的模型服务。先接入一个模型，才能给成员绑定模型。</span>
            <Button variant="soft" size="sm" onClick={goToProviders}>
              去配置模型服务
            </Button>
          </div>
        ) : null}
        {error ? (
          <div className="agc-form-error" role="alert">
            {error}
          </div>
        ) : null}

        <div className="agc-role-detail__meta">
          <label className="agc-field">
            <span className="agc-field__label">名字</span>
            <input
              className="agc-input"
              value={form.name}
              maxLength={40}
              autoFocus
              placeholder="例如：研究员小深"
              onChange={(event) => patch({ name: event.target.value })}
            />
          </label>
          <label className="agc-field">
            <span className="agc-field__label">
              角色 <em>会显示在派工卡与角色卡上</em>
            </span>
            <input
              className="agc-input"
              value={form.role}
              maxLength={40}
              placeholder="例如：架构师 / 研究员 / 实现工程师"
              onChange={(event) => patch({ role: event.target.value })}
            />
          </label>
          <label className="agc-field">
            <span className="agc-field__label">模型服务</span>
            <select
              className="agc-select"
              value={form.providerId}
              onChange={(event) => patch({ providerId: event.target.value })}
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
              value={form.model}
              list={listId}
              spellCheck={false}
              placeholder={selectedProvider?.modelIds[0] ?? 'deepseek-chat'}
              onChange={(event) => patch({ model: event.target.value })}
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
          <div className="agc-field">
            <span className="agc-field__label">
              推理强度 <em>控制模型思考的深度与耗时</em>
            </span>
            <ReasoningEffortControl
              variant="field"
              value={form.reasoningEffort}
              onChange={(reasoningEffort) => patch({ reasoningEffort })}
              label={`推理强度：${reasoningEffortLabel(form.reasoningEffort)}`}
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
              value={form.contextWindow}
              inputMode="numeric"
              spellCheck={false}
              placeholder={autoWindow ? `自动识别：${autoWindow}` : '留空自动识别，或填写例如 200000'}
              onChange={(event) =>
                patch({ contextWindow: event.target.value.replace(/[^\d]/g, '') })
              }
            />
            <span className="agc-field__hint">
              {form.contextWindow.trim()
                ? '将按你填写的 tokens 数计算上下文占比；留空可恢复自动识别。'
                : autoWindow
                  ? `当前模型将按 ${autoWindow.toLocaleString('zh-CN')} tokens 自动计算；如果与实际窗口不同，可以直接填写覆盖。`
                  : '该模型未能自动识别。填写上下文窗口后，对话下方才会显示已用与剩余百分比。'}
            </span>
          </label>
        </div>

        <div className="agc-field">
          <span className="agc-field__label">头像颜色</span>
          <div className="agc-color-row agc-role-detail__colors">
            {AVATAR_COLORS.map((item) => (
              <button
                key={item}
                type="button"
                className={cx('agc-color-dot', form.color === item && 'is-active')}
                style={{ backgroundColor: item }}
                aria-label={`选择颜色 ${item}`}
                aria-pressed={form.color === item}
                onClick={() => patch({ color: item })}
              >
                {form.color === item ? <Check size={14} /> : null}
              </button>
            ))}
          </div>
        </div>

        <label className="agc-field">
          <span className="agc-field__label">
            调用说明 <em>可选 · 主控规划与成员执行时都会参考</em>
          </span>
          <textarea
            className="agc-textarea agc-role-detail__instructions"
            rows={2}
            value={form.instructions}
            maxLength={AGENT_INSTRUCTIONS_MAX_LENGTH}
            autoComplete="off"
            spellCheck={false}
            placeholder="例如：复杂任务优先交给我；回答时先给出可核对的事实。"
            onChange={(event) => patch({ instructions: event.target.value })}
          />
          <span className="agc-field__hint">
            主控在规划、分派前会读取各成员的调用说明；成员执行、验收和最终汇总时也会参考。留空则不额外加入。说明不能覆盖本轮用户请求、权限与安全规则。
          </span>
        </label>

        <label className="agc-field">
          <span className="agc-field__label">
            角色设定 <em>作为系统提示的一部分，影响拆解、派工、验收或执行风格</em>
          </span>
          <textarea
            className="agc-textarea"
            rows={6}
            value={form.persona}
            maxLength={4000}
            placeholder="例如：你是一位严谨的架构师。优先提出可验证的方案，明确前后端接口和风险；不要直接修改代码。"
            onChange={(event) => patch({ persona: event.target.value })}
          />
        </label>

        <div className="agc-notice agc-notice--subtle">
          <Bot size={15} />
          主控和执行成员都需要支持工具调用的模型。模型能力不足时，第一次规划或执行会明确报错，不会静默降级。
        </div>

        {agent ? (
          <section className="agc-role-detail__archive" aria-label="成员档案">
            <span className="agc-role-detail__kicker">MEMBER FILE</span>
            <dl>
              <div>
                <dt>成员编号</dt>
                <dd>
                  <code>{agent.id}</code>
                </dd>
              </div>
              <div>
                <dt>创建时间</dt>
                <dd>{formatFullTime(agent.createdAt) || '—'}</dd>
              </div>
              <div>
                <dt>最近更新</dt>
                <dd>{formatFullTime(agent.updatedAt) || '—'}</dd>
              </div>
            </dl>
          </section>
        ) : null}
      </div>
    </Modal>
  )
}
