// Auto-sincronía de letra: busca en LRCLIB versiones
// sincronizadas de la misma canción y, solo con evidencia
// fuerte (ver autoSyncCore), deriva el offset del cliente.
// API verificada contra spo (LyricsFetcher.js): base
// https://lrclib.net/api, GET /search?q=..., campos trackName,
// artistName, duration (segundos), syncedLyrics.

import type { LyricLine, Track } from '../types';
import { parseLrc } from './lrc';
import {
  decideAutoOffset,
  normalizeLyricText,
  type AutoSyncCandidate,
} from './autoSyncCore';

type LrclibResult = {
  trackName?: string;
  artistName?: string;
  duration?: number;
  syncedLyrics?: string | null;
  instrumental?: boolean;
};

const similar = (a: string, b: string): boolean => {
  const na = normalizeLyricText(a);
  const nb = normalizeLyricText(b);
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
};

export type AutoSyncResult = {
  offset: number | null;
  // false si no se pudo consultar (sin red / LRCLIB caído):
  // eso no se cachea como "revisada", se reintenta otra sesión.
  conclusive: boolean;
};

export const detectAutoOffset = async (
  track: Track,
  localLines: LyricLine[],
  audioDuration: number,
): Promise<AutoSyncResult> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const query = encodeURIComponent(`${track.artist} ${track.title}`);
    const res = await fetch(`https://lrclib.net/api/search?q=${query}`, {
      headers: { 'User-Agent': 'SPlay/1.0 (reproductor local de spo)' },
      signal: controller.signal,
    });
    if (!res.ok) return { offset: null, conclusive: false };
    const results = (await res.json()) as LrclibResult[];
    if (!Array.isArray(results)) return { offset: null, conclusive: false };
    const candidates: AutoSyncCandidate[] = [];
    for (const result of results.slice(0, 20)) {
      if (!result.syncedLyrics || result.instrumental) continue;
      if (typeof result.duration !== 'number' || result.duration <= 0) continue;
      if (!similar(result.trackName ?? '', track.title)) continue;
      if (!similar(result.artistName ?? '', track.artist)) continue;
      const lines = parseLrc(result.syncedLyrics);
      if (lines.length >= 8) candidates.push({ duration: result.duration, lines });
    }
    const decision = decideAutoOffset(localLines, candidates, audioDuration);
    return { offset: decision ? decision.offset : null, conclusive: true };
  } catch {
    // Sin red o LRCLIB caído: no pasa nada, offset queda como está.
    return { offset: null, conclusive: false };
  } finally {
    clearTimeout(timer);
  }
};
