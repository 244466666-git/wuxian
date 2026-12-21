import { afterEach, describe, expect, it } from 'vitest'
import { Store, type RecordUsageInput } from '../../src/core/store'

const stores: Store[] = []

afterEach(() => {
  while (stores.length) stores.pop()?.close()
})

function setup(): {
  store: Store
  roundId: string
  masterId: string
  workerId: string
  groupId: string
  record: (overrides: Partial<RecordUsageInput>) => void
} {
  const store = new Store(':memory:')
  stores.push(store)
  const provider = store.upsertProvider({
    name: 'Mock',
    flavor: 'openai',
    baseUrl: 'http://mock',
    apiKeyEnc: null,
    modelIds: ['model-a', 'model-b']
  })
  const master = store.upsertAgent({
    name: '主控',
    role: '主控',
    persona: '',
    providerId: provider.id,
    model: 'model-a',
    reasoningEffort: 'auto',
    contextWindow: 1000,
    avatarColor: '#111111'
  })
  const worker = store.upsertAgent({
    name: '执行',
    role: '执行',
    persona: '',
    providerId: provider.id,
    model: 'model-b',
    reasoningEffort: 'auto',
    contextWindow: 500,
    avatarColor: '#222222'
  })
  const group = store.createGroup(
    {
      name: '用量测试群',
      topic: '',
      memberIds: [master.id, worker.id],
      masterMemberId: master.id,
      mode: 'confirm',
      toolPolicy: 'standard'
    },
    'C:\\usage-test-workspace'
  )
  const round = store.appendMessage({
    groupId: group.id,
    authorType: 'user',
    authorId: null,
    authorName: '你',
    authorColor: null,
    kind: 'text',
    content: '测试'
  })
  const record = (overrides: Partial<RecordUsageInput>): void => {
    store.recordUsage({
      groupId: group.id,
      roundId: round.id,
      memberId: master.id,
      memberName: master.name,
      model: master.model,
      providerName: provider.name,
      phase: 'plan',
      inputTokens: 100,
      outputTokens: 20,
      totalTokens: 120,
      contextTokens: 120,
      contextWindow: 1000,
      ...overrides
    })
  }
  return { store, roundId: round.id, masterId: master.id, workerId: worker.id, groupId: group.id, record }
}

describe('usage store', () => {
  it('aggregates totals by model and phase and keeps the latest context reading', () => {
    const { store, roundId, workerId, groupId, record } = setup()
    record({})
    record({
      memberId: workerId,
      memberName: '执行',
      model: 'model-b',
      phase: 'execute',
      inputTokens: 200,
      outputTokens: 30,
      totalTokens: 230,
      contextTokens: 230,
      contextWindow: 500
    })
    record({
      memberId: workerId,
      memberName: '执行',
      model: 'model-b',
      phase: 'execute',
      inputTokens: 50,
      outputTokens: 10,
      totalTokens: 60,
      contextTokens: 60,
      contextWindow: 500
    })
    record({
      phase: 'summary',
      inputTokens: 300,
      outputTokens: 30,
      totalTokens: 330,
      contextTokens: 330,
      contextWindow: 1000
    })

    const usage = store.summarizeRound(roundId)!
    expect(usage).toMatchObject({
      calls: 4,
      inputTokens: 650,
      outputTokens: 90,
      totalTokens: 740,
      partial: false,
      unavailable: false
    })
    expect(usage.models).toHaveLength(2)
    expect(usage.models.find((model) => model.model === 'model-a')).toMatchObject({
      calls: 2,
      inputTokens: 400,
      outputTokens: 50,
      totalTokens: 450,
      context: { tokens: 330, window: 1000, usedPercent: 33, remainingPercent: 67, phase: 'summary' }
    })
    expect(usage.models.find((model) => model.model === 'model-b')).toMatchObject({
      calls: 2,
      inputTokens: 250,
      outputTokens: 40,
      totalTokens: 290,
      context: { tokens: 60, window: 500, usedPercent: 12, remainingPercent: 88, phase: 'execute' }
    })
    expect(usage.phases).toEqual([
      { phase: 'plan', calls: 1, inputTokens: 100, outputTokens: 20, totalTokens: 120 },
      { phase: 'execute', calls: 2, inputTokens: 250, outputTokens: 40, totalTokens: 290 },
      { phase: 'summary', calls: 1, inputTokens: 300, outputTokens: 30, totalTokens: 330 }
    ])

    const message = store.appendMessage({
      groupId,
      authorType: 'member',
      authorId: null,
      authorName: '主控',
      authorColor: null,
      kind: 'summary',
      content: '完成'
    })
    const attached = store.attachUsageToMessage(message.id, usage)
    expect(attached?.payload.usage?.totalTokens).toBe(740)
    expect(store.getMessage(message.id)?.payload.usage?.models).toHaveLength(2)
    expect(store.summarizeRound('missing-round')).toBeNull()
  })

  it('marks partial and fully unavailable usage instead of pretending it is zero', () => {
    const { store, roundId, record } = setup()
    record({ inputTokens: 12, outputTokens: null, totalTokens: null, contextTokens: null, contextWindow: null })
    const partial = store.summarizeRound(roundId)!
    expect(partial).toMatchObject({
      calls: 1,
      inputTokens: 12,
      outputTokens: 0,
      totalTokens: 0,
      partial: true,
      unavailable: false
    })
    expect(partial.models[0]?.context).toBeNull()

    record({
      roundId: 'unavailable-round',
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      contextTokens: null,
      contextWindow: null
    })
    expect(store.summarizeRound('unavailable-round')).toMatchObject({
      calls: 1,
      totalTokens: 0,
      unavailable: true,
      partial: true
    })
  })
})
