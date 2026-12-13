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

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('Director Studio Standalone Colab-Primary Engine & Pluggable ComfyUI Backends', () => {
  let tempDir;
  let mockColabServer;
  let mockLocalComfyServer;
  let colabUrl;
  let localComfyUrl;
  let client;
  let transport;

  const colabComfyPrompts = [];
  const localComfyPrompts = [];
  let assignedEndpoints = [];

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-standalone-test-'));
    const uiHtmlPath = path.join(tempDir, 'ui.html');
    await fs.writeFile(uiHtmlPath, '<!doctype html><html><head></head><body></body></html>', 'utf-8');

    // 1. Mock Google OAuth2 + Colab TFE + Colab Runtime Proxy (:8188 ComfyUI)
    mockColabServer = http.createServer(async (req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      let bodyText = '';
      for await (const chunk of req) bodyText += chunk;

      if (u.pathname === '/oauth/token' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            access_token: 'mock-google-access-token',
            refresh_token: 'mock-google-refresh-token-val',
            expires_in: 3600,
          }),
        );
        return;
      }

      if (u.pathname === '/oauth/userinfo') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ email: 'creator@example.com' }));
        return;
      }

      if (u.pathname === '/drive/v3/files') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            files: [
              {
                id: 'drv-file-colab-001',
                name: 'colab_frame_001.png',
                size: '2221418',
                webViewLink: 'https://drive.google.com/file/d/drv-file-colab-001/view',
              },
            ],
          }),
        );
        return;
      }

      if (u.pathname === '/tun/m/ccu-info') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          ")]}'\n" +
            JSON.stringify({
              currentBalance: 1680.5,
              consumptionRateHourly: 12.4,
              assignmentsCount: assignedEndpoints.length,
              eligibleGpus: ['G4', 'H100', 'A100', 'L4', 'T4'],
            }),
        );
        return;
      }

      if (u.pathname === '/tun/m/assignments') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          ")]}'\n" +
            JSON.stringify({
              assignments: assignedEndpoints.map((ep) => ({
                endpoint: ep,
                accelerator: 'G4',
                machineShape: 'Standard',
                runtimeProxyInfo: {
                  url: `${colabUrl}/runtime/${ep}`,
                  token: 'mock-runtime-proxy-token',
                  tokenExpiresInSeconds: 3600,
                },
              })),
            }),
        );
        return;
      }

      if (u.pathname === '/tun/m/assign') {
        if (req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(")]}'\n" + JSON.stringify({ token: 'mock-assign-xsrf' }));
          return;
        }
        const ep = 'm-s-colab-g4-001';
        if (!assignedEndpoints.includes(ep)) assignedEndpoints.push(ep);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          ")]}'\n" +
            JSON.stringify({
              endpoint: ep,
              accelerator: 'G4',
              runtimeProxyInfo: {
                url: `${colabUrl}/runtime/${ep}`,
                token: 'mock-runtime-proxy-token',
                tokenExpiresInSeconds: 3600,
              },
            }),
        );
        return;
      }

      if (u.pathname.startsWith('/tun/m/unassign/')) {
        const ep = decodeURIComponent(u.pathname.slice('/tun/m/unassign/'.length));
        if (req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(")]}'\n" + JSON.stringify({ token: 'mock-unassign-xsrf' }));
          return;
        }
        assignedEndpoints = assignedEndpoints.filter((x) => x !== ep);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(")]}'\n{}");
        return;
      }

      if (u.pathname.endsWith('/keep-alive/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
        return;
      }

      // Colab Runtime Proxy endpoints
      if (u.pathname.endsWith('/api/colab/resources')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            gpus: [{ name: 'NVIDIA RTX PRO 6000', memoryTotalBytes: 96 * 1024 ** 3, memoryUsedBytes: 18 * 1024 ** 3, gpuUtilization: 0.42 }],
            memory: { totalBytes: 160 * 1024 ** 3, usedBytes: 32 * 1024 ** 3 },
            disks: [{ filesystem: { totalBytes: 240 * 1024 ** 3, usedBytes: 58 * 1024 ** 3 } }],
          }),
        );
        return;
      }

      if (u.pathname.includes('/proxy/8188/system_stats')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ system: { comfyui_version: '0.36.0-colab' }, devices: [] }));
        return;
      }

      if (u.pathname.includes('/proxy/8188/prompt') && req.method === 'POST') {
        const parsed = JSON.parse(bodyText);
        const promptId = `colab-prompt-${colabComfyPrompts.length + 1}`;
        colabComfyPrompts.push({ promptId, body: parsed });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ prompt_id: promptId }));
        return;
      }

      if (u.pathname.includes('/proxy/8188/history/')) {
        const promptId = u.pathname.split('/').pop();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            [promptId]: {
              status: { status_str: 'success', completed: true },
              outputs: {
                '9': {
                  images: [{ filename: 'colab_frame_001.png', subfolder: '', type: 'output' }],
                },
              },
            },
          }),
        );
        return;
      }

      if (u.pathname.includes('/api/contents/content/ComfyUI/output/colab_frame_001.png')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            type: 'file',
            format: 'base64',
            content: PNG_1X1.toString('base64'),
          }),
        );
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `Unhandled mock Colab route ${u.pathname}` }));
    });

    // 2. Mock Generic Pluggable Local ComfyUI Server (:8188 standard protocol, ZERO website wrapper!)
    mockLocalComfyServer = http.createServer(async (req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      let bodyText = '';
      for await (const chunk of req) bodyText += chunk;

      if (u.pathname === '/system_stats') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            system: { comfyui_version: '0.35.2' },
            devices: [
              {
                name: 'Workstation Local GPU',
                type: 'cuda',
                vram_total: 24 * 1024 ** 3,
                vram_free: 20 * 1024 ** 3,
              },
            ],
          }),
        );
        return;
      }

      if (u.pathname === '/queue') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ queue_running: [], queue_pending: [] }));
        return;
      }

      if (u.pathname === '/free' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
        return;
      }

      if (u.pathname === '/prompt' && req.method === 'POST') {
        const parsed = JSON.parse(bodyText);
        const promptId = `local-prompt-${localComfyPrompts.length + 1}`;
        localComfyPrompts.push({ promptId, body: parsed });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ prompt_id: promptId }));
        return;
      }

      if (u.pathname.startsWith('/history/')) {
        const promptId = u.pathname.slice('/history/'.length);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            [promptId]: {
              status: { status_str: 'success', completed: true },
              outputs: {
                '9': {
                  images: [{ filename: 'local_t2i_001.png', subfolder: '', type: 'output' }],
                },
              },
            },
          }),
        );
        return;
      }

      if (u.pathname === '/view') {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(PNG_1X1.byteLength) });
        res.end(PNG_1X1);
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise((r) => mockColabServer.listen(0, '127.0.0.1', r));
    await new Promise((r) => mockLocalComfyServer.listen(0, '127.0.0.1', r));
    colabUrl = `http://127.0.0.1:${mockColabServer.address().port}`;
    localComfyUrl = `http://127.0.0.1:${mockLocalComfyServer.address().port}`;

    const env = { ...process.env };
    delete env.DIRECTOR_STUDIO_MODE;
    delete env.DIRECTOR_SSH_TARGET;
    delete env.STUDIO_BASE_URL;
    delete env.STUDIO_API_KEY;
    delete env.COMFYUI_BASE_URL;
    env.DIRECTOR_STUDIO_APP_DATA_DIR = path.join(tempDir, 'data');
    env.DIRECTOR_STUDIO_APP_UI_HTML = uiHtmlPath;
    env.DIRECTOR_COLAB_BASE_URL = colabUrl;
    env.DIRECTOR_COLAB_TOKEN_URL = `${colabUrl}/oauth/token`;
    env.DIRECTOR_COLAB_USERINFO_URL = `${colabUrl}/oauth/userinfo`;
    env.DIRECTOR_GOOGLE_DRIVE_API_URL = `${colabUrl}/drive/v3`;

    transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverEntry],
      env,
      stderr: 'pipe',
    });
    client = new Client({ name: 'standalone-test-client', version: '1.0.0' }, { capabilities: {} });
    await client.connect(transport);
  });

  after(async () => {
    try {
      await client?.close();
    } catch {}
    if (mockColabServer) await new Promise((r) => mockColabServer.close(r));
    if (mockLocalComfyServer) await new Promise((r) => mockLocalComfyServer.close(r));
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('starts in standalone Colab-primary mode with zero external website dependency', async () => {
    const opened = await client.callTool({ name: 'director_open_studio', arguments: {} });
    assert.ok(!opened.isError);
    assert.equal(opened.structuredContent?.connection?.mode, 'colab');
    assert.equal(opened.structuredContent?.connection?.routingPolicy, 'colab_primary');
  });

  it('completes built-in Google Colab OAuth PKCE, races a G4 GPU, and executes inference directly on Colab ComfyUI (:8188)', async () => {
    // 1. Start OAuth PKCE via UI-only tool
    const started = await client.callTool({
      name: 'app_studio_compute_action',
      arguments: { action: 'colab_oauth_start', label: 'Ultra Pool A', preferredGpu: 'G4' },
    });
    assert.ok(!started.isError);
    const oauth = started.structuredContent?.oauth;
    assert.ok(oauth?.loginId);
    assert.match(oauth?.authUrl ?? '', /code_challenge_method=S256/);

    // 2. Complete OAuth PKCE exchange
    const completed = await client.callTool({
      name: 'app_studio_compute_action',
      arguments: {
        action: 'colab_oauth_complete',
        loginId: oauth.loginId,
        code: '4/0A-mock-auth-code',
      },
    });
    assert.ok(!completed.isError);
    assert.equal(completed.structuredContent?.account?.email, 'creator@example.com');
    assert.equal(completed.structuredContent?.compute?.colab?.accounts?.[0]?.ccuRemaining, 1680.5);

    // 3. Race & claim a G4 GPU via model-visible studio_compute_mount_or_release
    const mounted = await client.callTool({
      name: 'studio_compute_mount_or_release',
      arguments: {
        action: 'mount_gpu',
        preferredGpu: 'G4',
        autoMountComfy: true,
        waitSec: 5,
      },
    });
    assert.ok(!mounted.isError);
    assert.equal(mounted.structuredContent?.race?.status, 'won');
    assert.equal(mounted.structuredContent?.runtimes?.[0]?.endpoint, 'm-s-colab-g4-001');

    // 4. Run model inference directly on Colab Cloud (default primary backend!)
    const inferRes = await client.callTool({
      name: 'studio_run_model',
      arguments: {
        modelId: 'minimax-h3-image/t2i',
        params: { prompt: 'A sunlit courtyard in 35mm cinema film', megapixels: 4 },
        wait: true,
      },
    });
    assert.ok(!inferRes.isError);
    assert.equal(inferRes.structuredContent?.request?.status, 'succeeded');
    assert.equal(inferRes.structuredContent?.request?.backendId, 'colab-cloud');
    assert.equal(colabComfyPrompts.length, 1);
    assert.equal(inferRes.structuredContent?.request?.storageLocation, 'google_drive');
    assert.equal(inferRes.structuredContent?.request?.outputPath, undefined, 'Colab media must stay on Google Drive without full local download');
    assert.ok(inferRes.structuredContent?.request?.thumbPath, 'local disk must store lightweight preview thumbnail');
    assert.equal(
      inferRes.structuredContent?.request?.openUrl,
      'https://drive.google.com/file/d/drv-file-colab-001/view?authuser=creator%40example.com',
    );

    // Verify local preview proxy serves the cached thumbnail as a CSP-safe data URL
    const preview = await client.callTool({
      name: 'app_studio_media_preview',
      arguments: { urlOrPath: inferRes.structuredContent.request.thumbPath },
    });
    assert.ok(!preview.isError);
    assert.ok(preview.structuredContent?.dataUrl?.startsWith('data:image/png;base64,'));

    // Verify clicking the resource resolves the cloud Google Drive playback/viewer URL
    const openCloud = await client.callTool({
      name: 'app_studio_assets',
      arguments: { action: 'open_resource', id: inferRes.structuredContent.request.id, dryRun: true },
    });
    assert.ok(!openCloud.isError);
    assert.equal(openCloud.structuredContent?.targetKind, 'cloud_url');
    assert.equal(
      openCloud.structuredContent?.openedTarget,
      'https://drive.google.com/file/d/drv-file-colab-001/view?authuser=creator%40example.com',
    );
  });

  it('plugs in a generic local ComfyUI (:8188) backend dynamically and routes local_only jobs to it', async () => {
    const added = await client.callTool({
      name: 'app_studio_backends',
      arguments: {
        action: 'upsert',
        kind: 'comfyui-node',
        name: 'Local Workstation',
        baseUrl: localComfyUrl,
        enabled: true,
      },
    });
    assert.ok(!added.isError);
    const localBackend = added.structuredContent?.backends?.find((b) => b.kind === 'comfyui-node');
    assert.ok(localBackend, 'comfyui-node backend must be registered');

    const probed = await client.callTool({
      name: 'app_studio_backends',
      arguments: { action: 'test', id: localBackend.id },
    });
    assert.equal(probed.structuredContent?.ok, true);
    assert.equal(probed.structuredContent?.telemetry?.vramTotalGb, 24);

    // Default routing is still colab_primary, while explicit local_only routes to the generic ComfyUI node!
    const localInfer = await client.callTool({
      name: 'studio_run_model',
      arguments: {
        modelId: 'minimax-h3-image/t2i',
        computePolicy: 'local_only',
        params: { prompt: 'Local 0-CCU character turnaround sheet', megapixels: 4 },
        wait: true,
      },
    });
    assert.ok(!localInfer.isError);
    assert.equal(localInfer.structuredContent?.request?.status, 'succeeded');
    assert.equal(localInfer.structuredContent?.request?.backendId, localBackend.id);
    assert.equal(localInfer.structuredContent?.request?.storageLocation, 'local');
    assert.ok(localInfer.structuredContent?.request?.outputPath, 'local ComfyUI output stays on local disk');
    assert.equal(localComfyPrompts.length, 1);

    const openLocal = await client.callTool({
      name: 'app_studio_assets',
      arguments: { action: 'open_resource', id: localInfer.structuredContent.request.id, dryRun: true },
    });
    assert.ok(!openLocal.isError);
    assert.equal(openLocal.structuredContent?.targetKind, 'local_file');
  });

  it('runs standalone RefPacks voice-isolation inspection and OBVPM AST timeline mutations', async () => {
    await client.callTool({
      name: 'studio_refpacks',
      arguments: { action: 'encode', filename: 'hero_lead', role: 'character', character: 'Lead' },
    });
    await client.callTool({
      name: 'studio_refpacks',
      arguments: { action: 'encode', filename: 'voice_a', role: 'audio', character: 'Lead' },
    });
    await client.callTool({
      name: 'studio_refpacks',
      arguments: { action: 'encode', filename: 'voice_b', role: 'audio', character: 'Sidekick' },
    });

    // Multi-voice warning check
    const inspectWarn = await client.callTool({
      name: 'studio_refpacks',
      arguments: {
        action: 'inspect',
        slots: [
          { filename: 'hero_lead.safetensors', role: 'character' },
          { filename: 'voice_a.safetensors', role: 'audio' },
          { filename: 'voice_b.safetensors', role: 'audio' },
        ],
      },
    });
    assert.equal(inspectWarn.structuredContent?.valid, true);
    assert.equal(inspectWarn.structuredContent?.warnings?.length, 1);

    // Create OBVPM project, generate root + extend shot (with dry_run), and test AST mutations
    await client.callTool({
      name: 'studio_obvpm_project',
      arguments: { action: 'create', project: 'film_ep01', title: 'Episode 01' },
    });

    const shot1 = await client.callTool({
      name: 'studio_film_generate_clip',
      arguments: {
        project: 'film_ep01',
        mode: 'new',
        prompt: 'Wide establishing shot in rainy alley',
        firstFrame: 'master_wide.png',
        compute: 'dry_run',
        wait: true,
      },
    });
    assert.equal(shot1.structuredContent?.shots?.length, 1);

    const shot2 = await client.callTool({
      name: 'studio_film_generate_clip',
      arguments: {
        project: 'film_ep01',
        mode: 'extend',
        prompt: 'Camera tracks forward as protagonist turns',
        // Even if caller mistakenly passes firstFrame on extend, guard strips it cleanly
        firstFrame: 'should_be_stripped.png',
        compute: 'dry_run',
        wait: true,
      },
    });
    assert.equal(shot2.structuredContent?.shots?.length, 2);

    const health = await client.callTool({
      name: 'studio_obvpm_project',
      arguments: { action: 'inspect', project: 'film_ep01' },
    });
    assert.equal(health.structuredContent?.canUpscale, true);
    assert.deepEqual(health.structuredContent?.nonMctxClips, []);

    const dryExport = await client.callTool({
      name: 'studio_obvpm_mutate',
      arguments: { op: 'export', project: 'film_ep01', dryRun: true },
    });
    assert.equal(dryExport.structuredContent?.dryRun, true);
    assert.equal(dryExport.structuredContent?.sequence?.length, 2);

    // Free-form Co-Director notes work natively in standalone mode!
    const sup = await client.callTool({
      name: 'studio_film_supervision',
      arguments: { project: 'film_ep01', action: 'add', severity: 'warn', text: 'Check rain reflections' },
    });
    assert.equal(sup.structuredContent?.supervision?.length, 1);
  });

  it('exposes the single unified cold-start capsule and synthesizes all 5 production workflow pillars (including RTX VSR)', async () => {
    const wf = await client.callTool({
      name: 'app_studio_workflows',
      arguments: { action: 'list' },
    });
    assert.equal(wf.structuredContent?.coldStart?.capsules?.length, 1, 'must store exactly ONE unified cold-start capsule');
    assert.equal(wf.structuredContent?.coldStart?.capsules?.[0]?.capsuleId, 'cap_director_studio_unified');
    assert.equal(wf.structuredContent?.models?.length, 7);
    assert.equal(wf.structuredContent?.templates?.length, 7);
    assert.equal(wf.structuredContent?.deployments?.length, 5);

    // Pillar 1B: OBVPM 2× Detail-v1 Direct 2K Upscale
    const upDry = await client.callTool({
      name: 'studio_film_upscale',
      arguments: { project: 'film_ep01', preset: 'upscale_detail_vae_2x_clean', compute: 'dry_run', wait: true },
    });
    assert.equal(upDry.structuredContent?.request?.status, 'succeeded');
    assert.equal(upDry.structuredContent?.request?.result?.nodesCount, 5);

    // Pillar 2: Multi-Ref Master Reframe Image Edit (<Picture 1..3>)
    const editDry = await client.callTool({
      name: 'studio_run_model',
      arguments: {
        modelId: 'minimax-h3-image/edit',
        computePolicy: 'dry_run',
        params: {
          instruction: 'Reframe OTS medium close-up from <Picture 1> with <Picture 2> and <Picture 3>',
          ref_images: ['master_wide.png', 'char_lead.png', 'char_envoy.png'],
          target_aspect_ratio: '16:9',
          megapixels: 4,
        },
        wait: true,
      },
    });
    assert.equal(editDry.structuredContent?.request?.status, 'succeeded');
    assert.equal(editDry.structuredContent?.workflowGraph?.['ref_align_3']?.class_type, 'ResizeImageMaskNode');

    // Pillar 3: VoxCPM2 48kHz Voice Design & Ultimate Clone
    const voxDry = await client.callTool({
      name: 'studio_run_model',
      arguments: {
        modelId: 'voxcpm2/ultimate-clone',
        computePolicy: 'dry_run',
        params: {
          text: '深夜雨声敲窗，电报刚刚译完。',
          clone_mode: 'voice_design',
          control_instruction: '30岁沉稳低沉男中音',
        },
        wait: true,
      },
    });
    assert.equal(voxDry.structuredContent?.request?.status, 'succeeded');
    assert.equal(voxDry.structuredContent?.workflowGraph?.['1']?.class_type, 'VoxCPM2UltimateClone');

    // Pillar 4: ACE-Step 1.5 Turbo Film Score & Song
    const aceDry = await client.callTool({
      name: 'studio_run_model',
      arguments: {
        modelId: 'ace-step/1.5-turbo',
        computePolicy: 'dry_run',
        params: {
          tags: '1913 noir chamber thriller score, solo cello, muted upright piano',
          lyrics: '[instrumental]',
          duration: 30,
          bpm: 84,
        },
        wait: true,
      },
    });
    assert.equal(aceDry.structuredContent?.request?.status, 'succeeded');
    assert.equal(aceDry.structuredContent?.workflowGraph?.['2']?.class_type, 'TextEncodeAceStepAudio1.5');
    assert.equal(aceDry.structuredContent?.workflowGraph?.['7']?.class_type, 'SaveAudioMP3');

    // Pillar 5: Terminal Atomic Upscale — NVIDIA RTX Video Super Resolution (2x ULTRA)
    const vsrDry = await client.callTool({
      name: 'studio_rtx_vsr_upscale',
      arguments: {
        sourceVideo: 'minguo1913_sc01/upscale_2k_00001.mp4',
        resizeType: 'scale by multiplier',
        scale: 2.0,
        quality: 'ULTRA',
        compute: 'dry_run',
        wait: true,
      },
    });
    assert.equal(vsrDry.structuredContent?.request?.status, 'succeeded');
    assert.equal(vsrDry.structuredContent?.engine, 'standalone');
    assert.equal(vsrDry.structuredContent?.workflowGraph?.['1']?.class_type, 'LoadVideo');
    assert.equal(vsrDry.structuredContent?.workflowGraph?.['2']?.class_type, 'GetVideoComponents');
    assert.equal(vsrDry.structuredContent?.workflowGraph?.['3']?.class_type, 'RTXVideoSuperResolution');
    assert.deepEqual(vsrDry.structuredContent?.workflowGraph?.['3']?.inputs?.resize_type, {
      resize_type: 'scale by multiplier',
      scale: 2,
    });
    assert.equal(vsrDry.structuredContent?.workflowGraph?.['3']?.inputs?.quality, 'ULTRA');
    assert.equal(vsrDry.structuredContent?.workflowGraph?.['4']?.class_type, 'CreateVideo');
    assert.equal(vsrDry.structuredContent?.workflowGraph?.['5']?.class_type, 'SaveVideo');
  });
});
