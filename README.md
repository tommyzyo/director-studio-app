# Director Studio App

[中文文档](./README.zh-CN.md) · [Live GitHub Pages Demo](https://tommyzyo.github.io/director-studio-app/)

**Director Studio App** is a **standalone, Cloud-Colab-primary Antigravity MCP App & `studio_*` Agent Toolset** (plus **Standalone Web Cockpit**) for AI multi-shot filmmaking and commercial visual production.

It runs **100% independently of any external website system**:
- **Built-in Google Colab Account Pool & Concurrent GPU Racer**: Native OAuth2 PKCE login, token import, CCU balance polling, TFE 60s Keep-Alive, Google Drive auto-mount, and ComfyUI (`:8188`) cold-start capsule booting (`G4 96G`, `H100 80G`, `A100 80G`, `A100 40G`, `L4 24G`, `T4 16G`).
- **Pluggable Local Backends Registry**: Dynamically plug in any standard ComfyUI workstation (`http://127.0.0.1:8188`, LAN GPU node, or on-demand SSH port-forward tunnel) with zero website wrapper required, plus an optional Studio API compatibility adapter.
- **Unified TypeScript MCP Server**: Bundles both the interactive MCP App UI (`director_open_studio` + strict `visibility: ["app"]` tools) and **36 model-visible `studio_*` production tools** (OBVPM non-destructive latent timelines, Character/Scene RefPacks, MiniMax-H3 / FLUX / RelayVSR workflows, and 10-bit BT.709 delivery).

---

## Architecture

```text
+---------------------------------------------------------------------------------+
| 1. Antigravity MCP App Cockpit & Unified TypeScript MCP Server (dist/server.mjs)|
|    - UI Entrypoint: director_open_studio (aux_pane & global full-page views)    |
|    - 36 Model-Visible Agent Tools: studio_* (Compute, Models, RefPacks, OBVPM)  |
|    - 10 Strict UI-Only Tools (visibility: ["app"] — OAuth, Secrets, UI CRUD)    |
|    - Standalone Local Workspace (${PLUGIN_DATA}/workspace/ & colab/)            |
+---------------------------------------------------------------------------------+
                  |                                    |
     Default: colab_primary               Pluggable Local Backends (Optional)
                  v                                    v
+-----------------------------------+   +-----------------------------------------+
| 2. Built-in Cloud Colab Engine    |   | 3. Pluggable Local Compute Providers    |
|    - Multi-account OAuth2 (PKCE)  |   |    - comfyui-node: Direct HTTP/SSH to   |
|    - Sub-second Multi-GPU Racer   |   |      any standard ComfyUI (:8188) host  |
|    - Drive Mount & Capsule Boot   |   |    - studio-api: Optional SSH / HTTPS   |
|    - Direct ComfyUI (:8188) Relay |   |      Director Studio Server Adapter     |
+-----------------------------------+   +-----------------------------------------+
```

Plus a zero-install **GitHub Pages Demo Sandbox** at **`https://tommyzyo.github.io/director-studio-app/`**.

---

## Core Modules

| Module | Capabilities |
| --- | --- |
| **Compute & Colab Pool** | Built-in Google Colab OAuth2 PKCE account manager & local token importer, concurrent multi-GPU racer (`G4 96G`, `H100 80G`, `A100 80G`, `A100 40G`, `L4 24G`, `T4 16G`), Drive auto-mount, ComfyUI (`:8188`) cold-start capsule booter, TFE Keep-Alive, and pluggable local backend VRAM telemetry (`/free`) |
| **Requests Queue** | Persistent render request queue with backend provenance (`colab-cloud` / local ComfyUI node), progress tracking, cancellation, and **Send to Agent** handoff |
| **Assets & RefPacks** | Local & cloud media library, Character/Scene/Audio RefPacks (`.safetensors` & `.references.safetensors` with single-voice audio isolation inspection), LoRA scanner, and CSP-safe inline media previews |
| **OBVPM Timeline** | OBVPM / Film / Vlog storyboard shots (`.mctx` / `.cond` latent continuity, `1-3-5` anti-degradation planning, non-destructive AST retakes/splits/swaps/branches), Co-Director Supervision notes, 3D joint 2K upscale, and 10-bit HEVC BT.709 Capped-CRF final rendering |
| **Models & Workflows** | MiniMax-H3 (T2I, Edit, FL2VA, Ref2VA, Hybrid B25-49 SelfLift 2X, V8d, OBVPM), P-H3 8K, FLUX.1, RelayVSR, workflow templates, serverless deployments, and cold-start capsules |
| **Settings & Backends** | Global routing policy (`colab_primary`, `colab_only`, `local_first`, `pinned_backend`, `dry_run`), pluggable local ComfyUI / Studio backend registry CRUD & connectivity probing, and Colab Drive capsule paths |

---

## Quick Start

### 1. Build & Install the Standalone Antigravity Plugin

Requires **Node.js >= 22**.

```bash
git clone https://github.com/tommyzyo/director-studio-app.git
cd director-studio-app
npm install
npm run build
node scripts/install-plugin.mjs --reset-env --copy-deps
```

Once installed into `~/.gemini/config/plugins/director-studio-app`:
1. Reload plugins/MCP in Antigravity and open **Director Studio** (`Compute` tab).
2. Click **Add Colab Account (OAuth)** (or **Import Local Tokens**) to connect your Google Colab account(s) and launch a `G4` / `A100` race directly.
3. *(Optional)* Open **Settings -> Registered Compute Backends -> Add Local Backend** to plug in any local or LAN ComfyUI (`:8188`) workstation.

#### Optional Installer Flags

| Flag | Target Env Variable | Description |
| --- | --- | --- |
| `--target <dir>` | — | Custom install directory (default: `~/.gemini/config/plugins/director-studio-app`) |
| `--copy-deps` / `--no-copy-deps` | — | Copy production `node_modules` into the installed plugin (default: enabled) |
| `--keep-env` / `--reset-env` | — | Preserve or reset env vars in installed `mcp_config.json` |
| `--comfy-url <val>` | `COMFYUI_BASE_URL` | Optional pre-seeded local ComfyUI HTTP endpoint (e.g. `http://127.0.0.1:8188`) |
| `--comfy-api-key <val>` | `COMFYUI_API_KEY` | Optional Bearer token for local ComfyUI endpoint |
| `--ssh-target <val>` | `DIRECTOR_SSH_TARGET` | Optional SSH host alias for legacy Studio Server adapter |
| `--studio-url <val>` | `STUDIO_BASE_URL` | Optional HTTPS URL for Studio Server adapter |
| `--studio-api-key <val>` | `STUDIO_API_KEY` | Optional Bearer API key for Studio Server adapter |

---

## Development & Verification

```bash
# Typecheck UI + Server
npm run typecheck

# Build single-file MCP App UI + Node ESM server
npm run build

# Build standalone GitHub Pages bundle (dist/web/)
npm run build:web

# Run security & static gates
npm run test:gates

# Run full integration test suite
npm test
```

---

## Security

- **Strict Dual-Visibility Boundary:** Privileged actions (Google OAuth login, token import, account deletion, and backend credential edits) carry `visibility: ["app"]` and are never exposed to LLM tool context.
- **Zero Hardcoded Infrastructure or Secrets:** All credentials are stored locally with `0600` permissions under `${PLUGIN_DATA}` and automatically scrubbed from logs and errors.
- **Strict MCP App CSP & Safe DOM:** Media previews are proxied server-side as `<= 1.5 MiB` `data:` URLs; React declarative rendering only (`0` `innerHTML` / `dangerouslySetInnerHTML`).

---

## License

MIT
