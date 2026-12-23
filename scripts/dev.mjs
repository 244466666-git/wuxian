import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { ensureElectronExecutable } from './electron-runtime.mjs'

const root = process.cwd()
const mode = process.argv[2] === 'preview' ? 'preview' : 'dev'
const extraArgs = process.argv.slice(3)
let electronExecutable
try {
  electronExecutable = ensureElectronExecutable(root)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}

const env = { ...process.env, ELECTRON_EXEC_PATH: electronExecutable }
delete env.ELECTRON_RUN_AS_NODE

const cli = join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
const child = spawn(process.execPath, [cli, mode, ...extraArgs], {
  cwd: root,
  env,
  stdio: 'inherit'
})
child.on('exit', (code) => {
  process.exit(code ?? 0)
})
