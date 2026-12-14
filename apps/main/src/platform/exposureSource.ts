import api, { route } from '@forge/api';
import type { FetchedSourceDoc } from '@close-call/core';
import { extractTextAndMentionsFromAdf } from './jiraClient';

// Re-read just the cited documents as this viewer. Keep the body construction in sync
// with the bounded snapshots handed to the exposure consumer.
export async function fetchExposureSourceAsUser(
  sourceRef: string,
): Promise<FetchedSourceDoc | null> {
  const [, kind, id] = /^(jira:issue|confluence:page):(\d+)$/.exec(sourceRef) ?? [];
  if (!id) return null;
  try {
    if (kind === 'jira:issue') {
      const res = await api
        .asUser()
        .requestJira(route`/rest/api/3/issue/${id}?fields=summary,description`);
      if (!res.ok) return null;
      const issue = await res.json();
      if (String(issue.id) !== id) return null;
      const summary = String(issue.fields?.summary ?? '');
      const description = extractTextAndMentionsFromAdf(issue.fields?.description).text;
      return {
        sourceRef,
        title: `${issue.key}: ${summary}`,
        version: null,
        updatedAt: null,
        bodyText: `${summary}\n${description}`.slice(0, 2000),
      };
    }
    const res = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/pages/${id}?body-format=storage`);
    if (!res.ok) return null;
    const page = await res.json();
    if (String(page.id) !== id) return null;
    return {
      sourceRef,
      title: String(page.title ?? ''),
      version: page.version?.number ?? null,
      updatedAt: page.version?.createdAt ?? null,
      bodyText: extractTextAndMentionsFromAdf(page.body?.storage?.value).text.slice(0, 6000),
    };
  } catch {
    return null;
  }
}
