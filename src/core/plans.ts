import { z } from 'zod'
import type { GroupMemberInfo } from '../shared/types'

export const planAssignmentSchema = z.object({
  key: z.string().min(1).max(24).describe('子任务短编号，例如 T1'),
  title: z.string().min(2).max(80).describe('子任务标题'),
  brief: z
    .string()
    .min(4)
    .max(6000)
    .describe('交付给执行成员的工作说明，包含所需上下文和输出要求'),
  assigneeMemberId: z.string().min(1).describe('执行成员的 memberId，不能是主控自己'),
  readOnly: z.boolean().describe('true 表示只读调研/评审，不得写文件或运行命令'),
  dependsOn: z.array(z.string()).describe('依赖的子任务 key，没有则空数组'),
  acceptance: z
    .array(z.string().min(2).max(500))
    .min(1)
    .max(8)
    .describe('可检查的验收标准')
})

export const planSchema = z.object({
  summary: z.string().min(2).max(1200).describe('这个计划要完成什么，以及分工思路'),
  assignments: z.array(planAssignmentSchema).min(1).max(8)
})

export const reviewSchema = z.object({
  decision: z.enum(['accept', 'rework', 'escalate']).describe('验收结论'),
  feedback: z
    .string()
    .max(2000)
    .optional()
    .describe('验收说明；要求返工或升级给用户时必须写清楚原因和修改要求')
})

export const reportSchema = z.object({
  summary: z.string().min(2).max(6000).describe('完成情况、关键发现、验证结果和遗留问题'),
  status: z.enum(['done', 'blocked']).describe('done 表示已完成；blocked 表示卡住，需要主控/用户处理'),
  artifacts: z
    .array(
      z.object({
        path: z.string().min(1).max(500).describe('相对于群工作区的文件路径'),
        note: z.string().max(200).optional()
      })
    )
    .max(30)
    .describe('产物或证据文件，没有则空数组')
})

export type PlanDraft = z.infer<typeof planSchema>
export type PlanAssignmentDraft = z.infer<typeof planAssignmentSchema>
export type ReviewDraft = z.infer<typeof reviewSchema>
export type ReportDraft = z.infer<typeof reportSchema>

export interface PlanValidationContext {
  members: GroupMemberInfo[]
  masterMemberId: string
  mentionedMemberIds: string[]
}

export function validatePlanDraft(plan: PlanDraft, context: PlanValidationContext): string[] {
  const errors: string[] = []
  const ids = new Set(context.members.map((member) => member.memberId))

  if (plan.assignments.length === 0) {
    errors.push('计划至少需要一个子任务。')
  }
  if (plan.assignments.length > 8) {
    errors.push('一个计划最多 8 个子任务。')
  }

  const keys = plan.assignments.map((item) => item.key)
  if (new Set(keys).size !== keys.length) {
    errors.push('子任务 key 不能重复。')
  }

  const dependents = new Map<string, string[]>()
  for (const item of plan.assignments) {
    if (!item.key.trim()) errors.push('子任务 key 不能为空。')
    if (item.assigneeMemberId === context.masterMemberId) {
      errors.push(`主控不能领取执行任务（${item.key}）。`)
    }
    if (!ids.has(item.assigneeMemberId)) {
      errors.push(`子任务 ${item.key} 的执行成员不在群里。`)
    }
    for (const dependency of item.dependsOn) {
      if (dependency === item.key) errors.push(`子任务 ${item.key} 不能依赖自己。`)
      else if (!keys.includes(dependency)) errors.push(`子任务 ${item.key} 依赖了不存在的任务 ${dependency}。`)
      else {
        const list = dependents.get(dependency) ?? []
        list.push(item.key)
        dependents.set(dependency, list)
      }
    }
  }

  const visiting = new Set<string>()
  const visited = new Set<string>()
  const hasCycle = (key: string): boolean => {
    if (visiting.has(key)) return true
    if (visited.has(key)) return false
    visiting.add(key)
    for (const next of dependents.get(key) ?? []) {
      if (hasCycle(next)) return true
    }
    visiting.delete(key)
    visited.add(key)
    return false
  }
  if (keys.some((key) => hasCycle(key))) {
    errors.push('子任务依赖存在循环。')
  }

  const assigned = new Set(plan.assignments.map((item) => item.assigneeMemberId))
  for (const mentionedId of context.mentionedMemberIds) {
    if (mentionedId === context.masterMemberId) continue
    if (!assigned.has(mentionedId)) {
      const name = context.members.find((member) => member.memberId === mentionedId)?.name ?? mentionedId
      errors.push(`用户在消息里 @ 了 ${name}，计划必须给 TA 安排任务，或改用纯文字先向用户澄清。`)
    }
  }

  return errors
}

export function validateReportDraft(report: ReportDraft): string[] {
  const errors: string[] = []
  if (report.status === 'blocked' && report.summary.trim().length < 4) {
    errors.push('阻塞报告需要说明卡在哪里、已经尝试了什么、需要什么帮助。')
  }
  for (const artifact of report.artifacts) {
    if (artifact.path.includes('\0') || artifact.path.split(/[\\/]+/).includes('..')) {
      errors.push(`产物路径不合法：${artifact.path}`)
    }
  }
  return errors
}
