/**
 * Trust rules borrowed from NASA ASRS (section 3.13).
 * Enforced in code and unit tested. Never allow resolvers to bypass these.
 */

export const FORBIDDEN_BLAME_KEYS = new Set([
  'introducedBy',
  'introduced_by',
  'authorOfBug',
  'bugAuthor',
  'culprit',
  'blamedAccountId',
  'offenderAccountId',
]);

export function formatCatcherDisplay(params: {
  viewerInTeam: boolean;
  catcherName: string | null;
  catcherHidden: boolean;
  confidential: boolean;
  isDemo?: boolean;
  demoCatcherName?: string | null;
}): string {
  if (params.confidential) {
    return 'Confidential';
  }
  if (params.catcherHidden) {
    return 'one person';
  }
  if (!params.viewerInTeam) {
    return 'one person';
  }
  if (params.isDemo && params.demoCatcherName) {
    return params.demoCatcherName;
  }
  return params.catcherName && params.catcherName.trim().length > 0
    ? params.catcherName
    : 'one person';
}

export function canViewSuggestion(params: {
  viewerAccountId: string | null;
  visibleToAccountId: string | null;
  status: string;
}): boolean {
  if (params.status !== 'suggested') return true;
  if (!params.viewerAccountId || !params.visibleToAccountId) return false;
  return params.viewerAccountId === params.visibleToAccountId;
}

export function canShowCrossTeamAggregate(
  nonDemoCloseCallCount: number,
  minGroupSize: number,
): boolean {
  return nonDemoCloseCallCount >= Math.max(5, minGroupSize);
}

export function assertTeamOnlyAccess(viewerInTeam: boolean, featureName: string): void {
  if (!viewerInTeam) {
    throw new Error(`${featureName} is restricted to members of this project's team.`);
  }
}

export function containsNoBlameFields(obj: unknown): boolean {
  if (!obj || typeof obj !== 'object') return true;
  if (Array.isArray(obj)) {
    return obj.every((item) => containsNoBlameFields(item));
  }
  for (const [key, value] of Object.entries(obj)) {
    if (FORBIDDEN_BLAME_KEYS.has(key)) return false;
    if (!containsNoBlameFields(value)) return false;
  }
  return true;
}

/**
 * Strip any accidental @mentions or "depends on" phrasing from advisories/guardrails.
 */
export function sanitizeTrustWording(text: string): string {
  return text
    .replace(/@[A-Za-z0-9._-]+/g, 'a reviewer')
    .replace(/\bdepends on\b/gi, 'first spotted by')
    .replace(/\bprevented an outage\b/gi, 'stopped a pre-release problem')
    .trim();
}
