import 'dotenv/config';
import { supportChat } from './server/support-chat.ts';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  app.post('/api/support-chat', supportChat);

  app.post('/api/draft-guide', (_req: Request, res: Response) => {
    res.status(410).json({
      ok: false,
      error: 'app_side_guide_generation_disabled',
      message:
        'Application-side Expectation Guide generation is disabled. Guides are generated exclusively by n8n through the draft-guide Supabase Edge Function.',
    });
  });

  app.use((err: unknown, req: Request, res: Response, next: express.NextFunction) => {
    if (!err) {
      next();
      return;
    }
    const e = err as { type?: string; status?: number; message?: string };
    if (e.type === 'entity.too.large' || e.status === 413) {
      res.status(413).json({
        ok: false,
        error: 'payload_too_large',
        message: 'The uploaded photos are too large. Please try smaller images.',
      });
      return;
    }
    if (err instanceof SyntaxError || e.type === 'entity.parse.failed') {
      res.status(400).json({
        ok: false,
        error: 'invalid_json',
        message: 'Invalid request body sent to server.',
      });
      return;
    }
    if (req.path.startsWith('/api/')) {
      res.status(e.status && e.status >= 400 ? e.status : 500).json({
        ok: false,
        error: 'server_error',
        message: e.message || 'Server error processing request.',
      });
      return;
    }
    next(err);
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: hmrDisabled ? false : { server: httpServer },
      },
      plugins: [
        {
          name: 'safe-vite-client-ws',
          transform(code, id) {
            if (id.endsWith('/vite/dist/client/client.mjs')) {
              if (hmrDisabled) {
                return code.replace(
                  'transport.connect(createHMRHandler(handleMessage));',
                  '/* HMR disabled: skip WebSocket transport.connect */'
                );
              }
              return code.replace(
                'transport.connect(createHMRHandler(handleMessage));',
                'Promise.resolve(transport.connect(createHMRHandler(handleMessage))).catch(() => {});'
              );
            }
            return null;
          },
        },
      ],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT || 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Real Roots server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
