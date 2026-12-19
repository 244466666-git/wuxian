import { describe, expect, it } from 'vitest'
import { reasoningProviderOptions } from '../../src/core/providers'
import { isReasoningEffort, REASONING_EFFORTS } from '../../src/shared/reasoning'

describe('reasoning effort', () => {
  it('validates the supported levels', () => {
    expect(REASONING_EFFORTS).toEqual(['auto', 'low', 'medium', 'high', 'max'])
    expect(isReasoningEffort('medium')).toBe(true)
    expect(isReasoningEffort('ultra')).toBe(false)
    expect(isReasoningEffort(null)).toBe(false)
  })

  it('maps OpenAI-compatible providers to reasoning_effort', () => {
    expect(reasoningProviderOptions('openai', 'auto')).toBeUndefined()
    expect(reasoningProviderOptions('openai', 'low')).toEqual({
      openai: { reasoningEffort: 'low' }
    })
    expect(reasoningProviderOptions('openai', 'max')).toEqual({
      openai: { reasoningEffort: 'max' }
    })
  })

  it('maps Anthropic and Google to their native thinking controls', () => {
    expect(reasoningProviderOptions('anthropic', 'high')).toEqual({
      anthropic: { thinking: { type: 'adaptive' }, effort: 'high' }
    })
    expect(reasoningProviderOptions('google', 'medium')).toEqual({
      google: { thinkingConfig: { thinkingLevel: 'medium' } }
    })
    expect(reasoningProviderOptions('google', 'max')).toEqual({
      google: { thinkingConfig: { thinkingLevel: 'xhigh' } }
    })
  })
})
