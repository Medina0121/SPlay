// Lógica pura de auto-sincronía de letra (sin imports de RN,
// para poder probarla en Node con datos sintéticos).
//
// Idea: el .lrc local puede venir de otra versión de la canción
// (otro intro). Si LRCLIB tiene una versión sincronizada cuya
// duración calza con el audio real, alineamos líneas idénticas
// entre ambas versiones: offset = mediana(tLocal - tCandidata).
// Signo (ver lyricsOffset.ts): tiempo efectivo = tiempo + offset.
// Si la letra local se muestra 8.4 s antes de cantarse, la
// candidata trae esas líneas 8.4 s después y offset = -8.4.

import type { LyricLine } from '../types';

export type AutoSyncCandidate = {
  duration: number; // segundos según LRCLIB
  lines: LyricLine[];
};

export type Alignment = {
  offset: number;
  matches: number;
  /** Fracción de coincidencias a <=0.6 s de la mediana. */
  consistency: number;
};

export const normalizeLyricText = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
};

// Alinea dos versiones usando solo líneas cuyo texto normalizado
// aparece una sola vez en cada versión (los coros repetidos se
// ignoran: emparejarlos mal daría desplazamientos falsos).
export const alignVersions = (
  local: LyricLine[],
  candidate: LyricLine[],
): Alignment | null => {
  const index = (lines: LyricLine[]): Map<string, number[]> => {
    const map = new Map<string, number[]>();
    for (const line of lines) {
      const key = normalizeLyricText(line.text);
      if (key.length < 4) continue;
      const list = map.get(key);
      if (list) list.push(line.time);
      else map.set(key, [line.time]);
    }
    return map;
  };
  const localMap = index(local);
  const candidateMap = index(candidate);
  const diffs: number[] = [];
  for (const [key, localTimes] of localMap) {
    const candidateTimes = candidateMap.get(key);
    if (!candidateTimes || localTimes.length !== 1 || candidateTimes.length !== 1) continue;
    diffs.push(localTimes[0] - candidateTimes[0]);
  }
  if (diffs.length === 0) return null;
  const offset = median(diffs);
  const consistent = diffs.filter((d) => Math.abs(d - offset) <= 0.6).length;
  return { offset, matches: diffs.length, consistency: consistent / diffs.length };
};

// Umbrales conservadores: la mayoría de la biblioteca ya
// sincroniza bien y esto no debe romperla. Solo se aplica con
// evidencia fuerte; en cualquier duda, null (offset 0, silencio).
export const AUTO_SYNC_RULES = {
  /** La versión candidata debe durar casi lo mismo que el audio. */
  maxDurationDiffSec: 2,
  /** Líneas únicas coincidentes mínimas para fiarse. */
  minMatches: 8,
  /** Fracción de coincidencias consistentes con la mediana. */
  minConsistency: 0.7,
  /** Desplazamientos menores se consideran "ya sincronizada". */
  minOffsetSec: 0.4,
  maxOffsetSec: 15,
} as const;

export const decideAutoOffset = (
  local: LyricLine[],
  candidates: AutoSyncCandidate[],
  audioDuration: number,
): { offset: number; alignment: Alignment; durationDiff: number } | null => {
  if (!Number.isFinite(audioDuration) || audioDuration <= 0 || local.length < 8) return null;
  let best: { offset: number; alignment: Alignment; durationDiff: number } | null = null;
  for (const candidate of candidates) {
    const durationDiff = Math.abs(candidate.duration - audioDuration);
    if (durationDiff > AUTO_SYNC_RULES.maxDurationDiffSec) continue;
    if (candidate.lines.length < 8) continue;
    const alignment = alignVersions(local, candidate.lines);
    if (!alignment) continue;
    if (alignment.matches < AUTO_SYNC_RULES.minMatches) continue;
    if (alignment.consistency < AUTO_SYNC_RULES.minConsistency) continue;
    const offset = Math.round(alignment.offset * 10) / 10;
    if (Math.abs(offset) < AUTO_SYNC_RULES.minOffsetSec) continue;
    if (Math.abs(offset) > AUTO_SYNC_RULES.maxOffsetSec) continue;
    // Entre candidatas válidas gana la de duración más exacta;
    // a igualdad, la de más coincidencias.
    if (
      !best ||
      durationDiff < best.durationDiff - 0.01 ||
      (Math.abs(durationDiff - best.durationDiff) <= 0.01 &&
        alignment.matches > best.alignment.matches)
    ) {
      best = { offset, alignment, durationDiff };
    }
  }
  return best;
};
