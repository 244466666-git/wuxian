import { useEffect, useState } from 'react'
import { Check, Crown, FolderOpen, Plus, Trash2, UsersRound } from 'lucide-react'
import type { AgentPublic, GroupInfo, GroupMode, GroupUpdateInput, ToolPolicy } from '../../../shared/types'
import { getErrorMessage } from '../api'
import { useApiMutation } from '../hooks'
import {
  Avatar,
  Button,
  ConfirmDialog,
  Modal,
  StatusBadge,
  cx,
  useToast
} from './ui'

interface GroupDialogProps {
  open: boolean
  mode: 'create' | 'edit'
  group?: GroupInfo
  agents: AgentPublic[]
  hasUnresolvedWork?: boolean
  onClose: () => void
  onSaved: (groupId: string) => void
  onDeleted?: () => void
  onGoMembers: () => void
}

const MODE_OPTIONS: Array<{ value: GroupMode; title: string; description: string }> = [
  {
    value: 'confirm',
    title: '先确认计划',
    description: '主控拆解后先给你看 @成员 的派工卡，你批准后成员才动手。推荐。'
  },
  {
    value: 'auto',
    title: '自动派工',
    description: '主控提交计划后立即开始执行，你仍可以在任务进行中途中止。'
  }
]

const POLICY_OPTIONS: Array<{ value: ToolPolicy; title: string; description: string }> = [
  {
    value: 'conservative',
    title: '保守',
    description: '写文件和运行命令都逐次确认；只读调研不需要确认。'
  },
  {
    value: 'standard',
    title: '标准（推荐）',
    description: '工作区内写文件自动进行并保留快照，运行命令需要你确认。'
  },
  {
    value: 'auto',
    title: '全自动（高风险）',
    description: '写文件和运行命令都不再逐次确认。文件工具仍限制在工作区内，但命令不是硬沙箱。'
  }
]

export function GroupDialog({
  open,
  mode,
  group,
  agents,
  hasUnresolvedWork = false,
  onClose,
  onSaved,
  onDeleted,
  onGoMembers
}: GroupDialogProps): React.JSX.Element {
  const toast = useToast()
  const [name, setName] = useState('')
  const [topic, setTopic] = useState('')
  const [workspacePath, setWorkspacePath] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [masterId, setMasterId] = useState('')
  const [groupMode, setGroupMode] = useState<GroupMode>('confirm')
  const [toolPolicy, setToolPolicy] = useState<ToolPolicy>('standard')
  const [autoAcknowledged, setAutoAcknowledged] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  const createMutation = useApiMutation({
    mutationFn: window.api.groups.create,
    successMessage: '群聊已创建',
    invalidate: [['groups-list'], ['tasks'], ['group']]
  })
  const updateMutation = useApiMutation({
    mutationFn: (input: { id: string; data: GroupUpdateInput }) =>
      window.api.groups.update(input.id, input.data),
    successMessage: '群设置已保存',
    invalidate: [['groups-list'], ['tasks'], ['group']]
  })
  const deleteMutation = useApiMutation({
    mutationFn: window.api.groups.remove,
    successMessage: '群聊已删除',
    invalidate: [['groups-list'], ['tasks']]
  })
  const busy = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending
  const membershipLocked = mode === 'edit' && Boolean(hasUnresolvedWork)

  useEffect(() => {
    if (!open) return
    if (mode === 'edit' && group) {
      setName(group.name)
      setTopic(group.topic)
      setWorkspacePath(group.workspacePath)
      setSelectedIds(group.members.map((member) => member.memberId))
      setMasterId(group.masterMemberId)
      setGroupMode(group.mode)
      setToolPolicy(group.toolPolicy)
      setAutoAcknowledged(group.toolPolicy === 'auto')
    } else {
      setName('')
      setTopic('')
      setWorkspacePath('')
      setSelectedIds([])
      setMasterId('')
      setGroupMode('confirm')
      setToolPolicy('standard')
      setAutoAcknowledged(false)
    }
    setError('')
    setConfirmDelete(false)
  }, [open, mode, group?.id])

  function toggleMember(agentId: string): void {
    if (membershipLocked) return
    setSelectedIds((current) => {
      if (current.includes(agentId)) {
        const next = current.filter((id) => id !== agentId)
        if (masterId === agentId) setMasterId(next[0] ?? '')
        return next
      }
      if (current.length === 0) setMasterId(agentId)
      return [...current, agentId]
    })
    setError('')
  }

  function chooseMaster(agentId: string): void {
    if (membershipLocked) return
    setMasterId(agentId)
  }

  async function chooseWorkspace(): Promise<void> {
    try {
      const folder = await window.api.app.chooseDirectory()
      if (folder) setWorkspacePath(folder)
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  function validate(): string {
    if (!name.trim()) return '请填写群名。'
    if (selectedIds.length < 2) return '至少选择两名 AI 成员：一名主控和至少一名执行成员。'
    if (!masterId || !selectedIds.includes(masterId)) return '请从已选成员中指定一名主控。'
    if (toolPolicy === 'auto' && !autoAcknowledged) {
      return '请先确认你理解全自动模式的风险。'
    }
    return ''
  }

  async function save(): Promise<void> {
    const problem = validate()
    if (problem) {
      setError(problem)
      return
    }
    setError('')
    try {
      if (mode === 'create') {
        const created = await createMutation.mutateAsync({
          name: name.trim(),
          topic: topic.trim(),
          workspacePath: workspacePath.trim() || undefined,
          memberIds: selectedIds,
          masterMemberId: masterId,
          mode: groupMode,
          toolPolicy
        })
        onSaved(created.group.id)
      } else if (group) {
        const updated = await updateMutation.mutateAsync({
          id: group.id,
          data: {
            name: name.trim(),
            topic: topic.trim(),
            mode: groupMode,
            toolPolicy,
            ...(membershipLocked ? {} : { memberIds: selectedIds, masterMemberId: masterId })
          }
        })
        onSaved(updated.group.id)
      }
    } catch {
      // The mutation hook already surfaced the error in a toast.
    }
  }

  async function remove(): Promise<void> {
    if (!group) return
    try {
      await deleteMutation.mutateAsync(group.id)
      setConfirmDelete(false)
      onDeleted?.()
    } catch {
      setConfirmDelete(false)
    }
  }

  return (
    <>
      <Modal
        open={open}
        title={mode === 'create' ? '拉一个新的 AI 群' : '群设置'}
        subtitle={
          mode === 'create'
            ? '选模型成员、指定主控、决定计划是否需要你确认。'
            : '调整群名、主控、派工策略与工具确认规则。'
        }
        size="lg"
        onClose={() => {
          if (!busy) onClose()
        }}
        footer={
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button variant="primary" onClick={() => void save()} loading={busy && !deleteMutation.isPending}>
              {mode === 'create' ? '创建群聊' : '保存设置'}
            </Button>
          </>
        }
      >
        {error ? <div className="agc-form-error">{error}</div> : null}
        <div className="agc-form-grid">
          <label className="agc-field">
            <span className="agc-field__label">群名</span>
            <input
              className="agc-input"
              value={name}
              maxLength={60}
              placeholder="例如：产品发布攻坚群"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="agc-field">
            <span className="agc-field__label">
              群说明 <em>主控和成员都会看到这段约定</em>
            </span>
            <textarea
              className="agc-textarea"
              rows={3}
              value={topic}
              maxLength={2000}
              placeholder="目标、工作约定、风格偏好，越具体越好。"
              onChange={(event) => setTopic(event.target.value)}
            />
          </label>
        </div>

        <section className="agc-form-section">
          <div className="agc-form-section__head">
            <div>
              <h3>群成员与主控</h3>
              <p>主控负责拆解、@派工和验收，不领取执行子任务。</p>
            </div>
            <span className="agc-count-pill">
              <UsersRound size={13} /> 已选 {selectedIds.length} / {agents.length}
            </span>
          </div>
          {membershipLocked ? (
            <div className="agc-notice agc-notice--warning">
              当前群有未结束的工作项或主控正在规划，成员和主控暂时锁定。先完成、重试或取消工作项后再调整。
            </div>
          ) : null}
          {agents.length < 2 ? (
            <div className="agc-notice agc-notice--info">
              <span>至少需要两个 AI 成员组建群聊（一名主控 + 至少一名执行成员）。</span>
              <Button
                variant="soft"
                size="sm"
                onClick={() => {
                  onClose()
                  onGoMembers()
                }}
              >
                <Plus size={14} /> 去成员库
              </Button>
            </div>
          ) : null}
          <div className="agc-member-picker">
            {agents.map((agent) => {
              const selected = selectedIds.includes(agent.id)
              const isMaster = masterId === agent.id
              return (
                <div
                  key={agent.id}
                  className={cx(
                    'agc-member-option',
                    selected && 'is-selected',
                    isMaster && 'is-master',
                    membershipLocked && 'is-locked'
                  )}
                >
                  <label className="agc-member-option__main">
                    <input
                      type="checkbox"
                      checked={selected}
                      disabled={membershipLocked}
                      onChange={() => toggleMember(agent.id)}
                    />
                    <span className="agc-checkbox-ui" aria-hidden="true">
                      {selected ? <Check size={13} /> : null}
                    </span>
                    <Avatar name={agent.name} color={agent.avatarColor} size={34} />
                    <span className="agc-member-option__info">
                      <strong>
                        {agent.name}
                        {isMaster ? (
                          <StatusBadge tone="warning">
                            <Crown size={11} /> 主控
                          </StatusBadge>
                        ) : null}
                      </strong>
                      <span>
                        {agent.role || '未设置角色'} · {agent.providerName} / {agent.model}
                      </span>
                    </span>
                  </label>
                  {selected && !membershipLocked ? (
                    <button
                      type="button"
                      className={cx('agc-master-pick', isMaster && 'is-active')}
                      onClick={() => chooseMaster(agent.id)}
                    >
                      <Crown size={13} />
                      {isMaster ? '主控' : '设为主控'}
                    </button>
                  ) : null}
                </div>
              )
            })}
          </div>
        </section>

        <section className="agc-form-section">
          <div className="agc-form-section__head">
            <div>
              <h3>派工方式</h3>
              <p>先确认计划更稳妥；自动派工更快，你仍可随时中止工作项。</p>
            </div>
          </div>
          <div className="agc-choice-grid">
            {MODE_OPTIONS.map((option) => (
              <label key={option.value} className={cx('agc-choice', groupMode === option.value && 'is-selected')}>
                <input
                  type="radio"
                  name="group-mode"
                  value={option.value}
                  checked={groupMode === option.value}
                  onChange={() => setGroupMode(option.value)}
                />
                <span className="agc-choice__dot" aria-hidden="true" />
                <span>
                  <strong>{option.title}</strong>
                  <small>{option.description}</small>
                </span>
              </label>
            ))}
          </div>
        </section>

        <section className="agc-form-section">
          <div className="agc-form-section__head">
            <div>
              <h3>工具确认级别</h3>
              <p>只读调研永远不需要确认；文件工具始终被限制在群工作区内。</p>
            </div>
          </div>
          <div className="agc-choice-grid agc-choice-grid--three">
            {POLICY_OPTIONS.map((option) => (
              <label key={option.value} className={cx('agc-choice', toolPolicy === option.value && 'is-selected')}>
                <input
                  type="radio"
                  name="tool-policy"
                  value={option.value}
                  checked={toolPolicy === option.value}
                  onChange={() => {
                    setToolPolicy(option.value)
                    if (option.value !== 'auto') setAutoAcknowledged(false)
                    else if (!group || group.toolPolicy !== 'auto') setAutoAcknowledged(false)
                  }}
                />
                <span className="agc-choice__dot" aria-hidden="true" />
                <span>
                  <strong>{option.title}</strong>
                  <small>{option.description}</small>
                </span>
              </label>
            ))}
          </div>
          {toolPolicy === 'auto' ? (
            <label className="agc-risk-ack">
              <input
                type="checkbox"
                checked={autoAcknowledged}
                onChange={(event) => setAutoAcknowledged(event.target.checked)}
              />
              <span className="agc-checkbox-ui" aria-hidden="true">
                {autoAcknowledged ? <Check size={13} /> : null}
              </span>
              <span>
                我理解：全自动模式会跳过工具确认，成员可以修改工作区文件并运行任意 PowerShell
                命令；命令可能访问工作区外，应用不是操作系统级沙箱。请只在你信任的工作区和模型上使用。
              </span>
            </label>
          ) : null}
        </section>

        <section className="agc-form-section">
          <div className="agc-form-section__head">
            <div>
              <h3>群工作区</h3>
              <p>成员的文件操作都以这个文件夹为根目录。一个文件夹只能属于一个群。</p>
            </div>
          </div>
          {mode === 'edit' ? (
            <div className="agc-workspace-row">
              <FolderOpen size={16} />
              <span className="agc-workspace-row__path">{workspacePath}</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void window.api.app.openPath(workspacePath).catch((error) => toast.error(getErrorMessage(error)))}
              >
                打开文件夹
              </Button>
            </div>
          ) : (
            <div className="agc-workspace-row">
              <FolderOpen size={16} />
              <span className="agc-workspace-row__path">
                {workspacePath || '默认：文档 / 无限 / （自动按群名创建）'}
              </span>
              <Button variant="secondary" size="sm" onClick={() => void chooseWorkspace()}>
                选择文件夹
              </Button>
              {workspacePath ? (
                <Button variant="ghost" size="sm" onClick={() => setWorkspacePath('')}>
                  用默认位置
                </Button>
              ) : null}
            </div>
          )}
        </section>

        {mode === 'edit' && group ? (
          <div className="agc-danger-zone">
            <div>
              <strong>删除群聊</strong>
              <span>会从应用中移除群、消息与任务记录，但不会删除工作区里的文件。</span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="agc-button--danger-text"
              disabled={hasUnresolvedWork || busy}
              title={hasUnresolvedWork ? '有未结束工作项时不能删除群' : undefined}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={14} /> 删除
            </Button>
          </div>
        ) : null}
      </Modal>
      <ConfirmDialog
        open={confirmDelete}
        title="删除这个群聊？"
        message={`将从应用中删除群「${group?.name ?? ''}」及其全部消息、计划和任务记录。磁盘上的工作区文件夹不会被删除。`}
        confirmLabel="删除群聊"
        danger
        busy={deleteMutation.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => void remove()}
      />
    </>
  )
}
