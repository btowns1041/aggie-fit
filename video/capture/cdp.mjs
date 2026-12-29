// Minimal Chrome DevTools driver: installed Chrome, own profile, no packages.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A plain dark clip as the fake camera, so the kiosk shows its real viewfinder over an empty view. */
function darkClip() {
  const file = path.join(HERE, 'dark.y4m');
  const w = 640, h = 480;
  const frame = Buffer.concat([Buffer.from('FRAME\n'), Buffer.alloc(w * h, 30), Buffer.alloc((w * h) / 4, 136), Buffer.alloc((w * h) / 4, 122)]);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${h} F10:1 Ip A1:1 C420\n`), ...Array(10).fill(frame)]));
  return file;
}

export async function launch(port = 9333) {
  const profile = path.join(HERE, `profile-${port}`);
  const proc = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run',
    '--hide-scrollbars', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${darkClip()}`, 'about:blank',
  ], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 50 && !targets; i++) {
    await sleep(200);
    targets = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => null);
  }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const waiting = new Map();
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { const w = waiting.get(d.id); waiting.delete(d.id); d.error ? w.reject(new Error(d.error.message)) : w.resolve(d.result); }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { waiting.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  await send('Page.enable');
  await send('Runtime.enable');
  const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
  const page = {
    send, evaluate,
    size: (width, height, scale, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile }),
    goto: async (url, wait = 4000) => { await send('Page.navigate', { url }); await sleep(wait); },
    text: () => evaluate('document.body.innerText'),
    /** Centre of the last visible element whose aria-label or own text contains `s`. */
    find: (s) => evaluate(`(() => { const s=${JSON.stringify(s)}; const els=[...document.querySelectorAll('*')].filter(e=>{const r=e.getBoundingClientRect(); return r.width&&r.height&&((e.getAttribute('aria-label')||'').includes(s)||[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.includes(s)));}); const e=els.at(-1); if(!e) return null; e.scrollIntoView({block:'nearest'}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height}; })()`),
    /** Centre of the first visible button whose whole text is `s`. */
    findExact: (s) => evaluate(`(() => { const e=[...document.querySelectorAll('[role=button],button')].find(e=>{const r=e.getBoundingClientRect(); return r.width&&(e.innerText||'').trim()===${JSON.stringify(s)};}); if(!e) return null; e.scrollIntoView({block:'nearest'}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height}; })()`),
    click: async (s, exact = false) => {
      const p = exact ? await page.findExact(s) : await page.find(s);
      if (!p) throw new Error(`not found: ${s}`);
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
      return p;
    },
    shot: async (file) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); },
    close: async () => { await send('Browser.close').catch(() => {}); proc.kill(); },
  };
  return page;
}
