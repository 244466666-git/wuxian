import type {
  AssignmentStatus,
  EngineEvent,
  ProviderFlavor,
  StreamPhase,
  WorkItemStatus
} from '../../shared/types'

export const api = window.api

export type ThemePreference = 'dark' | 'light' | 'system'

export type LiveStream = Extract<EngineEvent, { type: 'stream' }>

export type AppView = 'groups' | 'tasks' | 'agents' | 'providers' | 'settings'

export function readStoredTheme(): ThemePreference {
  try {
    const stored = localStorage.getItem('agc-theme')
    if (stored === 'dark' || stored === 'light' || stored === 'system') return stored
  } catch {
    // Ignore storage failures in restricted renderer contexts.
  }
  return 'dark'
}

export function resolveTheme(theme: ThemePreference): 'dark' | 'light' {
  if (theme === 'system') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  }
  return theme
}

export function applyTheme(theme: ThemePreference): 'dark' | 'light' {
  const resolved = resolveTheme(theme)
  document.documentElement.dataset.theme = resolved
  document.documentElement.style.colorScheme = resolved
  return resolved
}

export const AVATAR_COLORS = [
  '#5B8CFF',
  '#8B6CEF',
  '#E06C9F',
  '#35A37A',
  '#D58B32',
  '#4AA8C9',
  '#C4644B',
  '#6B7F95'
]

export interface ProviderPreset {
  key: string
  label: string
  flavor: ProviderFlavor
  baseUrl: string
  modelHint: string
  description: string
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    key: 'deepseek',
    label: 'DeepSeek',
    flavor: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    modelHint: 'deepseek-chat',
    description: 'DeepSeek 官方 API，OpenAI 兼容'
  },
  {
    key: 'openai',
    label: 'OpenAI',
    flavor: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    modelHint: 'gpt-4.1',
    description: 'OpenAI 官方 API'
  },
  {
    key: 'anthropic',
    label: 'Anthropic',
    flavor: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    modelHint: 'claude-sonnet-4-5',
    description: 'Claude 系列'
  },
  {
    key: 'google',
    label: 'Google Gemini',
    flavor: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    modelHint: 'gemini-2.5-pro',
    description: 'Gemini 系列'
  },
  {
    key: 'openrouter',
    label: 'OpenRouter',
    flavor: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    modelHint: 'openai/gpt-4.1',
    description: '一个 Key 使用多家模型'
  },
  {
    key: 'ollama',
    label: 'Ollama 本地模型',
    flavor: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    modelHint: 'qwen3',
    description: '本机运行的开源模型，无需 API Key'
  },
  {
    key: 'custom',
    label: '自定义 OpenAI 兼容',
    flavor: 'openai',
    baseUrl: '',
    modelHint: '',
    description: '任意兼容 /chat/completions 的服务'
  }
]

export function flavorLabel(flavor: ProviderFlavor): string {
  if (flavor === 'openai') return 'OpenAI 兼容'
  if (flavor === 'anthropic') return 'Anthropic'
  return 'Google'
}

export function presetFor(flavor: ProviderFlavor, baseUrl: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find(
    (preset) => preset.flavor === flavor && preset.baseUrl.replace(/\/+$/, '') === baseUrl.replace(/\/+$/, '')
  )
}

export function getErrorMessage(error: unknown): string {
  let message = error instanceof Error ? error.message : String(error)
  message = message.replace(/^Error invoking remote method '[^']+':\s*/i, '')
  message = message.replace(/^Error:\s*/i, '')
  return message.trim() || '操作失败，请稍后再试。'
}

export function initials(name: string): string {
  const value = name.trim()
  if (!value) return 'AI'
  return value.slice(0, value.length > 2 ? 2 : value.length)
}

export function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

export function joinWorkspacePath(root: string, relative: string): string {
  const sep = root.includes('\\') ? '\\' : '/'
  return `${root.replace(/[\\/]+$/, '')}${sep}${relative.replace(/[\\/]+/g, sep).replace(/^[\\/]+/, '')}`
}

export function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (sameDay) {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) +
      ' ' +
      date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  }
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' })
}

export function formatFullTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-CN', { hour12: false })
}

export function workStatusLabel(status: WorkItemStatus): string {
  switch (status) {
    case 'awaiting_approval':
      return '等待确认'
    case 'active':
      return '执行中'
    case 'finalizing':
      return '汇总中'
    case 'completed':
      return '已完成'
    case 'needs_attention':
      return '需处理'
    case 'cancelled':
      return '已作废'
  }
}

export function assignmentStatusLabel(status: AssignmentStatus): string {
  switch (status) {
    case 'pending':
      return '待开始'
    case 'running':
      return '执行中'
    case 'awaiting_review':
      return '验收中'
    case 'rework':
      return '返工'
    case 'done':
      return '已完成'
    case 'blocked':
      return '需处理'
    case 'cancelled':
      return '已取消'
  }
}

export function assignmentTone(status: AssignmentStatus): 'neutral' | 'info' | 'warning' | 'success' | 'danger' {
  switch (status) {
    case 'done':
      return 'success'
    case 'running':
    case 'awaiting_review':
      return 'info'
    case 'pending':
    case 'rework':
      return 'warning'
    case 'blocked':
    case 'cancelled':
      return 'danger'
  }
}

export function workTone(status: WorkItemStatus): 'neutral' | 'info' | 'warning' | 'success' | 'danger' {
  switch (status) {
    case 'completed':
      return 'success'
    case 'active':
    case 'finalizing':
      return 'info'
    case 'awaiting_approval':
      return 'warning'
    case 'needs_attention':
      return 'danger'
    default:
      return 'neutral'
  }
}

export function phaseLabel(phase: StreamPhase): string {
  switch (phase) {
    case 'plan':
      return '主控正在拆解任务'
    case 'review':
      return '主控正在验收'
    case 'execute':
      return '正在执行'
    case 'summary':
      return '主控正在汇总'
    default:
      return '正在思考'
  }
}

export function modeLabel(mode: 'confirm' | 'auto'): string {
  return mode === 'confirm' ? '先确认计划' : '自动派工'
}

export function toolPolicyLabel(policy: 'conservative' | 'standard' | 'auto'): string {
  if (policy === 'conservative') return '保守：写文件/命令都确认'
  if (policy === 'auto') return '全自动：写文件/命令不确认'
  return '标准：写文件自动，命令确认'
}

export function toolPolicyShort(policy: 'conservative' | 'standard' | 'auto'): string {
  if (policy === 'conservative') return '保守'
  if (policy === 'auto') return '全自动'
  return '标准'
}

export function formatTokens(usage: { totalTokens?: number } | null): string {
  if (!usage?.totalTokens) return ''
  return `${usage.totalTokens.toLocaleString('zh-CN')} tokens`
}

export function themeLabel(theme: ThemePreference): string {
  if (theme === 'dark') return '深色'
  if (theme === 'light') return '浅色'
  return '跟随系统'
}
