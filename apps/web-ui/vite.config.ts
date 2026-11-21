import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const ASSET_MIME_BY_EXT: Record<string, string> = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function excalidrawLocalAssetsPlugin(): Plugin {
  const req = createRequire(import.meta.url);
  const entryPath = req.resolve('@excalidraw/excalidraw');
  const prodAssetRoot = path.resolve(path.dirname(entryPath));
  let resolvedOutDir = 'dist';

  return {
    name: 'aristotle-excalidraw-local-assets',
    configResolved(config) {
      resolvedOutDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use('/excalidraw-assets', (reqObj, res, next) => {
        const rawUrl = (reqObj.url ?? '/').split('?')[0] ?? '/';
        let decodedPath: string;
        try {
          decodedPath = decodeURIComponent(rawUrl);
        } catch {
          res.statusCode = 400;
          res.end('Bad Request');
          return;
        }
        const rel = decodedPath.replace(/^\/+/, '');
        if (!rel || rel.includes('\0') || rel.split(/[\\/]+/).includes('..')) {
          next();
          return;
        }
        const candidate = path.resolve(prodAssetRoot, rel);
        if (!candidate.startsWith(`${prodAssetRoot}${path.sep}`)) {
          next();
          return;
        }
        if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
          next();
          return;
        }
        const ext = path.extname(candidate).toLowerCase();
        res.setHeader('Content-Type', ASSET_MIME_BY_EXT[ext] ?? 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        fs.createReadStream(candidate).pipe(res);
      });
    },
    writeBundle() {
      const srcFonts = path.join(prodAssetRoot, 'fonts');
      if (fs.existsSync(srcFonts)) {
        const destFonts = path.join(resolvedOutDir, 'excalidraw-assets', 'fonts');
        fs.mkdirSync(path.dirname(destFonts), { recursive: true });
        fs.cpSync(srcFonts, destFonts, { recursive: true });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), excalidrawLocalAssetsPlugin()],
  build: {
    chunkSizeWarningLimit: 2400,
    rollupOptions: {
      onwarn(warning, warn) {
        if (warning.code === 'INVALID_ANNOTATION' && warning.id?.includes('/zod/')) {
          return;
        }
        warn(warning);
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:4317',
      '/ws': {
        target: 'ws://127.0.0.1:4317',
        ws: true,
      },
    },
  },
});
