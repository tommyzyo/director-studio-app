/**
 * Self-contained Google Colab Multi-Account Pool, PKCE OAuth2 Manager,
 * Sub-second GPU Racer, TFE Keep-Alive, Drive Mounter, and Colab ComfyUI (:8188) Driver.
 *
 * Completely independent of any external website or third-party plugin.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProxyAgent, WebSocket as UndiciWebSocket, fetch as undiciFetch, type Dispatcher } from 'undici';
import { H3_COLAB_PRESETS } from '../../shared/h3-catalog.js';
import {
  ensurePrivateDir,
  readJsonFile,
  resolvePluginDataDir,
  sanitizeSlugId,
  scrubSecrets,
  withDomainLock,
  writeJsonAtomic,
} from '../state/file-lock.js';

export type ColabGpuSpecId = 'G4' | 'H100' | 'A100_80' | 'A100_40' | 'L4' | 'T4';
export type ColabAccelerator = 'G4' | 'H100' | 'A100' | 'L4' | 'T4';
export type ColabAccountRoutingPolicy = 'auto_highest_ccu' | 'pinned';

export interface ColabEngineConfig {
  routingPolicy: ColabAccountRoutingPolicy;
  activeAccountId: string | null;
  proxyUrl: string;
  proxyEnabled: boolean;
  defaultKeepAlive: boolean;
  driveRootPath: string;
  capsuleArchiveName: string;
  comfyPort: number;
}

export interface ColabAccountRecord {
  id: string;
  label: string;
  email: string;
  preferredGpu: ColabGpuSpecId;
  frozen: boolean;
  status: 'connected' | 'auth_required' | 'frozen' | '412_cooldown' | 'error';
  balanceCcu: number | null;
  rateCcuPerHour: number | null;
  assignmentsCount: number;
  eligibleGpus?: string[];
  rateLimitedUntilMs?: number;
  lastError?: string;
  lastCheckedAt?: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredOAuthCredentials {
  type: 'authorized_user';
  client_id: string;
  client_secret: string;
  refresh_token: string;
}

export interface ColabRuntimeSession {
  endpoint: string;
  accountId: string;
  accountLabel: string;
  accountEmail: string;
  accelerator: string;
  machineShape: 'High-RAM' | 'Standard';
  proxyUrl: string;
  proxyToken: string;
  tokenExpiresAt: string;
  keepAliveEnabled: boolean;
  status: 'running' | 'idle' | 'snoozed' | 'stopped';
  driveStatus: 'unmounted' | 'mounting' | 'mounted' | 'auth_required' | 'failed';
  driveAuthUrl?: string;
  driveError?: string;
  comfyStatus: 'offline' | 'booting' | 'ready' | 'failed';
  comfyVersion?: string;
  comfyError?: string;
  activeCapsuleId?: string;
  kernelId?: string;
  vramTotalGb: number;
  vramUsedGb: number;
  gpuUtilPct?: number;
  ramTotalGb: number;
  ramUsedGb: number;
  diskTotalGb: number;
  diskUsedGb: number;
  directProxy8188Supported?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ColabRaceJob {
  id: string;
  status: 'racing' | 'won' | 'stopped' | 'failed';
  gpus: string[];
  specIds: ColabGpuSpecId[];
  targetCount: number;
  wonCount: number;
  wonEndpoints: string[];
  account?: string;
  accountIds: string[];
  autoMountComfy: boolean;
  attempts: number;
  message: string;
  startedAt: string;
  finishedAt?: string;
}

interface PendingOAuthSession {
  loginId: string;
  codeVerifier: string;
  state: string;
  label?: string;
  preferredGpu?: ColabGpuSpecId;
  createdAtMs: number;
}

const DEFAULT_OAUTH_CLIENT = {
  clientId:
    process.env.DIRECTOR_COLAB_OAUTH_CLIENT_ID?.trim() ||
    '764086051850-6qr4p6gpi6hn506pt8ejuq83di341hur.apps.googleusercontent.com',
  clientSecret:
    process.env.DIRECTOR_COLAB_OAUTH_CLIENT_SECRET?.trim() ||
    'd-FL95Q19q7MQmFpd7hHD0Ty',
  authUri: 'https://accounts.google.com/o/oauth2/auth',
  tokenUri: 'https://oauth2.googleapis.com/token',
  userInfoUri: 'https://www.googleapis.com/oauth2/v2/userinfo',
  redirectUri: 'https://sdk.cloud.google.com/applicationdefaultauthcode.html',
  scopes: [
    'openid',
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/cloud-platform',
    'https://www.googleapis.com/auth/colaboratory',
    'https://www.googleapis.com/auth/drive',
  ],
};

export const GPU_SPECS: Record<
  ColabGpuSpecId,
  { id: ColabGpuSpecId; label: string; accelerator: ColabAccelerator; highMem: boolean; vramGb: number }
> = {
  G4: { id: 'G4', label: 'G4 96G', accelerator: 'G4', highMem: false, vramGb: 96 },
  H100: { id: 'H100', label: 'H100 80G', accelerator: 'H100', highMem: false, vramGb: 80 },
  A100_80: { id: 'A100_80', label: 'A100 80G', accelerator: 'A100', highMem: true, vramGb: 80 },
  A100_40: { id: 'A100_40', label: 'A100 40G', accelerator: 'A100', highMem: false, vramGb: 40 },
  L4: { id: 'L4', label: 'L4 24G', accelerator: 'L4', highMem: false, vramGb: 24 },
  T4: { id: 'T4', label: 'T4 16G', accelerator: 'T4', highMem: false, vramGb: 16 },
};

const DEFAULT_CONFIG: ColabEngineConfig = {
  routingPolicy: 'auto_highest_ccu',
  activeAccountId: null,
  proxyUrl: '',
  proxyEnabled: false,
  defaultKeepAlive: true,
  driveRootPath: '/content/drive/MyDrive/AI_Workstation/Director_Colab_CUDA',
  capsuleArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
  comfyPort: 8188,
};

const BYTES_PER_GB = 1024 ** 3;
const CHUNK_BYTES = 1536 * 1024; // 1.5 MiB for Jupyter /api/contents

function stripXssi(text: string): string {
  const trimmed = text.trimStart();
  if (trimmed.startsWith(")]}'")) {
    const nl = trimmed.indexOf('\n');
    return nl >= 0 ? trimmed.slice(nl + 1) : '';
  }
  return text;
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function uuidToWebSafeBase64(uuid: string): string {
  const transformed = uuid.replace(/-/g, '_');
  return transformed + '.'.repeat(Math.max(0, 44 - transformed.length));
}

export function parseGpuSpecId(raw: string): ColabGpuSpecId {
  const u = raw.trim().toUpperCase();
  if (u.includes('G4')) return 'G4';
  if (u.includes('H100')) return 'H100';
  if (u.includes('A100') && (u.includes('80') || u.includes('HM') || u.includes('HIGH'))) return 'A100_80';
  if (u.includes('A100')) return 'A100_40';
  if (u.includes('L4')) return 'L4';
  if (u.includes('T4')) return 'T4';
  return 'G4';
}

function inferVramGb(accelerator: string, shape?: string | number): number {
  const u = accelerator.toUpperCase();
  if (u.includes('G4') || u.includes('6000')) return 96;
  if (u.includes('H100')) return 80;
  if (u.includes('A100')) return String(shape).toLowerCase().includes('high') || shape === 1 ? 80 : 40;
  if (u.includes('L4')) return 24;
  return 16;
}

export class ColabEngine {
  private readonly pendingLogins = new Map<string, PendingOAuthSession>();
  private readonly accessTokenCache = new Map<string, { token: string; expiresAtMs: number }>();
  private readonly inFlightTokenRefresh = new Map<string, Promise<string>>();
  private readonly activeRaceControllers = new Map<string, AbortController>();
  private proxyAgentCache: { url: string; agent: ProxyAgent } | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;

  private get colabBaseUrl(): string {
    return (process.env.DIRECTOR_COLAB_BASE_URL?.trim() || 'https://colab.research.google.com').replace(/\/+$/, '');
  }

  private get tokenEndpoint(): string {
    return process.env.DIRECTOR_COLAB_TOKEN_URL?.trim() || DEFAULT_OAUTH_CLIENT.tokenUri;
  }

  private get userInfoEndpoint(): string {
    return process.env.DIRECTOR_COLAB_USERINFO_URL?.trim() || DEFAULT_OAUTH_CLIENT.userInfoUri;
  }

  private get colabDir(): string {
    return path.join(resolvePluginDataDir(), 'colab');
  }

  private get configPath(): string {
    return path.join(this.colabDir, 'config.json');
  }

  private get accountsPath(): string {
    return path.join(this.colabDir, 'accounts.json');
  }

  private get sessionsPath(): string {
    return path.join(this.colabDir, 'sessions.json');
  }

  private get racesPath(): string {
    return path.join(this.colabDir, 'races.json');
  }

  private credentialPath(accountId: string): string {
    return path.join(this.colabDir, 'credentials', `${sanitizeSlugId(accountId, 'acct')}.json`);
  }

  async getConfig(): Promise<ColabEngineConfig> {
    const raw = await readJsonFile<Partial<ColabEngineConfig>>(this.configPath, {});
    return {
      ...DEFAULT_CONFIG,
      ...raw,
      routingPolicy: raw.routingPolicy === 'pinned' ? 'pinned' : 'auto_highest_ccu',
      comfyPort: typeof raw.comfyPort === 'number' && raw.comfyPort > 0 ? raw.comfyPort : 8188,
    };
  }

  async updateConfig(partial: Partial<ColabEngineConfig>): Promise<ColabEngineConfig> {
    return withDomainLock('colab:config', async () => {
      const current = await this.getConfig();
      const next: ColabEngineConfig = {
        ...current,
        ...(partial.routingPolicy ? { routingPolicy: partial.routingPolicy } : {}),
        ...(partial.activeAccountId !== undefined ? { activeAccountId: partial.activeAccountId } : {}),
        ...(typeof partial.proxyUrl === 'string' ? { proxyUrl: partial.proxyUrl.trim() } : {}),
        ...(typeof partial.proxyEnabled === 'boolean' ? { proxyEnabled: partial.proxyEnabled } : {}),
        ...(typeof partial.defaultKeepAlive === 'boolean' ? { defaultKeepAlive: partial.defaultKeepAlive } : {}),
        ...(typeof partial.driveRootPath === 'string' && partial.driveRootPath.trim()
          ? { driveRootPath: partial.driveRootPath.trim() }
          : {}),
        ...(typeof partial.capsuleArchiveName === 'string' && partial.capsuleArchiveName.trim()
          ? { capsuleArchiveName: partial.capsuleArchiveName.trim() }
          : {}),
        ...(typeof partial.comfyPort === 'number' && partial.comfyPort > 0
          ? { comfyPort: partial.comfyPort }
          : {}),
      };
      await writeJsonAtomic(this.configPath, next, { mode: 0o600 });
      return next;
    });
  }

  private async getDispatcher(): Promise<Dispatcher | undefined> {
    const cfg = await this.getConfig();
    if (!cfg.proxyEnabled || !cfg.proxyUrl) return undefined;
    if (this.proxyAgentCache && this.proxyAgentCache.url === cfg.proxyUrl) {
      return this.proxyAgentCache.agent;
    }
    const agent = new ProxyAgent(cfg.proxyUrl);
    this.proxyAgentCache = { url: cfg.proxyUrl, agent };
    return agent;
  }

  private async fetchRaw(
    url: string,
    init: {
      method?: string;
      headers?: Record<string, string>;
      body?: string | Uint8Array;
      timeoutMs?: number;
      signal?: AbortSignal;
    } = {},
  ): Promise<{ ok: boolean; status: number; text: string; bytes: Buffer; headers: Headers }> {
    const dispatcher = await this.getDispatcher();
    const timeoutSignal = AbortSignal.timeout(init.timeoutMs ?? 20_000);
    const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
    const res = await undiciFetch(url, {
      method: init.method ?? 'GET',
      headers: init.headers,
      body: init.body,
      dispatcher,
      signal,
    });
    const arr = await res.arrayBuffer();
    const bytes = Buffer.from(arr);
    return {
      ok: res.ok,
      status: res.status,
      text: bytes.toString('utf-8'),
      bytes,
      headers: res.headers as unknown as Headers,
    };
  }

  // ==========================================================================
  // Account Pool & OAuth2 PKCE
  // ==========================================================================

  async listAccounts(): Promise<ColabAccountRecord[]> {
    const list = await readJsonFile<ColabAccountRecord[]>(this.accountsPath, []);
    const now = Date.now();
    return list.map((a) => {
      const rateLimited = typeof a.rateLimitedUntilMs === 'number' && a.rateLimitedUntilMs > now;
      return {
        ...a,
        status: a.frozen ? 'frozen' : rateLimited ? '412_cooldown' : a.status,
      };
    });
  }

  private async saveAccountsUnlocked(accounts: ColabAccountRecord[]): Promise<void> {
    await writeJsonAtomic(this.accountsPath, accounts, { mode: 0o600 });
  }

  startOAuthLogin(options?: {
    label?: string;
    preferredGpu?: string;
  }): { loginId: string; authUrl: string; expiresInSec: number } {
    const now = Date.now();
    for (const [k, v] of this.pendingLogins.entries()) {
      if (now - v.createdAtMs > 15 * 60_000) this.pendingLogins.delete(k);
    }
    const loginId = crypto.randomUUID();
    const codeVerifier = base64Url(crypto.randomBytes(48));
    const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
    const state = base64Url(crypto.randomBytes(24));

    this.pendingLogins.set(loginId, {
      loginId,
      codeVerifier,
      state,
      label: options?.label?.trim() || undefined,
      preferredGpu: options?.preferredGpu ? parseGpuSpecId(options.preferredGpu) : 'G4',
      createdAtMs: now,
    });

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: DEFAULT_OAUTH_CLIENT.clientId,
      redirect_uri: DEFAULT_OAUTH_CLIENT.redirectUri,
      scope: DEFAULT_OAUTH_CLIENT.scopes.join(' '),
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent',
      token_usage: 'remote',
    });

    return {
      loginId,
      authUrl: `${DEFAULT_OAUTH_CLIENT.authUri}?${params.toString()}`,
      expiresInSec: 900,
    };
  }

  cancelOAuthLogin(loginId?: string): void {
    if (loginId) {
      this.pendingLogins.delete(loginId);
    } else {
      this.pendingLogins.clear();
    }
  }

  async completeOAuthLogin(params: {
    loginId: string;
    code: string;
    label?: string;
    preferredGpu?: string;
  }): Promise<ColabAccountRecord> {
    const pending = this.pendingLogins.get(params.loginId);
    if (!pending) {
      throw new Error('OAuth 登录会话已过期或不存在，请重新生成授权链接。');
    }

    let cleanCode = params.code.trim();
    if (cleanCode.startsWith('http://') || cleanCode.startsWith('https://')) {
      try {
        const parsedUrl = new URL(cleanCode);
        cleanCode = parsedUrl.searchParams.get('code')?.trim() || cleanCode;
      } catch {
        // use raw code
      }
    }
    if (!cleanCode) {
      throw new Error('授权码不能为空。');
    }

    const body = new URLSearchParams({
      code: cleanCode,
      client_id: DEFAULT_OAUTH_CLIENT.clientId,
      client_secret: DEFAULT_OAUTH_CLIENT.clientSecret,
      redirect_uri: DEFAULT_OAUTH_CLIENT.redirectUri,
      code_verifier: pending.codeVerifier,
      grant_type: 'authorization_code',
    }).toString();

    const tokenRes = await this.fetchRaw(this.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      timeoutMs: 15_000,
    });

    if (!tokenRes.ok) {
      throw new Error(`Google OAuth 换取凭据失败 (${tokenRes.status}): ${scrubSecrets(tokenRes.text.slice(0, 200))}`);
    }

    const tokenJson = JSON.parse(tokenRes.text) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!tokenJson.access_token || !tokenJson.refresh_token) {
      throw new Error('Google 未返回 refresh_token，请确认已完整勾选同意授权。');
    }

    this.pendingLogins.delete(params.loginId);

    const email = await this.fetchGoogleEmail(tokenJson.access_token);
    const preferredGpu = params.preferredGpu
      ? parseGpuSpecId(params.preferredGpu)
      : pending.preferredGpu || 'G4';

    const account = await this.upsertAuthorizedAccount({
      email,
      label: params.label?.trim() || pending.label,
      preferredGpu,
      credentials: {
        type: 'authorized_user',
        client_id: DEFAULT_OAUTH_CLIENT.clientId,
        client_secret: DEFAULT_OAUTH_CLIENT.clientSecret,
        refresh_token: tokenJson.refresh_token,
      },
      initialAccessToken: {
        token: tokenJson.access_token,
        expiresInSec: Number(tokenJson.expires_in ?? 3500),
      },
    });

    await this.refreshAccountsCcu(account.id).catch(() => {});
    const refreshed = (await this.listAccounts()).find((a) => a.id === account.id);
    return refreshed ?? account;
  }

  async importCredentialsJson(params: {
    jsonText: string;
    label?: string;
    email?: string;
    preferredGpu?: string;
  }): Promise<ColabAccountRecord> {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(params.jsonText) as Record<string, unknown>;
    } catch {
      throw new Error('凭据 JSON 格式无效。');
    }

    const refreshToken =
      typeof parsed.refresh_token === 'string'
        ? parsed.refresh_token.trim()
        : typeof (parsed.token as Record<string, unknown> | undefined)?.refresh_token === 'string'
          ? String((parsed.token as Record<string, unknown>).refresh_token).trim()
          : '';
    if (!refreshToken) {
      throw new Error('凭据 JSON 中缺少 refresh_token 字段。');
    }
    const clientId =
      typeof parsed.client_id === 'string' && parsed.client_id.trim()
        ? parsed.client_id.trim()
        : DEFAULT_OAUTH_CLIENT.clientId;
    const clientSecret =
      typeof parsed.client_secret === 'string' && parsed.client_secret.trim()
        ? parsed.client_secret.trim()
        : DEFAULT_OAUTH_CLIENT.clientSecret;

    const tempCreds: StoredOAuthCredentials = {
      type: 'authorized_user',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    };

    const refreshed = await this.exchangeRefreshToken(tempCreds);
    const email =
      params.email?.trim() ||
      (typeof parsed.email === 'string' && parsed.email.trim() ? parsed.email.trim() : '') ||
      (await this.fetchGoogleEmail(refreshed.accessToken));

    const account = await this.upsertAuthorizedAccount({
      email,
      label: params.label?.trim(),
      preferredGpu: params.preferredGpu ? parseGpuSpecId(params.preferredGpu) : 'G4',
      credentials: tempCreds,
      initialAccessToken: {
        token: refreshed.accessToken,
        expiresInSec: refreshed.expiresInSec,
      },
    });

    await this.refreshAccountsCcu(account.id).catch(() => {});
    return (await this.listAccounts()).find((a) => a.id === account.id) ?? account;
  }

  /**
   * Read-only scan of standard local Colab CLI / plugin credential locations on this machine
   * so users can migrate existing Google Colab accounts into Director Studio's standalone pool in one click.
   */
  async importFromLocalMachine(): Promise<{ importedCount: number; accounts: ColabAccountRecord[] }> {
    const home = os.homedir();
    const candidates: Array<{ filePath: string; labelHint?: string; emailHint?: string }> = [];

    // 1. Standard ~/.config/colab-cli/token.json
    const cliToken = path.join(home, '.config', 'colab-cli', 'token.json');
    if (fsSync.existsSync(cliToken)) {
      candidates.push({ filePath: cliToken, labelHint: 'colab-cli' });
    }

    // 2. Local Antigravity plugin_data/agy-colab/accounts
    const agyColabDir = path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-colab');
    const agyAccountsMetaPath = path.join(agyColabDir, 'accounts.json');
    const agyCredsDir = path.join(agyColabDir, 'credentials');
    if (fsSync.existsSync(agyCredsDir)) {
      const metaList = await readJsonFile<Array<{ id?: string; label?: string; email?: string }>>(
        agyAccountsMetaPath,
        [],
      );
      const metaById = new Map(metaList.filter((m) => m.id).map((m) => [String(m.id), m]));
      const entries = await fs.readdir(agyCredsDir).catch(() => []);
      for (const name of entries) {
        if (!name.endsWith('.json')) continue;
        const id = name.slice(0, -5);
        const meta = metaById.get(id);
        candidates.push({
          filePath: path.join(agyCredsDir, name),
          labelHint: meta?.label || id,
          emailHint: meta?.email,
        });
      }
    }

    let importedCount = 0;
    for (const item of candidates) {
      try {
        const raw = await fs.readFile(item.filePath, 'utf-8');
        await this.importCredentialsJson({
          jsonText: raw,
          label: item.labelHint,
          email: item.emailHint,
        });
        importedCount += 1;
      } catch {
        // skip invalid or expired credential files cleanly
      }
    }

    return {
      importedCount,
      accounts: await this.listAccounts(),
    };
  }

  private async fetchGoogleEmail(accessToken: string): Promise<string> {
    try {
      const res = await this.fetchRaw(this.userInfoEndpoint, {
        headers: { Authorization: `Bearer ${accessToken}` },
        timeoutMs: 10_000,
      });
      if (res.ok) {
        const parsed = JSON.parse(res.text) as { email?: string };
        if (typeof parsed.email === 'string' && parsed.email.trim()) {
          return parsed.email.trim();
        }
      }
    } catch {
      // fall through
    }
    return `colab-${crypto.randomBytes(3).toString('hex')}`;
  }

  private async upsertAuthorizedAccount(input: {
    email: string;
    label?: string;
    preferredGpu: ColabGpuSpecId;
    credentials: StoredOAuthCredentials;
    initialAccessToken?: { token: string; expiresInSec: number };
  }): Promise<ColabAccountRecord> {
    return withDomainLock('colab:accounts', async () => {
      const accounts = await readJsonFile<ColabAccountRecord[]>(this.accountsPath, []);
      const nowIso = new Date().toISOString();
      const existing = accounts.find(
        (a) => a.email.toLowerCase() === input.email.toLowerCase(),
      );
      const prefix = input.email.split('@')[0] || 'colab';
      const id = existing?.id || sanitizeSlugId(prefix, 'colab');
      const uniqueId =
        !existing && accounts.some((a) => a.id === id)
          ? `${id}-${crypto.randomBytes(2).toString('hex')}`
          : id;

      await ensurePrivateDir(path.join(this.colabDir, 'credentials'), 0o700);
      await writeJsonAtomic(this.credentialPath(uniqueId), input.credentials, { mode: 0o600 });

      if (input.initialAccessToken) {
        this.accessTokenCache.set(uniqueId, {
          token: input.initialAccessToken.token,
          expiresAtMs: Date.now() + Math.max(60, input.initialAccessToken.expiresInSec - 180) * 1000,
        });
      }

      const record: ColabAccountRecord = existing
        ? {
            ...existing,
            label: input.label || existing.label,
            email: input.email,
            preferredGpu: input.preferredGpu || existing.preferredGpu,
            status: existing.frozen ? 'frozen' : 'connected',
            lastError: undefined,
            updatedAt: nowIso,
          }
        : {
            id: uniqueId,
            label: input.label || prefix,
            email: input.email,
            preferredGpu: input.preferredGpu,
            frozen: false,
            status: 'connected',
            balanceCcu: null,
            rateCcuPerHour: null,
            assignmentsCount: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          };

      const next = existing
        ? accounts.map((a) => (a.id === existing.id ? record : a))
        : [...accounts, record];
      await this.saveAccountsUnlocked(next);
      return record;
    });
  }

  async updateAccount(
    accountId: string,
    patch: { label?: string; preferredGpu?: string; frozen?: boolean },
  ): Promise<ColabAccountRecord> {
    return withDomainLock('colab:accounts', async () => {
      const accounts = await readJsonFile<ColabAccountRecord[]>(this.accountsPath, []);
      const idx = accounts.findIndex((a) => a.id === accountId || a.email === accountId || a.label === accountId);
      if (idx < 0) throw new Error(`未找到 Colab 账号: ${accountId}`);
      const curr = accounts[idx];
      const frozen = typeof patch.frozen === 'boolean' ? patch.frozen : curr.frozen;
      const updated: ColabAccountRecord = {
        ...curr,
        ...(patch.label?.trim() ? { label: patch.label.trim() } : {}),
        ...(patch.preferredGpu ? { preferredGpu: parseGpuSpecId(patch.preferredGpu) } : {}),
        frozen,
        status: frozen ? 'frozen' : curr.status === 'frozen' ? 'connected' : curr.status,
        updatedAt: new Date().toISOString(),
      };
      accounts[idx] = updated;
      await this.saveAccountsUnlocked(accounts);
      return updated;
    });
  }

  async deleteAccount(accountId: string, force = false): Promise<void> {
    await withDomainLock('colab:accounts', async () => {
      const accounts = await readJsonFile<ColabAccountRecord[]>(this.accountsPath, []);
      const target = accounts.find((a) => a.id === accountId || a.email === accountId);
      if (!target) throw new Error(`未找到 Colab 账号: ${accountId}`);
      const sessions = await this.listSessions();
      const activeForAcct = sessions.filter((s) => s.accountId === target.id && s.status !== 'stopped');
      if (!force && activeForAcct.length > 0) {
        throw new Error(`账号 ${target.label} 仍有 ${activeForAcct.length} 台活跃云端实例，请先释放后再删除。`);
      }
      await this.saveAccountsUnlocked(accounts.filter((a) => a.id !== target.id));
      this.accessTokenCache.delete(target.id);
      await fs.rm(this.credentialPath(target.id), { force: true }).catch(() => {});
    });
  }

  private async exchangeRefreshToken(
    creds: StoredOAuthCredentials,
  ): Promise<{ accessToken: string; expiresInSec: number }> {
    const body = new URLSearchParams({
      client_id: creds.client_id,
      client_secret: creds.client_secret,
      refresh_token: creds.refresh_token,
      grant_type: 'refresh_token',
    }).toString();

    const res = await this.fetchRaw(this.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      timeoutMs: 15_000,
    });
    if (!res.ok) {
      throw new Error(`刷新 Google Access Token 失败 (${res.status}): ${scrubSecrets(res.text.slice(0, 180))}`);
    }
    const parsed = JSON.parse(res.text) as { access_token?: string; expires_in?: number };
    if (!parsed.access_token) {
      throw new Error('刷新 Token 响应缺少 access_token');
    }
    return {
      accessToken: parsed.access_token,
      expiresInSec: Number(parsed.expires_in ?? 3500),
    };
  }

  async getAccessToken(accountId: string, forceRefresh = false): Promise<string> {
    if (!forceRefresh) {
      const cached = this.accessTokenCache.get(accountId);
      if (cached && cached.expiresAtMs > Date.now()) {
        return cached.token;
      }
    }
    const existingFlight = this.inFlightTokenRefresh.get(accountId);
    if (existingFlight) return existingFlight;

    const promise = (async () => {
      const creds = await readJsonFile<StoredOAuthCredentials | null>(this.credentialPath(accountId), null);
      if (!creds?.refresh_token) {
        throw new Error(`账号 ${accountId} 缺少本地 OAuth 凭据，请重新授权。`);
      }
      const { accessToken, expiresInSec } = await this.exchangeRefreshToken(creds);
      this.accessTokenCache.set(accountId, {
        token: accessToken,
        expiresAtMs: Date.now() + Math.max(60, expiresInSec - 180) * 1000,
      });
      return accessToken;
    })();

    this.inFlightTokenRefresh.set(accountId, promise);
    try {
      return await promise;
    } finally {
      this.inFlightTokenRefresh.delete(accountId);
    }
  }

  // ==========================================================================
  // Colab TFE API: CCU, Assignments, Assign/Unassign, Keep-Alive, Resources
  // ==========================================================================

  private async callColabTun(
    accountId: string,
    pathWithQuery: string,
    options: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      timeoutMs?: number;
      signal?: AbortSignal;
    } = {},
  ): Promise<{ ok: boolean; status: number; text: string }> {
    const sep = pathWithQuery.includes('?') ? '&' : '?';
    const url = `${this.colabBaseUrl}${pathWithQuery}${sep}authuser=0`;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await this.getAccessToken(accountId, attempt > 0);
      const res = await this.fetchRaw(url, {
        method: options.method ?? 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Colab-Client-Agent': 'colab-cli',
          ...(options.headers ?? {}),
        },
        body: options.body,
        timeoutMs: options.timeoutMs ?? 15_000,
        signal: options.signal,
      });
      if (res.status === 401 && attempt === 0) continue;
      return { ok: res.ok, status: res.status, text: res.text };
    }
    return { ok: false, status: 401, text: 'Unauthorized' };
  }

  async listSessions(): Promise<ColabRuntimeSession[]> {
    return readJsonFile<ColabRuntimeSession[]>(this.sessionsPath, []);
  }

  private async upsertSession(
    endpoint: string,
    patch: Partial<ColabRuntimeSession> & { accountId?: string },
  ): Promise<ColabRuntimeSession> {
    return withDomainLock('colab:sessions', async () => {
      const sessions = await readJsonFile<ColabRuntimeSession[]>(this.sessionsPath, []);
      const idx = sessions.findIndex((s) => s.endpoint === endpoint);
      const nowIso = new Date().toISOString();
      const base: ColabRuntimeSession =
        idx >= 0
          ? sessions[idx]
          : {
              endpoint,
              accountId: patch.accountId || '',
              accountLabel: patch.accountLabel || '',
              accountEmail: patch.accountEmail || '',
              accelerator: patch.accelerator || 'G4',
              machineShape: patch.machineShape || 'Standard',
              proxyUrl: patch.proxyUrl || '',
              proxyToken: patch.proxyToken || '',
              tokenExpiresAt: patch.tokenExpiresAt || new Date(Date.now() + 3600_000).toISOString(),
              keepAliveEnabled: true,
              status: 'running',
              driveStatus: 'unmounted',
              comfyStatus: 'offline',
              vramTotalGb: patch.vramTotalGb ?? inferVramGb(patch.accelerator || 'G4', patch.machineShape),
              vramUsedGb: 0,
              ramTotalGb: 0,
              ramUsedGb: 0,
              diskTotalGb: 0,
              diskUsedGb: 0,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
      const merged: ColabRuntimeSession = {
        ...base,
        ...patch,
        endpoint,
        updatedAt: nowIso,
      };
      if (idx >= 0) {
        sessions[idx] = merged;
      } else {
        sessions.push(merged);
      }
      await writeJsonAtomic(this.sessionsPath, sessions, { mode: 0o600 });
      this.ensureKeepAliveLoop();
      return merged;
    });
  }

  private async removeSession(endpoint: string): Promise<void> {
    await withDomainLock('colab:sessions', async () => {
      const sessions = await readJsonFile<ColabRuntimeSession[]>(this.sessionsPath, []);
      await writeJsonAtomic(
        this.sessionsPath,
        sessions.filter((s) => s.endpoint !== endpoint),
        { mode: 0o600 },
      );
    });
  }

  async refreshAccountsCcu(targetAccountId?: string): Promise<{
    accounts: ColabAccountRecord[];
    sessions: ColabRuntimeSession[];
  }> {
    const accounts = await this.listAccounts();
    const cfg = await this.getConfig();
    const targets = targetAccountId
      ? accounts.filter((a) => a.id === targetAccountId || a.email === targetAccountId || a.label === targetAccountId)
      : accounts.filter((a) => !a.frozen);

    const discoveredEndpointsByAccount = new Map<string, Set<string>>();

    await Promise.allSettled(
      targets.map(async (acct) => {
        try {
          const [ccuRes, assignRes] = await Promise.all([
            this.callColabTun(acct.id, '/tun/m/ccu-info'),
            this.callColabTun(acct.id, '/tun/m/assignments'),
          ]);

          if (ccuRes.status === 401 || assignRes.status === 401) {
            await withDomainLock('colab:accounts', async () => {
              const all = await readJsonFile<ColabAccountRecord[]>(this.accountsPath, []);
              const next = all.map((a) =>
                a.id === acct.id
                  ? { ...a, status: 'auth_required' as const, lastError: 'OAuth 授权失效 (401)', updatedAt: new Date().toISOString() }
                  : a,
              );
              await this.saveAccountsUnlocked(next);
            });
            return;
          }

          const ccuData = ccuRes.ok ? (JSON.parse(stripXssi(ccuRes.text) || '{}') as Record<string, unknown>) : {};
          const assignData = assignRes.ok
            ? (JSON.parse(stripXssi(assignRes.text) || '{}') as { assignments?: Array<Record<string, unknown>> })
            : {};
          const rawAssignments = Array.isArray(assignData.assignments) ? assignData.assignments : [];

          const endpointSet = new Set<string>();
          for (const item of rawAssignments) {
            const endpoint = typeof item.endpoint === 'string' ? item.endpoint : '';
            const proxyInfo = (item.runtimeProxyInfo as Record<string, unknown> | undefined) || {};
            const proxyUrl = typeof proxyInfo.url === 'string' ? proxyInfo.url : '';
            const proxyToken = typeof proxyInfo.token === 'string' ? proxyInfo.token : '';
            if (!endpoint || !proxyUrl || !proxyToken) continue;
            endpointSet.add(endpoint);
            const expSec = Number(proxyInfo.tokenExpiresInSeconds ?? 3600);
            const accel = String(item.accelerator || 'G4');
            const shape: 'High-RAM' | 'Standard' =
              String(item.machineShape || '').toLowerCase().includes('high') || item.machineShape === 1
                ? 'High-RAM'
                : 'Standard';

            const session = await this.upsertSession(endpoint, {
              accountId: acct.id,
              accountLabel: acct.label,
              accountEmail: acct.email,
              accelerator: accel,
              machineShape: shape,
              proxyUrl,
              proxyToken,
              tokenExpiresAt: new Date(Date.now() + Math.max(60, expSec) * 1000).toISOString(),
              status: 'running',
            });
            await this.probeRuntimeTelemetry(session).catch(() => {});
          }
          discoveredEndpointsByAccount.set(acct.id, endpointSet);

          const rawBal = Number(ccuData.currentBalance);
          const rawRate = Number(ccuData.consumptionRateHourly ?? 0);
          const eligibleGpus = Array.isArray(ccuData.eligibleGpus)
            ? ccuData.eligibleGpus.map((g) => String(g).toUpperCase())
            : undefined;

          await withDomainLock('colab:accounts', async () => {
            const all = await readJsonFile<ColabAccountRecord[]>(this.accountsPath, []);
            const nowIso = new Date().toISOString();
            const next = all.map((a) =>
              a.id === acct.id
                ? {
                    ...a,
                    status: a.frozen ? ('frozen' as const) : ('connected' as const),
                    balanceCcu: Number.isFinite(rawBal) ? Number(rawBal.toFixed(2)) : a.balanceCcu,
                    rateCcuPerHour: Number.isFinite(rawRate) ? Number(rawRate.toFixed(2)) : a.rateCcuPerHour,
                    assignmentsCount: rawAssignments.length,
                    ...(eligibleGpus ? { eligibleGpus } : {}),
                    lastError: undefined,
                    lastCheckedAt: nowIso,
                    updatedAt: nowIso,
                  }
                : a,
            );
            await this.saveAccountsUnlocked(next);
          });
        } catch (err) {
          const msg = scrubSecrets(err instanceof Error ? err.message : String(err));
          await withDomainLock('colab:accounts', async () => {
            const all = await readJsonFile<ColabAccountRecord[]>(this.accountsPath, []);
            const next = all.map((a) =>
              a.id === acct.id ? { ...a, status: 'error' as const, lastError: msg, updatedAt: new Date().toISOString() } : a,
            );
            await this.saveAccountsUnlocked(next);
          });
        }
      }),
    );

    // Prune stale sessions for refreshed accounts whose endpoints disappeared upstream
    if (discoveredEndpointsByAccount.size > 0) {
      await withDomainLock('colab:sessions', async () => {
        const sessions = await readJsonFile<ColabRuntimeSession[]>(this.sessionsPath, []);
        const filtered = sessions.filter((s) => {
          const liveSet = discoveredEndpointsByAccount.get(s.accountId);
          return !liveSet || liveSet.has(s.endpoint);
        });
        await writeJsonAtomic(this.sessionsPath, filtered, { mode: 0o600 });
      });
    }

    if (cfg.defaultKeepAlive) this.ensureKeepAliveLoop();
    return {
      accounts: await this.listAccounts(),
      sessions: await this.listSessions(),
    };
  }

  async probeRuntimeTelemetry(session: ColabRuntimeSession): Promise<ColabRuntimeSession> {
    if (!session.proxyUrl || !session.proxyToken) return session;
    const base = session.proxyUrl.replace(/\/+$/, '');
    try {
      const res = await this.fetchRaw(`${base}/api/colab/resources`, {
        headers: {
          Accept: 'application/json',
          'X-Colab-Runtime-Proxy-Token': session.proxyToken,
          'X-Colab-Client-Agent': 'colab-cli',
        },
        timeoutMs: 7_000,
      });
      if (!res.ok) return session;
      const raw = JSON.parse(stripXssi(res.text) || '{}') as Record<string, unknown>;
      const gpus = Array.isArray(raw.gpus) ? (raw.gpus as Array<Record<string, unknown>>) : [];
      const gpu0 = gpus[0] || {};
      const mem = (raw.memory as Record<string, unknown> | undefined) || {};
      const disks = Array.isArray(raw.disks) ? (raw.disks as Array<Record<string, unknown>>) : [];
      const fs0 = ((disks[0]?.filesystem as Record<string, unknown> | undefined) || disks[0] || {}) as Record<
        string,
        unknown
      >;

      const toGb = (v: unknown, fallback: number) =>
        typeof v === 'number' && Number.isFinite(v) ? Number((v / BYTES_PER_GB).toFixed(1)) : fallback;

      const rawUtil = Number(gpu0.gpuUtilization ?? gpu0.utilization ?? NaN);
      const gpuUtilPct = Number.isFinite(rawUtil)
        ? Math.min(100, Math.round(rawUtil <= 1 ? rawUtil * 100 : rawUtil))
        : undefined;

      return this.upsertSession(session.endpoint, {
        accelerator: typeof gpu0.name === 'string' && gpu0.name ? gpu0.name : session.accelerator,
        vramUsedGb: toGb(gpu0.memoryUsedBytes ?? gpu0.usedBytes, session.vramUsedGb),
        vramTotalGb: toGb(gpu0.memoryTotalBytes ?? gpu0.totalBytes, session.vramTotalGb),
        ...(gpuUtilPct !== undefined ? { gpuUtilPct } : {}),
        ramUsedGb: toGb(mem.usedBytes ?? mem.memoryUsedBytes, session.ramUsedGb),
        ramTotalGb: toGb(mem.totalBytes ?? mem.memoryTotalBytes, session.ramTotalGb),
        diskUsedGb: toGb(fs0.usedBytes, session.diskUsedGb),
        diskTotalGb: toGb(fs0.totalBytes, session.diskTotalGb),
      });
    } catch {
      return session;
    }
  }

  async refreshRuntimeToken(endpoint: string): Promise<ColabRuntimeSession> {
    const sessions = await this.listSessions();
    const session = sessions.find((s) => s.endpoint === endpoint);
    if (!session) throw new Error(`未找到 Colab 运行时: ${endpoint}`);
    const res = await this.callColabTun(session.accountId, '/tun/m/assignments');
    if (!res.ok) {
      throw new Error(`刷新运行时令牌失败 (${res.status})`);
    }
    const parsed = JSON.parse(stripXssi(res.text) || '{}') as { assignments?: Array<Record<string, unknown>> };
    const match = (parsed.assignments ?? []).find((a) => a.endpoint === endpoint);
    const proxyInfo = (match?.runtimeProxyInfo as Record<string, unknown> | undefined) || {};
    if (typeof proxyInfo.url !== 'string' || typeof proxyInfo.token !== 'string') {
      throw new Error(`运行时 ${endpoint} 已在云端释放或不可用。`);
    }
    const expSec = Number(proxyInfo.tokenExpiresInSeconds ?? 3600);
    return this.upsertSession(endpoint, {
      proxyUrl: proxyInfo.url,
      proxyToken: proxyInfo.token,
      tokenExpiresAt: new Date(Date.now() + Math.max(60, expSec) * 1000).toISOString(),
    });
  }

  private async ensureFreshSession(endpoint: string): Promise<ColabRuntimeSession> {
    const sessions = await this.listSessions();
    const session = sessions.find((s) => s.endpoint === endpoint);
    if (!session) throw new Error(`未找到 Colab 运行时: ${endpoint}`);
    const expMs = Date.parse(session.tokenExpiresAt);
    if (Number.isFinite(expMs) && expMs - Date.now() < 120_000) {
      return this.refreshRuntimeToken(endpoint);
    }
    return session;
  }

  async setKeepAlive(endpoint: string, enabled: boolean): Promise<ColabRuntimeSession> {
    const updated = await this.upsertSession(endpoint, { keepAliveEnabled: enabled });
    if (enabled) {
      await this.sendKeepAlivePing(updated).catch(() => {});
    }
    return updated;
  }

  private async sendKeepAlivePing(session: ColabRuntimeSession): Promise<void> {
    const res = await this.callColabTun(
      session.accountId,
      `/tun/m/${encodeURIComponent(session.endpoint)}/keep-alive/`,
      {
        method: 'GET',
        headers: { 'X-Colab-Tunnel': 'Google' },
        timeoutMs: 10_000,
      },
    );
    if (res.status === 404 || res.status === 410) {
      await this.removeSession(session.endpoint);
    }
  }

  private ensureKeepAliveLoop(): void {
    if (this.keepAliveTimer) return;
    this.keepAliveTimer = setInterval(() => {
      void (async () => {
        const sessions = await this.listSessions();
        const active = sessions.filter((s) => s.keepAliveEnabled && s.status === 'running');
        if (active.length === 0) return;
        await Promise.allSettled(active.map((s) => this.sendKeepAlivePing(s)));
      })();
    }, 60_000);
    if (typeof this.keepAliveTimer.unref === 'function') {
      this.keepAliveTimer.unref();
    }
  }

  async releaseRuntime(endpoint: string): Promise<void> {
    const sessions = await this.listSessions();
    const session = sessions.find((s) => s.endpoint === endpoint);
    if (!session) {
      throw new Error(`未找到 Colab 运行时: ${endpoint}`);
    }
    await this.unassignEndpoint(session.accountId, endpoint);
    await this.removeSession(endpoint);
    await this.refreshAccountsCcu(session.accountId).catch(() => {});
  }

  private async unassignEndpoint(accountId: string, endpoint: string): Promise<void> {
    const getRes = await this.callColabTun(accountId, `/tun/m/unassign/${encodeURIComponent(endpoint)}`);
    const getJson = JSON.parse(stripXssi(getRes.text) || '{}') as { token?: string };
    if (!getJson.token) {
      if (getRes.status === 404) return;
      throw new Error(`Colab unassign 未返回 XSRF 令牌 (${getRes.status})`);
    }
    const postRes = await this.callColabTun(accountId, `/tun/m/unassign/${encodeURIComponent(endpoint)}`, {
      method: 'POST',
      headers: { 'X-Goog-Colab-Token': getJson.token },
    });
    if (!postRes.ok && postRes.status !== 404) {
      throw new Error(`释放 Colab 实例失败 (${postRes.status})`);
    }
  }

  private async assignOnce(
    account: ColabAccountRecord,
    specId: ColabGpuSpecId,
    signal?: AbortSignal,
  ): Promise<
    | { ok: true; session: ColabRuntimeSession }
    | { ok: false; code: 'NO_CAPACITY' | 'RATE_LIMITED' | 'QUOTA_412' | 'AUTH_ERROR' | 'ERROR'; message: string }
  > {
    const spec = GPU_SPECS[specId];
    const nbh = uuidToWebSafeBase64(crypto.randomUUID());
    const useHm = spec.highMem && spec.accelerator !== 'L4';
    const assignPath = `/tun/m/assign?nbh=${encodeURIComponent(nbh)}&variant=GPU&accelerator=${encodeURIComponent(spec.accelerator)}${useHm ? '&shape=hm' : ''}`;

    const getRes = await this.callColabTun(account.id, assignPath, {
      method: 'GET',
      timeoutMs: 15_000,
      signal,
    });
    if (getRes.status === 401) {
      return { ok: false, code: 'AUTH_ERROR', message: '账号 OAuth 已失效 (401)' };
    }
    if (getRes.status === 412 || getRes.status === 403) {
      return { ok: false, code: 'QUOTA_412', message: `账号并发或配额受限 (${getRes.status})` };
    }
    if (getRes.status === 429) {
      return { ok: false, code: 'RATE_LIMITED', message: '触发频控 (429)' };
    }
    if (!getRes.ok) {
      return { ok: false, code: 'NO_CAPACITY', message: `库存不足 (${getRes.status})` };
    }

    const getData = JSON.parse(stripXssi(getRes.text) || '{}') as Record<string, unknown>;
    const existingProxy = (getData.runtimeProxyInfo as Record<string, unknown> | undefined) || {};
    if (typeof getData.endpoint === 'string' && getData.endpoint && typeof existingProxy.url === 'string') {
      const cfg = await this.getConfig();
      const session = await this.upsertSession(getData.endpoint, {
        accountId: account.id,
        accountLabel: account.label,
        accountEmail: account.email,
        accelerator: String(getData.accelerator || spec.accelerator),
        machineShape: useHm ? 'High-RAM' : 'Standard',
        proxyUrl: String(existingProxy.url),
        proxyToken: String(existingProxy.token || ''),
        tokenExpiresAt: new Date(Date.now() + Number(existingProxy.tokenExpiresInSeconds ?? 3600) * 1000).toISOString(),
        keepAliveEnabled: cfg.defaultKeepAlive,
        vramTotalGb: spec.vramGb,
      });
      return { ok: true, session };
    }

    const xsrfToken = typeof getData.token === 'string' ? getData.token : '';
    if (!xsrfToken) {
      return { ok: false, code: 'NO_CAPACITY', message: '当前无可用显卡库存' };
    }

    const postRes = await this.callColabTun(account.id, assignPath, {
      method: 'POST',
      headers: { 'X-Goog-Colab-Token': xsrfToken },
      timeoutMs: 25_000,
    });
    if (postRes.status === 412 || postRes.status === 403) {
      return { ok: false, code: 'QUOTA_412', message: `账号并发受限 (${postRes.status})` };
    }
    if (postRes.status === 429) {
      return { ok: false, code: 'RATE_LIMITED', message: '触发频控 (429)' };
    }
    if (!postRes.ok) {
      return { ok: false, code: 'NO_CAPACITY', message: '当前暂无可用显卡库存' };
    }

    const postData = JSON.parse(stripXssi(postRes.text) || '{}') as Record<string, unknown>;
    const proxy = (postData.runtimeProxyInfo as Record<string, unknown> | undefined) || {};
    if (typeof postData.endpoint !== 'string' || !postData.endpoint || typeof proxy.url !== 'string') {
      return { ok: false, code: 'NO_CAPACITY', message: '当前暂无可用显卡库存' };
    }

    const cfg = await this.getConfig();
    const session = await this.upsertSession(postData.endpoint, {
      accountId: account.id,
      accountLabel: account.label,
      accountEmail: account.email,
      accelerator: String(postData.accelerator || spec.accelerator),
      machineShape: useHm ? 'High-RAM' : 'Standard',
      proxyUrl: String(proxy.url),
      proxyToken: String(proxy.token || ''),
      tokenExpiresAt: new Date(Date.now() + Number(proxy.tokenExpiresInSeconds ?? 3600) * 1000).toISOString(),
      keepAliveEnabled: cfg.defaultKeepAlive,
      vramTotalGb: spec.vramGb,
    });
    await this.probeRuntimeTelemetry(session).catch(() => {});
    return { ok: true, session };
  }

  // ==========================================================================
  // Concurrent GPU Racer
  // ==========================================================================

  async listRaces(): Promise<ColabRaceJob[]> {
    return readJsonFile<ColabRaceJob[]>(this.racesPath, []);
  }

  private async upsertRace(race: ColabRaceJob): Promise<ColabRaceJob> {
    return withDomainLock('colab:races', async () => {
      const races = await readJsonFile<ColabRaceJob[]>(this.racesPath, []);
      const idx = races.findIndex((r) => r.id === race.id);
      if (idx >= 0) {
        races[idx] = race;
      } else {
        races.unshift(race);
      }
      await writeJsonAtomic(this.racesPath, races.slice(0, 20), { mode: 0o600 });
      return race;
    });
  }

  async startRace(input: {
    gpus?: string[];
    specs?: string[];
    count?: number;
    account?: string;
    accountId?: string;
    autoMountComfy?: boolean;
    maxDurationSec?: number;
    waitForWinMs?: number;
  }): Promise<ColabRaceJob> {
    const allAccounts = await this.listAccounts();
    const requestedAcct = input.accountId || input.account;
    const eligibleAccounts = allAccounts.filter((a) => {
      if (a.frozen) return false;
      if (requestedAcct && requestedAcct !== 'auto') {
        return a.id === requestedAcct || a.email === requestedAcct || a.label === requestedAcct;
      }
      return true;
    });

    if (eligibleAccounts.length === 0) {
      throw new Error(
        allAccounts.length === 0
          ? '尚未配置 Google Colab 账号。请先在「算力抢卡」面板点击「添加 Colab 账号 (OAuth)」或一键导入本机凭据。'
          : '没有可用的未冻结 Colab 账号可用于抢卡。',
      );
    }

    const rawSpecs = input.specs?.length ? input.specs : input.gpus?.length ? input.gpus : ['G4 96G'];
    const specIds = Array.from(new Set(rawSpecs.map(parseGpuSpecId)));
    const targetCount = Math.min(4, Math.max(1, Number(input.count ?? 1)));
    const autoMountComfy = input.autoMountComfy !== false;
    const maxDurationMs = Math.min(900, Math.max(10, Number(input.maxDurationSec ?? 300))) * 1000;

    const raceId = `race-${crypto.randomBytes(3).toString('hex')}`;
    const race: ColabRaceJob = {
      id: raceId,
      status: 'racing',
      gpus: specIds.map((id) => GPU_SPECS[id].label),
      specIds,
      targetCount,
      wonCount: 0,
      wonEndpoints: [],
      account: eligibleAccounts.map((a) => a.label).join(', '),
      accountIds: eligibleAccounts.map((a) => a.id),
      autoMountComfy,
      attempts: 0,
      message: `正在并发竞速 ${specIds.map((id) => GPU_SPECS[id].label).join(' / ')}...`,
      startedAt: new Date().toISOString(),
    };
    await this.upsertRace(race);

    const controller = new AbortController();
    this.activeRaceControllers.set(raceId, controller);

    const runnerPromise = this.runRaceLoop(race, eligibleAccounts, maxDurationMs, controller.signal).finally(() => {
      this.activeRaceControllers.delete(raceId);
    });

    if (input.waitForWinMs && input.waitForWinMs > 0) {
      await Promise.race([
        runnerPromise,
        new Promise((resolve) => setTimeout(resolve, input.waitForWinMs)),
      ]);
      const latest = (await this.listRaces()).find((r) => r.id === raceId);
      return latest ?? race;
    }

    return race;
  }

  private async runRaceLoop(
    initial: ColabRaceJob,
    accounts: ColabAccountRecord[],
    maxDurationMs: number,
    signal: AbortSignal,
  ): Promise<void> {
    const deadline = Date.now() + maxDurationMs;
    const state: ColabRaceJob = { ...initial, wonEndpoints: [...initial.wonEndpoints] };
    const blockedAccounts = new Set<string>();

    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        const t = setTimeout(resolve, ms);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            resolve();
          },
          { once: true },
        );
      });

    while (!signal.aborted && Date.now() < deadline && state.wonCount < state.targetCount) {
      const availableAccounts = accounts.filter((a) => !blockedAccounts.has(a.id));
      if (availableAccounts.length === 0) {
        state.status = state.wonCount > 0 ? 'won' : 'failed';
        state.message = state.wonCount > 0 ? `已抢到 ${state.wonCount} 张 GPU` : '所有参战账号均触发配额或鉴权限制';
        state.finishedAt = new Date().toISOString();
        await this.upsertRace(state);
        return;
      }

      await Promise.all(
        availableAccounts.map(async (acct) => {
          for (const specId of state.specIds) {
            if (signal.aborted || state.wonCount >= state.targetCount) return;
            state.attempts += 1;
            const outcome = await this.assignOnce(acct, specId, signal);
            if (outcome.ok) {
              if (state.wonCount >= state.targetCount || signal.aborted) {
                // Surplus card won concurrently: deterministically release it so zero CCU leaks!
                await this.releaseRuntime(outcome.session.endpoint).catch(() => {});
                return;
              }
              if (!state.wonEndpoints.includes(outcome.session.endpoint)) {
                state.wonEndpoints.push(outcome.session.endpoint);
                state.wonCount = state.wonEndpoints.length;
              }
              state.message = `已命中 ${outcome.session.accelerator} (${acct.label}) [${state.wonCount}/${state.targetCount}]`;
              await this.upsertRace({ ...state });

              if (state.autoMountComfy) {
                void this.bootComfyUiOnRuntime(outcome.session.endpoint, { autoMountDrive: true }).catch(() => {});
              }
              return;
            }

            if (outcome.code === 'AUTH_ERROR' || outcome.code === 'QUOTA_412') {
              blockedAccounts.add(acct.id);
              state.message = `${acct.label}: ${outcome.message}`;
              return;
            }
            if (outcome.code === 'RATE_LIMITED') {
              await sleep(1800);
            }
          }
        }),
      );

      await this.upsertRace({ ...state });
      if (state.wonCount >= state.targetCount) break;
      await sleep(750);
    }

    if (state.wonCount > 0) {
      state.status = 'won';
      state.message = `竞速完成：已就绪 ${state.wonCount} 张 GPU (${state.wonEndpoints.join(', ')})`;
    } else if (signal.aborted) {
      state.status = 'stopped';
      state.message = '抢卡已手动停止';
    } else {
      state.status = 'failed';
      state.message = `抢卡超时（共尝试 ${state.attempts} 次，暂无库存）`;
    }
    state.finishedAt = new Date().toISOString();
    await this.upsertRace(state);
  }

  async stopRace(raceId?: string): Promise<ColabRaceJob | null> {
    const races = await this.listRaces();
    const target = raceId ? races.find((r) => r.id === raceId) : races.find((r) => r.status === 'racing');
    if (!target) return null;
    const ctrl = this.activeRaceControllers.get(target.id);
    if (ctrl) ctrl.abort();
    const updated: ColabRaceJob = {
      ...target,
      status: target.wonCount > 0 ? 'won' : 'stopped',
      message: '已手动停止抢卡',
      finishedAt: new Date().toISOString(),
    };
    await this.upsertRace(updated);
    return updated;
  }

  // ==========================================================================
  // Jupyter Kernel WebSocket Execution, File Transfer & Drive Mount
  // ==========================================================================

  private runtimeHeaders(proxyToken: string, extra?: Record<string, string>): Record<string, string> {
    return {
      Accept: 'application/json',
      'X-Colab-Runtime-Proxy-Token': proxyToken,
      'X-Colab-Client-Agent': 'colab-cli',
      ...(extra ?? {}),
    };
  }

  async ensurePythonKernel(endpoint: string): Promise<string> {
    const session = await this.ensureFreshSession(endpoint);
    const base = session.proxyUrl.replace(/\/+$/, '');

    const listRes = await this.fetchRaw(`${base}/api/kernels`, {
      headers: this.runtimeHeaders(session.proxyToken),
      timeoutMs: 12_000,
    });
    if (listRes.ok) {
      const kernels = JSON.parse(stripXssi(listRes.text) || '[]') as Array<{ id?: string; name?: string }>;
      if (session.kernelId && kernels.some((k) => k.id === session.kernelId)) {
        return session.kernelId;
      }
      const py = kernels.find((k) => !k.name || k.name.includes('python') || k.name === 'ir');
      if (py?.id) {
        await this.upsertSession(endpoint, { kernelId: py.id });
        return py.id;
      }
    }

    const createRes = await this.fetchRaw(`${base}/api/kernels`, {
      method: 'POST',
      headers: this.runtimeHeaders(session.proxyToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name: 'python3' }),
      timeoutMs: 15_000,
    });
    if (!createRes.ok) {
      throw new Error(`创建 Colab Python Kernel 失败 (${createRes.status}): ${scrubSecrets(createRes.text.slice(0, 180))}`);
    }
    const created = JSON.parse(stripXssi(createRes.text) || '{}') as { id?: string };
    if (!created.id) throw new Error('Colab /api/kernels 未返回 kernel id');
    await this.upsertSession(endpoint, { kernelId: created.id });
    return created.id;
  }

  async executePythonOnColab(
    endpoint: string,
    code: string,
    timeoutSec = 120,
  ): Promise<{ ok: boolean; stdout: string; stderr: string; error?: string }> {
    const session = await this.ensureFreshSession(endpoint);
    const kernelId = await this.ensurePythonKernel(endpoint);
    const dispatcher = await this.getDispatcher();

    const wsUrl = new URL(session.proxyUrl.replace(/\/+$/, ''));
    wsUrl.protocol = wsUrl.protocol === 'http:' ? 'ws:' : 'wss:';
    wsUrl.pathname = `${wsUrl.pathname.replace(/\/+$/, '')}/api/kernels/${encodeURIComponent(kernelId)}/channels`;
    const clientSessionId = crypto.randomUUID();
    const msgId = crypto.randomUUID();
    wsUrl.searchParams.set('session_id', clientSessionId);

    return new Promise((resolve, reject) => {
      const stdoutParts: string[] = [];
      const stderrParts: string[] = [];
      let errMsg: string | undefined;
      let gotReply = false;
      let gotIdle = false;
      let settled = false;

      const ws = new UndiciWebSocket(wsUrl.toString(), {
        headers: this.runtimeHeaders(session.proxyToken),
        ...(dispatcher ? { dispatcher } : {}),
      });

      const finish = (ok: boolean, customError?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          if (ws.readyState === UndiciWebSocket.OPEN || ws.readyState === UndiciWebSocket.CONNECTING) {
            ws.close(1000, 'done');
          }
        } catch {
          // ignore
        }
        resolve({
          ok,
          stdout: scrubSecrets(stdoutParts.join('')),
          stderr: scrubSecrets(stderrParts.join('')),
          ...(customError || errMsg ? { error: scrubSecrets(customError || errMsg || '') } : {}),
        });
      };

      const timer = setTimeout(() => {
        finish(false, `Colab Kernel 执行超时 (${timeoutSec}s)`);
      }, timeoutSec * 1000);

      ws.addEventListener('open', () => {
        ws.send(
          JSON.stringify({
            header: {
              msg_id: msgId,
              msg_type: 'execute_request',
              username: 'director-studio',
              session: clientSessionId,
              date: new Date().toISOString(),
              version: '5.3',
            },
            parent_header: {},
            metadata: {},
            channel: 'shell',
            buffers: [],
            content: {
              code,
              silent: false,
              store_history: false,
              user_expressions: {},
              allow_stdin: false,
              stop_on_error: true,
            },
          }),
        );
      });

      ws.addEventListener('message', (ev) => {
        try {
          const text = typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data as ArrayBuffer).toString('utf-8');
          const msg = JSON.parse(text) as {
            parent_header?: { msg_id?: string };
            msg_type?: string;
            header?: { msg_type?: string };
            content?: Record<string, unknown>;
          };
          if (msg.parent_header?.msg_id !== msgId) return;
          const mType = msg.msg_type || msg.header?.msg_type;
          const content = msg.content ?? {};
          if (mType === 'stream') {
            if (content.name === 'stderr') stderrParts.push(String(content.text ?? ''));
            else stdoutParts.push(String(content.text ?? ''));
          } else if (mType === 'error') {
            errMsg = `${String(content.ename ?? 'Error')}: ${String(content.evalue ?? '')}`;
          } else if (mType === 'execute_reply') {
            gotReply = true;
            if (content.status === 'error' && !errMsg) {
              errMsg = `${String(content.ename ?? 'Error')}: ${String(content.evalue ?? '')}`;
            }
          } else if (mType === 'status' && content.execution_state === 'idle') {
            gotIdle = true;
          }
          if (gotReply && gotIdle) {
            finish(!errMsg);
          }
        } catch {
          // ignore non-json frames
        }
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('Colab Jupyter WebSocket 连接失败'));
        }
      });

      ws.addEventListener('close', () => {
        if (!settled) {
          finish(!errMsg && gotReply);
        }
      });
    });
  }

  async uploadFileToColab(endpoint: string, remotePath: string, data: Buffer): Promise<void> {
    const session = await this.ensureFreshSession(endpoint);
    const base = session.proxyUrl.replace(/\/+$/, '');
    const cleanRel = remotePath.replace(/^\/+/, '');

    if (data.byteLength <= CHUNK_BYTES) {
      const res = await this.fetchRaw(`${base}/api/contents/${cleanRel}`, {
        method: 'PUT',
        headers: this.runtimeHeaders(session.proxyToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          type: 'file',
          format: 'base64',
          content: data.toString('base64'),
        }),
        timeoutMs: 45_000,
      });
      if (!res.ok) {
        throw new Error(`上传文件至 Colab (${remotePath}) 失败 (${res.status})`);
      }
      return;
    }

    let chunkIndex = 0;
    for (let offset = 0; offset < data.byteLength; offset += CHUNK_BYTES) {
      chunkIndex += 1;
      const slice = data.subarray(offset, Math.min(data.byteLength, offset + CHUNK_BYTES));
      const res = await this.fetchRaw(`${base}/api/contents/${cleanRel}`, {
        method: 'PUT',
        headers: this.runtimeHeaders(session.proxyToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          type: 'file',
          format: 'base64',
          chunk: chunkIndex,
          content: slice.toString('base64'),
        }),
        timeoutMs: 45_000,
      });
      if (!res.ok) {
        throw new Error(`分块上传文件至 Colab (${remotePath} chunk#${chunkIndex}) 失败 (${res.status})`);
      }
    }
  }

  async downloadFileFromColab(endpoint: string, remotePath: string): Promise<Buffer> {
    const session = await this.ensureFreshSession(endpoint);
    const base = session.proxyUrl.replace(/\/+$/, '');
    const cleanRel = remotePath.replace(/^\/+/, '');
    const res = await this.fetchRaw(`${base}/api/contents/${cleanRel}?content=1&format=base64`, {
      headers: this.runtimeHeaders(session.proxyToken),
      timeoutMs: 90_000,
    });
    if (!res.ok) {
      throw new Error(`从 Colab 下载文件 (${remotePath}) 失败 (${res.status})`);
    }
    const parsed = JSON.parse(stripXssi(res.text) || '{}') as { content?: string; format?: string };
    if (typeof parsed.content !== 'string') {
      throw new Error(`Colab /api/contents 未返回文件内容 (${remotePath})`);
    }
    return parsed.format === 'base64' ? Buffer.from(parsed.content, 'base64') : Buffer.from(parsed.content, 'utf-8');
  }

  async mountDriveOnRuntime(endpoint: string): Promise<ColabRuntimeSession> {
    const session = await this.ensureFreshSession(endpoint);
    await this.upsertSession(endpoint, { driveStatus: 'mounting', driveError: undefined });

    const dryPath = `/tun/m/credentials-propagation/${encodeURIComponent(endpoint)}?authtype=dfs_ephemeral&version=2&dryrun=true&propagate=true&record=false`;
    const getRes = await this.callColabTun(session.accountId, dryPath);
    const getJson = JSON.parse(stripXssi(getRes.text) || '{}') as Record<string, unknown>;
    const xsrf = typeof getJson.token === 'string' ? getJson.token : '';
    if (!getRes.ok || !xsrf) {
      return this.upsertSession(endpoint, {
        driveStatus: 'failed',
        driveError: `Drive 凭据预检失败 (${getRes.status})`,
      });
    }

    const boundary = `----DirectorColabDrive${crypto.randomBytes(8).toString('hex')}`;
    const formBody =
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file_id"\r\n\r\nempty.ipynb\r\n` +
      `--${boundary}--\r\n`;

    const dryPost = await this.callColabTun(session.accountId, dryPath, {
      method: 'POST',
      headers: {
        'x-goog-colab-token': xsrf,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      body: formBody,
    });
    const dryData = JSON.parse(stripXssi(dryPost.text) || '{}') as Record<string, unknown>;

    if (typeof dryData.unauthorized_redirect_uri === 'string' && dryData.unauthorized_redirect_uri.trim()) {
      const authUrl = dryData.unauthorized_redirect_uri.trim();
      return this.upsertSession(endpoint, {
        driveStatus: 'auth_required',
        driveAuthUrl: authUrl,
        driveError: '需在浏览器完成该账号首次 Colab Drive 授权',
      });
    }

    const applyPath = `/tun/m/credentials-propagation/${encodeURIComponent(endpoint)}?authtype=dfs_ephemeral&version=2&dryrun=false&propagate=true&record=false`;
    const applyPost = await this.callColabTun(session.accountId, applyPath, {
      method: 'POST',
      headers: {
        'x-goog-colab-token': xsrf,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      body: formBody,
    });
    if (!applyPost.ok) {
      return this.upsertSession(endpoint, {
        driveStatus: 'failed',
        driveError: `Drive 凭据下发失败 (${applyPost.status})`,
      });
    }

    const pyMount = [
      'import os, subprocess, time',
      'os.makedirs("/content/drive", exist_ok=True)',
      'if not os.path.isdir("/content/drive/MyDrive"):',
      '    try:',
      '        from google.colab import drive',
      '        drive.mount("/content/drive", force_remount=False)',
      '    except Exception as e:',
      '        pass',
      'print("DRIVE_MOUNTED=" + str(os.path.isdir("/content/drive/MyDrive")))',
    ].join('\n');

    const execRes = await this.executePythonOnColab(endpoint, pyMount, 90);
    const mounted = execRes.stdout.includes('DRIVE_MOUNTED=True');
    return this.upsertSession(endpoint, {
      driveStatus: mounted ? 'mounted' : 'failed',
      driveAuthUrl: undefined,
      driveError: mounted ? undefined : execRes.error || execRes.stderr.slice(0, 180) || '未检测到 /content/drive/MyDrive',
    });
  }

  // ==========================================================================
  // Colab ComfyUI (:8188) Cold-Start Capsule Booter & HTTP Relay
  // ==========================================================================

  async callComfyHttpOnRuntime(
    endpoint: string,
    method: 'GET' | 'POST' | 'DELETE',
    comfyPath: string,
    body?: unknown,
    timeoutMs = 30_000,
  ): Promise<{ status: number; body: unknown }> {
    const session = await this.ensureFreshSession(endpoint);
    const cfg = await this.getConfig();
    const port = cfg.comfyPort || 8188;
    const normalizedPath = comfyPath.startsWith('/') ? comfyPath : `/${comfyPath}`;
    const base = session.proxyUrl.replace(/\/+$/, '');

    // 1. Try Colab Runtime Proxy direct port route (/proxy/8188/...) unless marked unsupported
    if (session.directProxy8188Supported !== false) {
      try {
        const res = await this.fetchRaw(`${base}/proxy/${port}${normalizedPath}`, {
          method,
          headers: this.runtimeHeaders(
            session.proxyToken,
            body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
          ),
          body: body !== undefined ? JSON.stringify(body) : undefined,
          timeoutMs,
        });

        if (res.status !== 404 && res.status !== 502) {
          if (!session.directProxy8188Supported && res.ok) {
            await this.upsertSession(endpoint, { directProxy8188Supported: true });
          }
          let parsed: unknown = null;
          if (res.text.trim()) {
            try {
              parsed = JSON.parse(stripXssi(res.text));
            } catch {
              parsed = { raw: res.text };
            }
          }
          return { status: res.status, body: parsed };
        }
      } catch {
        // fall through to Jupyter kernel HTTP relay
      }
    }

    // 2. Reliable fallback: execute HTTP request against http://127.0.0.1:8188 via Colab Python kernel
    const payloadB64 = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf-8').toString('base64') : '';
    const pyRelay = [
      'import base64, json, urllib.request, urllib.error',
      `url = "http://127.0.0.1:${port}" + ${JSON.stringify(normalizedPath)}`,
      `method = ${JSON.stringify(method)}`,
      `body_b64 = ${JSON.stringify(payloadB64)}`,
      'data = base64.b64decode(body_b64) if body_b64 else None',
      'headers = {"Accept": "application/json"}',
      'if data is not None: headers["Content-Type"] = "application/json"',
      'req = urllib.request.Request(url, data=data, headers=headers, method=method)',
      'try:',
      `    with urllib.request.urlopen(req, timeout=${Math.max(5, Math.round(timeoutMs / 1000))}) as resp:`,
      '        raw = resp.read().decode("utf-8", errors="replace")',
      '        print("DS_COMFY_RESP " + json.dumps({"status": resp.status, "raw": raw}))',
      'except urllib.error.HTTPError as e:',
      '    raw = e.read().decode("utf-8", errors="replace")',
      '    print("DS_COMFY_RESP " + json.dumps({"status": e.code, "raw": raw}))',
      'except Exception as e:',
      '    print("DS_COMFY_RESP " + json.dumps({"status": 503, "error": str(e)}))',
    ].join('\n');

    const execRes = await this.executePythonOnColab(
      endpoint,
      pyRelay,
      Math.max(15, Math.ceil(timeoutMs / 1000) + 10),
    );
    const markerLine = execRes.stdout
      .split(/\r?\n/)
      .find((line) => line.startsWith('DS_COMFY_RESP '));
    if (!markerLine) {
      throw new Error(execRes.error || `Colab ComfyUI (:${port}) 未响应`);
    }
    const envelope = JSON.parse(markerLine.slice('DS_COMFY_RESP '.length)) as {
      status: number;
      raw?: string;
      error?: string;
    };
    if (envelope.error) {
      return { status: envelope.status || 503, body: { error: envelope.error } };
    }
    let parsedBody: unknown = null;
    if (envelope.raw?.trim()) {
      try {
        parsedBody = JSON.parse(envelope.raw);
      } catch {
        parsedBody = { raw: envelope.raw };
      }
    }
    return { status: envelope.status, body: parsedBody };
  }

  async probeComfyUiOnRuntime(endpoint: string): Promise<{ online: boolean; version?: string }> {
    try {
      const res = await this.callComfyHttpOnRuntime(endpoint, 'GET', '/system_stats', undefined, 8_000);
      if (res.status >= 200 && res.status < 300 && res.body && typeof res.body === 'object') {
        const sys = ((res.body as Record<string, unknown>).system as Record<string, unknown> | undefined) || {};
        const version = typeof sys.comfyui_version === 'string' ? sys.comfyui_version : 'online';
        await this.upsertSession(endpoint, {
          comfyStatus: 'ready',
          comfyVersion: version,
          comfyError: undefined,
        });
        return { online: true, version };
      }
    } catch {
      // offline
    }
    return { online: false };
  }

  async bootComfyUiOnRuntime(
    endpoint: string,
    options?: { autoMountDrive?: boolean; capsuleId?: string },
  ): Promise<ColabRuntimeSession> {
    const preProbe = await this.probeComfyUiOnRuntime(endpoint);
    if (preProbe.online) {
      return (await this.listSessions()).find((s) => s.endpoint === endpoint)!;
    }

    await this.upsertSession(endpoint, {
      comfyStatus: 'booting',
      comfyError: undefined,
      ...(options?.capsuleId ? { activeCapsuleId: options.capsuleId } : {}),
    });

    const session = await this.ensureFreshSession(endpoint);
    if (options?.autoMountDrive !== false && session.driveStatus !== 'mounted') {
      await this.mountDriveOnRuntime(endpoint).catch(() => {});
    }

    const cfg = await this.getConfig();
    const archivePath = `${cfg.driveRootPath.replace(/\/+$/, '')}/${cfg.capsuleArchiveName}`;
    const modelsDir = `${cfg.driveRootPath.replace(/\/+$/, '')}/models`;
    const port = cfg.comfyPort || 8188;

    const bootScript = [
      'import os, subprocess, sys, tarfile, time, urllib.request',
      'comfy_dir = "/content/ComfyUI"',
      `archive_path = ${JSON.stringify(archivePath)}`,
      `models_dir = ${JSON.stringify(modelsDir)}`,
      'if not os.path.isfile(os.path.join(comfy_dir, "main.py")) and os.path.isfile(archive_path):',
      '    os.makedirs("/content", exist_ok=True)',
      '    with tarfile.open(archive_path, "r:*") as tf:',
      '        tf.extractall("/content")',
      'if os.path.isdir(models_dir) and os.path.isdir(os.path.join(comfy_dir, "models")):',
      '    for sub in os.listdir(models_dir):',
      '        src = os.path.join(models_dir, sub)',
      '        dst = os.path.join(comfy_dir, "models", sub)',
      '        if os.path.isdir(src) and not os.path.islink(dst):',
      '            if os.path.isdir(dst) and not os.listdir(dst):',
      '                os.rmdir(dst)',
      '            if not os.path.exists(dst):',
      '                os.symlink(src, dst)',
      'if not os.path.isfile(os.path.join(comfy_dir, "main.py")):',
      '    print("BOOT_ERROR=ComfyUI main.py not found (check Drive capsule path)")',
      'else:',
      '    log_fp = open("/tmp/director_comfy_8188.log", "a")',
      `    subprocess.Popen([sys.executable, "main.py", "--listen", "127.0.0.1", "--port", "${port}", "--disable-auto-launch"], cwd=comfy_dir, stdout=log_fp, stderr=log_fp, start_new_session=True)`,
      '    ready = False',
      '    for _ in range(45):',
      '        time.sleep(2)',
      '        try:',
      `            urllib.request.urlopen("http://127.0.0.1:${port}/system_stats", timeout=3).read()`,
      '            ready = True',
      '            break',
      '        except Exception:',
      '            pass',
      '    print("BOOT_READY=" + str(ready))',
    ].join('\n');

    const res = await this.executePythonOnColab(endpoint, bootScript, 140);
    if (res.stdout.includes('BOOT_READY=True')) {
      await this.probeComfyUiOnRuntime(endpoint);
      return (await this.listSessions()).find((s) => s.endpoint === endpoint)!;
    }

    const errLine = res.stdout
      .split(/\r?\n/)
      .find((l) => l.startsWith('BOOT_ERROR='))
      ?.slice('BOOT_ERROR='.length);
    return this.upsertSession(endpoint, {
      comfyStatus: 'failed',
      comfyError: errLine || res.error || 'ComfyUI (:8188) 冷启动未就绪，请检查 Drive 胶囊路径或实例日志。',
    });
  }

  /**
   * Select the best active Colab runtime (or return null if none running).
   */
  async pickActiveRuntime(preferredAccountId?: string): Promise<ColabRuntimeSession | null> {
    const sessions = (await this.listSessions()).filter((s) => s.status === 'running');
    if (sessions.length === 0) return null;
    if (preferredAccountId) {
      const match = sessions.find(
        (s) =>
          s.accountId === preferredAccountId ||
          s.accountLabel === preferredAccountId ||
          s.accountEmail === preferredAccountId,
      );
      if (match) return match;
    }
    const comfyReady = sessions.find((s) => s.comfyStatus === 'ready');
    if (comfyReady) return comfyReady;
    return sessions.sort((a, b) => b.vramTotalGb - a.vramTotalGb)[0] ?? null;
  }

  async getDashboardSnapshot(forceRefresh = false): Promise<{
    config: ColabEngineConfig;
    accounts: ColabAccountRecord[];
    runtimes: ColabRuntimeSession[];
    races: ColabRaceJob[];
    presets: typeof H3_COLAB_PRESETS;
  }> {
    if (forceRefresh) {
      await this.refreshAccountsCcu().catch(() => {});
    }
    const [config, accounts, runtimes, races] = await Promise.all([
      this.getConfig(),
      this.listAccounts(),
      this.listSessions(),
      this.listRaces(),
    ]);
    return {
      config,
      accounts,
      runtimes,
      races,
      presets: H3_COLAB_PRESETS,
    };
  }
}

export const colabEngine = new ColabEngine();
