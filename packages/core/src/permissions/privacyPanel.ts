import type { PrivacyHandlingRow, PrivacyInspectionResponse } from '@close-call/contracts';

export const VERIFIED_PRIVACY_ROWS: readonly PrivacyHandlingRow[] = [
  {
    information: 'Original comments',
    handling: 'Retrieved only when permitted by the viewer’s current Jira/Confluence permissions',
    verified: true,
  },
  {
    information: 'Source code and diffs',
    handling:
      'Processed transiently in memory inside Atlassian; never stored in Forge SQL or logs. In public rules-only mode, zero code or diffs leave Atlassian',
    verified: true,
  },
  {
    information: 'Optional external AI provider (Gemini)',
    handling:
      'Off by default on public installs (rules-only inside Atlassian; zero project text sent externally). Only if explicitly enabled in an eligible environment is bounded text sent transiently to Google under Google’s terms; prompts and responses are never retained in Forge SQL or logs',
    verified: true,
  },
  {
    information: 'Approved behavioral lesson',
    handling: 'Stored in controlled, deidentified form after human confirmation',
    verified: true,
  },
  {
    information: 'Raw private citations',
    handling: 'Reconstructed at read time from currently accessible sources via SHA-256 locators',
    verified: true,
  },
  {
    information: 'Individual identity across teams',
    handling: 'Never shared across team boundaries; who introduced a problem is never recorded',
    verified: true,
  },
  {
    information: 'Verification results',
    handling: 'Structured pass/fail evidence and test IDs only; no raw runner output retained',
    verified: true,
  },
] as const;

/**
 * Builds the "What Close Call knows" inspection payload (#13),
 * reflecting verified runtime guarantees and the current viewer's actual permissions.
 */
export function buildPrivacyInspection(params: {
  viewerInTeam: boolean;
  accessibleSourcesCount: number;
  restrictedSourcesCount: number;
  deidentifiedLessonsCount: number;
}): PrivacyInspectionResponse {
  const parts: string[] = [];
  parts.push(
    params.viewerInTeam
      ? 'You have team-level access to this project.'
      : 'You are viewing outside the project team; catcher names and team-only views are hidden.',
  );
  parts.push(
    `Accessible records: ${params.accessibleSourcesCount}. Restricted sources withheld: ${params.restrictedSourcesCount}.`,
  );
  if (params.deidentifiedLessonsCount > 0) {
    parts.push(
      `${params.deidentifiedLessonsCount} explicitly approved, deidentified shared lesson(s) available.`,
    );
  }

  return {
    viewerInTeam: params.viewerInTeam,
    accessibleSourcesCount: params.accessibleSourcesCount,
    restrictedSourcesCount: params.restrictedSourcesCount,
    deidentifiedLessonsCount: params.deidentifiedLessonsCount,
    rows: [...VERIFIED_PRIVACY_ROWS],
    viewerAccessSummary: parts.join(' '),
  };
}
