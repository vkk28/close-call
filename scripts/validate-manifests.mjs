#!/usr/bin/env node
/**
 * Validates both Forge app manifests (apps/main/manifest.yml and apps/bitbucket/manifest.yml)
 * using Atlassian's official @forge/manifest validator.
 */
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const forgeManifest = require('@forge/manifest');

const apps = ['apps/main', 'apps/bitbucket'];
let failed = false;

for (const appDir of apps) {
  const absDir = path.resolve(appDir);
  const prevCwd = process.cwd();
  process.chdir(absDir);
  try {
    const result = await forgeManifest.validate(false, 'manifest.yml');
    if (result.success) {
      console.log(`PASS: ${appDir}/manifest.yml`);
    } else {
      failed = true;
      console.error(`FAIL: ${appDir}/manifest.yml`);
      for (const err of result.errors ?? []) {
        console.error(`  - [${err.level ?? 'error'}] ${err.message} (line ${err.line ?? '?'})`);
      }
    }
  } finally {
    process.chdir(prevCwd);
  }
}

if (failed) {
  process.exit(1);
}
