// Aggie Fit pitch film. Every app screen is a capture of the running demo (public/shots); nothing is redrawn.
// Colours come from the app's src/constants/theme.ts. Copy and beats: BEATS.md.
import React from 'react';
import { AbsoluteFill, Img, Sequence, staticFile, useCurrentFrame } from 'remotion';
import { accel, approach, chain, Cues, db, fonts, Ground, live, mix, Music, settle, softShadow, Words } from '../../kit';
import { sfx } from '../../sfx';

const C = { blue: '#004684', blueDark: '#00305C', gold: '#FDB927', ground: '#F2F2F7', ink: '#0B1B2B', kiosk: '#05121F' };

// Cuts sit on the music's beat: 120 bpm, so a beat is 15 frames.
const T = {
  open: 0,
  today: 120,
  busy: 225,
  classes: 360,
  book: 435,
  upNext: 525,
  code: 615,
  rotate: 705,
  kiosk: 810,
  scan: 885,
  count: 990,
  morgan: 1080,
  deny: 1125,
  staff: 1215,
  fill: 1305,
  denied: 1395,
  lockup: 1485,
  end: 1650,
} as const;
export const JOINS = [
  { at: T.today, len: 14 }, { at: T.classes, len: 14 }, { at: T.upNext, len: 14 }, { at: T.code, len: 14 },
  { at: T.kiosk, len: 26 }, { at: T.scan, len: 12 }, { at: T.deny, len: 12 }, { at: T.staff, len: 20 }, { at: T.lockup, len: 24 },
];

const shot = (n: string) => staticFile(`shots/${n}.png`);

/** One line of framing copy; `out` is the frame it is gone by. */
const Caption: React.FC<{ text: string; at: number; out: number; x: number; y: number; w: number; color?: string; align?: 'left' | 'center'; size?: number }> = ({ text, at, out, x, y, w, color = C.ink, align = 'left', size = 68 }) => {
  const f = useCurrentFrame();
  if (f < at || f >= out) return null;
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: w, textAlign: align, fontFamily: fonts.inter, fontWeight: 540, fontSize: size, letterSpacing: '-0.022em', lineHeight: 1.14, color }}>
      <Words text={text} start={at} arrive="rise" by="line" align={align} style={{ color }} leaveAt={out - 8} leave="rise" leaveDur={8} />
    </div>
  );
};

/** A finger tap at (x, y): lands, presses, lifts. */
const Tap: React.FC<{ at: number; x: number; y: number; size?: number; color?: string }> = ({ at, x, y, size = 40, color = '0,48,92' }) => {
  const f = useCurrentFrame();
  if (f < at - 14 || f > at + 14) return null;
  const inP = approach(f, at - 14, 3);
  const out = approach(f, at + 2, 3);
  const press = 1 - 0.22 * Math.max(0, 1 - Math.abs(f - at) / 4);
  return <div style={{ position: 'absolute', left: x - size / 2, top: y - size / 2, width: size, height: size, borderRadius: size, background: `rgba(${color},0.35)`, border: `2px solid rgba(${color},0.6)`, opacity: inP * (1 - out), transform: `scale(${mix(inP, 1.7, 1) * press + out * 0.5})` }} />;
};

// ---- the phone: the screen is laid out in the app's own CSS pixels (390 x 844) ----
const SW = 390, SH = 844, TOP = 26, BZ = 11;
const PW = SW + BZ * 2, PH = SH + TOP + BZ * 2;
const Screen: React.FC<{ children: React.ReactNode; x?: number }> = ({ children, x = 0 }) => (
  <div style={{ position: 'absolute', left: 0, top: 0, width: SW, height: SH + TOP, background: C.ground, transform: `translateX(${x}px)` }}>
    <div style={{ position: 'absolute', left: 0, top: TOP, width: SW, height: SH, overflow: 'hidden' }}>{children}</div>
  </div>
);
const Shot: React.FC<{ n: string; w?: number; style?: React.CSSProperties }> = ({ n, w = SW, style }) => <Img src={shot(n)} style={{ position: 'absolute', left: 0, top: 0, width: w, ...style }} />;

const TodayTall: React.FC = () => {
  const f = useCurrentFrame();
  const y = settle(f, T.busy, 9) * 232;
  return (
    <>
      <Shot n="s2-today-tall" style={{ transform: `translateY(${-y}px)` }} />
      {/* the app's fixed tab bar, from the same screen at phone height */}
      <div style={{ position: 'absolute', left: 0, bottom: 0, width: SW, height: 56, overflow: 'hidden' }}>
        <Shot n="s2-today-tall" style={{ top: undefined, bottom: 0 }} />
      </div>
    </>
  );
};

const Phone: React.FC = () => {
  const f = useCurrentFrame();
  // camera on the phone: zoom, and the screen point held at the frame point (cx, cy)
  const S = [
    // [frame, zoom, screen y in focus, frame x, frame y]
    [0, 2.25, 326, 960, 540],
    [34, 2.18, 326, 960, 540],
    [92, 1.12, 430, 1370, 540],
    [T.today + 14, 1.12, 430, 1370, 540],
    [T.today + 60, 1.62, 330, 1370, 540],
    [T.busy, 1.64, 330, 1370, 540],
    [T.busy + 50, 1.62, 540, 1370, 540],
    [T.classes, 1.62, 540, 1370, 540],
    [T.classes + 40, 1.62, 430, 1370, 540],
    [T.book + 6, 1.64, 430, 1370, 540],
    [T.book + 46, 1.64, 300, 1370, 540],
    [T.upNext, 1.64, 300, 1370, 540],
    [T.upNext + 34, 1.64, 400, 1370, 540],
    [T.code, 1.64, 400, 1370, 540],
    [T.code + 34, 1.66, 350, 1370, 540],
    [T.kiosk - 4, 1.68, 350, 1370, 540],
    [T.kiosk + 34, 0.84, 430, 290, 580],
    [T.scan + 20, 0.85, 430, 290, 580],
  ] as const;
  const val = (i: 1 | 2 | 3 | 4) => chain(f, S.map((k) => [k[0], i === 1 ? Math.log(k[1]) : k[i]] as [number, number]));
  const z = Math.exp(val(1));
  const idle = live(f, { drift: 3, push: 0, roll: 0 });
  const leave = accel(f, T.scan + 40, 16);
  if (f >= T.scan + 57) return null;
  // screens push in from the right, as one strip
  const at = (t: number) => approach(f, t, 3);
  const pT = at(T.today), pC = at(T.classes), pB = f >= T.book + 7, pU = at(T.upNext), pQ = at(T.code), pR = approach(f, T.rotate, 2.5);
  const slide = (inP: number, outP: number) => (1 - inP) * SW - outP * SW * 0.35;
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: PW, height: PH, transformOrigin: '0 0', transform: `translate(${val(3) - (PW / 2) * z + idle.x - leave * 700}px, ${val(4) - (val(2) + TOP + BZ) * z + idle.y}px) scale(${z})`, borderRadius: 50, background: '#111214', boxShadow: softShadow(6, C.ground) }}>
      <div style={{ position: 'absolute', left: BZ, top: BZ, width: SW, height: SH + TOP, borderRadius: 40, overflow: 'hidden', background: C.ground }}>
        {f < T.today + 40 && <Screen x={-pT * SW * 0.35}><Shot n="s6-qr-a" /></Screen>}
        {f >= T.today && f < T.classes + 40 && <Screen x={slide(pT, pC)}><TodayTall /></Screen>}
        {f >= T.classes && f < T.upNext + 40 && (
          <Screen x={slide(pC, pU)}>
            <Shot n={pB ? 's4-booked' : 's3-classes'} />
            {!pB && <Tap at={T.book} x={324} y={465} />}
          </Screen>
        )}
        {f >= T.upNext && f < T.code + 40 && <Screen x={slide(pU, pQ)}><Shot n="s5-today-upnext" /></Screen>}
        {f >= T.code && (
          <Screen x={slide(pQ, 0)}>
            <Shot n="s6-qr-a" />
            {f >= T.rotate && <Shot n="s7-qr-b" style={{ opacity: pR }} />}
          </Screen>
        )}
      </div>
    </div>
  );
};

// ---- the kiosk: tablet at the app's 1180 x 820 ----
const KW = 1180, KH = 820;
const Result: React.FC<{ n: string; at: number; out: number }> = ({ n, at, out }) => {
  const f = useCurrentFrame();
  if (f < at || f >= out + 10) return null;
  const p = approach(f, at, 2);
  const q = approach(f, out, 2);
  return <Img src={shot(n)} style={{ position: 'absolute', inset: 0, width: KW, height: KH, opacity: p * (1 - q), transform: `scale(${mix(p, 0.94, 1)})` }} />;
};
const Kiosk: React.FC = () => {
  const f = useCurrentFrame();
  if (f < T.kiosk || f >= T.staff + 24) return null;
  const inP = approach(f, T.kiosk, 6);
  const S = [
    // [frame, zoom, focus x, focus y, frame x, frame y]
    [T.kiosk, 0.92, KW / 2, KH / 2, 1205, 600],
    [T.scan + 38, 0.93, KW / 2, KH / 2, 1205, 600],
    [T.scan + 74, 1.02, KW / 2, KH / 2, 960, 600],
    [T.count, 1.03, KW / 2, KH / 2, 960, 600],
    [T.count + 34, 2.3, 985, 150, 960, 600],
    [T.morgan - 14, 2.34, 985, 150, 960, 600],
    [T.morgan + 20, 1.02, KW / 2, KH / 2, 960, 600],
    [T.staff, 1.05, KW / 2, KH / 2, 960, 600],
  ] as const;
  const v = (i: 1 | 2 | 3 | 4 | 5) => chain(f, S.map((k) => [k[0], i === 1 ? Math.log(k[1]) : k[i]] as [number, number]));
  const z = Math.exp(v(1));
  const b = 16;
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: 0, top: 0, width: KW + b * 2, height: KH + b * 2, transformOrigin: '0 0', transform: `translate(${v(4) - (v(2) + b) * z + (1 - inP) * 1500}px, ${v(5) - (v(3) + b) * z}px) scale(${z})`, borderRadius: 38, background: '#23272E', boxShadow: '0 0 0 1px rgba(255,255,255,0.12)' }}>
        <div style={{ position: 'absolute', left: b, top: b, width: KW, height: KH, borderRadius: 24, overflow: 'hidden', background: C.kiosk }}>
          <Img src={shot(f < T.scan + 20 ? 'k1-idle' : 'k3-after')} style={{ position: 'absolute', inset: 0, width: KW, height: KH }} />
          <Tap at={T.scan - 3} x={386} y={770} size={52} color="253,185,39" />
          <Tap at={T.deny - 3} x={654} y={770} size={52} color="253,185,39" />
          <Result n="k2-jordan-07-687ms" at={T.scan} out={T.count} />
          <Result n="k4-morgan-07-447ms" at={T.deny} out={T.end} />
        </div>
      </div>
    </AbsoluteFill>
  );
};

// ---- the staff dashboard: the page's own column, moving down the real page ----
const Staff: React.FC = () => {
  const f = useCurrentFrame();
  if (f < T.staff || f >= T.lockup + 26) return null;
  const p = approach(f, T.staff, 5);
  const z = 1.6, left = 396, w = 648;
  const y = chain(f, [[T.staff, 0], [T.staff + 50, 6], [T.fill - 12, 14], [T.fill + 26, 710], [T.denied - 12, 715], [T.denied + 26, 1688], [T.lockup, 1693]]);
  return (
    <AbsoluteFill style={{ background: C.ground, transform: `translateY(${(1 - p) * 1080}px)` }}>
      <div style={{ position: 'absolute', left: 800, top: 0, width: w * z, height: 1080, overflow: 'hidden' }}>
        <Img src={shot('d2-tall')} style={{ position: 'absolute', left: -left * z, top: 0, width: 1440 * z, transform: `translateY(${-y * z}px)` }} />
      </div>
      <Caption text={'Staff see\nthe day so far'} at={T.staff + 10} out={T.fill} x={130} y={440} w={640} />
      <Caption text={'Which classes\nfill up'} at={T.fill} out={T.denied} x={130} y={440} w={640} />
      <Caption text={'And why scans\nare turned away'} at={T.denied} out={T.end} x={130} y={440} w={640} />
    </AbsoluteFill>
  );
};

const Lockup: React.FC = () => {
  const f = useCurrentFrame();
  if (f < T.lockup) return null;
  const p = approach(f, T.lockup, 4);
  const bar = approach(f, T.lockup + 14, 7);
  const type = (size: number, color: string): React.CSSProperties => ({ fontFamily: fonts.inter, fontSize: size, color, textAlign: 'center' });
  return (
    <AbsoluteFill style={{ background: C.blue, transform: `translateY(${(1 - p) * 1080}px)` }}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 330, ...type(150, '#fff'), fontWeight: 600, letterSpacing: '-0.035em' }}>
        <Words text="Aggie Fit" start={T.lockup + 6} by="line" arrive="rise" align="center" style={{ color: '#fff' }} />
      </div>
      <div style={{ position: 'absolute', left: 860, top: 528, width: 200, height: 8, borderRadius: 8, background: C.gold, transform: `scaleX(${bar})` }} />
      <div style={{ position: 'absolute', left: 0, right: 0, top: 584, ...type(50, '#fff'), fontWeight: 480, letterSpacing: '-0.015em' }}>
        <Words text="A prototype pitch for Campus Recreation" start={T.lockup + 16} by="line" arrive="rise" align="center" style={{ color: '#fff' }} />
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 800, ...type(34, 'rgba(255,255,255,0.86)'), fontWeight: 450, lineHeight: 1.45, opacity: approach(f, T.lockup + 24, 5) }}>
        All people and numbers shown are sample data.
        <br />
        Not affiliated with or endorsed by N.C. A&amp;T.
      </div>
    </AbsoluteFill>
  );
};

const StudentCaptions: React.FC = () => {
  const c = { x: 130, y: 440, w: 860 };
  return (
    <>
      <Caption text={'Your gym pass,\non your phone'} at={62} out={T.today + 4} {...c} />
      <Caption text={'See how busy it is\nbefore you go'} at={T.today + 8} out={T.busy} {...c} />
      <Caption text={'And when it’s\nusually quiet'} at={T.busy + 4} out={T.classes} {...c} />
      <Caption text={'Book a class\nin one tap'} at={T.classes + 4} out={T.upNext} {...c} />
      <Caption text={'It’s up next\non your home screen'} at={T.upNext + 4} out={T.code} {...c} />
      <Caption text={'A new check-in code\nevery 30 seconds'} at={T.code + 4} out={T.kiosk} {...c} />
    </>
  );
};

const KioskCaptions: React.FC = () => {
  const c = { x: 160, y: 62, w: 1600, align: 'center' as const, color: '#fff', size: 62 };
  return (
    <>
      <Caption text="Scan in at the front desk" at={T.kiosk + 14} out={T.count} {...c} />
      <Caption text="The live count goes up by one" at={T.count + 6} out={T.morgan} {...c} />
      <Caption text="Expired memberships stop at the desk" at={T.morgan + 6} out={T.staff + 4} {...c} />
    </>
  );
};

const SampleLabel: React.FC = () => {
  const f = useCurrentFrame();
  if (f < 62 || f >= T.lockup) return null;
  const dark = f >= T.kiosk + 12 && f < T.staff + 1;
  return <div style={{ position: 'absolute', left: dark ? 60 : 130, bottom: 44, fontFamily: fonts.inter, fontSize: 28, fontWeight: 480, color: dark ? 'rgba(255,255,255,0.75)' : '#55585F', lineHeight: 1.3 }}>{dark ? <>Prototype<br />sample data</> : 'Prototype · sample data'}</div>;
};

/** The room changes from the phone's light to the kiosk's dark as the tablet arrives. */
const KioskGround: React.FC = () => {
  const f = useCurrentFrame();
  if (f < T.kiosk || f >= T.staff + 24) return null;
  const p = approach(f, T.kiosk, 4);
  return <AbsoluteFill style={{ background: '#0E2236', transform: `translateX(${(1 - p) * 1920}px)` }} />;
};

/** Music starts at 10.63 s so its lift (40.13 s) lands on the green scan. Effects are few and quiet; none on the ending. */
const Sound: React.FC = () => (
  <>
    <Music src="music/bed.mp3" startFrom={10.63} volume={db(-4)} fadeIn={12} fadeOut={105} />
    <Cues
      cues={[
        { at: T.book, ...sfx['kenney-interface-click_001'], volume: db(-8) },
        { at: T.rotate, ...sfx['kenney-interface-switch_001'], volume: db(-10) },
        { at: T.kiosk + 5, ...sfx['kenney-rpg-cloth1'], volume: db(-8) },
        { at: T.scan, ...sfx['kenney-interface-bong_001'], volume: db(-7) },
        { at: T.deny, ...sfx['kenney-interface-bong_001'], volume: db(-7), rate: 0.65 },
        { at: T.staff + 4, ...sfx['kenney-rpg-cloth4'], volume: db(0) },
      ]}
    />
  </>
);

export const Film: React.FC = () => (
  <AbsoluteFill>
    <Ground color={C.ground} />
    <StudentCaptions />
    <KioskGround />
    <Kiosk />
    <Phone />
    {/* a plain band keeps the caption clear of the tablet when it is close up */}
    <Sequence from={T.count} durationInFrames={T.staff + 24 - T.count} layout="none"><Band /></Sequence>
    <KioskCaptions />
    <Staff />
    <SampleLabel />
    <Lockup />
    <Sound />
  </AbsoluteFill>
);

function Band() {
  const f = useCurrentFrame() + T.count;
  const p = approach(f, T.count, 4) * (1 - approach(f, T.morgan - 4, 5));
  return <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 176, background: '#0E2236', transform: `translateY(${(p - 1) * 176}px)` }} />;
}

export const duration = T.end;
