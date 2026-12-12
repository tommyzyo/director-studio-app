# Director Studio App

[English](./README.md) · [GitHub Pages 在线体验](https://tommyzyo.github.io/director-studio-app/)

**Director Studio App** 是完全独立解耦、**以云端 Google Colab 为主力引擎**的 **Antigravity 原生 MCP App 交互面板与 `studio_*` 影视图片生产工具集**（同时提供独立 Web 体验台）。

插件**与任何外部网站系统完全解耦，开箱独立运行**：
- **内置独立 Google Colab 账号池与并发抢卡引擎**：支持浏览器 OAuth2 PKCE 授权、Token JSON / 本机凭据一键导入、多账号 CCU 余额轮询、60s TFE 保活、Google Drive 自动挂载，以及云端 `ComfyUI (:8188)` 冷启动胶囊自动拉起（支持 `G4 96G`、`H100 80G`、`A100 80G`、`A100 40G`、`L4 24G`、`T4 16G`）。
- **可插拔多后端注册表（Pluggable Backends）**：无需部署任何网站系统，即可在面板「设置」随时接入任意本机或局域网标准 `ComfyUI (:8188)` 显卡节点（支持 HTTP 直连与按需 SSH 端口转发隧道），并保留可选的 Studio API 服务端兼容适配器。
- **一体化 TypeScript MCP Server**：单进程统一提供可视化面板入口（`director_open_studio` + 10 个 `visibility: ["app"]` 沙盒内部工具）与 **36 个模型可见的 `studio_*` 制片工具**（覆盖 OBVPM 潜空间时间轴、RefPacks 角色/声纹建档、MiniMax-H3 / FLUX / RelayVSR 工作流与 10-bit BT.709 成片渲染）。

---

## 系统架构

```text
+---------------------------------------------------------------------------------+
| 1. Antigravity 原生 MCP App 面板 & 一体化 TS MCP Server (dist/server.mjs)        |
|    - 可视化入口：director_open_studio（支持侧边栏 aux_pane 与全局全屏 global）    |
|    - 36 个模型可见工具：studio_*（算力路由、模型推理、RefPacks、OBVPM 时间轴）   |
|    - 10 个面板私有工具（visibility: ["app"] —— OAuth 授权、密钥编辑与后端管理）   |
|    - 独立本地工作区存储（${PLUGIN_DATA}/workspace/ & colab/）                    |
+---------------------------------------------------------------------------------+
                  |                                    |
     默认主力：colab_primary                按需插拔本地算力后端（可选）
                  v                                    v
+-----------------------------------+   +-----------------------------------------+
| 2. 内置云端 Colab 独立引擎         |   | 3. 可插拔本地算力节点                    |
|    - 多账号 OAuth2 (PKCE) 凭据池   |   |    - comfyui-node：直连或 SSH 隧道连接   |
|    - 亚秒级多卡型并发抢卡器        |   |      任意标准 ComfyUI (:8188) 显卡主机   |
|    - Drive 挂载与胶囊自动冷启动    |   |    - studio-api：可选 SSH / HTTPS        |
|    - 直连云端 ComfyUI (:8188) 推理 |   |      Director Studio 服务端兼容适配器    |
+-----------------------------------+   +-----------------------------------------+
```

同时提供免安装的 **GitHub Pages 在线沙箱体验**：**`https://tommyzyo.github.io/director-studio-app/`**。

---

## 核心功能模块

| 模块 | 功能说明 |
| --- | --- |
| **算力抢卡（Compute）** | 内置独立 Google Colab OAuth 账号池与本机凭据一键导入、多卡并发抢卡竞技场（`G4 96G`、`H100 80G`、`A100 80G`、`A100 40G`、`L4 24G`、`T4 16G`）、Drive 自动挂载、ComfyUI (`:8188`) 冷启动胶囊拉起、保活，以及可插拔本地后端显存监控与 `/free` 释放 |
| **队列成片（Requests）** | 持久化渲染请求队列、执行后端溯源（`colab-cloud` / 指定本地节点）、实时进度、取消任务与 **发送给当前 Agent** |
| **资产与 RefPacks（Assets）** | 本地工作区素材库、角色/场景/声纹 RefPacks（`.safetensors` 与 `.references.safetensors`，内置单镜声纹混绑预检）、LoRA 扫描与 CSP 安全缩略图预览 |
| **时间线审片（Timeline）** | OBVPM / Film / Vlog 分镜时间轴（`.mctx` / `.cond` 潜空间连续性、`1-3-5` 抗崩坏规划、AST 非破坏性重拍/切分/换条/分支）、联合导演监制批注、3D 联合 2K 超分与 10-bit HEVC BT.709 Capped-CRF 导出 |
| **模型与工作流（Workflows）** | MiniMax-H3（文生图、多图编辑、FL2VA、Ref2VA、Hybrid B25-49 SelfLift 2X、V8d、OBVPM）、P-H3 8K、FLUX.1、RelayVSR 模型广场、工作流模板、无服务器端点与冷启动胶囊 |
| **设置与后端（Settings）** | 全局算力路由策略（`colab_primary` 默认云端主力、`colab_only`、`local_first`、`pinned_backend`、`dry_run`）、可插拔本地 ComfyUI / Studio 后端增删启停与连通性探测、Colab Drive 胶囊路径与代理设置 |

---

## 快速开始

### 构建并安装独立 Antigravity 插件

环境要求：**Node.js >= 22**。

```bash
git clone https://github.com/tommyzyo/director-studio-app.git
cd director-studio-app
npm install
npm run build
node scripts/install-plugin.mjs --reset-env --copy-deps
```

安装至 `~/.gemini/config/plugins/director-studio-app` 后：
1. 在 Antigravity 中重载插件/MCP 服务，打开 **Director Studio**（`算力抢卡` 页签）。
2. 点击 **「添加 Colab 账号 (OAuth)」**（或 **「一键导入本机凭据」**）绑定 Google Colab 账号，即可直接并发抢占 `G4` / `A100` 云端算力。
3. *（可选）* 在 **「设置 -> 已注册算力后端列表 -> 接入本地 ComfyUI / Studio 后端」** 中随时接入任意本地或局域网 `ComfyUI (:8188)` 显卡主机。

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

# 运行全部集成测试
npm test
```

---

## 安全规范

- **双层工具可见性隔离：** Google OAuth 登录、凭据导入、账号删除与后端密钥编辑全部限定为 `visibility: ["app"]`，绝不暴露给大模型上下文。
- **零硬编码敏感信息：** 仓库内不含任何内网 IP、个人用户名、真实邮箱或密钥；运行时凭据以 `0600` 权限独立存储于 `${PLUGIN_DATA}` 并自动脱敏。
- **严格 CSP 与安全 DOM：** 媒体预览经由服务端代理并限制 `<= 1.5 MiB` 转为 `data:` URL；全程 React 声明式渲染，零 `innerHTML` / `dangerouslySetInnerHTML`。

---

## 开源协议

MIT
