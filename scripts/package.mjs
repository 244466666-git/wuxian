import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = process.cwd()
const mode = process.argv[2] ?? 'nsis'
const builderArgsByMode = {
  nsis: ['--win', 'nsis'],
  dir: ['--win', '--dir'],
  linux: ['--linux'],
  'linux:dir': ['--linux', '--dir'],
  mac: ['--mac'],
  'mac:dir': ['--mac', '--dir']
}
const builderArgs = builderArgsByMode[mode]
if (!builderArgs) {
  console.error(`未知的打包目标：${mode}。可用：${Object.keys(builderArgsByMode).join(', ')}`)
  process.exit(1)
}
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' })
  if (result.error) {
    console.error(result.error.message)
    process.exit(1)
  }
  if (result.status !== 0) process.exit(result.status ?? 1)
}

const electronVite = join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
const electronBuilder = join(root, 'node_modules', 'electron-builder', 'cli.js')
const asciiPath = !/[^\x00-\x7F]/.test(root)
const buildOutput = asciiPath ? join(root, 'dist') : join(tmpdir(), 'ai-group-chat-dist')

run([electronVite, 'build'])

if (!asciiPath) {
  rmSync(buildOutput, { recursive: true, force: true })
  mkdirSync(buildOutput, { recursive: true })
}

run([
  electronBuilder,
  ...builderArgs,
  // 只在本机/CI 生成安装包，不交给 electron-builder 自动发布；发布由工作流里的 gh 明确完成。
  // 也避免它在 CI 中隐式开启发布流程，导致缺少 GH_TOKEN 时打包失败。
  '--publish', 'never',
  ...(asciiPath ? [] : [`--config.directories.output=${buildOutput}`])
])

if (!asciiPath) {
  const target = join(root, 'dist')
  mkdirSync(target, { recursive: true })
  for (const name of readdirSync(buildOutput)) {
    const source = join(buildOutput, name)
    if (!existsSync(source)) continue
    cpSync(source, join(target, name), { recursive: true, force: true })
  }
  console.log(`\n构建产物已复制到 ${target}`)
}
