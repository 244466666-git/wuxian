import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BrainCircuit, Check, ChevronDown } from 'lucide-react'
import type { ReasoningEffort } from '../../../shared/reasoning'
import { cx } from './ui'

export const REASONING_EFFORT_OPTIONS: ReadonlyArray<{
  value: ReasoningEffort
  label: string
  hint: string
  strength: number
}> = [
  { value: 'auto', label: '自动', hint: '跟随模型默认，不额外传参数', strength: 0 },
  { value: 'low', label: '低', hint: '更快，适合简单任务', strength: 1 },
  { value: 'medium', label: '中', hint: '平衡速度与思考深度', strength: 2 },
  { value: 'high', label: '高', hint: '更深入思考，适合复杂任务', strength: 3 },
  { value: 'max', label: '最高', hint: '最强推理，耗时最长', strength: 4 }
]

export function reasoningEffortLabel(value: ReasoningEffort): string {
  return REASONING_EFFORT_OPTIONS.find((option) => option.value === value)?.label ?? '自动'
}

const MENU_WIDTH = 252
const MENU_HEIGHT = 344

function Bars({
  strength,
  count = 4
}: {
  strength: number
  count?: number
}): React.JSX.Element {
  return (
    <span className="agc-reasoning-bars" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <i key={index} className={cx(index < strength && 'is-on')} />
      ))}
    </span>
  )
}

export function ReasoningEffortControl({
  value,
  onChange,
  disabled = false,
  variant = 'compact',
  label
}: {
  value: ReasoningEffort
  onChange: (value: ReasoningEffort) => void
  disabled?: boolean
  variant?: 'compact' | 'field'
  label?: string
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()
  const current = REASONING_EFFORT_OPTIONS.find((option) => option.value === value) ?? REASONING_EFFORT_OPTIONS[0]

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null
      if (!target) return
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      requestAnimationFrame(() => triggerRef.current?.focus())
    }
    const onViewportChange = (): void => setOpen(false)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      const selected = menuRef.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
      selected?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  function openMenu(): void {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const openUp = window.innerHeight - rect.bottom < MENU_HEIGHT && rect.top > MENU_HEIGHT
    const top = openUp
      ? Math.max(8, rect.top - MENU_HEIGHT - 6)
      : Math.min(window.innerHeight - MENU_HEIGHT - 8, rect.bottom + 6)
    const left = Math.min(
      Math.max(8, rect.right - MENU_WIDTH),
      Math.max(8, window.innerWidth - MENU_WIDTH - 8)
    )
    setPosition({ top: Math.max(8, top), left })
    setOpen(true)
  }

  function closeAndFocus(): void {
    setOpen(false)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  function choose(option: (typeof REASONING_EFFORT_OPTIONS)[number]): void {
    if (option.value !== value) onChange(option.value)
    closeAndFocus()
  }

  function handleMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const options = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])
    if (!options.length) return
    event.preventDefault()
    const active = document.activeElement as HTMLElement | null
    const currentIndex = active ? options.indexOf(active) : -1
    let next = currentIndex + 1
    if (event.key === 'ArrowUp') next = currentIndex - 1
    if (event.key === 'Home') next = 0
    if (event.key === 'End') next = options.length - 1
    next = (next + options.length) % options.length
    options[next]?.focus()
  }

  const triggerLabel = label ?? `推理强度：${current.label}`

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={cx(
          'agc-reasoning-trigger',
          variant === 'field' && 'agc-reasoning-trigger--field',
          value !== 'auto' && 'is-set',
          open && 'is-open'
        )}
        data-reasoning-effort={value}
        aria-label={triggerLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        title={triggerLabel}
        disabled={disabled}
        onClick={() => {
          if (open) setOpen(false)
          else openMenu()
        }}
      >
        {variant === 'field' ? (
          <Bars strength={current.strength} />
        ) : (
          <>
            <BrainCircuit size={12} aria-hidden="true" />
            <span className="agc-reasoning-trigger__label">推理</span>
          </>
        )}
        <strong>{current.label}</strong>
        <ChevronDown size={11} className="agc-reasoning-trigger__chevron" />
      </button>
      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              id={listboxId}
              className="agc-reasoning-menu"
              role="listbox"
              aria-label="推理强度"
              style={{ top: position.top, left: position.left }}
              onKeyDown={handleMenuKeyDown}
            >
              <div className="agc-reasoning-menu__head">
                <span className="agc-reasoning-menu__eyebrow">Reasoning effort</span>
                <strong>推理强度</strong>
              </div>
              <div className="agc-reasoning-menu__options">
                {REASONING_EFFORT_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={option.value === value}
                    data-effort={option.value}
                    className={cx('agc-reasoning-option', option.value === value && 'is-selected')}
                    onClick={() => choose(option)}
                  >
                    <Bars strength={option.strength} />
                    <span className="agc-reasoning-option__copy">
                      <strong>{option.label}</strong>
                      <small>{option.hint}</small>
                    </span>
                    {option.value === value ? (
                      <Check size={14} className="agc-reasoning-option__check" aria-hidden="true" />
                    ) : null}
                  </button>
                ))}
              </div>
              <div className="agc-reasoning-menu__foot">
                档位越高，思考越深入、耗时也更长。不同模型服务商的档位支持与映射会略有差异。
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  )
}
