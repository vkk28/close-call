import type {
  DependencyDirectness,
  DependencyEdge,
  DependencyIntelligenceResponse,
  DependencyNode,
  OpenWorkAtRisk,
  ProtectionStatus,
} from '@close-call/contracts';

export interface DependencySourceInput {
  projectId: string;
  graphAvailable: boolean;
  graphFallbackNotice: string | null;
  restrictedCount: number;
  nearMisses: Array<{
    id: string;
    consequence: string;
    areaName: string;
    safeguardStatus: ProtectionStatus;
    isDemo: boolean;
  }>;
  affectedTeams: Array<{
    projectId: string;
    areaName: string;
    directness: DependencyDirectness;
    reason: string;
    supportingRecordRef: string | null;
    hasException: boolean;
    exceptionSummary: string | null;
    safeguardStatus: ProtectionStatus;
    isDemo: boolean;
  }>;
  openWorkItems: Array<{
    issueKey: string;
    summary: string;
    projectId: string;
    areaName: string;
    directness: DependencyDirectness;
    safeguardStatus: ProtectionStatus;
    supportingRecordRef: string | null;
    isDemo: boolean;
  }>;
  revisedRules: Array<{
    challengeId: string;
    revision: number;
    label: string;
    projectId: string;
    isDemo: boolean;
  }>;
}

/**
 * Live organizational dependency intelligence builder (#4):
 * Turns Teamwork Graph / fallback relationships into an explainable graph answering:
 * "Which changes currently in review depend on a safeguard that has stopped working?"
 */
export function buildDependencyIntelligence(
  input: DependencySourceInput,
): DependencyIntelligenceResponse {
  const nodes: DependencyNode[] = [];
  const edges: DependencyEdge[] = [];
  const nodeIds = new Set<string>();
  const addNode = (node: DependencyNode) => {
    if (!nodeIds.has(node.id)) {
      nodeIds.add(node.id);
      nodes.push(node);
    }
  };

  for (const nm of input.nearMisses) {
    const nmNodeId = `nm:${nm.id}`;
    const areaNodeId = `area:${nm.areaName.toLowerCase()}`;
    addNode({
      id: nmNodeId,
      kind: 'near_miss',
      label: nm.consequence,
      status: nm.safeguardStatus,
      projectId: input.projectId,
      recordRef: nm.id,
      isDemo: nm.isDemo,
    });
    addNode({
      id: areaNodeId,
      kind: 'area',
      label: nm.areaName,
      status: nm.safeguardStatus,
      projectId: input.projectId,
      recordRef: null,
      isDemo: nm.isDemo,
    });
    edges.push({
      fromId: nmNodeId,
      toId: areaNodeId,
      directness: input.graphAvailable ? 'direct_graph' : 'area_clue_fallback',
      whyItMatters: `Confirmed near miss recorded in area "${nm.areaName}".`,
      supportingRecordRef: nm.id,
      affectedSafeguardStatus: nm.safeguardStatus,
      recommendedNextAction:
        nm.safeguardStatus === 'protection_lost'
          ? 'Investigate lost protection and replay the challenge on the normal build.'
          : 'Keep monitoring normal-build test selection for this safeguard.',
    });
  }

  for (const team of input.affectedTeams) {
    const areaNodeId = `area:${team.areaName.toLowerCase()}`;
    const svcNodeId = `service:${team.projectId}`;
    addNode({
      id: areaNodeId,
      kind: 'area',
      label: team.areaName,
      status: team.safeguardStatus,
      projectId: input.projectId,
      recordRef: null,
      isDemo: team.isDemo,
    });
    addNode({
      id: svcNodeId,
      kind: 'service',
      label: `${team.projectId} service`,
      status: team.safeguardStatus,
      projectId: team.projectId,
      recordRef: team.supportingRecordRef,
      isDemo: team.isDemo,
    });
    edges.push({
      fromId: areaNodeId,
      toId: svcNodeId,
      directness: team.directness,
      whyItMatters: team.reason,
      supportingRecordRef: team.supportingRecordRef,
      affectedSafeguardStatus: team.safeguardStatus,
      recommendedNextAction: team.hasException
        ? 'Verify shared behavioral cases preserve this team’s documented exception.'
        : 'Assess exposure and verify the approved challenge cases in this team’s repository.',
    });

    if (team.hasException && team.exceptionSummary) {
      const polNodeId = `policy:${team.projectId}`;
      addNode({
        id: polNodeId,
        kind: 'policy',
        label: team.exceptionSummary,
        status: null,
        projectId: team.projectId,
        recordRef: team.supportingRecordRef,
        isDemo: team.isDemo,
      });
      edges.push({
        fromId: svcNodeId,
        toId: polNodeId,
        directness: team.directness,
        whyItMatters: 'Documented legitimate exception that a blanket fix would break.',
        supportingRecordRef: team.supportingRecordRef,
        affectedSafeguardStatus: team.safeguardStatus,
        recommendedNextAction: 'Include contrasting exception case in the shared challenge.',
      });
    }
  }

  const openWorkAtRisk: OpenWorkAtRisk[] = [];
  for (const work of input.openWorkItems) {
    const svcNodeId = `service:${work.projectId}`;
    const workNodeId = `work:${work.issueKey}`;
    addNode({
      id: svcNodeId,
      kind: 'service',
      label: `${work.projectId} service`,
      status: work.safeguardStatus,
      projectId: work.projectId,
      recordRef: null,
      isDemo: work.isDemo,
    });
    addNode({
      id: workNodeId,
      kind: 'open_work',
      label: `${work.issueKey}: ${work.summary}`,
      status: work.safeguardStatus,
      projectId: work.projectId,
      recordRef: `jira:issue:${work.issueKey}`,
      isDemo: work.isDemo,
    });

    const isAtRisk =
      work.safeguardStatus === 'protection_lost' ||
      work.safeguardStatus === 'needs_recheck' ||
      work.safeguardStatus === 'unverified';

    const why =
      work.safeguardStatus === 'protection_lost'
        ? `Open work item touches "${work.areaName}" while its safeguard currently reports Protection lost.`
        : work.safeguardStatus === 'needs_recheck'
          ? `Open work item touches "${work.areaName}" whose safeguard requires revalidation.`
          : `Open work item touches "${work.areaName}" with unverified protection.`;

    const nextAction =
      work.safeguardStatus === 'protection_lost'
        ? 'Run a pre-flight check and restore normal-build challenge protection before shipping.'
        : 'Run the shared behavioral challenge or fire drill on this change.';

    edges.push({
      fromId: svcNodeId,
      toId: workNodeId,
      directness: work.directness,
      whyItMatters: why,
      supportingRecordRef: work.supportingRecordRef ?? `jira:issue:${work.issueKey}`,
      affectedSafeguardStatus: work.safeguardStatus,
      recommendedNextAction: nextAction,
    });

    if (isAtRisk) {
      openWorkAtRisk.push({
        issueKey: work.issueKey,
        summary: work.summary,
        projectId: work.projectId,
        areaName: work.areaName,
        safeguardStatus: work.safeguardStatus,
        directness: work.directness,
        whyItMatters: why,
        recommendedNextAction: nextAction,
      });
    }
  }

  for (const rule of input.revisedRules) {
    const ruleNodeId = `rule:${rule.challengeId}:r${rule.revision}`;
    addNode({
      id: ruleNodeId,
      kind: 'revised_rule',
      label: `${rule.label} (rev ${rule.revision})`,
      status: 'protected',
      projectId: rule.projectId,
      recordRef: rule.challengeId,
      isDemo: rule.isDemo,
    });
    for (const team of input.affectedTeams) {
      if (team.hasException) {
        edges.push({
          fromId: `policy:${team.projectId}`,
          toId: ruleNodeId,
          directness: team.directness,
          whyItMatters: 'Approved contrasting pair reconciled both teams into one shared rule.',
          supportingRecordRef: rule.challengeId,
          affectedSafeguardStatus: 'protected',
          recommendedNextAction: 'Verify every participating repository against this rule revision.',
        });
      }
    }
  }

  // Sort open work at risk: protection_lost first
  const priority: Record<ProtectionStatus, number> = {
    protection_lost: 0,
    needs_recheck: 1,
    inconclusive: 2,
    unverified: 3,
    protected: 4,
  };
  openWorkAtRisk.sort((a, b) => priority[a.safeguardStatus] - priority[b.safeguardStatus]);

  return {
    projectId: input.projectId,
    graphAvailable: input.graphAvailable,
    graphFallbackNotice: input.graphFallbackNotice,
    nodes,
    edges,
    openWorkAtRisk,
    restrictedCount: input.restrictedCount,
    hasDemoData: nodes.some((n) => n.isDemo),
  };
}
