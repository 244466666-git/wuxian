import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { _electron as electron, type ElectronApplication, type Locator, type Page } from 'playwright'
import { electronExecutable } from './helpers/electron-runtime'

const root = resolve(process.cwd())
const screenshots = join(root, 'screenshots')
const STORAGE_KEY = 'agc-workspace-layout-v1'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

interface LayoutMetrics {
  viewport: { width: number; height: number }
  pageOverflow: number
  layout: Box
  groupList: Box
  center: Box
  aside: Box
  info: Box
  work: Box
  members: Box
  verticalHandles: Box[]
  horizontalHandles: Box[]
}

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

async function measure(page: Page): Promise<LayoutMetrics> {
  return page.evaluate(() => {
    const toBox = (element: Element): Box => {
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    }
    const one = (selector: string): Box => {
      const element = document.querySelector(selector)
      if (!element) throw new Error(`Missing layout element: ${selector}`)
      return toBox(element)
    }
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      layout: one('.agc-chat-layout'),
      groupList: one('.agc-group-list'),
      center: one('.agc-chat-layout__center'),
      aside: one('.agc-group-aside'),
      info: one('.agc-aside-pane--info'),
      work: one('.agc-aside-pane--work'),
      members: one('.agc-aside-pane--members'),
      verticalHandles: Array.from(document.querySelectorAll('.agc-split-handle--vertical')).map(toBox),
      horizontalHandles: Array.from(document.querySelectorAll('.agc-split-handle--horizontal')).map(toBox)
    }
  })
}

async function dragBy(page: Page, locator: Locator, dx: number, dy: number): Promise<void> {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  const x = box!.x + box!.width / 2
  const y = box!.y + box!.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 8 })
  await page.mouse.up()
}

async function readStored(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null
  }, STORAGE_KEY)
}

function expectClose(actual: number, expected: number, tolerance = 1.1): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance)
}

test('workspace columns and aside panes resize independently and persist', async () => {
  test.setTimeout(300_000)
  mkdirSync(screenshots, { recursive: true })
  const runtimeDir = mkdtempSync(join(tmpdir(), 'agc-layout-'))
  const env = appEnv(runtimeDir)
  let app: ElectronApplication | undefined

  try {
    app = await launchApp(env)
    let page = await app.firstWindow()
    attachDiagnostics(page)
    await expect(page.locator('.agc-onboarding')).toBeVisible({ timeout: 30_000 })

    const windowSize = await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]
      if (!window) throw new Error('Missing main window')
      return window.getSize()
    })

    // Seed a group with two members through the same preload API the UI uses.
    // No model request is sent in this test, so no HTTP mock is needed.
    await page.evaluate(async () => {
      const api = (
        window as unknown as {
          api: {
            providers: {
              save: (input: Record<string, unknown>) => Promise<{ id: string }>
            }
            agents: {
              save: (input: Record<string, unknown>) => Promise<{ id: string }>
            }
            groups: {
              create: (input: Record<string, unknown>) => Promise<{ id: string }>
            }
          }
        }
      ).api
      const provider = await api.providers.save({
        name: 'Layout Models',
        flavor: 'openai',
        baseUrl: 'http://127.0.0.1:43123/v1',
        apiKey: 'sk-layout',
        modelIds: ['layout-master', 'layout-worker']
      })
      const master = await api.agents.save({
        name: '布局主控',
        role: '主控',
        persona: '负责检查布局结果并验收。',
        providerId: provider.id,
        model: 'layout-master',
        reasoningEffort: 'auto',
        contextWindow: 64000,
        avatarColor: '#5B8CFF'
      })
      const worker = await api.agents.save({
        name: '布局执行',
        role: '执行工程师',
        persona: '负责执行布局调整与检查。',
        providerId: provider.id,
        model: 'layout-worker',
        reasoningEffort: 'auto',
        contextWindow: 32000,
        avatarColor: '#8B6CEF'
      })
      await api.groups.create({
        name: '布局验收群',
        topic: '验证三栏宽度和右侧三块高度可以独立调整。',
        memberIds: [master.id, worker.id],
        masterMemberId: master.id,
        mode: 'confirm',
        toolPolicy: 'standard'
      })
    })

    await page.reload()
    await expect(page.locator('.agc-chat-header h2')).toHaveText('布局验收群', { timeout: 30_000 })
    await expect(page.locator('.agc-group-aside')).toBeVisible()
    await expect(page.locator('.agc-aside-heading h3')).toHaveText(['群信息', '最近任务', '成员'])
    await page.waitForTimeout(350)

    const separator = (name: string): Locator => page.getByRole('separator', { name })
    let leftHandle = separator('调整群聊列表宽度')
    let rightHandle = separator('调整群信息栏宽度')
    let infoHandle = separator('调整群信息高度')
    let workHandle = separator('调整当前工作高度')

    await expect(page.locator('[role="separator"]')).toHaveCount(4)
    await expect(leftHandle).toHaveAttribute('aria-orientation', 'vertical')
    await expect(leftHandle).toHaveAttribute('aria-valuemin', '220')
    await expect(leftHandle).toHaveAttribute('aria-valuemax', '420')
    await expect(rightHandle).toHaveAttribute('aria-orientation', 'vertical')
    await expect(rightHandle).toHaveAttribute('aria-valuemin', '240')
    await expect(rightHandle).toHaveAttribute('aria-valuemax', '460')
    await expect(infoHandle).toHaveAttribute('aria-orientation', 'horizontal')
    await expect(workHandle).toHaveAttribute('aria-orientation', 'horizontal')

    const initial = await measure(page)
    const list0 = Math.round(initial.groupList.width)
    const aside0 = Math.round(initial.aside.width)
    const center0 = Math.round(initial.center.width)
    const total0 = Math.round(initial.layout.width)
    expect(list0).toBe(292)
    expect(aside0).toBe(300)
    expect(initial.verticalHandles).toHaveLength(2)
    expect(initial.horizontalHandles).toHaveLength(2)
    for (const handle of initial.verticalHandles) {
      expect(handle.width).toBeCloseTo(8, 0)
    }
    for (const handle of initial.horizontalHandles) {
      expect(handle.height).toBeCloseTo(8, 0)
      expect(handle.width).toBeCloseTo(initial.aside.width - 24, 0)
    }
    expectClose(list0 + center0 + aside0 + 16, total0, 1.1)
    expect(initial.pageOverflow).toBeLessThanOrEqual(0)
    await expect(leftHandle).toHaveAttribute('aria-valuetext', `群聊列表宽度 ${list0} 像素`)

    const info0 = initial.info.height
    const work0 = initial.work.height
    const members0 = initial.members.height
    expect(Math.abs(info0 + work0 + members0 + 16 - initial.aside.height)).toBeLessThan(26)

    // Dragging the left divider changes only the group list and the center column.
    await dragBy(page, leftHandle, 40, 0)
    await expect
      .poll(async () => Math.round((await measure(page)).groupList.width))
      .toBe(list0 + 40)
    let current = await measure(page)
    expect(Math.round(current.aside.width)).toBe(aside0)
    expectClose(current.center.width, center0 - 40)
    expectClose(current.layout.width, total0)
    expect(await leftHandle.getAttribute('aria-valuenow')).toBe(String(list0 + 40))
    expect(await readStored(page)).toEqual({ version: 1, groupListWidth: list0 + 40 })

    // Dragging the right divider follows the pointer: moving it right widens
    // the center column and narrows the aside, without changing the group list.
    const boundaryBeforeRight = current.verticalHandles[1].x
    await dragBy(page, rightHandle, 30, 0)
    await expect
      .poll(async () => Math.round((await measure(page)).aside.width))
      .toBe(aside0 - 30)
    current = await measure(page)
    expect(Math.round(current.groupList.width)).toBe(list0 + 40)
    expectClose(current.center.width, center0 - 40 + 30)
    expectClose(current.layout.width, total0)
    expectClose(current.verticalHandles[1].x, boundaryBeforeRight + 30)
    expect(await rightHandle.getAttribute('aria-valuenow')).toBe(String(aside0 - 30))
    expect(await readStored(page)).toEqual({
      version: 1,
      groupListWidth: list0 + 40,
      asideWidth: aside0 - 30
    })

    // Dragging it back left widens the aside again and keeps the same size
    // invariants for the rest of the run.
    await dragBy(page, rightHandle, -80, 0)
    await expect
      .poll(async () => Math.round((await measure(page)).aside.width))
      .toBe(aside0 + 50)
    current = await measure(page)
    expect(Math.round(current.groupList.width)).toBe(list0 + 40)
    expectClose(current.center.width, center0 - 40 - 50)
    expectClose(current.layout.width, total0)
    expect(await rightHandle.getAttribute('aria-valuenow')).toBe(String(aside0 + 50))
    expect(await readStored(page)).toEqual({
      version: 1,
      groupListWidth: list0 + 40,
      asideWidth: aside0 + 50
    })

    // Keyboard resize supports regular/shift steps, Home and End, without
    // changing the other divider's width or the overall layout width.
    await leftHandle.focus()
    await page.keyboard.press('ArrowRight')
    await expect
      .poll(async () => Math.round((await measure(page)).groupList.width))
      .toBe(list0 + 56)
    await page.keyboard.press('Shift+ArrowRight')
    await expect
      .poll(async () => Math.round((await measure(page)).groupList.width))
      .toBe(list0 + 104)
    await page.keyboard.press('End')
    const maxLeft = Number(await leftHandle.getAttribute('aria-valuemax'))
    await expect
      .poll(async () => Math.round((await measure(page)).groupList.width))
      .toBe(maxLeft)
    await page.keyboard.press('Home')
    await expect
      .poll(async () => Math.round((await measure(page)).groupList.width))
      .toBe(220)
    current = await measure(page)
    expect(Math.round(current.aside.width)).toBe(aside0 + 50)
    expectClose(current.layout.width, total0)

    // Double-clicking resets only this divider to its default.
    await leftHandle.dblclick()
    await expect
      .poll(async () => Math.round((await measure(page)).groupList.width))
      .toBe(list0)
    current = await measure(page)
    expect(Math.round(current.aside.width)).toBe(aside0 + 50)
    expectClose(current.center.width, center0 - 50)
    expect((await readStored(page))?.groupListWidth).toBeUndefined()

    await dragBy(page, leftHandle, 40, 0)
    await expect
      .poll(async () => Math.round((await measure(page)).groupList.width))
      .toBe(list0 + 40)

    // Row resizing uses the same independent behavior and never touches a column.
    await dragBy(page, infoHandle, 0, 30)
    await expect
      .poll(async () => Math.round((await measure(page)).info.height))
      .toBe(Math.round(info0 + 30))
    current = await measure(page)
    expectClose(current.work.height, work0)
    expectClose(current.members.height, members0 - 30)
    expectClose(current.groupList.width, list0 + 40)
    expectClose(current.aside.width, aside0 + 50)
    expectClose(current.center.width, center0 - 90)
    expectClose(current.layout.width, total0)
    let stored = await readStored(page)
    expectClose(Number(stored?.asideInfoHeight), info0 + 30)

    await dragBy(page, workHandle, 0, 25)
    await expect
      .poll(async () => Math.round((await measure(page)).work.height))
      .toBe(Math.round(work0 + 25))
    current = await measure(page)
    expectClose(current.info.height, info0 + 30)
    expectClose(current.members.height, members0 - 55)
    expectClose(current.groupList.width, list0 + 40)
    expectClose(current.aside.width, aside0 + 50)
    expectClose(current.center.width, center0 - 90)
    stored = await readStored(page)
    expectClose(Number(stored?.asideWorkHeight), work0 + 25)

    await workHandle.focus()
    await page.keyboard.press('ArrowDown')
    await expect
      .poll(async () => Math.round((await measure(page)).work.height))
      .toBe(Math.round(work0 + 41))
    await page.keyboard.press('Shift+ArrowUp')
    await expect
      .poll(async () => Math.round((await measure(page)).work.height))
      .toBe(Math.round(work0 - 7))
    current = await measure(page)
    expectClose(current.info.height, info0 + 30)
    expectClose(current.groupList.width, list0 + 40)
    expectClose(current.aside.width, aside0 + 50)

    // Resetting the first row divider restores its default and leaves the second row alone.
    await infoHandle.dblclick()
    await expect
      .poll(async () => Math.round((await measure(page)).info.height))
      .toBe(Math.round(info0))
    current = await measure(page)
    expectClose(current.work.height, work0 - 7)
    expect((await readStored(page))?.asideInfoHeight).toBeUndefined()
    await workHandle.dblclick()
    await expect
      .poll(async () => Math.round((await measure(page)).work.height))
      .toBe(Math.round(work0))

    // Set final custom sizes for the persistence checks.
    await dragBy(page, infoHandle, 0, 40)
    await expect
      .poll(async () => Math.round((await measure(page)).info.height))
      .toBe(Math.round(info0 + 40))
    await dragBy(page, workHandle, 0, 20)
    await expect
      .poll(async () => Math.round((await measure(page)).work.height))
      .toBe(Math.round(work0 + 20))
    const custom = await measure(page)
    const storedCustom = await readStored(page)
    expect(storedCustom).toMatchObject({
      version: 1,
      groupListWidth: list0 + 40,
      asideWidth: aside0 + 50
    })
    expectClose(Number(storedCustom?.asideInfoHeight), custom.info.height)
    expectClose(Number(storedCustom?.asideWorkHeight), custom.work.height)

    const expectCustomLayout = async (): Promise<LayoutMetrics> => {
      // ChatPage remounts after returning from another page. Its ResizeObserver
      // reports the aside pane height after the first paint, so wait for the
      // saved row heights to settle before snapshotting all dimensions.
      await expect
        .poll(async () => Math.round((await measure(page)).info.height))
        .toBe(Math.round(custom.info.height))
      const metrics = await measure(page)
      expectClose(metrics.groupList.width, custom.groupList.width)
      expectClose(metrics.aside.width, custom.aside.width)
      expectClose(metrics.center.width, custom.center.width)
      expectClose(metrics.info.height, custom.info.height)
      expectClose(metrics.work.height, custom.work.height)
      expectClose(metrics.members.height, custom.members.height)
      return metrics
    }

    // Preferences survive navigating away from ChatPage and back.
    await page.locator('.agc-rail__item', { hasText: '成员' }).click()
    await expect(page.locator('.agc-page-header h1')).toHaveText('AI 成员')
    await page.locator('.agc-rail__item', { hasText: '群聊' }).click()
    await expect(page.locator('.agc-chat-header h2')).toHaveText('布局验收群')
    await expect(page.locator('.agc-group-aside')).toBeVisible()
    await expectCustomLayout()

    // Preferences survive refreshing the renderer.
    await page.reload()
    await expect(page.locator('.agc-chat-header h2')).toHaveText('布局验收群', { timeout: 30_000 })
    await expect(page.locator('.agc-group-aside')).toBeVisible()
    await page.waitForTimeout(350)
    await expectCustomLayout()
    await page.screenshot({
      path: join(screenshots, 'e2e-layout.png'),
      timeout: 20_000,
      animations: 'disabled'
    })

    // Preferences survive a full app restart using the same data directory.
    await app.close()
    app = await launchApp(env)
    page = await app.firstWindow()
    attachDiagnostics(page)
    await expect(page.locator('.agc-chat-header h2')).toHaveText('布局验收群', { timeout: 30_000 })
    await expect(page.locator('.agc-group-aside')).toBeVisible()
    await page.waitForTimeout(350)
    await expectCustomLayout()
    expect(await readStored(page)).toEqual(storedCustom)

    // Use the narrowest supported window to check the column priority and row minima.
    leftHandle = separator('调整群聊列表宽度')
    rightHandle = separator('调整群信息栏宽度')
    infoHandle = separator('调整群信息高度')
    workHandle = separator('调整当前工作高度')
    await infoHandle.focus()
    await page.keyboard.press('End')
    const infoMax = Number(await infoHandle.getAttribute('aria-valuemax'))
    await expect
      .poll(async () => Math.round((await measure(page)).info.height))
      .toBe(infoMax)
    const stressed = await measure(page)
    const stressedStored = await readStored(page)

    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]
      if (!window) throw new Error('Missing main window')
      window.setSize(1120, 720)
    })
    await page.waitForFunction(() => window.innerWidth <= 1180)
    await page.waitForTimeout(400)
    const narrow = await measure(page)
    expect(narrow.center.width).toBeGreaterThanOrEqual(419.5)
    expect(narrow.info.height).toBeGreaterThanOrEqual(119.5)
    expect(narrow.work.height).toBeGreaterThanOrEqual(109.5)
    expect(narrow.members.height).toBeGreaterThanOrEqual(159.5)
    expect(narrow.groupList.width).toBeGreaterThanOrEqual(219.5)
    expect(narrow.aside.width).toBeGreaterThanOrEqual(239.5)
    expect(narrow.groupList.width).toBeLessThan(stressed.groupList.width)
    expect(narrow.aside.width).toBeLessThan(stressed.aside.width)
    expect(narrow.pageOverflow).toBeLessThanOrEqual(0)
    expectClose(
      narrow.groupList.width + narrow.center.width + narrow.aside.width + 16,
      narrow.layout.width,
      1.1
    )
    expect(narrow.layout.width).toBeGreaterThan(0)
    expect(narrow.viewport.width).toBeLessThanOrEqual(1120)
    expect(await readStored(page)).toEqual(stressedStored)

    // Restoring the window restores the user's saved sizes rather than the shrunk display values.
    await app.evaluate(({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows()[0]
      if (!window) throw new Error('Missing main window')
      window.setSize(size.width, size.height)
    }, { width: windowSize[0], height: windowSize[1] })
    await page.waitForFunction(() => window.innerWidth > 1320)
    await page.waitForTimeout(400)
    const restored = await measure(page)
    expectClose(restored.groupList.width, stressed.groupList.width)
    expectClose(restored.aside.width, stressed.aside.width)
    expectClose(restored.info.height, stressed.info.height)
    expectClose(restored.work.height, stressed.work.height)
    expect(restored.pageOverflow).toBeLessThanOrEqual(0)
  } finally {
    if (app) await app.close().catch(() => undefined)
    rmSync(runtimeDir, { recursive: true, force: true })
  }
})
