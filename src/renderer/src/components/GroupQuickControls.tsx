import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ShieldQuestion, SlidersHorizontal, Split } from 'lucide-react'
import type { GroupMode, GroupUpdateInput, ToolPolicy } from '../../../shared/types'
import { modeLabel, toolPolicyLabel } from '../api'
import { useApiMutation } from '../hooks'
import { ConfirmDialog } from './ui'

type AskingPolicy = Exclude<ToolPolicy, 'auto'>

export function GroupQuickControls({
  groupId,
  mode,
  toolPolicy
}: {
  groupId: string
  mode: GroupMode
  toolPolicy: ToolPolicy
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const [confirmAuto, setConfirmAuto] = useState(false)
  const previousAskingPolicy = useRef<AskingPolicy>(toolPolicy === 'auto' ? 'standard' : toolPolicy)

  useEffect(() => {
    if (toolPolicy !== 'auto') previousAskingPolicy.current = toolPolicy
  }, [toolPolicy])

  const update = useApiMutation({
    mutationFn: (input: GroupUpdateInput) => window.api.groups.update(groupId, input),
    invalidate: [['group', groupId], ['groups-list'], ['tasks']],
    onSuccess: (detail) => {
      queryClient.setQueryData(['group', groupId], detail)
    },
    successMessage: (_, input) => {
      if (input.mode) {
        return input.mode === 'auto'
          ? '已切换为自动派工，新计划会直接开始'
          : '已切换为先确认计划，新计划需要你批准'
      }
      if (input.toolPolicy === 'auto') return '权限问询已关闭，后续执行不再逐次确认'
      if (input.toolPolicy === 'conservative') return '权限问询已开启：写文件和命令都需确认'
      return '权限问询已开启：写文件自动，命令需确认'
    }
  })

  const busy = update.isPending
  const asking = toolPolicy !== 'auto'
  const permissionState =
    toolPolicy === 'auto'
      ? '关闭 · 自动执行'
      : toolPolicy === 'conservative'
        ? '开启 · 逐次确认'
        : '开启 · 命令需确认'

  function togglePermission(): void {
    if (busy) return
    if (toolPolicy === 'auto') {
      update.mutate({ toolPolicy: previousAskingPolicy.current })
      return
    }
    setConfirmAuto(true)
  }

  function toggleDispatch(): void {
    if (busy) return
    update.mutate({ mode: mode === 'auto' ? 'confirm' : 'auto' })
  }

  async function disableInquiry(): Promise<void> {
    try {
      await update.mutateAsync({ toolPolicy: 'auto' })
      setConfirmAuto(false)
    } catch {
      // The mutation hook has already surfaced the error; keep the dialog open for a retry.
    }
  }

  return (
    <>
      <div className="agc-quick-bar" role="group" aria-label="群聊快捷设置">
        <span className="agc-quick-bar__lead">
          <SlidersHorizontal size={13} aria-hidden="true" />
          群聊快捷设置
        </span>
        <div className="agc-quick-bar__toggles">
          <button
            type="button"
            role="switch"
            aria-checked={asking}
            aria-label={`权限问询：${permissionState}`}
            className="agc-quick-toggle"
            data-quick-control="permission"
            title={
              asking
                ? `当前：${toolPolicyLabel(toolPolicy)}。点击关闭权限问询。`
                : `当前：全自动。点击开启权限问询（恢复为：${toolPolicyLabel(previousAskingPolicy.current)}）。`
            }
            disabled={busy}
            onClick={togglePermission}
          >
            <span className="agc-quick-toggle__icon" aria-hidden="true">
              <ShieldQuestion size={16} />
            </span>
            <span className="agc-quick-toggle__text">
              <span className="agc-quick-toggle__name">权限问询</span>
              <strong className="agc-quick-toggle__state">{permissionState}</strong>
            </span>
            <span className="agc-qq-switch" aria-hidden="true" />
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={mode === 'auto'}
            aria-label={`派工方式：${modeLabel(mode)}`}
            className="agc-quick-toggle"
            data-quick-control="dispatch"
            title={`当前：${modeLabel(mode)}。点击切换为${mode === 'auto' ? '先确认计划' : '自动派工'}。`}
            disabled={busy}
            onClick={toggleDispatch}
          >
            <span className="agc-quick-toggle__icon" aria-hidden="true">
              <Split size={16} />
            </span>
            <span className="agc-quick-toggle__text">
              <span className="agc-quick-toggle__name">派工方式</span>
              <strong className="agc-quick-toggle__state">{modeLabel(mode)}</strong>
            </span>
            <span className="agc-qq-switch" aria-hidden="true" />
          </button>
        </div>
        <span className="agc-quick-bar__hint">点击切换，自动保存</span>
      </div>

      <ConfirmDialog
        open={confirmAuto}
        title="关闭权限问询？"
        message="关闭后，执行成员写文件和运行命令都不再逐次问你，会直接开始。文件工具仍然受群工作区限制，但运行命令不是硬沙箱。当前正在进行的执行不会被改变，之后的执行会使用新设置。"
        confirmLabel="关闭问询"
        danger
        busy={busy}
        onCancel={() => {
          if (!busy) setConfirmAuto(false)
        }}
        onConfirm={() => void disableInquiry()}
      />
    </>
  )
}
