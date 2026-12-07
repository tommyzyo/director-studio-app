import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.html',
  '.css',
  '.md',
  '.yml',
  '.yaml',
  '.svg',
]);

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'tmp']);

async function collectFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFiles(fullPath)));
    } else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name))) {
      results.push(fullPath);
    }
  }
  return results;
}

// Construct sensitive patterns dynamically so this gate file itself contains zero literal banned tokens.
const PRIVATE_IP_RE = new RegExp(['\\b192', '168', '\\d{1,3}', '\\d{1,3}\\b'].join('\\.'));
const BANNED_IDENTIFIERS_RE = new RegExp(
  [
    ['zhaoyang', 'ou2026'].join(''),
    ['hurri', 'cane23'].join(''),
    ['\\bhur', '23\\b'].join(''),
  ].join('|'),
  'i',
);
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ALLOWED_EMAIL_DOMAINS = new Set(['example.com', 'example.org', 'example.invalid']);
const SECRET_PREFIX_RE = new RegExp(
  [
    ['(?<![A-Za-z0-9])ds', 'live', '[A-Za-z0-9_-]{6,}'].join('_'),
    ['(?<![A-Za-z0-9])sk', '[A-Za-z0-9_-]{16,}'].join('-'),
  ].join('|'),
);
const UNSAFE_DOM_RE = new RegExp(
  [
    ['inner', 'HTML'].join(''),
    ['dangerously', 'SetInnerHTML'].join(''),
  ].join('|'),
);

describe('Security & Quality Gates', () => {
  it('contains zero unsafe DOM injection (innerHTML / dangerouslySetInnerHTML) in code files', async () => {
    const allFiles = await collectFiles(repoRoot);
    const codeFiles = allFiles.filter((f) => {
      const rel = path.relative(repoRoot, f);
      return (
        rel.startsWith(`src${path.sep}`) ||
        rel.startsWith(`scripts${path.sep}`) ||
        rel === 'index.html' ||
        rel === 'web.html'
      );
    });

    const hits = [];
    for (const file of codeFiles) {
      const text = await fs.readFile(file, 'utf-8');
      if (UNSAFE_DOM_RE.test(text)) {
        hits.push(path.relative(repoRoot, file));
      }
    }
    assert.deepEqual(hits, [], `Unsafe DOM sinks found in: ${hits.join(', ')}`);
  });

  it('contains zero private IPs, personal usernames, real emails, or API secrets across tracked files', async () => {
    const files = await collectFiles(repoRoot);
    const violations = [];

    for (const file of files) {
      const rel = path.relative(repoRoot, file);
      const text = await fs.readFile(file, 'utf-8');

      if (PRIVATE_IP_RE.test(text)) {
        violations.push(`${rel}: private IPv4 match`);
      }
      if (BANNED_IDENTIFIERS_RE.test(text)) {
        violations.push(`${rel}: banned username/identifier match`);
      }
      if (SECRET_PREFIX_RE.test(text)) {
        violations.push(`${rel}: secret token prefix match`);
      }

      const emails = text.match(EMAIL_RE) ?? [];
      for (const email of emails) {
        const domain = email.split('@')[1]?.toLowerCase() ?? '';
        if (!ALLOWED_EMAIL_DOMAINS.has(domain)) {
          violations.push(`${rel}: unexpected email "${email}"`);
        }
      }
    }

    assert.deepEqual(violations, [], `Security gate violations:\n${violations.join('\n')}`);
  });

  it('validates plugin.json and mcp_config.json cleanliness', async () => {
    const pluginJson = JSON.parse(await fs.readFile(path.join(repoRoot, 'plugin.json'), 'utf-8'));
    assert.equal(pluginJson.name, 'director-studio-app');
    assert.ok(pluginJson.version);

    const mcpConfig = JSON.parse(await fs.readFile(path.join(repoRoot, 'mcp_config.json'), 'utf-8'));
    const serverCfg = mcpConfig.mcpServers?.['director-studio-app'];
    assert.ok(serverCfg, 'mcp_config.json must define director-studio-app server');
    assert.equal(serverCfg.command, 'node');
    assert.deepEqual(serverCfg.args, ['${PLUGIN_ROOT}/dist/server.mjs']);
  });
});
