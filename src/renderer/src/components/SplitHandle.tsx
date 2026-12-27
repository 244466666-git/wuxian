import type { KeyboardEvent, PointerEvent } from 'react'
import { cx } from './ui'

type SplitOrientation = 'vertical' | 'horizontal'

interface SplitHandleProps {
  orientation: SplitOrientation
  label: string
  value: number
  min: number
  max: number
  valueText: string
  dragging: boolean
  onResizeStart: (event: PointerEvent<HTMLDivElement>) => void
  onResizeMove: (event: PointerEvent<HTMLDivElement>) => void
  onResizeEnd: (event: PointerEvent<HTMLDivElement>) => void
  onResizeKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
  onResizeReset: () => void
}

export function SplitHandle({
  orientation,
  label,
  value,
  min,
  max,
  valueText,
  dragging,
  onResizeStart,
  onResizeMove,
  onResizeEnd,
  onResizeKeyDown,
  onResizeReset
}: SplitHandleProps): React.JSX.Element {
  return (
    <div
      role="separator"
      className={cx('agc-split-handle', `agc-split-handle--${orientation}`, dragging && 'is-dragging')}
      aria-orientation={orientation}
      aria-label={label}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(value)}
      aria-valuetext={valueText}
      tabIndex={0}
      title="拖动调整大小，双击恢复默认"
      onPointerDown={onResizeStart}
      onPointerMove={onResizeMove}
      onPointerUp={onResizeEnd}
      onPointerCancel={onResizeEnd}
      onLostPointerCapture={onResizeEnd}
      onKeyDown={onResizeKeyDown}
      onDoubleClick={onResizeReset}
    >
      <span className="agc-split-handle__line" aria-hidden="true" />
    </div>
  )
}
