export const WORKSPACE_LAYOUT_STORAGE_KEY = 'agc-workspace-layout-v1'

export const SPLIT_HANDLE_SIZE = 8
export const GROUP_LIST_MIN_WIDTH = 220
export const GROUP_LIST_MAX_WIDTH = 420
export const ASIDE_MIN_WIDTH = 240
export const ASIDE_MAX_WIDTH = 460
export const CHAT_MIN_WIDTH = 420

export const ASIDE_INFO_MIN_HEIGHT = 120
export const ASIDE_WORK_MIN_HEIGHT = 110
export const ASIDE_MEMBERS_MIN_HEIGHT = 160
export const ASIDE_INFO_DEFAULT_RATIO = 0.25
export const ASIDE_WORK_DEFAULT_RATIO = 0.18

export const KEYBOARD_RESIZE_STEP = 16
export const KEYBOARD_RESIZE_STEP_SHIFT = 48

export interface WorkspaceLayoutPreferences {
  version: 1
  groupListWidth?: number
  asideWidth?: number
  asideInfoHeight?: number
  asideWorkHeight?: number
}

export interface LayoutStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface WorkspaceColumnsInput {
  containerWidth: number
  viewportWidth: number
  hasAside: boolean
  preferences: WorkspaceLayoutPreferences
}

export interface ResolvedWorkspaceColumns {
  groupListWidth: number
  asideWidth: number
  centerWidth: number
  groupListMin: number
  groupListMax: number
  asideMin: number
  asideMax: number
  overflow: boolean
}

export interface ResolvedAsideRows {
  infoHeight: number
  workHeight: number
  membersHeight: number
  infoMin: number
  infoMax: number
  workMin: number
  workMax: number
  membersMin: number
  overflow: boolean
}

export function emptyWorkspaceLayout(): WorkspaceLayoutPreferences {
  return { version: 1 }
}

export function defaultColumnWidths(viewportWidth: number): {
  groupListWidth: number
  asideWidth: number
} {
  const viewport = Math.max(0, finiteNumber(viewportWidth, 1221))
  return viewport <= 1220
    ? { groupListWidth: 268, asideWidth: 274 }
    : { groupListWidth: 292, asideWidth: 300 }
}

export function clampNumber(value: number, min: number, max: number): number {
  if (min > max) return min
  return Math.min(max, Math.max(min, value))
}

export type ColumnResizeTarget = 'groupList' | 'aside'

export function columnWidthAfterDrag(
  target: ColumnResizeTarget,
  startValue: number,
  delta: number,
  min: number,
  max: number
): number {
  // Both dividers should follow the pointer. The left divider changes the list
  // width directly; the right divider changes the aside width in reverse
  // because the aside grows towards the left edge.
  const value = target === 'groupList' ? startValue + delta : startValue - delta
  return clampNumber(value, min, max)
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function storedNumber(
  record: Record<string, unknown>,
  key: string,
  min: number,
  max: number
): number | undefined {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return clampNumber(value, min, max)
}

export function parseWorkspaceLayout(raw: string | null | undefined): WorkspaceLayoutPreferences {
  const next = emptyWorkspaceLayout()
  if (!raw) return next

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return next
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return next
  const record = parsed as Record<string, unknown>
  if (record.version !== 1) return next

  const groupListWidth = storedNumber(
    record,
    'groupListWidth',
    GROUP_LIST_MIN_WIDTH,
    GROUP_LIST_MAX_WIDTH
  )
  if (groupListWidth !== undefined) next.groupListWidth = groupListWidth

  const asideWidth = storedNumber(record, 'asideWidth', ASIDE_MIN_WIDTH, ASIDE_MAX_WIDTH)
  if (asideWidth !== undefined) next.asideWidth = asideWidth

  const asideInfoHeight = storedNumber(
    record,
    'asideInfoHeight',
    ASIDE_INFO_MIN_HEIGHT,
    Number.MAX_SAFE_INTEGER
  )
  if (asideInfoHeight !== undefined) next.asideInfoHeight = asideInfoHeight

  const asideWorkHeight = storedNumber(
    record,
    'asideWorkHeight',
    ASIDE_WORK_MIN_HEIGHT,
    Number.MAX_SAFE_INTEGER
  )
  if (asideWorkHeight !== undefined) next.asideWorkHeight = asideWorkHeight

  return next
}

function hasStoredDimension(preferences: WorkspaceLayoutPreferences): boolean {
  return (
    preferences.groupListWidth !== undefined ||
    preferences.asideWidth !== undefined ||
    preferences.asideInfoHeight !== undefined ||
    preferences.asideWorkHeight !== undefined
  )
}

function browserStorage(): LayoutStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function loadWorkspaceLayout(
  storage: LayoutStorage | null = browserStorage()
): WorkspaceLayoutPreferences {
  if (!storage) return emptyWorkspaceLayout()
  try {
    return parseWorkspaceLayout(storage.getItem(WORKSPACE_LAYOUT_STORAGE_KEY))
  } catch {
    return emptyWorkspaceLayout()
  }
}

export function writeWorkspaceLayout(
  preferences: WorkspaceLayoutPreferences,
  storage: LayoutStorage | null = browserStorage()
): void {
  if (!storage) return
  try {
    if (hasStoredDimension(preferences)) {
      storage.setItem(WORKSPACE_LAYOUT_STORAGE_KEY, JSON.stringify(preferences))
    } else {
      storage.removeItem(WORKSPACE_LAYOUT_STORAGE_KEY)
    }
  } catch {
    // A storage failure only means the layout will not be restored next launch.
  }
}

function shrinkPair(
  first: number,
  second: number,
  firstMin: number,
  secondMin: number,
  maxSum: number
): [number, number] {
  const sum = first + second
  if (sum <= maxSum) return [first, second]

  const excess = sum - maxSum
  const firstSlack = Math.max(0, first - firstMin)
  const secondSlack = Math.max(0, second - secondMin)
  const slack = firstSlack + secondSlack
  if (slack <= 0 || excess <= 0) return [first, second]

  const cut = Math.min(excess, slack)
  return [
    Math.max(firstMin, first - cut * (firstSlack / slack)),
    Math.max(secondMin, second - cut * (secondSlack / slack))
  ]
}

export function resolveWorkspaceColumns(input: WorkspaceColumnsInput): ResolvedWorkspaceColumns {
  const containerWidth = Math.max(0, finiteNumber(input.containerWidth, 0))
  const viewportWidth = Math.max(0, finiteNumber(input.viewportWidth, 1221))
  const { hasAside, preferences } = input
  const defaults = defaultColumnWidths(viewportWidth)

  let groupListWidth = clampNumber(
    preferences.groupListWidth ?? defaults.groupListWidth,
    GROUP_LIST_MIN_WIDTH,
    GROUP_LIST_MAX_WIDTH
  )
  let asideWidth = hasAside
    ? clampNumber(preferences.asideWidth ?? defaults.asideWidth, ASIDE_MIN_WIDTH, ASIDE_MAX_WIDTH)
    : 0

  const splitCount = hasAside ? 2 : 1
  const sideSpace = containerWidth - splitCount * SPLIT_HANDLE_SIZE - CHAT_MIN_WIDTH

  if (hasAside) {
    const maxSides = Math.max(GROUP_LIST_MIN_WIDTH + ASIDE_MIN_WIDTH, sideSpace)
    ;[groupListWidth, asideWidth] = shrinkPair(
      groupListWidth,
      asideWidth,
      GROUP_LIST_MIN_WIDTH,
      ASIDE_MIN_WIDTH,
      maxSides
    )
  } else {
    groupListWidth = Math.min(
      groupListWidth,
      Math.max(GROUP_LIST_MIN_WIDTH, sideSpace)
    )
  }

  const availableForCenter =
    containerWidth - splitCount * SPLIT_HANDLE_SIZE - groupListWidth - asideWidth
  const overflow = availableForCenter < CHAT_MIN_WIDTH - 0.01
  const centerWidth = overflow ? CHAT_MIN_WIDTH : Math.max(0, availableForCenter)
  const groupListMax = Math.max(
    GROUP_LIST_MIN_WIDTH,
    Math.min(
      GROUP_LIST_MAX_WIDTH,
      containerWidth - splitCount * SPLIT_HANDLE_SIZE - asideWidth - CHAT_MIN_WIDTH
    )
  )
  const asideMax = hasAside
    ? Math.max(
        ASIDE_MIN_WIDTH,
        Math.min(
          ASIDE_MAX_WIDTH,
          containerWidth - splitCount * SPLIT_HANDLE_SIZE - groupListWidth - CHAT_MIN_WIDTH
        )
      )
    : ASIDE_MAX_WIDTH

  return {
    groupListWidth,
    asideWidth,
    centerWidth,
    groupListMin: GROUP_LIST_MIN_WIDTH,
    groupListMax,
    asideMin: ASIDE_MIN_WIDTH,
    asideMax,
    overflow
  }
}

export function resolveAsideRows(
  availableHeight: number,
  preferences: WorkspaceLayoutPreferences
): ResolvedAsideRows {
  const available = Math.max(0, finiteNumber(availableHeight, 0))
  const usable = Math.max(0, available - SPLIT_HANDLE_SIZE * 2)
  const infoMin = ASIDE_INFO_MIN_HEIGHT
  const workMin = ASIDE_WORK_MIN_HEIGHT
  const membersMin = ASIDE_MEMBERS_MIN_HEIGHT

  const defaultInfo = usable * ASIDE_INFO_DEFAULT_RATIO
  const defaultWork = usable * ASIDE_WORK_DEFAULT_RATIO
  const maxInfoAlone = Math.max(infoMin, usable - workMin - membersMin)
  const maxWorkAlone = Math.max(workMin, usable - infoMin - membersMin)

  let infoHeight = clampNumber(
    preferences.asideInfoHeight ?? defaultInfo,
    infoMin,
    maxInfoAlone
  )
  let workHeight = clampNumber(
    preferences.asideWorkHeight ?? defaultWork,
    workMin,
    maxWorkAlone
  )

  if (usable < infoMin + workMin + membersMin) {
    // The supported minimum window leaves ample height. For an even smaller
    // host, degrade to finite, non-negative tracks rather than overflowing.
    infoHeight = Math.min(infoHeight, usable)
    workHeight = Math.min(workHeight, Math.max(0, usable - infoHeight))
    const membersHeight = Math.max(0, usable - infoHeight - workHeight)
    return {
      infoHeight,
      workHeight,
      membersHeight,
      infoMin: 0,
      infoMax: Math.max(0, infoHeight),
      workMin: 0,
      workMax: Math.max(0, workHeight),
      membersMin: 0,
      overflow: true
    }
  }

  ;[infoHeight, workHeight] = shrinkPair(
    infoHeight,
    workHeight,
    infoMin,
    workMin,
    usable - membersMin
  )
  const membersHeight = Math.max(0, usable - infoHeight - workHeight)
  const infoMax = Math.max(infoMin, usable - workHeight - membersMin)
  const workMax = Math.max(workMin, usable - infoHeight - membersMin)

  return {
    infoHeight,
    workHeight,
    membersHeight,
    infoMin,
    infoMax,
    workMin,
    workMax,
    membersMin,
    overflow: membersHeight < membersMin - 0.01
  }
}

export function keyboardResizeStep(shiftKey: boolean): number {
  return shiftKey ? KEYBOARD_RESIZE_STEP_SHIFT : KEYBOARD_RESIZE_STEP
}
