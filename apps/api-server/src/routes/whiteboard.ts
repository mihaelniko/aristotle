import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DomainStore, WhiteboardSnapshot } from '@aristotle/domain-store';
import { HttpError, parseBody, parseQuery } from '../http-utils.js';
import type { VaultService } from '../services/vault-service.js';

export interface WhiteboardRouteDeps {
  store: DomainStore;
  vaultService: VaultService;
}

const MAX_SCENE_JSON_BYTES = 10 * 1024 * 1024; // 10 MiB
const MAX_PNG_BYTES = 15 * 1024 * 1024; // 15 MiB
const WHITEBOARD_BODY_LIMIT_BYTES = 32 * 1024 * 1024; // 32 MiB JSON envelope
const PNG_MAGIC_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const ExcalidrawSceneSchema = z.object({
  elements: z.array(z.unknown()),
  appState: z.record(z.string(), z.unknown()).optional(),
  files: z.record(z.string(), z.unknown()).optional(),
});

const SaveWhiteboardSnapshotBodySchema = z.object({
  title: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((val) => (val && val.length > 0 ? val : 'Sketch')),
  scene: ExcalidrawSceneSchema,
  pngBase64: z.string().min(1),
});

const GetSnapshotQuerySchema = z.object({
  includePngBase64: z
    .enum(['1', 'true', '0', 'false'])
    .optional()
    .transform((v) => v === '1' || v === 'true'),
});

function sanitizeFileStem(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 80);
  return cleaned || 'sketch';
}

function decodeAndValidatePng(rawInput: string): Buffer {
  const trimmed = rawInput.trim();
  let base64Body = trimmed;

  if (trimmed.startsWith('data:')) {
    const prefixMatch = /^data:image\/png;base64,/i.exec(trimmed);
    if (!prefixMatch) {
      throw new HttpError(
        400,
        'ERR_INVALID_PNG',
        'Snapshot image data URL must have MIME type image/png.'
      );
    }
    base64Body = trimmed.slice(prefixMatch[0].length);
  }

  const compact = base64Body.replace(/\s+/g, '');
  if (compact.length === 0 || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    throw new HttpError(400, 'ERR_INVALID_PNG', 'Snapshot PNG payload is not valid base64.');
  }

  const estimatedBytes = Math.floor((compact.length * 3) / 4);
  if (estimatedBytes > MAX_PNG_BYTES + 4) {
    throw new HttpError(
      413,
      'ERR_PNG_TOO_LARGE',
      `Snapshot PNG exceeds maximum allowed size of ${MAX_PNG_BYTES} bytes.`
    );
  }

  const buffer = Buffer.from(compact, 'base64');
  if (buffer.byteLength > MAX_PNG_BYTES) {
    throw new HttpError(
      413,
      'ERR_PNG_TOO_LARGE',
      `Snapshot PNG (${buffer.byteLength} bytes) exceeds maximum allowed size of ${MAX_PNG_BYTES} bytes.`
    );
  }

  if (
    buffer.byteLength < PNG_MAGIC_BYTES.byteLength ||
    !buffer.subarray(0, PNG_MAGIC_BYTES.byteLength).equals(PNG_MAGIC_BYTES)
  ) {
    throw new HttpError(
      400,
      'ERR_INVALID_PNG',
      'Snapshot image payload is missing valid PNG signature bytes.'
    );
  }

  return buffer;
}

function toSnapshotDto(snap: WhiteboardSnapshot) {
  return {
    id: snap.id,
    sessionId: snap.sessionId,
    courseId: snap.courseId,
    title: snap.title,
    sceneRelPath: snap.sceneRelPath,
    pngRelPath: snap.pngRelPath,
    pngUrl: `/api/v1/whiteboard/snapshots/${encodeURIComponent(snap.id)}/png`,
    createdAt: snap.createdAt,
  };
}

async function readSceneJson(
  vaultService: VaultService,
  snap: WhiteboardSnapshot
): Promise<z.infer<typeof ExcalidrawSceneSchema>> {
  const sceneAbsPath = vaultService.resolveVaultPath(snap.sceneRelPath);
  if (!fs.existsSync(sceneAbsPath)) {
    throw new HttpError(
      404,
      'ERR_SNAPSHOT_FILE_MISSING',
      `Whiteboard scene file missing for snapshot '${snap.id}'.`
    );
  }
  const rawText = await fs.promises.readFile(sceneAbsPath, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new HttpError(
      500,
      'ERR_SNAPSHOT_CORRUPT',
      `Whiteboard scene JSON for snapshot '${snap.id}' is malformed.`
    );
  }
  const validated = ExcalidrawSceneSchema.safeParse(parsed);
  if (!validated.success) {
    return { elements: [] };
  }
  return validated.data;
}

export async function registerWhiteboardRoutes(
  app: FastifyInstance,
  deps: WhiteboardRouteDeps
): Promise<void> {
  app.post<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/whiteboard/snapshots',
    { bodyLimit: WHITEBOARD_BODY_LIMIT_BYTES },
    async (request, reply) => {
      const session = deps.store.sessions.getSession(request.params.id);
      if (!session) {
        throw new HttpError(
          404,
          'ERR_SESSION_NOT_FOUND',
          `Session '${request.params.id}' not found.`
        );
      }

      const body = parseBody(SaveWhiteboardSnapshotBodySchema, request.body);
      const title = body.title ?? 'Sketch';
      const pngBuffer = decodeAndValidatePng(body.pngBase64);

      const sceneJson = JSON.stringify(body.scene);
      const sceneBuffer = Buffer.from(sceneJson, 'utf8');
      if (sceneBuffer.byteLength > MAX_SCENE_JSON_BYTES) {
        throw new HttpError(
          413,
          'ERR_SCENE_TOO_LARGE',
          `Whiteboard scene JSON (${sceneBuffer.byteLength} bytes) exceeds maximum limit of ${MAX_SCENE_JSON_BYTES} bytes.`
        );
      }

      const course = deps.store.academic.getCourse(session.courseId);
      const quartile = course ? deps.store.academic.getQuartile(course.quartileId) : null;
      const academicYear = quartile
        ? deps.store.academic.listAcademicYears().find((y) => y.id === quartile.academicYearId)
        : undefined;

      const fileStem = sanitizeFileStem(title);
      const vaultTarget = {
        year: academicYear?.label,
        quartile: quartile?.number,
        courseCode: course?.code,
        courseId: session.courseId,
      };

      const sceneMeta = await deps.vaultService.storeUpload({
        ...vaultTarget,
        originalFilename: `${fileStem}.excalidraw.json`,
        mimeType: 'application/json',
        data: sceneBuffer,
      });

      let pngMeta;
      try {
        pngMeta = await deps.vaultService.storeUpload({
          ...vaultTarget,
          originalFilename: `${fileStem}.png`,
          mimeType: 'image/png',
          data: pngBuffer,
        });
      } catch (err) {
        await fs.promises.unlink(sceneMeta.absPath).catch(() => {});
        throw err;
      }

      let saved: WhiteboardSnapshot;
      try {
        saved = deps.store.sessions.saveWhiteboardSnapshot({
          sessionId: session.id,
          courseId: session.courseId,
          title,
          sceneRelPath: sceneMeta.vaultRelPath,
          pngRelPath: pngMeta.vaultRelPath,
        });
      } catch (err) {
        await fs.promises.unlink(sceneMeta.absPath).catch(() => {});
        await fs.promises.unlink(pngMeta.absPath).catch(() => {});
        throw err;
      }

      return reply.code(201).send(toSnapshotDto(saved));
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/whiteboard/snapshots',
    async (request) => {
      const session = deps.store.sessions.getSession(request.params.id);
      if (!session) {
        throw new HttpError(
          404,
          'ERR_SESSION_NOT_FOUND',
          `Session '${request.params.id}' not found.`
        );
      }

      const snapshots = deps.store.sessions.listWhiteboardSnapshots(session.id);
      const latestSnap = deps.store.sessions.getLatestWhiteboardSnapshot(session.id);

      let latest: (ReturnType<typeof toSnapshotDto> & { scene: z.infer<typeof ExcalidrawSceneSchema> }) | null =
        null;
      if (latestSnap) {
        try {
          const scene = await readSceneJson(deps.vaultService, latestSnap);
          latest = {
            ...toSnapshotDto(latestSnap),
            scene,
          };
        } catch {
          latest = {
            ...toSnapshotDto(latestSnap),
            scene: { elements: [] },
          };
        }
      }

      return {
        snapshots: snapshots.map(toSnapshotDto),
        latest,
      };
    }
  );

  app.get<{ Params: { snapId: string } }>(
    '/api/v1/whiteboard/snapshots/:snapId',
    async (request) => {
      const snap = deps.store.sessions.getWhiteboardSnapshot(request.params.snapId);
      if (!snap) {
        throw new HttpError(
          404,
          'ERR_SNAPSHOT_NOT_FOUND',
          `Whiteboard snapshot '${request.params.snapId}' not found.`
        );
      }

      const query = parseQuery(GetSnapshotQuerySchema, request.query);
      const scene = await readSceneJson(deps.vaultService, snap);

      let pngBase64: string | undefined;
      if (query.includePngBase64) {
        const pngAbsPath = deps.vaultService.resolveVaultPath(snap.pngRelPath);
        if (!fs.existsSync(pngAbsPath)) {
          throw new HttpError(
            404,
            'ERR_SNAPSHOT_FILE_MISSING',
            `Whiteboard PNG file missing for snapshot '${snap.id}'.`
          );
        }
        pngBase64 = (await fs.promises.readFile(pngAbsPath)).toString('base64');
      }

      return {
        ...toSnapshotDto(snap),
        scene,
        ...(pngBase64 !== undefined ? { pngBase64 } : {}),
      };
    }
  );

  app.get<{ Params: { snapId: string } }>(
    '/api/v1/whiteboard/snapshots/:snapId/png',
    async (request, reply) => {
      const snap = deps.store.sessions.getWhiteboardSnapshot(request.params.snapId);
      if (!snap) {
        throw new HttpError(
          404,
          'ERR_SNAPSHOT_NOT_FOUND',
          `Whiteboard snapshot '${request.params.snapId}' not found.`
        );
      }

      const pngAbsPath = deps.vaultService.resolveVaultPath(snap.pngRelPath);
      if (!fs.existsSync(pngAbsPath)) {
        throw new HttpError(
          404,
          'ERR_SNAPSHOT_FILE_MISSING',
          `Whiteboard PNG file missing for snapshot '${snap.id}'.`
        );
      }

      reply.header('Cache-Control', 'private, max-age=3600');
      return reply.type('image/png').send(fs.createReadStream(pngAbsPath));
    }
  );
}
