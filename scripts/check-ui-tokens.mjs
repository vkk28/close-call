#!/usr/bin/env node
/**
 * Lint guard for section 12 UI standards:
 * - No hard-coded hex/rgb/hsl colours in UI sources (must use @atlaskit/tokens or UI Kit)
 * - No gradients, backdrop-filter/glass effects, or forbidden emoji/marketing copy
 * - No external CDN URLs or external fonts (Forge CSP)
 */
import fs from 'node:fs';
import path from 'node:path';

const UI_ROOTS = [
  path.resolve('apps/main/src/frontend'),
  path.resolve('apps/main/static/map-ui/src'),
  path.resolve('apps/bitbucket/src/frontend'),
];

const FORBIDDEN_PATTERNS = [
  { name: 'hard-coded hex colour', regex: /#[0-9a-fA-F]{3,8}\b/g },
  { name: 'hard-coded rgb/rgba colour', regex: /\brgba?\s*\(/g },
  { name: 'hard-coded hsl/hsla colour', regex: /\bhsla?\s*\(/g },
  { name: 'CSS gradient', regex: /\b(?:linear|radial|conic)-gradient\s*\(/g },
  { name: 'glass/backdrop-filter', regex: /\bbackdrop-?filter\b/gi },
  { name: 'external CDN/font URL', regex: /https?:\/\/(?:fonts\.googleapis|cdn\.|unpkg\.com|cdnjs\.)/gi },
  { name: 'marketing AI wording', regex: /\bAI-powered\b/gi },
  { name: 'forbidden emoji', regex: /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu },
];

const EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.css']);
const violations = [];

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'build') continue;
      walk(full);
    } else if (EXTENSIONS.has(path.extname(entry.name))) {
      if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx')) continue;
      const content = fs.readFileSync(full, 'utf8');
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (line.includes('ui-token-check-ignore')) continue;
        // Skip HTML entity or URL fragment comments if any
        for (const { name, regex } of FORBIDDEN_PATTERNS) {
          regex.lastIndex = 0;
          let match;
          while ((match = regex.exec(line)) !== null) {
            // Allow URL fragment href="#..." or SVG pattern url(#...)
            if (name === 'hard-coded hex colour') {
              const before = line.slice(Math.max(0, match.index - 10), match.index);
              if (before.endsWith('url(') || before.endsWith('href="') || before.endsWith("href='")) {
                continue;
              }
            }
            violations.push(`${path.relative(process.cwd(), full)}:${i + 1}: ${name} (${match[0]})`);
          }
        }
      }
    }
  }
}

for (const root of UI_ROOTS) {
  walk(root);
}

if (violations.length > 0) {
  console.error('UI token/style standard violations found:');
  for (const v of violations) console.error('  -', v);
  process.exit(1);
}
console.log('UI token/style check passed.');
