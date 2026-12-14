export interface ExistingCloseCallForMerge {
  id: string;
  issueId: string | null;
  prRef: string | null;
  areaId: string | null;
  faultVectorId: string | null;
  saveLayerId: string | null;
  catcherAccountId: string | null;
  occurredAt: string; // ISO
  sourceRefs: string[];
  linkedMergeCommit?: string | null;
}

export interface IncomingSignalForMerge {
  issueId: string | null;
  prRef: string | null;
  areaId: string | null;
  faultVectorId: string | null;
  saveLayerId: string | null;
  catcherAccountId: string | null;
  occurredAt: string;
  sourceRef: string;
  revertedCommit?: string | null;
}

export interface MergeDecision {
  mergeIntoId: string | null;
  reason: 'shared_source_ref' | 'revert_of_linked_merge' | 'same_item_within_7d' | 'new_record';
  needsCatcherInput: boolean;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function compatibleNullable(a: string | null, b: string | null): boolean {
  if (!a || !b) return true;
  return a === b;
}

function hasDisagreement(
  existing: ExistingCloseCallForMerge,
  incoming: IncomingSignalForMerge,
): boolean {
  const layerDiffers =
    Boolean(existing.saveLayerId && incoming.saveLayerId) &&
    existing.saveLayerId !== incoming.saveLayerId;
  const catcherDiffers =
    Boolean(existing.catcherAccountId && incoming.catcherAccountId) &&
    existing.catcherAccountId !== incoming.catcherAccountId;
  return layerDiffers || catcherDiffers;
}

export function decideMerge(
  existingList: ExistingCloseCallForMerge[],
  incoming: IncomingSignalForMerge,
): MergeDecision {
  // 1. Exact shared source ref
  for (const existing of existingList) {
    if (existing.sourceRefs.includes(incoming.sourceRef)) {
      return {
        mergeIntoId: existing.id,
        reason: 'shared_source_ref',
        needsCatcherInput: hasDisagreement(existing, incoming),
      };
    }
  }

  // 2. Revert of an already-linked merge commit
  if (incoming.revertedCommit) {
    for (const existing of existingList) {
      if (existing.linkedMergeCommit && existing.linkedMergeCommit === incoming.revertedCommit) {
        return {
          mergeIntoId: existing.id,
          reason: 'revert_of_linked_merge',
          needsCatcherInput: hasDisagreement(existing, incoming),
        };
      }
    }
  }

  // 3. Same work item or PR within 7 days with compatible area and fault vector
  const incomingMs = Date.parse(incoming.occurredAt);
  for (const existing of existingList) {
    const sameIssue = Boolean(incoming.issueId && existing.issueId === incoming.issueId);
    const samePr = Boolean(incoming.prRef && existing.prRef === incoming.prRef);
    if (!sameIssue && !samePr) continue;

    const existingMs = Date.parse(existing.occurredAt);
    if (!Number.isFinite(incomingMs) || !Number.isFinite(existingMs)) continue;
    if (Math.abs(incomingMs - existingMs) > SEVEN_DAYS_MS) continue;

    if (
      compatibleNullable(existing.areaId, incoming.areaId) &&
      compatibleNullable(existing.faultVectorId, incoming.faultVectorId)
    ) {
      return {
        mergeIntoId: existing.id,
        reason: 'same_item_within_7d',
        needsCatcherInput: hasDisagreement(existing, incoming),
      };
    }
  }

  return {
    mergeIntoId: null,
    reason: 'new_record',
    needsCatcherInput: false,
  };
}
