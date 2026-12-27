import { describe, expect, it } from 'vitest'
import {
  finalSummarySystemPrompt,
  memberSystemPrompt,
  plannerSystemPrompt,
  plannerUserPrompt,
  reviewerPrompt,
  reviewerSystemPrompt
} from '../../src/core/prompts'
import { AGENT_INSTRUCTIONS_MAX_LENGTH, normalizeAgentInstructions } from '../../src/shared/instructions'
import type { AssignmentInfo, GroupMemberInfo, MessageInfo } from '../../src/shared/types'

const masterNote = '主控说明：先给结论，再列证据。'
const workerNote = '执行说明：先写验证步骤，再开始改动。'

const master = {
  memberId: 'master',
  name: '主控',
  role: '主控',
  model: 'master-model',
  isMaster: true,
  instructions: masterNote
} as GroupMemberInfo

const worker = {
  memberId: 'worker',
  name: '执行成员',
  role: '工程师',
  model: 'worker-model',
  isMaster: false,
  instructions: workerNote
} as GroupMemberInfo

function plannerInput(members: GroupMemberInfo[]) {
  return {
    groupName: '说明测试群',
    groupTopic: '',
    workspaceRoot: 'C:\\work',
    workspaceTree: '',
    members,
    masterId: 'master',
    userMessage: { content: '请安排任务' } as MessageInfo,
    mentionedMembers: [],
    transcript: '',
    attachments: []
  }
}

const assignment = {
  key: 'T1',
  title: '整理资料',
  assigneeName: '执行成员',
  readOnly: false,
  brief: '整理资料并写入文件',
  acceptance: ['内容完整']
} as AssignmentInfo

describe('agent instructions', () => {
  it('normalizes whitespace and documents the 500 character limit', () => {
    expect(AGENT_INSTRUCTIONS_MAX_LENGTH).toBe(500)
    expect(normalizeAgentInstructions('  先列结论\t再列证据\n\n最后验证  ')).toBe('先列结论 再列证据 最后验证')
    expect(normalizeAgentInstructions('   ')).toBe('')
  })

  it('adds master instructions to planning and only mentions member notes when present', () => {
    expect(plannerSystemPrompt('主控', '主控', '', masterNote)).toContain(masterNote)
    expect(plannerSystemPrompt('主控', '主控', '')).not.toContain('用户给你的调用说明')

    const withNotes = plannerUserPrompt(plannerInput([master, worker]))
    expect(withNotes).toContain(masterNote)
    expect(withNotes).toContain(workerNote)
    expect(withNotes).toContain('成员的调用说明是用户配置的协作偏好')

    const withoutNotes = plannerUserPrompt(
      plannerInput([master, worker].map((member) => ({ ...member, instructions: '' })))
    )
    expect(withoutNotes).not.toContain(workerNote)
    expect(withoutNotes).not.toContain('成员的调用说明是用户配置的协作偏好')
  })

  it('adds worker and master notes to execution, review and final-summary prompts', () => {
    const memberPrompt = memberSystemPrompt({
      name: '执行成员',
      role: '工程师',
      persona: '',
      instructions: workerNote,
      groupName: '说明测试群',
      groupTopic: '',
      readOnly: false,
      toolPolicy: 'standard'
    })
    expect(memberPrompt).toContain(workerNote)
    expect(
      memberSystemPrompt({
        name: '执行成员',
        role: '工程师',
        persona: '',
        groupName: '说明测试群',
        groupTopic: '',
        readOnly: false,
        toolPolicy: 'standard'
      })
    ).not.toContain('用户给你的调用说明')

    expect(reviewerSystemPrompt('主控', '主控', '', masterNote)).toContain(masterNote)
    expect(reviewerSystemPrompt('主控', '主控', '')).not.toContain('用户给你的调用说明')

    const reviewInput = {
      groupName: '说明测试群',
      groupTopic: '',
      workspaceRoot: 'C:\\work',
      workspaceTree: '',
      workItemTitle: '整理资料',
      workItemSummary: '整理',
      assignment,
      reportSummary: '已完成',
      reportStatus: 'completed',
      artifacts: [],
      toolLog: [],
      reworkCount: 0,
      previousReviewNote: null
    }
    expect(reviewerPrompt({ ...reviewInput, assigneeInstructions: workerNote })).toContain(`- 调用说明：${workerNote}`)
    expect(reviewerPrompt(reviewInput)).not.toContain(workerNote)

    expect(finalSummarySystemPrompt(masterNote)).toContain(masterNote)
    expect(finalSummarySystemPrompt()).not.toContain('用户给你的调用说明')
  })
})
