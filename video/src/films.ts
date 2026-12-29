// The films in this project. Each registers as its own composition (and is reachable by the Sheet).
import type React from 'react';
import { Film, duration } from './films/main/Film';

export const FILMS: Record<string, { component: React.FC; duration: number; fps: number; width?: number; height?: number }> = {
  // a vertical film: add width: 1080, height: 1920 (and lay the film out for that frame)
  main: { component: Film, duration, fps: 30 },
};
