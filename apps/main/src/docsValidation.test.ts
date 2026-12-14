import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface DocsValidatorModule {
  slugifyGithubHeading: (text: string) => string;
  validateMarkdownLinks: (rootDir: string, relFiles?: string[]) => string[];
  validateMcpToolInventory: (
    rootDir: string,
    options?: { scanFiles?: string[]; inventoryFiles?: string[] },
  ) => { errors: string[]; manifestTools: string[] };
  validateRepoDocs: (
    rootDir?: string,
  ) => { success: boolean; errors: string[]; checkedFiles: number; manifestTools: string[] };
}

async function loadDocsValidator(): Promise<DocsValidatorModule> {
  return (await import('../../../scripts/validate-docs.mjs')) as DocsValidatorModule;
}

describe('Submission documentation links, anchors, and exact MCP tool inventory', () => {
  it('validates all submission documents, relative links, GitHub heading anchors, and exact manifest MCP tool inventory', async () => {
    const mod = await loadDocsValidator();
    const res = mod.validateRepoDocs(process.cwd());
    expect(res.errors).toEqual([]);
    expect(res.success).toBe(true);
    expect(res.manifestTools).toHaveLength(10);
  });

  it('catches broken relative paths, broken anchors, non-GitHub {#id} syntax, missing/invented/duplicate MCP tools', async () => {
    const mod = await loadDocsValidator();
    expect(mod.slugifyGithubHeading('Local replay')).toBe('local-replay');
    expect(mod.slugifyGithubHeading('Local replay (zero Atlassian account)')).toBe(
      'local-replay-zero-atlassian-account',
    );

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-docs-val-'));
    try {
      fs.mkdirSync(path.join(tmp, 'apps/main'), { recursive: true });
      fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, 'apps/main/manifest.yml'),
        [
          'modules:',
          '  action:',
          '    - key: query_org_memory',
          '      actionVerb: GET',
          '    - key: investigate_change_risk',
          '      actionVerb: GET',
          '    - key: report_close_call',
          '      actionVerb: CREATE',
          '  rovo:mcp:',
          '    - key: cc-mcp',
          '      tools:',
          '        - query_org_memory',
          '        - investigate_change_risk',
          '        - report_close_call',
        ].join('\n'),
      );

      // 1. Broken file path + broken anchor + pandoc {#id} syntax
      fs.writeFileSync(
        path.join(tmp, 'docs/target.md'),
        '# Target\n\n## Local replay (extra) {#local-replay}\n',
      );
      fs.writeFileSync(
        path.join(tmp, 'docs/source.md'),
        [
          '# Source',
          'See [missing](missing-file.md).',
          'See [bad anchor](target.md#local-replay).',
        ].join('\n'),
      );
      const linkErrors = mod.validateMarkdownLinks(tmp, ['docs/source.md', 'docs/target.md']);
      expect(linkErrors.some((e) => e.includes('missing-file.md'))).toBe(true);
      expect(linkErrors.some((e) => e.includes('{#...}'))).toBe(true);
      expect(linkErrors.some((e) => e.includes('#local-replay'))).toBe(true);

      // 2. Missing, invented, and duplicate MCP tool keys
      fs.writeFileSync(
        path.join(tmp, 'docs/bad-inv.md'),
        [
          '<!-- mcp-inventory:start -->',
          '- `query_org_memory`',
          '- `query_org_memory`',
          '- `get_safeguard_evidence`',
          '<!-- mcp-inventory:end -->',
        ].join('\n'),
      );
      const invRes = mod.validateMcpToolInventory(tmp, {
        scanFiles: ['docs/bad-inv.md'],
        inventoryFiles: ['docs/bad-inv.md'],
      });
      expect(invRes.errors.some((e) => e.includes('duplicate MCP tool key "query_org_memory"'))).toBe(
        true,
      );
      expect(invRes.errors.some((e) => e.includes('get_safeguard_evidence'))).toBe(true);
      expect(invRes.errors.some((e) => e.includes('missing manifest rovo:mcp tool key "report_close_call"'))).toBe(
        true,
      );
      expect(invRes.errors.some((e) => e.includes('missing manifest rovo:mcp tool key "investigate_change_risk"'))).toBe(
        true,
      );

      // 3. Markdown table inventory ignores status tokens in description column and validates action verbs
      fs.writeFileSync(
        path.join(tmp, 'docs/table-inv.md'),
        [
          '<!-- mcp-inventory:start -->',
          '| Tool key | Action verb | Purpose |',
          '| --- | --- | --- |',
          '| `query_org_memory` | `GET` | Prioritizes `protection_lost` items. |',
          '| `investigate_change_risk` | `GET` | Checks `needs_recheck` status. |',
          '| `report_close_call` | `GET` | Wrongly documented as read-only. |',
          '<!-- mcp-inventory:end -->',
        ].join('\n'),
      );
      const tableRes = mod.validateMcpToolInventory(tmp, {
        scanFiles: ['docs/table-inv.md'],
        inventoryFiles: ['docs/table-inv.md'],
      });
      expect(tableRes.errors).toEqual([
        'docs/table-inv.md: MCP tool "report_close_call" documents verb "GET" but manifest declares "CREATE"',
      ]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
