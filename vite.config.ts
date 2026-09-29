import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/** Dev-only: POST a data URL to /__snap?name=x and it is saved to docs/shots/x.jpg (used for automated visual checks). */
function snapshotSink(): Plugin {
  return {
    name: 'snapshot-sink',
    configureServer(server) {
      server.middlewares.use('/__snap', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
        const name = (new URL(req.url ?? '', 'http://x').searchParams.get('name') ?? 'shot').replace(/[^a-z0-9_-]/gi, '');
        let body = ''; req.on('data', (c: Buffer) => { body += c; });
        req.on('end', () => {
          const b64 = body.split(',')[1] ?? ''; const dir = path.resolve('docs/shots'); fs.mkdirSync(dir, { recursive: true });
          const f = path.join(dir, `${name}.jpg`); fs.writeFileSync(f, Buffer.from(b64, 'base64'));
          res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ok: true, file: f, bytes: fs.statSync(f).size }));
        });
      });
    },
  };
}

export default defineConfig({
  // GitHub Pages serves the site from /<repo>/; the deploy workflow sets BASE_PATH.
  base: process.env.BASE_PATH ?? '/',
  plugins: [snapshotSink()],
  server: { port: 5173, strictPort: false },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
