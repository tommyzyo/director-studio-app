/**
 * Entrypoint for the Director Studio MCP App & Agent Tools stdio server.
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAgentStudioTools } from './agent-tools.js';
import { closeAllComfySshTunnels } from './backends/comfyui-client.js';
import { APP_VERSION, registerStudioTools } from './tools.js';

export function createStudioServer(): McpServer {
  const server = new McpServer({
    name: 'director-studio-app',
    version: APP_VERSION,
  });

  registerStudioTools(server);
  if (process.env.DIRECTOR_MCP_UI_ONLY !== '1') {
    registerAgentStudioTools(server);
  }
  return server;
}

export async function startStdioServer(): Promise<void> {
  const server = createStudioServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

function safeRealpath(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  safeRealpath(process.argv[1]) === safeRealpath(fileURLToPath(import.meta.url));

if (isMainModule) {
  const cleanExit = () => {
    closeAllComfySshTunnels();
    process.exit(0);
  };
  process.once('SIGTERM', cleanExit);
  process.once('SIGINT', cleanExit);
  process.stdin.once('close', cleanExit);

  startStdioServer().catch((err) => {
    closeAllComfySshTunnels();
    console.error('[director-studio-app] Fatal server error:', err);
    process.exit(1);
  });
}
