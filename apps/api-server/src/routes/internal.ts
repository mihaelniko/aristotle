import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DomainStore } from '@aristotle/domain-store';
import { WsServerFrameSchema } from '@aristotle/shared';
import { HttpError, parseBody, parseQuery } from '../http-utils.js';
import type { SessionOrchestrator } from '../session-orchestrator.js';
import type { CropRect, PdfService } from '../services/pdf-service.js';
import type { VaultService } from '../services/vault-service.js';

export interface InternalRouteDeps {
  store: DomainStore;
  orchestrator: SessionOrchestrator;
  pdfService: PdfService;
  vaultService: VaultService;
}

const PageRenderQuerySchema = z.object({
  dpi: z.coerce.number().int().min(72).max(300).optional(),
  x: z.coerce.number().int().min(0).optional(),
  y: z.coerce.number().int().min(0).optional(),
  w: z.coerce.number().int().positive().optional(),
  h: z.coerce.number().int().positive().optional(),
});

function readTokenHeader(headers: Record<string, string | string[] | undefined>): string | undefined {
  const raw = headers['x-aristotle-internal-token'];
  if (Array.isArray(raw)) {
    return raw[0];
  }
  return raw;
}

export async function registerInternalRoutes(
  app: FastifyInstance,
  deps: InternalRouteDeps
): Promise<void> {
  app.post<{ Params: { sessionId: string } }>(
    '/internal/sessions/:sessionId/events',
    async (request) => {
      const { sessionId } = request.params;
      const token = readTokenHeader(request.headers);
      if (!deps.orchestrator.verifyInternalToken(sessionId, token)) {
        throw new HttpError(401, 'ERR_UNAUTHORIZED', 'Invalid or missing X-Aristotle-Internal-Token.');
      }

      const frame = parseBody(WsServerFrameSchema, request.body);
      deps.orchestrator.broadcast(sessionId, frame);
      if (
        frame.type === 'stage.changed' &&
        frame.stage === 'WrapUp' &&
        !deps.orchestrator.isTurnActive(sessionId)
      ) {
        const hydrated = deps.orchestrator.getHydratedSession(sessionId);
        if (hydrated && (hydrated.status === 'Completed' || hydrated.status === 'Abandoned')) {
          deps.orchestrator.broadcast(sessionId, {
            type: 'session.snapshot',
            session: hydrated,
          });
        }
      }
      return { ok: true };
    }
  );

  app.get<{ Params: { assetId: string; page: string } }>(
    '/internal/assets/:assetId/pages/:page',
    async (request, reply) => {
      const token = readTokenHeader(request.headers);
      const sessionId = deps.orchestrator.findSessionIdByInternalToken(token);
      if (!sessionId) {
        throw new HttpError(401, 'ERR_UNAUTHORIZED', 'Invalid or missing X-Aristotle-Internal-Token.');
      }

      const session = deps.store.sessions.getSession(sessionId);
      if (!session) {
        throw new HttpError(401, 'ERR_UNAUTHORIZED', 'Active session for internal token not found.');
      }

      const { assetId, page } = request.params;
      const pageNumber = Number.parseInt(page, 10);
      if (!Number.isInteger(pageNumber) || pageNumber < 1) {
        throw new HttpError(400, 'ERR_INVALID_PAGE_NUMBER', `Invalid page number '${page}'.`);
      }

      const asset = deps.store.academic.getMaterialAsset(assetId);
      if (!asset) {
        throw new HttpError(404, 'ERR_ASSET_NOT_FOUND', `Asset '${assetId}' not found.`);
      }

      if (asset.courseId !== session.courseId) {
        throw new HttpError(
          403,
          'ERR_CROSS_COURSE_ASSET_DENIED',
          `Asset '${assetId}' does not belong to active session course '${session.courseId}'.`
        );
      }

      if (asset.mimeType !== 'application/pdf') {
        throw new HttpError(400, 'ERR_NOT_A_PDF', `Asset '${asset.id}' is not a PDF document.`);
      }

      const query = parseQuery(PageRenderQuerySchema, request.query);
      let crop: CropRect | undefined;
      if (
        query.x !== undefined ||
        query.y !== undefined ||
        query.w !== undefined ||
        query.h !== undefined
      ) {
        if (
          query.x === undefined ||
          query.y === undefined ||
          query.w === undefined ||
          query.h === undefined
        ) {
          throw new HttpError(
            400,
            'ERR_INVALID_CROP',
            'Crop parameters require all of x, y, w, and h.'
          );
        }
        crop = { x: query.x, y: query.y, w: query.w, h: query.h };
      }

      const pdfAbsPath = deps.vaultService.resolveVaultPath(asset.vaultRelPath);
      const rendered = await deps.pdfService.renderPagePng({
        assetId: asset.id,
        pdfAbsPath,
        pageNumber,
        dpi: query.dpi,
        crop,
      });

      return reply.type('image/png').send(rendered.buffer);
    }
  );
}
