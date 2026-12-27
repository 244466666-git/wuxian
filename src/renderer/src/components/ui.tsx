import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, CircleAlert, Crown, Info, LoaderCircle, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { initials } from '../api'
import wuxianIcon from '../assets/wuxian-icon.png'

export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

type ToastKind = 'success' | 'error' | 'info'

interface ToastItem {
  id: number
  kind: ToastKind
  message: string
}

interface ToastApi {
  success: (message: string) => void
  error: (message: string) => void
  info: (message: string) => void
}

const ToastContext = createContext<ToastApi | null>(null)

export function useToast(): ToastApi {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast must be used inside ToastProvider')
  return context
}

export function ToastProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const nextId = useRef(1)
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer) clearTimeout(timer)
    timers.current.delete(id)
    setToasts((previous) => previous.filter((item) => item.id !== id))
  }, [])

  const push = useCallback(
    (kind: ToastKind, message: string) => {
      const id = nextId.current
      nextId.current += 1
      setToasts((previous) => [...previous.slice(-3), { id, kind, message }])
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), 4600)
      )
    },
    [dismiss]
  )

  useEffect(() => {
    return () => {
      for (const timer of timers.current.values()) clearTimeout(timer)
    }
  }, [])

  const api = useMemo<ToastApi>(
    () => ({
      success: (message) => push('success', message),
      error: (message) => push('error', message),
      info: (message) => push('info', message)
    }),
    [push]
  )

  return (
    <ToastContext.Provider value={api}>
      {children}
      {createPortal(
        <div className="agc-toasts" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} className={cx('agc-toast', `agc-toast--${toast.kind}`)}>
              {toast.kind === 'success' ? (
                <CheckCircle2 size={16} />
              ) : toast.kind === 'error' ? (
                <CircleAlert size={16} />
              ) : (
                <Info size={16} />
              )}
              <span>{toast.message}</span>
              <button
                type="button"
                className="agc-toast__close"
                aria-label="关闭提示"
                onClick={() => dismiss(toast.id)}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  )
}

// ---------------------------------------------------------------------------
// Buttons, spinners and avatars
// ---------------------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'soft'
type ButtonSize = 'sm' | 'md'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  className,
  disabled,
  children,
  ...props
}: ButtonProps): React.JSX.Element {
  return (
    <button
      type="button"
      className={cx('agc-button', `agc-button--${variant}`, `agc-button--${size}`, className)}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <Spinner size={14} /> : null}
      {children}
    </button>
  )
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  active?: boolean
}

export function IconButton({ label, active, className, children, ...props }: IconButtonProps): React.JSX.Element {
  return (
    <button
      type="button"
      className={cx('agc-icon-button', active && 'is-active', className)}
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </button>
  )
}

export function Spinner({ size = 16 }: { size?: number }): React.JSX.Element {
  return <LoaderCircle size={size} className="agc-spin" aria-hidden="true" />
}

export function Avatar({
  name,
  color,
  size = 34,
  crown = false,
  square = false,
  className
}: {
  name: string
  color: string | null | undefined
  size?: number
  crown?: boolean
  square?: boolean
  className?: string
}): React.JSX.Element {
  const background = color || 'var(--agc-avatar-fallback)'
  const displayedInitials = size < 28 ? initials(name).slice(0, 1) : initials(name)
  return (
    <span
      className={cx('agc-avatar', square && 'agc-avatar--square', className)}
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.34), backgroundColor: background }}
      aria-hidden="true"
    >
      {displayedInitials}
      {crown ? (
        <span className="agc-avatar__crown">
          <Crown size={Math.max(9, size * 0.27)} />
        </span>
      ) : null}
    </span>
  )
}

export function BrandMark({ size = 34 }: { size?: number }): React.JSX.Element {
  return (
    <span className="agc-brandmark" style={{ width: size, height: size }} aria-hidden="true">
      <img src={wuxianIcon} alt="" draggable={false} />
    </span>
  )
}

export function StatusBadge({
  tone = 'neutral',
  dot = false,
  children
}: {
  tone?: 'neutral' | 'info' | 'warning' | 'success' | 'danger'
  dot?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <span className={cx('agc-badge', `agc-badge--${tone}`)}>
      {dot ? <span className="agc-badge__dot" /> : null}
      {children}
    </span>
  )
}

export function EmptyState({
  icon,
  title,
  description,
  actions
}: {
  icon: ReactNode
  title: string
  description: string
  actions?: ReactNode
}): React.JSX.Element {
  return (
    <div className="agc-empty">
      <div className="agc-empty__icon">{icon}</div>
      <h3 className="agc-empty__title">{title}</h3>
      <p className="agc-empty__description">{description}</p>
      {actions ? <div className="agc-empty__actions">{actions}</div> : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

function safeUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url
  if (url.startsWith('#')) return url
  return ''
}

export function Markdown({ children, className }: { children: string; className?: string }): React.JSX.Element {
  return (
    <div className={cx('agc-markdown', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={safeUrl}
        components={{
          a: ({ href, children: linkChildren, ...props }) => (
            <a
              {...props}
              href={href}
              onClick={(event) => {
                event.preventDefault()
                if (href && /^https?:\/\//i.test(href)) void window.api.app.openExternal(href)
              }}
            >
              {linkChildren}
            </a>
          )
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  size = 'md'
}: {
  open: boolean
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg'
}): React.JSX.Element | null {
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCloseRef.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
    }
  }, [open])

  if (!open) return null
  return createPortal(
    <div
      className="agc-modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className={cx('agc-modal', `agc-modal--${size}`)}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <header className="agc-modal__header">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <IconButton label="关闭" onClick={onClose}>
            <X size={17} />
          </IconButton>
        </header>
        <div className="agc-modal__body">{children}</div>
        {footer ? <footer className="agc-modal__footer">{footer}</footer> : null}
      </div>
    </div>,
    document.body
  )
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确认',
  danger = false,
  busy = false,
  onCancel,
  onConfirm
}: {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  danger?: boolean
  busy?: boolean
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="agc-confirm-text">{message}</p>
    </Modal>
  )
}
