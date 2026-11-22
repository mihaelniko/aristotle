import { z } from 'zod';
import { IcsConnectorError } from '@aristotle/tue-connectors';
import { PdfServiceError } from './services/pdf-service.js';
import { VaultServiceError } from './services/vault-service.js';

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function parseBody<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new HttpError(400, 'ERR_VALIDATION', 'Invalid request payload.', result.error.issues);
  }
  return result.data;
}

export function parseQuery<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new HttpError(400, 'ERR_VALIDATION', 'Invalid query parameters.', result.error.issues);
  }
  return result.data;
}

export function mapErrorToHttp(err: unknown): {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
} {
  if (err instanceof HttpError) {
    return {
      statusCode: err.statusCode,
      code: err.code,
      message: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
    };
  }

  if (err instanceof VaultServiceError) {
    const statusCode = err.code === 'ERR_FILE_TOO_LARGE' ? 413 : 400;
    return { statusCode, code: err.code, message: err.message };
  }

  if (err instanceof PdfServiceError) {
    const statusCode =
      err.code === 'ERR_PDF_NOT_FOUND'
        ? 404
        : err.code === 'ERR_INVALID_PAGE_NUMBER' ||
            err.code === 'ERR_INVALID_DPI' ||
            err.code === 'ERR_INVALID_CROP' ||
            err.code === 'ERR_INVALID_ASSET_ID'
          ? 400
          : 500;
    return { statusCode, code: err.code, message: err.message };
  }

  if (err instanceof IcsConnectorError) {
    const statusCode =
      err.code === 'ERR_ICS_INVALID_URL' ||
      err.code === 'ERR_ICS_SSRF_BLOCKED' ||
      err.code === 'ERR_ICS_PARSE_FAILED'
        ? 400
        : err.code === 'ERR_ICS_TOO_LARGE'
          ? 413
          : err.code === 'ERR_ICS_TIMEOUT'
            ? 504
            : 502;
    return { statusCode, code: err.code, message: err.message };
  }

  if (err instanceof Error) {
    const domainCode = (err as { code?: unknown }).code;
    const message = err.message;
    if (typeof domainCode === 'string') {
      if (domainCode.endsWith('_NOT_FOUND')) {
        return { statusCode: 404, code: domainCode, message };
      }
      if (domainCode === 'ERR_CROSS_COURSE_DENIED') {
        return { statusCode: 403, code: domainCode, message };
      }
      if (
        domainCode === 'ERR_PROPOSAL_ALREADY_RESOLVED' ||
        domainCode === 'ERR_CONCEPT_CYCLE' ||
        domainCode === 'ERR_EXAM_NOT_SUBMITTED' ||
        domainCode === 'ERR_ATTEMPT_ALREADY_SUBMITTED'
      ) {
        return { statusCode: 409, code: domainCode, message };
      }
      if (
        domainCode === 'ERR_ATTEMPT_GATE_REQUIRED' ||
        domainCode === 'ERR_HINT_CEILING_EXCEEDED' ||
        domainCode === 'ERR_HINT_TIER_JUMP' ||
        domainCode === 'ERR_INVALID_MAPPING' ||
        domainCode === 'ERR_INVALID_SYNTHETIC_EXAM' ||
        domainCode === 'ERR_MISSING_SOURCE_CITATIONS' ||
        domainCode === 'ERR_INVALID_ATTEMPT' ||
        domainCode === 'ERR_EXAM_SCOPE_MISMATCH' ||
        domainCode === 'ERR_INVALID_PAGE_RANGE'
      ) {
        return { statusCode: 400, code: domainCode, message };
      }
    }

    const fastifyStatus = (err as { statusCode?: unknown }).statusCode;
    if (typeof fastifyStatus === 'number' && fastifyStatus >= 400 && fastifyStatus < 600) {
      return {
        statusCode: fastifyStatus,
        code: typeof domainCode === 'string' ? domainCode : 'ERR_HTTP',
        message,
      };
    }

    return {
      statusCode: 500,
      code: 'ERR_INTERNAL',
      message,
    };
  }

  return {
    statusCode: 500,
    code: 'ERR_INTERNAL',
    message: String(err),
  };
}
