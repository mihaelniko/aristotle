import type { DomainStore } from '@aristotle/domain-store';
import { ARISTOTLE_TOOL_NAMES, type AristotleToolName } from '@aristotle/shared';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  createInternalApiClient,
  type InternalApiClient,
} from './internal-client.js';
import {
  executeToolCall,
  TOOL_DEFINITIONS,
  type ToolExecutionRuntime,
  type ToolResponse,
} from './tool-handlers.js';

export interface AristotleMcpOptions {
  sessionId: string;
  store: DomainStore;
  dataRoot: string;
  apiUrl?: string;
  internalToken?: string;
  internalClient?: InternalApiClient;
}

export interface AristotleMcpServerHandle {
  server: McpServer;
  registeredToolNames: readonly AristotleToolName[];
  invokeToolForTest(name: string, args?: unknown): Promise<ToolResponse>;
}

function toSdkCallToolResult(response: ToolResponse): CallToolResult {
  return {
    content: response.content.map((block) =>
      block.type === 'text'
        ? { type: 'text' as const, text: block.text }
        : { type: 'image' as const, data: block.data, mimeType: block.mimeType }
    ),
    isError: response.isError,
  };
}

export function createAristotleMcpServer(
  opts: AristotleMcpOptions
): AristotleMcpServerHandle {
  const internalClient =
    opts.internalClient ??
    createInternalApiClient({
      apiUrl: opts.apiUrl,
      internalToken: opts.internalToken,
    });

  const runtime: ToolExecutionRuntime = {
    sessionId: opts.sessionId,
    store: opts.store,
    dataRoot: opts.dataRoot,
    internalClient,
  };

  const server = new McpServer({
    name: 'aristotle-mcp',
    version: '0.1.0',
  });

  const registeredToolNames: AristotleToolName[] = [];

  for (const toolName of ARISTOTLE_TOOL_NAMES) {
    const def = TOOL_DEFINITIONS[toolName];
    server.registerTool(
      def.name,
      {
        description: def.description,
        inputSchema: def.inputSchema.shape,
      },
      async (args) => {
        const res = await executeToolCall(runtime, def.name, args);
        return toSdkCallToolResult(res);
      }
    );
    registeredToolNames.push(def.name);
  }

  return {
    server,
    registeredToolNames,
    invokeToolForTest(name: string, args: unknown = {}): Promise<ToolResponse> {
      return executeToolCall(runtime, name, args);
    },
  };
}
