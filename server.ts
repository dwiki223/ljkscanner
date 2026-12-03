import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  formatServerErrorMessage,
  isServerGeminiConfigured,
  processEssayGradeRequest,
  processOcrGradeRequest,
} from './server/ocrEngine.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=*, microphone=()');
    next();
  });
  app.use(express.json({ limit: '25mb' }));

  app.options('/api/*', (_req, res) => {
    res.sendStatus(204);
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, runtime: 'node', aiConfigured: isServerGeminiConfigured() });
  });

  app.post('/api/essay/grade', async (req, res) => {
    const out = await processEssayGradeRequest(req.body);
    res.status(out.status).json(out.body);
  });

  app.post('/api/ocr/grade', async (req, res) => {
    const out = await processOcrGradeRequest(req.body);
    res.status(out.status).json(out.body);
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  // Ensure JSON parse / payload-too-large / API errors always return JSON instead of HTML
  app.use(
    (
      err: { status?: number; type?: string; message?: unknown },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      const status = err.status || (err.type === 'entity.too.large' ? 413 : 500);
      const message =
        err.type === 'entity.too.large'
          ? 'Ukuran foto/PDF LJK terlalu besar untuk diproses. Kompres atau ambil ulang foto.'
          : formatServerErrorMessage(err.message ?? err, 'Terjadi kesalahan pada server.');
      res.status(status).json({ error: message });
    },
  );

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build belum tersedia.');
      }
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`LJKScan server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
