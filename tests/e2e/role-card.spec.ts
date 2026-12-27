import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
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

interface AgentSnapshot {
  id: string
  name: string
  role: string
  persona: string
  instructions: string
  model: string
  contextWindow: number | null
  reasoningEffort: string
  createdAt: string
  updatedAt: string
}

test('role cards update a full member profile and keep member and group views in sync', async () => {
  test.setTimeout(180_000)
  mkdirSync(screenshots, { recursive: true })
  const mock = await startMockOpenAI()
  const runtimeDir = mkdtempSync(join(tmpdir(), 'agc-role-card-'))
  const env = appEnv(runtimeDir)
  let app: ElectronApplication | undefined

  try {
    app = await launchApp(env)
    const page = await app.firstWindow()
    attachDiagnostics(page)
    await expect(page.locator('.agc-onboarding')).toBeVisible({ timeout: 30_000 })

    await page.locator('.agc-rail__item', { hasText: '成员' }).click()
    await expect(page.locator('.agc-page-header h1')).toHaveText('AI 成员')
    await expect(page.locator('.agc-page-note--action')).toContainText('成员需要绑定模型服务')
    await expect(page.getByRole('button', { name: '添加第一个成员', exact: true })).toBeDisabled()

    // A member cannot be created before there is a model service, but the card
    // dialog explains that and links straight to the provider page.
    await page.getByRole('button', { name: '添加成员', exact: true }).click()
    let modal = page.locator('.agc-modal')
    await expect(modal).toBeVisible()
    await expect(modal).toHaveAttribute('aria-label', '添加 AI 成员')
    await expect(modal.locator('.agc-modal__eyebrow')).toHaveText('NEW MEMBER')
    await expect(modal.locator('.agc-notice--info')).toContainText('还没有可用的模型服务')
    await expect(modal.getByRole('button', { name: '保存成员', exact: true })).toBeDisabled()
    await modal.getByRole('button', { name: '去配置模型服务', exact: true }).click()
    await expect(page.locator('.agc-page-header h1')).toHaveText('模型服务')
    await expect(modal).toBeHidden()

    // Add a local OpenAI-compatible service, as the other E2E flow does.
    await page.getByRole('button', { name: '添加服务', exact: true }).click()
    modal = page.locator('.agc-modal')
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

    await page.locator('.agc-rail__item', { hasText: '成员' }).click()
    await expect(page.locator('.agc-page-header h1')).toHaveText('AI 成员')
    await expect(page.locator('.agc-page-note--action')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '添加第一个成员', exact: true })).toBeEnabled()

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

    const researcherPersona = '你负责核对证据并撰写研究记录。'
    const partnerPersona = '你负责执行测试并回报结果。'
    await addMember('角色卡测试员', '研究员', 'card-model', researcherPersona, '128000')
    await addMember('执行伙伴', '执行工程师', 'worker-model', partnerPersona, '64000')
    await expect(page.locator('.agc-role-card-wrap--grid')).toHaveCount(2)
    const researcherCard = page.locator('.agc-role-card-wrap--grid', { hasText: '角色卡测试员' })
    await expect(researcherCard.locator('.agc-role-card__badge')).toContainText('推理 · 自动')
    await expect(researcherCard).toContainText(researcherPersona)
    const gridCardBox = await researcherCard.boundingBox()
    expect(gridCardBox).not.toBeNull()
    expect(gridCardBox!.width).toBeGreaterThanOrEqual(330)
    expect(gridCardBox!.width).toBeLessThanOrEqual(346)
    expect(gridCardBox!.height).toBeGreaterThanOrEqual(184)
    expect(gridCardBox!.height).toBeLessThanOrEqual(200)
    await expect(researcherCard.locator('.agc-role-card__chips')).toBeHidden()
    await expect(researcherCard.locator('.agc-role-card__foot')).toBeHidden()
    await expect(page.locator('.agc-toast')).toHaveCount(0, { timeout: 12_000 })

    const listAgents = (): Promise<AgentSnapshot[]> =>
      page.evaluate(() =>
        (window as unknown as { api: { agents: { list: () => Promise<AgentSnapshot[]> } } }).api.agents.list()
      )

    const openResearcher = page.getByRole('button', { name: '打开「角色卡测试员」的角色卡', exact: true })
    await openResearcher.click()
    modal = page.locator('.agc-modal')
    await expect(modal).toBeVisible()
    await expect(modal).toHaveAttribute('aria-label', '角色卡测试员')
    await expect(modal.locator('.agc-modal__eyebrow')).toHaveText(/^MEMBER · agent_/)
    const nameInput = modal.locator('input[placeholder^="例如：研究员小深"]')
    const roleInput = modal.locator('input[placeholder^="例如：架构师"]')
    const instructionsInput = modal.locator('.agc-role-detail__instructions')
    const personaInput = modal.locator('.agc-field', { hasText: '角色设定' }).locator('textarea')
    await expect(nameInput).toHaveValue('角色卡测试员')
    await expect(roleInput).toHaveValue('研究员')
    await expect(personaInput).toHaveValue(researcherPersona)
    await expect(instructionsInput).toHaveValue('')
    await expect(modal.locator('.agc-modal__footer')).toContainText('修改会同步到所有使用该成员的群聊。')

    // The card title follows what is being typed, and focus is carried into the dialog.
    await expect(nameInput).toBeFocused()
    await nameInput.fill('角色卡研究员')
    await expect(modal).toHaveAttribute('aria-label', '角色卡研究员')
    await page.keyboard.press('Escape')
    await expect(modal.locator('.agc-role-detail__discard')).toContainText('有未保存的修改，确定放弃吗？')
    await expect(modal.getByRole('button', { name: '继续编辑', exact: true })).toBeFocused()
    await modal.getByRole('button', { name: '继续编辑', exact: true }).click()
    await expect(modal).toBeVisible()
    await expect(nameInput).toHaveValue('角色卡研究员')

    // Nothing is saved until 保存成员. Closing without saving asks for confirmation.
    await modal.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(modal.locator('.agc-role-detail__discard')).toBeVisible()
    await modal.getByRole('button', { name: '放弃修改', exact: true }).click()
    await expect(modal).toBeHidden()
    await expect(openResearcher).toBeFocused()
    await expect(researcherCard.locator('.agc-role-card__name')).toHaveText('角色卡测试员')

    // Escape dismisses the unsaved-changes prompt rather than throwing the dialog away.
    await openResearcher.click()
    await expect(modal).toBeVisible()
    await roleInput.fill('临时角色')
    await expect(modal.getByRole('button', { name: '取消', exact: true })).toBeVisible()
    await modal.getByRole('button', { name: '取消', exact: true }).click()
    await expect(modal.locator('.agc-role-detail__discard')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(modal.locator('.agc-role-detail__discard')).toHaveCount(0)
    await expect(modal).toBeVisible()
    await expect(roleInput).toHaveValue('临时角色')

    // Clicking the backdrop is also guarded by the dirty check.
    await page.locator('.agc-modal-overlay').click({ position: { x: 4, y: 4 } })
    await expect(modal.locator('.agc-role-detail__discard')).toBeVisible()
    await modal.getByRole('button', { name: '放弃修改', exact: true }).click()
    await expect(modal).toBeHidden()
    await expect(openResearcher).toBeFocused()
    await expect(researcherCard.locator('.agc-role-card__role')).toHaveText('研究员')

    // Required-field validation stays in the dialog and uses the existing error styling.
    await openResearcher.click()
    await expect(modal).toBeVisible()
    await nameInput.fill('')
    await modal.getByRole('button', { name: '保存成员', exact: true }).click()
    await expect(modal.locator('.agc-form-error')).toHaveText('请填写成员名字。')
    await expect(modal).toBeVisible()

    // Keyboard focus stays inside the dialog, including on the header close button
    // and on the footer's last control.
    const closeButton = modal.getByRole('button', { name: '关闭', exact: true })
    const saveButton = modal.getByRole('button', { name: '保存成员', exact: true })
    await closeButton.focus()
    await page.keyboard.press('Shift+Tab')
    await expect(saveButton).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(closeButton).toBeFocused()
    await nameInput.focus()
    for (let index = 0; index < 28; index += 1) {
      await page.keyboard.press('Tab')
      const staysInDialog = await page.evaluate(() => Boolean(document.activeElement?.closest('.agc-modal')))
      expect(staysInDialog).toBe(true)
    }
    await nameInput.fill('角色卡测试员')
    await instructionsInput.fill('')
    await personaInput.fill(researcherPersona)
    await modal.getByRole('button', { name: '取消', exact: true }).click()
    await expect(modal).toBeHidden()

    // Update every user-facing profile field through the role card and save it.
    await openResearcher.click()
    await expect(modal).toBeVisible()
    const researcherNote = '调用说明：先列证据，再给结论，并注明来源。'
    const updatedPersona = '你是一位细致的研究员，先核对原文件，再给出结论。'
    await nameInput.fill('角色卡研究员')
    await roleInput.fill('高级研究员')
    await modal.locator('.agc-field', { hasText: '模型 ID' }).locator('input').fill('card-model-2')
    await modal.locator('.agc-field', { hasText: '上下文窗口' }).locator('input').fill('200000')
    await instructionsInput.fill(researcherNote)
    await personaInput.fill(updatedPersona)
    // Scroll the control into view before opening its menu. Playwright otherwise
    // scrolls during the click, and the reasoning control's scroll-to-close
    // listener can treat that late scroll as a menu dismissal.
    await modal.locator('.agc-reasoning-trigger').scrollIntoViewIfNeeded()
    await page.waitForTimeout(150)
    await modal.locator('.agc-reasoning-trigger').click()
    const effortMenu = page.locator('.agc-reasoning-menu')
    await expect(effortMenu).toBeVisible()
    await effortMenu.locator('[data-effort="high"]').click()
    await expect(effortMenu).toBeHidden()
    await expect(modal.locator('.agc-reasoning-trigger')).toHaveAttribute('data-reasoning-effort', 'high')
    await modal.getByRole('button', { name: '保存成员', exact: true }).click()
    await expect(modal).toBeHidden()

    const updatedResearcherCard = page.locator('.agc-role-card-wrap--grid', { hasText: '角色卡研究员' })
    const updatedResearcherOpen = page.getByRole('button', {
      name: '打开「角色卡研究员」的角色卡',
      exact: true
    })
    await expect(updatedResearcherCard).toBeVisible()
    await expect(updatedResearcherCard.locator('.agc-role-card__badge')).toContainText('推理 · 高')
    await expect(updatedResearcherCard.locator('.agc-role-card__role')).toHaveText('高级研究员')
    await expect(updatedResearcherCard).toContainText(researcherNote)
    await expect(updatedResearcherCard).toContainText('card-model-2')
    const updatedResearcherBox = await updatedResearcherCard.boundingBox()
    expect(updatedResearcherBox).not.toBeNull()
    expect(updatedResearcherBox!.width).toBeCloseTo(gridCardBox!.width, 0)
    expect(updatedResearcherBox!.height).toBeCloseTo(gridCardBox!.height, 0)
    await expect(updatedResearcherCard.locator('.agc-role-card__chips')).toBeHidden()
    await expect(updatedResearcherCard.locator('.agc-role-card__foot')).toBeHidden()
    await expect(updatedResearcherOpen).toBeFocused()
    await expect.poll(async () => {
      const agent = (await listAgents()).find((candidate) => candidate.name === '角色卡研究员')
      return agent && {
        role: agent.role,
        persona: agent.persona,
        instructions: agent.instructions,
        model: agent.model,
        contextWindow: agent.contextWindow,
        reasoningEffort: agent.reasoningEffort,
        wasUpdated: Date.parse(agent.updatedAt) > Date.parse(agent.createdAt)
      }
    }).toEqual({
      role: '高级研究员',
      persona: updatedPersona,
      instructions: researcherNote,
      model: 'card-model-2',
      contextWindow: 200000,
      reasoningEffort: 'high',
      wasUpdated: true
    })

    // Reopening shows exactly what was persisted, including the member archive.
    const savedResearcher = (await listAgents()).find((candidate) => candidate.name === '角色卡研究员')
    expect(savedResearcher).toBeDefined()
    await updatedResearcherOpen.click()
    await expect(modal).toBeVisible()
    await expect(nameInput).toHaveValue('角色卡研究员')
    await expect(roleInput).toHaveValue('高级研究员')
    await expect(instructionsInput).toHaveValue(researcherNote)
    await expect(personaInput).toHaveValue(updatedPersona)
    await expect(modal.locator('.agc-field', { hasText: '模型 ID' }).locator('input')).toHaveValue('card-model-2')
    await expect(modal.locator('.agc-field', { hasText: '上下文窗口' }).locator('input')).toHaveValue('200000')
    await expect(modal.locator('.agc-role-detail__archive')).toContainText(savedResearcher!.id)
    await expect(modal.locator('.agc-role-detail__archive')).toContainText('最近更新')
    await expect(modal.locator('.agc-role-detail__archive dd').last()).not.toHaveText('—')
    await modal.getByRole('button', { name: '取消', exact: true }).click()
    await expect(modal).toBeHidden()
    await expect(updatedResearcherOpen).toBeFocused()

    // A third member stays outside the group so delete confirmation can be tested.
    await addMember('待删除成员', '临时成员', 'temp-model', '用于验证删除确认。', '8000')
    await expect(page.locator('.agc-role-card-wrap--grid')).toHaveCount(3)
    await expect(page.locator('.agc-toast')).toHaveCount(0, { timeout: 12_000 })

    // Create a group from the updated members and verify the aside shows the same card.
    await page.locator('.agc-rail__item', { hasText: '群聊' }).click()
    await expect(page.locator('.agc-onboarding')).toBeVisible()
    await page.locator('.agc-group-list__header').getByRole('button', { name: '新建群聊' }).click()
    modal = page.locator('.agc-modal')
    await expect(modal).toBeVisible()
    await modal.locator('input[placeholder="例如：产品发布攻坚群"]').fill('角色卡同步群')
    await modal.locator('textarea').first().fill('验证角色卡修改在成员页和群聊侧栏之间同步。')
    await modal.locator('.agc-member-option', { hasText: '角色卡研究员' }).locator('.agc-member-option__main').click()
    await modal.locator('.agc-member-option', { hasText: '执行伙伴' }).locator('.agc-member-option__main').click()
    await expect(
      modal.locator('.agc-member-option', { hasText: '角色卡研究员' }).locator('.agc-master-pick')
    ).toHaveText(/主控/)
    await modal.locator('.agc-choice-grid--three .agc-choice', { hasText: '保守' }).click()
    await modal.getByRole('button', { name: '创建群聊', exact: true }).click()
    await expect(modal).toBeHidden()
    await expect(page.locator('.agc-chat-header h2')).toHaveText('角色卡同步群', { timeout: 20_000 })

    const researcherAside = page.locator('.agc-role-card-wrap--aside', { hasText: '角色卡研究员' })
    const partnerAside = page.locator('.agc-role-card-wrap--aside', { hasText: '执行伙伴' })
    await expect(researcherAside).toContainText(researcherNote)
    await expect(researcherAside).toContainText('推理 · 高')
    await expect(researcherAside.locator('.agc-role-card__badge')).toContainText('主控')
    await expect(partnerAside.locator('.agc-role-card__badge')).toContainText('成员')
    const asideBox = await researcherAside.boundingBox()
    expect(asideBox).not.toBeNull()
    expect(asideBox!.width).toBeGreaterThanOrEqual(242)
    expect(asideBox!.width).toBeLessThanOrEqual(258)
    expect(asideBox!.height).toBeGreaterThanOrEqual(126)
    expect(asideBox!.height).toBeLessThanOrEqual(142)
    await expect(researcherAside.locator('.agc-role-card__chips')).toBeVisible()
    await expect(researcherAside.locator('.agc-role-card__foot')).toBeHidden()

    // The aside opens the same dialog; saving there updates the member page too.
    await page.getByRole('button', { name: '打开「执行伙伴」的角色卡', exact: true }).click()
    modal = page.locator('.agc-modal')
    await expect(modal).toBeVisible()
    await expect(modal.locator('.agc-field', { hasText: '角色设定' }).locator('textarea')).toHaveValue(partnerPersona)
    const partnerNote = '群侧栏补充：先核对假设再执行。'
    await modal.locator('.agc-role-detail__instructions').fill(partnerNote)
    await modal.getByRole('button', { name: '保存成员', exact: true }).click()
    await expect(modal).toBeHidden()
    await expect(partnerAside).toContainText(partnerNote)
    await page.locator('.agc-rail__item', { hasText: '成员' }).click()
    await expect(page.locator('.agc-page-header h1')).toHaveText('AI 成员')
    const updatedPartnerCard = page.locator('.agc-role-card-wrap--grid', { hasText: '执行伙伴' })
    await expect(updatedPartnerCard).toContainText(partnerNote)

    // Deleting from the card has a confirmation and removes the member from storage.
    const deleteTargetCard = page.locator('.agc-role-card-wrap--grid', { hasText: '待删除成员' })
    await deleteTargetCard.getByRole('button', { name: '删除成员「待删除成员」', exact: true }).click()
    const deleteDialog = page.getByRole('dialog', { name: '删除 AI 成员？' })
    await expect(deleteDialog).toBeVisible()
    await expect(deleteDialog).toContainText('将删除成员「待删除成员」')
    await deleteDialog.getByRole('button', { name: '删除成员', exact: true }).click()
    await expect(deleteDialog).toBeHidden()
    await expect(deleteTargetCard).toHaveCount(0)
    await expect.poll(async () => (await listAgents()).map((agent) => agent.name)).toEqual([
      '角色卡研究员',
      '执行伙伴'
    ])

    // The minimum supported app window is 1120px wide; the card grid must stay readable.
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]
      window.setSize(1120, 720)
    })
    await page.waitForFunction(() => window.innerWidth <= 1180)
    await page.waitForTimeout(300)
    await expect(page.locator('.agc-card-grid--members')).toBeVisible()
    const columnCount = await page
      .locator('.agc-card-grid--members')
      .evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').filter(Boolean).length)
    expect(columnCount).toBe(1)
    const cardBoxes = await page.locator('.agc-role-card-wrap--grid').evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect()
        return { x: Math.round(rect.x), y: Math.round(rect.y) }
      })
    )
    expect(cardBoxes).toHaveLength(2)
    expect(cardBoxes[0].x).toBe(cardBoxes[1].x)
    expect(cardBoxes[1].y).toBeGreaterThan(cardBoxes[0].y)
    await expect(page.locator('.agc-toast')).toHaveCount(0, { timeout: 12_000 })
    await page.screenshot({
      path: join(screenshots, 'e2e-role-cards-narrow.png'),
      timeout: 20_000,
      animations: 'disabled'
    })
  } finally {
    if (app) await app.close().catch(() => undefined)
    await mock.close()
    rmSync(runtimeDir, { recursive: true, force: true })
  }
})
