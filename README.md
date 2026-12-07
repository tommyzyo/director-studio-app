# Director Studio App

[中文文档](./README.zh-CN.md) · [Live GitHub Pages Demo](https://tommyzyo.github.io/director-studio-app/)

**Director Studio App** is a unified **Antigravity Native MCP App** and **Standalone Web Cockpit** for [Director Studio](https://github.com/tommyzyo/director-studio-app): hybrid Local/Colab GPU racing, live render request queues, workspace assets & Character RefPacks, OBVPM / Film / Vlog timeline review, and serverless workflows.

---

## 3-Tier Architecture

Director Studio App separates presentation, agent integration, and GPU execution into three clean layers:

```text
+-----------------------------------------------------------------------------+
| Tier 1: GitHub Pages Live Experience & Static Frontend                      |
|   https://tommyzyo.github.io/director-studio-app/                           |
|   - Instant Online Demo Sandbox (zero setup, interactive in-memory state)   |
|   - Live HTTPS Bearer mode: connect browser directly to any Studio server   |
+-----------------------------------------------------------------------------+
                                      |
                                      | HTTPS + Bearer API Key
                                      v
+-----------------------------------------------------------------------------+
| Tier 2: Antigravity Native MCP App Plugin (dist/server.mjs + dist/ui)       |
|   - Side-pane (aux_pane) & left-sidebar full-page (global) cockpit          |
|   - Zero-login local bridge via SSH Ed25519 or HTTPS Bearer                 |
|   - Bidirectional Agent <-> UI handoff (director_open_studio,               |
|     sendMessage, updateModelContext, CSP-safe media preview proxy)          |
+-----------------------------------------------------------------------------+
                                      |
                                      | SSH Agent CLI  OR  HTTPS /api/studio/v1
                                      v
+-----------------------------------------------------------------------------+
| Tier 3: Self-Hosted / Compute Node Director Studio Backend                  |
|   - Live GPU & test execution server (local VRAM + Colab GPU racer)         |
|   - Renders, RefPacks, LoRA scanning, OBVPM/Film timeline, serverless runs  |
+-----------------------------------------------------------------------------+
```

### Tier 1 — GitHub Pages Live Experience & Static Frontend
- Hosted at **`https://tommyzyo.github.io/director-studio-app/`**.
- Launches immediately in **Online Demo Sandbox** mode so anyone can explore GPU racing, VRAM management, request inspection, RefPacks, timeline supervision, and workflow templates without a backend.
- Switch to **Live HTTPS Bearer** mode in **Settings** by entering your Director Studio server base URL (e.g. `https://studio.example.com`) and your Bearer API Key (`Authorization: Bearer <your-api-key>`).

### Tier 2 — Antigravity Native MCP App Plugin
- Runs inside Antigravity via `@modelcontextprotocol/ext-apps` as a single self-contained HTML bundle (`ui://director-studio/app.html`) backed by a Node.js ESM MCP stdio server (`dist/server.mjs`).
- Exposes one model-visible entrypoint tool — `director_open_studio({ tab, focusId })` — with both `aux_pane` (side pane) and `global` (sidebar full-page) entrypoints, plus `app_studio_*` UI-only tools (`visibility: ["app"]`).
- Supports zero-login local bridging over **SSH Ed25519** (`DIRECTOR_SSH_TARGET`) or **HTTPS Bearer** (`STUDIO_BASE_URL` + `STUDIO_API_KEY`), and safely proxies media thumbnails as `data:` URLs under Antigravity's strict iframe CSP.
- Enables bidirectional **Agent <-> UI** workflows: send failed requests, selected RefPack assets, or timeline revision notes directly into the active Antigravity conversation.

### Tier 3 — Self-Hosted / Compute Node Director Studio Backend
- Executes real workloads on your compute host (for example, a local workstation GPU + multi-account Colab GPU cluster).
- Serves `/api/studio/v1/*` over HTTPS with Bearer token authentication, or `/api/personal/workspace/*` via the SSH Agent CLI bridge.

---

## Cockpit Capabilities

| Tab | Capabilities |
| --- | --- |
| **Compute & GPU Racer** | Overview KPIs, local GPU VRAM telemetry & one-click VRAM release (`/free`), hybrid Colab-GPU concurrent racer (`G4 96G`, `H100 80G`, `A100 80G`, `A100 40G`, `L4 24G`, `T4 16G`), active runtime metrics, KeepAlive, token refresh, snooze, and stop card |
| **Requests & Tasks** | Unified render request & workspace task queue, status/product filters, expandable JSON inspection, active job cancellation, and **Send to Agent** handoff |
| **Assets & RefPacks** | Workspace media library (search, filter, create/delete, CSP-safe inline preview), Character RefPacks, LoRA `.safetensors` scanner, and multi-select **Attach to Agent** |
| **Timeline Review** | OBVPM / Film / Vlog storyboard shots strip, Co-Director Supervision notes (add/resolve), clip generation, 2K upscale, render triggers, and **Send Revision to Agent** |
| **Models & Workflows** | Model Plaza parameter runner, workflow templates (`local_gpu`, `colab_live`, `dry_run`), serverless deployments, and capsules |
| **Settings** | Connection mode switcher (Demo Sandbox vs. Live HTTPS Bearer), connection test, web workbench quick links, and auto-refresh interval |

---

## Quick Start

### 1. Try Online (Tier 1)
Open **https://tommyzyo.github.io/director-studio-app/**:
- Explore immediately in **Demo Sandbox** mode.
- Or open **Settings**, select **Live HTTPS Bearer**, enter your Studio server URL and Bearer API key, and click **Test Connection**.

### 2. Build & Install the Antigravity Plugin (Tier 2)

Requires **Node.js >= 22**.

```bash
git clone https://github.com/tommyzyo/director-studio-app.git
cd director-studio-app
npm install
npm run build
```

Install into `~/.gemini/config/plugins/director-studio-app` (including production `node_modules`):

```bash
# Demo mode (no backend configured yet)
node scripts/install-plugin.mjs --copy-deps

# Or configure SSH Ed25519 bridge to your compute node
node scripts/install-plugin.mjs --copy-deps \
  --ssh-target user@your-compute-host

# Or configure HTTPS Bearer bridge
node scripts/install-plugin.mjs --copy-deps \
  --studio-url https://studio.example.com \
  --studio-api-key "<your-api-key>"
```

> **Note:** Install-time flags only modify the **installed** `mcp_config.json` inside the target plugin directory (never the repository's `mcp_config.json`). API keys are masked in installer output and saved with `0600` file permissions.

#### Installer Options

| Flag | Target Env Variable | Description |
| --- | --- | --- |
| `--target <dir>` | — | Custom install directory (default: `~/.gemini/config/plugins/director-studio-app`) |
| `--copy-deps` / `--no-copy-deps` | — | Copy production `node_modules` into the installed plugin (default: enabled) |
| `--keep-env` | — | Preserve previously configured env vars in the installed `mcp_config.json` |
| `--ssh-target <val>` | `DIRECTOR_SSH_TARGET` | SSH host/alias (`BatchMode=yes`) for zero-login remote bridge |
| `--remote-node <val>` | `DIRECTOR_REMOTE_NODE` | Path to Node.js binary on the compute host |
| `--remote-agent-cli <val>` | `DIRECTOR_REMOTE_AGENT_CLI` | Path to Director Studio agent CLI script on the compute host |
| `--studio-url <val>` | `STUDIO_BASE_URL` | Base URL for HTTPS Bearer mode |
| `--studio-api-key <val>` | `STUDIO_API_KEY` | Bearer API key for HTTPS Bearer mode |
| `--studio-ca-bundle <val>` | `STUDIO_CA_BUNDLE` | Optional custom CA PEM file path for internal TLS certificates |
| `--web-url <val>` | `DIRECTOR_WEB_URL` | Optional URL opened by the **Web Workbench** button |

---

## Development & Verification

```bash
# Typecheck client + server
npm run typecheck

# Build MCP App single-file UI + Node ESM server
npm run build

# Build standalone GitHub Pages bundle (dist/web/)
npm run build:web

# Run security & static gates
npm run test:gates

# Run full test suite
npm test
```

---

## Security

- **No hardcoded infrastructure or secrets:** All connection targets, paths, and credentials are injected solely via environment variables or runtime settings.
- **Strict MCP App CSP:** No external script/network leaks from the iframe; media previews are fetched server-side and returned as size-capped `data:` URLs.
- **Safe DOM rendering:** React-only rendering with zero `innerHTML` or `dangerouslySetInnerHTML`.

---

## License

MIT
