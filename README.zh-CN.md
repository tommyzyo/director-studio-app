# Director Studio App

[English](./README.md) · [GitHub Pages 在线体验](https://tommyzyo.github.io/director-studio-app/)

**Director Studio App** 是面向 [Director Studio](https://github.com/tommyzyo/director-studio-app) 的 **Antigravity 原生 MCP App 插件** 与 **独立 Web 控制台**：集成了本地 / Colab 混合算力抢卡、实时渲染请求队列、素材库与角色 RefPacks、OBVPM / Film / Vlog 时间线审片，以及模型广场与无服务器工作流。

---

## 三层架构

Director Studio App 将前端体验、Agent 集成桥接与 GPU 计算执行拆分为清晰的三层架构：

```text
+-----------------------------------------------------------------------------+
| 第一层：GitHub Pages 在线体验与静态前端                                      |
|   https://tommyzyo.github.io/director-studio-app/                           |
|   - 开箱即用的 Online Demo Sandbox（免配置内存态交互沙箱）                   |
|   - Live HTTPS Bearer 模式：浏览器直连任意自建 Director Studio 服务端        |
+-----------------------------------------------------------------------------+
                                      |
                                      | HTTPS + Bearer API Key
                                      v
+-----------------------------------------------------------------------------+
| 第二层：Antigravity 原生 MCP App 插件（dist/server.mjs + dist/ui）           |
|   - 支持侧边栏（aux_pane）与左侧全局全屏（global）双入口                     |
|   - 免登录本地桥接：SSH Ed25519 或 HTTPS Bearer                              |
|   - Agent <-> UI 双向联动（director_open_studio、sendMessage、               |
|     updateModelContext、CSP 安全的媒体缩略图代理）                           |
+-----------------------------------------------------------------------------+
                                      |
                                      | SSH Agent CLI 或 HTTPS /api/studio/v1
                                      v
+-----------------------------------------------------------------------------+
| 第三层：自建 / 计算节点 Director Studio 后端                                 |
|   - 作为真实测试与 GPU 执行服务器（本地显存管理 + Colab 并发抢卡）           |
|   - 提供渲染队列、RefPacks、LoRA 扫描、时间线审片与无服务器部署能力          |
+-----------------------------------------------------------------------------+
```

### 第一层 — GitHub Pages 在线体验与静态前端
- 部署地址：**`https://tommyzyo.github.io/director-studio-app/`**。
- 打开即可进入 **Online Demo Sandbox**，无需后端即可完整体验并发抢卡、显存释放、请求队列、RefPacks、时间线监督与工作流运行。
- 在 **设置（Settings）** 中切换至 **Live HTTPS Bearer** 模式，填写你的 Director Studio 服务地址（如 `https://studio.example.com`）与 Bearer API Key（`Authorization: Bearer <your-api-key>`）即可直连真实后端。

### 第二层 — Antigravity 原生 MCP App 插件
- 基于 `@modelcontextprotocol/ext-apps` 构建，将前端打包为单文件 HTML 资源（`ui://director-studio/app.html`），并由 Node.js ESM MCP Stdio 服务（`dist/server.mjs`）驱动。
- 向模型暴露唯一的入口工具 `director_open_studio({ tab, focusId })`，注册 `aux_pane`（侧边栏）与 `global`（左侧全局页面）入口；其余 `app_studio_*` 工具仅限前端 iframe 调用（`visibility: ["app"]`）。
- 支持通过 **SSH Ed25519**（`DIRECTOR_SSH_TARGET`）或 **HTTPS Bearer**（`STUDIO_BASE_URL` + `STUDIO_API_KEY`）零登录直连后端，并在严格 CSP 下通过服务端代理返回安全的 `data:` 缩略图预览。
- 支持 **Agent <-> UI 双向上下文回传**：可将队列任务、选中的 RefPack 素材或时间线返修指令直接发送到当前 Antigravity 对话中。

### 第三层 — 自建 / 计算节点 Director Studio 后端
- 在算力主机上执行真实任务（如本地工作站显卡与多账号 Colab GPU 集群）。
- 通过 HTTPS Bearer 接口（`/api/studio/v1/*`）或 SSH Agent CLI（`/api/personal/workspace/*`）对外提供服务。

---

## 核心功能模块

| 模块 | 功能说明 |
| --- | --- |
| **算力抢卡（Compute）** | 集群概览 KPI、本地 GPU 显存监控与一键释放（`/free`）、Colab-GPU 并发抢卡竞技场（`G4 96G`、`H100 80G`、`A100 80G`、`A100 40G`、`L4 24G`、`T4 16G`）、活跃实例指标、保活、Token 刷新、休眠与停卡 |
| **队列成片（Requests）** | 统一请求与任务队列、状态/产品筛选、展开查看 JSON 参数与结果、取消运行中任务，以及 **发给当前 Agent** |
| **资产与 RefPacks（Assets）** | 工作区素材库（搜索、筛选、创建/删除、CSP 安全预览）、角色 RefPacks、LoRA `.safetensors` 扫描，以及多选 **附加选中素材给 Agent** |
| **时间线审片（Timeline）** | OBVPM / Film / Vlog 分镜时间线、联合导演监督笔记（新增/解决）、片段生成、2K 超分、成片渲染，以及 **发送返修指令给 Agent** |
| **模型与工作流（Workflows）** | 模型广场参数运行、工作流模板（`local_gpu` / `colab_live` / `dry_run`）、无服务器部署管理与 Capsules 调用 |
| **设置（Settings）** | 连接模式切换（Demo Sandbox / Live HTTPS Bearer）、连通性测试、网页完整版快捷跳转与自动刷新间隔 |

---

## 快速开始

### 1. 在线体验（第一层）
访问 **https://tommyzyo.github.io/director-studio-app/**：
- 默认进入 **Demo Sandbox** 沙箱模式，可直接交互体验全套界面。
- 如需连接自有后端，前往 **设置**，选择 **Live HTTPS Bearer**，填入服务 URL 与 Bearer API Key 并测试连接。

### 2. 构建并安装 Antigravity 插件（第二层）

环境要求：**Node.js >= 22**。

```bash
git clone https://github.com/tommyzyo/director-studio-app.git
cd director-studio-app
npm install
npm run build
```

执行安装脚本安装到 `~/.gemini/config/plugins/director-studio-app`（自动复制生产依赖 `node_modules`）：

```bash
# Demo 模式安装（暂不连接后端）
node scripts/install-plugin.mjs --copy-deps

# 或通过 SSH Ed25519 桥接至计算节点
node scripts/install-plugin.mjs --copy-deps \
  --ssh-target user@your-compute-host

# 或通过 HTTPS Bearer 桥接至远程服务
node scripts/install-plugin.mjs --copy-deps \
  --studio-url https://studio.example.com \
  --studio-api-key "<your-api-key>"
```

> **提示：** 安装参数只会写入**目标安装目录**下的 `mcp_config.json`，不会修改仓库中的模板文件；输出日志会对 API Key 自动脱敏，并设置 `0600` 文件权限。

#### 安装脚本参数说明

| 参数 | 对应环境变量 | 说明 |
| --- | --- | --- |
| `--target <dir>` | — | 指定安装目录（默认 `~/.gemini/config/plugins/director-studio-app`） |
| `--copy-deps` / `--no-copy-deps` | — | 是否复制生产依赖 `node_modules`（默认开启） |
| `--keep-env` | — | 保留目标目录既有 `mcp_config.json` 中的环境变量 |
| `--ssh-target <val>` | `DIRECTOR_SSH_TARGET` | SSH 连接目标（用于免密 `BatchMode=yes` 桥接） |
| `--remote-node <val>` | `DIRECTOR_REMOTE_NODE` | 计算节点上的 Node.js 可执行文件路径 |
| `--remote-agent-cli <val>` | `DIRECTOR_REMOTE_AGENT_CLI` | 计算节点上的 Director Studio Agent CLI 脚本路径 |
| `--studio-url <val>` | `STUDIO_BASE_URL` | HTTPS Bearer 模式服务基地址 |
| `--studio-api-key <val>` | `STUDIO_API_KEY` | HTTPS Bearer 模式访问密钥 |
| `--studio-ca-bundle <val>` | `STUDIO_CA_BUNDLE` | 可选内部 TLS 自签 CA 证书路径 |
| `--web-url <val>` | `DIRECTOR_WEB_URL` | 可选 **网页完整版** 按钮打开的 URL |

---

## 本地开发与验证

```bash
# 类型检查（前端 + 服务端）
npm run typecheck

# 构建 MCP App 单文件前端与 Node ESM 服务端
npm run build

# 构建独立 Web / GitHub Pages 产物（dist/web/）
npm run build:web

# 运行安全与静态门禁检查
npm run test:gates

# 运行全部测试
npm test
```

---

## 安全规范

- **零硬编码敏感信息：** 仓库内不保留任何内网 IP、私有域名、真实邮箱、个人用户名、SSH 目标或密钥，所有运行时配置均通过环境变量或 UI 会话输入。
- **严格 CSP 隔离：** MCP App iframe 默认禁止外部网络直连，缩略图预览经由服务端代理并限制体积转为 `data:` URL。
- **安全 DOM 渲染：** 全程使用 React 声明式渲染，不使用 `innerHTML` 或 `dangerouslySetInnerHTML`。

---

## 开源协议

MIT
