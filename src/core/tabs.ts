import { CircuitDocument, ProjectDocument } from './types';

/**
 * Resolve the list of currently open tab circuit IDs.
 * Explicitly distinguishes an empty array `[]` (all tabs closed) from `undefined` (legacy projects).
 */
export function resolveOpenTabIds(
  project: Pick<ProjectDocument, 'openTabIds' | 'circuits'>,
): string[] {
  if (Array.isArray(project.openTabIds)) {
    return project.openTabIds.filter((id) => Boolean(project.circuits[id]));
  }
  return Object.keys(project.circuits).filter((id) => !project.circuits[id]?.isStub);
}

/**
 * Pick the next active circuit ID after closing or removing `closedId`, preferring the most
 * recently visited tab still present in `remainingTabs`. Returns `''` when no tabs remain open.
 */
export function pickNextActiveTab(
  closedId: string,
  remainingTabs: string[],
  tabHistory: string[],
  circuits: Record<string, CircuitDocument>,
): { activeCircuitId: string; tabHistory: string[] } {
  const nextHistory = tabHistory.filter((id) => id !== closedId);
  if (remainingTabs.length === 0) {
    return { activeCircuitId: '', tabHistory: nextHistory };
  }
  for (let i = nextHistory.length - 1; i >= 0; i--) {
    const cand = nextHistory[i];
    if (cand !== closedId && remainingTabs.includes(cand) && circuits[cand]) {
      return { activeCircuitId: cand, tabHistory: nextHistory };
    }
  }
  const fallback = remainingTabs[remainingTabs.length - 1] ?? '';
  return { activeCircuitId: fallback, tabHistory: nextHistory };
}

/**
 * Purely close a tab without deleting the underlying module definition from `project.circuits`.
 * Allows closing down to 0 open tabs (`openTabIds: []`, `activeCircuitId: ''`).
 */
export function closeCircuitTabState(
  project: ProjectDocument,
  circuitId: string,
  tabHistory: string[],
): { openTabIds: string[]; activeCircuitId: string; tabHistory: string[] } {
  const curTabs = resolveOpenTabIds(project);
  const nextTabs = curTabs.filter((id) => id !== circuitId);

  if (project.activeCircuitId !== circuitId) {
    const stillValid =
      Boolean(project.activeCircuitId) &&
      nextTabs.includes(project.activeCircuitId) &&
      Boolean(project.circuits[project.activeCircuitId]);
    return {
      openTabIds: nextTabs,
      activeCircuitId: stillValid ? project.activeCircuitId : (nextTabs[nextTabs.length - 1] ?? ''),
      tabHistory: tabHistory.filter((id) => id !== circuitId),
    };
  }

  const picked = pickNextActiveTab(circuitId, nextTabs, tabHistory, project.circuits);
  return {
    openTabIds: nextTabs,
    activeCircuitId: picked.activeCircuitId,
    tabHistory: picked.tabHistory,
  };
}

/**
 * Reorder open tabs by moving `fromCircuitId` before or after `toCircuitId`.
 * Returns a new array without mutating `project`.
 */
export function reorderOpenTabIds(
  project: Pick<ProjectDocument, 'openTabIds' | 'circuits'>,
  fromCircuitId: string,
  toCircuitId: string,
  position: 'before' | 'after' = 'before',
): string[] {
  const tabs = resolveOpenTabIds(project);
  if (fromCircuitId === toCircuitId) return tabs;
  const fromIdx = tabs.indexOf(fromCircuitId);
  if (fromIdx === -1 || !tabs.includes(toCircuitId)) return tabs;

  const next = tabs.slice();
  next.splice(fromIdx, 1);
  const targetIdx = next.indexOf(toCircuitId);
  if (targetIdx === -1) return tabs;
  const insertAt = position === 'after' ? targetIdx + 1 : targetIdx;
  next.splice(insertAt, 0, fromCircuitId);
  return next;
}

/**
 * Sort a list of IDs according to an optional saved order array, appending any IDs not yet
 * present in `savedOrder` while preserving their original relative order.
 */
export function sortIdsByOrder(ids: string[], savedOrder?: string[]): string[] {
  if (!Array.isArray(savedOrder) || savedOrder.length === 0) return ids.slice();
  const present = new Set(ids);
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const id of savedOrder) {
    if (present.has(id) && !seen.has(id)) {
      ordered.push(id);
      seen.add(id);
    }
  }
  for (const id of ids) {
    if (!seen.has(id)) {
      ordered.push(id);
      seen.add(id);
    }
  }
  return ordered;
}

/**
 * Reorder an arbitrary ID list by moving `fromId` before or after `toId`.
 */
export function reorderIdList(
  allIds: string[],
  savedOrder: string[] | undefined,
  fromId: string,
  toId: string,
  position: 'before' | 'after' = 'before',
): string[] {
  const list = sortIdsByOrder(allIds, savedOrder);
  if (fromId === toId) return list;
  const fromIdx = list.indexOf(fromId);
  if (fromIdx === -1 || !list.includes(toId)) return list;

  const next = list.slice();
  next.splice(fromIdx, 1);
  const targetIdx = next.indexOf(toId);
  if (targetIdx === -1) return list;
  const insertAt = position === 'after' ? targetIdx + 1 : targetIdx;
  next.splice(insertAt, 0, fromId);
  return next;
}

/**
 * Given a visible ordered list of sibling IDs, the currently dragged `fromId`,
 * and a candidate insertion boundary `slotIndex` (0 .. siblingIds.length),
 * returns the normalized effective slot index, or `null` if dropping at that
 * boundary would leave the list unchanged (adjacent to `fromId`).
 */
export function normalizeReorderSlot(
  siblingIds: string[],
  fromId: string,
  slotIndex: number,
): number | null {
  const fromIdx = siblingIds.indexOf(fromId);
  if (fromIdx === -1) return null;
  const clamped = Math.max(0, Math.min(siblingIds.length, slotIndex));
  if (clamped === fromIdx || clamped === fromIdx + 1) return null;
  return clamped;
}

/**
 * Converts a normalized insertion slot index (0 .. siblingIds.length) into
 * the `(targetId, position)` pair expected by `reorderIdList`.
 */
export function reorderSlotToTarget(
  siblingIds: string[],
  slotIndex: number,
): { targetId: string; position: 'before' | 'after' } | null {
  if (siblingIds.length === 0) return null;
  if (slotIndex < siblingIds.length) {
    return { targetId: siblingIds[Math.max(0, slotIndex)], position: 'before' };
  }
  return { targetId: siblingIds[siblingIds.length - 1], position: 'after' };
}
