---
name: director-studio-app
description: Open the native Director Studio MCP App cockpit (`director_open_studio`) and drive the standalone `studio_*` production tools across Built-in Cloud Colab GPUs (primary) and pluggable local ComfyUI (:8188) or Studio backends.
---

# Director Studio Standalone MCP App & Multi-Backend Engine

**Director Studio (`director-studio-app`)** is a standalone, self-contained AI film and visual production plugin decoupled from any external website system. It includes:
1. **Built-in Google Colab Account Pool, Sub-second GPU Racer & Direct ComfyUI (:8188) Cold-Start Driver** (Primary default backend: `colab-cloud`).
2. **Pluggable Local Backends Registry (`studio_backends_manage` / Settings tab)**:
   - **`comfyui-node`**: Connect directly to any local or LAN ComfyUI server (`http://127.0.0.1:8188`, LAN GPU host, or SSH tunnel) with zero website wrapper required.
   - **`studio-api`**: Optional compatibility adapter for self-hosted Director Studio servers (SSH Agent CLI or HTTPS Bearer).
3. **Standalone Local Workspace (`${PLUGIN_DATA}/workspace/`)**: Persists OBVPM projects/timelines, RefPacks, assets, deployments, and request queues locally.

## 1. Opening the Interactive Cockpit (`director_open_studio`)

Call `director_open_studio` whenever the user wants visual controls, Google Colab OAuth sign-in, interactive GPU racing, backend registry management, media previews, or timeline supervision:

```json
{
  "tab": "compute",
  "focusId": "optional-item-id"
}
```

| `tab` | Purpose |
| --- | --- |
| `compute` | Built-in Google Colab OAuth account pool, concurrent GPU racer (`G4`, `H100`, `A100`, `L4`, `T4`), Drive mount & ComfyUI `:8188` cold-start boot, and pluggable local backend telemetry |
| `requests` | Render requests queue, backend provenance, status/product filters, cancellation, and agent context handoff |
| `assets` | Local & cloud media assets, Character/Scene RefPacks (`.safetensors` / `.references.safetensors`), LoRA scanner, and CSP-safe media previews |
| `timeline` | OBVPM / Film / Vlog storyboard shots, Co-Director Supervision notes, clip generation, 2K upscale, and 10-bit BT.709 final render |
| `workflows` | MiniMax-H3 / OBVPM / FLUX / RelayVSR Model Hub, workflow templates, serverless deployments, and cold-start capsules |
| `settings` | Global compute routing policy (`colab_primary`, `colab_only`, `local_first`, `pinned_backend`, `dry_run`), pluggable backend registry CRUD, and Colab Drive capsule paths |

## 2. Programmatic `studio_*` Agent Tools

All `studio_*` tools run directly on this unified TypeScript MCP Server:
- **Backends & Colab Compute**: `studio_backends_manage`, `studio_account_balance`, `studio_compute_status`, `studio_compute_configure`, `studio_compute_mount_or_release`
- **Models, Workflows & Capsules**: `studio_list_models`, `studio_get_model`, `studio_run_model`, `studio_list_workflows`, `studio_get_workflow`, `studio_save_workflow_version`, `studio_list_deployments`, `studio_create_workflow_deployment`, `studio_delete_deployment`, `studio_submit_deployment_inference`, `studio_capsules`
- **Requests & Assets**: `studio_requests_list`, `studio_get_request_status`, `studio_get_request_result_or_cancel`, `studio_assets_manage`, `studio_list_lora_assets`, `studio_scan_or_update_lora_asset`, `studio_refpacks`
- **OBVPM × Multi-Shot Film & Vlog**: `studio_obvpm_project`, `studio_obvpm_mutate`, `studio_obvpm_produce`, `studio_film_state`, `studio_film_ref_sheet`, `studio_film_generate_clip`, `studio_film_edit_timeline`, `studio_film_upscale`, `studio_film_supervision`, `studio_film_render`, `studio_vlog_pipeline`

## 3. Security & Visibility Boundary

- **Never invoke `app_studio_*` tools from the model.** They carry `visibility: ["app"]` and are reserved exclusively for the sandboxed UI iframe (including Google OAuth login, token import, account removal, and backend API key editing).
