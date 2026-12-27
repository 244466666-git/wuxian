import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import type { LanguageModel } from 'ai'
import type { ReasoningEffort } from '../shared/reasoning'
import type { ProviderFlavor, ProviderTestInput, ProviderTestResult } from '../shared/types'
import type { ProviderRecord } from './store'

export interface SecretCodec {
  encrypt(plain: string): string
  decrypt(cipher: string): string
}

export const DEFAULT_BASE_URLS: Record<ProviderFlavor, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta'
}

export function normalizeBaseUrl(flavor: ProviderFlavor, input: string | undefined): string {
  const value = (input ?? '').trim().replace(/\/+$/, '')
  return value || DEFAULT_BASE_URLS[flavor]
}

export function validateBaseUrl(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return '服务地址不是有效的 URL。'
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return '服务地址只支持 http:// 或 https://。'
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname.toLowerCase())
  if (url.protocol === 'http:' && !local) return '远程模型服务地址必须使用 HTTPS。'
  return null
}

function resolveKey(apiKey: string | undefined, allowPlaceholder: boolean): string {
  const key = (apiKey ?? '').trim()
  if (key) return key
  return allowPlaceholder ? 'local-no-key' : ''
}

export function createLanguageModel(provider: ProviderRecord, apiKey: string | null, modelId: string): LanguageModel {
  const baseURL = normalizeBaseUrl(provider.flavor, provider.baseUrl)
  if (provider.flavor === 'openai') {
    const instance = createOpenAI({
      apiKey: resolveKey(apiKey ?? undefined, true),
      baseURL
    })
    return instance.chat(modelId)
  }
  if (provider.flavor === 'anthropic') {
    const instance = createAnthropic({
      apiKey: resolveKey(apiKey ?? undefined, false),
      baseURL
    })
    return instance.messages(modelId)
  }
  const instance = createGoogleGenerativeAI({
    apiKey: resolveKey(apiKey ?? undefined, false),
    baseURL
  })
  return instance(modelId)
}

export type ReasoningProviderOptions =
  | { openai: { reasoningEffort: string } }
  | { anthropic: { thinking: { type: 'adaptive' }; effort: string } }
  | { google: { thinkingConfig: { thinkingLevel: string } } }

export function reasoningProviderOptions(
  flavor: ProviderFlavor,
  effort: ReasoningEffort | undefined
): ReasoningProviderOptions | undefined {
  if (!effort || effort === 'auto') return undefined
  if (flavor === 'openai') {
    return { openai: { reasoningEffort: effort } }
  }
  if (flavor === 'anthropic') {
    return { anthropic: { thinking: { type: 'adaptive' }, effort } }
  }
  return {
    google: {
      thinkingConfig: {
        thinkingLevel: effort === 'max' ? 'xhigh' : effort
      }
    }
  }
}

function summarizeResponse(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  try {
    const parsed = JSON.parse(trimmed) as { error?: { message?: string } | string; message?: string }
    if (typeof parsed.error === 'string') return parsed.error
    if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) return parsed.error.message
    if (parsed.message) return parsed.message
  } catch {
    // Return the raw truncated body below.
  }
  return trimmed.slice(0, 500)
}

async function requestJson(url: string, init: RequestInit): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(20_000)
    })
  } catch (error) {
    throw new Error(`无法连接模型服务：${error instanceof Error ? error.message : String(error)}`)
  }
  const text = await response.text()
  if (!response.ok) {
    const summary = summarizeResponse(text)
    throw new Error(`模型服务返回 ${response.status}${summary ? `：${summary}` : ''}`)
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new Error('模型服务返回的内容不是 JSON，请确认服务地址和接口类型。')
  }
}

export async function listProviderModels(input: ProviderTestInput, apiKey: string | null): Promise<ProviderTestResult> {
  const baseUrl = normalizeBaseUrl(input.flavor, input.baseUrl)
  const key = (input.apiKey ?? apiKey ?? '').trim()

  if (input.flavor === 'openai') {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (key) headers.Authorization = `Bearer ${key}`
    const data = (await requestJson(`${baseUrl}/models`, { headers })) as { data?: Array<{ id?: string }> }
    return { models: dedupe((data.data ?? []).map((item) => item.id ?? '').filter(Boolean)) }
  }

  if (input.flavor === 'anthropic') {
    if (!key) throw new Error('请先填写 Anthropic API Key。')
    const data = (await requestJson(`${baseUrl}/models?limit=100`, {
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
    })) as { data?: Array<{ id?: string }> }
    return { models: dedupe((data.data ?? []).map((item) => item.id ?? '').filter(Boolean)) }
  }

  if (!key) throw new Error('请先填写 Google Gemini API Key。')
  const data = (await requestJson(`${baseUrl}/models?pageSize=1000`, {
    headers: { 'x-goog-api-key': key }
  })) as { models?: Array<{ name?: string }> }
  return {
    models: dedupe(
      (data.models ?? [])
        .map((item) => (item.name ?? '').replace(/^models\//, ''))
        .filter(Boolean)
    )
  }
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
}
