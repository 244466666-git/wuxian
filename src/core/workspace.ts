import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { formatError } from './util'

const PROTECTED_SEGMENTS = new Set(['.ai-group'])
const SKIPPED_DIRECTORIES = new Set(['.git', 'node_modules', '.ai-group', 'dist', 'out', '.cache'])
const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.pdf',
  '.zip',
  '.gz',
  '.7z',
  '.exe',
  '.dll',
  '.mp4',
  '.mp3',
  '.woff',
  '.woff2',
  '.ttf'
])

export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkspaceError'
  }
}

export interface ResolvedWorkspacePath {
  absolute: string
  relative: string
}

export interface CommandResult {
  output: string
  exitCode: number | null
  timedOut: boolean
  aborted: boolean
}

/**
 * Pick the command interpreter for the current desktop platform.
 *
 * Windows keeps using PowerShell with a UTF-8 output preamble. macOS and Linux
 * run the command through a login POSIX shell (`bash` when available, otherwise
 * `/bin/sh`) so that the user's PATH (Homebrew, nvm, ...) is visible even when
 * the app was started from Finder or a desktop launcher.
 */
export function buildShellInvocation(
  command: string,
  platform: NodeJS.Platform = process.platform
): { file: string; args: string[] } {
  if (platform === 'win32') {
    const wrapped = `$OutputEncoding = [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command}`
    return {
      file: 'powershell.exe',
      args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', wrapped]
    }
  }
  const useBash = platform === 'darwin' || existsSync('/bin/bash')
  return {
    file: useBash ? '/bin/bash' : '/bin/sh',
    args: ['-lc', command]
  }
}

function normalizeForCompare(value: string): string {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(normalizeForCompare(parent), normalizeForCompare(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function hasBinaryBytes(buffer: Buffer): boolean {
  const length = Math.min(buffer.length, 8192)
  for (let index = 0; index < length; index += 1) {
    if (buffer[index] === 0) return true
  }
  return false
}

export class Workspace {
  readonly root: string
  private readonly realRoot: string

  constructor(root: string) {
    this.root = resolve(root)
    if (!existsSync(this.root)) mkdirSync(this.root, { recursive: true })
    if (!statSync(this.root).isDirectory()) throw new WorkspaceError('群工作区不是一个文件夹。')
    this.realRoot = realpathSync.native(this.root)
  }

  /**
   * Resolve a model-supplied workspace-relative path while preventing escapes
   * through `..`, absolute paths, symlinks, or Windows junctions.
   */
  resolvePath(input: string, options: { forWrite?: boolean; allowRoot?: boolean } = {}): ResolvedWorkspacePath {
    if (input.includes('\0')) throw new WorkspaceError('路径包含非法字符。')
    const raw = input.trim() === '' ? '.' : input.trim()
    const absoluteInput = isAbsolute(raw) ? resolve(raw) : resolve(this.root, raw)
    const realRoot = this.realRoot
    let resolvedExisting: string | null = null
    if (existsSync(absoluteInput)) {
      resolvedExisting = realpathSync.native(absoluteInput)
    } else {
      let ancestor = absoluteInput
      const tail: string[] = []
      while (!existsSync(ancestor)) {
        const parent = dirname(ancestor)
        if (parent === ancestor) break
        tail.unshift(relative(parent, ancestor))
        ancestor = parent
      }
      if (!existsSync(ancestor)) throw new WorkspaceError('无法解析路径。')
      resolvedExisting = join(realpathSync.native(ancestor), ...tail)
    }
    if (!isInside(realRoot, resolvedExisting)) {
      throw new WorkspaceError('路径越过了群工作区边界，已拒绝。')
    }
    const rel = relative(realRoot, resolvedExisting).split(sep).join('/')
    if (!options.allowRoot && rel === '') {
      throw new WorkspaceError('需要指定工作区内的文件路径。')
    }
    if (options.forWrite) {
      const segments = rel ? rel.split('/') : []
      if (segments.some((segment) => PROTECTED_SEGMENTS.has(segment))) {
        throw new WorkspaceError('.ai-group 是应用内部目录，不能从文件工具写入。')
      }
    }
    return { absolute: resolvedExisting, relative: rel }
  }

  displayPath(input: string): string {
    return this.resolvePath(input, { forWrite: true, allowRoot: true }).relative || '.'
  }

  list(inputPath = '.'): string {
    const resolved = this.resolvePath(inputPath, { allowRoot: true })
    if (existsSync(resolved.absolute) && !statSync(resolved.absolute).isDirectory()) {
      throw new WorkspaceError(`不是文件夹：${resolved.relative}`)
    }
    const lines: string[] = []
    lines.push(`工作区：${this.root}`)
    lines.push(`目录：${resolved.relative || '.'}`)
    let count = 0
    const maxLines = 220
    const walk = (directory: string, depth: number, prefix: string): void => {
      if (depth > 2 || count >= maxLines) return
      let entries
      try {
        entries = readdirSync(directory, { withFileTypes: true })
      } catch (error) {
        lines.push(`${prefix}[无法读取：${formatError(error)}]`)
        return
      }
      entries.sort((left, right) => {
        if (left.isDirectory() !== right.isDirectory()) return left.isDirectory() ? -1 : 1
        return left.name.localeCompare(right.name)
      })
      for (const entry of entries) {
        if (count >= maxLines) {
          lines.push(`${prefix}… 已截断`)
          return
        }
        if (entry.isSymbolicLink()) {
          lines.push(`${prefix}${entry.name} -> [符号链接，已跳过]`)
          continue
        }
        if (entry.isDirectory()) {
          if (SKIPPED_DIRECTORIES.has(entry.name) && directory !== resolved.absolute) continue
          lines.push(`${prefix}${entry.name}/`)
          count += 1
          if (depth < 2) walk(join(directory, entry.name), depth + 1, `${prefix}  `)
        } else if (entry.isFile()) {
          let size = 0
          try {
            size = statSync(join(directory, entry.name)).size
          } catch {
            // ignore
          }
          lines.push(`${prefix}${entry.name} (${formatBytes(size)})`)
          count += 1
        }
      }
    }
    walk(resolved.absolute, 0, '')
    return lines.join('\n')
  }

  read(inputPath: string, startLine?: number, endLine?: number): string {
    const resolved = this.resolvePath(inputPath)
    if (!existsSync(resolved.absolute)) throw new WorkspaceError(`文件不存在：${resolved.relative}`)
    const stat = statSync(resolved.absolute)
    if (!stat.isFile()) throw new WorkspaceError(`不是文件：${resolved.relative}`)
    if (stat.size > 700_000) {
      throw new WorkspaceError(`文件过大（${formatBytes(stat.size)}），请用搜索或分段查看。`)
    }
    const buffer = readFileSync(resolved.absolute)
    if (BINARY_EXTENSIONS.has(extname(resolved.absolute).toLowerCase()) || hasBinaryBytes(buffer)) {
      throw new WorkspaceError('这是二进制文件，文本读取工具无法查看。')
    }
    const text = buffer.toString('utf8')
    const lines = text.split(/\r?\n/)
    const total = lines.length
    const from = Math.max(1, Math.min(total, startLine ?? 1))
    const to = Math.max(from, Math.min(total, endLine ?? Math.min(total, from + 399)))
    const width = String(to).length
    const numbered = lines
      .slice(from - 1, to)
      .map((line, index) => `${String(from + index).padStart(width, ' ')} | ${line}`)
      .join('\n')
    return `文件：${resolved.relative}（第 ${from}-${to} 行，共 ${total} 行）\n${numbered}`
  }

  readForSnapshot(inputPath: string): { resolved: ResolvedWorkspacePath; existed: boolean; text: string | null } {
    const resolved = this.resolvePath(inputPath, { forWrite: true })
    if (!existsSync(resolved.absolute)) return { resolved, existed: false, text: null }
    const stat = statSync(resolved.absolute)
    if (!stat.isFile()) throw new WorkspaceError(`目标不是文件：${resolved.relative}`)
    if (stat.size > 2_000_000) throw new WorkspaceError('文件超过 2 MB，为避免破坏性修改，已拒绝自动编辑。')
    const buffer = readFileSync(resolved.absolute)
    if (hasBinaryBytes(buffer)) throw new WorkspaceError('不能通过文本工具修改二进制文件。')
    return { resolved, existed: true, text: buffer.toString('utf8') }
  }

  write(inputPath: string, content: string): ResolvedWorkspacePath {
    const resolved = this.resolvePath(inputPath, { forWrite: true })
    if (content.length > 1_500_000) throw new WorkspaceError('写入内容超过 1.5 MB 限制。')
    mkdirSync(dirname(resolved.absolute), { recursive: true })
    if (existsSync(resolved.absolute) && statSync(resolved.absolute).isDirectory()) {
      throw new WorkspaceError(`目标是文件夹：${resolved.relative}`)
    }
    writeFileSync(resolved.absolute, content, 'utf8')
    return resolved
  }

  edit(inputPath: string, oldText: string, newText: string): ResolvedWorkspacePath {
    const resolved = this.resolvePath(inputPath, { forWrite: true })
    if (!existsSync(resolved.absolute)) throw new WorkspaceError(`文件不存在：${resolved.relative}`)
    const stat = statSync(resolved.absolute)
    if (!stat.isFile()) throw new WorkspaceError(`不是文件：${resolved.relative}`)
    if (stat.size > 1_500_000) throw new WorkspaceError('文件超过 1.5 MB，已拒绝文本替换。')
    const buffer = readFileSync(resolved.absolute)
    if (hasBinaryBytes(buffer)) throw new WorkspaceError('不能通过文本工具修改二进制文件。')
    const current = buffer.toString('utf8')
    if (!oldText) throw new WorkspaceError('oldText 不能为空。')
    const first = current.indexOf(oldText)
    if (first === -1) throw new WorkspaceError('没有找到要替换的旧文本。请先读取文件确认原文。')
    const last = current.lastIndexOf(oldText)
    if (first !== last) {
      throw new WorkspaceError('旧文本在文件中出现多次，请提供更长的上下文以保证替换唯一。')
    }
    writeFileSync(resolved.absolute, current.slice(0, first) + newText + current.slice(first + oldText.length), 'utf8')
    return resolved
  }

  search(query: string, inputPath = '.'): string {
    if (!query) throw new WorkspaceError('搜索词不能为空。')
    const resolved = this.resolvePath(inputPath, { allowRoot: true })
    if (!existsSync(resolved.absolute)) throw new WorkspaceError(`路径不存在：${resolved.relative}`)
    const needle = query.toLowerCase()
    const hits: string[] = []
    let scannedFiles = 0
    let scannedBytes = 0
    const maxHits = 80
    const maxFiles = 2500
    const maxBytes = 30_000_000
    const scanFile = (absolute: string, display: string): void => {
      if (hits.length >= maxHits || scannedFiles >= maxFiles || scannedBytes >= maxBytes) return
      let stat
      try {
        stat = statSync(absolute)
      } catch {
        return
      }
      if (!stat.isFile() || stat.size > 600_000) return
      const ext = extname(absolute).toLowerCase()
      if (BINARY_EXTENSIONS.has(ext)) return
      let buffer: Buffer
      try {
        buffer = readFileSync(absolute)
      } catch {
        return
      }
      if (hasBinaryBytes(buffer)) return
      scannedFiles += 1
      scannedBytes += buffer.length
      const lines = buffer.toString('utf8').split(/\r?\n/)
      for (let index = 0; index < lines.length; index += 1) {
        if (lines[index].toLowerCase().includes(needle)) {
          hits.push(`${display}:${index + 1}: ${lines[index].trim().slice(0, 260)}`)
          if (hits.length >= maxHits) return
        }
      }
    }
    const walk = (absolute: string, display: string): void => {
      if (hits.length >= maxHits || scannedFiles >= maxFiles || scannedBytes >= maxBytes) return
      let stat
      try {
        stat = statSync(absolute)
      } catch {
        return
      }
      if (stat.isFile()) {
        scanFile(absolute, display)
        return
      }
      if (!stat.isDirectory()) return
      let entries
      try {
        entries = readdirSync(absolute, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (hits.length >= maxHits) return
        if (entry.isSymbolicLink()) continue
        const next = join(absolute, entry.name)
        const nextDisplay = display ? `${display}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          if (SKIPPED_DIRECTORIES.has(entry.name)) continue
          walk(next, nextDisplay)
        } else if (entry.isFile()) {
          scanFile(next, nextDisplay)
        }
      }
    }
    walk(resolved.absolute, resolved.relative)
    if (hits.length === 0) return `没有找到包含「${query}」的文本。`
    const notes: string[] = []
    if (hits.length >= maxHits) notes.push('结果已截断，可缩小路径或使用更精确的关键词。')
    if (scannedFiles >= maxFiles) notes.push('达到扫描文件数上限。')
    if (scannedBytes >= maxBytes) notes.push('达到扫描数据量上限。')
    return [...hits, ...(notes.length ? ['', ...notes] : [])].join('\n')
  }

  readFileRelative(relativePath: string): string {
    const resolved = this.resolvePath(relativePath)
    return readFileSync(resolved.absolute, 'utf8')
  }

  writeTextAt(absolute: string, content: string): void {
    writeFileSync(absolute, content, 'utf8')
  }

  deleteAt(absolute: string): void {
    if (existsSync(absolute)) unlinkSync(absolute)
  }

  runCommand(command: string, inputCwd?: string, signal?: AbortSignal): Promise<CommandResult> {
    return new Promise((resolvePromise) => {
      let cwd = this.root
      try {
        if (inputCwd) cwd = this.resolvePath(inputCwd, { allowRoot: true }).absolute
      } catch (error) {
        resolvePromise({ output: formatError(error), exitCode: 1, timedOut: false, aborted: false })
        return
      }
      if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
        resolvePromise({ output: '命令的工作目录不是文件夹。', exitCode: 1, timedOut: false, aborted: false })
        return
      }
      const env: NodeJS.ProcessEnv = { ...process.env }
      for (const key of Object.keys(env)) {
        if (/(_API_KEY|_SECRET|_TOKEN|PASSWORD|CREDENTIAL)/i.test(key)) delete env[key]
      }
      env.PYTHONIOENCODING = 'utf-8'
      const isWindows = process.platform === 'win32'
      const invocation = buildShellInvocation(command)
      const child = spawn(invocation.file, invocation.args, {
        cwd,
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        // POSIX: own process group so a timeout or abort can terminate the shell's children too.
        detached: !isWindows
      })
      let stdout = ''
      let stderr = ''
      let timedOut = false
      let aborted = false
      let finished = false
      let forceKillTimer: NodeJS.Timeout | undefined
      const onAbort = (): void => {
        aborted = true
        killTree()
      }
      const maxOutput = 40_000
      const finish = (exitCode: number | null, extra = ''): void => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        if (forceKillTimer) clearTimeout(forceKillTimer)
        signal?.removeEventListener('abort', onAbort)
        let output = `${stdout}${stderr}${extra}`.trim()
        if (!output) output = '(命令没有输出)'
        if (output.length > maxOutput) output = `${output.slice(0, maxOutput)}\n… 输出已截断`
        resolvePromise({ output: `退出码：${exitCode ?? '无'}\n${output}`, exitCode, timedOut, aborted })
      }
      const killTree = (): void => {
        if (!child.pid) return
        if (isWindows) {
          try {
            const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
              windowsHide: true,
              stdio: 'ignore'
            })
            killer.on('error', () => {
              try {
                child.kill()
              } catch {
                // ignore
              }
            })
          } catch {
            try {
              child.kill()
            } catch {
              // ignore
            }
          }
          return
        }
        // Negative PID targets every process in the group created by `detached: true`.
        const killGroup = (signal: NodeJS.Signals): void => {
          if (!child.pid) return
          try {
            process.kill(-child.pid, signal)
          } catch {
            try {
              child.kill(signal)
            } catch {
              // The process may already have exited.
            }
          }
        }
        killGroup('SIGTERM')
        if (!forceKillTimer) {
          forceKillTimer = setTimeout(() => killGroup('SIGKILL'), 3000)
          forceKillTimer.unref?.()
        }
      }
      const timer = setTimeout(() => {
        timedOut = true
        killTree()
      }, 120_000)
      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < maxOutput + 1000) stdout += chunk.toString('utf8')
      })
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < maxOutput + 1000) stderr += chunk.toString('utf8')
      })
      child.on('error', (error) => {
        finish(null, `命令启动失败：${formatError(error)}`)
      })
      child.on('close', (code) => {
        if (timedOut) finish(code, '命令超过 120 秒，已终止。')
        else if (aborted) finish(code, '命令已中止。')
        else finish(code)
      })
      if (signal) {
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort, { once: true })
      }
    })
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
