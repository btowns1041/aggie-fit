// The real marks this film shows: written by scripts/logos.mjs from public/logos/logos.json, which keeps each mark's
// source, licence and trademark owner. Do not edit by hand: node scripts/logos.mjs get <name...> adds marks.
// <Brand name="gmail" /> finds its row here by any of its keys and draws the full-colour file (tone 'dark': the
// .dark file on a dark ground); a name with no row falls back to the one-colour Simple Icons glyph.
export type LogoFile = { src: string; aspect: number };
export type LogoEntry = { name: string; tone: string; tile: string; keys?: string[]; files: Partial<Record<'mark' | 'markDark' | 'wordmark' | 'wordmarkDark' | 'mono' | 'white' | 'black', LogoFile>> };

export const LOGOS: Record<string, LogoEntry> = {};
