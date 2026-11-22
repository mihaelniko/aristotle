import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ARCHIVE_SEARCH_ENTITY_TYPES,
  type ArchiveSearchEntityType,
  type DomainStore,
} from '@aristotle/domain-store';
import { parseQuery } from '../http-utils.js';

export interface ArchiveRouteDeps {
  store: DomainStore;
}

const ArchiveEntityTypeSchema = z.enum(ARCHIVE_SEARCH_ENTITY_TYPES);

const ArchiveTypesParamSchema = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((value): string[] | undefined => {
    if (value === undefined) return undefined;
    const rawList = Array.isArray(value) ? value : [value];
    const items = rawList
      .flatMap((entry) => entry.split(','))
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    return items.length > 0 ? items : undefined;
  })
  .pipe(z.array(ArchiveEntityTypeSchema).optional());

const ArchiveSearchQuerySchema = z.object({
  q: z.string().max(500).optional(),
  query: z.string().max(500).optional(),
  quartileId: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(),
  courseId: z.string().min(1).optional(),
  archivedOnly: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .optional()
    .transform((v) => v === true || v === 'true' || v === '1'),
  types: ArchiveTypesParamSchema,
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export async function registerArchiveRoutes(
  app: FastifyInstance,
  deps: ArchiveRouteDeps
): Promise<void> {
  app.get('/api/v1/archive/quartiles', async () => {
    const quartiles = deps.store.archive.listQuartileSummaries();
    return { quartiles };
  });

  app.get('/api/v1/archive/search', async (request) => {
    const parsed = parseQuery(ArchiveSearchQuerySchema, request.query);
    const searchTerm = parsed.q?.trim() ? parsed.q : parsed.query;
    const types: ArchiveSearchEntityType[] | undefined = parsed.types;

    return deps.store.archive.searchArchive({
      query: searchTerm,
      quartileId: parsed.quartileId,
      academicYearId: parsed.academicYearId,
      courseId: parsed.courseId,
      archivedOnly: parsed.archivedOnly,
      types,
      limit: parsed.limit,
    });
  });
}
