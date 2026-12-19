export function startMockOpenAI(options?: {
  reviewDecisions?: Array<'accept' | 'rework' | 'escalate'>
}): Promise<{
  port: number
  baseUrl: string
  requests: unknown[]
  close: () => Promise<void>
}>
