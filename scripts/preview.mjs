// 画面だけをこのPCで確認するための簡易サーバー（データは本番の Supabase を使います）
import http from 'http';
import fs from 'fs';
import path from 'path';
const root = path.resolve('public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const file = p === '/cards.js' ? path.resolve('supabase/functions/_shared/cards.js') : path.join(root, p);
  if (!file.startsWith(process.cwd())) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(5173, () => console.log('http://localhost:5173'));
