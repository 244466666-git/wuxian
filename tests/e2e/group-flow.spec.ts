import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { startMockOpenAI } from '../helpers/mock-openai.mjs'
import { electronExecutable } from './helpers/electron-runtime'

const root = resolve(process.cwd())
const screenshots = join(root, 'screenshots')

function appEnv(rootData: string): Record<string, string> {
  const userData = join(rootData, 'userdata')
  const workspaces = join(rootData, 'workspaces')
  mkdirSync(userData, { recursive: true })
  mkdirSync(workspaces, { recursive: true })
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value
  }
  Object.assign(env, {
    AI_GROUP_CHAT_USER_DATA: userData,
    AI_GROUP_CHAT_WORKSPACE_ROOT: workspaces,
    ELECTRON_ENABLE_LOGGING: '1'
  })
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

async function launchApp(env: Record<string, string>): Promise<ElectronApplication> {
  const packaged = process.env.AGC_PACKAGED_EXE
  if (packaged) {
    return electron.launch({ executablePath: packaged, env })
  }
  return electron.launch({
    args: ['.'],
    cwd: root,
    env,
    executablePath: electronExecutable(root)
  })
}

function attachDiagnostics(page: Page): void {
  page.on('pageerror', (error) => console.error('[renderer error]', error))
  page.on('console', (message) => {
    if (message.type() === 'error') console.error('[renderer console]', message.text())
  })
}

async function capture(page: Page, name: string): Promise<void> {
  const path = join(screenshots, name)
  let lastError: unknown
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await page.screenshot({ path, timeout: 20_000, animations: 'disabled' })
      return
    } catch (error) {
      lastError = error
      if (attempt === 0) await page.waitForTimeout(500)
    }
  }
  throw lastError
}

test('pull models into a group, let the master delegate, approve a tool and review', async () => {
  test.setTimeout(150_000)
  mkdirSync(screenshots, { recursive: true })
  const mock = await startMockOpenAI()
  const runtimeDir = mkdtempSync(join(tmpdir(), 'agc-e2e-'))
  const env = appEnv(runtimeDir)
  let app = await launchApp(env)
  let page = await app.firstWindow()
  attachDiagnostics(page)
  await expect(page.locator('.agc-onboarding')).toBeVisible({ timeout: 30_000 })

  // Add a local OpenAI-compatible model service and discover its models.
  await page.locator('.agc-rail__item', { hasText: '模型' }).click()
  await expect(page.locator('.agc-page-header h1')).toHaveText('模型服务')
  await page.getByRole('button', { name: '添加服务', exact: true }).click()
  let modal = page.locator('.agc-modal')
  await expect(modal).toBeVisible()
  await modal.locator('.agc-preset', { hasText: '自定义 OpenAI 兼容' }).click()
  await modal.locator('input[placeholder="例如：DeepSeek 主账号"]').fill('Mock Models')
  await modal.locator('input[placeholder="https://api.example.com/v1"]').fill(mock.baseUrl)
  await modal.locator('input[type="password"]').fill('sk-mock')
  await modal.getByRole('button', { name: /测试连接并获取模型/ }).click()
  await expect(modal.locator('.agc-test-ok')).toContainText('连接正常', { timeout: 15_000 })
  await modal.getByRole('button', { name: '保存服务', exact: true }).click()
  await expect(modal).toBeHidden()
  await expect(page.locator('.agc-provider-card', { hasText: 'Mock Models' })).toBeVisible()

  // Create two members backed by the mock service.
  await page.locator('.agc-rail__item', { hasText: '成员' }).click()
  await expect(page.locator('.agc-page-header h1')).toHaveText('AI 成员')
  const addMember = async (
    name: string,
    role: string,
    model: string,
    persona: string,
    contextWindow: string
  ): Promise<void> => {
    await page.getByRole('button', { name: '添加成员', exact: true }).click()
    modal = page.locator('.agc-modal')
    await expect(modal).toBeVisible()
    await modal.locator('input[placeholder^="例如：研究员小深"]').fill(name)
    await modal.locator('input[placeholder^="例如：架构师"]').fill(role)
    const select = modal.locator('select.agc-select')
    if ((await select.inputValue()) === '') await select.selectOption({ label: 'Mock Models' })
    await modal.locator('.agc-field', { hasText: '模型 ID' }).locator('input').fill(model)
    await modal.locator('.agc-field', { hasText: '上下文窗口' }).locator('input').fill(contextWindow)
    await modal.locator('.agc-field', { hasText: '角色设定' }).locator('textarea').fill(persona)
    await modal.getByRole('button', { name: '保存成员', exact: true }).click()
    await expect(modal).toBeHidden()
  }
  await addMember('主控小D', '主控', 'master-model', '你负责理解任务、拆解派工和验收，不领取执行任务。', '1000')
  await addMember('执行小E', '执行工程师', 'worker-model', '你负责认真执行子任务，写入文件并用证据报告。', '500')
  await expect(page.locator('.agc-role-card-wrap--grid')).toHaveCount(2)
  const masterGridCard = page.locator('.agc-role-card-wrap--grid', { hasText: '主控小D' })
  const workerGridCard = page.locator('.agc-role-card-wrap--grid', { hasText: '执行小E' })
  await expect(masterGridCard).toContainText('master-model')
  await expect(masterGridCard.locator('.agc-role-card__badge')).toContainText('推理 · 自动')
  await expect(workerGridCard).toContainText('worker-model')
  await expect(page.locator('.agc-toast')).toHaveCount(0, { timeout: 12_000 })

  // Per-agent instructions are edited inside the shared role-card dialog.
  const readInstructions = async (agentName: string): Promise<string | undefined> => {
    const agents = await page.evaluate(async () => {
      const api = (window as unknown as {
        api: { agents: { list: () => Promise<Array<{ name: string; instructions: string }>> } }
      }).api
      return api.agents.list()
    })
    return agents.find((agent) => agent.name === agentName)?.instructions
  }
  const openRoleCard = async (name: string): Promise<void> => {
    await page.getByRole('button', { name: `打开「${name}」的角色卡`, exact: true }).click()
    await expect(page.locator('.agc-modal')).toBeVisible()
  }
  const masterNote = '主控说明：先给结论，再列出证据。'
  const workerNote = '执行说明：先写验证步骤，再开始改动。'

  await openRoleCard('主控小D')
  modal = page.locator('.agc-modal')
  await expect(modal.locator('.agc-role-detail__instructions')).toHaveValue('')
  await modal.locator('.agc-role-detail__instructions').fill(masterNote)
  await modal.getByRole('button', { name: '保存成员', exact: true }).click()
  await expect(modal).toBeHidden()
  await expect.poll(() => readInstructions('主控小D')).toBe(masterNote)
  await expect(masterGridCard).toContainText(masterNote)

  await openRoleCard('执行小E')
  modal = page.locator('.agc-modal')
  await modal.locator('.agc-role-detail__instructions').fill(workerNote)
  await capture(page, 'e2e-role-dialog.png')
  await modal.getByRole('button', { name: '保存成员', exact: true }).click()
  await expect(modal).toBeHidden()
  await expect.poll(() => readInstructions('执行小E')).toBe(workerNote)
  await expect(workerGridCard).toContainText(workerNote)
  await expect(page.locator('.agc-toast')).toHaveCount(0, { timeout: 12_000 })
  await capture(page, 'e2e-role-cards.png')

  // Reopening the role card shows the saved instructions.
  await openRoleCard('执行小E')
  modal = page.locator('.agc-modal')
  await expect(modal.locator('.agc-role-detail__instructions')).toHaveValue(workerNote)
  await modal.getByRole('button', { name: '取消', exact: true }).click()
  await expect(modal).toBeHidden()

  // Create the group with plan confirmation and conservative tool policy.
  await page.locator('.agc-rail__item', { hasText: '群聊' }).click()
  await expect(page.locator('.agc-onboarding')).toBeVisible()
  await expect(page.locator('.agc-toast')).toHaveCount(0, { timeout: 12_000 })
  await page.locator('.agc-group-list__header').getByRole('button', { name: '新建群聊' }).click()
  modal = page.locator('.agc-modal')
  await expect(modal).toBeVisible()
  await modal.locator('input[placeholder="例如：产品发布攻坚群"]').fill('验收测试群')
  await modal.locator('textarea').first().fill('测试主控拆解、派工与验收。')
  await modal.locator('.agc-member-option', { hasText: '主控小D' }).locator('.agc-member-option__main').click()
  await modal.locator('.agc-member-option', { hasText: '执行小E' }).locator('.agc-member-option__main').click()
  await expect(
    modal.locator('.agc-member-option', { hasText: '主控小D' }).locator('.agc-master-pick')
  ).toHaveText(/主控/)
  await modal.locator('.agc-choice-grid--three .agc-choice', { hasText: '保守' }).click()
  await capture(page, 'e2e-group-dialog.png')
  await modal.getByRole('button', { name: '创建群聊', exact: true }).click()
  await expect(modal).toBeHidden()
  await expect(page.locator('.agc-chat-header h2')).toHaveText('验收测试群', { timeout: 20_000 })
  const asideSectionHeadings = page.locator('.agc-group-aside .agc-aside-heading h3')
  await expect(asideSectionHeadings).toHaveText(['群信息', '最近任务', '成员'])

  // QQ-style quick settings: both switches call the existing group update API.
  const quickBar = page.locator('.agc-quick-bar')
  await expect(quickBar).toBeVisible()
  const permissionSwitch = quickBar.locator('[data-quick-control="permission"]')
  const dispatchSwitch = quickBar.locator('[data-quick-control="dispatch"]')
  await expect(permissionSwitch).toHaveAttribute('aria-checked', 'true')
  await expect(permissionSwitch).toContainText('开启 · 逐次确认')
  await expect(dispatchSwitch).toHaveAttribute('aria-checked', 'false')
  await expect(dispatchSwitch).toContainText('先确认计划')

  await dispatchSwitch.click()
  await expect(dispatchSwitch).toHaveAttribute('aria-checked', 'true')
  await expect(dispatchSwitch).toContainText('自动派工')
  await dispatchSwitch.click()
  await expect(dispatchSwitch).toHaveAttribute('aria-checked', 'false')
  await expect(dispatchSwitch).toContainText('先确认计划')

  await permissionSwitch.click()
  const permissionDialog = page.getByRole('dialog', { name: '关闭权限问询？' })
  await expect(permissionDialog).toBeVisible()
  await permissionDialog.getByRole('button', { name: '关闭问询', exact: true }).click()
  await expect(permissionDialog).toHaveCount(0)
  await expect(permissionSwitch).toHaveAttribute('aria-checked', 'false')
  await expect(permissionSwitch).toContainText('自动执行')
  await permissionSwitch.click()
  await expect(permissionSwitch).toHaveAttribute('aria-checked', 'true')
  await expect(permissionSwitch).toContainText('逐次确认')

  // Group-side role cards show the same data; editing happens in the shared dialog.
  const masterMember = page.locator('.agc-role-card-wrap--aside', { hasText: '主控小D' })
  const workerMember = page.locator('.agc-role-card-wrap--aside', { hasText: '执行小E' })
  await expect(masterMember.locator('.agc-role-card__badge')).toContainText('主控')
  await expect(workerMember.locator('.agc-role-card__badge')).toContainText('成员')
  await expect(masterMember).toContainText(masterNote)
  await expect(workerMember).toContainText(workerNote)
  await expect(masterMember).toContainText('推理 · 自动')
  const masterBox = await masterMember.boundingBox()
  expect(masterBox).not.toBeNull()
  expect(masterBox!.width).toBeGreaterThanOrEqual(242)
  expect(masterBox!.width).toBeLessThanOrEqual(258)
  expect(masterBox!.height).toBeGreaterThanOrEqual(126)
  expect(masterBox!.height).toBeLessThanOrEqual(142)
  await expect(masterMember.locator('.agc-role-card__chips')).toBeVisible()
  await expect(masterMember.locator('.agc-role-card__foot')).toBeHidden()

  await openRoleCard('主控小D')
  modal = page.locator('.agc-modal')
  await expect(modal.locator('.agc-role-detail__instructions')).toHaveValue(masterNote)
  const effortMenu = page.locator('.agc-reasoning-menu')
  // Playwright's auto-scroll can fire after the menu opens and close it again.
  await modal.locator('.agc-reasoning-trigger').scrollIntoViewIfNeeded()
  await page.waitForTimeout(150)
  await modal.locator('.agc-reasoning-trigger').click()
  await expect(effortMenu).toBeVisible()
  await expect(effortMenu).toContainText('推理强度')
  await effortMenu.locator('[data-effort="high"]').click()
  await expect(effortMenu).toBeHidden()
  await expect(modal.locator('.agc-reasoning-trigger')).toHaveAttribute('data-reasoning-effort', 'high')
  const masterAsideNote = '主控侧栏说明：验收前检查原文件，再给出结论。'
  const workerAsideNote = '执行侧栏说明：先核对原文件，改完后覆写并写清改动。'
  await modal.locator('.agc-role-detail__instructions').fill(masterAsideNote)
  await modal.getByRole('button', { name: '保存成员', exact: true }).click()
  await expect(modal).toBeHidden()
  await expect.poll(() => readInstructions('主控小D')).toBe(masterAsideNote)
  await expect(masterMember).toContainText('推理 · 高')
  await expect(masterMember).toContainText(masterAsideNote)

  await openRoleCard('执行小E')
  modal = page.locator('.agc-modal')
  await expect(modal.locator('.agc-role-detail__instructions')).toHaveValue(workerNote)
  await modal.locator('.agc-reasoning-trigger').scrollIntoViewIfNeeded()
  await page.waitForTimeout(150)
  await modal.locator('.agc-reasoning-trigger').click()
  await expect(effortMenu).toBeVisible()
  await effortMenu.locator('[data-effort="max"]').click()
  await expect(effortMenu).toBeHidden()
  await modal.locator('.agc-role-detail__instructions').fill(workerAsideNote)
  await modal.getByRole('button', { name: '保存成员', exact: true }).click()
  await expect(modal).toBeHidden()
  await expect.poll(() => readInstructions('执行小E')).toBe(workerAsideNote)
  await expect(workerMember).toContainText('推理 · 最高')
  await expect(workerMember).toContainText(workerAsideNote)

  await expect(page.locator('.agc-toast')).toHaveCount(0, { timeout: 12_000 })
  await capture(page, 'e2e-quick-settings.png')
  await openRoleCard('主控小D')
  modal = page.locator('.agc-modal')
  await modal.locator('.agc-reasoning-trigger').scrollIntoViewIfNeeded()
  await page.waitForTimeout(150)
  await modal.locator('.agc-reasoning-trigger').click()
  await expect(effortMenu).toBeVisible()
  await capture(page, 'e2e-reasoning-menu.png')
  await page.keyboard.press('Escape')
  await expect(effortMenu).toBeHidden()
  await expect(modal).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(modal).toBeHidden()

  const groupInfo = await page.evaluate(async () => {
    const groups = await (window as unknown as {
      api: { groups: { list: () => Promise<Array<{ id: string; name: string; workspacePath: string }>> } }
    }).api.groups.list()
    return groups.find((group) => group.name === '验收测试群') ?? null
  })
  expect(groupInfo?.workspacePath).toBeTruthy()

  // Send a task. The master must propose a plan and not start work yet.
  const composer = page.locator('.agc-composer__input')
  await composer.fill('请让执行成员在工作区写一份 notes.txt，说明这个群的用途。')
  await composer.press('Enter')
  const planCard = page.locator('.agc-plan-card').first()
  await expect(planCard).toBeVisible({ timeout: 30_000 })
  await expect(planCard).toContainText('写交付说明')
  await expect(planCard).toContainText('@执行小E')
  await expect(planCard.getByRole('button', { name: /批准并开始/ })).toBeVisible()
  await expect(page.locator('.agc-message--report')).toHaveCount(0)
  await expect(asideSectionHeadings).toHaveText(['群信息', '当前工作', '成员'])
  await capture(page, 'e2e-plan-pending.png')

  // Approve. Conservative policy must ask before the worker writes the file.
  await planCard.getByRole('button', { name: /批准并开始/ }).click()
  const approval = page.locator('.agc-approval').first()
  await expect(approval).toBeVisible({ timeout: 30_000 })
  await expect(approval).toContainText('执行小E')
  await expect(approval).toContainText('请求写入工作区文件')
  await expect(page.locator('.agc-toast')).toHaveCount(0, { timeout: 12_000 })
  await capture(page, 'e2e-tool-approval.png')
  // Clicking this button immediately disables it, swaps in a spinner and then
  // removes the whole approval card, which can race Playwright's stability
  // retry. The button is known to be visible and enabled at this point, so
  // force the click and let the following assertion verify that the flow ran.
  await approval.getByRole('button', { name: '允许本次', exact: true }).click({ force: true })

  // Worker report, master review and final summary must all land in the group.
  await expect(page.locator('.agc-message--summary')).toContainText('任务已完成', { timeout: 30_000 })
  await expect(page.locator('.agc-message--report').last()).toContainText('notes.txt')
  await expect(page.locator('.agc-toast')).toHaveCount(0, { timeout: 12_000 })
  const usageFooter = page.locator('.agc-message--summary .agc-usage-footer')
  await expect(usageFooter).toBeVisible()
  await expect(usageFooter.locator('.agc-usage-summary')).toContainText('本轮 Token')
  await expect(usageFooter.locator('.agc-usage-summary strong')).toHaveText('2,310')
  await expect(usageFooter.locator('.agc-usage-summary__split')).toHaveText('输入 2,100 · 输出 210')
  await expect(usageFooter).toContainText('master-model')
  await expect(usageFooter).toContainText('worker-model')
  await expect(usageFooter).toContainText('上下文已用 55.0% · 剩余 45.0%')
  await expect(usageFooter).toContainText('上下文已用 66.0% · 剩余 34.0%')
  const usageDetails = usageFooter.locator('summary')
  await expect(usageDetails).toContainText('用量明细')
  await usageDetails.click()
  await expect(usageFooter).toContainText('按阶段')
  await expect(usageFooter).toContainText('主控规划')
  await expect(usageFooter).toContainText('成员执行')
  await expect(usageFooter).toContainText('主控验收')
  await expect(usageFooter).toContainText('最终汇总')
  await usageFooter.scrollIntoViewIfNeeded()
  await capture(page, 'e2e-token-usage.png')
  await usageDetails.click()
  await capture(page, 'e2e-chat-completed.png')
  expect(readFileSync(join(groupInfo!.workspacePath, 'notes.txt'), 'utf8')).toContain('无限')
  const requestBodies = mock.requests as Array<{ model?: string; reasoning_effort?: string }>
  const masterRequests = requestBodies.filter((body) => body.model === 'master-model')
  const workerRequests = requestBodies.filter((body) => body.model === 'worker-model')
  expect(masterRequests.length).toBeGreaterThan(0)
  expect(workerRequests.length).toBeGreaterThan(0)
  expect(masterRequests.every((body) => body.reasoning_effort === 'high')).toBe(true)
  expect(workerRequests.every((body) => body.reasoning_effort === 'max')).toBe(true)
  expect(masterRequests.every((body) => JSON.stringify(body).includes(masterAsideNote))).toBe(true)
  expect(workerRequests.every((body) => JSON.stringify(body).includes(workerAsideNote))).toBe(true)
  expect(masterRequests.some((body) => JSON.stringify(body).includes(workerAsideNote))).toBe(true)

  // Task detail exposes execution trace, snapshot and tool output.
  await page.locator('.agc-assignment').first().click()
  const drawer = page.locator('.agc-drawer')
  await expect(drawer).toBeVisible()
  await expect(drawer).toContainText('子任务详情')
  await expect(drawer).toContainText('执行记录')
  await expect(drawer).toContainText('文件快照')
  await expect(drawer.locator('.agc-snapshot')).toContainText('notes.txt')
  await expect(drawer.locator('.agc-tool')).toContainText('写入文件')
  await page.waitForTimeout(260)
  await capture(page, 'e2e-task-drawer.png')
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()

  // Overview page lists the completed work item.
  await page.locator('.agc-rail__item', { hasText: '任务' }).click()
  await expect(page.locator('.agc-page-header h1')).toHaveText('任务')
  await expect(page.locator('.agc-task-card', { hasText: '验收测试群' })).toContainText('已完成')
  await capture(page, 'e2e-tasks.png')

  // Restart: the group, plan and final result are reloaded from SQLite.
  await app.close()
  app = await launchApp(env)
  page = await app.firstWindow()
  attachDiagnostics(page)
  await expect(page.locator('.agc-chat-header h2')).toHaveText('验收测试群', { timeout: 30_000 })
  await expect(page.locator('.agc-message--summary')).toContainText('任务已完成', { timeout: 20_000 })
  await expect(page.locator('.agc-message--summary .agc-usage-footer')).toContainText('2,310')
  await expect(page.locator('.agc-plan-card').first()).toContainText('已完成')
  const restartedMaster = page.locator('.agc-role-card-wrap--aside', { hasText: '主控小D' })
  const restartedWorker = page.locator('.agc-role-card-wrap--aside', { hasText: '执行小E' })
  await expect(restartedMaster.locator('.agc-role-card__badge')).toContainText('主控')
  await expect(restartedWorker.locator('.agc-role-card__badge')).toContainText('成员')
  await expect(restartedMaster).toContainText('推理 · 高')
  await expect(restartedWorker).toContainText('推理 · 最高')
  await expect(restartedMaster).toContainText(masterAsideNote)
  await expect(restartedWorker).toContainText(workerAsideNote)
  await expect(page.locator('[data-quick-control="permission"]')).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('[data-quick-control="permission"]')).toContainText('逐次确认')
  await expect(page.locator('[data-quick-control="dispatch"]')).toHaveAttribute('aria-checked', 'false')
  await expect(page.locator('[data-quick-control="dispatch"]')).toContainText('先确认计划')
  expect(await readInstructions('主控小D')).toBe(masterAsideNote)
  expect(await readInstructions('执行小E')).toBe(workerAsideNote)
  await openRoleCard('主控小D')
  modal = page.locator('.agc-modal')
  await expect(modal.locator('.agc-role-detail__instructions')).toHaveValue(masterAsideNote)
  await expect(modal.locator('.agc-reasoning-trigger')).toHaveAttribute('data-reasoning-effort', 'high')
  await modal.getByRole('button', { name: '取消', exact: true }).click()
  await expect(modal).toBeHidden()
  await capture(page, 'e2e-restarted.png')
  await page.locator('.agc-rail__theme').click()
  await page.waitForTimeout(300)
  await expect(page.locator('.agc-chat-header h2')).toHaveText('验收测试群')
  await capture(page, 'e2e-light.png')
  await page.locator('.agc-rail__item', { hasText: '成员' }).click()
  await expect(page.locator('.agc-page-header h1')).toHaveText('AI 成员')
  await expect(page.locator('.agc-role-card-wrap--grid')).toHaveCount(2)
  await capture(page, 'e2e-role-cards-light.png')
  await page.getByRole('button', { name: '打开「主控小D」的角色卡', exact: true }).click()
  modal = page.locator('.agc-modal')
  await expect(modal).toBeVisible()
  await capture(page, 'e2e-role-dialog-light.png')
  await modal.getByRole('button', { name: '取消', exact: true }).click()
  await expect(modal).toBeHidden()
  await app.close()
  await mock.close()
  rmSync(runtimeDir, { recursive: true, force: true })
})

test('modal fields keep focus across consecutive keystrokes', async () => {
  test.setTimeout(60_000)
  const runtimeDir = mkdtempSync(join(tmpdir(), 'agc-focus-'))
  const env = appEnv(runtimeDir)
  const app = await launchApp(env)
  const page = await app.firstWindow()
  attachDiagnostics(page)
  await expect(page.locator('.agc-onboarding')).toBeVisible({ timeout: 30_000 })
  await expect(page).toHaveTitle('无限')

  await page.locator('.agc-rail__item', { hasText: '模型' }).click()
  await page.getByRole('button', { name: '添加服务', exact: true }).click()
  const modal = page.locator('.agc-modal')
  await expect(modal).toBeVisible()

  // Typing one key at a time must not steal focus from the field (the modal
  // used to re-focus its panel on every render, so only the first character
  // would land).
  const nameInput = modal.locator('input[placeholder="例如：DeepSeek 主账号"]')
  await nameInput.click()
  await nameInput.pressSequentially('LongProviderName12345')
  await expect(nameInput).toHaveValue('LongProviderName12345')

  const urlInput = modal.locator('input[placeholder="https://api.example.com/v1"]')
  await urlInput.click()
  await urlInput.pressSequentially('https://api.example.com/v1')
  await expect(urlInput).toHaveValue('https://api.example.com/v1')

  const modelText = modal.locator('textarea')
  await modelText.click()
  await modelText.pressSequentially('deepseek-chat deepseek-reasoner')
  await expect(modelText).toHaveValue('deepseek-chat deepseek-reasoner')

  await app.close()
  rmSync(runtimeDir, { recursive: true, force: true })
})
