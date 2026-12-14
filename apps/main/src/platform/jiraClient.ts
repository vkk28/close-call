import api, { route } from '@forge/api';

export interface JiraCommentData {
  id: string;
  bodyText: string;
  authorAccountId: string | null;
  authorDisplayName: string | null;
  updated: string;
  created: string;
  mentionedAccountIds: string[];
  isInternalJsm: boolean;
  hasRestriction: boolean;
}

export interface JiraIssueData {
  id: string;
  key: string;
  projectId: string;
  projectKey: string;
  summary: string;
  descriptionText: string;
  issueTypeName: string;
  labels: string[];
  componentIds: string[];
  componentNames: string[];
  fixVersions: Array<{ id: string; name: string; released: boolean; releaseDate: string | null }>;
  environmentText: string;
  comments: JiraCommentData[];
}

export interface ProductApiClient {
  getJiraIssueAsApp(issueIdOrKey: string): Promise<JiraIssueData | null>;
  getJiraCommentAsApp(issueId: string, commentId: string): Promise<JiraCommentData | null>;
  getConfluenceCommentAsApp(
    commentId: string,
    isInline?: boolean,
  ): Promise<{
    id: string;
    pageId: string;
    bodyText: string;
    authorAccountId: string | null;
    parentCommentId: string | null;
    resolutionStatus: string | null;
    updatedAt: string;
  } | null>;
  getUserDisplayName(accountId: string): Promise<string | null>;
  createWorkItemAsUser(params: {
    projectIdOrKey: string;
    summary: string;
    description: string;
    issueTypeName?: string;
    linkToIssueId?: string | null;
  }): Promise<{ id: string; key: string } | null>;
  createJiraComponentAsUser(params: {
    projectIdOrKey: string;
    name: string;
    description?: string;
  }): Promise<{ id: string; name: string } | null>;
  addJiraCommentAsUser(issueIdOrKey: string, text: string): Promise<string | null>;
  addGenericNoticeCommentAsApp(issueIdOrKey: string, text: string): Promise<string | null>;
  listProjectVersionsAsApp(
    projectIdOrKey: string,
  ): Promise<Array<{ id: string; name: string; released: boolean; releaseDate: string | null }>>;
  searchJiraIssuesAsApp(jql: string, maxResults: number): Promise<JiraIssueData[]>;
  searchJiraBackfillPageAsApp?(jql: string, nextPageToken?: string): Promise<{
    issues: JiraIssueData[];
    nextPageToken?: string;
  }>;
  searchJiraIssuesAsUser(jql: string, maxResults: number): Promise<JiraIssueData[]>;
  searchConfluencePagesAsUser(
    cql: string,
    limit: number,
  ): Promise<Array<{ id: string; title: string; version: number | null; updatedAt: string | null; bodyText: string }>>;
  createConfluenceDraftAsApp(params: {
    spaceId: string;
    title: string;
    bodyHtml: string;
  }): Promise<{ id: string } | null>;
}

/** Recursively extract plain text & account mentions from Atlassian Document Format (ADF) or HTML. */
export function extractTextAndMentionsFromAdf(node: unknown): {
  text: string;
  mentionedAccountIds: string[];
} {
  if (typeof node === 'string') {
    const plain = node
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return { text: plain, mentionedAccountIds: [] };
  }
  if (!node || typeof node !== 'object') {
    return { text: '', mentionedAccountIds: [] };
  }

  const mentions = new Set<string>();
  const parts: string[] = [];

  const walk = (cur: unknown) => {
    if (!cur || typeof cur !== 'object') return;
    const obj = cur as Record<string, unknown>;
    if (obj['type'] === 'text' && typeof obj['text'] === 'string') {
      parts.push(obj['text']);
    }
    if (obj['type'] === 'mention') {
      const attrs = obj['attrs'] as Record<string, unknown> | undefined;
      if (typeof attrs?.['id'] === 'string') {
        mentions.add(attrs['id']);
      }
      if (typeof attrs?.['text'] === 'string') {
        parts.push(attrs['text']);
      }
    }
    if (Array.isArray(obj['content'])) {
      for (const child of obj['content']) {
        walk(child);
      }
      if (obj['type'] === 'paragraph' || obj['type'] === 'heading' || obj['type'] === 'listItem') {
        parts.push('\n');
      }
    }
  };

  walk(node);
  return {
    text: parts.join(' ').replace(/[ \t]+/g, ' ').replace(/\n+/g, '\n').trim(),
    mentionedAccountIds: Array.from(mentions),
  };
}

function makeAdfDoc(text: string): Record<string, unknown> {
  const paragraphs = text.split('\n').filter((line) => line.trim().length > 0);
  return {
    type: 'doc',
    version: 1,
    content: (paragraphs.length > 0 ? paragraphs : [text]).map((p) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: p }],
    })),
  };
}

function parseJiraCommentJson(raw: Record<string, unknown>): JiraCommentData {
  const extracted = extractTextAndMentionsFromAdf(raw['body']);
  const author = raw['author'] as Record<string, unknown> | undefined;
  const visibility = raw['visibility'] as Record<string, unknown> | undefined;
  return {
    id: String(raw['id'] ?? ''),
    bodyText: extracted.text,
    authorAccountId: typeof author?.['accountId'] === 'string' ? author['accountId'] : null,
    authorDisplayName: typeof author?.['displayName'] === 'string' ? author['displayName'] : null,
    updated: String(raw['updated'] ?? raw['created'] ?? new Date().toISOString()),
    created: String(raw['created'] ?? new Date().toISOString()),
    mentionedAccountIds: extracted.mentionedAccountIds,
    isInternalJsm: raw['jsdPublic'] === false,
    hasRestriction: Boolean(visibility && (visibility['type'] || visibility['value'])),
  };
}

function parseJiraIssueJson(raw: Record<string, unknown>): JiraIssueData {
  const fields = (raw['fields'] ?? {}) as Record<string, unknown>;
  const project = (fields['project'] ?? {}) as Record<string, unknown>;
  const issueType = (fields['issuetype'] ?? {}) as Record<string, unknown>;
  const components = Array.isArray(fields['components'])
    ? (fields['components'] as Array<Record<string, unknown>>)
    : [];
  const fixVersions = Array.isArray(fields['fixVersions'])
    ? (fields['fixVersions'] as Array<Record<string, unknown>>).map((v) => ({
        id: String(v['id'] ?? ''),
        name: String(v['name'] ?? ''),
        released: Boolean(v['released']),
        releaseDate: typeof v['releaseDate'] === 'string' ? v['releaseDate'] : null,
      }))
    : [];
  const commentWrap = fields['comment'] as { comments?: Array<Record<string, unknown>> } | undefined;
  const comments = Array.isArray(commentWrap?.comments)
    ? commentWrap.comments.map(parseJiraCommentJson)
    : [];

  return {
    id: String(raw['id'] ?? ''),
    key: String(raw['key'] ?? ''),
    projectId: String(project['id'] ?? project['key'] ?? ''),
    projectKey: String(project['key'] ?? ''),
    summary: String(fields['summary'] ?? ''),
    descriptionText: extractTextAndMentionsFromAdf(fields['description']).text,
    issueTypeName: String(issueType['name'] ?? ''),
    labels: Array.isArray(fields['labels']) ? fields['labels'].map(String) : [],
    componentIds: components.map((c) => String(c['id'] ?? '')).filter(Boolean),
    componentNames: components.map((c) => String(c['name'] ?? '')).filter(Boolean),
    fixVersions,
    environmentText: extractTextAndMentionsFromAdf(fields['environment']).text,
    comments,
  };
}

export function createForgeProductApiClient(): ProductApiClient {
  return {
    async getJiraIssueAsApp(issueIdOrKey: string) {
      try {
        const res = await api
          .asApp()
          .requestJira(
            route`/rest/api/3/issue/${issueIdOrKey}?fields=summary,description,project,issuetype,labels,components,fixVersions,environment,comment`,
          );
        if (!res.ok) return null;
        return parseJiraIssueJson((await res.json()) as Record<string, unknown>);
      } catch {
        return null;
      }
    },

    async getJiraCommentAsApp(issueId: string, commentId: string) {
      try {
        const res = await api
          .asApp()
          .requestJira(route`/rest/api/3/issue/${issueId}/comment/${commentId}`);
        if (!res.ok) return null;
        return parseJiraCommentJson((await res.json()) as Record<string, unknown>);
      } catch {
        return null;
      }
    },

    async getConfluenceCommentAsApp(commentId: string, isInline = false) {
      try {
        const path = isInline
          ? route`/wiki/api/v2/inline-comments/${commentId}?body-format=storage`
          : route`/wiki/api/v2/footer-comments/${commentId}?body-format=storage`;
        const res = await api.asApp().requestConfluence(path);
        if (!res.ok) return null;
        const data = (await res.json()) as Record<string, unknown>;
        const body = (data['body'] as Record<string, Record<string, unknown>> | undefined)?.[
          'storage'
        ]?.['value'];
        const version = data['version'] as Record<string, unknown> | undefined;
        return {
          id: String(data['id'] ?? commentId),
          pageId: String(data['pageId'] ?? ''),
          bodyText: extractTextAndMentionsFromAdf(body).text,
          authorAccountId: typeof version?.['authorId'] === 'string' ? version['authorId'] : null,
          parentCommentId:
            typeof data['parentCommentId'] === 'string' ? data['parentCommentId'] : null,
          resolutionStatus:
            typeof data['resolutionStatus'] === 'string' ? data['resolutionStatus'] : null,
          updatedAt: String(version?.['createdAt'] ?? new Date().toISOString()),
        };
      } catch {
        return null;
      }
    },

    async getUserDisplayName(accountId: string) {
      try {
        const res = await api
          .asUser()
          .requestJira(route`/rest/api/3/user?accountId=${accountId}`);
        if (!res.ok) return null;
        const data = (await res.json()) as { displayName?: string };
        return data.displayName ?? null;
      } catch {
        return null;
      }
    },

    async createWorkItemAsUser({ projectIdOrKey, summary, description, issueTypeName = 'Task', linkToIssueId }) {
      try {
        const projectField = /^\d+$/.test(projectIdOrKey)
          ? { id: projectIdOrKey }
          : { key: projectIdOrKey };
        const res = await api.asUser().requestJira(route`/rest/api/3/issue`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: {
              project: projectField,
              summary: summary.slice(0, 250),
              description: makeAdfDoc(description),
              issuetype: { name: issueTypeName },
            },
          }),
        });
        if (!res.ok) return null;
        const created = (await res.json()) as { id: string; key: string };

        if (linkToIssueId) {
          await api
            .asUser()
            .requestJira(route`/rest/api/3/issueLink`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                type: { name: 'Relates' },
                inwardIssue: { id: created.id },
                outwardIssue: /^\d+$/.test(linkToIssueId)
                  ? { id: linkToIssueId }
                  : { key: linkToIssueId },
              }),
            })
            .catch(() => undefined);
        }

        return created;
      } catch {
        return null;
      }
    },

    async createJiraComponentAsUser({ projectIdOrKey, name, description }) {
      try {
        const payload = /^\d+$/.test(projectIdOrKey)
          ? { projectId: Number(projectIdOrKey), name, description: description ?? 'Created by Close Call' }
          : { project: projectIdOrKey, name, description: description ?? 'Created by Close Call' };
        const res = await api.asUser().requestJira(route`/rest/api/3/component`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { id: string; name: string };
        return { id: String(data.id), name: data.name };
      } catch {
        return null;
      }
    },

    async addJiraCommentAsUser(issueIdOrKey: string, text: string) {
      try {
        const res = await api
          .asUser()
          .requestJira(route`/rest/api/3/issue/${issueIdOrKey}/comment`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ body: makeAdfDoc(text) }),
          });
        if (!res.ok) return null;
        const data = (await res.json()) as { id?: string };
        return data.id ? String(data.id) : null;
      } catch {
        return null;
      }
    },

    async addGenericNoticeCommentAsApp(issueIdOrKey: string, text: string) {
      try {
        const res = await api
          .asApp()
          .requestJira(route`/rest/api/3/issue/${issueIdOrKey}/comment`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ body: makeAdfDoc(text) }),
          });
        if (!res.ok) return null;
        const data = (await res.json()) as { id?: string };
        return data.id ? String(data.id) : null;
      } catch {
        return null;
      }
    },

    async listProjectVersionsAsApp(projectIdOrKey: string) {
      try {
        const res = await api
          .asApp()
          .requestJira(route`/rest/api/3/project/${projectIdOrKey}/versions`);
        if (!res.ok) return [];
        const list = (await res.json()) as Array<Record<string, unknown>>;
        return list.map((v) => ({
          id: String(v['id'] ?? ''),
          name: String(v['name'] ?? ''),
          released: Boolean(v['released']),
          releaseDate: typeof v['releaseDate'] === 'string' ? v['releaseDate'] : null,
        }));
      } catch {
        return [];
      }
    },

    // Backfill must distinguish a failed search from an empty final page.
    // Jira can truncate the comment field independently of issue pagination.
    async searchJiraBackfillPageAsApp(jql, nextPageToken) {
      const failed = () => new Error('Could not read a complete Jira backfill page.');
      const deadline = Date.now() + 90_000;
      const res = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jql,
          nextPageToken,
          maxResults: 25,
          fields: ['summary', 'project', 'components', 'comment'],
        }),
      });
      if (!res.ok) throw failed();
      const page = (await res.json()) as {
        issues?: Array<Record<string, unknown>>;
        nextPageToken?: string;
        isLast?: boolean;
      };
      const next = page.nextPageToken;
      if (
        !Array.isArray(page.issues) ||
        (page.isLast === false && !next) ||
        (next != null && (typeof next !== 'string' || !next.trim() || next === nextPageToken))
      ) {
        throw failed();
      }
      const issues: JiraIssueData[] = [];
      for (const raw of page.issues) {
        const issue = parseJiraIssueJson(raw);
        if (!issue.id || !issue.projectKey) throw failed();
        const fields = raw['fields'] as Record<string, unknown>;
        const embedded = fields['comment'] as { total?: number; startAt?: number } | undefined;
        if (
          !embedded ||
          (embedded.startAt ?? 0) !== 0 ||
          embedded.total !== issue.comments.length
        ) {
          issue.comments = [];
          // Refetch a partial thread from the start, in order, so attribution
          // always considers earlier comments. Fail explicitly on a broken cursor.
          let total = 0;
          do {
            const offset = issue.comments.length;
            if (Date.now() > deadline) throw failed();
            const response = await api
              .asApp()
              .requestJira(
                route`/rest/api/3/issue/${issue.id}/comment?startAt=${offset}&maxResults=100&orderBy=created`,
              );
            if (!response.ok) throw failed();
            const batch = (await response.json()) as {
              total: number;
              startAt: number;
              comments: Array<Record<string, unknown>>;
            };
            if (
              batch.startAt !== offset ||
              !Number.isSafeInteger(batch.total) ||
              batch.total < 0 ||
              !Array.isArray(batch.comments) ||
              (!batch.comments.length && batch.total > offset)
            )
              throw failed();
            total = batch.total;
            issue.comments.push(...batch.comments.map(parseJiraCommentJson));
          } while (issue.comments.length < total);
        }
        issues.push(issue);
      }
      return { issues, nextPageToken: next ?? undefined };
    },

    async searchJiraIssuesAsApp(jql: string, maxResults: number) {
      try {
        const res = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jql,
            maxResults: Math.min(maxResults, 50),
            fields: ['summary', 'description', 'project', 'issuetype', 'labels', 'components', 'fixVersions', 'environment', 'comment'],
          }),
        });
        if (!res.ok) return [];
        const data = (await res.json()) as { issues?: Array<Record<string, unknown>> };
        return (data.issues ?? []).map(parseJiraIssueJson);
      } catch {
        return [];
      }
    },

    async searchJiraIssuesAsUser(jql: string, maxResults: number) {
      try {
        const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jql,
            maxResults: Math.min(maxResults, 20),
            fields: ['summary', 'description', 'project', 'issuetype', 'labels', 'components', 'fixVersions', 'environment'],
          }),
        });
        if (!res.ok) return [];
        const data = (await res.json()) as { issues?: Array<Record<string, unknown>> };
        return (data.issues ?? []).map(parseJiraIssueJson);
      } catch {
        return [];
      }
    },

    async searchConfluencePagesAsUser(cql: string, limit: number) {
      // Fetch bounded candidate pool (CQL ordered by recency + recent v2 current pages) so caller
      // can rank by receiving-project relevance and keep the top <= 10 pages.
      const cqlLimit = Math.min(Math.max(limit, 15), 25);
      const orderedCql = /\border\s+by\b/i.test(cql) ? cql : `${cql} ORDER BY lastmodified DESC`;
      const fromCql: Array<{
        id: string;
        title: string;
        version: number | null;
        updatedAt: string | null;
        bodyText: string;
      }> = [];
      try {
        const res = await api
          .asUser()
          .requestConfluence(
            route`/wiki/rest/api/content/search?cql=${orderedCql}&limit=${cqlLimit}&expand=body.storage,version`,
          );
        if (res.ok) {
          const data = (await res.json()) as { results?: Array<Record<string, unknown>> };
          for (const p of data.results ?? []) {
            const bodyHtml =
              ((p['body'] as Record<string, Record<string, unknown>> | undefined)?.['storage']?.[
                'value'
              ] as string | undefined) ?? '';
            const versionObj = p['version'] as Record<string, unknown> | undefined;
            fromCql.push({
              id: String(p['id'] ?? ''),
              title: String(p['title'] ?? ''),
              version: typeof versionObj?.['number'] === 'number' ? versionObj['number'] : null,
              updatedAt: typeof versionObj?.['when'] === 'string' ? versionObj['when'] : null,
              bodyText: extractTextAndMentionsFromAdf(bodyHtml).text.slice(0, 12000),
            });
          }
        } else {
          console.warn(`[close-call confluence] CQL search returned HTTP ${res.status}`);
        }
      } catch {
        console.warn(`[close-call confluence] CQL search request failed`);
      }
      const seenIds = new Set(fromCql.map((p) => p.id));
      const merged = [...fromCql];

      // Always merge recently modified published Confluence v2 pages so active docs appear
      // immediately even on large sites with many older KB pages.
      try {
        const res = await api
          .asUser()
          .requestConfluence(
            route`/wiki/api/v2/pages?status=current&limit=25&body-format=storage&sort=-modified-date`,
          );
        if (!res.ok) {
          console.warn(`[close-call confluence] v2 pages fallback returned HTTP ${res.status}`);
        } else {
          const data = (await res.json()) as { results?: Array<Record<string, unknown>> };
          for (const p of data.results ?? []) {
            const id = String(p['id'] ?? '');
            if (!id || seenIds.has(id)) continue;
            seenIds.add(id);
            const bodyObj = p['body'] as Record<string, Record<string, unknown>> | undefined;
            const bodyHtml = (bodyObj?.['storage']?.['value'] as string | undefined) ?? '';
            const versionObj = p['version'] as Record<string, unknown> | undefined;
            merged.push({
              id,
              title: String(p['title'] ?? ''),
              version: typeof versionObj?.['number'] === 'number' ? versionObj['number'] : null,
              updatedAt: typeof versionObj?.['createdAt'] === 'string' ? versionObj['createdAt'] : null,
              bodyText: extractTextAndMentionsFromAdf(bodyHtml).text.slice(0, 12000),
            });
          }
        }
      } catch {
        console.warn(
          `[close-call confluence] v2 pages fallback request failed`,
        );
      }

      return merged;
    },

    async createConfluenceDraftAsApp({ spaceId, title, bodyHtml }) {
      try {
        const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            spaceId,
            status: 'draft',
            title,
            body: { representation: 'storage', value: bodyHtml },
          }),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { id?: string };
        return data.id ? { id: String(data.id) } : null;
      } catch {
        return null;
      }
    },
  };
}
