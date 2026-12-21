import { describe, expect, it } from 'vitest'
import { autoContextWindow, contextUsagePercent, resolveContextWindow } from '../../src/shared/usage'

describe('context usage helpers', () => {
  it('recognizes common model families without a configured window', () => {
    expect(autoContextWindow('deepseek-flash')).toBe(131_072)
    expect(autoContextWindow('claude-sonnet-4-6')).toBe(1_000_000)
    expect(autoContextWindow('claude-sonnet-4-5')).toBe(200_000)
    expect(autoContextWindow('gemini-2.5-flash')).toBe(1_048_576)
    expect(autoContextWindow('gpt-4o')).toBe(128_000)
    expect(autoContextWindow('some-custom-model')).toBeNull()
    expect(autoContextWindow('')).toBeNull()
  })

  it('lets an explicit window override the automatic mapping', () => {
    expect(resolveContextWindow('deepseek-flash')).toBe(131_072)
    expect(resolveContextWindow('deepseek-flash', 64_000)).toBe(64_000)
    expect(resolveContextWindow('some-custom-model', 200_000)).toBe(200_000)
    expect(resolveContextWindow('some-custom-model', null)).toBeNull()
    expect(resolveContextWindow('some-custom-model', 0)).toBeNull()
  })

  it('computes used and remaining percentages without inventing a window', () => {
    expect(contextUsagePercent(550, 1000)).toEqual({ usedPercent: 55, remainingPercent: 45 })
    expect(contextUsagePercent(330, 500)).toEqual({ usedPercent: 66, remainingPercent: 34 })
    expect(contextUsagePercent(100, 300)).toEqual({ usedPercent: 33.3, remainingPercent: 66.7 })
    expect(contextUsagePercent(1200, 1000)).toEqual({ usedPercent: 120, remainingPercent: 0 })
    expect(contextUsagePercent(0, 1000)).toEqual({ usedPercent: 0, remainingPercent: 100 })
    expect(contextUsagePercent(100, 0)).toBeNull()
    expect(contextUsagePercent(Number.NaN, 1000)).toBeNull()
  })
})
