#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_TARGET = path.join(
  os.homedir(),
  '.gemini',
  'config',
  'plugins',
  'director-studio-app',
);

const ENV_FLAG_MAP = {
  '--comfy-url': 'COMFYUI_BASE_URL',
  '--comfy-api-key': 'COMFYUI_API_KEY',
  '--ssh-target': 'DIRECTOR_SSH_TARGET',
  '--remote-node': 'DIRECTOR_REMOTE_NODE',
  '--remote-agent-cli': 'DIRECTOR_REMOTE_AGENT_CLI',
  '--studio-url': 'STUDIO_BASE_URL',
  '--studio-api-key': 'STUDIO_API_KEY',
  '--studio-ca-bundle': 'STUDIO_CA_BUNDLE',
  '--web-url': 'DIRECTOR_WEB_URL',
};

const SECRET_ENV_KEYS = new Set(['STUDIO_API_KEY', 'COMFYUI_API_KEY']);

function printHelp() {
  console.log(`Director Studio Antigravity Plugin Installer

Usage:
  node scripts/install-plugin.mjs [options]

Options:
  --target <dir>             Install directory (default: ~/.gemini/config/plugins/director-studio-app)
  --copy-deps                Copy production node_modules into the plugin directory (default: enabled)
  --no-copy-deps             Skip copying production node_modules
  --keep-env                 Preserve existing env vars from installed mcp_config.json (default: enabled)
  --reset-env                Drop existing env vars (falls back to Demo mode unless overrides are given)
  --ssh-target <val>         Set DIRECTOR_SSH_TARGET in installed mcp_config.json
  --remote-node <val>        Set DIRECTOR_REMOTE_NODE in installed mcp_config.json
  --remote-agent-cli <val>   Set DIRECTOR_REMOTE_AGENT_CLI in installed mcp_config.json
  --studio-url <val>         Set STUDIO_BASE_URL in installed mcp_config.json
  --studio-api-key <val>     Set STUDIO_API_KEY in installed mcp_config.json
  --studio-ca-bundle <val>   Set STUDIO_CA_BUNDLE in installed mcp_config.json
  --web-url <val>            Set DIRECTOR_WEB_URL in installed mcp_config.json
  -h, --help                 Show this help message
`);
}

function expandHome(value) {
  if (value === '~') return os.homedir();
  if (value.startsWith('~/')) return path.join(os.homedir(), value.slice(2));
  return value;
}

function parseArgs(argv) {
  const options = {
    target: DEFAULT_TARGET,
    copyDeps: true,
    // Default to preserving the installed SSH/HTTPS env: a plain reinstall used to silently drop the
    // live connection and fall back to Demo mode.
    keepEnv: true,
    envOverrides: {},
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      printHelp();
      process.exit(0);
    }
    if (arg === '--copy-deps') {
      options.copyDeps = true;
      continue;
    }
    if (arg === '--no-copy-deps') {
      options.copyDeps = false;
      continue;
    }
    if (arg === '--keep-env') {
      options.keepEnv = true;
      continue;
    }
    if (arg === '--reset-env') {
      options.keepEnv = false;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const inlineValue = eqIdx >= 0 ? arg.slice(eqIdx + 1) : null;

    const readValue = () => {
      if (inlineValue !== null) return inlineValue;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`Missing value for ${flag}`);
      }
      i += 1;
      return next;
    };

    if (flag === '--target') {
      options.target = path.resolve(expandHome(readValue()));
      continue;
    }
    if (Object.hasOwn(ENV_FLAG_MAP, flag)) {
      options.envOverrides[ENV_FLAG_MAP[flag]] = readValue();
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return options;
}

function assertRequiredSources() {
  const required = [
    'plugin.json',
    'mcp_config.json',
    'package.json',
    'assets',
    'skills',
    path.join('dist', 'server.mjs'),
    path.join('dist', 'ui', 'index.html'),
  ];
  const missing = required.filter((rel) => !fs.existsSync(path.join(REPO_ROOT, rel)));
  if (missing.length > 0) {
    throw new Error(
      `Missing required build/plugin files: ${missing.join(', ')}. Run "npm run build" first.`,
    );
  }
}

function resolvePackageDir(pkgName, fromDir, rootNodeModules) {
  let cursor = fromDir;
  while (true) {
    const candidate = path.join(cursor, 'node_modules', pkgName);
    if (fs.existsSync(path.join(candidate, 'package.json'))) {
      return fs.realpathSync(candidate);
    }
    if (cursor === REPO_ROOT || path.dirname(cursor) === cursor) {
      break;
    }
    cursor = path.dirname(cursor);
  }

  const fallback = path.join(rootNodeModules, pkgName);
  if (fs.existsSync(path.join(fallback, 'package.json'))) {
    return fs.realpathSync(fallback);
  }
  return null;
}

function copyProdDependencies(targetDir) {
  const rootPkg = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'),
  );
  const rootNodeModules = path.join(REPO_ROOT, 'node_modules');
  const targetNodeModules = path.join(targetDir, 'node_modules');

  fs.rmSync(targetNodeModules, { recursive: true, force: true });

  if (!fs.existsSync(rootNodeModules)) {
    fs.mkdirSync(targetDir, { recursive: true });
    execFileSync(
      'npm',
      ['install', '--omit=dev', '--no-audit', '--no-fund'],
      { cwd: targetDir, stdio: 'inherit' },
    );
    return 0;
  }

  const visited = new Map();
  const queue = Object.keys(rootPkg.dependencies || {}).map((name) => ({
    name,
    fromDir: REPO_ROOT,
    optional: false,
  }));

  while (queue.length > 0) {
    const { name, fromDir, optional } = queue.shift();
    const resolvedDir = resolvePackageDir(name, fromDir, rootNodeModules);
    if (!resolvedDir) {
      if (optional) continue;
      throw new Error(`Unable to resolve production dependency "${name}" from ${fromDir}`);
    }

    const relInNodeModules = path.relative(rootNodeModules, resolvedDir);
    if (relInNodeModules.startsWith('..') || path.isAbsolute(relInNodeModules)) {
      throw new Error(`Resolved dependency "${name}" outside node_modules: ${resolvedDir}`);
    }

    if (visited.has(resolvedDir)) continue;
    visited.set(resolvedDir, relInNodeModules);

    const pkgJson = JSON.parse(
      fs.readFileSync(path.join(resolvedDir, 'package.json'), 'utf8'),
    );
    for (const dep of Object.keys(pkgJson.dependencies || {})) {
      queue.push({ name: dep, fromDir: resolvedDir, optional: false });
    }
    for (const optDep of Object.keys(pkgJson.optionalDependencies || {})) {
      queue.push({ name: optDep, fromDir: resolvedDir, optional: true });
    }
    for (const peerDep of Object.keys(pkgJson.peerDependencies || {})) {
      queue.push({ name: peerDep, fromDir: resolvedDir, optional: true });
    }
  }

  fs.mkdirSync(targetNodeModules, { recursive: true });
  for (const [srcPkgDir, relInNodeModules] of visited.entries()) {
    const destPkgDir = path.join(targetNodeModules, relInNodeModules);
    fs.mkdirSync(path.dirname(destPkgDir), { recursive: true });
    fs.cpSync(srcPkgDir, destPkgDir, {
      recursive: true,
      dereference: true,
      filter: (src) => {
        if (src === srcPkgDir) return true;
        const base = path.basename(src);
        return base !== 'node_modules';
      },
    });
  }

  return visited.size;
}

function maskSecret(key, value) {
  if (!SECRET_ENV_KEYS.has(key)) return value;
  if (!value) return '';
  if (value.length <= 8) return '*'.repeat(value.length);
  return `${value.slice(0, 4)}****${value.slice(-4)} (masked)`;
}

function buildTargetMcpConfig(targetDir, options) {
  const templatePath = path.join(REPO_ROOT, 'mcp_config.json');
  const config = JSON.parse(fs.readFileSync(templatePath, 'utf8'));
  const serverKey = Object.keys(config.mcpServers || {})[0] || 'ds';
  const serverEntry = config.mcpServers?.[serverKey];
  if (!serverEntry) {
    throw new Error(`mcp_config.json is missing mcpServers["${serverKey}"]`);
  }

  let preservedEnv = {};
  const targetConfigPath = path.join(targetDir, 'mcp_config.json');
  if (options.keepEnv && fs.existsSync(targetConfigPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(targetConfigPath, 'utf8'));
      preservedEnv =
        existing?.mcpServers?.[serverKey]?.env ||
        existing?.mcpServers?.['director-studio-app']?.env ||
        {};
    } catch {
      preservedEnv = {};
    }
  }

  serverEntry.env = {
    ...(serverEntry.env || {}),
    ...preservedEnv,
    ...options.envOverrides,
  };

  return { config, serverKey };
}

function replaceDir(srcSubpath, destDir) {
  const src = path.join(REPO_ROOT, srcSubpath);
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.cpSync(src, destDir, { recursive: true, dereference: true });
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  assertRequiredSources();

  fs.mkdirSync(options.target, { recursive: true });

  fs.copyFileSync(
    path.join(REPO_ROOT, 'plugin.json'),
    path.join(options.target, 'plugin.json'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'package.json'),
    path.join(options.target, 'package.json'),
  );

  replaceDir('assets', path.join(options.target, 'assets'));
  replaceDir('dist', path.join(options.target, 'dist'));
  replaceDir('skills', path.join(options.target, 'skills'));

  const { config: targetMcpConfig, serverKey } = buildTargetMcpConfig(options.target, options);
  const targetMcpPath = path.join(options.target, 'mcp_config.json');
  const hasSecret = Object.keys(
    targetMcpConfig.mcpServers[serverKey].env || {},
  ).some((key) => SECRET_ENV_KEYS.has(key));
  fs.writeFileSync(
    targetMcpPath,
    `${JSON.stringify(targetMcpConfig, null, 2)}\n`,
    { encoding: 'utf8', mode: hasSecret ? 0o600 : 0o644 },
  );

  let copiedDepsCount = 0;
  if (options.copyDeps) {
    copiedDepsCount = copyProdDependencies(options.target);
  }

  const finalEnv = targetMcpConfig.mcpServers[serverKey].env || {};
  console.log('Director Studio plugin installed successfully.');
  console.log(`Target: ${options.target}`);
  console.log('Installed artifacts:');
  console.log('  - plugin.json');
  console.log('  - mcp_config.json');
  console.log('  - package.json');
  console.log('  - assets/');
  console.log('  - dist/');
  console.log('  - skills/');
  if (options.copyDeps) {
    console.log(`  - node_modules/ (${copiedDepsCount} production packages)`);
  } else {
    console.log('  - node_modules/ (skipped via --no-copy-deps)');
  }
  console.log('Configured MCP env keys:');
  for (const [key, value] of Object.entries(finalEnv)) {
    console.log(`  - ${key}=${maskSecret(key, String(value))}`);
  }
}

try {
  main();
} catch (error) {
  console.error(`Install failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
