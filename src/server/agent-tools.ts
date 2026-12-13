/**
 * Model-visible `studio_*` MCP tools for Director Studio.
 *
 * All tools operate natively against the standalone Colab-first engine and pluggable
 * local backends (`colab-cloud`, `comfyui-node`, or optional `studio-api`), with zero
 * forced dependency on any external website system.
 *
 * Privileged credential actions (Google OAuth login, raw API keys, destructive account deletion)
 * are intentionally excluded from model-visible tools and remain strictly `visibility: ['app']`.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  backendRegistry,
  sanitizeBackendView,
  type GlobalRoutingPolicy,
} from './backends/backend-registry.js';
import { getConnectionInfo } from './bridge.js';
import { colabEngine } from './colab/colab-engine.js';
import { studioWorkspace } from './workspace/studio-workspace.js';

const LORA_SCHEMA = z.object({
  loraIdOrPath: z.string().min(1),
  strengthModel: z.number().optional(),
  strengthClip: z.number().optional(),
});

const REFPACK_SLOT_SCHEMA = z.union([
  z.string(),
  z.object({
    filename: z.string().min(1),
    role: z.string().optional(),
    enabled: z.boolean().optional(),
  }),
]);

function jsonResult(summary: string, data: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: `${summary}\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data,
  };
}

function errorResult(message: string) {
  return {
    content: [{ type: 'text' as const, text: message }],
    structuredContent: { error: message },
    isError: true,
  };
}

export function registerAgentStudioTools(server: McpServer): void {
  // 1. Pluggable Backends Inspection & Routing
  server.registerTool(
    'studio_backends_manage',
    {
      title: 'Manage Compute Backends & Routing',
      description:
        'List or probe pluggable compute backends (Colab Cloud primary, standard ComfyUI nodes, optional Studio API adapters) and switch routing policy.',
      inputSchema: {
        action: z.enum(['list', 'probe', 'set_routing']).default('list'),
        routingPolicy: z
          .enum(['colab_primary', 'colab_only', 'local_first', 'pinned_backend', 'dry_run'])
          .optional(),
        pinnedBackendId: z.string().nullable().optional(),
      },
    },
    async (args) => {
      try {
        if (args.action === 'set_routing') {
          await backendRegistry.setRouting({
            routingPolicy: args.routingPolicy as GlobalRoutingPolicy | undefined,
            pinnedBackendId: args.pinnedBackendId,
          });
        }
        const reg = await backendRegistry.getState();
        const probed = args.action === 'probe' ? await backendRegistry.probeLocalBackends() : undefined;
        const colabSnap = await colabEngine.getDashboardSnapshot(args.action === 'probe');
        return jsonResult(`Routing policy: ${reg.routingPolicy} (${reg.backends.length} backend(s))`, {
          routingPolicy: reg.routingPolicy,
          pinnedBackendId: reg.pinnedBackendId,
          backends: reg.backends.map(sanitizeBackendView),
          colabActiveRuntimes: colabSnap.runtimes.length,
          colabAccountsCount: colabSnap.accounts.length,
          ...(probed ? { localProbe: probed } : {}),
        });
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  // 2. Account & Cluster Balance
  server.registerTool(
    'studio_account_balance',
    {
      title: 'Colab CCU Balance & Cluster Summary',
      description:
        'Inspect built-in Google Colab multi-account CCU balances, active Colab GPUs, pluggable local backends status, and workspace counts.',
      inputSchema: {},
    },
    async () => {
      try {
        const [conn, colabSnap, localProbe, wf, assets, reqs] = await Promise.all([
          getConnectionInfo(),
          colabEngine.getDashboardSnapshot(false),
          backendRegistry.probeLocalBackends(),
          studioWorkspace.getWorkflowsData(),
          studioWorkspace.listAssetsData(),
          studioWorkspace.listRequests({ limit: 50 }),
        ]);
        const totalCcu = colabSnap.accounts.reduce((s, a) => s + (a.balanceCcu ?? 0), 0);
        return jsonResult(
          `Colab accounts: ${colabSnap.accounts.length} (Total ~${totalCcu.toFixed(1)} CCU, ${colabSnap.runtimes.length} active GPU)`,
          {
            connection: conn,
            colabAccounts: colabSnap.accounts,
            colabTotalBalanceCcu: Number(totalCcu.toFixed(2)),
            activeColabRuntimes: colabSnap.runtimes.length,
            localGpu: localProbe.primaryLocalGpu,
            localBackends: localProbe.perBackend,
            counts: {
              models: wf.models.length,
              templates: wf.templates.length,
              deployments: wf.deployments.length,
              assets: assets.assets.length,
              refpacks: assets.refpacks.length,
              activeRequests: reqs.requests.filter((r) => r.status === 'running' || r.status === 'queued').length,
            },
          },
        );
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  // 3. Compute Status
  server.registerTool(
    'studio_compute_status',
    {
      title: 'Compute Cluster Health',
      description:
        'Read live status of Cloud Colab GPU runtimes (VRAM, Drive mount, ComfyUI :8188 readiness, races) and configured local ComfyUI backends.',
      inputSchema: {
        refresh: z.boolean().optional().describe('Force live CCU & runtime refresh from Google Colab'),
      },
    },
    async (args) => {
      try {
        const [reg, colabSnap, localProbe] = await Promise.all([
          backendRegistry.getState(),
          colabEngine.getDashboardSnapshot(Boolean(args.refresh)),
          backendRegistry.probeLocalBackends(),
        ]);
        return jsonResult(
          `Routing=${reg.routingPolicy} | Colab GPUs=${colabSnap.runtimes.length} | Local Online=${localProbe.primaryLocalGpu.online}`,
          {
            routingPolicy: reg.routingPolicy,
            pinnedBackendId: reg.pinnedBackendId,
            colab: {
              config: colabSnap.config,
              accounts: colabSnap.accounts,
              runtimes: colabSnap.runtimes,
              races: colabSnap.races,
            },
            localGpu: localProbe.primaryLocalGpu,
            localBackends: localProbe.perBackend,
          },
        );
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  // 4. Compute Configure
  server.registerTool(
    'studio_compute_configure',
    {
      title: 'Configure Colab Pool & Cold-Start Capsule',
      description:
        'Configure Colab account routing (auto_highest_ccu / pinned), refresh CCU balances, update account GPU preference, or activate a cold-start capsule.',
      inputSchema: {
        action: z.enum([
          'set_routing_policy',
          'set_active_account',
          'refresh_accounts',
          'update_account',
          'activate_capsule',
        ]),
        routingPolicy: z.enum(['pinned', 'auto_highest_ccu']).optional(),
        accountId: z.string().optional(),
        preferredGpu: z.enum(['G4', 'H100', 'A100_80', 'A100_40', 'A100', 'L4', 'T4']).optional(),
        label: z.string().optional(),
        driveRootPath: z.string().optional(),
        templateId: z.string().optional(),
      },
    },
    async (args) => {
      try {
        if (args.action === 'set_routing_policy' || args.action === 'set_active_account') {
          const cfg = await colabEngine.updateConfig({
            ...(args.routingPolicy ? { routingPolicy: args.routingPolicy } : {}),
            ...(args.accountId !== undefined ? { activeAccountId: args.accountId } : {}),
            ...(args.driveRootPath ? { driveRootPath: args.driveRootPath } : {}),
          });
          return jsonResult('Colab pool configuration updated.', { ok: true, config: cfg });
        }
        if (args.action === 'refresh_accounts') {
          const res = await colabEngine.refreshAccountsCcu(args.accountId);
          return jsonResult(`Refreshed ${res.accounts.length} Colab account(s).`, { ok: true, ...res });
        }
        if (args.action === 'update_account') {
          if (!args.accountId) return errorResult('accountId is required for update_account');
          const acct = await colabEngine.updateAccount(args.accountId, {
            label: args.label,
            preferredGpu: args.preferredGpu,
          });
          return jsonResult(`Updated Colab account ${acct.label}.`, { ok: true, account: acct });
        }
        if (args.action === 'activate_capsule') {
          if (!args.templateId) return errorResult('templateId is required for activate_capsule');
          const activated = await studioWorkspace.activateColdStartCapsule(args.templateId);
          return jsonResult(`Activated cold-start capsule ${args.templateId}.`, { ok: true, ...activated });
        }
        return errorResult(`Unsupported action: ${String(args.action)}`);
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  // 5. Mount / Race / Boot ComfyUI / Free VRAM / Release GPU
  server.registerTool(
    'studio_compute_mount_or_release',
    {
      title: 'Race/Mount Colab GPU, Boot ComfyUI, or Free VRAM',
      description:
        'Start concurrent Colab GPU racing (G4/H100/A100/L4/T4) with automatic Drive mount & ComfyUI :8188 cold-start boot, toggle keep-alive, free VRAM, or release a Colab runtime.',
      inputSchema: {
        action: z.enum([
          'mount_gpu',
          'boot_comfy',
          'mount_drive',
          'keepalive',
          'free_local_vram',
          'free_colab_vram',
          'release_gpu',
          'stop_race',
        ]),
        accountId: z.string().optional(),
        endpoint: z.string().optional(),
        raceId: z.string().optional(),
        backendId: z.string().optional(),
        preferredGpu: z.enum(['G4', 'H100', 'A100', 'L4', 'T4']).optional(),
        specs: z.array(z.string()).optional(),
        count: z.number().int().min(1).max(4).optional(),
        autoMountComfy: z.boolean().optional(),
        keepAliveEnabled: z.boolean().optional(),
        raceTimeoutSec: z.number().int().min(10).max(900).optional(),
        waitSec: z.number().int().min(0).max(300).optional(),
      },
    },
    async (args) => {
      try {
        switch (args.action) {
          case 'mount_gpu': {
            const specs = args.specs?.length
              ? args.specs
              : [args.preferredGpu ? `${args.preferredGpu}` : 'G4'];
            const race = await colabEngine.startRace({
              specs,
              count: args.count ?? 1,
              accountId: args.accountId,
              autoMountComfy: args.autoMountComfy !== false,
              maxDurationSec: args.raceTimeoutSec ?? 300,
              waitForWinMs: (args.waitSec ?? 20) * 1000,
            });
            const sessions = await colabEngine.listSessions();
            return jsonResult(`Race ${race.id}: ${race.status} (${race.message})`, {
              ok: true,
              race,
              runtimes: sessions,
            });
          }
          case 'stop_race': {
            const stopped = await colabEngine.stopRace(args.raceId);
            return jsonResult('Stopped Colab race.', { ok: true, race: stopped });
          }
          case 'mount_drive': {
            const target = args.endpoint || (await colabEngine.pickActiveRuntime(args.accountId))?.endpoint;
            if (!target) return errorResult('当前无运行中的 Colab 实例可挂载 Drive');
            const session = await colabEngine.mountDriveOnRuntime(target);
            return jsonResult(`Drive status on ${target}: ${session.driveStatus}`, { ok: true, session });
          }
          case 'boot_comfy': {
            const target = args.endpoint || (await colabEngine.pickActiveRuntime(args.accountId))?.endpoint;
            if (!target) return errorResult('当前无运行中的 Colab 实例可启动 ComfyUI');
            const session = await colabEngine.bootComfyUiOnRuntime(target, { autoMountDrive: true });
            return jsonResult(`ComfyUI status on ${target}: ${session.comfyStatus}`, { ok: true, session });
          }
          case 'keepalive': {
            const target = args.endpoint || (await colabEngine.pickActiveRuntime(args.accountId))?.endpoint;
            if (!target) return errorResult('未找到目标 Colab 实例');
            const session = await colabEngine.setKeepAlive(target, args.keepAliveEnabled !== false);
            return jsonResult(`Keep-alive=${session.keepAliveEnabled} on ${target}`, { ok: true, session });
          }
          case 'free_colab_vram': {
            const target = args.endpoint || (await colabEngine.pickActiveRuntime(args.accountId))?.endpoint;
            if (!target) return errorResult('未找到运行中的 Colab 实例');
            const res = await colabEngine.callComfyHttpOnRuntime(target, 'POST', '/free', {
              unload_models: true,
              free_memory: true,
            });
            return jsonResult(`Freed Colab ComfyUI VRAM (${res.status}).`, { ok: res.status < 400, status: res.status });
          }
          case 'free_local_vram': {
            const freed = await backendRegistry.freeLocalBackendVram(args.backendId);
            return jsonResult(`Freed local VRAM on: ${freed.freed.join(', ') || 'none'}`, { ok: true, ...freed });
          }
          case 'release_gpu': {
            const target = args.endpoint || (await colabEngine.pickActiveRuntime(args.accountId))?.endpoint;
            if (!target) return errorResult('未指定或未找到活跃的 Colab 实例 endpoint');
            await colabEngine.releaseRuntime(target);
            return jsonResult(`Released Colab runtime ${target}.`, { ok: true, releasedEndpoint: target });
          }
        }
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  // 6. Models Catalog & Inference
  server.registerTool(
    'studio_list_models',
    {
      title: 'List Studio Models',
      description: 'List built-in MiniMax-H3, OBVPM, RefPacks, FLUX, audio, and custom models.',
      inputSchema: {
        modality: z.enum(['all', 'image', 'video', 'audio']).optional(),
        search: z.string().optional(),
      },
    },
    async (args) => {
      const wf = await studioWorkspace.getWorkflowsData();
      let models = wf.models;
      if (args.modality && args.modality !== 'all') {
        models = models.filter((m) => m.category === args.modality);
      }
      if (args.search?.trim()) {
        const q = args.search.trim().toLowerCase();
        models = models.filter(
          (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q) || m.description.toLowerCase().includes(q),
        );
      }
      return jsonResult(`Found ${models.length} model(s).`, { models });
    },
  );

  server.registerTool(
    'studio_get_model',
    {
      title: 'Get Model Contract',
      description: 'Inspect input parameters schema, VRAM requirement, and backing cold-start capsule for a model.',
      inputSchema: {
        modelId: z.string().min(1),
      },
    },
    async (args) => {
      const wf = await studioWorkspace.getWorkflowsData();
      const model = wf.models.find((m) => m.id === args.modelId);
      if (!model) return errorResult(`Model not found: ${args.modelId}`);
      return jsonResult(`Loaded model ${model.id}.`, { model });
    },
  );

  server.registerTool(
    'studio_run_model',
    {
      title: 'Run Model Inference',
      description:
        'Submit image/video/audio model inference to Cloud Colab (default) or a configured local ComfyUI/Studio backend.',
      inputSchema: {
        modelId: z.string().min(1),
        input: z.record(z.unknown()).optional(),
        params: z.record(z.unknown()).optional(),
        loras: z.array(LORA_SCHEMA).optional(),
        refPacks: z.array(REFPACK_SLOT_SCHEMA).optional(),
        sceneFilename: z.string().optional(),
        computePolicy: z.enum(['colab_tier', 'local_only', 'local_first_overflow_colab', 'dry_run']).optional(),
        backendId: z.string().optional(),
        colabAccountId: z.string().optional(),
        keepWarm: z.boolean().optional(),
        wait: z.boolean().optional(),
        timeoutMs: z.number().int().min(5000).max(5400000).optional(),
      },
    },
    async (args) => {
      try {
        const mergedParams = { ...(args.params ?? {}), ...(args.input ?? {}) };
        const wait = args.wait ?? (typeof mergedParams.wait === 'boolean' ? mergedParams.wait : false);
        const { request, workflowGraph } = await studioWorkspace.submitJob({
          product: 'model_api',
          modelId: args.modelId,
          params: mergedParams,
          loras: args.loras,
          refPacks: args.refPacks,
          sceneFilename: args.sceneFilename,
          policy: args.computePolicy,
          backendId: args.backendId,
          colabAccountId: args.colabAccountId,
          keepWarm: args.keepWarm,
          wait,
          timeoutMs: args.timeoutMs,
        });
        return jsonResult(`Request ${request.id} (${request.status}) on ${request.backendLabel || 'router'}`, {
          ok: request.status !== 'failed',
          request,
          ...(request.backendId === 'dry-run' ? { workflowGraph } : {}),
        });
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  server.registerTool(
    'studio_register_model',
    {
      title: 'Register Custom Model',
      description: 'Register a custom model entry in the local workspace catalog.',
      inputSchema: {
        id: z.string().min(1),
        name: z.string().min(1),
        family: z.string().optional(),
        category: z.enum(['image', 'video', 'audio']).optional(),
        vramRequiredGb: z.number().optional(),
        backingTemplateId: z.string().optional(),
        description: z.string().optional(),
      },
    },
    async (args) => {
      const model = await studioWorkspace.registerCustomModel(args);
      return jsonResult(`Registered custom model ${model.id}.`, { ok: true, model });
    },
  );

  server.registerTool(
    'studio_delete_custom_model',
    {
      title: 'Delete Custom Model',
      description: 'Remove a custom model from the local workspace catalog.',
      inputSchema: { modelId: z.string().min(1) },
    },
    async (args) => {
      const deleted = await studioWorkspace.deleteCustomModel(args.modelId);
      return jsonResult(`Deleted=${deleted} (${args.modelId}).`, { ok: deleted });
    },
  );

  // 7. Workflows, Deployments & Capsules
  server.registerTool(
    'studio_list_workflows',
    {
      title: 'List Workflow Templates',
      description: 'List solidified and custom ComfyUI workflow templates.',
      inputSchema: {},
    },
    async () => {
      const wf = await studioWorkspace.getWorkflowsData();
      return jsonResult(`Loaded ${wf.templates.length} workflow templates.`, {
        templates: wf.templates,
        coldStart: wf.coldStart,
      });
    },
  );

  server.registerTool(
    'studio_get_workflow',
    {
      title: 'Get Workflow Template',
      description: 'Inspect a workflow template and its cold-start capsule metadata.',
      inputSchema: { workflowId: z.string().min(1) },
    },
    async (args) => {
      const wf = await studioWorkspace.getWorkflowsData();
      const tpl = wf.templates.find((t) => t.id === args.workflowId);
      if (!tpl) return errorResult(`Workflow not found: ${args.workflowId}`);
      const capsule =
        wf.coldStart.capsules.find((c) => c.capsuleId === tpl.coldStartCapsuleId || c.templateId === tpl.id) ??
        wf.coldStart.capsules[0];
      return jsonResult(`Workflow ${tpl.id}`, { template: tpl, capsule });
    },
  );

  server.registerTool(
    'studio_save_workflow_version',
    {
      title: 'Save Custom Workflow Version',
      description: 'Save or update a custom ComfyUI API workflow JSON template in the local workspace.',
      inputSchema: {
        id: z.string().optional(),
        name: z.string().min(1),
        description: z.string().optional(),
        rawWorkflow: z.record(z.unknown()).optional(),
      },
    },
    async (args) => {
      const saved = await studioWorkspace.saveWorkflowVersion(args);
      return jsonResult(`Saved workflow ${saved.id} (rev ${saved.revision}).`, { ok: true, template: saved });
    },
  );

  server.registerTool(
    'studio_list_deployments',
    {
      title: 'List Serverless Deployments',
      description: 'List active and sleeping workflow/LoRA deployments.',
      inputSchema: {},
    },
    async () => {
      const wf = await studioWorkspace.getWorkflowsData();
      return jsonResult(`Loaded ${wf.deployments.length} deployments.`, { deployments: wf.deployments });
    },
  );

  server.registerTool(
    'studio_create_workflow_deployment',
    {
      title: 'Create Workflow Deployment',
      description: 'Create a reusable deployment binding a model/template to a compute policy.',
      inputSchema: {
        name: z.string().min(1),
        modelId: z.string().min(1),
        computePolicy: z.string().optional(),
        colabGpuTier: z.string().optional(),
        note: z.string().optional(),
      },
    },
    async (args) => {
      const dep = await studioWorkspace.createDeployment(args);
      return jsonResult(`Created deployment ${dep.id}.`, { ok: true, deployment: dep });
    },
  );

  server.registerTool(
    'studio_delete_deployment',
    {
      title: 'Delete Deployment',
      description: 'Delete a deployment from the workspace.',
      inputSchema: { deploymentId: z.string().min(1) },
    },
    async (args) => {
      const ok = await studioWorkspace.deleteDeployment(args.deploymentId);
      return jsonResult(`Deleted deployment ${args.deploymentId}: ${ok}`, { ok });
    },
  );

  server.registerTool(
    'studio_submit_deployment_inference',
    {
      title: 'Invoke Deployment',
      description: 'Run inference on a configured deployment.',
      inputSchema: {
        deploymentId: z.string().min(1),
        inputs: z.record(z.unknown()).optional(),
        backendId: z.string().optional(),
        wait: z.boolean().optional(),
      },
    },
    async (args) => {
      const wf = await studioWorkspace.getWorkflowsData();
      const dep = wf.deployments.find((d) => d.id === args.deploymentId || d.slug === args.deploymentId);
      if (!dep) return errorResult(`Deployment not found: ${args.deploymentId}`);
      const { request } = await studioWorkspace.submitJob({
        product: 'serverless_workflow',
        modelId: dep.modelId,
        templateId: dep.modelId.startsWith('tpl_') ? dep.modelId : undefined,
        params: args.inputs,
        policy: dep.computePolicy,
        backendId: args.backendId,
        wait: args.wait,
      });
      return jsonResult(`Invoked deployment ${dep.id} -> ${request.id}`, { ok: true, request });
    },
  );

  server.registerTool(
    'studio_capsules',
    {
      title: 'Director Capsules & Cold-Start Profiles',
      description:
        'List or invoke standardized production capsules (video.obvpm_shot, video.obvpm_upscale_2k, image.generate, image.master_reframe, audio.voxcpm2_tts, audio.acestep_music).',
      inputSchema: {
        action: z.enum(['list', 'invoke', 'activate_cold_start']).default('list'),
        capsule: z.string().optional(),
        templateId: z.string().optional(),
        inputs: z.record(z.unknown()).optional(),
        backendId: z.string().optional(),
        wait: z.boolean().optional(),
      },
    },
    async (args) => {
      const wf = await studioWorkspace.getWorkflowsData();
      if (args.action === 'list') {
        return jsonResult(`Capsules: ${wf.capsules.length}, Cold-Start: ${wf.coldStart.capsules.length}`, {
          capsules: wf.capsules,
          coldStart: wf.coldStart,
        });
      }
      if (args.action === 'activate_cold_start') {
        const id = args.templateId || args.capsule;
        if (!id) return errorResult('templateId is required');
        const res = await studioWorkspace.activateColdStartCapsule(id);
        return jsonResult(`Activated cold-start ${id}`, { ok: true, ...res });
      }
      const cap = wf.capsules.find((c) => c.id === args.capsule);
      if (!cap) return errorResult(`Capsule not found: ${String(args.capsule)}`);
      const { request } = await studioWorkspace.submitJob({
        product: 'capsule',
        modelId: cap.backingTarget,
        params: { ...cap.defaults, ...(args.inputs ?? {}) },
        backendId: args.backendId,
        wait: args.wait,
      });
      return jsonResult(`Capsule ${cap.id} -> ${request.id}`, { ok: true, request });
    },
  );

  // 8. Requests Queue
  server.registerTool(
    'studio_requests_list',
    {
      title: 'List Render Requests',
      description: 'Query recent and active render requests across all backends.',
      inputSchema: {
        status: z.string().optional(),
        product: z.string().optional(),
        search: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args) => {
      const data = await studioWorkspace.listRequests(args);
      return jsonResult(`Loaded ${data.requests.length} request(s).`, data);
    },
  );

  server.registerTool(
    'studio_get_request_status',
    {
      title: 'Get Request Status',
      description: 'Check progress, status, and routed backend for a request ID.',
      inputSchema: { requestId: z.string().min(1) },
    },
    async (args) => {
      const req = await studioWorkspace.getRequest(args.requestId);
      if (!req) return errorResult(`Request not found: ${args.requestId}`);
      return jsonResult(`${req.id}: ${req.status} (${req.progress}%)`, { request: req });
    },
  );

  server.registerTool(
    'studio_get_request_result_or_cancel',
    {
      title: 'Get Request Result or Cancel',
      description: 'Retrieve output artifacts for a finished request or cancel an in-flight request.',
      inputSchema: {
        requestId: z.string().min(1),
        action: z.enum(['result', 'cancel']).default('result'),
      },
    },
    async (args) => {
      if (args.action === 'cancel') {
        const cancelled = await studioWorkspace.cancelRequest(args.requestId);
        if (!cancelled) return errorResult(`Request not found: ${args.requestId}`);
        return jsonResult(`Cancelled ${cancelled.id}`, { ok: true, request: cancelled });
      }
      const req = await studioWorkspace.getRequest(args.requestId);
      if (!req) return errorResult(`Request not found: ${args.requestId}`);
      return jsonResult(`${req.id}: ${req.status}`, { ok: req.status === 'succeeded', request: req });
    },
  );

  // 9. Assets, LoRAs & RefPacks
  server.registerTool(
    'studio_assets_manage',
    {
      title: 'Manage Workspace Assets',
      description: 'List, register/upload, update, or delete local workspace media assets.',
      inputSchema: {
        action: z.enum(['list', 'upload', 'update', 'delete']).default('list'),
        id: z.string().optional(),
        name: z.string().optional(),
        kind: z.string().optional(),
        path: z.string().optional(),
        url: z.string().optional(),
        base64: z.string().optional(),
        mimeType: z.string().optional(),
        tags: z.array(z.string()).optional(),
        search: z.string().optional(),
      },
    },
    async (args) => {
      try {
        if (args.action === 'list') {
          const data = await studioWorkspace.listAssetsData({ kind: args.kind, search: args.search });
          return jsonResult(`Assets: ${data.assets.length}`, { assets: data.assets, storage: data.storage });
        }
        if (args.action === 'upload') {
          const asset = await studioWorkspace.uploadAsset(args);
          return jsonResult(`Registered asset ${asset.id} (${asset.name}).`, { ok: true, asset });
        }
        if (args.action === 'update') {
          if (!args.id) return errorResult('id is required for update');
          const asset = await studioWorkspace.updateAsset(args.id, { name: args.name, tags: args.tags });
          return jsonResult(`Updated asset ${asset.id}.`, { ok: true, asset });
        }
        if (!args.id) return errorResult('id is required for delete');
        await studioWorkspace.deleteAsset(args.id);
        return jsonResult(`Deleted asset ${args.id}.`, { ok: true });
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  server.registerTool(
    'studio_list_lora_assets',
    {
      title: 'List LoRA Weights',
      description: 'List available .safetensors LoRA weights.',
      inputSchema: {},
    },
    async () => {
      const data = await studioWorkspace.listAssetsData();
      return jsonResult(`LoRAs: ${data.loras.length}`, { loraAssets: data.loras });
    },
  );

  server.registerTool(
    'studio_scan_or_update_lora_asset',
    {
      title: 'Scan or Register LoRA Asset',
      description: 'Scan a local directory for .safetensors LoRAs or register a LoRA filename.',
      inputSchema: {
        scanDir: z.string().optional(),
        filename: z.string().optional(),
        name: z.string().optional(),
        baseModel: z.string().optional(),
        triggerWords: z.array(z.string()).optional(),
      },
    },
    async (args) => {
      const loras = await studioWorkspace.scanOrUpdateLoras({
        scanDir: args.scanDir,
        ...(args.filename
          ? {
              addLora: {
                filename: args.filename,
                name: args.name,
                baseModel: args.baseModel,
                triggerWords: args.triggerWords,
              },
            }
          : {}),
      });
      return jsonResult(`Total LoRAs: ${loras.length}`, { ok: true, loraAssets: loras });
    },
  );

  server.registerTool(
    'studio_refpacks',
    {
      title: 'Manage RefPacks (.safetensors & Scene Bundles)',
      description:
        'List, encode, inspect (including single-voice audio isolation check), assemble .references.safetensors scene packs, or generate with RefPacks.',
      inputSchema: {
        action: z
          .enum(['list', 'encode', 'create', 'inspect', 'save_scene', 'delete', 'delete_scene', 'generate', 'profile', 'review'])
          .default('list'),
        filename: z.string().optional(),
        sceneFilename: z.string().optional(),
        name: z.string().optional(),
        role: z.string().optional(),
        mediaKind: z.enum(['image', 'audio', 'video']).optional(),
        character: z.string().optional(),
        state: z.string().optional(),
        sourcePath: z.string().optional(),
        sourcePaths: z.array(z.string()).optional(),
        encodeOnGpu: z.boolean().optional(),
        referenceMegapixels: z.number().optional(),
        backendId: z.string().optional(),
        colabAccountId: z.string().optional(),
        assetIds: z.array(z.string()).optional(),
        slots: z.array(REFPACK_SLOT_SCHEMA).optional(),
        prompt: z.string().optional(),
        anchorPrompt: z.string().optional(),
        mode: z.enum(['image', 'video']).optional(),
        computePolicy: z.string().optional(),
        wait: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const res = await studioWorkspace.manageRefPacks(args as unknown as Record<string, unknown>);
        return jsonResult(`RefPacks ${args.action} ok.`, res);
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  // 10. OBVPM & Multi-Shot Film / Vlog Pipeline
  server.registerTool(
    'studio_obvpm_project',
    {
      title: 'OBVPM Project Management & Latent Health Inspect',
      description:
        'List, create, delete, or inspect OBVPM projects (verifying nonMctxClips: [] and canUpscale readiness).',
      inputSchema: {
        action: z.enum(['list', 'inspect', 'create', 'delete']).default('inspect'),
        project: z.string().optional(),
        baseFolder: z.string().optional(),
        timelineName: z.string().optional(),
        title: z.string().optional(),
      },
    },
    async (args) => {
      const projectId = args.project || args.baseFolder;
      if (args.action === 'list') {
        const tl = await studioWorkspace.getTimelineData(projectId, args.timelineName);
        return jsonResult(`Projects: ${tl.projects.length}`, tl);
      }
      if (args.action === 'create' || args.action === 'delete') {
        if (!projectId) return errorResult('project / baseFolder is required');
        const res = await studioWorkspace.createOrDeleteObvpmProject({
          action: args.action,
          projectId,
          title: args.title,
        });
        return jsonResult(`Project ${args.action}: ${projectId}`, res);
      }
      const report = await studioWorkspace.inspectObvpmProject(projectId, args.timelineName);
      return jsonResult(
        `Inspect ${String(report.projectId)}: shots=${String(report.shotsCount)}, canUpscale=${String(report.canUpscale)}`,
        report,
      );
    },
  );

  server.registerTool(
    'studio_obvpm_mutate',
    {
      title: 'OBVPM Non-Destructive AST Timeline Mutation',
      description:
        'Perform non-destructive AST timeline operations: split_clip, trim_clip, cut_left, cut_right, uncut_clip, prepare_dialogue_retake, swap_take, set_seam_overrides, duplicate_timeline, switch_timeline, or export.',
      inputSchema: {
        op: z.enum([
          'split_clip',
          'trim_clip',
          'cut_left',
          'cut_right',
          'uncut_clip',
          'prepare_dialogue_retake',
          'swap_take',
          'set_seam_overrides',
          'duplicate_timeline',
          'switch_timeline',
          'export',
        ]),
        project: z.string().optional(),
        clipIndex: z.number().int().min(0).optional(),
        shotId: z.string().optional(),
        newClipPath: z.string().optional(),
        durationSec: z.number().optional(),
        targetBranch: z.string().optional(),
        overrides: z.record(z.unknown()).optional(),
        dryRun: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const res = await studioWorkspace.mutateObvpmTimeline(args as unknown as Record<string, unknown>);
        return jsonResult(`OBVPM mutate (${args.op}) completed.`, res);
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  server.registerTool(
    'studio_obvpm_produce',
    {
      title: 'OBVPM Shot / 1-3-5 Anti-Degradation / 2K Upscale Producer',
      description:
        'Execute OBVPM production recipes: single shot, 1-3-5 odd_roots_even_bridges anti_degradation_plan, or full-sequence 3D joint 2K upscale.',
      inputSchema: {
        recipe: z.enum(['shot', 'anti_degradation_plan', 'upscale']).default('shot'),
        project: z.string().optional(),
        mode: z.enum(['new', 'extend', 'prepend', 'bridge', 'loop']).optional(),
        method: z.string().optional(),
        prompt: z.string().optional(),
        durationSeconds: z.number().optional(),
        beats: z.array(z.record(z.unknown())).optional(),
        anchorSeed: z.number().int().optional(),
        executeWave1: z.boolean().optional(),
        preset: z.string().optional(),
        refPacks: z.array(REFPACK_SLOT_SCHEMA).optional(),
        sceneFilename: z.string().optional(),
        computePolicy: z.enum(['colab_tier', 'local_only', 'dry_run']).optional(),
        backendId: z.string().optional(),
        keepWarm: z.boolean().optional(),
        autoAcceptToTimeline: z.boolean().optional(),
        wait: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const res = await studioWorkspace.produceObvpm(args as unknown as Record<string, unknown>);
        return jsonResult(`OBVPM produce (${args.recipe}) submitted.`, res);
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  server.registerTool(
    'studio_film_state',
    {
      title: 'Get Film Timeline State',
      description: 'Read current shots, durations, continuity flags, and supervision notes for a film project.',
      inputSchema: {
        project: z.string().optional(),
        branch: z.string().optional(),
      },
    },
    async (args) => {
      const data = await studioWorkspace.getTimelineData(args.project, args.branch);
      return jsonResult(`Project ${data.activeProjectId} (${data.shots.length} shots)`, data);
    },
  );

  server.registerTool(
    'studio_film_ref_sheet',
    {
      title: 'Build High-Res Reference Sheet (>= 4 MP)',
      description: 'Generate or compose a >= 4 MP multi-angle reference sheet asset for a project.',
      inputSchema: {
        project: z.string().optional(),
        name: z.string().optional(),
        assetIds: z.array(z.string()).optional(),
        prompt: z.string().optional(),
        aspect: z.string().optional(),
        layout: z.enum(['row', 'grid']).optional(),
        maxMegapixels: z.number().min(4).max(34).optional(),
        backendId: z.string().optional(),
        wait: z.boolean().optional(),
      },
    },
    async (args) => {
      const { request } = await studioWorkspace.submitJob({
        product: 'ref_sheet',
        modelId: 'minimax-h3-image/edit',
        params: {
          instruction:
            args.prompt ||
            `Compose clean ${args.layout || 'row'} multi-angle reference sheet preserving exact character/object identity.`,
          target_aspect_ratio: args.aspect || '16:9',
          megapixels: Math.max(4, args.maxMegapixels ?? 4),
          assetIds: args.assetIds,
        },
        backendId: args.backendId,
        wait: args.wait,
        outputPrefix: `${args.project || 'ref'}/${args.name || 'sheet'}`,
      });
      return jsonResult(`Ref sheet job ${request.id}`, { ok: true, request });
    },
  );

  server.registerTool(
    'studio_film_generate_clip',
    {
      title: 'Generate Multi-Shot Film Clip (OBVPM)',
      description:
        'Generate a root, extend, prepend, bridge, or loop film shot with .mctx/.cond latent continuity and RefPacks.',
      inputSchema: {
        project: z.string().optional(),
        branch: z.string().optional(),
        mode: z.enum(['new', 'extend', 'prepend', 'bridge', 'loop']).default('new'),
        prompt: z.string().min(1),
        negativePrompt: z.string().optional(),
        dialogue: z.string().optional(),
        durationSec: z.number().optional(),
        fromClipIndex: z.number().int().optional(),
        toClipIndex: z.number().int().optional(),
        firstFrame: z.string().optional(),
        lastFrame: z.string().optional(),
        preset: z.string().optional(),
        steps: z.number().int().optional(),
        seed: z.number().int().optional(),
        pinWindow: z.string().optional(),
        width: z.number().int().optional(),
        height: z.number().int().optional(),
        refPacks: z.array(REFPACK_SLOT_SCHEMA).optional(),
        sceneFilename: z.string().optional(),
        loras: z.array(LORA_SCHEMA).optional(),
        silentPerformance: z.boolean().optional(),
        silentSubjects: z.array(z.string()).optional(),
        compute: z.enum(['colab_tier', 'local_only', 'dry_run']).optional(),
        backendId: z.string().optional(),
        colabAccountId: z.string().optional(),
        keepWarm: z.boolean().optional(),
        autoAppend: z.boolean().optional(),
        wait: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const res = await studioWorkspace.generateFilmClip({
          projectId: args.project,
          branch: args.branch,
          mode: args.mode,
          prompt: args.prompt,
          negativePrompt: args.negativePrompt,
          dialogue: args.dialogue,
          durationSec: args.durationSec,
          fromClipIndex: args.fromClipIndex,
          toClipIndex: args.toClipIndex,
          firstFrame: args.firstFrame,
          lastFrame: args.lastFrame,
          preset: args.preset,
          steps: args.steps,
          seed: args.seed,
          pinWindow: args.pinWindow,
          width: args.width,
          height: args.height,
          refPacks: args.refPacks,
          sceneFilename: args.sceneFilename,
          loras: args.loras,
          policy: args.compute,
          backendId: args.backendId,
          colabAccountId: args.colabAccountId,
          keepWarm: args.keepWarm,
          autoAppend: args.autoAppend,
          wait: args.wait,
        });
        return jsonResult(`Generated film clip (${args.mode}) in ${String(res.activeProjectId)}`, res);
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  server.registerTool(
    'studio_film_edit_timeline',
    {
      title: 'Edit Film Timeline',
      description: 'Perform cut_out_for_retake, swap, or branch on a film timeline.',
      inputSchema: {
        project: z.string().optional(),
        action: z.enum(['cut_out_for_retake', 'swap', 'branch']),
        clipIndex: z.number().int().optional(),
        shotId: z.string().optional(),
        newClipPath: z.string().optional(),
        targetBranch: z.string().optional(),
      },
    },
    async (args) => {
      const res = await studioWorkspace.mutateObvpmTimeline(args as unknown as Record<string, unknown>);
      return jsonResult(`Timeline edited (${args.action}).`, res);
    },
  );

  server.registerTool(
    'studio_film_upscale',
    {
      title: '3D Joint Latent 2K Upscale (+ Optional Stage 3 RTX VSR)',
      description:
        'Run Stage 2 2K joint latent upscale (default: upscale_detail_vae_2x_clean, 10-bit BT.709) with optional Stage 3 standalone NVIDIA RTX VSR 2x ULTRA / HIGHBITRATE_ULTRA.',
      inputSchema: {
        project: z.string().optional(),
        shotId: z.string().optional(),
        preset: z
          .enum([
            'upscale_detail_vae_2x_clean',
            'upscale_refine_10step',
            'upscale_cinema_2k_fast',
            'upscale_selflift_v2_2k',
          ])
          .default('upscale_detail_vae_2x_clean'),
        denoise: z.number().min(0).max(1).default(0.2),
        steps: z.number().int().min(1).max(30).optional(),
        rtxVsrPostprocess: z.boolean().default(false),
        rtxVsrScale: z.number().min(1).max(4).default(2.0),
        rtxVsrQuality: z
          .enum(['ULTRA', 'HIGHBITRATE_ULTRA', 'HIGH', 'MEDIUM', 'DENOISE_ULTRA', 'DEBLUR_ULTRA'])
          .default('HIGHBITRATE_ULTRA'),
        relayVsrPostprocess: z.boolean().default(false),
        true2kMode: z.enum(['true2k_direct', 'true2k_tiled_vsr']).default('true2k_direct'),
        deliveryPreset: z
          .enum([
            'yt_1080p_hevc',
            'yt_2k_hevc',
            'yt_2k_flagship_hevc',
            'yt_4k_hevc',
            'yt_4k_flagship_hevc',
            'yt_1080p_h264',
            'yt_2k_h264',
          ])
          .optional(),
        compute: z.enum(['colab_tier', 'local_only', 'dry_run']).default('colab_tier'),
        backendId: z.string().optional(),
        colabAccountId: z.string().optional(),
        keepWarm: z.boolean().default(true),
        wait: z.boolean().optional(),
      },
    },
    async (args) => {
      const res = await studioWorkspace.upscaleFilm({
        projectId: args.project,
        shotId: args.shotId,
        preset: args.preset,
        denoise: args.denoise,
        steps: args.steps,
        rtxVsrPostprocess: args.rtxVsrPostprocess,
        rtxVsrScale: args.rtxVsrScale,
        rtxVsrQuality: args.rtxVsrQuality,
        relayVsrPostprocess: args.relayVsrPostprocess,
        true2kMode: args.true2kMode,
        deliveryPreset: args.deliveryPreset,
        policy: args.compute,
        backendId: args.backendId,
        colabAccountId: args.colabAccountId,
        keepWarm: args.keepWarm,
        wait: args.wait,
      });
      return jsonResult(`Submitted 2K upscale (${args.preset}).`, res);
    },
  );

  server.registerTool(
    'studio_rtx_vsr_upscale',
    {
      title: 'NVIDIA RTX VSR Terminal Atomic Video Upscale (2x ULTRA / 4K)',
      description:
        'Terminal Stage 3 atomic video super-resolution via NVIDIA RTX Video Super Resolution (nvidia-vfx 0.2.0.0). Runs standalone streaming nvvfx.VideoSuperRes + hardware NVENC + lossless audio passthrough by default (no ComfyUI RAM bottleneck), or via ComfyUI 5-node RTXVideoSuperResolution graph.',
      inputSchema: {
        sourceVideo: z.string().optional(),
        sourceRequestId: z.string().optional(),
        assetId: z.string().optional(),
        project: z.string().optional(),
        resizeType: z.enum(['scale by multiplier', 'target dimensions']).default('scale by multiplier'),
        scale: z.number().min(1).max(4).default(2.0),
        width: z.number().int().min(64).max(8192).optional(),
        height: z.number().int().min(64).max(8192).optional(),
        quality: z
          .enum(['ULTRA', 'HIGHBITRATE_ULTRA', 'HIGH', 'MEDIUM', 'LOW', 'DENOISE_ULTRA', 'DEBLUR_ULTRA'])
          .default('ULTRA'),
        strength: z.number().min(0).max(1).default(1.0),
        imageEncoding: z.enum(['8-bit RGB', '10-bit RGB (RGB10A2)']).default('8-bit RGB'),
        engine: z.enum(['standalone', 'comfyui']).default('standalone'),
        codec: z.enum(['hevc_10bit', 'h264']).default('hevc_10bit'),
        crf: z.number().int().min(0).max(40).default(14),
        compute: z.enum(['colab_tier', 'local_only', 'dry_run']).default('colab_tier'),
        backendId: z.string().optional(),
        colabAccountId: z.string().optional(),
        keepWarm: z.boolean().default(true),
        wait: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const res = await studioWorkspace.upscaleVideoRtxVsr({
          sourceVideo: args.sourceVideo,
          sourceRequestId: args.sourceRequestId,
          assetId: args.assetId,
          projectId: args.project,
          resizeType: args.resizeType,
          scale: args.scale,
          width: args.width,
          height: args.height,
          quality: args.quality,
          strength: args.strength,
          imageEncoding: args.imageEncoding,
          engine: args.engine,
          codec: args.codec,
          crf: args.crf,
          policy: args.compute,
          backendId: args.backendId,
          colabAccountId: args.colabAccountId,
          keepWarm: args.keepWarm,
          wait: args.wait ?? true,
        });
        return jsonResult(
          `RTX VSR (${args.quality} · ${args.resizeType === 'scale by multiplier' ? `${args.scale}x` : `${args.width}x${args.height}`}) submitted.`,
          res,
        );
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  server.registerTool(
    'studio_film_supervision',
    {
      title: 'Co-Director Supervision & Notes',
      description: 'Read or update Co-Director supervision state and review notes for a project.',
      inputSchema: {
        project: z.string().optional(),
        action: z
          .enum([
            'get',
            'add',
            'resolve',
            'set_workflow_mode',
            'generate_style_audition',
            'approve_demo_to_timeline',
            'extend_next_segment',
            'retake_current_segment',
            'request_segment_revision',
            'approve_current_segment',
            'trigger_2k_upscale',
          ])
          .default('get'),
        shotId: z.string().optional(),
        noteId: z.string().optional(),
        severity: z.enum(['note', 'warn', 'blocker']).optional(),
        text: z.string().optional(),
      },
    },
    async (args) => {
      const res = await studioWorkspace.mutateSupervision(args as unknown as Record<string, unknown>);
      return jsonResult(`Supervision (${args.action}) ok.`, res);
    },
  );

  server.registerTool(
    'studio_film_render',
    {
      title: 'Render Final 10-bit BT.709 Master Delivery',
      description:
        'Assemble and encode timeline shots using 10-bit HEVC BT.709 Capped-CRF YouTube presets (-14 LUFS VO / -16 LUFS mix).',
      inputSchema: {
        project: z.string().optional(),
        deliveryPreset: z
          .enum([
            'yt_1080p_hevc',
            'yt_2k_hevc',
            'yt_2k_flagship_hevc',
            'yt_4k_hevc',
            'yt_4k_flagship_hevc',
          ])
          .default('yt_2k_flagship_hevc'),
        targetLufs: z.number().default(-16),
      },
    },
    async (args) => {
      const res = await studioWorkspace.renderFinalFilm({
        projectId: args.project,
        deliveryPreset: args.deliveryPreset,
        targetLufs: args.targetLufs,
      });
      return jsonResult(`Rendered project ${String(res.projectId)} (${args.deliveryPreset}).`, res);
    },
  );

  server.registerTool(
    'studio_vlog_pipeline',
    {
      title: 'Continuous One-Take Vlog Pipeline',
      description: 'Generate or continue a 22-frame overlap one-take walk-and-talk Vlog sequence.',
      inputSchema: {
        project: z.string().optional(),
        prompt: z.string().min(1),
        durationSec: z.number().default(8),
        aspect: z.enum(['9:16', '16:9']).default('9:16'),
        backendId: z.string().optional(),
        wait: z.boolean().optional(),
      },
    },
    async (args) => {
      const { request } = await studioWorkspace.submitJob({
        product: 'vlog',
        modelId: 'workflow/vlog-onetake-dualres-2x',
        params: {
          project: args.project || 'vlog_main',
          prompt: args.prompt,
          durationSeconds: args.durationSec,
          aspect: args.aspect,
        },
        policy: 'colab_tier',
        backendId: args.backendId,
        wait: args.wait,
      });
      return jsonResult(`Submitted Vlog segment -> ${request.id}`, { ok: true, request });
    },
  );
}
