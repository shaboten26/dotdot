import type { LayerMeta } from '../types'

export function isGroupLayer(layer?: Pick<LayerMeta, 'kind'> | null): boolean {
  return layer?.kind === 'group'
}

export function isRasterLayer(layer?: Pick<LayerMeta, 'kind'> | null): boolean {
  return Boolean(layer && layer.kind !== 'group')
}

/** Groups are organizational nodes, not drawable layers. */
export function countRasterLayers(layers: readonly (Pick<LayerMeta, 'kind'> | null)[]): number {
  return layers.reduce((count, layer) => count + Number(isRasterLayer(layer)), 0)
}

/**
 * Compute nesting depth (`0` for root layers/groups) with cycle protection.
 */
export function getLayerDepth<T extends Pick<LayerMeta, 'id' | 'kind' | 'parentId'>>(
  layerId: string,
  layers: readonly T[]
): number {
  const byId = new Map<string, T>()
  for (const l of layers) byId.set(l.id, l)

  let depth = 0
  const visited = new Set<string>([layerId])
  let cur = byId.get(layerId)
  while (cur?.parentId) {
    if (visited.has(cur.parentId)) break
    const parent = byId.get(cur.parentId)
    if (!parent || parent.kind !== 'group') break
    visited.add(parent.id)
    depth++
    cur = parent
  }
  return depth
}

/**
 * Effective visibility considering all ancestor groups (`visible` must be true along entire chain).
 */
export function isLayerEffectivelyVisible<
  T extends Pick<LayerMeta, 'id' | 'kind' | 'parentId' | 'visible'>,
>(layerId: string, layers: readonly T[]): boolean {
  const byId = new Map<string, T>()
  for (const l of layers) byId.set(l.id, l)

  const visited = new Set<string>()
  let cur = byId.get(layerId)
  if (!cur) return false
  while (cur) {
    if (!cur.visible) return false
    if (!cur.parentId) return true
    if (visited.has(cur.parentId)) return true
    visited.add(cur.parentId)
    const parent = byId.get(cur.parentId)
    if (!parent || parent.kind !== 'group') return true
    cur = parent
  }
  return true
}

/**
 * Effective lock considering all ancestor groups (`locked` on any ancestor locks descendants).
 */
export function isLayerEffectivelyLocked<
  T extends Pick<LayerMeta, 'id' | 'kind' | 'parentId' | 'locked'>,
>(layerId: string, layers: readonly T[]): boolean {
  const byId = new Map<string, T>()
  for (const l of layers) byId.set(l.id, l)

  const visited = new Set<string>()
  let cur = byId.get(layerId)
  if (!cur) return false
  while (cur) {
    if (cur.locked) return true
    if (!cur.parentId) return false
    if (visited.has(cur.parentId)) return false
    visited.add(cur.parentId)
    const parent = byId.get(cur.parentId)
    if (!parent || parent.kind !== 'group') return false
    cur = parent
  }
  return false
}

/**
 * True when any ancestor group of `layerId` has `collapsed === true` (so the item is hidden inside a folded folder in the UI list).
 */
export function isLayerHiddenByCollapsedGroup<
  T extends Pick<LayerMeta, 'id' | 'kind' | 'parentId' | 'collapsed'>,
>(layerId: string, layers: readonly T[]): boolean {
  const byId = new Map<string, T>()
  for (const l of layers) byId.set(l.id, l)

  const visited = new Set<string>([layerId])
  let cur = byId.get(layerId)
  while (cur?.parentId) {
    if (visited.has(cur.parentId)) return false
    visited.add(cur.parentId)
    const parent = byId.get(cur.parentId)
    if (!parent || parent.kind !== 'group') return false
    if (parent.collapsed) return true
    cur = parent
  }
  return false
}

/**
 * Collect all descendant layer/group IDs belonging to `groupId`.
 */
export function getDescendantLayerIds<
  T extends Pick<LayerMeta, 'id' | 'kind' | 'parentId'>,
>(groupId: string, layers: readonly T[]): string[] {
  const childrenByParent = new Map<string, string[]>()
  for (const l of layers) {
    if (l.parentId) {
      const arr = childrenByParent.get(l.parentId) ?? []
      arr.push(l.id)
      childrenByParent.set(l.parentId, arr)
    }
  }
  const result: string[] = []
  const visited = new Set<string>([groupId])
  const queue = [...(childrenByParent.get(groupId) ?? [])]
  while (queue.length > 0) {
    const id = queue.shift()!
    if (visited.has(id)) continue
    visited.add(id)
    result.push(id)
    const sub = childrenByParent.get(id)
    if (sub) queue.push(...sub)
  }
  return result
}

/**
 * Sanitize `parentId` references (clearing missing/non-group parents or cycles) AND normalize bottom-to-top ordering
 * so every group header immediately follows all of its children in bottom-to-top order (`children ... -> group`).
 * This guarantees:
 * 1. Top-down UI (`[...layers].reverse()`) renders the Group folder header at the TOP followed immediately by its indented children!
 * 2. Both Aseprite (`0x2004`) and Photoshop PSD (`lsdk`) group trees map 1-to-1 without ambiguity!
 */
export function normalizeLayerTreeOrder<T extends LayerMeta>(
  rawLayers: readonly T[]
): T[] {
  if (rawLayers.length === 0) return []

  const groupIds = new Set<string>()
  for (const l of rawLayers) {
    if (l.kind === 'group') groupIds.add(l.id)
  }

  const sanitized: T[] = rawLayers.map((l) => {
    let pid = l.parentId ?? null
    if (pid && (!groupIds.has(pid) || pid === l.id)) {
      pid = null
    }
    return {
      ...l,
      kind: l.kind === 'group' ? 'group' : 'layer',
      parentId: pid,
      collapsed: l.kind === 'group' ? Boolean(l.collapsed) : undefined,
      clipping: l.kind === 'group' ? false : Boolean(l.clipping),
    }
  })

  // Break any accidental parent cycles
  const mapById = new Map(sanitized.map((l) => [l.id, l]))
  for (const item of sanitized) {
    const seen = new Set<string>([item.id])
    let cur: T | undefined = item
    while (cur?.parentId) {
      if (seen.has(cur.parentId)) {
        item.parentId = null
        break
      }
      seen.add(cur.parentId)
      cur = mapById.get(cur.parentId)
    }
  }

  // Group children by `parentId` preserving relative bottom-to-top order
  const childrenMap = new Map<string | null, T[]>()
  for (const item of sanitized) {
    const key = item.parentId ?? null
    const list = childrenMap.get(key) ?? []
    list.push(item)
    childrenMap.set(key, list)
  }

  const ordered: T[] = []
  const emitSubtreeBottomToTop = (node: T) => {
    if (node.kind === 'group') {
      const kids = childrenMap.get(node.id) ?? []
      for (const child of kids) {
        emitSubtreeBottomToTop(child)
      }
      ordered.push(node)
    } else {
      ordered.push(node)
    }
  }

  const roots = childrenMap.get(null) ?? []
  for (let i = 0; i < roots.length; i++) {
    emitSubtreeBottomToTop(roots[i]!)
  }

  // Ensure bottom-most child of any scope does not dangle clipping onto nothing
  const scopeFirstSeen = new Set<string | null>()
  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i]!
    if (item.kind === 'group') continue
    const pKey = item.parentId ?? null
    if (!scopeFirstSeen.has(pKey)) {
      scopeFirstSeen.add(pKey)
      if (item.clipping) {
        ordered[i] = { ...item, clipping: false }
      }
    }
  }

  return ordered
}

export type LayerTreeDropPosition = 'before' | 'inside' | 'after' | 'root-out'

/**
 * Move `draggingId` (and all of its descendants if it is a Group) in a `normalizeLayerTreeOrder` bottom-to-top array
 * according to a top-down UI drag-and-drop gesture:
 * - `'inside'` on a Group: places `draggingId` inside that Group as its top-most child and auto-expands the Group (`collapsed: false`).
 * - `'before'` on any item: places `draggingId` immediately ABOVE `targetId` in top-down visual order, adopting `target.parentId`.
 * - `'after'` on a Group: if the Group is expanded (`!target.collapsed`), places `draggingId` inside the Group as its top-most child;
 *   if collapsed, places `draggingId` immediately BELOW the Group in top-down visual order at `target.parentId`.
 * - `'after'` on a Raster Layer: places `draggingId` immediately BELOW `targetId` in top-down visual order, adopting `target.parentId`.
 * - `'root-out'` (or `targetId === '__root_out__'`): moves `draggingId` out to root (`parentId = null`) at the top of the stack.
 *
 * Returns `null` if the drop is a no-op or would create a parent cycle (e.g. dropping a Group inside itself or its own descendant).
 */
export function moveLayerInTreeByDrop<T extends LayerMeta>(
  rawLayers: readonly T[],
  draggingId: string,
  targetId: string,
  position: LayerTreeDropPosition
): T[] | null {
  const normalized = normalizeLayerTreeOrder(rawLayers)
  const dragging = normalized.find((l) => l.id === draggingId)
  if (!dragging) return null

  const descendantIds =
    dragging.kind === 'group'
      ? new Set<string>(getDescendantLayerIds(dragging.id, normalized))
      : new Set<string>()
  const movingSubtreeIds = new Set<string>([dragging.id, ...descendantIds])

  // Build top-down tree view (`index 0` = visual TOP, `length - 1` = visual BOTTOM)
  const topDown = [...normalized].reverse()

  if (position === 'root-out' || targetId === '__root_out__') {
    if (!dragging.parentId) return null
    const subtreeTopDown = topDown
      .filter((l) => movingSubtreeIds.has(l.id))
      .map((l) => (l.id === dragging.id ? { ...l, parentId: null } : l))
    const remainingTopDown = topDown.filter((l) => !movingSubtreeIds.has(l.id))
    const nextBottomUp = [...subtreeTopDown, ...remainingTopDown].reverse()
    return normalizeLayerTreeOrder(nextBottomUp)
  }

  if (movingSubtreeIds.has(targetId)) {
    return null
  }

  const target = normalized.find((l) => l.id === targetId)
  if (!target) return null

  let nextParentId: string | null = target.parentId ?? null
  let autoExpandGroupId: string | null = null
  let insertMode: 'above-target' | 'below-target-subtree' | 'top-child-of-group' =
    'above-target'

  if (target.kind === 'group') {
    if (position === 'inside' || (position === 'after' && !target.collapsed)) {
      nextParentId = target.id
      autoExpandGroupId = target.id
      insertMode = 'top-child-of-group'
    } else if (position === 'before') {
      nextParentId = target.parentId ?? null
      insertMode = 'above-target'
    } else {
      nextParentId = target.parentId ?? null
      insertMode = 'below-target-subtree'
    }
  } else {
    nextParentId = target.parentId ?? null
    insertMode = position === 'before' ? 'above-target' : 'below-target-subtree'
  }

  // Cycle guard: `nextParentId` must not be `draggingId` or any of its descendants
  if (nextParentId && movingSubtreeIds.has(nextParentId)) {
    return null
  }

  const subtreeTopDown = topDown
    .filter((l) => movingSubtreeIds.has(l.id))
    .map((l) => (l.id === dragging.id ? { ...l, parentId: nextParentId } : l))

  const remainingTopDown = topDown
    .filter((l) => !movingSubtreeIds.has(l.id))
    .map((l) =>
      autoExpandGroupId && l.id === autoExpandGroupId && l.kind === 'group'
        ? { ...l, collapsed: false }
        : l
    )

  const targetTopIdx = remainingTopDown.findIndex((l) => l.id === target.id)
  if (targetTopIdx < 0) return null

  let insertTopIdx = targetTopIdx
  if (insertMode === 'top-child-of-group') {
    // In top-down order, a group's first child is right after the group header (`targetTopIdx + 1`)
    insertTopIdx = targetTopIdx + 1
  } else if (insertMode === 'above-target') {
    insertTopIdx = targetTopIdx
  } else {
    // Below `target` (and below all of `target`'s descendants if `target` is a group)
    if (target.kind === 'group') {
      const targetDesc = new Set(getDescendantLayerIds(target.id, remainingTopDown))
      let endIdx = targetTopIdx + 1
      while (
        endIdx < remainingTopDown.length &&
        targetDesc.has(remainingTopDown[endIdx]!.id)
      ) {
        endIdx++
      }
      insertTopIdx = endIdx
    } else {
      insertTopIdx = targetTopIdx + 1
    }
  }

  const mergedTopDown = [
    ...remainingTopDown.slice(0, insertTopIdx),
    ...subtreeTopDown,
    ...remainingTopDown.slice(insertTopIdx),
  ]

  const result = normalizeLayerTreeOrder([...mergedTopDown].reverse())

  // Check if anything actually changed (order, parentId, or collapsed)
  const unchanged =
    result.length === normalized.length &&
    result.every((item, idx) => {
      const prev = normalized[idx]!
      return (
        item.id === prev.id &&
        (item.parentId ?? null) === (prev.parentId ?? null) &&
        Boolean(item.collapsed) === Boolean(prev.collapsed)
      )
    })
  return unchanged ? null : result
}
