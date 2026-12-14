import type {
  PatternTimelineEvent,
  PatternTimelineResponse,
  ProtectionStatus,
  TimelineEventKind,
} from '@close-call/contracts';

export interface TimelineRawEvent {
  id: string;
  occurredAt: string;
  kind: TimelineEventKind;
  title: string;
  description: string;
  faultVectorName: string | null;
  defenseLayerName: string | null;
  safeguardStatusAtPoint: ProtectionStatus;
  isDemo: boolean;
}

/**
 * Live incident reconstruction timeline builder (#11):
 * Reconstructs the chronological evolution of a pattern WITHOUT attributing to individuals.
 * Clearly separates historical milestones from current safeguard status.
 */
export function buildPatternTimeline(params: {
  projectId: string;
  faultVectorName: string | null;
  currentStatus: ProtectionStatus;
  rawEvents: TimelineRawEvent[];
}): PatternTimelineResponse {
  const ordered = [...params.rawEvents].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));

  const events: PatternTimelineEvent[] = ordered.map((ev, idx) => ({
    ...ev,
    isCurrent: idx === ordered.length - 1,
  }));

  const milestoneKinds = new Set<TimelineEventKind>([
    'safeguard_introduced',
    'challenge_demonstrated',
    'protection_lost',
    'challenge_revised',
    'independent_catch',
  ]);

  const historicalMilestones = events
    .filter((ev) => milestoneKinds.has(ev.kind))
    .map((ev) => ({
      label: ev.title,
      occurredAt: ev.occurredAt,
    }));

  return {
    projectId: params.projectId,
    faultVectorName: params.faultVectorName,
    events,
    currentStatus: params.currentStatus,
    historicalMilestones,
    hasDemoData: events.some((ev) => ev.isDemo),
  };
}
