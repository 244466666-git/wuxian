import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Some Windows Electron builds crash when their executable lives below a path
 * containing non-ASCII characters (for example an OneDrive folder named
 * "文档"). Development and tests therefore use an ASCII-only cached copy of the
 * same Electron runtime whenever the project path is not ASCII. Packaged builds
 * are installed under an ASCII product directory.
 */
export function ensureElectronExecutable(root) {
  const packagePath = join(root, 'node_modules', 'electron', 'package.json')
  if (!existsSync(packagePath)) {
    throw new Error('Electron 还没有安装。请先在项目目录执行依赖安装。')
  }
  const version = JSON.parse(readFileSync(packagePath, 'utf8')).version
  const executableName =
    process.platform === 'win32'
      ? 'electron.exe'
      : process.platform === 'darwin'
        ? 'Electron.app/Contents/MacOS/Electron'
        : 'electron'
  const dist = join(root, 'node_modules', 'electron', 'dist')
  const direct = join(dist, executableName)
  if (!/[^\x00-\x7F]/.test(root) && existsSync(direct)) return direct
  if (!existsSync(direct)) {
    throw new Error(
      'Electron 运行时尚未下载。请在项目目录执行：node node_modules/electron/install.js（必要时设置 ELECTRON_MIRROR）。'
    )
  }
  const cacheRoot = join(tmpdir(), `ai-group-chat-electron-${version}`)
  const cached = join(cacheRoot, executableName)
  if (!existsSync(cached)) {
    mkdirSync(cacheRoot, { recursive: true })
    cpSync(dist, cacheRoot, { recursive: true, force: true })
  }
  return cached
}
