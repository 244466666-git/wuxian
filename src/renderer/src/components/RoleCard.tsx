import type { CSSProperties, ReactNode } from 'react'
import { ArrowRight, Trash2 } from 'lucide-react'
import type { ReasoningEffort } from '../../../shared/reasoning'
import { formatTime } from '../api'
import { reasoningEffortLabel } from './ReasoningEffortControl'
import { Avatar, cx } from './ui'

export interface RoleCardData {
  id: string
  name: string
  role: string
  persona: string
  instructions: string
  providerName: string
  model: string
  reasoningEffort: ReasoningEffort
  avatarColor: string
  updatedAt: string
}

export function shortAgentId(id: string): string {
  const tail = id.startsWith('agent_') ? id.slice('agent_'.length) : id
  return `agent_${tail.slice(0, 8)}`
}

function displayText(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export function RoleCard({
  card,
  variant,
  badge,
  onOpen,
  onDelete
}: {
  card: RoleCardData
  variant: 'grid' | 'aside'
  badge?: ReactNode
  onOpen: () => void
  onDelete?: () => void
}): React.JSX.Element {
  const name = card.name || '未命名成员'
  const persona = displayText(card.persona)
  const instructions = displayText(card.instructions)
  const avatarSize = variant === 'grid' ? 42 : 32

  return (
    <div
      className={cx('agc-role-card-wrap', `agc-role-card-wrap--${variant}`, onDelete && 'is-deletable')}
      style={{ '--agc-role-accent': card.avatarColor || 'var(--accent)' } as CSSProperties}
    >
      <button
        type="button"
        className="agc-role-card"
        onClick={onOpen}
        aria-haspopup="dialog"
        aria-label={`打开「${name}」的角色卡`}
      >
        <span className="agc-role-card__top">
          <span className="agc-role-card__eyebrow" title={card.id}>
            MEMBER · {shortAgentId(card.id)}
          </span>
          {badge ? <span className="agc-role-card__badge">{badge}</span> : null}
        </span>

        <span className="agc-role-card__identity">
          <Avatar name={card.name} color={card.avatarColor} size={avatarSize} />
          <span className="agc-role-card__names">
            <span className="agc-role-card__name">{name}</span>
            <span className="agc-role-card__role">{card.role || '未设置角色'}</span>
          </span>
        </span>

        <span className="agc-role-card__sections">
          <span className="agc-role-card__section">
            <span className="agc-role-card__label">角色设定</span>
            <span className={cx('agc-role-card__text', !persona && 'is-empty')} title={persona || undefined}>
              {persona || '还没有填写角色设定'}
            </span>
          </span>
          <span className="agc-role-card__section agc-role-card__section--instructions">
            <span className="agc-role-card__label">调用说明</span>
            <span className={cx('agc-role-card__text', !instructions && 'is-empty')} title={instructions || undefined}>
              {instructions || '还没有填写调用说明'}
            </span>
          </span>
        </span>

        <span className="agc-role-card__chips">
          <span className="agc-role-card__chip">{card.providerName || '未绑定服务'}</span>
          <span className="agc-role-card__chip agc-role-card__chip--model" title={card.model || undefined}>
            {card.model || '未填写模型'}
          </span>
          <span className="agc-role-card__chip agc-role-card__chip--effort">
            推理 · {reasoningEffortLabel(card.reasoningEffort)}
          </span>
        </span>

        <span className="agc-role-card__foot">
          <span className="agc-role-card__updated">
            更新于 {formatTime(card.updatedAt) || '—'}
          </span>
          <span className="agc-role-card__open" aria-hidden="true">
            打开角色卡 <ArrowRight size={12} />
          </span>
        </span>
      </button>
      {onDelete ? (
        <button
          type="button"
          className="agc-role-card__delete"
          aria-label={`删除成员「${name}」`}
          title="删除成员"
          onClick={onDelete}
        >
          <Trash2 size={13} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}
