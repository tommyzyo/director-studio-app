/**
 * Entrypoint for the Director Studio MCP App stdio server.
 */

import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { APP_VERSION, registerStudioTools } from './tools.js';

export function createStudioServer(): McpServer {
  const server = new McpServer({
    name: 'director-studio-app',
    version: APP_VERSION,
  });

  registerStudioTools(server);
  return server;
}

export async function startStdioServer(): Promise<void> {
  const server = createStudioServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isMainModule =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  startStdioServer().catch((err) => {
    console.error('[director-studio-app] Fatal server error:', err);
    process.exit(1);
  });
}
