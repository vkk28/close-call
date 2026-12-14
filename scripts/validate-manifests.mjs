#!/usr/bin/env node
/**
 * Validates both Forge app manifests (apps/main/manifest.yml and apps/bitbucket/manifest.yml)
 * using Atlassian's official @forge/manifest validator with full JSON Schema validation.
 *
 * Note on app.rovo (enforced server-side by Forge CLI 16.1.0 ahead of 5 Jan 2027):
 * @forge/manifest@13.10.0 (including 13.11.0-next.5) lags behind Atlassian's server-side
 * schema and omits `definitions.AppSchema.properties.rovo`. Rather than disabling schema
 * validation, this script augments only that missing `app.rovo` sub-schema when absent from
 * the installed @forge/manifest JSON schema, then runs full SchemaValidator validation plus
 * all @forge/manifest semantic validators and Rovo naming/length checks.
 */
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const forgeManifest = require('@forge/manifest');
const rawFullSchema = require('@forge/manifest/schema.json');

const APP_ROVO_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['tag', 'description', 'keywords'],
  properties: {
    tag: { type: 'string', minLength: 1, maxLength: 8 },
    description: { type: 'string', minLength: 1, maxLength: 100 },
    keywords: {
      type: 'array',
      minItems: 1,
      items: { type: 'string', minLength: 1 },
    },
  },
};

export function buildEffectiveSchema(baseSchema = rawFullSchema) {
  const schema = JSON.parse(JSON.stringify(baseSchema));
  const appProps = schema?.definitions?.AppSchema?.properties;
  if (appProps && !appProps.rovo) {
    appProps.rovo = APP_ROVO_SCHEMA;
  }
  return schema;
}

export function validateRovoMetadataRules(yamlContent) {
  const errors = [];
  const modules = yamlContent?.modules ?? {};
  const hasRovoMcpOrSkill =
    (Array.isArray(modules['rovo:mcp']) && modules['rovo:mcp'].length > 0) ||
    (Array.isArray(modules['rovo:skill']) && modules['rovo:skill'].length > 0);
  const rovo = yamlContent?.app?.rovo;

  if (hasRovoMcpOrSkill && !rovo) {
    errors.push({
      level: 'error',
      message: 'app.rovo is required when using rovo:mcp or rovo:skill modules (enforced 5 Jan 2027)',
    });
  }

  if (rovo) {
    const keywords = Array.isArray(rovo.keywords) ? rovo.keywords : [];
    const combinedKeywordLength = keywords.reduce((sum, kw) => sum + String(kw).length, 0);
    if (combinedKeywordLength > 50) {
      errors.push({
        level: 'error',
        message: `app.rovo.keywords combined length (${combinedKeywordLength}) exceeds 50 characters`,
      });
    }
    if (typeof rovo.tag === 'string' && rovo.tag.length > 8) {
      errors.push({
        level: 'error',
        message: `app.rovo.tag length (${rovo.tag.length}) exceeds 8 characters`,
      });
    }
    if (typeof rovo.description === 'string' && rovo.description.length > 100) {
      errors.push({
        level: 'error',
        message: `app.rovo.description length (${rovo.description.length}) exceeds 100 characters`,
      });
    }
  }

  const actions = Array.isArray(modules.action) ? modules.action : [];
  const actionKeys = new Set();
  for (const action of actions) {
    const key = String(action?.key ?? '');
    actionKeys.add(key);
    if (key.length > 55) {
      errors.push({
        level: 'error',
        message: `action key '${key}' exceeds 55 characters (${key.length})`,
      });
    }
  }

  const skills = Array.isArray(modules['rovo:skill']) ? modules['rovo:skill'] : [];
  const tagPrefixLen = typeof rovo?.tag === 'string' ? rovo.tag.length + 1 : 0;
  for (const skill of skills) {
    const key = String(skill?.key ?? '');
    if (key.length > 55) {
      errors.push({
        level: 'error',
        message: `rovo:skill key '${key}' exceeds 55 characters (${key.length})`,
      });
    }
    if (key.length + tagPrefixLen > 55) {
      errors.push({
        level: 'error',
        message: `prefixed skill name '${rovo?.tag}:${key}' exceeds 55 characters`,
      });
    }
    for (const toolKey of skill?.dependencies?.tools ?? []) {
      if (!actionKeys.has(toolKey)) {
        errors.push({
          level: 'error',
          message: `rovo:skill '${key}' references undeclared action '${toolKey}'`,
        });
      }
    }
  }

  for (const mcp of Array.isArray(modules['rovo:mcp']) ? modules['rovo:mcp'] : []) {
    for (const toolKey of mcp?.tools ?? []) {
      if (!actionKeys.has(toolKey)) {
        errors.push({
          level: 'error',
          message: `rovo:mcp '${mcp?.key}' references undeclared action '${toolKey}'`,
        });
      }
    }
  }

  return errors;
}

export async function validateManifestDir(appDir) {
  const absDir = path.resolve(appDir);
  const prevCwd = process.cwd();
  process.chdir(absDir);
  try {
    const semanticProcessor = forgeManifest.ProcessorBuilder.instance()
      .withValidation(forgeManifest.ValidationTypes.FULL)
      .withoutSchemaValidation()
      .build();
    const semanticResult = await semanticProcessor.process('manifest.yml');
    const schemaValidator = new forgeManifest.SchemaValidator(buildEffectiveSchema());
    const schemaResult = await schemaValidator.validate(semanticResult.manifestObject);
    const rovoErrors = validateRovoMetadataRules(semanticResult.manifestObject?.yamlContent);

    const errors = [
      ...(schemaResult.errors ?? []),
      ...(semanticResult.errors ?? []),
      ...rovoErrors,
    ];
    const hasFatal = errors.some((e) => (e.level ?? 'error') === 'error');
    const success = Boolean(semanticResult.success && schemaResult.success && !hasFatal);
    return { success, errors };
  } finally {
    process.chdir(prevCwd);
  }
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const apps = ['apps/main', 'apps/bitbucket'];
  let failed = false;

  for (const appDir of apps) {
    const result = await validateManifestDir(appDir);
    if (result.success) {
      console.log(`PASS: ${appDir}/manifest.yml`);
    } else {
      failed = true;
      console.error(`FAIL: ${appDir}/manifest.yml`);
      for (const err of result.errors ?? []) {
        console.error(`  - [${err.level ?? 'error'}] ${err.message} (line ${err.line ?? '?'})`);
      }
    }
  }

  if (failed) {
    process.exit(1);
  }
}
