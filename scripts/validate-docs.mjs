#!/usr/bin/env node
/**
 * Lightweight validator for Codegeist 2026 submission documents:
 * 1. Verifies all relative file links and GitHub-compatible heading anchors (#anchor)
 *    across submission Markdown files (never logging signed query strings from URLs).
 * 2. Validates the documented MCP tool inventory against apps/main/manifest.yml
 *    by exact key set (catching missing, invented, and duplicate tool keys).
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

export const SUBMISSION_DOC_FILES = [
  'README.md',
  'docs/architecture.md',
  'docs/decisions.md',
  'docs/devpost-writeup.md',
  'docs/evaluation.md',
  'docs/evidence-appendix.md',
  'docs/forum-question-draft.md',
  'docs/impact-study-protocol.md',
  'docs/m0-findings.md',
  'docs/progress.md',
  'docs/self-case-study.md',
  'docs/testing-instructions.md',
  'docs/study-kit/facilitator-script.md',
  'docs/ui/README.md',
  'docs/ui/contracts.md',
  'docs/ui/copy.md',
  'docs/ui/map-spec.md',
  'snippets/README.md',
  'demo-repo/SCENARIOS.md',
];

export const UNSUPPORTED_MCP_TOOLS = [
  'get_safeguard_evidence',
  'get_fire_drill_status',
];

/**
 * Computes GitHub-compatible heading slugs (matching github-slugger behavior).
 */
export function slugifyGithubHeading(rawText) {
  let text = rawText.trim();
  // Replace markdown links [label](url) -> label
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  // Strip inline code backticks and HTML tags
  text = text.replace(/`([^`]*)`/g, '$1').replace(/<[^>]+>/g, '');
  // Strip emphasis markers
  text = text.replace(/[*_~]/g, '');
  text = text.toLowerCase();
  // Keep letters, digits, spaces, and hyphens (GitHub strips punctuation including (), {}, #, ., :, /, etc.)
  text = text.replace(/[^a-z0-9\s-]/g, '');
  text = text.trim().replace(/\s/g, '-');
  return text;
}

export function extractHeadings(markdown) {
  const lines = markdown.split(/\r?\n/);
  const slugs = new Set();
  const seenCounts = new Map();
  const customAnchorIssues = [];
  let inFence = false;
  let fenceChar = '';

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(```+|~~~+)/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }
    if (inFence) continue;

    const headingMatch = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (!headingMatch) continue;
    const rawHeading = headingMatch[1];

    if (/\{#[^}]+\}\s*$/.test(rawHeading)) {
      customAnchorIssues.push({
        line: i + 1,
        heading: rawHeading,
      });
    }

    const base = slugifyGithubHeading(rawHeading);
    if (!base) continue;
    const prev = seenCounts.get(base) ?? 0;
    seenCounts.set(base, prev + 1);
    const slug = prev === 0 ? base : `${base}-${prev}`;
    slugs.add(slug);
  }

  return { slugs, customAnchorIssues };
}

function stripInlineCode(line) {
  return line.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));
}

export function extractMarkdownLinks(markdown) {
  const lines = markdown.split(/\r?\n/);
  const links = [];
  let inFence = false;
  let fenceChar = '';

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const fenceMatch = rawLine.match(/^\s*(```+|~~~+)/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }
    if (inFence) continue;

    const line = stripInlineCode(rawLine);
    // Standard markdown links & images: [label](target) or ![alt](target)
    const mdLinkRe = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let match;
    while ((match = mdLinkRe.exec(line)) !== null) {
      links.push({ target: match[1], line: i + 1 });
    }
    // HTML src/href attributes
    const htmlAttrRe = /\b(?:src|href)=["']([^"']+)["']/gi;
    while ((match = htmlAttrRe.exec(line)) !== null) {
      links.push({ target: match[1], line: i + 1 });
    }
  }
  return links;
}

export function sanitizeLinkForLog(target) {
  const qIdx = target.indexOf('?');
  return qIdx === -1 ? target : `${target.slice(0, qIdx)}?<redacted>`;
}

export function validateMarkdownLinks(rootDir, relFiles = SUBMISSION_DOC_FILES) {
  const errors = [];
  const headingCache = new Map();

  function getHeadingsFor(absPath) {
    if (!headingCache.has(absPath)) {
      const content = fs.readFileSync(absPath, 'utf8');
      headingCache.set(absPath, extractHeadings(content));
    }
    return headingCache.get(absPath);
  }

  for (const relFile of relFiles) {
    const absFile = path.resolve(rootDir, relFile);
    if (!fs.existsSync(absFile)) {
      errors.push(`Missing submission document: ${relFile}`);
      continue;
    }

    const content = fs.readFileSync(absFile, 'utf8');
    const { customAnchorIssues } = getHeadingsFor(absFile);
    for (const issue of customAnchorIssues) {
      errors.push(
        `${relFile}:${issue.line}: non-GitHub custom anchor syntax "{#...}" in heading "${issue.heading}" (use plain heading text that slugifies cleanly on GitHub)`,
      );
    }

    const links = extractMarkdownLinks(content);
    for (const { target, line } of links) {
      if (
        target.startsWith('http://') ||
        target.startsWith('https://') ||
        target.startsWith('mailto:') ||
        target.startsWith('data:')
      ) {
        continue;
      }

      const [rawPath, rawAnchor] = target.split('#');
      const cleanPath = rawPath ? rawPath.split('?')[0] : '';
      const targetAbs = cleanPath
        ? path.resolve(path.dirname(absFile), decodeURIComponent(cleanPath))
        : absFile;

      if (!fs.existsSync(targetAbs)) {
        errors.push(
          `${relFile}:${line}: broken relative link "${sanitizeLinkForLog(target)}" (resolved path does not exist)`,
        );
        continue;
      }

      if (rawAnchor !== undefined && rawAnchor.length > 0) {
        const stat = fs.statSync(targetAbs);
        if (stat.isFile() && targetAbs.endsWith('.md')) {
          const { slugs } = getHeadingsFor(targetAbs);
          const wanted = decodeURIComponent(rawAnchor).toLowerCase();
          if (!slugs.has(wanted)) {
            errors.push(
              `${relFile}:${line}: broken heading anchor "#${rawAnchor}" in "${sanitizeLinkForLog(target)}"`,
            );
          }
        }
      }
    }
  }

  return errors;
}

export function loadManifestMcpSpec(rootDir) {
  const manifestPath = path.resolve(rootDir, 'apps/main/manifest.yml');
  const parsed = parseYaml(fs.readFileSync(manifestPath, 'utf8'));
  const mcpModules = parsed?.modules?.['rovo:mcp'] ?? [];
  const rawTools = mcpModules.flatMap((m) => (Array.isArray(m?.tools) ? m.tools : []));
  const actions = Array.isArray(parsed?.modules?.action) ? parsed.modules.action : [];
  const actionMap = new Map(actions.map((a) => [String(a.key), String(a.actionVerb ?? 'GET')]));
  return { rawTools, actionMap };
}

export function extractMarkedMcpInventory(markdown) {
  const match = markdown.match(
    /<!--\s*mcp-inventory:start\s*-->([\s\S]*?)<!--\s*mcp-inventory:end\s*-->/,
  );
  if (!match) return null;
  const block = match[1];
  const lines = block.split(/\r?\n/).map((l) => l.trim());
  const tableLines = lines.filter((l) => l.startsWith('|'));
  const keys = [];
  const documentedVerbs = new Map();
  const keyRe = /`([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`/g;

  if (tableLines.length > 0) {
    for (const line of tableLines) {
      if (/^\|\s*:?-{2,}:?\s*\|/.test(line)) continue;
      const cells = line
        .slice(1, line.endsWith('|') ? -1 : undefined)
        .split('|')
        .map((c) => c.trim());
      if (cells.length === 0) continue;
      const firstCell = cells[0];
      let m;
      const rowKeys = [];
      keyRe.lastIndex = 0;
      while ((m = keyRe.exec(firstCell)) !== null) {
        keys.push(m[1]);
        rowKeys.push(m[1]);
      }
      if (rowKeys.length === 1 && cells.length >= 2) {
        const verbMatch = cells[1].match(/`(GET|CREATE|UPDATE|DELETE)`/);
        if (verbMatch) {
          documentedVerbs.set(rowKeys[0], verbMatch[1]);
        }
      }
    }
    return { keys, documentedVerbs };
  }

  let m;
  while ((m = keyRe.exec(block)) !== null) {
    keys.push(m[1]);
  }
  return { keys, documentedVerbs };
}

export function validateMcpToolInventory(
  rootDir,
  options = {},
) {
  const errors = [];
  const { rawTools, actionMap } = loadManifestMcpSpec(rootDir);

  // 1. Validate manifest rovo:mcp tools themselves (duplicates + undeclared actions)
  const seenManifest = new Set();
  for (const key of rawTools) {
    if (seenManifest.has(key)) {
      errors.push(`apps/main/manifest.yml: duplicate rovo:mcp tool key "${key}"`);
    }
    seenManifest.add(key);
    if (!actionMap.has(key)) {
      errors.push(`apps/main/manifest.yml: rovo:mcp tool "${key}" is not declared in modules.action`);
    }
  }
  const expectedSet = new Set(rawTools);

  // 2. Check all public docs + skill for unsupported/invented tool names
  const scanFiles = options.scanFiles ?? [
    'README.md',
    'docs/architecture.md',
    'docs/devpost-writeup.md',
    'docs/evidence-appendix.md',
    'docs/testing-instructions.md',
    'docs/progress.md',
    'apps/main/src/skills/check-close-calls-before-change/SKILL.md',
  ];

  for (const relFile of scanFiles) {
    const absFile = path.resolve(rootDir, relFile);
    if (!fs.existsSync(absFile)) continue;
    const content = fs.readFileSync(absFile, 'utf8');
    for (const bad of UNSUPPORTED_MCP_TOOLS) {
      if (content.includes(bad)) {
        errors.push(`${relFile}: references unsupported/undeclared MCP tool "${bad}"`);
      }
    }
  }

  // 3. Validate marked canonical inventories by exact key set (no missing, invented, or duplicate keys)
  const inventoryFiles = options.inventoryFiles ?? ['docs/architecture.md', 'README.md'];
  let foundInventory = false;
  for (const relFile of inventoryFiles) {
    const absFile = path.resolve(rootDir, relFile);
    if (!fs.existsSync(absFile)) {
      errors.push(`Missing MCP inventory document: ${relFile}`);
      continue;
    }
    const content = fs.readFileSync(absFile, 'utf8');
    const extracted = extractMarkedMcpInventory(content);
    if (!extracted) {
      errors.push(`${relFile}: missing <!-- mcp-inventory:start --> ... <!-- mcp-inventory:end --> inventory block`);
      continue;
    }
    const { keys, documentedVerbs } = extracted;
    foundInventory = true;
    const seen = new Set();
    for (const k of keys) {
      if (seen.has(k)) {
        errors.push(`${relFile}: duplicate MCP tool key "${k}" in documented inventory`);
      }
      seen.add(k);
      if (!expectedSet.has(k)) {
        errors.push(`${relFile}: invented/undeclared MCP tool key "${k}" not in manifest rovo:mcp`);
      } else if (documentedVerbs.has(k) && actionMap.has(k)) {
        const expectedVerb = actionMap.get(k);
        const docVerb = documentedVerbs.get(k);
        if (docVerb !== expectedVerb) {
          errors.push(
            `${relFile}: MCP tool "${k}" documents verb "${docVerb}" but manifest declares "${expectedVerb}"`,
          );
        }
      }
    }
    for (const expected of expectedSet) {
      if (!seen.has(expected)) {
        errors.push(`${relFile}: missing manifest rovo:mcp tool key "${expected}" in documented inventory`);
      }
    }
  }

  if (!foundInventory) {
    errors.push('No canonical MCP tool inventory block was validated.');
  }

  return { errors, manifestTools: rawTools };
}

export function validateRepoDocs(rootDir = process.cwd()) {
  const linkErrors = validateMarkdownLinks(rootDir);
  const { errors: mcpErrors, manifestTools } = validateMcpToolInventory(rootDir);
  const errors = [...linkErrors, ...mcpErrors];
  return {
    success: errors.length === 0,
    errors,
    checkedFiles: SUBMISSION_DOC_FILES.length,
    manifestTools,
  };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const result = validateRepoDocs(process.cwd());
  if (result.success) {
    console.log(
      `PASS: ${result.checkedFiles} submission docs validated (${result.manifestTools.length} exact manifest MCP tools verified).`,
    );
  } else {
    console.error(`FAIL: ${result.errors.length} documentation/inventory validation issue(s):`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
}
