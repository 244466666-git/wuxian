import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AtSign, FileText, Paperclip, Send, X } from 'lucide-react'
import type { GroupMemberInfo } from '../../../shared/types'
import { basename, getErrorMessage } from '../api'
import { Avatar, Button, IconButton, Spinner, cx, useToast } from './ui'

interface MentionState {
  start: number
  end: number
  query: string
}

export function Composer({
  groupId,
  members,
  disabledReason,
  queueHint
}: {
  groupId: string
  members: GroupMemberInfo[]
  disabledReason: string | null
  queueHint: string | null
}): React.JSX.Element {
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<string[]>([])
  const [mention, setMention] = useState<MentionState | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [busy, setBusy] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const queryClient = useQueryClient()
  const toast = useToast()

  const orderedMembers = useMemo(
    () =>
      [...members].sort((left, right) => {
        if (left.isMaster !== right.isMaster) return left.isMaster ? -1 : 1
        return left.name.localeCompare(right.name, 'zh-CN')
      }),
    [members]
  )

  const filteredMembers = useMemo(() => {
    if (!mention) return []
    const query = mention.query.trim().toLowerCase()
    if (!query) return orderedMembers
    return orderedMembers.filter(
      (member) =>
        member.name.toLowerCase().includes(query) ||
        member.role.toLowerCase().includes(query) ||
        member.model.toLowerCase().includes(query)
    )
  }, [mention, orderedMembers])

  useEffect(() => {
    setText('')
    setAttachments([])
    setMention(null)
  }, [groupId])

  useEffect(() => {
    if (disabledReason) setMention(null)
  }, [disabledReason])

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, 180)}px`
  }, [text])

  useEffect(() => {
    return () => {
      if (blurTimer.current) clearTimeout(blurTimer.current)
    }
  }, [])

  function updateMention(value: string, caret: number): void {
    const before = value.slice(0, caret)
    const at = before.lastIndexOf('@')
    if (at === -1) {
      setMention(null)
      return
    }
    const query = before.slice(at + 1)
    if (query.length > 24 || /\s/.test(query)) {
      setMention(null)
      return
    }
    setMention({ start: at, end: caret, query })
    setActiveIndex(0)
  }

  function focusAt(position: number): void {
    requestAnimationFrame(() => {
      const textarea = textareaRef.current
      if (!textarea) return
      textarea.focus()
      textarea.setSelectionRange(position, position)
    })
  }

  function chooseMember(member: GroupMemberInfo): void {
    if (!mention) return
    const insertion = `@${member.name} `
    const next = `${text.slice(0, mention.start)}${insertion}${text.slice(mention.end)}`
    setText(next)
    setMention(null)
    focusAt(mention.start + insertion.length)
  }

  function openMentionAtCursor(): void {
    if (disabledReason) return
    const textarea = textareaRef.current
    if (!textarea) return
    const start = textarea.selectionStart ?? text.length
    const end = textarea.selectionEnd ?? start
    const next = `${text.slice(0, start)}@${text.slice(end)}`
    setText(next)
    setMention({ start, end: start + 1, query: '' })
    focusAt(start + 1)
  }

  async function chooseAttachments(): Promise<void> {
    try {
      const files = await window.api.app.chooseFiles()
      if (!files.length) return
      setAttachments((previous) => {
        const merged = [...new Set([...previous, ...files])]
        if (merged.length > 8) {
          toast.info('一次最多添加 8 个附件，已保留前 8 个。')
          return merged.slice(0, 8)
        }
        return merged
      })
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  async function send(): Promise<void> {
    if (disabledReason || busy) return
    const content = text.trim()
    if (!content && attachments.length === 0) return
    setBusy(true)
    try {
      await window.api.messages.send({
        groupId,
        text: content || '请查看我添加的附件。',
        attachments
      })
      setText('')
      setAttachments([])
      setMention(null)
      setBusy(false)
      requestAnimationFrame(() => textareaRef.current?.focus())
      void queryClient.invalidateQueries({ queryKey: ['group', groupId] })
      void queryClient.invalidateQueries({ queryKey: ['groups-list'] })
      void queryClient.invalidateQueries({ queryKey: ['tasks'] })
    } catch (error) {
      setBusy(false)
      toast.error(getErrorMessage(error))
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.nativeEvent.isComposing) return
    if (mention && filteredMembers.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActiveIndex((index) => (index + 1) % filteredMembers.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActiveIndex((index) => (index - 1 + filteredMembers.length) % filteredMembers.length)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        chooseMember(filteredMembers[Math.min(activeIndex, filteredMembers.length - 1)])
        return
      }
    }
    if (event.key === 'Escape' && mention) {
      event.preventDefault()
      setMention(null)
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void send()
    }
  }

  const canSend = !disabledReason && !busy && (text.trim().length > 0 || attachments.length > 0)

  return (
    <div className="agc-composer-wrap">
      {queueHint ? (
        <div className="agc-composer-banner">
          <span className="agc-composer-banner__dot" />
          {queueHint}
        </div>
      ) : null}
      <div className={cx('agc-composer', disabledReason && 'is-disabled')}>
        {attachments.length > 0 ? (
          <div className="agc-composer__attachments">
            {attachments.map((path) => (
              <span key={path} className="agc-attachment">
                <FileText size={13} />
                <span>{basename(path)}</span>
                <button
                  type="button"
                  aria-label={`移除附件 ${basename(path)}`}
                  onClick={() => setAttachments((items) => items.filter((item) => item !== path))}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <textarea
          ref={textareaRef}
          className="agc-composer__input"
          value={text}
          rows={1}
          disabled={Boolean(disabledReason)}
          placeholder={disabledReason ?? '发消息，@成员，或把任务交给主控…'}
          onChange={(event) => {
            const value = event.target.value
            setText(value)
            updateMention(value, event.target.selectionStart ?? value.length)
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (blurTimer.current) clearTimeout(blurTimer.current)
            blurTimer.current = setTimeout(() => setMention(null), 140)
          }}
          aria-label="消息输入"
        />
        <div className="agc-composer__toolbar">
          <div className="agc-composer__tools">
            <IconButton
              label="添加附件"
              disabled={Boolean(disabledReason) || busy}
              onClick={() => void chooseAttachments()}
            >
              <Paperclip size={17} />
            </IconButton>
            <Button
              variant="ghost"
              size="sm"
              className="agc-composer__mention-button"
              disabled={Boolean(disabledReason) || busy}
              onClick={openMentionAtCursor}
            >
              <AtSign size={16} />
              提醒成员
            </Button>
          </div>
          <div className="agc-composer__right">
            <span className="agc-composer__shortcut">Enter 发送 · Shift+Enter 换行</span>
            <IconButton
              label="发送消息"
              className={cx('agc-composer__send', canSend && 'is-ready')}
              disabled={!canSend}
              onClick={() => void send()}
            >
              {busy ? <Spinner size={17} /> : <Send size={17} />}
            </IconButton>
          </div>
        </div>
        {mention && !disabledReason ? (
          <div
            className="agc-mention-menu"
            role="listbox"
            aria-label="选择要提醒的成员"
            onMouseDown={(event) => event.preventDefault()}
          >
            <div className="agc-mention-menu__hint">选择成员，主控会知道你在点名谁</div>
            {filteredMembers.length ? (
              filteredMembers.map((member, index) => (
                <button
                  key={member.memberId}
                  type="button"
                  role="option"
                  aria-selected={index === activeIndex}
                  className={cx('agc-mention-item', index === activeIndex && 'is-active')}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => chooseMember(member)}
                >
                  <Avatar name={member.name} color={member.avatarColor} size={26} crown={member.isMaster} />
                  <span className="agc-mention-item__name">{member.name}</span>
                  <span className="agc-mention-item__role">{member.isMaster ? '主控' : member.role || member.model}</span>
                </button>
              ))
            ) : (
              <div className="agc-mention-menu__empty">没有匹配的成员</div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  )
}
