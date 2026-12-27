import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Electron on this Windows image crashes when the executable lives below a path
 * containing non-ASCII characters. Keep the project in its real location and
 * execute the same Electron runtime from an ASCII-only temp directory when
 * needed. Normal ASCII installations simply use their own runtime.
 */
export function electronExecutable(root: string): string {
  const packageJson = JSON.parse(
    readFileSync(join(root, 'node_modules', 'electron', 'package.json'), 'utf8')
  ) as { version: string }
  const executableName =
    process.platform === 'win32'
      ? 'electron.exe'
      : process.platform === 'darwin'
        ? 'Electron.app/Contents/MacOS/Electron'
        : 'electron'
  const sourceDist = join(root, 'node_modules', 'electron', 'dist')
  const direct = join(sourceDist, executableName)
  if (!/[^\x00-\x7F]/.test(root) && existsSync(direct)) return direct
  const cacheRoot = join(tmpdir(), `ai-group-chat-electron-${packageJson.version}`)
  const cached = join(cacheRoot, executableName)
  if (!existsSync(cached)) {
    mkdirSync(cacheRoot, { recursive: true })
    cpSync(sourceDist, cacheRoot, { recursive: true, force: true })
  }
  return cached
}
