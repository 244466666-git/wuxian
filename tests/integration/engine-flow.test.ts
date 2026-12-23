import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppEngine } from '../../src/core/engine'
import { Store } from '../../src/core/store'
import type { SecretCodec } from '../../src/core/providers'
import { startMockOpenAI } from '../helpers/mock-openai.mjs'
import type { GroupDetail, WorkItemInfo } from '../../src/shared/types'

const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  while (cleanups.length) {
    const cleanup = cleanups.pop()
    if (cleanup) await cleanup()
  }
})

const testSecrets: SecretCodec = {
  encrypt: (plain) => `test:${Buffer.from(plain, 'utf8').toString('base64')}`,
  decrypt: (cipher) => {
    if (!cipher.startsWith('test:')) throw new Error('bad test secret')
    return Buffer.from(cipher.slice(5), 'base64').toString('utf8')
  }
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

describe('AI group task flow', () => {
  it('plans, dispatches, executes, reviews and reports with the mock model', async () => {
    const mock = await startMockOpenAI()
    cleanups.push(() => mock.close())
    const root = mkdtempSync(join(tmpdir(), 'agc-engine-'))
    const workspace = join(root, 'workspace')
    mkdirSync(workspace, { recursive: true })
    const store = new Store(join(root, 'app.sqlite'))
    cleanups.push(() => store.close())
    const engine = new AppEngine({
      store,
      secrets: testSecrets,
      defaultWorkspaceRoot: join(root, 'default-workspaces')
    })
    cleanups.push(() => engine.shutdown())

    const provider = engine.saveProvider({
      name: 'Mock Models',
      flavor: 'openai',
      baseUrl: mock.baseUrl,
      apiKey: 'sk-mock',
      modelIds: ['master-model', 'worker-model']
    })
    const master = engine.saveAgent({
      name: '主控小D',
      role: '主控',
      persona: '严谨规划并负责验收。',
    providerId: provider.id,
    model: 'master-model',
    reasoningEffort: 'auto',
    avatarColor: '#5B8CFF'
    })
    const worker = engine.saveAgent({
      name: '执行小E',
      role: '执行工程师',
      persona: '认真完成文件工作。',
    providerId: provider.id,
    model: 'worker-model',
    reasoningEffort: 'auto',
    avatarColor: '#35A37A'
    })
    const group = engine.createGroup({
      name: '验收测试群',
      topic: '测试主控拆解、派工与验收。',
      workspacePath: workspace,
      memberIds: [master.id, worker.id],
      masterMemberId: master.id,
      mode: 'confirm',
      toolPolicy: 'standard'
    })

    const sent = await engine.sendMessage({
      groupId: group.group.id,
      text: '请让执行成员在工作区写一份 notes.txt，说明这个群的用途。'
    })
    expect(sent.handled).toBe(false)

    const proposed = await waitFor('plan to be proposed', () => {
      const detail = engine.getGroupDetail(group.group.id)
      const work = detail.workItems.at(-1)
      return work && work.status === 'awaiting_approval' ? { work, detail } : null
    })
    const work: WorkItemInfo = proposed.work
    const detail: GroupDetail = proposed.detail
    expect(work.status).toBe('awaiting_approval')
    expect(work.planMessageId).toBeTruthy()
    expect(work.assignments).toHaveLength(1)
    expect(work.assignments[0].assigneeId).toBe(worker.id)
    expect(work.assignments[0].status).toBe('pending')
    expect(work.assignments[0].title).toBe('写交付说明')

    const planMessage = detail.messages.find((message) => message.id === work.planMessageId)
    expect(planMessage?.kind).toBe('plan')
    expect(planMessage?.content).toContain('执行成员')

    engine.approvePlan(work.id)
    const completed = await waitFor('work item to finish', () => {
      const nextDetail = engine.getGroupDetail(group.group.id)
      const current = nextDetail.workItems.find((item) => item.id === work.id)
      return current && current.status === 'completed' ? { work: current, detail: nextDetail } : null
    })
    const finished = completed.work
    const finalDetail = completed.detail

    expect(finished.assignments.every((assignment) => assignment.status === 'done')).toBe(true)
    expect(finished.assignments[0].reviewDecision).toBe('accept')
    expect(readFileSync(join(workspace, 'notes.txt'), 'utf8')).toContain('无限')
    expect(finalDetail.messages.some((message) => message.kind === 'report' && message.payload.report?.artifacts.some((artifact) => artifact.path === 'notes.txt'))).toBe(true)
    expect(finalDetail.messages.some((message) => message.kind === 'summary' && message.content.includes('notes.txt'))).toBe(true)
    expect(mock.requests.length).toBeGreaterThanOrEqual(5)

    const executionDetail = engine.assignmentDetail(finished.assignments[0].id)
    expect(executionDetail.snapshots).toHaveLength(1)
    const snapshot = executionDetail.snapshots[0]
    expect(snapshot.path).toBe('notes.txt')
    expect(snapshot.existed).toBe(false)
    const original = readFileSync(join(workspace, 'notes.txt'), 'utf8')
    writeFileSync(join(workspace, 'notes.txt'), 'user changed this file after the task\n')
    expect(engine.restoreSnapshot(snapshot.id).status).toBe('conflict')
    writeFileSync(join(workspace, 'notes.txt'), original)
    expect(engine.restoreSnapshot(snapshot.id).status).toBe('restored')
    expect(existsSync(join(workspace, 'notes.txt'))).toBe(false)
  })
})
