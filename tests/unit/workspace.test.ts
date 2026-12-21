import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildShellInvocation, Workspace, WorkspaceError } from '../../src/core/workspace'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
})

function setup(): { root: string; outside: string; workspace: Workspace } {
  const base = mkdtempSync(join(tmpdir(), 'agc-workspace-'))
  cleanups.push(() => rmSync(base, { recursive: true, force: true }))
  const root = join(base, 'root')
  const outside = join(base, 'outside')
  mkdirSync(root, { recursive: true })
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(outside, 'secret.txt'), 'hidden')
  return { root, outside, workspace: new Workspace(root) }
}

describe('Platform shell invocation', () => {
  it('uses PowerShell with a UTF-8 preamble on Windows', () => {
    const invocation = buildShellInvocation('Get-ChildItem', 'win32')
    expect(invocation.file).toBe('powershell.exe')
    expect(invocation.args).toContain('-NoLogo')
    expect(invocation.args).toContain('-NoProfile')
    expect(invocation.args).toContain('-Command')
    const payload = invocation.args[invocation.args.length - 1]
    expect(payload).toContain('UTF8')
    expect(payload.endsWith('Get-ChildItem')).toBe(true)
  })

  it('uses a login POSIX shell on Linux and macOS', () => {
    for (const platform of ['linux', 'darwin'] as const) {
      const invocation = buildShellInvocation('echo hi && ls', platform)
      expect(invocation.file).toMatch(/^\/bin\/(bash|sh)$/)
      expect(invocation.args).toEqual(['-lc', 'echo hi && ls'])
    }
    expect(buildShellInvocation('echo hi', 'darwin').file).toBe('/bin/bash')
  })
})

describe('Workspace path guard', () => {
  it('reads, writes and edits files inside the workspace', () => {
    const { root, workspace } = setup()
    workspace.write('notes/hello.txt', 'hello world\n')
    expect(readFileSync(join(root, 'notes', 'hello.txt'), 'utf8')).toBe('hello world\n')
    expect(workspace.read('notes/hello.txt')).toContain('hello world')
    workspace.edit('notes/hello.txt', 'world', 'there')
    expect(readFileSync(join(root, 'notes', 'hello.txt'), 'utf8')).toBe('hello there\n')
  })

  it('rejects parent traversal and absolute paths outside the workspace', () => {
    const { workspace } = setup()
    expect(() => workspace.resolvePath('../outside/secret.txt')).toThrow(WorkspaceError)
    expect(() => workspace.resolvePath('sub/../../outside/secret.txt')).toThrow(WorkspaceError)
    expect(() => workspace.resolvePath(resolve(workspace.root, '..', 'outside', 'secret.txt'))).toThrow(
      WorkspaceError
    )
    expect(() => workspace.read('/etc/passwd')).toThrow(WorkspaceError)
  })

  it('rejects a junction or symlink that escapes the workspace', () => {
    const { root, outside, workspace } = setup()
    const link = join(root, 'escape')
    let linked = false
    try {
      symlinkSync(outside, link, 'junction')
      linked = true
    } catch {
      // Creating junctions can be denied by some Windows policies; path tests above still cover traversal.
    }
    if (linked) {
      expect(() => workspace.resolvePath('escape/secret.txt')).toThrow(WorkspaceError)
    }
  })

  it('rejects writing into the app-managed .ai-group folder but allows reading inbox files', () => {
    const { root, workspace } = setup()
    expect(() => workspace.write('.ai-group/inbox/x.txt', 'x')).toThrow(WorkspaceError)
    mkdirSync(join(root, '.ai-group', 'inbox'), { recursive: true })
    writeFileSync(join(root, '.ai-group', 'inbox', 'allowed.txt'), 'read-only attachment')
    expect(workspace.read('.ai-group/inbox/allowed.txt')).toContain('read-only attachment')
    expect(() => workspace.resolvePath('.ai-group/inbox/another.txt', { forWrite: true })).toThrow(WorkspaceError)
  })

  it('refuses ambiguous edit replacements', () => {
    const { workspace } = setup()
    workspace.write('notes.txt', 'same same once')
    expect(() => workspace.edit('notes.txt', 'same', 'changed')).toThrow(/多次/)
    workspace.edit('notes.txt', 'once', 'twice')
    expect(workspace.read('notes.txt')).toContain('same same twice')
  })

  it('enforces the write size limit and rejects binary reads', () => {
    const { root, workspace } = setup()
    writeFileSync(join(root, 'binary.dat'), Buffer.from([0, 1, 2, 3, 0]))
    expect(() => workspace.read('binary.dat')).toThrow(/二进制/)
    expect(() => workspace.write('huge.txt', 'x'.repeat(1_600_000))).toThrow(/1.5 MB/)
    expect(existsSync(join(root, 'huge.txt'))).toBe(false)
  })

  it('runs commands in the workspace and reports exit codes', async () => {
    const { root, workspace } = setup()
    const isWindows = process.platform === 'win32'
    const ok = await workspace.runCommand(
      isWindows ? 'Write-Output "hello from pwsh"; (Get-Location).Path' : 'printf "hello from sh\\n"; pwd'
    )
    expect(ok.exitCode).toBe(0)
    expect(ok.output).toMatch(/hello from (pwsh|sh)/)
    const reportedPath = ok.output.trim().split(/\r?\n/).pop() ?? ''
    expect(realpathSync(reportedPath)).toBe(realpathSync(root))

    const failed = await workspace.runCommand('exit 7')
    expect(failed.exitCode).toBe(7)
  }, 30_000)

  it.skipIf(process.platform === 'win32')(
    'aborts a POSIX command and terminates its child processes',
    async () => {
      const { workspace } = setup()
      const controller = new AbortController()
      const startedAt = Date.now()
      const pending = workspace.runCommand('sleep 30 & wait', undefined, controller.signal)
      setTimeout(() => controller.abort(), 400)
      const result = await pending
      expect(result.aborted).toBe(true)
      expect(Date.now() - startedAt).toBeLessThan(15_000)
    },
    20_000
  )
})
