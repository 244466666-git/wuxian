const CLAUDE_DEFAULT_CONTEXT = 200_000
const CLAUDE_LONG_CONTEXT = 1_000_000

export function autoContextWindow(modelId: string): number | null {
  const id = modelId.trim().toLowerCase()
  if (!id) return null
  if (id.includes('claude')) {
    if (id.includes('1m') || /(?:sonnet|opus)[-_ ]?(?:4[._-]?[678]|5)(?!\d)|fable[-_ ]?5/.test(id)) {
      return CLAUDE_LONG_CONTEXT
    }
    return CLAUDE_DEFAULT_CONTEXT
  }
  if (/gemini[-_ ]?(?:2\.5|3)/.test(id)) return 1_048_576
  if (id.includes('deepseek')) return 131_072
  if (id.includes('gpt-4.1')) return 1_047_576
  if (id.includes('gpt-4o')) return 128_000
  return null
}

export function resolveContextWindow(modelId: string, override?: number | null): number | null {
  if (typeof override === 'number' && Number.isFinite(override) && override > 0) return Math.floor(override)
  return autoContextWindow(modelId)
}

export function contextUsagePercent(
  tokens: number,
  contextWindow: number
): { usedPercent: number; remainingPercent: number } | null {
  if (!Number.isFinite(tokens) || tokens < 0 || !Number.isFinite(contextWindow) || contextWindow <= 0) {
    return null
  }
  const usedPercent = Math.round((tokens / contextWindow) * 1000) / 10
  return {
    usedPercent,
    remainingPercent: Math.max(0, Math.round((100 - usedPercent) * 10) / 10)
  }
}
