import api, { route } from '@forge/api';
import type { SourceVisibilityMap } from '@close-call/core';

export interface PermissionGate {
  isSiteAdmin?(): Promise<boolean>;
  resolveIssue?(
    idOrKey: string,
  ): Promise<{ id: string; projectId: string; projectKey: string } | null>;
  visibleTo(viewerAccountId: string, sourceRefs: string[]): Promise<SourceVisibilityMap>;
  isViewerInTeam(
    viewerAccountId: string,
    projectId: string,
    teamDefinition: string,
  ): Promise<boolean>;
  canCreateJiraComponent(projectId: string): Promise<boolean>;
}

async function checkSingleRefAsUser(ref: string): Promise<boolean> {
  try {
    if (ref.startsWith('jira:issue:')) {
      const issueId = ref.slice('jira:issue:'.length);
      const res = await api
        .asUser()
        .requestJira(route`/rest/api/3/issue/${issueId}?fields=summary`);
      return res.ok;
    }

    if (ref.startsWith('jira:comment:')) {
      const parts = ref.split(':');
      const issueId = parts[2];
      const commentId = parts[3];
      if (!issueId || !commentId) return false;
      const res = await api
        .asUser()
        .requestJira(route`/rest/api/3/issue/${issueId}/comment/${commentId}`);
      return res.ok;
    }

    if (ref.startsWith('confluence:page:')) {
      const pageId = ref.slice('confluence:page:'.length);
      const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`);
      return res.ok;
    }

    if (ref.startsWith('confluence:comment:')) {
      const commentId = ref.slice('confluence:comment:'.length);
      const res = await api
        .asUser()
        .requestConfluence(route`/wiki/api/v2/inline-comments/${commentId}`);
      if (res.ok) return true;
      const footerRes = await api
        .asUser()
        .requestConfluence(route`/wiki/api/v2/footer-comments/${commentId}`);
      return footerRes.ok;
    }

    // Bitbucket sources cannot be checked directly from main app; section 3.14 handles via linked Jira issue.
    if (ref.startsWith('bitbucket:')) {
      return false;
    }

    return false;
  } catch {
    return false;
  }
}

export function createForgePermissionGate(): PermissionGate {
  // Invocation-scoped cache per viewer
  const cache = new Map<string, boolean>();

  return {
    async isSiteAdmin() {
      try {
        const response = await api
          .asUser()
          .requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
        if (!response.ok) return false;
        const result = (await response.json()) as {
          permissions?: { ADMINISTER?: { havePermission?: boolean } };
        };
        return result.permissions?.ADMINISTER?.havePermission === true;
      } catch {
        return false;
      }
    },
    async resolveIssue(idOrKey) {
      if (!idOrKey) return null;
      try {
        const response = await api
          .asUser()
          .requestJira(route`/rest/api/3/issue/${idOrKey}?fields=project`);
        if (!response.ok) return null;
        const result = (await response.json()) as {
          id?: string;
          fields?: { project?: { id?: string; key?: string } };
        };
        const project = result.fields?.project;
        if (!result.id || !project?.key || !project.id) return null;
        return { id: result.id, projectId: project.id, projectKey: project.key };
      } catch {
        return null;
      }
    },
    async visibleTo(viewerAccountId: string, sourceRefs: string[]): Promise<SourceVisibilityMap> {
      const unique = Array.from(new Set(sourceRefs.filter(Boolean)));
      const out: SourceVisibilityMap = {};
      const toFetch: string[] = [];

      for (const ref of unique) {
        const key = `${viewerAccountId}:${ref}`;
        if (cache.has(key)) {
          out[ref] = cache.get(key)!;
        } else {
          toFetch.push(ref);
        }
      }

      // Check in bounded batches of 8
      const batchSize = 8;
      for (let i = 0; i < toFetch.length; i += batchSize) {
        const batch = toFetch.slice(i, i + batchSize);
        const results = await Promise.all(batch.map((ref) => checkSingleRefAsUser(ref)));
        for (let j = 0; j < batch.length; j += 1) {
          const ref = batch[j]!;
          const allowed = results[j] === true;
          cache.set(`${viewerAccountId}:${ref}`, allowed);
          out[ref] = allowed;
        }
      }

      return out;
    },

    async isViewerInTeam(
      viewerAccountId: string,
      projectId: string,
      teamDefinition: string,
    ): Promise<boolean> {
      try {
        if (teamDefinition === 'browse' || !teamDefinition) {
          const res = await api
            .asUser()
            .requestJira(
              /^\d+$/.test(projectId)
                ? route`/rest/api/3/mypermissions?projectId=${projectId}&permissions=BROWSE_PROJECTS`
                : route`/rest/api/3/mypermissions?projectKey=${projectId}&permissions=BROWSE_PROJECTS`,
            );
          if (!res.ok) return false;
          const body = (await res.json()) as {
            permissions?: { BROWSE_PROJECTS?: { havePermission?: boolean } };
          };
          return body.permissions?.BROWSE_PROJECTS?.havePermission === true;
        }

        // Explicit group membership check
        const res = await api
          .asUser()
          .requestJira(route`/rest/api/3/user/groups?accountId=${viewerAccountId}`);
        if (!res.ok) return false;
        const groups = (await res.json()) as Array<{ name?: string; groupId?: string }>;
        return groups.some((g) => g.name === teamDefinition || g.groupId === teamDefinition);
      } catch {
        return false;
      }
    },

    async canCreateJiraComponent(projectId: string): Promise<boolean> {
      try {
        const res = await api
          .asUser()
          .requestJira(
            /^\d+$/.test(projectId)
              ? route`/rest/api/3/mypermissions?projectId=${projectId}&permissions=ADMINISTER_PROJECTS`
              : route`/rest/api/3/mypermissions?projectKey=${projectId}&permissions=ADMINISTER_PROJECTS`,
          );
        if (!res.ok) return false;
        const body = (await res.json()) as {
          permissions?: { ADMINISTER_PROJECTS?: { havePermission?: boolean } };
        };
        return body.permissions?.ADMINISTER_PROJECTS?.havePermission === true;
      } catch {
        return false;
      }
    },
  };
}
