import type {
  ChallengeExample,
  CrossTeamVerificationMatrix,
  TeamVerificationCell,
  VerificationOutcome,
} from '@close-call/contracts';

export interface TeamVerificationRecordInput {
  projectId: string;
  teamLabel: string;
  exampleIndex: number;
  outcome: VerificationOutcome;
  provenance: 'ci_confirmed' | 'attested' | 'recorded' | 'unverified';
  challengeRevision: number;
  verifiedAt: string | null;
  sharedApproved: boolean;
  commitSha: string | null;
}

/**
 * Cross-team executable safety knowledge matrix (#2):
 * Combines approved behavioral examples with independent per-team verification results.
 * Privacy rule: outside projects the viewer can browse, ONLY explicitly shared_approved outcomes
 * are shown, and repo/commit details stay hidden (`viewerCanInspectDetails: false`).
 */
export function buildCrossTeamVerificationMatrix(params: {
  challengeId: string;
  challengeRevision: number;
  areaName: string | null;
  examples: ChallengeExample[];
  teams: Array<{ projectId: string; teamLabel: string }>;
  records: TeamVerificationRecordInput[];
  viewerAccessibleProjectIds: Set<string>;
  isDemo: boolean;
}): CrossTeamVerificationMatrix {
  const byTeamAndExample = new Map<string, TeamVerificationRecordInput>();
  for (const r of params.records) {
    byTeamAndExample.set(`${r.projectId}:${r.exampleIndex}`, r);
  }

  const rows = params.examples.map((ex, idx) => {
    const cells: TeamVerificationCell[] = params.teams.map((team) => {
      const canInspect = params.viewerAccessibleProjectIds.has(team.projectId);
      const rec = byTeamAndExample.get(`${team.projectId}:${idx}`);
      if (!rec || (!canInspect && !rec.sharedApproved)) {
        return {
          projectId: team.projectId,
          teamLabel: team.teamLabel,
          outcome: 'unverified',
          provenance: 'unverified',
          challengeRevision: params.challengeRevision,
          verifiedAt: null,
          sharedApproved: false,
          viewerCanInspectDetails: canInspect,
          commitSha: null,
        };
      }
      return {
        projectId: team.projectId,
        teamLabel: team.teamLabel,
        outcome: rec.outcome,
        provenance: rec.provenance,
        challengeRevision: rec.challengeRevision,
        verifiedAt: rec.verifiedAt,
        sharedApproved: rec.sharedApproved,
        viewerCanInspectDetails: canInspect,
        commitSha: canInspect ? rec.commitSha : null,
      };
    });

    return {
      exampleIndex: idx,
      exampleLabel: ex.label,
      sequence: ex.sequence,
      expected: ex.expected,
      cells,
    };
  });

  return {
    challengeId: params.challengeId,
    challengeRevision: params.challengeRevision,
    areaName: params.areaName,
    teams: params.teams,
    rows,
    isDemo: params.isDemo,
  };
}
