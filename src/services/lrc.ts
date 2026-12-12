// Parser .lrc: líneas [mm:ss.xx] texto, con multi-timestamp
// ([00:10.00][01:20.00] coro) y metadatos [ti:...] ignorados.

import type { LyricLine } from '../types';

const TIME_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

export const parseLrc = (content: string): LyricLine[] => {
  const lines: LyricLine[] = [];
  for (const raw of content.split(/\r?\n/)) {
    const times: number[] = [];
    let match: RegExpExecArray | null;
    TIME_RE.lastIndex = 0;
    while ((match = TIME_RE.exec(raw)) !== null) {
      const min = Number(match[1]);
      const sec = Number(match[2]);
      const fracRaw = match[3] ?? '0';
      const frac = Number(fracRaw) / 10 ** fracRaw.length;
      times.push(min * 60 + sec + frac);
    }
    if (times.length === 0) continue;
    const text = raw.replace(TIME_RE, '').trim();
    for (const time of times) lines.push({ time, text });
  }
  return lines
    .filter((l) => l.text.length > 0)
    .sort((a, b) => a.time - b.time);
};

// Índice de la línea activa en `seconds` (-1 si aún no empieza).
export const activeLineIndex = (lines: LyricLine[], seconds: number): number => {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= seconds) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
};

export const formatTime = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const min = Math.floor(total / 60);
  const sec = total % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
};
