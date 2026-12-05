import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './src/server/app.ts';
import { initDatabase } from './src/server/db.ts';
import { startDailyBackupScheduler } from './src/server/services/backupService.ts';

async function startServer() {
  const { db } = initDatabase();
  const app = createApiApp(db);

  const isProd = process.env.NODE_ENV === 'production';
  const PORT = Number(process.env.DEFAULT_APP_PORT || 3000);

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  startDailyBackupScheduler(db);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Jamal Frozen Food POS server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
