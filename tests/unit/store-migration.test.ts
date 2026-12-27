import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { Store } from '../../src/core/store'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
})

describe('Store migrations', () => {
  it('upgrades an existing version-1 agent table without losing data', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agc-migration-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const path = join(dir, 'old.sqlite')
    const old = new DatabaseSync(path)
    old.exec(`
      CREATE TABLE providers (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, flavor TEXT NOT NULL, base_url TEXT NOT NULL DEFAULT '',
        api_key_enc TEXT, model_ids TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE agents (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', persona TEXT NOT NULL DEFAULT '',
        provider_id TEXT NOT NULL REFERENCES providers(id), model TEXT NOT NULL, avatar_color TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO providers (id, name, flavor, base_url, api_key_enc, model_ids, created_at, updated_at)
        VALUES ('prov1', 'DeepSeek', 'openai', 'https://api.deepseek.com/v1', NULL, '["deepseek-flash"]', '2026-01-01', '2026-01-01');
      INSERT INTO agents (id, name, role, persona, provider_id, model, avatar_color, created_at, updated_at)
        VALUES ('agent1', '主控', '主控', '', 'prov1', 'deepseek-flash', '#5B8CFF', '2026-01-01', '2026-01-01');
      PRAGMA user_version = 1;
    `)
    old.close()

    const store = new Store(path)
    cleanups.push(() => store.close())

    expect(store.listAgents()).toHaveLength(1)
    expect(store.getAgent('agent1')?.name).toBe('主控')
    expect(store.getAgent('agent1')?.reasoningEffort).toBe('auto')
    expect(store.getAgent('agent1')?.contextWindow).toBeNull()
    expect(store.getAgent('agent1')?.instructions).toBe('')
    expect(store.setAgentReasoningEffort('agent1', 'high').reasoningEffort).toBe('high')
    expect(
      store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'usage_events'").get()
    ).toBeTruthy()
    expect(
      (store.db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined)?.user_version
    ).toBe(4)
  })
})
