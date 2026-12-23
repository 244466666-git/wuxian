export const AGENT_INSTRUCTIONS_MAX_LENGTH = 500

export function normalizeAgentInstructions(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}
