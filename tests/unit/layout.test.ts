import { describe, expect, it } from 'vitest'
import {
  ASIDE_INFO_MIN_HEIGHT,
  ASIDE_MEMBERS_MIN_HEIGHT,
  ASIDE_WORK_MIN_HEIGHT,
  CHAT_MIN_WIDTH,
  GROUP_LIST_MAX_WIDTH,
  GROUP_LIST_MIN_WIDTH,
  SPLIT_HANDLE_SIZE,
  WORKSPACE_LAYOUT_STORAGE_KEY,
  columnWidthAfterDrag,
  keyboardResizeStep,
  loadWorkspaceLayout,
  parseWorkspaceLayout,
  resolveAsideRows,
  resolveWorkspaceColumns,
  writeWorkspaceLayout,
  type LayoutStorage,
  type WorkspaceLayoutPreferences
} from '../../src/renderer/src/layout'

const narrow = { containerWidth: 1048, viewportWidth: 1120, hasAside: true }
const wide = { containerWidth: 1388, viewportWidth: 1460, hasAside: true }

function memoryStorage(initial: Record<string, string> = {}): LayoutStorage & {
  values: Map<string, string>
} {
  const values = new Map(Object.entries(initial))
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    },
    removeItem: (key) => {
      values.delete(key)
    }
  }
}

describe('resolveWorkspaceColumns', () => {
  it('keeps the existing default widths for wide and narrow windows', () => {
    const wideColumns = resolveWorkspaceColumns({
      ...wide,
      preferences: { version: 1 }
    })
    expect(wideColumns.groupListWidth).toBe(292)
    expect(wideColumns.asideWidth).toBe(300)
    expect(wideColumns.centerWidth).toBeCloseTo(
      wide.containerWidth - 2 * SPLIT_HANDLE_SIZE - 292 - 300
    )

    const narrowColumns = resolveWorkspaceColumns({
      ...narrow,
      preferences: { version: 1 }
    })
    expect(narrowColumns.groupListWidth).toBe(268)
    expect(narrowColumns.asideWidth).toBe(274)
    expect(narrowColumns.centerWidth).toBeCloseTo(
      narrow.containerWidth - 2 * SPLIT_HANDLE_SIZE - 268 - 274
    )
    expect(narrowColumns.asideWidth).toBeGreaterThanOrEqual(240)
    expect(narrowColumns.centerWidth).toBeGreaterThanOrEqual(CHAT_MIN_WIDTH)
    expect(narrowColumns.overflow).toBe(false)
  })

  it('uses only one split when the aside is closed and leaves room for the center', () => {
    const columns = resolveWorkspaceColumns({
      containerWidth: wide.containerWidth,
      viewportWidth: wide.viewportWidth,
      hasAside: false,
      preferences: { version: 1 }
    })
    expect(columns.groupListWidth).toBe(292)
    expect(columns.asideWidth).toBe(0)
    expect(columns.centerWidth).toBeCloseTo(wide.containerWidth - SPLIT_HANDLE_SIZE - 292)
    expect(columns.overflow).toBe(false)
  })

  it('shrinks both sides in proportion to their slack without mutating preferences', () => {
    const preferences: WorkspaceLayoutPreferences = {
      version: 1,
      groupListWidth: 400,
      asideWidth: 400
    }
    const columns = resolveWorkspaceColumns({
      containerWidth: 1000,
      viewportWidth: 1460,
      hasAside: true,
      preferences
    })
    // available side space = 1000 - 16 - 420 = 564; excess = 800 - 564 = 236
    expect(columns.groupListWidth).toBeCloseTo(400 - 236 * (180 / 340))
    expect(columns.asideWidth).toBeCloseTo(400 - 236 * (160 / 340))
    expect(columns.centerWidth).toBeCloseTo(CHAT_MIN_WIDTH)
    expect(columns.groupListWidth + columns.asideWidth + 16 + columns.centerWidth).toBeCloseTo(1000)
    expect(columns.overflow).toBe(false)
    expect(preferences).toEqual({ version: 1, groupListWidth: 400, asideWidth: 400 })

    const roomier = resolveWorkspaceColumns({
      containerWidth: 1300,
      viewportWidth: 1460,
      hasAside: true,
      preferences
    })
    expect(roomier.groupListWidth).toBe(400)
    expect(roomier.asideWidth).toBe(400)
  })

  it('does not charge a single side for slack that lives on the other side', () => {
    const columns = resolveWorkspaceColumns({
      containerWidth: 1000,
      viewportWidth: 1460,
      hasAside: true,
      preferences: { version: 1, groupListWidth: 400, asideWidth: 240 }
    })
    expect(columns.asideWidth).toBe(240)
    expect(columns.groupListWidth).toBeCloseTo(400 - 76)
    expect(columns.centerWidth).toBeCloseTo(420)
  })

  it('reports the range available to each column while the other stays fixed', () => {
    const columns = resolveWorkspaceColumns({
      ...narrow,
      preferences: { version: 1, groupListWidth: 268, asideWidth: 274 }
    })
    expect(columns.groupListMin).toBe(GROUP_LIST_MIN_WIDTH)
    expect(columns.groupListMax).toBeCloseTo(1048 - 16 - 274 - 420)
    expect(columns.asideMin).toBe(240)
    expect(columns.asideMax).toBeCloseTo(1048 - 16 - 268 - 420)
    expect(columns.groupListMax).toBeLessThanOrEqual(GROUP_LIST_MAX_WIDTH)
  })

  it('keeps the center minimum even when the host is below the supported minimum', () => {
    const columns = resolveWorkspaceColumns({
      containerWidth: 500,
      viewportWidth: 1120,
      hasAside: true,
      preferences: { version: 1 }
    })
    expect(columns.groupListWidth).toBe(GROUP_LIST_MIN_WIDTH)
    expect(columns.asideWidth).toBe(240)
    expect(columns.centerWidth).toBe(CHAT_MIN_WIDTH)
    expect(columns.overflow).toBe(true)
  })
})

describe('resolveAsideRows', () => {
  it('uses 25% / 18% defaults and gives the rest to members', () => {
    const rows = resolveAsideRows(700, { version: 1 })
    const usable = 700 - 2 * SPLIT_HANDLE_SIZE
    expect(rows.infoHeight).toBeCloseTo(usable * 0.25)
    expect(rows.workHeight).toBeCloseTo(usable * 0.18)
    expect(rows.membersHeight).toBeCloseTo(usable - rows.infoHeight - rows.workHeight)
    expect(rows.membersHeight).toBeGreaterThanOrEqual(ASIDE_MEMBERS_MIN_HEIGHT)
    expect(rows.infoHeight + rows.workHeight + rows.membersHeight).toBeCloseTo(usable)
    expect(rows.overflow).toBe(false)
    expect(rows.infoMax).toBeCloseTo(usable - rows.workHeight - ASIDE_MEMBERS_MIN_HEIGHT)
    expect(rows.workMax).toBeCloseTo(usable - rows.infoHeight - ASIDE_MEMBERS_MIN_HEIGHT)
  })

  it('shrinks saved heights by slack while protecting the members minimum', () => {
    const rows = resolveAsideRows(500, {
      version: 1,
      asideInfoHeight: 500,
      asideWorkHeight: 500
    })
    // usable = 484; the two slacks above minima are both 94.
    const usable = 500 - 2 * SPLIT_HANDLE_SIZE
    expect(rows.workHeight).toBeCloseTo(usable - ASIDE_MEMBERS_MIN_HEIGHT - rows.infoHeight)
    expect(rows.membersHeight).toBeCloseTo(ASIDE_MEMBERS_MIN_HEIGHT)
    expect(rows.infoHeight).toBeGreaterThanOrEqual(ASIDE_INFO_MIN_HEIGHT)
    expect(rows.workHeight).toBeGreaterThanOrEqual(ASIDE_WORK_MIN_HEIGHT)
    expect(rows.overflow).toBe(false)
  })

  it('restores saved heights once the aside gets taller again', () => {
    const preferences: WorkspaceLayoutPreferences = {
      version: 1,
      asideInfoHeight: 500,
      asideWorkHeight: 500
    }
    const small = resolveAsideRows(1000, preferences)
    expect(small.infoHeight).toBeLessThan(500)
    expect(small.workHeight).toBeLessThan(500)
    expect(small.membersHeight).toBeCloseTo(ASIDE_MEMBERS_MIN_HEIGHT)

    const large = resolveAsideRows(1200, preferences)
    expect(large.infoHeight).toBe(500)
    expect(large.workHeight).toBe(500)
    expect(large.membersHeight).toBeCloseTo(1200 - 16 - 1000)
    expect(large.overflow).toBe(false)
  })

  it('clamps a hand-edited single height to the room it can occupy', () => {
    const rows = resolveAsideRows(500, { version: 1, asideInfoHeight: 9999 })
    expect(rows.infoHeight).toBeCloseTo(500 - 16 - ASIDE_WORK_MIN_HEIGHT - ASIDE_MEMBERS_MIN_HEIGHT)
    expect(rows.workHeight).toBeGreaterThanOrEqual(ASIDE_WORK_MIN_HEIGHT)
    expect(rows.membersHeight).toBeGreaterThanOrEqual(ASIDE_MEMBERS_MIN_HEIGHT)
    expect(rows.overflow).toBe(false)
  })

  it('stays finite and non-negative when the host is even smaller than the minimums', () => {
    const rows = resolveAsideRows(80, { version: 1 })
    expect(rows.infoHeight).toBeGreaterThanOrEqual(0)
    expect(rows.workHeight).toBeGreaterThanOrEqual(0)
    expect(rows.membersHeight).toBeGreaterThanOrEqual(0)
    expect(Number.isFinite(rows.infoHeight + rows.workHeight + rows.membersHeight)).toBe(true)
    expect(rows.overflow).toBe(true)
  })
})

describe('workspace layout persistence', () => {
  it('parses a valid value and drops unknown or non-finite fields', () => {
    const parsed = parseWorkspaceLayout(
      JSON.stringify({
        version: 1,
        groupListWidth: 333.5,
        asideWidth: 12,
        asideInfoHeight: -4,
        asideWorkHeight: 'big' as unknown as number,
        other: true
      })
    )
    expect(parsed).toEqual({
      version: 1,
      groupListWidth: 333.5,
      asideWidth: 240,
      asideInfoHeight: ASIDE_INFO_MIN_HEIGHT
    })
  })

  it('falls back to defaults for corrupt or incompatible JSON', () => {
    expect(parseWorkspaceLayout(null)).toEqual({ version: 1 })
    expect(parseWorkspaceLayout('{not json')).toEqual({ version: 1 })
    expect(parseWorkspaceLayout('[]')).toEqual({ version: 1 })
    expect(parseWorkspaceLayout(JSON.stringify({ version: 2, groupListWidth: 300 }))).toEqual({
      version: 1
    })
    expect(parseWorkspaceLayout(JSON.stringify({ version: 1, groupListWidth: 9999 }))).toEqual({
      version: 1,
      groupListWidth: GROUP_LIST_MAX_WIDTH
    })
  })

  it('round-trips preferences and removes the key after all overrides are reset', () => {
    const storage = memoryStorage()
    const preferences: WorkspaceLayoutPreferences = {
      version: 1,
      asideWidth: 350,
      asideWorkHeight: 190
    }
    writeWorkspaceLayout(preferences, storage)
    expect(storage.values.has(WORKSPACE_LAYOUT_STORAGE_KEY)).toBe(true)
    expect(loadWorkspaceLayout(storage)).toEqual(preferences)

    writeWorkspaceLayout({ version: 1 }, storage)
    expect(storage.values.has(WORKSPACE_LAYOUT_STORAGE_KEY)).toBe(false)
    expect(loadWorkspaceLayout(storage)).toEqual({ version: 1 })
  })

  it('ignores storage read and write failures', () => {
    const broken: LayoutStorage = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
      removeItem: () => {
        throw new Error('denied')
      }
    }
    expect(loadWorkspaceLayout(broken)).toEqual({ version: 1 })
    expect(() =>
      writeWorkspaceLayout({ version: 1, groupListWidth: 300 }, broken)
    ).not.toThrow()
    expect(loadWorkspaceLayout(memoryStorage({ [WORKSPACE_LAYOUT_STORAGE_KEY]: '{bad' }))).toEqual({
      version: 1
    })
  })

  it('exposes 16px and Shift+48px keyboard steps', () => {
    expect(keyboardResizeStep(false)).toBe(16)
    expect(keyboardResizeStep(true)).toBe(48)
  })
})

describe('columnWidthAfterDrag', () => {
  it('moves both dividers in the direction of the pointer', () => {
    expect(columnWidthAfterDrag('groupList', 292, 40, 220, 420)).toBe(332)
    expect(columnWidthAfterDrag('groupList', 292, -40, 220, 420)).toBe(252)
    expect(columnWidthAfterDrag('aside', 300, 30, 240, 460)).toBe(270)
    expect(columnWidthAfterDrag('aside', 300, -50, 240, 460)).toBe(350)
  })

  it('clamps each divider to its own width limits', () => {
    expect(columnWidthAfterDrag('groupList', 400, 100, 220, 420)).toBe(420)
    expect(columnWidthAfterDrag('groupList', 230, -100, 220, 420)).toBe(220)
    expect(columnWidthAfterDrag('aside', 300, 100, 240, 460)).toBe(240)
    expect(columnWidthAfterDrag('aside', 300, -300, 240, 460)).toBe(460)
  })
})
