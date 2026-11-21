import type { WsServerFrame } from '@aristotle/shared';

export interface SlideCropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RenderedSlideImage {
  base64Png: string;
  mimeType: 'image/png';
}

export interface InternalApiClient {
  emitEvent(sessionId: string, event: WsServerFrame): Promise<void>;
  renderSlidePage(
    assetId: string,
    pageNumber: number,
    crop?: SlideCropRect
  ): Promise<RenderedSlideImage | null>;
}

export interface InternalApiClientOptions {
  apiUrl?: string;
  internalToken?: string;
  fetchImpl?: typeof fetch;
}

function buildAuthHeaders(internalToken?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  if (internalToken) {
    headers['X-Aristotle-Internal-Token'] = internalToken;
  }
  return headers;
}

export function createInternalApiClient(
  opts: InternalApiClientOptions = {}
): InternalApiClient {
  const baseUrl = opts.apiUrl ? opts.apiUrl.replace(/\/+$/, '') : null;
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;

  return {
    async emitEvent(sessionId: string, event: WsServerFrame): Promise<void> {
      if (!baseUrl) {
        return;
      }

      const url = `${baseUrl}/internal/sessions/${encodeURIComponent(sessionId)}/events`;
      const response = await fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...buildAuthHeaders(opts.internalToken),
        },
        body: JSON.stringify(event),
      });

      if (!response.ok) {
        throw new Error(
          `Internal event emission failed (${response.status} ${response.statusText})`
        );
      }
    },

    async renderSlidePage(
      assetId: string,
      pageNumber: number,
      crop?: SlideCropRect
    ): Promise<RenderedSlideImage | null> {
      if (!baseUrl) {
        return null;
      }

      const params = new URLSearchParams();
      if (crop) {
        params.set('x', String(crop.x));
        params.set('y', String(crop.y));
        params.set('w', String(crop.w));
        params.set('h', String(crop.h));
      }
      const query = params.toString();
      const url = `${baseUrl}/internal/assets/${encodeURIComponent(assetId)}/pages/${pageNumber}${query ? `?${query}` : ''}`;

      const response = await fetchFn(url, {
        method: 'GET',
        headers: buildAuthHeaders(opts.internalToken),
      });

      if (!response.ok) {
        throw new Error(
          `Internal slide render failed (${response.status} ${response.statusText})`
        );
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        const payload = (await response.json()) as { base64Png?: unknown };
        if (typeof payload.base64Png === 'string' && payload.base64Png.length > 0) {
          return { base64Png: payload.base64Png, mimeType: 'image/png' };
        }
        return null;
      }

      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.byteLength === 0) {
        return null;
      }
      return { base64Png: bytes.toString('base64'), mimeType: 'image/png' };
    },
  };
}
