import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2'
};

function json(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'content-type, authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  });
  res.end(JSON.stringify(body));
}

function addMinutes(time, minutes) {
  const [h, m] = time.split(':').map(Number);
  const total = (h * 60 + m + minutes) % 1440;
  return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}

function localDate(date) {
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
}

function mockDecision(context, scenario) {
  if (!context || !Array.isArray(context.plans) || !context.plans.length) return 'OK';
  const plans = context.plans.filter(p => p.status === 'todo');
  if (!plans.length) return 'OK';
  // Use the requesting page's clock, including when an offline test freezes time.
  const now = new Date(context.now ?? Date.now());
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const firstAt = new Date(now.getTime() + 5 * 60000);
  let date = localDate(firstAt);
  let start = String(firstAt.getHours()).padStart(2, '0') + ':' + String(firstAt.getMinutes()).padStart(2, '0');
  if (now.getHours() >= 22) { date = localDate(tomorrow); start = '08:30'; }
  const chosen = plans.slice(0, Math.min(2, plans.length));
  const order = chosen.map((p, index) => {
    let s = index === 0 ? start : '10:30';
    let d = index === 0 ? date : localDate(tomorrow);
    if (scenario === 'conflict') {
      // Deterministic overlap: both suggested blocks start at the same time.
      d = localDate(tomorrow);
      s = '08:30';
    }
    return {
      plan_id: p.id,
      rank: index + 1,
      suggested_date: d,
      suggested_start: s,
      duration_min: Math.max(5, Math.min(120, p.durationMin || 45)),
      why: index === 0 ? '今天最值得先推进的一项。' : '放到明天上午，给今天留出余量。'
    };
  });
  const first = chosen[0];
  return {
    verdict: scenario === 'conflict' ? '先做主线，冲突项需要你确认。' : '先做「' + first.title + '」，其他都可以等。',
    summary: '报告明天上午截止，今晚先把提纲搭起来。阅读和整理材料放到明天上午，避免今晚排得太满。',
    order,
    next_action: { plan_id: first.id, action: '先做 25 分钟，不切换任务', minutes: 25 },
    warnings: now.getHours() >= 21 ? ['今晚剩余时间不多，注意给明早留余量。'] : [],
    defer: plans.slice(3, 5).map(p => ({ plan_id: p.id, reason: '当前时间不够，先放到后面。' }))
  };
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256 * 1024) throw new Error('too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

let lastCourseRequest = null;
export function createRixuServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'content-type, authorization',
          'Access-Control-Allow-Methods': 'POST, OPTIONS'
        });
        res.end();
        return;
      }
      if (req.method === 'GET' && url.pathname === '/mock-courses/last') {
        return json(res, 200, lastCourseRequest || { hasImage: false });
      }
      if (req.method === 'POST' && url.pathname.startsWith('/mock-courses') && url.pathname.endsWith('/chat/completions')) {
        const raw = await readBody(req);
        const payload = raw ? JSON.parse(raw) : {};
        const user = Array.isArray(payload.messages) ? payload.messages.find(m => m.role === 'user') : null;
        const content = Array.isArray(user?.content) ? user.content : [];
        const image = content.find(p => p.type === 'image_url')?.image_url?.url || '';
        const text = content.find(p => p.type === 'text')?.text || '';
        if (url.pathname.includes('slow')) await new Promise(resolve => setTimeout(resolve, 2200));
        lastCourseRequest = { hasImage: image.startsWith('data:image/'), imagePrefix: image.slice(0, 30), textLength: text.length };
        const now = new Date();
        const isoDay = now.getDay() === 0 ? 7 : now.getDay();
        if (url.pathname.includes('mock-courses-candidate')) {
          return json(res, 200, { choices: [{ message: { content: JSON.stringify({
            courses: [{ title: '候选作息课', weekday: isoDay, timeMode: 'periods', periods: [5, 6],
              start: null, durationMin: null, location: '识别楼 301', weeks: [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20] }],
            warnings: [], unresolvedItems: [],
            scheduleCandidate: { mode: 'winter', summerStart: '05-01', winterStart: '10-01',
              winter: [{ period: 5, start: '15:00', end: '15:45' }, { period: 6, start: '15:50', end: '16:35' }],
              summer: [{ period: 5, start: '15:00', end: '15:45' }, { period: 6, start: '15:50', end: '16:35' }] }
          }) } }] });
        }
        if (url.pathname.includes('mock-courses-multi')) {
          return json(res, 200, { choices: [{ message: { content: JSON.stringify({
            courses: [{ title: '多图节次课', weekday: isoDay, timeMode: 'periods', periods: [5, 6],
              start: null, durationMin: null, location: '识别楼 201', weeks: [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20] }],
            warnings: [], unresolvedItems: []
          }) } }] });
        }
        return json(res, 200, { choices: [{ message: { content: JSON.stringify({
          courses: [{ title: '图片识别课程', weekday: isoDay, start: '08:00', end: '09:40', location: '识别楼 101', weeks: [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20] }],
          warnings: []
        }) } }] });
      }
      if (req.method === 'POST' && url.pathname.startsWith('/mock') && url.pathname.endsWith('/chat/completions')) {
        const raw = await readBody(req);
        const payload = raw ? JSON.parse(raw) : {};
        const scenario = url.pathname.includes('conflict') ? 'conflict' : url.pathname.includes('slow') ? 'slow' : 'normal';
        if (url.pathname.startsWith('/mock-401')) return json(res, 401, { error: { message: 'invalid api key' } });
        if (url.pathname.startsWith('/mock-parse')) return json(res, 200, { choices: [{ message: { content: 'not json' } }] });
        if (scenario === 'slow') await new Promise(resolve => setTimeout(resolve, 2500));
        const context = (() => {
          try {
            const user = payload.messages?.find(m => m.role === 'user');
            return user ? JSON.parse(user.content) : null;
          } catch { return null; }
        })();
        const decision = mockDecision(context, scenario);
        return json(res, 200, { choices: [{ message: { content: typeof decision === 'string' ? decision : JSON.stringify(decision) } }] });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405); res.end('Method not allowed'); return;
      }
      let pathname = decodeURIComponent(url.pathname);
      if (pathname === '/' || pathname === '') pathname = '/index.html';
      const file = path.resolve(dist, '.' + pathname);
      if (!file.startsWith(dist + path.sep) && file !== dist) {
        res.writeHead(403); res.end('Forbidden'); return;
      }
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      if (!res.headersSent) json(res, 500, { error: { message: 'mock server error' } });
      else res.end();
    }
  });
}

export async function startRixuServer(port = 0) {
  const server = createRixuServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { server, port: server.address().port };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { server, port } = await startRixuServer(Number(process.env.PORT || 4173));
  console.log('RIXU_PREVIEW http://127.0.0.1:' + port);
  console.log('mock AI: http://127.0.0.1:' + port + '/mock/v1');
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
