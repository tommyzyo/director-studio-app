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

export interface ColabRaceLaneState {
  key: string;
  account: string;
  gpu: string;
  attempts: number;
  state: 'probing' | 'allocating' | 'retrying' | 'won' | 'blocked';
  detail: string;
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
  maxDurationSec?: number;
  postBootStage?: 'mounting_drive' | 'booting_comfy' | 'ready' | 'failed';
  lanes?: ColabRaceLaneState[];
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
  private readonly kernelExecQueues = new Map<string, Promise<unknown>>();
  private readonly processStartedAtMs = Date.now();
  private orphanedRacesReconciled = false;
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

  private get driveApiBaseUrl(): string {
    return (process.env.DIRECTOR_GOOGLE_DRIVE_API_URL?.trim() || 'https://www.googleapis.com/drive/v3').replace(
      /\/+$/,
      '',
    );
  }

  private get driveUploadBaseUrl(): string {
    return (
      process.env.DIRECTOR_GOOGLE_DRIVE_UPLOAD_URL?.trim() || 'https://www.googleapis.com/upload/drive/v3'
    ).replace(/\/+$/, '');
  }

  private readonly driveShimRefreshedAt = new Map<string, number>();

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

  private dfsCredentialPath(accountId: string): string {
    return path.join(this.colabDir, 'credentials', `${sanitizeSlugId(accountId, 'acct')}.dfs.json`);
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
    const method = init.method ?? 'GET';
    const maxAttempts = method === 'GET' && !init.signal ? 2 : 1;
    let lastErr: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const dispatcher = await this.getDispatcher();
        const timeoutSignal = AbortSignal.timeout(init.timeoutMs ?? 35_000);
        const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
        const res = await undiciFetch(url, {
          method,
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
      } catch (err) {
        lastErr = err;
        if (attempt >= maxAttempts) throw err;
        await new Promise((r) => setTimeout(r, 600));
      }
    }
    throw lastErr;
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

    const parsedScopes = Array.isArray(parsed.scopes) ? parsed.scopes.map((s) => String(s)) : [];
    const isDfsOnlyCreds =
      parsed.flavor === 'dfs' ||
      (parsedScopes.includes('https://www.googleapis.com/auth/drive') &&
        !parsedScopes.some((s) => s.includes('colaboratory')));

    if (isDfsOnlyCreds) {
      const existing = (await this.listAccounts()).find((a) => a.email.toLowerCase() === email.toLowerCase());
      if (existing) {
        await ensurePrivateDir(path.join(this.colabDir, 'credentials'), 0o700);
        await writeJsonAtomic(this.dfsCredentialPath(existing.id), parsed, { mode: 0o600 });
        return existing;
      }
    }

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

    // Also import optional zero-browser DriveFS credential file (~/.config/colab-cli/dfs_credentials.json)
    const cliDfs = path.join(home, '.config', 'colab-cli', 'dfs_credentials.json');
    if (fsSync.existsSync(cliDfs)) {
      try {
        const dfsObj = JSON.parse(await fs.readFile(cliDfs, 'utf-8')) as Record<string, unknown>;
        const dfsEmail = typeof dfsObj.email === 'string' ? dfsObj.email.trim().toLowerCase() : '';
        const accounts = await this.listAccounts();
        const match =
          accounts.find((a) => dfsEmail && a.email.toLowerCase() === dfsEmail) ?? accounts[0];
        if (match && typeof dfsObj.refresh_token === 'string') {
          await ensurePrivateDir(path.join(this.colabDir, 'credentials'), 0o700);
          await writeJsonAtomic(this.dfsCredentialPath(match.id), dfsObj, { mode: 0o600 });
        }
      } catch {
        // optional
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
        await Promise.allSettled(
          active.map(async (s) => {
            await this.sendKeepAlivePing(s);
            await this.refreshDriveFsShimToken(s.endpoint, false).catch(() => {});
          }),
        );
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
    onPhase?: (phase: 'probing' | 'allocating', detail: string) => Promise<void> | void,
  ): Promise<
    | { ok: true; session: ColabRuntimeSession }
    | { ok: false; code: 'NO_CAPACITY' | 'RATE_LIMITED' | 'QUOTA_412' | 'AUTH_ERROR' | 'ERROR'; message: string }
  > {
    const spec = GPU_SPECS[specId];
    const nbh = uuidToWebSafeBase64(crypto.randomUUID());
    const useHm = spec.highMem && spec.accelerator !== 'L4';
    const assignPath = `/tun/m/assign?nbh=${encodeURIComponent(nbh)}&variant=GPU&accelerator=${encodeURIComponent(spec.accelerator)}${useHm ? '&shape=hm' : ''}`;

    try {
      await onPhase?.('probing', `正在握手 ${spec.label} 分配令牌...`);
      const getRes = await this.callColabTun(account.id, assignPath, {
        method: 'GET',
        timeoutMs: 18_000,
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
        return { ok: false, code: 'NO_CAPACITY', message: `${spec.label} 库存不足 (${getRes.status})` };
      }

      let getData: Record<string, unknown> = {};
      try {
        getData = JSON.parse(stripXssi(getRes.text) || '{}') as Record<string, unknown>;
      } catch {
        return { ok: false, code: 'NO_CAPACITY', message: `${spec.label} 分配接口返回非 JSON (${getRes.status})` };
      }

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
        return { ok: false, code: 'NO_CAPACITY', message: `${spec.label} 当前无可用库存` };
      }

      // Google Colab VM allocation POST commonly takes 20-35s before returning 200 or 503.
      await onPhase?.('allocating', `正在向 Google 申请分配 ${spec.label} 虚拟机...`);
      const postRes = await this.callColabTun(account.id, assignPath, {
        method: 'POST',
        headers: { 'X-Goog-Colab-Token': xsrfToken },
        timeoutMs: 48_000,
        signal,
      });
      if (postRes.status === 412 || postRes.status === 403) {
        return { ok: false, code: 'QUOTA_412', message: `账号并发受限 (${postRes.status})` };
      }
      if (postRes.status === 429) {
        return { ok: false, code: 'RATE_LIMITED', message: '触发频控 (429)' };
      }
      if (!postRes.ok) {
        return { ok: false, code: 'NO_CAPACITY', message: `${spec.label} 当前暂无可用显卡库存 (${postRes.status})` };
      }

      let postData: Record<string, unknown> = {};
      try {
        postData = JSON.parse(stripXssi(postRes.text) || '{}') as Record<string, unknown>;
      } catch {
        return { ok: false, code: 'NO_CAPACITY', message: `${spec.label} 分配响应非 JSON` };
      }
      const proxy = (postData.runtimeProxyInfo as Record<string, unknown> | undefined) || {};
      if (typeof postData.endpoint !== 'string' || !postData.endpoint || typeof proxy.url !== 'string') {
        return { ok: false, code: 'NO_CAPACITY', message: `${spec.label} 当前暂无可用显卡库存` };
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
    } catch (err) {
      if (signal?.aborted) {
        return { ok: false, code: 'ERROR', message: '抢卡已取消' };
      }
      const msg = scrubSecrets(err instanceof Error ? err.message : String(err));
      return { ok: false, code: 'NO_CAPACITY', message: `${spec.label}: ${msg.slice(0, 120)}` };
    }
  }

  // ==========================================================================
  // Concurrent GPU Racer
  // ==========================================================================

  async listRaces(): Promise<ColabRaceJob[]> {
    const list = await readJsonFile<ColabRaceJob[]>(this.racesPath, []);
    if (!this.orphanedRacesReconciled) {
      this.orphanedRacesReconciled = true;
      const stale = list.some(
        (r) =>
          r.status === 'racing' &&
          !this.activeRaceControllers.has(r.id) &&
          Date.parse(r.startedAt) < this.processStartedAtMs - 1000,
      );
      if (stale) {
        return withDomainLock('colab:races', async () => {
          const current = await readJsonFile<ColabRaceJob[]>(this.racesPath, []);
          const nowIso = new Date().toISOString();
          const cleaned = current.map((r) =>
            r.status === 'racing' &&
            !this.activeRaceControllers.has(r.id) &&
            Date.parse(r.startedAt) < this.processStartedAtMs - 1000
              ? {
                  ...r,
                  status: r.wonCount > 0 ? ('won' as const) : ('stopped' as const),
                  message: r.wonCount > 0 ? r.message : '服务已热重载，旧竞速任务已结束',
                  finishedAt: r.finishedAt || nowIso,
                }
              : r,
          );
          await writeJsonAtomic(this.racesPath, cleaned, { mode: 0o600 });
          return cleaned;
        });
      }
    }
    return list;
  }

  async dismissRaces(raceId?: string): Promise<ColabRaceJob[]> {
    return withDomainLock('colab:races', async () => {
      const current = await readJsonFile<ColabRaceJob[]>(this.racesPath, []);
      const filtered = raceId
        ? current.filter((r) => r.id !== raceId || r.status === 'racing')
        : current.filter((r) => r.status === 'racing');
      await writeJsonAtomic(this.racesPath, filtered, { mode: 0o600 });
      return filtered;
    });
  }

  private async patchRaceUnlocked(raceId: string, patch: Partial<ColabRaceJob>): Promise<void> {
    await withDomainLock('colab:races', async () => {
      const races = await readJsonFile<ColabRaceJob[]>(this.racesPath, []);
      const idx = races.findIndex((r) => r.id === raceId);
      if (idx < 0) return;
      races[idx] = { ...races[idx], ...patch };
      await writeJsonAtomic(this.racesPath, races, { mode: 0o600 });
    });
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
    const maxDurationSec = Math.min(900, Math.max(10, Number(input.maxDurationSec ?? 300)));
    const maxDurationMs = maxDurationSec * 1000;

    const raceId = `race-${crypto.randomBytes(3).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const initialLanes: ColabRaceLaneState[] = eligibleAccounts.map((a) => ({
      key: `${a.id}:${specIds[0]}`,
      account: a.label,
      gpu: GPU_SPECS[specIds[0]].label,
      attempts: 0,
      state: 'probing',
      detail: `准备发起 ${GPU_SPECS[specIds[0]].label} 首轮并发请求...`,
      updatedAt: nowIso,
    }));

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
      maxDurationSec,
      lanes: initialLanes,
      message: `${eligibleAccounts.length} 账号正在并发竞速 ${specIds.map((id) => GPU_SPECS[id].label).join(' / ')}...`,
      startedAt: nowIso,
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

    const laneMap = new Map<string, ColabRaceLaneState>(
      (initial.lanes ?? []).map((l) => [l.account, { ...l }]),
    );
    const syncStateNow = async () => {
      state.lanes = Array.from(laneMap.values());
      await this.upsertRace({
        ...state,
        wonEndpoints: [...state.wonEndpoints],
        lanes: state.lanes.map((l) => ({ ...l })),
      });
    };

    while (!signal.aborted && Date.now() < deadline && state.wonCount < state.targetCount) {
      const availableAccounts = accounts.filter((a) => !blockedAccounts.has(a.id));
      if (availableAccounts.length === 0) {
        state.status = state.wonCount > 0 ? 'won' : 'failed';
        state.message = state.wonCount > 0 ? `已抢到 ${state.wonCount} 张 GPU` : '所有参战账号均触发配额或鉴权限制';
        state.finishedAt = new Date().toISOString();
        await syncStateNow();
        return;
      }

      await Promise.all(
        availableAccounts.map(async (acct) => {
          for (const specId of state.specIds) {
            if (signal.aborted || state.wonCount >= state.targetCount) return;
            const gpuLabel = GPU_SPECS[specId].label;
            state.attempts += 1;
            const prevLane = laneMap.get(acct.label);
            const laneAttempts = (prevLane?.attempts ?? 0) + 1;
            laneMap.set(acct.label, {
              key: `${acct.id}:${specId}`,
              account: acct.label,
              gpu: gpuLabel,
              attempts: laneAttempts,
              state: 'probing',
              detail: `第 ${laneAttempts} 次冲击：正在握手 ${gpuLabel} 令牌...`,
              updatedAt: new Date().toISOString(),
            });
            state.message = `${acct.label} 第 ${laneAttempts} 次冲击 ${gpuLabel} (总尝试 ${state.attempts})...`;
            await syncStateNow();

            const outcome = await this.assignOnce(acct, specId, signal, async (phase, detail) => {
              if (signal.aborted || state.wonCount >= state.targetCount) return;
              laneMap.set(acct.label, {
                key: `${acct.id}:${specId}`,
                account: acct.label,
                gpu: gpuLabel,
                attempts: laneAttempts,
                state: phase,
                detail: `第 ${laneAttempts} 次：${detail}`,
                updatedAt: new Date().toISOString(),
              });
              if (phase === 'allocating') {
                state.message = `${acct.label} 正在等待 Google 分配 ${gpuLabel} 虚拟机 (总尝试 ${state.attempts})...`;
              }
              await syncStateNow();
            });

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
              laneMap.set(acct.label, {
                key: `${acct.id}:${specId}`,
                account: acct.label,
                gpu: outcome.session.accelerator,
                attempts: laneAttempts,
                state: 'won',
                detail: `已命中 ${outcome.session.accelerator} (${outcome.session.endpoint})`,
                updatedAt: new Date().toISOString(),
              });
              state.message = `已命中 ${outcome.session.accelerator} (${acct.label}) [${state.wonCount}/${state.targetCount}]`;
              if (state.autoMountComfy) {
                state.postBootStage = 'mounting_drive';
                state.message = `已命中 ${outcome.session.accelerator} (${acct.label}) → [1/2] 正在零浏览器静默挂载 Google Drive...`;
              }
              await syncStateNow();

              if (state.autoMountComfy) {
                const ep = outcome.session.endpoint;
                const accel = outcome.session.accelerator;
                void (async () => {
                  try {
                    const drv = await this.mountDriveOnRuntime(ep);
                    await this.patchRaceUnlocked(state.id, {
                      postBootStage: 'booting_comfy',
                      message:
                        drv.driveStatus === 'mounted'
                          ? `已命中 ${accel} (${acct.label}) → [2/2] Drive 已挂载，正在冷启动 ComfyUI (:8188)...`
                          : `已命中 ${accel} (${acct.label}) → 正在冷启动 ComfyUI (:8188)...`,
                    });
                    const booted = await this.bootComfyUiOnRuntime(ep, { autoMountDrive: false });
                    await this.patchRaceUnlocked(state.id, {
                      postBootStage: booted.comfyStatus === 'ready' ? 'ready' : 'failed',
                      message:
                        booted.comfyStatus === 'ready'
                          ? `竞速与引擎就绪：${accel} (${ep}) · Drive 已挂载 · ComfyUI v${booted.comfyVersion || 'online'} ONLINE`
                          : `已抢中 ${accel} (${ep})，但 ComfyUI 启动异常: ${booted.comfyError || '请点击实例卡片重试'}`,
                    });
                  } catch {
                    await this.patchRaceUnlocked(state.id, {
                      postBootStage: 'failed',
                    }).catch(() => {});
                  }
                })();
              }
              return;
            }

            if (outcome.code === 'AUTH_ERROR' || outcome.code === 'QUOTA_412') {
              blockedAccounts.add(acct.id);
              laneMap.set(acct.label, {
                key: `${acct.id}:${specId}`,
                account: acct.label,
                gpu: gpuLabel,
                attempts: laneAttempts,
                state: 'blocked',
                detail: outcome.message,
                updatedAt: new Date().toISOString(),
              });
              state.message = `${acct.label}: ${outcome.message}`;
              await syncStateNow();
              return;
            }
            laneMap.set(acct.label, {
              key: `${acct.id}:${specId}`,
              account: acct.label,
              gpu: gpuLabel,
              attempts: laneAttempts,
              state: 'retrying',
              detail: `${outcome.message}，即将发起下一轮...`,
              updatedAt: new Date().toISOString(),
            });
            state.message = `${acct.label}: ${outcome.message} (累计尝试 ${state.attempts} 次)`;
            await syncStateNow();
            if (outcome.code === 'RATE_LIMITED') {
              await sleep(1800);
            }
          }
        }),
      );

      await syncStateNow();
      if (state.wonCount >= state.targetCount) break;
      await sleep(750);
    }

    if (state.wonCount > 0) {
      state.status = 'won';
      if (!state.autoMountComfy) {
        state.message = `竞速完成：已就绪 ${state.wonCount} 张 GPU (${state.wonEndpoints.join(', ')})`;
      }
    } else if (signal.aborted) {
      state.status = 'stopped';
      state.message = '抢卡已手动停止';
    } else {
      state.status = 'failed';
      state.message = `抢卡超时（共尝试 ${state.attempts} 次，当前暂无目标显卡库存）`;
    }
    state.finishedAt = new Date().toISOString();
    await syncStateNow();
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

  async ensurePythonKernel(endpoint: string, forceRefresh = false): Promise<string> {
    const session = await this.ensureFreshSession(endpoint);
    if (!forceRefresh && session.kernelId) {
      return session.kernelId;
    }
    const base = session.proxyUrl.replace(/\/+$/, '');

    const listRes = await this.fetchRaw(`${base}/api/kernels`, {
      headers: this.runtimeHeaders(session.proxyToken),
      timeoutMs: 25_000,
    });
    if (listRes.ok) {
      const kernels = JSON.parse(stripXssi(listRes.text) || '[]') as Array<{ id?: string; name?: string }>;
      if (!forceRefresh && session.kernelId && kernels.some((k) => k.id === session.kernelId)) {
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
      timeoutMs: 25_000,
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
    options?: { onColabDfsRequest?: () => Promise<void> },
  ): Promise<{ ok: boolean; stdout: string; stderr: string; error?: string }> {
    const prev = this.kernelExecQueues.get(endpoint) ?? Promise.resolve();
    const runNext = prev
      .catch(() => {})
      .then(async () => {
        try {
          return await this.executePythonOnColabSerial(endpoint, code, timeoutSec, options, false);
        } catch {
          return await this.executePythonOnColabSerial(endpoint, code, timeoutSec, options, true);
        }
      });
    this.kernelExecQueues.set(endpoint, runNext);
    try {
      return await runNext;
    } finally {
      if (this.kernelExecQueues.get(endpoint) === runNext) {
        this.kernelExecQueues.delete(endpoint);
      }
    }
  }

  private async executePythonOnColabSerial(
    endpoint: string,
    code: string,
    timeoutSec = 120,
    options?: { onColabDfsRequest?: () => Promise<void> },
    forceKernelRefresh = false,
  ): Promise<{ ok: boolean; stdout: string; stderr: string; error?: string }> {
    const session = await this.ensureFreshSession(endpoint);
    const kernelId = await this.ensurePythonKernel(endpoint, forceKernelRefresh);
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
      const handledColabMsgIds = new Set<string>();
      let errMsg: string | undefined;
      let gotReply = false;
      let gotIdle = false;
      let settled = false;

      const ws = new UndiciWebSocket(wsUrl.toString(), {
        headers: this.runtimeHeaders(session.proxyToken),
        ...(dispatcher ? { dispatcher } : {}),
      });

      const sendColabReplyFrame = (incomingHeader: Record<string, unknown> | undefined, colabMsgId: unknown) => {
        if (ws.readyState !== UndiciWebSocket.OPEN) return;
        try {
          ws.send(
            JSON.stringify({
              header: {
                msg_id: crypto.randomUUID(),
                msg_type: 'input_reply',
                username: 'director-studio',
                session: clientSessionId,
                date: new Date().toISOString(),
                version: '5.3',
              },
              parent_header: incomingHeader ?? {},
              metadata: {},
              channel: 'stdin',
              buffers: [],
              content: {
                value: {
                  type: 'colab_reply',
                  colab_msg_id: colabMsgId,
                },
              },
            }),
          );
        } catch {
          // ignore send errors on closed socket
        }
      };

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
              allow_stdin: true,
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
            header?: Record<string, unknown> & { msg_type?: string };
            metadata?: Record<string, unknown>;
            content?: Record<string, unknown>;
          };
          const mType = msg.msg_type || msg.header?.msg_type;
          const content = msg.content ?? {};

          // Intercept Colab DriveFS ephemeral credential handshake BEFORE parent_header filtering
          if (mType === 'colab_request') {
            const reqObj = content.request as Record<string, unknown> | undefined;
            if (reqObj?.authType === 'dfs_ephemeral') {
              const colabMsgId = msg.metadata?.colab_msg_id;
              const dedupeKey = String(colabMsgId ?? 'dfs_ephemeral');
              if (handledColabMsgIds.has(dedupeKey)) return;
              handledColabMsgIds.add(dedupeKey);
              void (async () => {
                try {
                  await options?.onColabDfsRequest?.();
                } catch {
                  // let python report mount failure cleanly
                } finally {
                  sendColabReplyFrame(msg.header, colabMsgId);
                }
              })();
              return;
            }
          }

          if (msg.parent_header?.msg_id !== msgId) return;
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
      const shimMounted = await this.trySilentDriveFsShimMount(session);
      if (shimMounted) {
        return this.upsertSession(endpoint, {
          driveStatus: 'mounted',
          driveAuthUrl: undefined,
          driveError: undefined,
        });
      }
      const authUrl = dryData.unauthorized_redirect_uri.trim();
      return this.upsertSession(endpoint, {
        driveStatus: 'auth_required',
        driveAuthUrl: authUrl,
        driveError: '需在浏览器完成该账号首次 Colab Drive 授权',
      });
    }

    const propagateCredentialsNow = async () => {
      const freshGet = await this.callColabTun(session.accountId, dryPath);
      const freshJson = JSON.parse(stripXssi(freshGet.text) || '{}') as Record<string, unknown>;
      const activeXsrf = typeof freshJson.token === 'string' && freshJson.token ? freshJson.token : xsrf;
      const applyPath = `/tun/m/credentials-propagation/${encodeURIComponent(endpoint)}?authtype=dfs_ephemeral&version=2&dryrun=false&propagate=true&record=false`;
      const b2 = `----DirectorColabDrive${crypto.randomBytes(8).toString('hex')}`;
      const body2 =
        `--${b2}\r\n` +
        `Content-Disposition: form-data; name="file_id"\r\n\r\nempty.ipynb\r\n` +
        `--${b2}--\r\n`;
      await this.callColabTun(session.accountId, applyPath, {
        method: 'POST',
        headers: {
          'x-goog-colab-token': activeXsrf,
          'Content-Type': `multipart/form-data; boundary=${b2}`,
        },
        body: body2,
      });
    };

    const pyMount = [
      'import os',
      'os.makedirs("/content/drive", exist_ok=True)',
      'if not os.path.isdir("/content/drive/MyDrive"):',
      '    from google.colab import drive as _colab_drive',
      '    _colab_drive.mount("/content/drive", force_remount=False)',
      'if os.path.isdir("/content/drive/My Drive") and not os.path.exists("/content/drive/MyDrive"):',
      '    try: os.symlink("/content/drive/My Drive", "/content/drive/MyDrive")',
      '    except Exception: pass',
      'print("DRIVE_MOUNTED=" + str(os.path.isdir("/content/drive/MyDrive")))',
    ].join('\n');

    const execRes = await this.executePythonOnColab(endpoint, pyMount, 110, {
      onColabDfsRequest: propagateCredentialsNow,
    });
    let mounted = execRes.stdout.includes('DRIVE_MOUNTED=True');
    if (!mounted) {
      mounted = await this.trySilentDriveFsShimMount(session);
    }
    return this.upsertSession(endpoint, {
      driveStatus: mounted ? 'mounted' : 'failed',
      driveAuthUrl: undefined,
      driveError: mounted ? undefined : execRes.error || execRes.stderr.slice(0, 180) || '未检测到 /content/drive/MyDrive',
    });
  }

  /**
   * Resolve a Drive-scoped OAuth2 access token for the specified account (or default active account).
   */
  async getDriveAuthForAccount(accountId?: string): Promise<{
    accountId: string;
    accessToken: string;
    expiresInSec: number;
    userId: string;
    email: string;
    scopes: string;
    fullDriveScope: boolean;
  } | null> {
    const accounts = await this.listAccounts();
    const cfg = await this.getConfig();
    const acct =
      (accountId
        ? accounts.find((a) => a.id === accountId || a.email === accountId || a.label === accountId)
        : undefined) ??
      (cfg.activeAccountId ? accounts.find((a) => a.id === cfg.activeAccountId) : undefined) ??
      accounts.find((a) => !a.frozen) ??
      accounts[0];
    if (!acct) return null;

    const candidates: Array<Record<string, unknown> | null> = [
      await readJsonFile<Record<string, unknown> | null>(this.dfsCredentialPath(acct.id), null),
      await readJsonFile<Record<string, unknown> | null>(
        path.join(os.homedir(), '.config', 'colab-cli', 'dfs_credentials.json'),
        null,
      ),
      await readJsonFile<Record<string, unknown> | null>(this.credentialPath(acct.id), null),
    ];

    for (const cand of candidates) {
      if (!cand || typeof cand.refresh_token !== 'string' || typeof cand.client_id !== 'string') continue;
      if (typeof cand.email === 'string' && acct.email && cand.email.toLowerCase() !== acct.email.toLowerCase()) {
        continue;
      }
      try {
        const ex = await this.exchangeRefreshToken({
          type: 'authorized_user',
          client_id: cand.client_id,
          client_secret: typeof cand.client_secret === 'string' ? cand.client_secret : '',
          refresh_token: cand.refresh_token,
        });
        if (process.env.DIRECTOR_GOOGLE_DRIVE_API_URL?.trim()) {
          return {
            accountId: acct.id,
            accessToken: ex.accessToken,
            expiresInSec: ex.expiresInSec,
            userId: String(cand.user_id || acct.id),
            email: acct.email,
            scopes: 'https://www.googleapis.com/auth/drive',
            fullDriveScope: true,
          };
        }
        const tiRes = await this.fetchRaw(
          `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(ex.accessToken)}`,
          { timeoutMs: 10_000 },
        );
        if (!tiRes.ok) continue;
        const ti = JSON.parse(tiRes.text) as { scope?: string; sub?: string; email?: string };
        const scopeList = (ti.scope || '').split(/\s+/);
        const fullDrive = scopeList.includes('https://www.googleapis.com/auth/drive');
        const fileDrive = scopeList.includes('https://www.googleapis.com/auth/drive.file');
        if ((!fullDrive && !fileDrive) || !ti.sub) continue;
        return {
          accountId: acct.id,
          accessToken: ex.accessToken,
          expiresInSec: ex.expiresInSec,
          userId: typeof cand.user_id === 'string' && cand.user_id ? cand.user_id : ti.sub,
          email: ti.email || acct.email,
          scopes: ti.scope || '',
          fullDriveScope: fullDrive,
        };
      } catch {
        // try next credential candidate
      }
    }
    return null;
  }

  /**
   * Zero-browser headless DriveFS mount via a local GCE-metadata shim on 127.0.0.1 inside the Colab VM.
   * Exchanges the Drive-scoped refresh_token locally on the host and sends ONLY a short-lived access_token
   * (never refresh_token or client_secret) to the remote VM.
   */
  private async trySilentDriveFsShimMount(session: ColabRuntimeSession): Promise<boolean> {
    try {
      const auth = await this.getDriveAuthForAccount(session.accountId);
      if (!auth || !auth.fullDriveScope) return false;

      const shimPayloadB64 = Buffer.from(
        JSON.stringify({
          access_token: auth.accessToken,
          expires_in: auth.expiresInSec,
          user_id: auth.userId,
          email: auth.email,
          scope: auth.scopes,
        }),
        'utf-8',
      ).toString('base64');

      const pyShimMount = [
        'import base64, http.server, json, os, socket, subprocess, sys, time',
        'mp = "/content/drive"',
        'def _in_mounts(target):',
        '    try:',
        '        with open("/proc/mounts") as f:',
        '            return any(len(ln.split()) > 1 and ln.split()[1] == target for ln in f)',
        '    except OSError:',
        '        return False',
        'if not os.path.isdir("/content/drive/MyDrive") and not os.path.isdir("/content/drive/My Drive"):',
        `    cfg = json.loads(base64.b64decode(${JSON.stringify(shimPayloadB64)}).decode("utf-8"))`,
        '    subprocess.run("pkill -9 -x drive; pkill -9 -f \\"[d]s_dfs_shim.py\\"", shell=True)',
        '    time.sleep(0.8)',
        '    subprocess.run("umount -f /content/drive 2>/dev/null; umount /content/drive 2>/dev/null", shell=True)',
        '    if not _in_mounts(mp):',
        '        subprocess.run("rm -rf /root/.config/Google/DriveFS /content/drive", shell=True)',
        '    os.makedirs(mp, exist_ok=True)',
        '    port = 8012',
        '    for cand_p in range(8012, 8042):',
        '        s = socket.socket()',
        '        try:',
        '            s.bind(("127.0.0.1", cand_p)); port = cand_p; s.close(); break',
        '        except OSError: s.close()',
        '    open("/tmp/ds_dfs_tok.json", "w").write(json.dumps(cfg))',
        '    os.chmod("/tmp/ds_dfs_tok.json", 0o600)',
        '    shim_code = """import http.server, json, os\nclass H(http.server.BaseHTTPRequestHandler):\n    def _s(self, b, c="text/plain"):\n        raw = b.encode()\n        self.send_response(200); self.send_header("Metadata-Flavor", "Google"); self.send_header("Content-Type", c); self.send_header("Content-Length", str(len(raw))); self.end_headers(); self.wfile.write(raw)\n    def do_GET(self):\n        cfg = json.load(open("/tmp/ds_dfs_tok.json"))\n        p = self.path.split("?")[0]\n        if p.endswith("/token"): self._s(json.dumps({"access_token": cfg["access_token"], "expires_in": min(1500, int(cfg.get("expires_in", 1500))), "token_type": "Bearer", "scope": cfg["scope"]}), "application/json")\n        elif p.endswith("/user-id"): self._s(str(cfg["user_id"]))\n        elif p.endswith("/email"): self._s(cfg.get("email", ""))\n        elif p.endswith("/scopes"): self._s(cfg["scope"])\n        else: self.send_response(404); self.end_headers()\n    def log_message(self, *a): pass\nhttp.server.ThreadingHTTPServer(("127.0.0.1", int(os.environ["SHIM_PORT"])), H).serve_forever()\n"""',
        '    open("/tmp/ds_dfs_shim.py", "w").write(shim_code)',
        '    subprocess.Popen([sys.executable, "/tmp/ds_dfs_shim.py"], env=dict(os.environ, SHIM_PORT=str(port)), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)',
        '    time.sleep(0.8)',
        '    feats = "crash_throttle_percentage:100,fuse_max_background:1000,max_read_qps:1000,max_write_qps:1000,max_operation_batch_size:15,max_parallel_push_task_instances:10,opendir_timeout_ms:60000,virtual_folders_omit_spaces:true,read_only_mode:false"',
        '    prefs = "trusted_root_certs_file_path:/opt/google/drive/roots.pem,feature_flag_restart_seconds:129600,mount_point_path:/content/drive"',
        '    cmd = ["/opt/google/drive/drive", "--features=" + feats, f"--metadata_server_auth_uri=127.0.0.1:{port}/computeMetadata/v1", "--preferences=" + prefs, mp]',
        '    subprocess.Popen(cmd, stdout=open("/tmp/ds_drive.log", "w"), stderr=subprocess.STDOUT, start_new_session=True, env={"HOME": "/root", "FUSE_DEV_NAME": "/dev/fuse", "PATH": "/usr/local/bin:/usr/local/sbin:/usr/bin:/usr/sbin:/bin:/sbin"})',
        '    for _ in range(35):',
        '        if os.path.isdir("/content/drive/My Drive") or os.path.isdir("/content/drive/MyDrive"): break',
        '        time.sleep(1)',
        'if os.path.isdir("/content/drive/My Drive") and not os.path.exists("/content/drive/MyDrive"):',
        '    try: os.symlink("/content/drive/My Drive", "/content/drive/MyDrive")',
        '    except Exception: pass',
        'print("SHIM_MOUNTED=" + str(os.path.isdir("/content/drive/MyDrive")))',
      ].join('\n');

      const res = await this.executePythonOnColab(session.endpoint, pyShimMount, 60);
      const ok = res.stdout.includes('SHIM_MOUNTED=True');
      if (ok) {
        this.driveShimRefreshedAt.set(session.endpoint, Date.now());
      }
      return ok;
    } catch {
      return false;
    }
  }

  /**
   * Proactively rotate the short-lived DriveFS shim OAuth access_token on the Colab VM every 20 minutes
   * so multi-hour rendering pipelines never hit the 60-minute Google OAuth token expiry wall.
   */
  async refreshDriveFsShimToken(endpoint: string, force = false): Promise<void> {
    const lastAt = this.driveShimRefreshedAt.get(endpoint) ?? 0;
    if (!force && Date.now() - lastAt < 20 * 60_000) return;
    const sessions = await this.listSessions();
    const session = sessions.find((s) => s.endpoint === endpoint && s.status === 'running');
    if (!session) return;
    const auth = await this.getDriveAuthForAccount(session.accountId);
    if (!auth || !auth.fullDriveScope) return;
    this.driveShimRefreshedAt.set(endpoint, Date.now());
    const payloadB64 = Buffer.from(
      JSON.stringify({
        access_token: auth.accessToken,
        expires_in: 1500,
        user_id: auth.userId,
        email: auth.email,
        scope: auth.scopes,
      }),
      'utf-8',
    ).toString('base64');
    const pyUpdate = [
      'import base64, os',
      'if os.path.isfile("/tmp/ds_dfs_tok.json"):',
      `    raw = base64.b64decode(${JSON.stringify(payloadB64)})`,
      '    with open("/tmp/ds_dfs_tok.json.tmp", "wb") as f: f.write(raw)',
      '    os.chmod("/tmp/ds_dfs_tok.json.tmp", 0o600)',
      '    os.replace("/tmp/ds_dfs_tok.json.tmp", "/tmp/ds_dfs_tok.json")',
      'print("DFS_TOK_ROTATED")',
    ].join('\n');
    await this.executePythonOnColab(endpoint, pyUpdate, 20).catch(() => {});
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

        if (res.status === 404 && session.directProxy8188Supported !== true) {
          await this.upsertSession(endpoint, { directProxy8188Supported: false });
        } else if (res.status !== 502) {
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
    const pyTimeoutSec = Math.max(6, Math.round(timeoutMs / 1000));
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
      `    with urllib.request.urlopen(req, timeout=${pyTimeoutSec}) as resp:`,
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
      pyTimeoutSec + 25,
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
    const rootDir = cfg.driveRootPath.replace(/\/+$/, '');
    const archivePath = `${rootDir}/${cfg.capsuleArchiveName}`;
    const modelsDir = `${rootDir}/models`;
    const port = cfg.comfyPort || 8188;

    const bootScript = [
      'import glob, os, shutil, subprocess, sys, tarfile, time, urllib.request',
      'from pathlib import Path',
      'comfy_dir = Path("/content/ComfyUI")',
      `root_dir = Path(${JSON.stringify(rootDir)})`,
      `archive_path = Path(${JSON.stringify(archivePath)})`,
      'py_tag = f"py{sys.version_info.major}{sys.version_info.minor}"',
      'wheelhouse_dir = next((p for p in (root_dir / f"wheelhouse_{py_tag}", root_dir / "wheelhouse_py313", root_dir / "wheelhouse_py312") if p.is_dir()), root_dir / f"wheelhouse_{py_tag}")',
      `primary_models_dir = Path(${JSON.stringify(modelsDir)})`,
      'if not (comfy_dir / "main.py").is_file() and archive_path.is_file():',
      '    shutil.rmtree(comfy_dir, ignore_errors=True)',
      '    with tarfile.open(str(archive_path), "r:*") as tf:',
      '        tf.extractall("/content")',
      'if not (comfy_dir / "main.py").is_file() and Path("/content/drive/MyDrive/ComfyUI/main.py").is_file():',
      '    comfy_dir = Path("/content/drive/MyDrive/ComfyUI")',
      'if not (comfy_dir / "main.py").is_file():',
      '    shutil.rmtree(comfy_dir, ignore_errors=True)',
      '    subprocess.run(["git", "clone", "--depth", "1", "https://github.com/comfyanonymous/ComfyUI.git", str(comfy_dir)], check=False, timeout=90)',
      'if (comfy_dir / "main.py").is_file():',
      '    uv_bin = shutil.which("uv")',
      '    has_wh = wheelhouse_dir.is_dir() and any(wheelhouse_dir.glob("*.whl"))',
      '    if has_wh:',
      '        for pkg_spec in ("sageattention==1.0.6", "nvidia-vfx==0.2.0.0"):',
      '            cmd_pkg = [uv_bin, "pip", "install", "--system", "-q", "--no-index", "--find-links", str(wheelhouse_dir), "--no-deps", pkg_spec] if uv_bin else [sys.executable, "-m", "pip", "install", "-q", "--no-index", "--find-links", str(wheelhouse_dir), "--no-deps", pkg_spec]',
      '            subprocess.run(cmd_pkg, check=False, timeout=60)',
      '    cmd_vox = [uv_bin, "pip", "install", "--system", "-q", "--find-links", str(wheelhouse_dir), "voxcpm", "soundfile"] if uv_bin else [sys.executable, "-m", "pip", "install", "-q", "--find-links", str(wheelhouse_dir), "voxcpm", "soundfile"]',
      '    subprocess.run(cmd_vox, check=False, timeout=120)',
      '    req_files = [comfy_dir / "requirements.txt"] + sorted((comfy_dir / "custom_nodes").glob("*/requirements.txt"))',
      '    skip_p = ("torch", "torchvision", "torchaudio", "triton")',
      '    filtered = []',
      '    for rf in req_files:',
      '        if not rf.is_file(): continue',
      '        for raw in rf.read_text("utf-8", errors="ignore").splitlines():',
      '            ln = raw.strip()',
      '            if not ln or ln.startswith("#"): continue',
      '            head = ln.split(";")[0].split("=")[0].split(">")[0].split("<")[0].split("[")[0].strip().lower()',
      '            if head not in skip_p and ln not in filtered: filtered.append(ln)',
      '    if filtered:',
      '        rt = Path("/tmp/director_comfy_reqs.txt")',
      '        rt.write_text("\\n".join(filtered) + "\\n", "utf-8")',
      '        ok_off = False',
      '        if has_wh:',
      '            cmd_off = [uv_bin, "pip", "install", "--system", "-q", "--no-index", "--find-links", str(wheelhouse_dir), "-r", str(rt)] if uv_bin else [sys.executable, "-m", "pip", "install", "-q", "--no-index", "--find-links", str(wheelhouse_dir), "-r", str(rt)]',
      '            ok_off = subprocess.run(cmd_off, check=False, timeout=150).returncode == 0',
      '        if not ok_off:',
      '            cmd_on = [uv_bin, "pip", "install", "--system", "-q", "-r", str(rt)] if uv_bin else [sys.executable, "-m", "pip", "install", "-q", "-r", str(rt)]',
      '            subprocess.run(cmd_on, check=False, timeout=180)',
      '    for drv_m in (primary_models_dir, Path("/content/drive/MyDrive/AI_Workstation/ComfyUI/models"), Path("/content/drive/MyDrive/AI_Workstation/246_Advanced/models"), Path("/content/drive/MyDrive/ComfyUI/models"), Path("/content/drive/MyDrive/models")):',
      '        if drv_m.is_dir():',
      '            for sub in drv_m.iterdir():',
      '                if not sub.is_dir(): continue',
      '                dst_sub = comfy_dir / "models" / sub.name',
      '                dst_sub.mkdir(parents=True, exist_ok=True)',
      '                for item in sub.iterdir():',
      '                    lp = dst_sub / item.name',
      '                    if not lp.exists():',
      '                        try: lp.symlink_to(item)',
      '                        except Exception: pass',
      'if not (comfy_dir / "main.py").is_file():',
      '    print("BOOT_ERROR=ComfyUI main.py not found")',
      'else:',
      '    drive_out_dir = None',
      '    if Path("/content/drive/MyDrive").is_dir():',
      '        drive_out_dir = root_dir / "outputs"',
      '        drive_rp_dir = root_dir / "refpacks"',
      '        drive_out_dir.mkdir(parents=True, exist_ok=True)',
      '        drive_rp_dir.mkdir(parents=True, exist_ok=True)',
      '        local_out = comfy_dir / "output"',
      '        if local_out.exists() and not local_out.is_symlink():',
      '            for item in local_out.iterdir():',
      '                dst_item = drive_out_dir / item.name',
      '                if not dst_item.exists():',
      '                    try: shutil.move(str(item), str(dst_item))',
      '                    except Exception: pass',
      '            shutil.rmtree(local_out, ignore_errors=True)',
      '        if not local_out.exists():',
      '            try: local_out.symlink_to(drive_out_dir)',
      '            except Exception: pass',
      '        local_rp = comfy_dir / "models" / "refpacks"',
      '        if local_rp.exists() and not local_rp.is_symlink():',
      '            shutil.rmtree(local_rp, ignore_errors=True)',
      '        if not local_rp.exists():',
      '            try: local_rp.symlink_to(drive_rp_dir)',
      '            except Exception: pass',
      '    compat_dir = comfy_dir / "custom_nodes" / "DirectorX2VAECompat"',
      '    compat_dir.mkdir(parents=True, exist_ok=True)',
      '    (compat_dir / "__init__.py").write_text("import threading\\n_L = threading.local()\\ntry:\\n import folder_paths as _fp\\n if not getattr(_fp.get_filename_list, \\"_drp\\", False):\\n  _ogf = _fp.get_filename_list\\n  def _pgf(fn):\\n   if \\"refpack\\" in str(fn): _fp.filename_list_cache.pop(fn, None)\\n   return _ogf(fn)\\n  _pgf._drp = True; _fp.get_filename_list = _pgf\\nexcept Exception: pass\\ntry:\\n import comfy.sd as _cs, comfy.ldm.minimax.vae as _mv\\n if not getattr(_cs.VAE.__init__, \\"_dx2\\", False):\\n  _o1 = _cs.VAE.__init__\\n  def _p1(s, *a, **k):\\n   _L.sd = a[0] if a else k.get(\\"sd\\")\\n   try: return _o1(s, *a, **k)\\n   finally: _L.sd = None\\n  _p1._dx2 = True; _cs.VAE.__init__ = _p1\\n if not getattr(_mv.MiniMaxH3VideoVAE.__init__, \\"_dx2\\", False):\\n  _o2 = _mv.MiniMaxH3VideoVAE.__init__\\n  def _p2(s, *a, **k):\\n   sd = getattr(_L, \\"sd\\", None)\\n   if isinstance(sd, dict) and len(a) < 2 and k.get(\\"out_ch\\", 3) == 3:\\n    w = sd.get(\\"decoder.proj_out.weight\\")\\n    if w is not None and hasattr(w, \\"shape\\") and len(w.shape) == 2 and int(w.shape[0]) > 3072 and int(w.shape[0]) % 1024 == 0: k[\\"out_ch\\"] = int(w.shape[0]) // 1024\\n   return _o2(s, *a, **k)\\n  _p2._dx2 = True; _mv.MiniMaxH3VideoVAE.__init__ = _p2\\nexcept Exception: pass\\nNODE_CLASS_MAPPINGS = {}\\nNODE_DISPLAY_NAME_MAPPINGS = {}\\n", "utf-8")',
      '    vox_dir = comfy_dir / "custom_nodes" / "DirectorVoxCPM2"',
      '    vox_dir.mkdir(parents=True, exist_ok=True)',
      '    (vox_dir / "__init__.py").write_text("import inspect, os, random, re, subprocess, sys, uuid\\nfrom pathlib import Path\\nimport folder_paths\\nclass VoxCPM2UltimateClone:\\n OUTPUT_NODE = True\\n CATEGORY = \\"audio/voxcpm2\\"\\n RETURN_TYPES = ()\\n FUNCTION = \\"run\\"\\n @classmethod\\n def INPUT_TYPES(cls):\\n  return {\\"required\\": {\\"text\\": (\\"STRING\\", {\\"multiline\\": True})}, \\"optional\\": {\\"clone_mode\\": (\\"STRING\\", {\\"default\\": \\"voice_design\\"}), \\"control_instruction\\": (\\"STRING\\", {\\"default\\": \\"\\"}), \\"ref_audio\\": (\\"STRING\\", {\\"default\\": \\"\\"}), \\"prompt_text\\": (\\"STRING\\", {\\"default\\": \\"\\"}), \\"cfg_value\\": (\\"FLOAT\\", {\\"default\\": 2.2}), \\"inference_timesteps\\": (\\"INT\\", {\\"default\\": 20}), \\"denoise\\": (\\"BOOLEAN\\", {\\"default\\": False}), \\"normalize\\": (\\"BOOLEAN\\", {\\"default\\": True}), \\"output_format\\": (\\"STRING\\", {\\"default\\": \\"wav\\"}), \\"filename_prefix\\": (\\"STRING\\", {\\"default\\": \\"voxcpm2\\"}), \\"seed\\": (\\"INT\\", {\\"default\\": 0})}}\\n def run(self, text, clone_mode=\\"voice_design\\", control_instruction=\\"\\", ref_audio=\\"\\", prompt_text=\\"\\", cfg_value=2.2, inference_timesteps=20, denoise=False, normalize=True, output_format=\\"wav\\", filename_prefix=\\"voxcpm2\\", seed=0):\\n  try:\\n   import voxcpm, wetext, soundfile\\n  except Exception:\\n   subprocess.run([sys.executable, \\"-m\\", \\"pip\\", \\"install\\", \\"-q\\", \\"voxcpm\\", \\"wetext\\", \\"soundfile\\"], check=True)\\n  import comfy.model_management as mm, numpy as np, soundfile as sf, torch\\n  from voxcpm import VoxCPM\\n  mm.unload_all_models(); mm.soft_empty_cache()\\n  m_dir = next((str(p) for p in (Path(folder_paths.models_dir)/\\"voxcpm2\\", Path(\\"/content/drive/MyDrive/AI_Workstation/Director_Colab_CUDA/models/voxcpm2\\")) if (p/\\"model.safetensors\\").is_file()), \\"openbmb/VoxCPM2\\")\\n  m = VoxCPM.from_pretrained(m_dir, load_denoiser=False, optimize=False, device=\\"cuda\\" if torch.cuda.is_available() else \\"cpu\\")\\n  txt = str(text).strip()\\n  if clone_mode in (\\"voice_design\\", \\"controllable\\"):\\n   c = re.sub(r\\"[()（）]\\", \\"\\", str(control_instruction or \\"\\")).strip()\\n   if c: txt = f\\"({c}){txt}\\"\\n  sd = int(seed or random.randint(1, 2147483647)); random.seed(sd); torch.manual_seed(sd)\\n  kw = {\\"text\\": txt, \\"cfg_value\\": float(cfg_value), \\"inference_timesteps\\": int(inference_timesteps), \\"normalize\\": bool(normalize), \\"denoise\\": False}\\n  ra = str(ref_audio or \\"\\").strip()\\n  if ra and not os.path.isabs(ra):\\n   cand = Path(folder_paths.get_input_directory()) / ra\\n   if cand.is_file(): ra = str(cand)\\n  if clone_mode == \\"ultimate\\" and ra: kw[\\"prompt_wav_path\\"] = ra; kw[\\"reference_wav_path\\"] = ra; kw[\\"prompt_text\\"] = str(prompt_text or \\"\\")\\n  elif clone_mode == \\"controllable\\" and ra: kw[\\"reference_wav_path\\"] = ra\\n  if \\"seed\\" in inspect.signature(m._generate).parameters: kw[\\"seed\\"] = sd\\n  wav = m.generate(**kw); sr = int(getattr(m.tts_model, \\"sample_rate\\", 48000))\\n  arr = np.squeeze(wav.detach().cpu().float().numpy() if isinstance(wav, torch.Tensor) else np.asarray(wav, dtype=np.float32))\\n  ext = \\".mp3\\" if str(output_format).lower() == \\"mp3\\" else \\".wav\\"\\n  fn = f\\"{re.sub(r\'[^A-Za-z0-9._-]+\', \'_\', str(filename_prefix))}_{uuid.uuid4().hex[:8]}{ext}\\"\\n  op = Path(folder_paths.get_output_directory()) / fn\\n  if ext == \\".mp3\\":\\n   tw = Path(\\"/tmp/vox_tmp.wav\\"); sf.write(str(tw), arr, sr, subtype=\\"PCM_16\\"); subprocess.run([\\"ffmpeg\\", \\"-y\\", \\"-i\\", str(tw), \\"-q:a\\", \\"0\\", str(op)], check=True)\\n  else: sf.write(str(op), arr, sr, subtype=\\"PCM_16\\")\\n  del m; torch.cuda.empty_cache()\\n  return {\\"ui\\": {\\"audio\\": [{\\"filename\\": fn, \\"subfolder\\": \\"\\", \\"type\\": \\"output\\"}]}}\\nNODE_CLASS_MAPPINGS = {\\"VoxCPM2UltimateClone\\": VoxCPM2UltimateClone}\\nNODE_DISPLAY_NAME_MAPPINGS = {\\"VoxCPM2UltimateClone\\": \\"VoxCPM2 Ultimate Clone & Voice Design\\"}\\n", "utf-8")',
      `    launch_args = [sys.executable, "main.py", "--listen", "127.0.0.1", "--port", "${port}", "--disable-auto-launch", "--disable-mmap"]`,
      '    if drive_out_dir is not None:',
      '        launch_args.extend(["--output-directory", str(drive_out_dir)])',
      '    try:',
      '        import torch',
      '        if torch.cuda.is_available() and (torch.cuda.get_device_properties(0).total_memory / (1024 ** 3)) >= 60.0:',
      '            launch_args.extend(["--cache-none", "--fast"])',
      '        from sageattention import sageattn',
      '        _q = torch.zeros((1, 2, 64, 128), device="cuda", dtype=torch.bfloat16)',
      '        _ = sageattn(_q, _q, _q, tensor_layout="HND", is_causal=False)',
      '        torch.cuda.synchronize()',
      '        launch_args.append("--use-sage-attention")',
      '    except Exception:',
      '        pass',
      '    log_fp = open("/tmp/director_comfy_8188.log", "a")',
      '    comfy_env = dict(os.environ)',
      '    comfy_env["__NV_SIGNED_LOAD_CHECK"] = "none"',
      '    subprocess.Popen(launch_args, cwd=str(comfy_dir), env=comfy_env, stdout=log_fp, stderr=log_fp, start_new_session=True)',
      '    ready = False',
      '    for _ in range(55):',
      '        time.sleep(2)',
      '        try:',
      `            urllib.request.urlopen("http://127.0.0.1:${port}/system_stats", timeout=3).read()`,
      '            ready = True',
      '            break',
      '        except Exception:',
      '            pass',
      '    if not ready and Path("/tmp/director_comfy_8188.log").is_file():',
      '        tail = " | ".join(Path("/tmp/director_comfy_8188.log").read_text("utf-8", errors="ignore").splitlines()[-4:])[:220]',
      '        print("BOOT_ERROR=ComfyUI timeout: " + tail)',
      '    print("BOOT_READY=" + str(ready))',
    ].join('\n');

    const res = await this.executePythonOnColab(endpoint, bootScript, 280);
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
   * Standalone Streaming NVIDIA RTX Video Super Resolution (`nvidia-vfx 0.2.0.0`, `nvvfx.VideoSuperRes`)
   * directly on a Colab GPU runtime — bypasses ComfyUI full-clip tensor memory limits, preserves original
   * audio (`-c:a copy`), encodes via hardware NVENC, and writes directly to mounted Google Drive.
   */
  async executeRtxVsrOnRuntime(
    endpoint: string,
    options: {
      sourceVideo: string;
      resizeType?: 'scale by multiplier' | 'target dimensions';
      scale?: number;
      width?: number;
      height?: number;
      quality?: string;
      strength?: number;
      imageEncoding?: string;
      codec?: 'hevc_10bit' | 'h264';
      crf?: number;
      outFilename: string;
    },
  ): Promise<{
    ok: boolean;
    outFilename: string;
    inputWidth?: number;
    inputHeight?: number;
    outputWidth?: number;
    outputHeight?: number;
    frames?: number;
    fps?: number;
    elapsedSec?: number;
    throughputFps?: number;
    encoderUsed?: string;
    error?: string;
  }> {
    const session = await this.ensureFreshSession(endpoint);
    if (session.driveStatus !== 'mounted') {
      await this.mountDriveOnRuntime(endpoint).catch(() => {});
    }
    const cfg = await this.getConfig();
    const rootDir = cfg.driveRootPath.replace(/\/+$/, '');

    const py = [
      'import json, os, pathlib, shutil, subprocess, sys',
      `root_dir = pathlib.Path(${JSON.stringify(rootDir)})`,
      `opts = json.loads(${JSON.stringify(JSON.stringify(options))})`,
      'py_tag = f"py{sys.version_info.major}{sys.version_info.minor}"',
      'wh_dir = next((p for p in (root_dir / f"wheelhouse_{py_tag}", root_dir / "wheelhouse_py313", root_dir / "wheelhouse_py312") if p.is_dir()), None)',
      'try:',
      '    import nvvfx as _chk_vfx',
      'except Exception:',
      '    uv_bin = shutil.which("uv")',
      '    installed = False',
      '    if wh_dir and any(wh_dir.glob("nvidia_vfx*.whl")):',
      '        cmd = [uv_bin, "pip", "install", "--system", "-q", "--no-index", "--find-links", str(wh_dir), "--no-deps", "nvidia-vfx==0.2.0.0"] if uv_bin else [sys.executable, "-m", "pip", "install", "-q", "--no-index", "--find-links", str(wh_dir), "--no-deps", "nvidia-vfx==0.2.0.0"]',
      '        installed = subprocess.run(cmd, check=False, timeout=90).returncode == 0',
      '    if not installed:',
      '        cmd = [uv_bin, "pip", "install", "--system", "-q", "--extra-index-url", "https://pypi.nvidia.com", "nvidia-vfx==0.2.0.0"] if uv_bin else [sys.executable, "-m", "pip", "install", "-q", "--extra-index-url", "https://pypi.nvidia.com", "nvidia-vfx==0.2.0.0"]',
      '        subprocess.run(cmd, check=True, timeout=180)',
      'try:',
      '    import urllib.request as _ur',
      '    _ur.urlopen(_ur.Request("http://127.0.0.1:8188/free", data=b\'{"unload_models":true,"free_memory":true}\', headers={"Content-Type":"application/json"}, method="POST"), timeout=4).read()',
      'except Exception:',
      '    pass',
      '',
      'worker_code = """',
      'import json, os, pathlib, subprocess, sys, time',
      'import numpy as np, torch, nvvfx',
      'opts = json.loads(sys.argv[1])',
      'root_dir = pathlib.Path(sys.argv[2])',
      'raw_src = str(opts.get("sourceVideo") or "").strip()',
      'if not raw_src:',
      '    raise RuntimeError("RTX VSR 需要提供 source_video (源视频路径或前序任务 ID)")',
      'cands = [',
      '    pathlib.Path(raw_src),',
      '    pathlib.Path("/content/drive") / raw_src.lstrip("/"),',
      '    pathlib.Path("/content/drive/MyDrive") / raw_src.lstrip("/"),',
      '    root_dir / raw_src.lstrip("/"),',
      '    root_dir / "outputs" / raw_src.lstrip("/"),',
      '    pathlib.Path("/content/ComfyUI/input") / raw_src.lstrip("/"),',
      '    pathlib.Path("/content/ComfyUI/output") / raw_src.lstrip("/"),',
      ']',
      'src_path = next((p for p in cands if p.is_file()), None)',
      'if src_path is None and (root_dir / "outputs").is_dir():',
      '    base = pathlib.Path(raw_src).name',
      '    hits = sorted((root_dir / "outputs").rglob(base), key=lambda p: p.stat().st_mtime, reverse=True)',
      '    if hits: src_path = hits[0]',
      'if src_path is None or not src_path.is_file():',
      '    raise FileNotFoundError(f"在 Colab / Google Drive 中未找到待超分视频: {raw_src}")',
      '',
      'probe = json.loads(subprocess.check_output([',
      '    "ffprobe", "-v", "error", "-select_streams", "v:0",',
      '    "-show_entries", "stream=width,height,r_frame_rate,avg_frame_rate,nb_frames",',
      '    "-of", "json", str(src_path)',
      '], text=True))',
      'st = (probe.get("streams") or [{}])[0]',
      'in_w = int(st.get("width") or 0)',
      'in_h = int(st.get("height") or 0)',
      'if in_w <= 0 or in_h <= 0:',
      '    raise RuntimeError(f"无法读取视频分辨率: {src_path}")',
      'fps_str = str(st.get("avg_frame_rate") or st.get("r_frame_rate") or "24/1")',
      'if fps_str in ("0/0", "0", ""):',
      '    fps_str = "24/1"',
      'if "/" in fps_str:',
      '    n, d = fps_str.split("/", 1)',
      '    fps_val = float(n) / max(1.0, float(d))',
      'else:',
      '    fps_val = float(fps_str)',
      '',
      'q_name = str(opts.get("quality") or "ULTRA").upper()',
      'if q_name not in nvvfx.QualityLevel.__members__:',
      '    q_name = "ULTRA"',
      'resize_type = str(opts.get("resizeType") or "scale by multiplier")',
      'if q_name.startswith(("DENOISE_", "DEBLUR_")):',
      '    out_w, out_h = in_w, in_h',
      'elif resize_type == "target dimensions":',
      '    out_w = max(64, round(int(opts.get("width") or in_w * 2) / 8) * 8)',
      '    out_h = max(64, round(int(opts.get("height") or in_h * 2) / 8) * 8)',
      'else:',
      '    sc = max(1.0, min(4.0, float(opts.get("scale") or 2.0)))',
      '    out_w = max(64, round((in_w * sc) / 8) * 8)',
      '    out_h = max(64, round((in_h * sc) / 8) * 8)',
      '',
      'out_dir = (root_dir / "outputs") if root_dir.is_dir() else pathlib.Path("/content/ComfyUI/output")',
      'out_dir.mkdir(parents=True, exist_ok=True)',
      'out_path = out_dir / str(opts["outFilename"])',
      'crf = max(0, min(40, int(opts.get("crf") or 14)))',
      'want_hevc = str(opts.get("codec") or "hevc_10bit") != "h264" or out_w > 4096 or out_h > 4096',
      'enc_candidates = (',
      '    [("hevc_nvenc", ["-c:v", "hevc_nvenc", "-preset", "p7", "-tune", "hq", "-rc", "vbr", "-cq", str(crf), "-pix_fmt", "p010le", "-tag:v", "hvc1"]),',
      '     ("libx265", ["-c:v", "libx265", "-crf", str(crf), "-preset", "fast", "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1"])]',
      '    if want_hevc else',
      '    [("h264_nvenc", ["-c:v", "h264_nvenc", "-preset", "p7", "-tune", "hq", "-rc", "vbr", "-cq", str(crf), "-pix_fmt", "yuv420p"]),',
      '     ("libx264", ["-c:v", "libx264", "-crf", str(crf), "-preset", "fast", "-pix_fmt", "yuv420p"])]',
      ')',
      'chosen_enc, chosen_args = enc_candidates[-1]',
      'for ename, eargs in enc_candidates:',
      '    chk = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.04", *eargs, "-f", "null", "-"], capture_output=True)',
      '    if chk.returncode == 0:',
      '        chosen_enc, chosen_args = ename, eargs',
      '        break',
      '',
      'strength = max(0.0, min(1.0, float(opts.get("strength") ?? 1.0)))' .replace('??', 'if opts.get("strength") is not None else'),
      'use_10bit = "10-bit" in str(opts.get("imageEncoding") or "")',
      'enc_mode = nvvfx.ImageEncoding.RGB10A2 if use_10bit else nvvfx.ImageEncoding.RGB8',
      'frame_bytes = in_w * in_h * 3',
      'stream_ptr = torch.cuda.current_stream().cuda_stream',
      't0 = time.time()',
      'frames_done = 0',
      'dec_p = subprocess.Popen([',
      '    "ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(src_path),',
      '    "-f", "rawvideo", "-pix_fmt", "rgb24", "-"',
      '], stdout=subprocess.PIPE)',
      'enc_p = subprocess.Popen([',
      '    "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",',
      '    "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{out_w}x{out_h}", "-r", fps_str, "-i", "-",',
      '    "-i", str(src_path), "-map", "0:v:0", "-map", "1:a?",',
      '    *chosen_args,',
      '    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",',
      '    "-c:a", "copy", "-movflags", "+faststart", str(out_path)',
      '], stdin=subprocess.PIPE, stderr=subprocess.PIPE)',
      '',
      'with nvvfx.VideoSuperRes(quality=nvvfx.QualityLevel[q_name], strength=strength, device=0, image_encoding=enc_mode) as sr:',
      '    sr.output_width = out_w',
      '    sr.output_height = out_h',
      '    sr.load()',
      '    while True:',
      '        buf = dec_p.stdout.read(frame_bytes)',
      '        if not buf or len(buf) < frame_bytes:',
      '            break',
      '        t_in = torch.frombuffer(bytearray(buf), dtype=torch.uint8).reshape(in_h, in_w, 3).to(device="cuda", dtype=torch.float32).div_(255.0)',
      '        if use_10bit:',
      '            rgb10 = t_in.clamp(0.0, 1.0).mul(1023.0).round().to(torch.int32)',
      '            packed = (rgb10[..., 0] | (rgb10[..., 1] << 10) | (rgb10[..., 2] << 20) | -1073741824).view(torch.uint32).contiguous()',
      '            dl_out = sr.run(packed, stream_ptr=stream_ptr).image',
      '            p_out = torch.from_dlpack(dl_out).clone().view(torch.int32)',
      '            r = p_out.bitwise_and(0x3FF); g = p_out.bitwise_right_shift(10).bitwise_and(0x3FF); b = p_out.bitwise_right_shift(20).bitwise_and(0x3FF)',
      '            u8 = torch.stack((r, g, b), dim=-1).to(torch.float32).mul_(255.0 / 1023.0).round().clamp_(0, 255).to(torch.uint8)',
      '        else:',
      '            chw = t_in.permute(2, 0, 1).contiguous()',
      '            dl_out = sr.run(chw, stream_ptr=stream_ptr).image',
      '            t_out = torch.from_dlpack(dl_out).clone()',
      '            u8 = t_out.clamp(0.0, 1.0).mul_(255.0).round().to(torch.uint8).permute(1, 2, 0).contiguous()',
      '        enc_p.stdin.write(u8.cpu().numpy().tobytes())',
      '        frames_done += 1',
      '',
      'dec_p.stdout.close(); dec_p.wait()',
      'enc_p.stdin.close()',
      'enc_err = enc_p.stderr.read().decode("utf-8", "replace")',
      'rc = enc_p.wait()',
      'if rc != 0 or not out_path.is_file():',
      '    raise RuntimeError(f"FFmpeg NVENC 封装失败 (rc={rc}): {enc_err[-400:]}")',
      'dt = max(0.01, time.time() - t0)',
      'print("RTXVSR_RESULT=" + json.dumps({',
      '    "ok": True,',
      '    "outFilename": str(opts["outFilename"]),',
      '    "inputWidth": in_w, "inputHeight": in_h,',
      '    "outputWidth": out_w, "outputHeight": out_h,',
      '    "frames": frames_done, "fps": round(fps_val, 3),',
      '    "elapsedSec": round(dt, 2),',
      '    "throughputFps": round(frames_done / dt, 2),',
      '    "encoderUsed": chosen_enc,',
      '}))',
      '"""',
      'env = dict(os.environ)',
      'env["__NV_SIGNED_LOAD_CHECK"] = "none"',
      'r = subprocess.run([sys.executable, "-c", worker_code, json.dumps(opts), str(root_dir)], env=env, capture_output=True)',
      'sys.stdout.write(r.stdout.decode("utf-8", "replace"))',
      'if r.returncode != 0:',
      '    sys.stdout.write("\\nRTXVSR_ERR=" + r.stderr.decode("utf-8", "replace")[-600:] + "\\n")',
    ].join('\n');

    const res = await this.executePythonOnColab(endpoint, py, 1800);
    const hitLine = res.stdout.split(/\r?\n/).find((l) => l.startsWith('RTXVSR_RESULT='));
    if (hitLine) {
      const parsed = JSON.parse(hitLine.slice('RTXVSR_RESULT='.length)) as Record<string, unknown>;
      return {
        ok: true,
        outFilename: options.outFilename,
        inputWidth: Number(parsed.inputWidth || 0),
        inputHeight: Number(parsed.inputHeight || 0),
        outputWidth: Number(parsed.outputWidth || 0),
        outputHeight: Number(parsed.outputHeight || 0),
        frames: Number(parsed.frames || 0),
        fps: Number(parsed.fps || 24),
        elapsedSec: Number(parsed.elapsedSec || 0),
        throughputFps: Number(parsed.throughputFps || 0),
        encoderUsed: String(parsed.encoderUsed || 'nvenc'),
      };
    }

    const errLine = res.stdout.split(/\r?\n/).find((l) => l.startsWith('RTXVSR_ERR='));
    return {
      ok: false,
      outFilename: options.outFilename,
      error: errLine ? errLine.slice('RTXVSR_ERR='.length) : res.error || res.stdout.slice(-400) || 'RTX VSR 执行失败',
    };
  }

  /**
   * Select the best active Colab runtime (or return null if none running).
   */
  async pickActiveRuntime(preferredAccountId?: string): Promise<ColabRuntimeSession | null> {
    let sessions = (await this.listSessions()).filter((s) => s.status === 'running');
    const findMatch = (list: ColabRuntimeSession[]) => {
      if (!preferredAccountId) return null;
      const exactEndpoint = list.find((s) => s.endpoint === preferredAccountId);
      if (exactEndpoint) return exactEndpoint;
      return (
        list.find(
          (s) =>
            s.accountId === preferredAccountId ||
            s.accountLabel === preferredAccountId ||
            s.accountEmail === preferredAccountId,
        ) ?? null
      );
    };

    if (preferredAccountId) {
      const hit = findMatch(sessions);
      if (hit) return hit;
      await this.refreshAccountsCcu().catch(() => {});
      sessions = (await this.listSessions()).filter((s) => s.status === 'running');
      return findMatch(sessions);
    }

    if (sessions.length === 0) return null;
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

  // ==========================================================================
  // Google Drive Cloud-Native Media Persistence & Thumbnail-Only Finalizer
  // ==========================================================================

  buildDriveOpenUrl(driveFileId: string | undefined, filename: string, accountEmail?: string): string {
    const authSuffix = accountEmail?.trim() ? `authuser=${encodeURIComponent(accountEmail.trim())}` : '';
    if (driveFileId && driveFileId.trim()) {
      return `https://drive.google.com/file/d/${encodeURIComponent(driveFileId.trim())}/view${
        authSuffix ? `?${authSuffix}` : ''
      }`;
    }
    const q = encodeURIComponent(filename);
    return `https://drive.google.com/drive/search?q=${q}${authSuffix ? `&${authSuffix}` : ''}`;
  }

  async lookupDriveFileByName(
    accountId: string | undefined,
    filename: string,
  ): Promise<{ id?: string; webViewLink?: string; sizeBytes?: number; email?: string }> {
    const auth = await this.getDriveAuthForAccount(accountId);
    if (!auth) return {};
    const safeName = filename.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const q = `name = '${safeName}' and trashed = false`;
    const qs = new URLSearchParams({
      q,
      orderBy: 'createdTime desc',
      pageSize: '1',
      fields: 'files(id,name,webViewLink,size)',
    }).toString();

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await this.fetchRaw(`${this.driveApiBaseUrl}/files?${qs}`, {
          headers: { Authorization: `Bearer ${auth.accessToken}`, Accept: 'application/json' },
          timeoutMs: 12_000,
        });
        if (res.ok) {
          const parsed = JSON.parse(stripXssi(res.text) || '{}') as {
            files?: Array<{ id?: string; webViewLink?: string; size?: string | number }>;
          };
          const hit = parsed.files?.[0];
          if (hit?.id) {
            const rawSize = Number(hit.size ?? NaN);
            return {
              id: hit.id,
              webViewLink: this.buildDriveOpenUrl(hit.id, filename, auth.email),
              ...(Number.isFinite(rawSize) ? { sizeBytes: rawSize } : {}),
              email: auth.email,
            };
          }
        }
      } catch {
        // retry once if Drive index is catching up
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
    return { email: auth.email };
  }

  private async ensureDriveFolderPath(accessToken: string, folderSegments: string[]): Promise<string | null> {
    let parentId = 'root';
    for (const seg of folderSegments) {
      if (!seg) continue;
      const safeSeg = seg.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const q = `name = '${safeSeg}' and '${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
      const listRes = await this.fetchRaw(
        `${this.driveApiBaseUrl}/files?${new URLSearchParams({ q, pageSize: '1', fields: 'files(id,name)' }).toString()}`,
        {
          headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
          timeoutMs: 12_000,
        },
      );
      if (listRes.ok) {
        const j = JSON.parse(stripXssi(listRes.text) || '{}') as { files?: Array<{ id?: string }> };
        if (j.files?.[0]?.id) {
          parentId = j.files[0].id;
          continue;
        }
      }
      const createRes = await this.fetchRaw(`${this.driveApiBaseUrl}/files?fields=id`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          name: seg,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parentId],
        }),
        timeoutMs: 15_000,
      });
      if (!createRes.ok) return null;
      const created = JSON.parse(stripXssi(createRes.text) || '{}') as { id?: string };
      if (!created.id) return null;
      parentId = created.id;
    }
    return parentId;
  }

  /**
   * Upload a file directly to the default logged-in Colab account's Google Drive outputs directory via Drive v3 API.
   */
  async uploadLocalFileToDefaultDrive(
    localFilePath: string,
    options?: { accountId?: string; subfolder?: string; targetFilename?: string; mimeType?: string },
  ): Promise<{
    driveFileId: string;
    drivePath: string;
    openUrl: string;
    accountEmail: string;
    sizeBytes: number;
  } | null> {
    const auth = await this.getDriveAuthForAccount(options?.accountId);
    if (!auth) return null;

    const cfg = await this.getConfig();
    const relDriveRoot = cfg.driveRootPath
      .replace(/^\/content\/drive\/My\s*Drive\/?/i, '')
      .replace(/^\/+|\/+$/g, '');
    const sub = options?.subfolder?.replace(/^\/+|\/+$/g, '') || '';
    const segments = [...relDriveRoot.split('/'), 'outputs', ...(sub ? sub.split('/') : [])].filter(Boolean);
    const parentId = await this.ensureDriveFolderPath(auth.accessToken, segments);
    if (!parentId) return null;

    const bytes = await fs.readFile(localFilePath);
    const filename = options?.targetFilename || path.basename(localFilePath);
    const mime = options?.mimeType || 'application/octet-stream';
    const boundary = `----DirectorDriveUpload${crypto.randomBytes(8).toString('hex')}`;
    const metaJson = JSON.stringify({ name: filename, parents: [parentId] });
    const head = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaJson}\r\n` +
        `--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
      'utf-8',
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf-8');

    const upRes = await this.fetchRaw(
      `${this.driveUploadBaseUrl}/files?uploadType=multipart&fields=id,name,size,webViewLink`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          Accept: 'application/json',
        },
        body: Buffer.concat([head, bytes, tail]),
        timeoutMs: 120_000,
      },
    );
    if (!upRes.ok) return null;
    const uploaded = JSON.parse(stripXssi(upRes.text) || '{}') as { id?: string; size?: string | number };
    if (!uploaded.id) return null;

    return {
      driveFileId: uploaded.id,
      drivePath: `MyDrive/${segments.join('/')}/${filename}`,
      openUrl: this.buildDriveOpenUrl(uploaded.id, filename, auth.email),
      accountEmail: auth.email,
      sizeBytes: bytes.byteLength,
    };
  }

  /**
   * Ensure a Colab-rendered output artifact is persisted inside the mounted Google Drive folder,
   * resolve its clickable Google Drive web playback/viewer link (`https://drive.google.com/file/d/<id>/view?authuser=...`),
   * and extract ONLY a lightweight (~20-35 KB) JPEG preview thumbnail — without pulling the heavy media file to local disk.
   */
  async finalizeColabArtifactOnDrive(
    endpoint: string,
    relOutputPath: string,
    mimeType: string,
  ): Promise<{
    driveFileId?: string;
    drivePath: string;
    openUrl: string;
    accountEmail?: string;
    thumbBytes?: Buffer;
    sizeBytes?: number;
  }> {
    const session = await this.ensureFreshSession(endpoint);
    const cfg = await this.getConfig();
    const cleanRel = relOutputPath.replace(/^\/+/, '');
    const filename = path.posix.basename(cleanRel);
    const rootDir = cfg.driveRootPath.replace(/\/+$/, '');
    const expectedDrivePath = `${rootDir}/outputs/${cleanRel}`.replace(/^\/content\/drive\//, '');

    let driveFileId: string | undefined;
    let drivePath = expectedDrivePath;
    let sizeBytes: number | undefined;
    let thumbBytes: Buffer | undefined;

    // 1. Run lightweight finalizer inside Colab VM: persist on Drive, read DriveFS xattr fileId, render <=35KB JPEG thumb
    const pyFinalize = [
      'import base64, io, json, os, shutil, subprocess, time',
      'from pathlib import Path',
      `root_dir = Path(${JSON.stringify(rootDir)})`,
      `rel_path = ${JSON.stringify(cleanRel)}`,
      `mime_type = ${JSON.stringify(mimeType)}`,
      'comfy_out = Path("/content/ComfyUI/output") / rel_path',
      'drive_base = root_dir / "outputs" if Path("/content/drive/MyDrive").is_dir() else Path("/content/ComfyUI/output")',
      'target = drive_base / rel_path',
      'target.parent.mkdir(parents=True, exist_ok=True)',
      'src = target if target.is_file() else (comfy_out if comfy_out.is_file() else None)',
      'if src is not None and src.resolve() != target.resolve():',
      '    shutil.copy2(str(src), str(target))',
      '    for ext in (".mctx", ".cond"):',
      '        sc = src.with_suffix(ext)',
      '        if sc.is_file():',
      '            try: shutil.copy2(str(sc), str(target.with_suffix(ext)))',
      '            except Exception: pass',
      'fid = ""',
      'sz = 0',
      'thumb_b64 = ""',
      'if target.is_file():',
      '    sz = target.stat().st_size',
      '    try:',
      '        fd = os.open(str(target), os.O_RDONLY)',
      '        try: os.fsync(fd)',
      '        except Exception: pass',
      '        os.close(fd)',
      '    except Exception: pass',
      '    for _ in range(28):',
      '        try:',
      '            raw_id = os.getxattr(str(target), "user.drive.id")',
      '            cand_id = raw_id.decode("utf-8", errors="ignore").strip()',
      '            if cand_id and not cand_id.startswith("local-"): fid = cand_id; break',
      '        except Exception:',
      '            pass',
      '        if not str(target).startswith("/content/drive/"): break',
      '        time.sleep(0.5)',
      '    try:',
      '        if mime_type.startswith("image/"):',
      '            from PIL import Image',
      '            im = Image.open(str(target)).convert("RGB")',
      '            im.thumbnail((480, 480))',
      '            buf = io.BytesIO()',
      '            im.save(buf, format="JPEG", quality=64, optimize=True)',
      '            thumb_b64 = base64.b64encode(buf.getvalue()).decode("ascii")',
      '        elif mime_type.startswith("video/"):',
      '            tmp_jpg = f"/tmp/ds_th_{os.getpid()}.jpg"',
      '            for ss in ("0.5", "0.0"):',
      '                r = subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-ss", ss, "-i", str(target), "-frames:v", "1", "-vf", "scale=\'min(480,iw)\':-2", "-q:v", "7", tmp_jpg], check=False, timeout=15)',
      '                if os.path.isfile(tmp_jpg) and os.path.getsize(tmp_jpg) > 0: break',
      '            if os.path.isfile(tmp_jpg):',
      '                thumb_b64 = base64.b64encode(Path(tmp_jpg).read_bytes()).decode("ascii")',
      '                os.remove(tmp_jpg)',
      '    except Exception:',
      '        pass',
      'print("DS_DRIVE_ART " + json.dumps({"driveFileId": fid, "drivePath": str(target), "sizeBytes": sz, "thumbB64": thumb_b64}))',
    ].join('\n');

    try {
      const execRes = await this.executePythonOnColab(endpoint, pyFinalize, 35);
      const line = execRes.stdout.split(/\r?\n/).find((l) => l.startsWith('DS_DRIVE_ART '));
      if (line) {
        const parsed = JSON.parse(line.slice('DS_DRIVE_ART '.length)) as {
          driveFileId?: string;
          drivePath?: string;
          sizeBytes?: number;
          thumbB64?: string;
        };
        if (parsed.driveFileId && !parsed.driveFileId.startsWith('local-')) {
          driveFileId = parsed.driveFileId;
        }
        if (parsed.drivePath) drivePath = parsed.drivePath.replace(/^\/content\/drive\//, '');
        if (typeof parsed.sizeBytes === 'number' && parsed.sizeBytes > 0) sizeBytes = parsed.sizeBytes;
        if (parsed.thumbB64) thumbBytes = Buffer.from(parsed.thumbB64, 'base64');
      }
    } catch {
      // Fallback for HTTP-only mock test environments where Jupyter WebSocket kernel is not mocked:
      if (mimeType.startsWith('image/')) {
        try {
          thumbBytes = await this.downloadFileFromColab(endpoint, `content/ComfyUI/output/${cleanRel}`);
          sizeBytes = thumbBytes.byteLength;
        } catch {
          // optional preview
        }
      }
    }

    // 2. Fallback Drive v3 REST API lookup (with brief sync retry) if xattr was still local-* during upload
    if (!driveFileId) {
      for (let attempt = 0; attempt < 3 && !driveFileId; attempt += 1) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 2000));
        const lookedUp = await this.lookupDriveFileByName(session.accountId, filename);
        if (lookedUp.id) driveFileId = lookedUp.id;
        if (!sizeBytes && lookedUp.sizeBytes) sizeBytes = lookedUp.sizeBytes;
      }
    }

    const email = session.accountEmail || undefined;
    return {
      ...(driveFileId ? { driveFileId } : {}),
      drivePath,
      openUrl: this.buildDriveOpenUrl(driveFileId, filename, email),
      ...(email ? { accountEmail: email } : {}),
      ...(thumbBytes ? { thumbBytes } : {}),
      ...(sizeBytes ? { sizeBytes } : {}),
    };
  }
}

export const colabEngine = new ColabEngine();
