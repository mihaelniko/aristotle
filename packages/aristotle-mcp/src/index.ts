export {
  checkToolPermission,
  resolveLivePermissionContext,
  type PermissionDecision,
  type SessionPermissionContext,
  type LiveSessionState,
} from './permissions.js';

export {
  createInternalApiClient,
  type InternalApiClient,
  type InternalApiClientOptions,
  type RenderedSlideImage,
  type SlideCropRect,
} from './internal-client.js';

export {
  executeToolCall,
  McpToolError,
  TOOL_DEFINITIONS,
  type McpContentBlock,
  type ToolDefinition,
  type ToolExecutionRuntime,
  type ToolResponse,
} from './tool-handlers.js';

export {
  createAristotleMcpServer,
  type AristotleMcpOptions,
  type AristotleMcpServerHandle,
} from './server.js';

export { parseCliArgs, type ParsedCliArgs } from './cli.js';
