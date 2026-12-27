import { describe, expect, it } from 'vitest'
import type { GroupMemberInfo } from '../../src/shared/types'
import { validatePlanDraft, type PlanDraft } from '../../src/core/plans'

const members: GroupMemberInfo[] = [
  {
    memberId: 'master',
    name: '主控',
    role: '主控',
    persona: '',
    instructions: '',
    model: 'master-model',
    providerName: 'Mock',
    reasoningEffort: 'auto',
    avatarColor: '#5B8CFF',
    updatedAt: '2026-01-01T00:00:00.000Z',
    isMaster: true
  },
  {
    memberId: 'worker',
    name: '执行者',
    role: '工程师',
    persona: '',
    instructions: '',
    model: 'worker-model',
    providerName: 'Mock',
    reasoningEffort: 'auto',
    avatarColor: '#35A37A',
    updatedAt: '2026-01-01T00:00:00.000Z',
    isMaster: false
  },
  {
    memberId: 'worker2',
    name: '另一位执行者',
    role: '评审',
    persona: '',
    instructions: '',
    model: 'worker-model',
    providerName: 'Mock',
    reasoningEffort: 'auto',
    avatarColor: '#8B6CEF',
    updatedAt: '2026-01-01T00:00:00.000Z',
    isMaster: false
  }
]

function plan(overrides: Partial<PlanDraft['assignments'][number]> = {}): PlanDraft {
  return {
    summary: '一个测试计划',
    assignments: [
      {
        key: 'T1',
        title: '执行任务',
        brief: '在工作区里完成一个简单任务。',
        assigneeMemberId: 'worker',
        readOnly: false,
        dependsOn: [],
        acceptance: ['产物存在'],
        ...overrides
      }
    ]
  }
}

describe('validatePlanDraft', () => {
  it('accepts a valid plan', () => {
    expect(
      validatePlanDraft(plan(), {
        members,
        masterMemberId: 'master',
        mentionedMemberIds: []
      })
    ).toEqual([])
  })

  it('rejects assigning work to the master', () => {
    const errors = validatePlanDraft(
      plan({ assigneeMemberId: 'master' }),
      { members, masterMemberId: 'master', mentionedMemberIds: [] }
    )
    expect(errors.some((error) => error.includes('主控不能领取'))).toBe(true)
  })

  it('rejects unknown or missing dependencies and cycles', () => {
    const draft: PlanDraft = {
      summary: '循环依赖',
      assignments: [
        {
          key: 'T1',
          title: '一',
          brief: '第一项',
          assigneeMemberId: 'worker',
          readOnly: true,
          dependsOn: ['T2'],
          acceptance: ['通过']
        },
        {
          key: 'T2',
          title: '二',
          brief: '第二项',
          assigneeMemberId: 'worker',
          readOnly: true,
          dependsOn: ['T1'],
          acceptance: ['通过']
        }
      ]
    }
    const errors = validatePlanDraft(draft, { members, masterMemberId: 'master', mentionedMemberIds: [] })
    expect(errors.some((error) => error.includes('循环'))).toBe(true)

    const missing = validatePlanDraft(
      plan({ dependsOn: ['T404'] }),
      { members, masterMemberId: 'master', mentionedMemberIds: [] }
    )
    expect(missing.some((error) => error.includes('不存在'))).toBe(true)
  })

  it('requires user-mentioned execution members to be assigned', () => {
    const errors = validatePlanDraft(plan(), {
      members,
      masterMemberId: 'master',
      mentionedMemberIds: ['worker2']
    })
    expect(errors.some((error) => error.includes('另一位执行者') && error.includes('必须'))).toBe(true)
  })

  it('rejects duplicate keys and an empty assignment list', () => {
    const duplicate: PlanDraft = {
      summary: '重复',
      assignments: [
        {
          key: 'T1',
          title: '一',
          brief: '第一项',
          assigneeMemberId: 'worker',
          readOnly: true,
          dependsOn: [],
          acceptance: ['通过']
        },
        {
          key: 'T1',
          title: '二',
          brief: '第二项',
          assigneeMemberId: 'worker',
          readOnly: true,
          dependsOn: [],
          acceptance: ['通过']
        }
      ]
    }
    expect(
      validatePlanDraft(duplicate, { members, masterMemberId: 'master', mentionedMemberIds: [] }).some((error) =>
        error.includes('不能重复')
      )
    ).toBe(true)
    expect(
      validatePlanDraft(
        { summary: '空计划', assignments: [] },
        { members, masterMemberId: 'master', mentionedMemberIds: [] }
      ).some((error) => error.includes('至少需要一个'))
    ).toBe(true)
  })
})
