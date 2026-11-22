export { buildApiServer, type ApiServerConfig } from './app.js';
export {
  SESSION_COOKIE_NAME,
  hashAccessPin,
  isLoopbackHost,
  isValidScryptPinHash,
  registerLocalAccessAuth,
  verifyAccessPin,
  type LocalAccessAuthMode,
  type LocalAccessAuthOptions,
  type LocalAccessAuthStatus,
} from './plugins/local-access-auth.js';
export {
  SessionOrchestrator,
  isValidStageTransition,
  extractSlideCitations,
  HANDOFF_TOKEN_THRESHOLD,
  type HydratedSessionResponse,
  type EndSessionRequestInput,
  type SessionOrchestratorOptions,
} from './session-orchestrator.js';
export { HttpError } from './http-utils.js';
export * from './services/pdf-service.js';
export * from './services/vault-service.js';
