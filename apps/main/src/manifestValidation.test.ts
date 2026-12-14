import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

const repoRoot = path.resolve(process.cwd());
const require = createRequire(import.meta.url);
const forgeManifest = require('@forge/manifest') as {
  SchemaValidator: new (schema: unknown) => {
    validate: (manifest: unknown) => Promise<{ success: boolean; errors?: Array<{ message: string }> }>;
  };
};

interface ValidateModule {
  buildEffectiveSchema: () => unknown;
  validateRovoMetadataRules: (yamlContent: Record<string, unknown>) => Array<{ level: string; message: string }>;
  validateManifestDir: (appDir: string) => Promise<{ success: boolean; errors: Array<{ message: string }> }>;
}

async function loadValidator(): Promise<ValidateModule> {
  return (await import('../../../scripts/validate-manifests.mjs')) as ValidateModule;
}

describe('Forge manifest validation & app.rovo compatibility', () => {
  it('validates both registered manifests cleanly with app.rovo enabled and frozen IDs intact', async () => {
    const mod = await loadValidator();
    const mainRes = await mod.validateManifestDir(path.join(repoRoot, 'apps/main'));
    const bbRes = await mod.validateManifestDir(path.join(repoRoot, 'apps/bitbucket'));

    expect(mainRes.success, JSON.stringify(mainRes.errors)).toBe(true);
    expect(bbRes.success, JSON.stringify(bbRes.errors)).toBe(true);

    const mainYaml = parseYaml(
      fs.readFileSync(path.join(repoRoot, 'apps/main/manifest.yml'), 'utf8'),
    ) as {
      app: { id: string; rovo: { tag: string; description: string; keywords: string[] } };
      modules: { 'rovo:mcp': Array<{ tools: string[] }> };
    };
    const bbYaml = parseYaml(
      fs.readFileSync(path.join(repoRoot, 'apps/bitbucket/manifest.yml'), 'utf8'),
    ) as { app: { id: string } };

    expect(mainYaml.app.id).toBe('ari:cloud:ecosystem::app/61041140-819e-4193-a97a-247e46fcc01a');
    expect(bbYaml.app.id).toBe('ari:cloud:ecosystem::app/1ae11761-4457-47b5-967d-c0209ba4d746');
    expect(mainYaml.app.rovo.tag).toBe('closecal');
    expect(mainYaml.app.rovo.tag.length).toBeLessThanOrEqual(8);
    expect(mainYaml.app.rovo.description.length).toBeLessThanOrEqual(100);
    expect(mainYaml.app.rovo.keywords.reduce((s, k) => s + k.length, 0)).toBeLessThanOrEqual(50);
    expect(mainYaml.modules['rovo:mcp'][0]?.tools).toHaveLength(10);
  });

  it('keeps JSON Schema validation strict (rejects unknown app or app.rovo properties and length violations)', async () => {
    const mod = await loadValidator();
    const validator = new forgeManifest.SchemaValidator(mod.buildEffectiveSchema());
    const mainRaw = fs.readFileSync(path.join(repoRoot, 'apps/main/manifest.yml'), 'utf8');
    const mainObj = parseYaml(mainRaw) as Record<string, unknown>;

    const withBogusAppProp = structuredClone(mainObj) as { app: Record<string, unknown> };
    withBogusAppProp.app.bogusProperty = true;
    const resBogusApp = await validator.validate({
      filePath: 'manifest.yml',
      yamlContent: withBogusAppProp,
      yamlContentByLine: mainRaw.split('\n'),
    });
    expect(resBogusApp.success).toBe(false);

    const withBogusRovoProp = structuredClone(mainObj) as {
      app: { rovo: Record<string, unknown> };
    };
    withBogusRovoProp.app.rovo.unexpectedField = 'nope';
    const resBogusRovo = await validator.validate({
      filePath: 'manifest.yml',
      yamlContent: withBogusRovoProp,
      yamlContentByLine: mainRaw.split('\n'),
    });
    expect(resBogusRovo.success).toBe(false);

    const withLongTag = structuredClone(mainObj) as {
      app: { rovo: { tag: string; description: string; keywords: string[] } };
    };
    withLongTag.app.rovo.tag = 'toolongtag';
    const resLongTag = await validator.validate({
      filePath: 'manifest.yml',
      yamlContent: withLongTag,
      yamlContentByLine: mainRaw.split('\n'),
    });
    expect(resLongTag.success).toBe(false);
    expect(mod.validateRovoMetadataRules(withLongTag).length).toBeGreaterThan(0);

    const withLongKeywords = structuredClone(mainObj) as {
      app: { rovo: { tag: string; description: string; keywords: string[] } };
    };
    withLongKeywords.app.rovo.keywords = [
      'twenty-char-keyword1',
      'twenty-char-keyword2',
      'twenty-char-keyword3',
    ];
    expect(mod.validateRovoMetadataRules(withLongKeywords)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('exceeds 50 characters') }),
      ]),
    );

    const withoutRovo = structuredClone(mainObj) as { app: { rovo?: unknown } };
    delete withoutRovo.app.rovo;
    expect(mod.validateRovoMetadataRules(withoutRovo)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('app.rovo is required') }),
      ]),
    );

    // Ensure temp directory check fails cleanly on malformed manifest
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-manifest-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'manifest.yml'), 'app:\n  id: bad\n  bogus: 1\n');
      const tmpRes = await mod.validateManifestDir(tmpDir);
      expect(tmpRes.success).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
