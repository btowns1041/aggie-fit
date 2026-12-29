# Aggie Fit pitch video

55 seconds, 1920x1080, 30 fps, with music and a few effects. Made with the Remotion kit from
[Cinetic](https://github.com/Leonxlnx/cinetic) (commit 3f7836b, MIT, see `CINETIC-LICENSE`).

## Render it again

```bash
npm install
node scripts/sfx.mjs get kenney-interface-click_001 kenney-interface-switch_001 kenney-interface-bong_001 kenney-rpg-cloth1 kenney-rpg-cloth4
node scripts/sfx.mjs music mixkit-better-times-are-coming-173
npx remotion render src/index.ts main out/aggie-fit-pitch-sound.mp4
```

The two `sfx.mjs` lines fetch the sound files, which stay out of git. Add `--muted` for a silent version.

Preview and scrub: `npm run studio`. The film is `src/films/main/Film.tsx`; the scenes are in `BEATS.md`.
Cinetic's own `frames.mjs check` needs a full FFmpeg install; rendering does not.

## Retake the app screens (macOS with Google Chrome)

Run the app in demo mode on port 8090 (`EXPO_PUBLIC_DATA_MODE=demo npx expo start --web --port 8090`), then:

```bash
node capture/flow.mjs student
node capture/flow.mjs kiosk
node capture/flow.mjs staff
node capture/tall.mjs
```

The kiosk result images have a time in their file names, so update those names in `Film.tsx` after a retake.
Book a class that has not ended: the student flow expects Strength 101 (4 PM) to be open.
`tall.mjs` sets the browser clock back one hour, because at 1 PM the busy-times chart's "now" label overlaps "12p".

## Credits and limits

- Screens: captures of the demo on `fix/demo-bugs`, 25 December 2026. People and numbers are sample data.
- Animated by the film: the tap dots, screen slides, Today scroll, and kiosk result fade.
- The kiosk camera view is a blank dark test feed.
- Type: Inter (SIL Open Font License). No stock images or university logos. The company logos in Cinetic's kit were removed.
- Music: "Better Times are Coming" by Alejandro Magaña (A. M.), Mixkit Stock Music Free License: fine for web video
  and ads; not for TV or radio broadcast, CDs/DVDs or video games. Effects: Kenney, CC0. See `CREDITS.md`.
- Remotion is free for individuals and small companies; larger organizations need a licence: https://remotion.dev/license
- A prototype pitch. Not affiliated with or endorsed by N.C. A&T.
