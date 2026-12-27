import { join, resolve } from 'node:path'
import { app, BrowserWindow, dialog, Menu, shell } from 'electron'
import { AppEngine } from '../core/engine'
import { Store } from '../core/store'
import { IPC } from '../shared/ipc'
import type { AppInfo, EngineEvent } from '../shared/types'
import { registerIpc } from './ipc'
import { createSecretCodec } from './secrets'

let engine: AppEngine | null = null
let store: Store | null = null
let allowClose = false

const testUserData = process.env.AI_GROUP_CHAT_USER_DATA
if (testUserData) {
  app.setPath('userData', resolve(testUserData))
}

function broadcast(event: EngineEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(IPC.engineEvent, event)
  }
}

function createWindow(appInfo: AppInfo): BrowserWindow {
  const window = new BrowserWindow({
    width: 1460,
    height: 940,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#111315',
    title: '无限',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (url === window.webContents.getURL()) return
    event.preventDefault()
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
  })
  window.on('close', (event) => {
    if (allowClose || !engine) return
    if (!engine.hasInFlightActivity()) return
    const overview = engine.taskOverview()
    const running = overview.workItems.filter(
      (item) => item.status === 'active' || item.status === 'finalizing'
    ).length
    const answer = dialog.showMessageBoxSync(window, {
      type: 'warning',
      title: '还有任务在运行',
      message: '现在退出会中断正在执行的任务。',
      detail: `${running > 0 ? `有 ${running} 个工作项正在执行。` : '主控正在思考。'}重启后，被中断的工作项会标记为“需处理”，你可以重试。`,
      buttons: ['继续运行', '仍然退出'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    if (answer === 1) {
      allowClose = true
      window.close()
    } else {
      event.preventDefault()
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  }
  return window
}

function initialize(): void {
  const dataPath = app.getPath('userData')
  const defaultWorkspaceRoot =
    process.env.AI_GROUP_CHAT_WORKSPACE_ROOT || join(app.getPath('documents'), '无限')
  store = new Store(join(dataPath, 'data', 'ai-group-chat.sqlite'))
  engine = new AppEngine({
    store,
    secrets: createSecretCodec(),
    defaultWorkspaceRoot,
    emit: broadcast
  })
  const appInfo: AppInfo = {
    version: app.getVersion(),
    dataPath,
    platform: process.platform,
    defaultWorkspaceRoot
  }
  registerIpc(engine, appInfo)
  engine.recover()
  createWindow(appInfo)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(appInfo)
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const existing = BrowserWindow.getAllWindows()[0]
    if (existing) {
      if (existing.isMinimized()) existing.restore()
      existing.show()
      existing.focus()
    }
  })

  void app.whenReady().then(() => {
    try {
      Menu.setApplicationMenu(null)
      initialize()
    } catch (error) {
      dialog.showErrorBox(
        '无限启动失败',
        error instanceof Error ? `${error.message}\n\n${error.stack ?? ''}` : String(error)
      )
      app.quit()
    }
  })

  app.on('before-quit', () => {
    engine?.shutdown()
  })

  app.on('will-quit', () => {
    try {
      store?.close()
    } catch {
      // Ignore shutdown errors.
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
