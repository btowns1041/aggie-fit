import { launch, sleep } from './cdp.mjs';
const part = process.argv[2];
const OUT = new URL('../public/shots/', import.meta.url).pathname;
const URL0 = 'http://localhost:8090';
const p = await launch({ student: 9341, kiosk: 9342, staff: 9343 }[part]);
const until = async (s, ms = 25000) => { const t = Date.now(); while (Date.now() - t < ms) { if ((await p.text())?.includes(s)) return; await sleep(100); } throw new Error(`timed out waiting for "${s}"`); };
const seq = async (name, n) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { const t = Date.now() - t0; await p.shot(`${OUT}${name}-${String(i).padStart(2, '0')}-${t}ms.png`); } };
try {
  if (part === 'student') {
    await p.size(390, 844, 3, true);
    await p.goto(URL0, 0); await until('Jordan Smith'); await sleep(800); await p.shot(OUT + 's1-welcome.png');
    await p.click('Continue as Jordan Smith'); await until('Ready to work out?'); await sleep(1500); await p.shot(OUT + 's2-today.png');
    await p.click('Classes'); await until('Strength 101'); await sleep(1000); await p.shot(OUT + 's3-classes.png');
    console.log('book', JSON.stringify(await p.find('Book Strength 101')), await p.evaluate(`[...document.querySelectorAll('[role=button]')].map(e=>e.getAttribute('aria-label')||e.innerText).join(' | ')`));
    console.log('tap', JSON.stringify(await p.click('Book', true))); await sleep(1500); await p.shot(OUT + 's4-booked.png'); console.log('AFTER BOOK\n' + (await p.text()).split('FREE FOR STUDENTS')[1]);
    await p.click('Today'); await sleep(1200); await p.shot(OUT + 's5-today-upnext.png');
    await p.click('Check-In'); await until('New code in'); await sleep(800); await p.shot(OUT + 's6-qr-a.png');
    await sleep((30 - (Date.now() / 1000) % 30) * 1000 + 1200); await p.shot(OUT + 's7-qr-b.png');
  }
  if (part === 'kiosk') {
    await p.size(1180, 820, 2);
    await p.goto(URL0 + '/kiosk', 0); await until('Jordan’s phone'); await sleep(1500); await p.shot(OUT + 'k1-idle.png');
    await p.click('Jordan’s phone'); await seq('k2-jordan', 8); console.log((await p.text()).slice(-160));
    await sleep(5000); await p.shot(OUT + 'k3-after.png');
    await p.click('Morgan (expired)'); await seq('k4-morgan', 8); console.log((await p.text()).slice(-160));
  }
  if (part === 'staff') {
    await p.size(1440, 900, 2);
    await p.goto(URL0, 0); await until('Avery Campbell'); await sleep(500);
    await p.click('Open the staff dashboard as Avery Campbell'); await sleep(3500); await p.shot(OUT + 'd1-top.png');
    console.log(await p.text());
    await p.size(1440, 2600, 2); await sleep(1500); await p.shot(OUT + 'd2-tall.png');
  }
} catch (e) { console.error(part, e); await p.shot(`${OUT}error-${part}.png`); console.log(await p.text()); }
finally { await p.close(); }
