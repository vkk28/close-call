/**
 * Pure permission decision rules (section 3.14).
 * The platform layer supplies per-source visibility facts checked asUser().
 */

export const RESTRICTED_STUB_TEXT = '1 close call from a restricted source';

export interface SourceVisibilityMap {
  [sourceRef: string]: boolean;
}

export function isCloseCallVisibleToViewer(params: {
  sourceRefs: string[];
  linkedJiraIssueRef: string | null;
  isBitbucketSourced: boolean;
  isJsmInternalComment: boolean;
  isCustomerFacingSurface: boolean;
  isDemo: boolean;
  visibility: SourceVisibilityMap;
}): { visible: boolean; stubText: string | null } {
  // JSM internal comments never appear on customer-facing surfaces
  if (params.isJsmInternalComment && params.isCustomerFacingSurface) {
    return { visible: false, stubText: null };
  }

  // Demo records are visible to anyone who can view the demo project
  if (params.isDemo) {
    return { visible: true, stubText: null };
  }

  // Bitbucket-sourced close calls show consequence in Jira only if linked Jira issue is visible
  if (params.isBitbucketSourced) {
    if (params.linkedJiraIssueRef && params.visibility[params.linkedJiraIssueRef] === true) {
      return { visible: true, stubText: null };
    }
    return { visible: false, stubText: RESTRICTED_STUB_TEXT };
  }

  // For Jira / Confluence / MCP sources: visible if at least one source is visible right now
  if (params.sourceRefs.length === 0) {
    return { visible: true, stubText: null };
  }

  const anyVisible = params.sourceRefs.some((ref) => params.visibility[ref] === true);
  return anyVisible
    ? { visible: true, stubText: null }
    : { visible: false, stubText: RESTRICTED_STUB_TEXT };
}

/**
 * Exposure check rule (section 3.14):
 * Conclusions that rest on ANY source the viewer cannot open are hidden too,
 * not just their quotes.
 */
export function filterConclusionByVisibility<
  T extends {
    verdict: string;
    explanation: string;
    citations: Array<{ sourceRef: string; quote: string }>;
    openQuestion?: string | null;
  },
>(
  answer: T | null,
  visibility: SourceVisibilityMap,
): (T & { hiddenDueToPermissions?: boolean }) | null {
  if (!answer) return null;
  if (answer.citations.length === 0) return answer;

  const hasHiddenDependency = answer.citations.some((c) => visibility[c.sourceRef] !== true);
  if (hasHiddenDependency) {
    return {
      ...answer,
      verdict: 'unknown',
      explanation: 'Hidden because this assessment relies on a source you cannot access.',
      citations: [],
      openQuestion: null,
      hiddenDueToPermissions: true,
    };
  }

  return answer;
}
