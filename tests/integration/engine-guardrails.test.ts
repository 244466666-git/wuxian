import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppEngine } from '../../src/core/engine'
import { Store } from '../../src/core/store'
import type { SecretCodec } from '../../src/core/providers'
import type { GroupDetail, ToolPolicy, WorkItemInfo } from '../../src/shared/types'
import { startMockOpenAI } from '../helpers/mock-openai.mjs'

const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  while (cleanups.length) {
    const cleanup = cleanups.pop()
    if (cleanup) await cleanup()
  }
})

const testSecrets: SecretCodec = {
  encrypt: (plain) => `test:${Buffer.from(plain, 'utf8').toString('base64')}`,
  decrypt: (cipher) => Buffer.from(cipher.slice(5), 'base64').toString('utf8')
}

async function waitFor<T>(label: string, check: () => T | null | undefined, timeoutMs = 20_000): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 60))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

async function harness(options: {
  reviewDecisions?: Array<'accept' | 'rework' | 'escalate'>
  toolPolicy?: ToolPolicy
}) {
  const mock = await startMockOpenAI({ reviewDecisions: options.reviewDecisions })
  const root = mkdtempSync(join(tmpdir(), 'agc-guard-'))
  const workspace = join(root, 'workspace')
  mkdirSync(workspace, { recursive: true })
  const store = new Store(join(root, 'app.sqlite'))
  const engine = new AppEngine({
    store,
    secrets: testSecrets,
    defaultWorkspaceRoot: join(root, 'default-workspaces')
  })
  cleanups.push(async () => {
    engine.shutdown()
    store.close()
    await mock.close()
    rmSync(root, { recursive: true, force: true })
  })
  const provider = engine.saveProvider({
    name: 'Mock',
    flavor: 'openai',
    baseUrl: mock.baseUrl,
    apiKey: 'sk-mock',
    modelIds: ['master-model', 'worker-model']
  })
  const master = engine.saveAgent({
    name: '主控小D',
    role: '主控',
    persona: '',
    providerId: provider.id,
    model: 'master-model',
    reasoningEffort: 'auto',
    avatarColor: '#5B8CFF'
  })
  const worker = engine.saveAgent({
    name: '执行小E',
    role: '执行工程师',
    persona: '',
    providerId: provider.id,
    model: 'worker-model',
    reasoningEffort: 'auto',
    avatarColor: '#35A37A'
  })
  const group = engine.createGroup({
    name: '护栏测试群',
    topic: '测试返工与审批拒绝。',
    workspacePath: workspace,
    memberIds: [master.id, worker.id],
    masterMemberId: master.id,
    mode: 'confirm',
    toolPolicy: options.toolPolicy ?? 'standard'
  })
  return { mock, engine, group, workspace }
}

async function propose(
  engine: AppEngine,
  groupId: string
): Promise<{ work: WorkItemInfo; detail: GroupDetail }> {
  await engine.sendMessage({
    groupId,
    text: '请让执行成员在工作区写一份 notes.txt，说明这个群的用途。'
  })
  return waitFor('plan to be proposed', () => {
    const detail = engine.getGroupDetail(groupId)
    const work = detail.workItems.at(-1)
    return work && work.status === 'awaiting_approval' ? { work, detail } : null
  })
}

describe('engine guardrails', () => {
  it('collects round token usage once the final reply is stored', async () => {
    const { engine, group } = await harness({ toolPolicy: 'standard' })
    const agents = engine.listAgents()
    const masterAgent = agents.find((agent) => agent.name === '主控小D')!
    const workerAgent = agents.find((agent) => agent.name === '执行小E')!
    engine.saveAgent({ ...masterAgent, contextWindow: 1000 })
    engine.saveAgent({ ...workerAgent, contextWindow: 500 })
    const proposed = await propose(engine, group.group.id)
    engine.approvePlan(proposed.work.id)
    await waitFor('work item to finish with usage', () => {
      const work = engine.getGroupDetail(group.group.id).workItems.find((item) => item.id === proposed.work.id)
      return work?.status === 'completed' ? work : null
    })
    const detail = engine.getGroupDetail(group.group.id)
    const summary = detail.messages.find((message) => message.kind === 'summary')
    const usage = summary?.payload.usage
    expect(usage).toMatchObject({
      calls: 5,
      inputTokens: 2100,
      outputTokens: 210,
      totalTokens: 2310,
      partial: false,
      unavailable: false
    })
    expect(usage?.models).toHaveLength(2)
    expect(usage?.models.find((model) => model.model === 'master-model')).toMatchObject({
      memberName: '主控小D',
      calls: 3,
      inputTokens: 1500,
      outputTokens: 150,
      totalTokens: 1650,
      context: {
        tokens: 550,
        window: 1000,
        usedPercent: 55,
        remainingPercent: 45
      }
    })
    expect(usage?.models.find((model) => model.model === 'worker-model')).toMatchObject({
      memberName: '执行小E',
      calls: 2,
      inputTokens: 600,
      outputTokens: 60,
      totalTokens: 660,
      context: {
        tokens: 330,
        window: 500,
        usedPercent: 66,
        remainingPercent: 34
      }
    })
    expect(usage?.phases.map((phase) => phase.phase)).toEqual(['plan', 'execute', 'review', 'summary'])
    expect(usage?.phases.find((phase) => phase.phase === 'execute')).toMatchObject({
      calls: 2,
      inputTokens: 600,
      outputTokens: 60,
      totalTokens: 660
    })
    expect(detail.messages.filter((message) => message.payload.usage).map((message) => message.id)).toEqual([
      summary!.id
    ])
    const savedAgents = engine.listAgents()
    expect(savedAgents.find((agent) => agent.id === masterAgent.id)?.contextWindow).toBe(1000)
    expect(savedAgents.find((agent) => agent.id === workerAgent.id)?.contextWindow).toBe(500)
  })

  it('persists each member reasoning level and sends it with that member model requests', async () => {
    const { engine, group, mock } = await harness({ toolPolicy: 'standard' })
    const master = group.group.members.find((member) => member.isMaster)!
    const worker = group.group.members.find((member) => !member.isMaster)!

    expect(master.reasoningEffort).toBe('auto')
    const updatedMaster = engine.setAgentReasoningEffort(master.memberId, 'high')
    engine.setAgentReasoningEffort(worker.memberId, 'max')
    expect(updatedMaster.reasoningEffort).toBe('high')
    const updatedDetail = engine.getGroupDetail(group.group.id)
    expect(updatedDetail.group.members.find((member) => member.memberId === master.memberId)?.reasoningEffort).toBe(
      'high'
    )
    expect(updatedDetail.group.members.find((member) => member.memberId === worker.memberId)?.reasoningEffort).toBe(
      'max'
    )

    const proposed = await propose(engine, group.group.id)
    engine.approvePlan(proposed.work.id)
    await waitFor('work item to finish with reasoning levels', () => {
      const work = engine.getGroupDetail(group.group.id).workItems.find((item) => item.id === proposed.work.id)
      return work?.status === 'completed' ? work : null
    })

    const bodies = mock.requests as Array<{ model?: string; reasoning_effort?: string }>
    const masterRequests = bodies.filter((body) => body.model === 'master-model')
    const workerRequests = bodies.filter((body) => body.model === 'worker-model')
    expect(masterRequests.length).toBeGreaterThan(0)
    expect(workerRequests.length).toBeGreaterThan(0)
    expect(masterRequests.every((body) => body.reasoning_effort === 'high')).toBe(true)
    expect(workerRequests.every((body) => body.reasoning_effort === 'max')).toBe(true)
  })

  it('normalizes each member instructions and places them in the right model prompts', async () => {
    const { engine, group, mock } = await harness({ toolPolicy: 'standard' })
    const master = group.group.members.find((member) => member.isMaster)!
    const worker = group.group.members.find((member) => !member.isMaster)!
    const masterNote = '主控说明：先给结论，再列出证据'
    const workerNote = '执行说明：先写验证步骤，再开始改动'

    expect(master.instructions).toBe('')
    const updatedMaster = engine.setAgentInstructions(master.memberId, '  主控说明：先给结论，再列出证据  ')
    engine.setAgentInstructions(worker.memberId, workerNote)
    expect(updatedMaster.instructions).toBe(masterNote)
    const updatedDetail = engine.getGroupDetail(group.group.id)
    expect(updatedDetail.group.members.find((member) => member.memberId === master.memberId)?.instructions).toBe(masterNote)
    expect(updatedDetail.group.members.find((member) => member.memberId === worker.memberId)?.instructions).toBe(workerNote)

    const tooLong = 'x'.repeat(501)
    expect(() => engine.setAgentInstructions(master.memberId, tooLong)).toThrow('调用说明不能超过 500 个字符。')
    expect(() => engine.saveAgent({ ...updatedMaster, instructions: tooLong })).toThrow('调用说明不能超过 500 个字符。')
    expect(engine.listAgents().find((agent) => agent.id === master.memberId)?.instructions).toBe(masterNote)

    const proposed = await propose(engine, group.group.id)
    engine.approvePlan(proposed.work.id)
    await waitFor('work item to finish with member instructions', () => {
      const work = engine.getGroupDetail(group.group.id).workItems.find((item) => item.id === proposed.work.id)
      return work?.status === 'completed' ? work : null
    })

    const bodies = mock.requests as Array<{ model?: string }>
    const masterRequests = bodies.filter((body) => body.model === 'master-model')
    const workerRequests = bodies.filter((body) => body.model === 'worker-model')
    const requestText = (body: { model?: string }): string => JSON.stringify(body)
    expect(masterRequests.length).toBeGreaterThan(0)
    expect(workerRequests.length).toBeGreaterThan(0)
    expect(masterRequests.every((body) => requestText(body).includes(masterNote))).toBe(true)
    expect(workerRequests.every((body) => requestText(body).includes(workerNote))).toBe(true)
    expect(masterRequests.some((body) => requestText(body).includes(workerNote))).toBe(true)
  })

  it('cancels an unapproved plan and replans from the user feedback', async () => {
    const { engine, group } = await harness({ toolPolicy: 'standard' })
    const first = await propose(engine, group.group.id)
    engine.requestChanges(first.work.id, '请把任务标题写得更明确，并保留只读调研。')

    const second = await waitFor('work item to be replanned', () => {
      const detail = engine.getGroupDetail(group.group.id)
      if (detail.workItems.length < 2) return null
      const latest = detail.workItems.at(-1)
      return latest?.status === 'awaiting_approval' ? { work: latest, detail } : null
    })
    expect(second.work.id).not.toBe(first.work.id)
    expect(second.detail.workItems.find((item) => item.id === first.work.id)?.status).toBe('cancelled')
    expect(
      second.detail.messages.some(
        (message) => message.authorType === 'user' && message.content.includes('请把任务标题写得更明确')
      )
    ).toBe(true)
    expect(
      second.detail.workItems.find((item) => item.id === first.work.id)?.assignments[0].status
    ).toBe('cancelled')
    const firstPlanMessage = second.detail.messages.find((message) => message.id === first.work.planMessageId)
    expect(firstPlanMessage?.payload.usage).toMatchObject({
      calls: 1,
      inputTokens: 500,
      outputTokens: 50,
      totalTokens: 550
    })
  })

  it('feeds master rework feedback back into the worker and finishes after an accepted retry', async () => {
    const { engine, group, workspace } = await harness({
      reviewDecisions: ['rework', 'accept'],
      toolPolicy: 'standard'
    })
    const proposed = await propose(engine, group.group.id)
    engine.approvePlan(proposed.work.id)

    const completed = await waitFor('work item to finish after rework', () => {
      const detail = engine.getGroupDetail(group.group.id)
      const work = detail.workItems.find((item) => item.id === proposed.work.id)
      return work?.status === 'completed' ? { work, detail } : null
    })
    const assignment = completed.work.assignments[0]
    expect(assignment.status).toBe('done')
    expect(assignment.reworkCount).toBe(1)
    expect(assignment.attempt).toBe(2)
    expect(assignment.reviewDecision).toBe('accept')
    expect(completed.detail.messages.filter((message) => message.kind === 'report')).toHaveLength(2)
    expect(readFileSync(join(workspace, 'notes.txt'), 'utf8')).toContain('已按主控反馈补充')
  })

  it('does not write a file when the user denies the tool approval, and escalates the blocked report', async () => {
    const { engine, group, workspace } = await harness({
      reviewDecisions: ['escalate'],
      toolPolicy: 'conservative'
    })
    const proposed = await propose(engine, group.group.id)
    engine.approvePlan(proposed.work.id)
    const approval = await waitFor('approval request', () =>
      engine.getGroupDetail(group.group.id).approvals.find((item) => item.status === 'pending')
    )
    engine.respondApproval({ approvalId: approval.id, decision: 'denied', note: '不要写这个文件' })

    const blocked = await waitFor('work item to need attention', () => {
      const detail = engine.getGroupDetail(group.group.id)
      const work = detail.workItems.find((item) => item.id === proposed.work.id)
      return work?.status === 'needs_attention' ? { work, detail } : null
    })
    const assignment = blocked.work.assignments[0]
    expect(assignment.status).toBe('blocked')
    expect(assignment.report?.status).toBe('blocked')
    expect(assignment.reviewDecision).toBe('escalate')
    expect(blocked.detail.approvals.find((item) => item.id === approval.id)?.status).toBe('denied')
    expect(existsSync(join(workspace, 'notes.txt'))).toBe(false)
  })
})
