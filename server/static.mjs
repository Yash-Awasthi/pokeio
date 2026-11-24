// Static file serving, separated from the game loop so it can be tested on its own.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.css': 'text/css',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
};

// Text goes out gzipped: the browser is the only reader and the CPU is paid once per file version.
const COMPRESSIBLE = /^(?:text\/|application\/(?:json|javascript))/;
const gzipped = new Map();

function gzipFor(file, buf, stat) {
  const key = file + ':' + stat.mtimeMs;
  let gz = gzipped.get(key);
  if (!gz) {
    gz = zlib.gzipSync(buf, { level: 6 });
    if (gzipped.size > 200) gzipped.clear();
    gzipped.set(key, gz);
  }
  return gz;
}

// Serves `public/` at the root, plus `shared/` and `data/` under their own names. Nothing outside those trees,
// which is the traversal guard: the resolved path must stay inside one of the allowed directories.
export function makeStaticHandler({ root, allow = ['public', 'shared', 'data'] }) {
  const dirs = allow.map(d => path.join(root, d));
  return (req, res) => {
    let url;
    try {
      url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      res.writeHead(400);
      return res.end('bad request');
    }
    if (url === '/') url = '/index.html';
    const top = /^\/(shared|data)\//.test(url) ? root : dirs[0];
    const file = path.join(top, path.normalize(url));
    if (!dirs.some(d => file.startsWith(d + path.sep))) {
      res.writeHead(403);
      return res.end('forbidden');
    }
    fs.stat(file, (err, stat) => {
      if (err) {
        res.writeHead(404);
        return res.end('not found');
      }
      fs.readFile(file, (err, buf) => {
        if (err) {
          res.writeHead(404);
          return res.end('not found');
        }
        const type = MIME[path.extname(file)] || 'application/octet-stream';
        const wanted = /\bgzip\b/.test(String(req.headers?.['accept-encoding'] || ''));
        if (wanted && COMPRESSIBLE.test(type) && buf.length > 1024) {
          const gz = gzipFor(file, buf, stat);
          res.writeHead(200, {
            'Content-Type': type,
            'Content-Encoding': 'gzip',
            Vary: 'Accept-Encoding',
            'Content-Length': gz.length,
          });
          return res.end(gz);
        }
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length });
        res.end(buf);
      });
    });
  };
}
