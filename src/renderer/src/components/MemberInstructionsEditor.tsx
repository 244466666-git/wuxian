import { useEffect, useRef, useState } from 'react'
import { Check, CircleAlert } from 'lucide-react'
import { AGENT_INSTRUCTIONS_MAX_LENGTH } from '../../../shared/instructions'
import { getErrorMessage } from '../api'
import { useApiMutation } from '../hooks'
import { Spinner, cx } from './ui'

export function MemberInstructionsEditor({
  id,
  name,
  instructions,
  variant = 'card',
  placeholder = '添加调用说明…'
}: {
  id: string
  name: string
  instructions: string
  variant?: 'card' | 'aside'
  placeholder?: string
}): React.JSX.Element {
  const [draft, setDraft] = useState(instructions)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [saveError, setSaveError] = useState('')
  const skipBlurRef = useRef(false)
  const saveMutation = useApiMutation({
    mutationFn: (input: { id: string; instructions: string }) =>
      window.api.agents.setInstructions(input.id, input.instructions),
    invalidate: [['agents'], ['groups-list'], ['group']]
  })

  useEffect(() => {
    setDraft(instructions)
  }, [instructions])

  useEffect(() => {
    if (status !== 'saved') return
    const timer = window.setTimeout(() => setStatus('idle'), 2200)
    return () => window.clearTimeout(timer)
  }, [status])

  async function commit(): Promise<void> {
    if (skipBlurRef.current) {
      skipBlurRef.current = false
      return
    }
    if (saveMutation.isPending) return
    if (draft.trim() === instructions) {
      if (draft !== instructions) setDraft(instructions)
      return
    }
    setStatus('saving')
    setSaveError('')
    try {
      const saved = await saveMutation.mutateAsync({ id, instructions: draft })
      setDraft(saved.instructions)
      setStatus('saved')
    } catch (reason) {
      setStatus('error')
      setSaveError(getErrorMessage(reason))
    }
  }

  const stateClass = status === 'error' ? 'is-error' : status === 'saved' ? 'is-saved' : ''
  const statusLabel = status === 'error' ? '保存失败' : status === 'saved' ? '调用说明已保存' : ''
  const hint = '调用说明：主控在规划、分派前会读取。回车或失焦保存，Esc 撤销。'
  const title =
    status === 'error'
      ? saveError || '保存失败'
      : draft.trim()
        ? `${hint}\n\n当前：${draft.trim()}`
        : hint

  return (
    <span
      className={cx('agc-member-instructions', variant === 'aside' && 'agc-member-instructions--aside', stateClass)}
      data-instructions-state={status}
      data-variant={variant}
    >
      <input
        className="agc-member-instructions__input"
        value={draft}
        maxLength={AGENT_INSTRUCTIONS_MAX_LENGTH}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        aria-label={`${name} 的调用说明`}
        aria-invalid={status === 'error'}
        title={title}
        disabled={saveMutation.isPending}
        onChange={(event) => {
          setDraft(event.target.value)
          if (status !== 'idle' && status !== 'saving') setStatus('idle')
          if (saveError) setSaveError('')
        }}
        onFocus={() => {
          if (status === 'saved' || status === 'error') setStatus('idle')
          if (saveError) setSaveError('')
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            skipBlurRef.current = true
            setDraft(instructions)
            setStatus('idle')
            setSaveError('')
            event.currentTarget.blur()
          }
        }}
      />
      {status === 'saving' ? (
        <span className="agc-member-instructions__status" aria-label="正在保存调用说明">
          <Spinner size={11} />
        </span>
      ) : null}
      {status === 'saved' ? (
        <span className="agc-member-instructions__status" role="status" aria-label={statusLabel}>
          <Check size={12} aria-hidden="true" />
        </span>
      ) : null}
      {status === 'error' ? (
        <span className="agc-member-instructions__status" role="status" aria-label={statusLabel} title={saveError}>
          <CircleAlert size={12} aria-hidden="true" />
        </span>
      ) : null}
    </span>
  )
}
