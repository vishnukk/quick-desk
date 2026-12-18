export const resizeEdges = ['left', 'right', 'bottom', 'bottom-left', 'bottom-right'] as const
export type ResizeEdge = typeof resizeEdges[number]

type Bounds = { x: number; y: number; width: number; height: number }
export const minimumSize = { width: 360, height: 420 }

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(Math.round(value), max))
}

export function dragBounds(
  origin: Bounds, area: Bounds, edge: ResizeEdge, dx: number, dy: number
): Bounds {
  const fromLeft = edge.endsWith('left')
  const fromRight = edge.endsWith('right')
  const right = origin.x + origin.width
  const width = fromLeft
    ? clamp(origin.width - dx, minimumSize.width, right - area.x)
    : fromRight
      ? clamp(origin.width + dx, minimumSize.width, area.x + area.width - origin.x)
      : origin.width
  const height = edge.startsWith('bottom')
    ? clamp(origin.height + dy, minimumSize.height, area.y + area.height - origin.y)
    : origin.height
  return { ...origin, x: fromLeft ? right - width : origin.x, width, height }
}
