import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const serverEntry = path.join(repoRoot, 'dist/server.mjs');

describe('Director Studio MCP App Server (stdio + demo mode)', () => {
  let tempDir;
  let uiHtmlPath;
  let client;
  let transport;

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-app-test-'));
    uiHtmlPath = path.join(tempDir, 'ui.html');
    await fs.writeFile(
      uiHtmlPath,
      '<!doctype html><html><head><title>Director Studio</title></head><body><div id="root"></div></body></html>',
      'utf-8',
    );

    const cleanEnv = { ...process.env };
    delete cleanEnv.DIRECTOR_SSH_TARGET;
    delete cleanEnv.STUDIO_BASE_URL;
    delete cleanEnv.STUDIO_API_KEY;
    delete cleanEnv.STUDIO_CA_BUNDLE;
    delete cleanEnv.DIRECTOR_WEB_URL;
    delete cleanEnv.COMFYUI_BASE_URL;
    cleanEnv.DIRECTOR_STUDIO_MODE = 'demo';
    cleanEnv.DIRECTOR_STUDIO_APP_DATA_DIR = path.join(tempDir, 'data');
    cleanEnv.DIRECTOR_STUDIO_APP_UI_HTML = uiHtmlPath;

    transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverEntry],
      env: cleanEnv,
      stderr: 'pipe',
    });

    client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
    await client.connect(transport);
  });

  after(async () => {
    try {
      await client?.close();
    } catch {
      // ignore close errors
    }
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('serves ui://director-studio/app.html with RESOURCE_MIME_TYPE and version script', async () => {
    const listed = await client.listResources();
    const uiResource = listed.resources.find((r) => r.uri === 'ui://director-studio/app.html');
    assert.ok(uiResource, 'ui://director-studio/app.html must be registered');
    assert.equal(uiResource.mimeType, 'text/html;profile=mcp-app');
    assert.equal(uiResource._meta?.ui?.prefersBorder, false);

    const readRes = await client.readResource({ uri: 'ui://director-studio/app.html' });
    assert.equal(readRes.contents.length, 1);
    const content = readRes.contents[0];
    assert.equal(content.mimeType, 'text/html;profile=mcp-app');
    assert.match(
      content.text,
      /<script>window\.__DS_APP_VERSION__="1\.0\.0";<\/script><\/head>/i,
      'must inject window.__DS_APP_VERSION__ before </head>',
    );
  });

  it('registers director_open_studio + studio_* model-visible tools and 10 strict app-only tools', async () => {
    const { tools } = await client.listTools();

    const modelVisible = tools.filter((t) => {
      const vis = t._meta?.ui?.visibility;
      return !Array.isArray(vis) || vis.includes('model');
    });
    const openTool = modelVisible.find((t) => t.name === 'director_open_studio');
    assert.ok(openTool, 'director_open_studio must be model-visible');
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://director-studio/app.html');

    const entrypoints = openTool._meta?.['com.google.antigravity/ui']?.entrypoints;
    assert.ok(Array.isArray(entrypoints), 'Antigravity UI entrypoints must be declared');
    assert.ok(entrypoints.some((e) => e.type === 'aux_pane' && e.title === 'Director Studio'));
    assert.ok(entrypoints.some((e) => e.type === 'global' && e.title === 'Director Studio'));

    const studioAgentTools = modelVisible.filter((t) => t.name.startsWith('studio_'));
    assert.ok(studioAgentTools.length >= 30, `expected >= 30 studio_* agent tools, got ${studioAgentTools.length}`);
    for (const name of [
      'studio_backends_manage',
      'studio_account_balance',
      'studio_compute_status',
      'studio_compute_mount_or_release',
      'studio_run_model',
      'studio_refpacks',
      'studio_obvpm_project',
      'studio_obvpm_mutate',
      'studio_obvpm_produce',
      'studio_film_generate_clip',
      'studio_film_upscale',
    ]) {
      assert.ok(modelVisible.some((t) => t.name === name), `missing model-visible tool ${name}`);
    }
    assert.equal(
      modelVisible.some((t) => t.name.startsWith('app_studio_')),
      false,
      'app_studio_* tools must never leak into model-visible tools',
    );

    const expectedAppTools = [
      'app_studio_overview',
      'app_studio_compute',
      'app_studio_compute_action',
      'app_studio_backends',
      'app_studio_requests',
      'app_studio_assets',
      'app_studio_timeline',
      'app_studio_workflows',
      'app_studio_media_preview',
      'app_studio_settings',
    ];

    for (const name of expectedAppTools) {
      const tool = tools.find((t) => t.name === name);
      assert.ok(tool, `missing app-only tool ${name}`);
      assert.deepEqual(tool._meta?.ui?.visibility, ['app'], `${name} must have visibility: ["app"]`);
      assert.equal(tool._meta?.ui?.resourceUri, 'ui://director-studio/app.html');
    }
  });

  it('opens studio with empty arguments {} in demo mode', async () => {
    const res = await client.callTool({ name: 'director_open_studio', arguments: {} });
    assert.ok(!res.isError);
    assert.ok(res.content[0]?.text.includes('Demo Sandbox'));
    assert.equal(res.structuredContent?.initialTab, 'compute');
    assert.equal(res.structuredContent?.connection?.mode, 'demo');
    assert.ok(res.structuredContent?.overview);
  });

  it('handles overview and stateful compute mutations in demo mode', async () => {
    const ov = await client.callTool({ name: 'app_studio_overview', arguments: {} });
    assert.equal(ov.structuredContent?.connection?.mode, 'demo');
    assert.equal(ov.structuredContent?.localGpuOnline, true);

    const comp = await client.callTool({ name: 'app_studio_compute', arguments: {} });
    assert.equal(comp.structuredContent?.localGpu?.vramTotalGb, 24);
    assert.equal(comp.structuredContent?.colab?.accounts?.length, 2);
    assert.ok(comp.structuredContent?.colab?.races?.length >= 1);

    const freed = await client.callTool({
      name: 'app_studio_compute_action',
      arguments: { action: 'free_local_vram' },
    });
    assert.equal(freed.structuredContent?.compute?.localGpu?.vramUsedGb, 1);

    const started = await client.callTool({
      name: 'app_studio_compute_action',
      arguments: {
        action: 'race_start',
        gpus: ['G4 96G', 'H100 80G'],
        count: 2,
        account: 'colab-alpha',
        autoMountComfy: true,
      },
    });
    const activeRace = started.structuredContent?.compute?.colab?.races?.find((r) => r.status === 'racing');
    assert.ok(activeRace, 'race_start should add an active racing job');

    const stopped = await client.callTool({
      name: 'app_studio_compute_action',
      arguments: { action: 'race_stop', raceId: activeRace.id },
    });
    const targetRace = stopped.structuredContent?.compute?.colab?.races?.find((r) => r.id === activeRace.id);
    assert.equal(targetRace?.status, 'stopped');
  });

  it('handles requests query and cancel in demo mode', async () => {
    const listRes = await client.callTool({
      name: 'app_studio_requests',
      arguments: { action: 'list' },
    });
    assert.ok(Array.isArray(listRes.structuredContent?.requests));
    assert.ok(Array.isArray(listRes.structuredContent?.tasks));

    const cancelRes = await client.callTool({
      name: 'app_studio_requests',
      arguments: { action: 'cancel', id: 'req-film-092' },
    });
    const cancelled = cancelRes.structuredContent?.requests?.find((r) => r.id === 'req-film-092');
    assert.equal(cancelled?.status, 'cancelled');
  });

  it('handles assets, refpacks, loras, cache cleanup, and media preview', async () => {
    const uploaded = await client.callTool({
      name: 'app_studio_assets',
      arguments: { action: 'upload', name: 'test_frame.png', kind: 'image' },
    });
    const created = uploaded.structuredContent?.assets?.find((a) => a.name === 'test_frame.png');
    assert.ok(created, 'upload should create demo asset');

    const deleted = await client.callTool({
      name: 'app_studio_assets',
      arguments: { action: 'delete', id: created.id },
    });
    assert.equal(
      deleted.structuredContent?.assets?.some((a) => a.id === created.id),
      false,
      'delete should remove demo asset',
    );

    const readyRp = await client.callTool({
      name: 'app_studio_assets',
      arguments: { action: 'refpacks_action', op: 'mark_ready', refpackId: 'rp-cyber-courier' },
    });
    const updatedRp = readyRp.structuredContent?.refpacks?.find((r) => r.id === 'rp-cyber-courier');
    assert.equal(updatedRp?.status, 'ready');

    const scanned = await client.callTool({
      name: 'app_studio_assets',
      arguments: { action: 'scan_loras' },
    });
    assert.ok(scanned.structuredContent?.loras?.length >= 3);

    const cleaned = await client.callTool({
      name: 'app_studio_assets',
      arguments: { action: 'cache_cleanup' },
    });
    assert.equal(cleaned.structuredContent?.storage?.cacheGb, 0);

    const preview = await client.callTool({
      name: 'app_studio_media_preview',
      arguments: { urlOrPath: '/api/personal/workspace/assets/asset-hero-ref/preview' },
    });
    assert.ok(preview.structuredContent?.dataUrl?.startsWith('data:image/svg+xml;base64,'));
    assert.ok((preview.structuredContent?.bytes ?? 0) > 0);
  });

  it('handles timeline supervision and workflows mutations in demo mode', async () => {
    const addedNote = await client.callTool({
      name: 'app_studio_timeline',
      arguments: {
        action: 'film_supervision_mutate',
        op: 'add',
        projectId: 'proj-neon-noir',
        shotId: 'shot-02',
        severity: 'warn',
        text: 'Tighten eyeline cut',
      },
    });
    const note = addedNote.structuredContent?.supervision?.find((n) => n.text === 'Tighten eyeline cut');
    assert.ok(note, 'supervision note should be added');
    assert.equal(note.resolved, false);

    const toggled = await client.callTool({
      name: 'app_studio_timeline',
      arguments: {
        action: 'film_supervision_mutate',
        op: 'toggle_resolve',
        projectId: 'proj-neon-noir',
        noteId: note.id,
      },
    });
    const resolvedNote = toggled.structuredContent?.supervision?.find((n) => n.id === note.id);
    assert.equal(resolvedNote?.resolved, true);

    const modelRun = await client.callTool({
      name: 'app_studio_workflows',
      arguments: {
        action: 'run_model',
        modelId: 'minimax-h3-obvpm/generate',
        policy: 'colab_live',
        params: { durationSeconds: 5.88, preset: 'sweetsmile_v2_9step_hq' },
      },
    });
    assert.ok(modelRun.structuredContent?.lastResult?.request?.id);
    assert.equal(modelRun.structuredContent?.models?.length, 6);
    assert.equal(modelRun.structuredContent?.templates?.length, 6);
    assert.equal(modelRun.structuredContent?.capsules?.length, 6);
    assert.equal(modelRun.structuredContent?.coldStart?.capsules?.length, 1);
    assert.equal(
      modelRun.structuredContent?.coldStart?.activeTemplateId,
      'tpl_director_studio_unified',
    );

    const createdDep = await client.callTool({
      name: 'app_studio_workflows',
      arguments: { action: 'create_deployment', name: 'canary-worker', modelId: 'minimax-h3-obvpm/generate' },
    });
    const dep = createdDep.structuredContent?.deployments?.find((d) => d.name === 'canary-worker');
    assert.ok(dep);

    const invoked = await client.callTool({
      name: 'app_studio_workflows',
      arguments: { action: 'invoke_capsule', capsuleId: 'video.obvpm_shot' },
    });
    assert.equal(invoked.structuredContent?.lastResult?.ok, true);

    const activatedCompute = await client.callTool({
      name: 'app_studio_compute_action',
      arguments: { action: 'activate_capsule', templateId: 'tpl_minimax_h3_obvpm_upscale' },
    });
    assert.equal(
      activatedCompute.structuredContent?.compute?.coldStart?.activeTemplateId,
      'tpl_director_studio_unified',
    );

    const activatedWf = await client.callTool({
      name: 'app_studio_workflows',
      arguments: { action: 'activate_capsule', templateId: 'tpl_director_studio_unified' },
    });
    assert.equal(activatedWf.structuredContent?.coldStart?.activeTemplateId, 'tpl_director_studio_unified');
  });

  it('persists settings in DIRECTOR_STUDIO_APP_DATA_DIR', async () => {
    const saved = await client.callTool({
      name: 'app_studio_settings',
      arguments: {
        action: 'save',
        webBaseUrl: 'https://studio.example.com/',
        autoRefreshSec: 30,
        defaultTab: 'timeline',
      },
    });
    assert.equal(saved.structuredContent?.webBaseUrl, 'https://studio.example.com');
    assert.equal(saved.structuredContent?.autoRefreshSec, 30);
    assert.equal(saved.structuredContent?.defaultTab, 'timeline');

    const loaded = await client.callTool({
      name: 'app_studio_settings',
      arguments: { action: 'get' },
    });
    assert.equal(loaded.structuredContent?.webBaseUrl, 'https://studio.example.com');
    assert.equal(loaded.structuredContent?.autoRefreshSec, 30);
    assert.equal(loaded.structuredContent?.defaultTab, 'timeline');
  });
});

describe('Director Studio MCP App Server (HTTP Bearer transport)', () => {
  let tempDir;
  let uiHtmlPath;
  let httpServer;
  let baseUrl;
  let client;
  let transport;
  const seenRequests = [];

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-app-http-'));
    uiHtmlPath = path.join(tempDir, 'ui.html');
    await fs.writeFile(
      uiHtmlPath,
      '<!doctype html><html><head><title>HTTP Test</title></head><body></body></html>',
      'utf-8',
    );

    httpServer = http.createServer((req, res) => {
      const auth = req.headers.authorization || '';
      seenRequests.push({ method: req.method, url: req.url, auth });

      if (auth !== 'Bearer test-bearer-token-value' && req.url !== '/public-thumb.png') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }

      if (req.url === '/api/studio/v1/overview') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            account: {
              localGpuOnline: true,
              localGpuDevice: 'HTTP Studio GPU',
              localVramTotalGb: 24,
              localVramFreeGb: 20,
              colabConnectedAccounts: 1,
              colabTotalBalanceCcu: 500,
              activeRequestsCount: 2,
            },
            colabPool: { activeCount: 1 },
          }),
        );
        return;
      }
      if (req.url === '/api/studio/v1/compute/backends') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            localGpu: {
              available: true,
              online: true,
              deviceName: 'HTTP Studio GPU',
              vramTotalBytes: 24 * 1024 ** 3,
              vramFreeBytes: 20 * 1024 ** 3,
              comfyVersion: '0.3.29',
              queueRunning: 1,
              queuePending: 2,
            },
          }),
        );
        return;
      }
      if (req.url === '/api/studio/v1/compute/colab') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            detail: {
              racer: {
                accounts: [
                  {
                    id: 'acct-1',
                    label: 'Alpha Node',
                    preferredGpu: 'G4',
                    activeGpuCount: 1,
                    ccu: { currentBalance: 420 },
                    status: 'connected',
                  },
                ],
                runtimes: [
                  {
                    endpoint: 'rt-endpoint-99',
                    accountLabel: 'Alpha Node',
                    accelerator: 'NVIDIA RTX PRO 6000',
                    resources: { vramTotalGb: 96, vramUsedGb: 12, ramTotalGb: 128, ramUsedGb: 24, diskTotalGb: 256, diskUsedGb: 40 },
                    isGhost: false,
                    keepAliveEnabled: true,
                    tokenExpiresInSeconds: 1800,
                  },
                ],
                activeRaces: [
                  {
                    id: 'race-live-1',
                    status: 'running',
                    selectedSpecs: ['G4 96G', 'H100 80G'],
                    targetCount: 2,
                    accountLabels: ['Alpha Node'],
                    totalAttempts: 5,
                    statusMessage: 'Polling Colab quota...',
                    startedAt: new Date(Date.now() - 15_000).toISOString(),
                  },
                ],
              },
            },
          }),
        );
        return;
      }
      if (req.url === '/api/studio/v1/requests/query') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            requests: [
              {
                requestId: 'req-live-44',
                product: 'obvpm',
                targetId: 'cinema_2k',
                targetName: 'OBVPM Cinema 2K',
                title: 'Shot 04 Pan',
                status: 'in_progress',
                progressPct: 55,
                createdAt: new Date().toISOString(),
              },
            ],
          }),
        );
        return;
      }
      if (req.url === '/api/studio/v1/lora-assets') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            loraAssets: [
              {
                name: 'Pastel Film',
                relativePath: 'wan/pastel_film.safetensors',
                baseModelFamily: 'Wan2.2',
                sizeBytes: 150 * 1024 * 1024,
                triggerWords: ['pastel_35mm'],
                localPath: '/models/loras/wan/pastel_film.safetensors',
              },
            ],
          }),
        );
        return;
      }
      if (req.url === '/api/studio/v1/refpacks') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            refpacks: [
              {
                filename: 'hero_rain.refpack.json',
                name: 'Hero Rain',
                target: 'Detective K',
                sourceTarget: 'wet_trench',
              },
            ],
          }),
        );
        return;
      }
      if (req.url === '/api/studio/v1/obvpm/overview') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ projects: ['project_alpha_1x1', 'project_beta_239'] }));
        return;
      }
      if (req.url === '/api/studio/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ modelId: 'cinema_2k_fast', name: 'Cinema 2K Fast', modality: 't2v' }] }));
        return;
      }
      if (req.url === '/api/studio/v1/tasks') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not on v1' }));
        return;
      }
      if (req.url === '/api/personal/workspace/tasks') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ tasks: [{ id: 'task-http-1', title: 'HTTP Fallback Task', kind: 'video', status: 'running', createdAt: new Date().toISOString() }] }));
        return;
      }
      if (req.url === '/api/studio/v1/thumb.png') {
        const png1x1 = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          'base64',
        );
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(png1x1.byteLength) });
        res.end(png1x1);
        return;
      }
      if (req.url === '/api/studio/v1/huge.png') {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(2 * 1024 * 1024) });
        res.end(Buffer.alloc(16));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
    });

    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const addr = httpServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const env = { ...process.env };
    delete env.DIRECTOR_SSH_TARGET;
    env.STUDIO_BASE_URL = baseUrl;
    env.STUDIO_API_KEY = 'test-bearer-token-value';
    env.DIRECTOR_STUDIO_APP_DATA_DIR = path.join(tempDir, 'data');
    env.DIRECTOR_STUDIO_APP_UI_HTML = uiHtmlPath;

    transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverEntry],
      env,
      stderr: 'pipe',
    });
    client = new Client({ name: 'test-http-client', version: '1.0.0' }, { capabilities: {} });
    await client.connect(transport);
  });

  after(async () => {
    try {
      await client?.close();
    } catch {
      // ignore
    }
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('maps /api/personal/workspace/studio/* to /api/studio/v1/* with Bearer auth and falls back for workspace tasks', async () => {
    const ov = await client.callTool({ name: 'app_studio_overview', arguments: {} });
    assert.equal(ov.structuredContent?.connection?.mode, 'http');
    assert.equal(ov.structuredContent?.localGpuName, 'HTTP Studio GPU');
    assert.equal(ov.structuredContent?.localVramUsedGb, 4);
    assert.equal(ov.structuredContent?.activeColabCount, 1);
    assert.equal(ov.structuredContent?.runningRequests, 2);

    const comp = await client.callTool({ name: 'app_studio_compute', arguments: {} });
    assert.match(comp.structuredContent?.localGpu?.comfyStatus ?? '', /ComfyUI v0\.3\.29.*1.*2/);
    assert.equal(comp.structuredContent?.colab?.accounts?.[0]?.ccuRemaining, 420);
    assert.equal(comp.structuredContent?.colab?.runtimes?.[0]?.id, 'rt-endpoint-99');
    assert.equal(comp.structuredContent?.colab?.runtimes?.[0]?.vramTotalGb, 96);
    assert.equal(comp.structuredContent?.colab?.races?.[0]?.status, 'racing');
    assert.deepEqual(comp.structuredContent?.colab?.races?.[0]?.gpus, ['G4 96G', 'H100 80G']);

    const reqs = await client.callTool({ name: 'app_studio_requests', arguments: { action: 'list' } });
    assert.equal(reqs.structuredContent?.requests?.[0]?.id, 'req-live-44');
    assert.equal(reqs.structuredContent?.requests?.[0]?.status, 'running');
    assert.equal(reqs.structuredContent?.requests?.[0]?.progress, 55);
    assert.equal(reqs.structuredContent?.tasks?.[0]?.id, 'task-http-1');

    const assets = await client.callTool({ name: 'app_studio_assets', arguments: { action: 'list' } });
    assert.equal(assets.structuredContent?.loras?.[0]?.filename, 'wan/pastel_film.safetensors');
    assert.equal(assets.structuredContent?.loras?.[0]?.sizeMb, 150);
    assert.equal(assets.structuredContent?.refpacks?.[0]?.id, 'hero_rain.refpack.json');
    assert.equal(assets.structuredContent?.refpacks?.[0]?.character, 'Detective K');

    const timeline = await client.callTool({ name: 'app_studio_timeline', arguments: { action: 'list' } });
    assert.equal(timeline.structuredContent?.projects?.[0]?.id, 'project_alpha_1x1');
    assert.equal(timeline.structuredContent?.projects?.[0]?.mode, 'obvpm');

    const wf = await client.callTool({ name: 'app_studio_workflows', arguments: { action: 'list' } });
    assert.equal(wf.structuredContent?.models?.[0]?.id, 'cinema_2k_fast');

    assert.ok(seenRequests.some((r) => r.url === '/api/studio/v1/compute/backends' && r.auth === 'Bearer test-bearer-token-value'));
    assert.ok(seenRequests.some((r) => r.url === '/api/studio/v1/tasks'));
    assert.ok(seenRequests.some((r) => r.url === '/api/personal/workspace/tasks'));
  });

  it('proxies small images via app_studio_media_preview and rejects > 1.5 MiB images', async () => {
    const okPreview = await client.callTool({
      name: 'app_studio_media_preview',
      arguments: { urlOrPath: '/api/personal/workspace/studio/thumb.png' },
    });
    assert.ok(!okPreview.isError);
    assert.equal(okPreview.structuredContent?.mimeType, 'image/png');
    assert.ok(okPreview.structuredContent?.dataUrl?.startsWith('data:image/png;base64,'));

    const hugePreview = await client.callTool({
      name: 'app_studio_media_preview',
      arguments: { urlOrPath: '/api/personal/workspace/studio/huge.png' },
    });
    assert.equal(hugePreview.isError, true);
    assert.match(hugePreview.content[0]?.text ?? '', /1\.5 MiB/);
  });
});

describe('Director Studio MCP App Server (SSH ControlMaster, semaphore, retry, and 246 ops)', () => {
  let tempDir;
  let logFile;
  let activeFile;
  let client;
  let transport;

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-app-ssh-'));
    const binDir = path.join(tempDir, 'bin');
    await fs.mkdir(binDir, { recursive: true });
    const uiHtmlPath = path.join(tempDir, 'ui.html');
    await fs.writeFile(uiHtmlPath, '<!doctype html><html><head></head><body></body></html>', 'utf-8');

    logFile = path.join(tempDir, 'ssh-calls.jsonl');
    activeFile = path.join(tempDir, 'ssh-active.txt');
    const retryFlagFile = path.join(tempDir, 'retry-once.flag');

    // Fake `ssh` executable verifying ControlMaster args, concurrency <= 3, valid 246 operations, and retry.
    const fakeSshPath = path.join(binDir, 'ssh');
    const fakeSshScript = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const activeFile = ${JSON.stringify(activeFile)};
const logFile = ${JSON.stringify(logFile)};
const retryFlagFile = ${JSON.stringify(retryFlagFile)};

// Track concurrent active count safely using lockdir
const lockDir = activeFile + '.lock';
function withLock(fn) {
  for (;;) {
    try { fs.mkdirSync(lockDir); break; } catch {}
  }
  try { return fn(); } finally { fs.rmdirSync(lockDir); }
}

const cur = withLock(() => {
  const n = (fs.existsSync(activeFile) ? Number(fs.readFileSync(activeFile, 'utf8')) : 0) + 1;
  fs.writeFileSync(activeFile, String(n));
  return n;
});

const method = args[args.length - 4] === '--stdin' ? args[args.length - 5] : args[args.length - 3];
const pathname = args[args.length - 4] === '--stdin' ? args[args.length - 4] : args[args.length - 2];
const operation = args[args.length - 4] === '--stdin' ? args[args.length - 3] : args[args.length - 1];
// Remote args follow target; locate remoteNode at '/opt/openmausbot/node/bin/node'
const nodeIdx = args.indexOf('/opt/openmausbot/node/bin/node');
const rMethod = args[nodeIdx + 2];
const rPath = args[nodeIdx + 3];
const rOp = args[nodeIdx + 4];

fs.appendFileSync(logFile, JSON.stringify({ cur, args: args.slice(0, nodeIdx), rMethod, rPath, rOp }) + '\\n');

setTimeout(() => {
  withLock(() => {
    const n = Math.max(0, (fs.existsSync(activeFile) ? Number(fs.readFileSync(activeFile, 'utf8')) : 1) - 1);
    fs.writeFileSync(activeFile, String(n));
  });

  if (rPath === '/api/personal/workspace/studio/compute/backends' && !fs.existsSync(retryFlagFile)) {
    fs.writeFileSync(retryFlagFile, '1');
    process.stderr.write('kex_exchange_identification: Connection reset by peer\\n');
    process.exit(255);
  }

  process.stdout.write(JSON.stringify({
    status: 200,
    body: {
      ok: true,
      localGpu: { online: true, deviceName: 'SSH Remote GPU', vramTotalBytes: 24 * 1024 ** 3, vramFreeBytes: 18 * 1024 ** 3 },
      detail: { racer: { accounts: [], runtimes: [], activeRaces: [] } },
      requests: [],
      tasks: [],
      assets: [],
      refpacks: [],
      loraAssets: [],
    },
  }));
}, 30);
`;
    await fs.writeFile(fakeSshPath, fakeSshScript, { encoding: 'utf-8', mode: 0o755 });

    const env = { ...process.env };
    delete env.STUDIO_BASE_URL;
    delete env.STUDIO_API_KEY;
    env.DIRECTOR_SSH_TARGET = 'studio-host-alias';
    env.DIRECTOR_STUDIO_APP_DATA_DIR = path.join(tempDir, 'data');
    env.DIRECTOR_STUDIO_APP_UI_HTML = uiHtmlPath;
    env.PATH = `${binDir}:${env.PATH || ''}`;

    transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverEntry],
      env,
      stderr: 'pipe',
    });
    client = new Client({ name: 'test-ssh-client', version: '1.0.0' }, { capabilities: {} });
    await client.connect(transport);
  });

  after(async () => {
    try {
      await client?.close();
    } catch {
      // ignore
    }
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('uses ControlMaster multiplexing, max 3 concurrent SSH spawns, valid 246 ops, and retries transient resets', async () => {
    const [ov, comp, assets] = await Promise.all([
      client.callTool({ name: 'app_studio_overview', arguments: {} }),
      client.callTool({ name: 'app_studio_compute', arguments: {} }),
      client.callTool({ name: 'app_studio_assets', arguments: { action: 'list' } }),
    ]);

    assert.equal(ov.structuredContent?.connection?.mode, 'ssh');
    assert.equal(comp.structuredContent?.localGpu?.name, 'SSH Remote GPU');
    assert.ok(Array.isArray(assets.structuredContent?.assets));

    const lines = (await fs.readFile(logFile, 'utf-8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));

    assert.ok(lines.length >= 10, 'expected all overview + compute + assets SSH calls');
    // Mirrors /opt/director-studio/src/lib/personal-auth/policy.ts `operationAllowsMethod` and the
    // route-specific operations the agent signature is verified against (workspace-target.ts).
    const opAllowsMethod = {
      'project.read': ['GET'],
      'simulation.read': ['GET'],
      'workflow.preview': ['POST'],
      'workflow.save': ['POST', 'PUT', 'PATCH'],
      'workflow.simulate': ['POST', 'DELETE'],
    };
    const routeOps = {
      'GET /api/personal/workspace/tasks': 'simulation.read',
      'GET /api/personal/workspace/assets': 'project.read',
      'POST /api/personal/workspace/studio/compute/colab': 'workflow.save',
    };

    for (const entry of lines) {
      assert.ok(entry.cur <= 3, `SSH concurrency exceeded max 3 (observed ${entry.cur})`);
      assert.ok(
        (opAllowsMethod[entry.rOp] ?? []).includes(entry.rMethod),
        `Invalid 246 operation "${entry.rOp}" for ${entry.rMethod} ${entry.rPath}`,
      );
      const expectedOp = routeOps[`${entry.rMethod} ${entry.rPath}`];
      if (expectedOp) {
        assert.equal(entry.rOp, expectedOp, `${entry.rMethod} ${entry.rPath} must be signed as ${expectedOp}`);
      }
      if (process.platform !== 'win32') {
        assert.ok(entry.args.includes('ControlMaster=auto'), 'ControlMaster=auto must be passed');
        assert.ok(entry.args.includes('ControlPersist=120'), 'ControlPersist=120 must be passed');
        assert.ok(
          entry.args.includes('ControlPath=/tmp/ds-ssh-%h-%p-%r'),
          'ControlPath must use short POSIX /tmp/ds-ssh-%h-%p-%r socket path',
        );
      }
    }
  });
});
