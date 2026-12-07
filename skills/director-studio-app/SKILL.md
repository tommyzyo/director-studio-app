---
name: director-studio-app
description: Open and drive the native Director Studio MCP App cockpit in Antigravity (side pane or full-page view) for hybrid Local/Colab GPU racing, live render queue inspection, assets & RefPacks management, timeline review, and serverless workflows.
---

# Director Studio MCP App

Use the native **Director Studio** MCP App (`director_open_studio`) whenever visual inspection, interactive GPU racing, media/RefPack browsing, timeline shot review, or side-by-side cockpit controls help the user.

## Opening and Focusing the Cockpit

Call the single model-visible UI tool:

```json
{
  "tab": "compute",
  "focusId": "optional-item-id"
}
```

- Both `tab` and `focusId` are optional; calling `director_open_studio({})` opens the default cockpit view.
- Calling `director_open_studio` again updates the open side pane (`aux_pane`) or global sidebar view (`global`) in place rather than spawning duplicate views.

### Available `tab` Values

| `tab` | Purpose | When to open it |
| --- | --- | --- |
| `compute` | Local GPU VRAM telemetry & `/free`, hybrid Colab-GPU concurrent racer (`G4`, `H100`, `A100`, `L4`, `T4`), active runtimes, keepalive/token refresh/snooze | User asks about GPU cluster status, VRAM pressure, or starting/monitoring a Colab GPU race |
| `requests` | Unified render requests and workspace tasks, status/product filters, expandable JSON payloads, job cancellation, and agent context handoff | User asks to inspect recent render jobs, diagnose failed requests, or track active tasks |
| `assets` | Workspace media library, Character RefPacks, LoRA `.safetensors` scanner, inline media previews, and multi-select agent context attachment | User wants to browse generated shots, inspect RefPacks/LoRAs, or pick reference assets for the conversation |
| `timeline` | OBVPM / Film / Vlog storyboard shots, Co-Director Supervision notes, clip generation, 2K upscale, and render triggers | User is reviewing storyboard continuity, leaving supervision notes, or triggering shot/timeline renders |
| `workflows` | Model Plaza, workflow templates (`local_gpu`, `colab_live`, `dry_run`), serverless deployments, and capsules | User wants to test a model interactively, run a template workflow, or inspect serverless deployments |
| `settings` | Connection mode (`SSH`, `HTTPS Bearer`, or `Demo Sandbox`), web workbench links, and auto-refresh interval | User wants to verify connectivity, switch endpoints, or open the full web workbench |

## Pairing with Backend `studio_*` / `director_*` Tools

`director-studio-app` complements existing programmatic tools (`studio_*`, `director_*`, or Colab/film skills) without replacing or duplicating them:

- **Use `director_open_studio`** to give the user an interactive visual cockpit in `aux_pane` or `global` view, inspect live GPU/queue telemetry, preview media under strict CSP, or let the user attach selected assets / revision instructions directly back into the conversation.
- **Use programmatic `studio_*` / `director_*` tools** for automated multi-step pipelines, scripted edits, or headless batch operations where the agent executes commands directly.
- **Do not invoke `app_studio_*` tools from the model.** Those tools carry `visibility: ["app"]` and are reserved exclusively for the MCP App iframe's `app.callServerTool()` bridge.
