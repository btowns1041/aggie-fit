import { launch, sleep } from './cdp.mjs';
const p = await launch(9344);
const until = async (s, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { if ((await p.text())?.includes(s)) return; await sleep(150); } throw new Error('timeout ' + s); };
try {
  for (let i = 0; i < 60 && !(await fetch('http://localhost:8090').then((r) => r.ok).catch(() => 0)); i++) await sleep(500);
  await p.size(390, 1240, 3, true);
  // One hour back: at 1 PM the chart's "now" label overlaps "12p".
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const R = Date, S = Number(${3600_000}); globalThis.Date = class extends R { constructor(...a) { a.length ? super(...a) : super(R.now() - S); } static now() { return R.now() - S; } }; }` });
  await p.goto('http://localhost:8090', 0); await until('Jordan Smith'); await sleep(800);
  await p.click('Continue as Jordan Smith'); await until('Ready to work out?'); await sleep(2000);
  await p.shot(new URL('../public/shots/s2-today-tall.png', import.meta.url).pathname); console.log((await p.text()).slice(-420));
} finally { await p.close(); }
