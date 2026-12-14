export interface AttributionInput {
  thankerAccountId: string | null;
  mentionedAccountIds: string[];
  parentCommentAuthorId: string | null;
  earlierCommenterIds: string[]; // ordered oldest -> newest
  reviewerWhoRequestedChangesId: string | null;
  recentFailedBuild: boolean;
  failedBuildLayer?: 'ci' | 'tests';
}

export interface AttributionResult {
  catcherAccountId: string | null;
  creditedLayerKey: string | null;
  method:
    | 'mentioned'
    | 'parent_comment'
    | 'earlier_commenter'
    | 'reviewer_changes_requested'
    | 'failed_build'
    | 'unknown';
}

/**
 * Catcher attribution precedence (section 3.3):
 * 1. Mentioned person in the thanks comment (excluding the thanker)
 * 2. Author of the comment being replied to (parent ID in Bitbucket/Confluence, or most recent earlier non-thanker in Jira)
 * 3. Reviewer who requested changes just before the fix
 * 4. Failed build just before the fix -> credits ci or tests layer and NO person
 * The thanker is NEVER the catcher by default.
 */
export function attributeCatcher(input: AttributionInput): AttributionResult {
  const isNotThanker = (id: string | null | undefined): id is string =>
    Boolean(id && id !== input.thankerAccountId);

  // 1. Mentioned person
  for (const mentioned of input.mentionedAccountIds) {
    if (isNotThanker(mentioned)) {
      return {
        catcherAccountId: mentioned,
        creditedLayerKey: null,
        method: 'mentioned',
      };
    }
  }

  // 2a. Parent comment author (Bitbucket / Confluence)
  if (isNotThanker(input.parentCommentAuthorId)) {
    return {
      catcherAccountId: input.parentCommentAuthorId,
      creditedLayerKey: null,
      method: 'parent_comment',
    };
  }

  // 2b. Most recent earlier commenter in Jira who isn't the thanker
  for (let i = input.earlierCommenterIds.length - 1; i >= 0; i -= 1) {
    const candidate = input.earlierCommenterIds[i];
    if (isNotThanker(candidate)) {
      return {
        catcherAccountId: candidate,
        creditedLayerKey: null,
        method: 'earlier_commenter',
      };
    }
  }

  // 3. Reviewer who requested changes
  if (isNotThanker(input.reviewerWhoRequestedChangesId)) {
    return {
      catcherAccountId: input.reviewerWhoRequestedChangesId,
      creditedLayerKey: 'human_review',
      method: 'reviewer_changes_requested',
    };
  }

  // 4. Failed build just before the fix
  if (input.recentFailedBuild) {
    return {
      catcherAccountId: null,
      creditedLayerKey: input.failedBuildLayer ?? 'ci',
      method: 'failed_build',
    };
  }

  return {
    catcherAccountId: null,
    creditedLayerKey: null,
    method: 'unknown',
  };
}
