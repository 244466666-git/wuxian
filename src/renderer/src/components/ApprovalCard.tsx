import { useEffect, useState } from 'react'
import { FileText, ShieldCheck, Terminal, TriangleAlert } from 'lucide-react'
import type { ApprovalInfo } from '../../../shared/types'
import { useApiMutation } from '../hooks'
import { Avatar, Button, StatusBadge } from './ui'

export function ApprovalCard({ approval }: { approval: ApprovalInfo }): React.JSX.Element {
  const [note, setNote] = useState('')
  const [pendingDecision, setPendingDecision] = useState<'approved' | 'denied' | null>(null)
  const mutation = useApiMutation({
    mutationFn: window.api.approvals.respond,
    successMessage: (_result, args) => (args.decision === 'approved' ? '已允许本次操作' : '已拒绝本次操作'),
    invalidate: [['tasks'], ['groups-list'], ['group', approval.groupId], ['assignment']]
  })

  useEffect(() => {
    setNote('')
    setPendingDecision(null)
  }, [approval.id])

  async function respond(decision: 'approved' | 'denied'): Promise<void> {
    if (pendingDecision) return
    setPendingDecision(decision)
    try {
      await mutation.mutateAsync({
        approvalId: approval.id,
        decision,
        note: note.trim() || undefined
      })
    } catch {
      setPendingDecision(null)
    }
  }

  const isCommand = approval.toolName === 'run_command'
  const isWrite = approval.toolName === 'write_file' || approval.toolName === 'edit_file'

  return (
    <div className="agc-approval" role="group" aria-label="工具审批请求">
      <div className="agc-approval__head">
        <div className="agc-approval__who">
          <Avatar name={approval.memberName} color={approval.memberColor} size={30} />
          <div>
            <strong>{approval.memberName}</strong>
            <span>
              {isCommand ? '请求运行命令' : isWrite ? '请求写入工作区文件' : `请求使用工具 ${approval.toolName}`}
            </span>
          </div>
        </div>
        <StatusBadge tone="warning" dot>
          等待确认
        </StatusBadge>
      </div>
      <div className="agc-approval__detail">
        <div className="agc-approval__tool">
          {isCommand ? <Terminal size={14} /> : isWrite ? <FileText size={14} /> : <ShieldCheck size={14} />}
          <span>{approval.title}</span>
        </div>
        <pre>{approval.detail}</pre>
      </div>
      <div className="agc-approval__foot">
        <div className="agc-approval__note">
          <TriangleAlert size={14} />
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="给执行成员的说明（可选）"
            aria-label="审批说明"
          />
        </div>
        <div className="agc-approval__actions">
          <Button
            variant="secondary"
            size="sm"
            loading={pendingDecision === 'denied'}
            disabled={Boolean(pendingDecision)}
            onClick={() => void respond('denied')}
          >
            拒绝
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={pendingDecision === 'approved'}
            disabled={Boolean(pendingDecision)}
            onClick={() => void respond('approved')}
          >
            允许本次
          </Button>
        </div>
      </div>
    </div>
  )
}
