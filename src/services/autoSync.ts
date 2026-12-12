// Auto-sincronía de letra: busca en LRCLIB versiones
// sincronizadas de la misma canción y, solo con evidencia
// fuerte de alineación (ver autoSyncCore), deriva el offset
// del cliente. API verificada contra spo (LyricsFetcher.js):
// base https://lrclib.net/api, GET /search?q=..., campos
// trackName, artistName, duration (segundos), syncedLyrics.

import type { LyricLine, Track } from '../types';
import { parseLrc } from './lrc';
import {
  decideAutoSync,
  namesSimilar,
  normalizeTrackName,
  type AutoSyncCandidate,
  type AutoSyncStatus,
} from './autoSyncCore';

type LrclibResult = {
  trackName?: string;
  artistName?: string;
  duration?: number;
  syncedLyrics?: string | null;
  instrumental?: boolean;
};

export type AutoSyncResult = {
  offset: number | null;
  status: AutoSyncStatus;
  // false si no se pudo consultar (sin red / LRCLIB caído):
  // eso no se cachea como "revisada", se reintenta otra sesión.
  conclusive: boolean;
};

// Término de búsqueda limpio: sin guiones bajos de archivo,
// sin feat. ni coletillas; LRCLIB indexa el nombre pelado.
const searchTerm = (name: string): string => normalizeTrackName(name);

const fetchCandidates = async (
  query: string,
  track: Track,
  signal: AbortSignal,
): Promise<AutoSyncCandidate[] | null> => {
  const res = await fetch(
    `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`,
    {
      headers: { 'User-Agent': 'SPlay/1.0 (reproductor local de spo)' },
      signal,
    },
  );
  if (!res.ok) return null;
  const results = (await res.json()) as LrclibResult[];
  if (!Array.isArray(results)) return null;
  const candidates: AutoSyncCandidate[] = [];
  for (const result of results.slice(0, 30)) {
    if (!result.syncedLyrics || result.instrumental) continue;
    if (typeof result.duration !== 'number' || result.duration <= 0) continue;
    if (!namesSimilar(result.trackName ?? '', track.title)) continue;
    if (!namesSimilar(result.artistName ?? '', track.artist)) continue;
    const lines = parseLrc(result.syncedLyrics);
    if (lines.length >= 8) candidates.push({ duration: result.duration, lines });
  }
  return candidates;
};

export const detectAutoOffset = async (
  track: Track,
  localLines: LyricLine[],
  audioDuration: number,
): Promise<AutoSyncResult> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const title = searchTerm(track.title);
    const artist = searchTerm(track.artist);
    // Variantes en orden: artista+título y, si eso no da
    // candidatas comparables, solo título (el filtro de
    // similitud sigue exigiendo artista parecido, así que
    // ampliar la búsqueda no mete canciones ajenas).
    const queries = [...new Set([`${artist} ${title}`.trim(), title])].filter(
      (q) => q.length > 0,
    );
    let candidates: AutoSyncCandidate[] = [];
    let consulted = false;
    for (const query of queries) {
      const found = await fetchCandidates(query, track, controller.signal);
      if (found === null) continue;
      consulted = true;
      candidates = found;
      if (candidates.length > 0) break;
    }
    if (!consulted) return { offset: null, status: 'none', conclusive: false };
    const decision = decideAutoSync(localLines, candidates, audioDuration);
    return {
      offset: decision.status === 'applied' ? decision.offset : null,
      status: decision.status,
      conclusive: true,
    };
  } catch {
    // Sin red o LRCLIB caído: no pasa nada, offset queda como está.
    return { offset: null, status: 'none', conclusive: false };
  } finally {
    clearTimeout(timer);
  }
};
