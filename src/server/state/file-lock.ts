/**
 * Domain-keyed async mutex, atomic JSON persistence, and credential scrubbing utilities.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const domainQueues = new Map<string, Promise<void>>();

export async function withDomainLock<T>(domain: string, fn: () => Promise<T>): Promise<T> {
  const prev = domainQueues.get(domain) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current, () => current);
  domainQueues.set(domain, chained);

  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (domainQueues.get(domain) === chained) {
      domainQueues.delete(domain);
    }
  }
}

export function resolvePluginDataDir(): string {
  const envDir = process.env.DIRECTOR_STUDIO_APP_DATA_DIR?.trim();
  if (envDir) return path.resolve(envDir);
  return path.join(os.homedir(), '.director-studio-app');
}

export async function ensurePrivateDir(dirPath: string, mode = 0o700): Promise<string> {
  await fs.mkdir(dirPath, { recursive: true, mode });
  try {
    await fs.chmod(dirPath, mode);
  } catch {
    // Windows or restricted fs
  }
  return dirPath;
}

export async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const stat = await fs.lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) return fallback;
    const raw = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function readJsonFileSync<T>(filePath: string, fallback: T): T {
  try {
    const stat = fsSync.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) return fallback;
    const raw = fsSync.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function writeJsonAtomic(
  filePath: string,
  payload: unknown,
  options?: { mode?: number },
): Promise<void> {
  const mode = options?.mode ?? 0o600;
  const dir = path.dirname(filePath);
  await ensurePrivateDir(dir, 0o700);
  const tmpName = `.tmp-${path.basename(filePath)}-${crypto.randomBytes(6).toString('hex')}`;
  const tmpPath = path.join(dir, tmpName);
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  await fs.writeFile(tmpPath, serialized, { encoding: 'utf-8', mode });
  await fs.rename(tmpPath, filePath);
}

const URL_CREDENTIAL_RE = /((?:https?|socks5h?):\/\/)([^/\s:@]+):([^/\s@]+)@/gi;
const PROXY_TOKEN_QUERY_RE = /(colab-runtime-proxy-token=)[^\s&'"]+/gi;
const BEARER_TOKEN_RE = /(Authorization:\s*Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;

export function scrubSecrets(text: string, extraSecrets: string[] = []): string {
  if (!text) return '';
  let out = text
    .replace(URL_CREDENTIAL_RE, '$1***:***@')
    .replace(PROXY_TOKEN_QUERY_RE, '$1[REDACTED]')
    .replace(BEARER_TOKEN_RE, '$1[REDACTED]');

  for (const secret of extraSecrets) {
    const trimmed = secret?.trim();
    if (trimmed && trimmed.length >= 6) {
      out = out.split(trimmed).join('[REDACTED]');
    }
  }
  return out;
}

export function maskSecret(value?: string | null): string {
  if (!value) return '';
  const v = value.trim();
  if (!v) return '';
  if (v.length <= 8) return '********';
  return `${v.slice(0, 4)}****${v.slice(-3)}`;
}

export function sanitizeSlugId(raw: string, fallbackPrefix = 'id'): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || `${fallbackPrefix}-${crypto.randomBytes(4).toString('hex')}`;
}
