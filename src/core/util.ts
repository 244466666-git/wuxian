import { createHash, randomUUID } from 'node:crypto'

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

export function nowIso(): string {
  return new Date().toISOString()
}

export function newId(prefix?: string): string {
  const id = randomUUID()
  return prefix ? `${prefix}_${id}` : id
}

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

export function truncateText(value: string, max: number): string {
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1))}…`
}

export function titleFromMessage(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  if (!oneLine) return '新的工作项'
  return truncateText(oneLine, 34)
}

export function formatError(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

export function hashText(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function normalizeColor(value: string | null | undefined, seed: string): string {
  if (value && /^#[0-9a-fA-F]{6}$/.test(value)) return value
  let hash = 0
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
