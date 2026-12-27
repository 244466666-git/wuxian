import type { ApprovalDecisionInput, EngineEvent } from '../shared/types'
import type { CreateApprovalInput, Store } from './store'

interface PendingApproval {
  runId: string | null
  resolve: (result: ApprovalResult) => void
}

export interface ApprovalResult {
  approvalId: string
  approved: boolean
  note: string
}

export class ApprovalBroker {
  private readonly pending = new Map<string, PendingApproval>()

  constructor(
    private readonly store: Store,
    private readonly emit: (event: EngineEvent) => void
  ) {}

  request(input: CreateApprovalInput): Promise<ApprovalResult> {
    const approval = this.store.createApproval(input)
    this.emit({ type: 'group-changed', groupId: approval.groupId })
    return new Promise<ApprovalResult>((resolve) => {
      this.pending.set(approval.id, { runId: input.runId, resolve })
    })
  }

  respond(input: ApprovalDecisionInput): void {
    const approval = this.store.getApproval(input.approvalId)
    if (!approval) throw new Error('审批请求不存在。')
    if (approval.status !== 'pending') throw new Error('这个审批已经处理或失效。')
    const status = input.decision === 'approved' ? 'approved' : 'denied'
    this.store.updateApproval(input.approvalId, status, input.note ?? null)
    this.emit({ type: 'group-changed', groupId: approval.groupId })
    const pending = this.pending.get(input.approvalId)
    if (pending) {
      this.pending.delete(input.approvalId)
      pending.resolve({ approvalId: approval.id, approved: status === 'approved', note: input.note ?? '' })
    }
  }

  cancelRun(runId: string): void {
    for (const [approvalId, pending] of this.pending) {
      if (pending.runId !== runId) continue
      this.pending.delete(approvalId)
      const approval = this.store.getApproval(approvalId)
      if (approval?.status === 'pending') {
        this.store.updateApproval(approvalId, 'cancelled', '执行已中止。')
        this.emit({ type: 'group-changed', groupId: approval.groupId })
      }
      pending.resolve({ approvalId, approved: false, note: '执行已中止。' })
    }
  }

  cancelAll(): void {
    for (const approvalId of [...this.pending.keys()]) {
      const pending = this.pending.get(approvalId)
      if (!pending) continue
      this.pending.delete(approvalId)
      const approval = this.store.getApproval(approvalId)
      if (approval?.status === 'pending') {
        this.store.updateApproval(approvalId, 'cancelled', '应用关闭或任务停止。')
        this.emit({ type: 'group-changed', groupId: approval.groupId })
      }
      pending.resolve({ approvalId, approved: false, note: '执行已中止。' })
    }
  }
}
