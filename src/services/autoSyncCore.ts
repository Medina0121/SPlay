// Lógica pura de auto-sincronía de letra (sin imports de RN,
// para poder probarla en Node con datos sintéticos).
//
// Idea: el .lrc local puede venir de otra versión de la canción
// (otro intro; p. ej. de qqmusic). La duración de la candidata
// NO es la prueba: versiones con outro distinto difieren varios
// segundos (Amor Completo: candidata 242 s, audio 248 s) y aun
// así sus líneas calzan desplazadas. La prueba fuerte es la
// alineación: muchas líneas idénticas con el mismo desplazamiento
// consistente. La duración solo ordena candidatas y descarta
// absurdos. offset = mediana(tLocal - tCandidata).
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

// Normaliza título/artista para buscar y comparar: guiones bajos
// de nombre de archivo ("Tito _El Bambino_"), acentos, feat./ft.
// y coletillas de versión entre paréntesis o tras guión.
export const normalizeTrackName = (name: string): string =>
  normalizeLyricText(
    name
      .replace(/_/g, ' ')
      .replace(/\b(feat|ft|featuring|con)\b.*$/i, ' ')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\s+-\s+(remaster.*|live|en vivo|version.*|radio edit|single version)$/i, ' '),
  );

// Similitud por tokens: igualdad, subconjunto o solape alto.
// Evita falsos positivos de includes() con nombres cortos.
export const namesSimilar = (a: string, b: string): boolean => {
  const na = normalizeTrackName(a);
  const nb = normalizeTrackName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const ta = new Set(na.split(' '));
  const tb = new Set(nb.split(' '));
  const common = [...ta].filter((t) => tb.has(t)).length;
  const smaller = Math.min(ta.size, tb.size);
  const larger = Math.max(ta.size, tb.size);
  // Subconjunto (p. ej. artista principal sin el invitado) o
  // solape de al menos 2/3 de los tokens del nombre mayor.
  return common === smaller || common / larger >= 2 / 3;
};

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

// Umbrales: la alineación manda y sigue estricta; la duración
// solo ordena candidatas (ver cabecera). En duda, no se aplica.
export const AUTO_SYNC_RULES = {
  /** Sanidad: más de esto ya es otra grabación, no otro outro. */
  maxDurationDiffSec: 30,
  /** Líneas únicas coincidentes mínimas para fiarse. */
  minMatches: 8,
  /** Fracción de coincidencias consistentes con la mediana. */
  minConsistency: 0.7,
  /** Desplazamientos menores se consideran "ya sincronizada". */
  minOffsetSec: 0.4,
  maxOffsetSec: 15,
} as const;

export type AutoSyncStatus = 'applied' | 'aligned' | 'none';

export type AutoSyncDecision = {
  status: AutoSyncStatus;
  /** Offset a aplicar (0 salvo status 'applied'). */
  offset: number;
  alignment: Alignment | null;
  durationDiff: number | null;
  /** Candidatas comparables que pasaron similitud y alineación. */
  candidates: number;
};

type Scored = {
  offset: number;
  alignment: Alignment;
  durationDiff: number;
};

export const decideAutoSync = (
  local: LyricLine[],
  candidates: AutoSyncCandidate[],
  audioDuration: number,
): AutoSyncDecision => {
  const none: AutoSyncDecision = {
    status: 'none', offset: 0, alignment: null, durationDiff: null, candidates: 0,
  };
  if (!Number.isFinite(audioDuration) || audioDuration <= 0 || local.length < 8) return none;
  const scored: Scored[] = [];
  for (const candidate of candidates) {
    const durationDiff = Math.abs(candidate.duration - audioDuration);
    if (durationDiff > AUTO_SYNC_RULES.maxDurationDiffSec) continue;
    if (candidate.lines.length < 8) continue;
    const alignment = alignVersions(local, candidate.lines);
    if (!alignment) continue;
    if (alignment.matches < AUTO_SYNC_RULES.minMatches) continue;
    if (alignment.consistency < AUTO_SYNC_RULES.minConsistency) continue;
    scored.push({
      offset: Math.round(alignment.offset * 10) / 10,
      alignment,
      durationDiff,
    });
  }
  if (scored.length === 0) return none;
  // Orden: más líneas y consistencia primero; la duración solo
  // desempata entre alineaciones igual de fuertes.
  const ranked = [...scored].sort((a, b) =>
    b.alignment.matches - a.alignment.matches ||
    b.alignment.consistency - a.alignment.consistency ||
    a.durationDiff - b.durationDiff,
  );
  const best = ranked[0];
  const base = {
    alignment: best.alignment,
    durationDiff: best.durationDiff,
    candidates: scored.length,
  };
  if (Math.abs(best.offset) < AUTO_SYNC_RULES.minOffsetSec) {
    return { status: 'aligned', offset: 0, ...base };
  }
  if (Math.abs(best.offset) > AUTO_SYNC_RULES.maxOffsetSec) {
    return { status: 'none', offset: 0, ...base };
  }
  // Ambigüedad: otra candidata igual de fuerte apunta a un
  // desplazamiento distinto. Mejor no tocar nada que adivinar.
  const support = (offset: number): number =>
    scored
      .filter((c) => Math.abs(c.offset - offset) <= 0.6)
      .reduce((sum, c) => sum + c.alignment.matches, 0);
  const bestSupport = support(best.offset);
  const rival = ranked.find((c) => Math.abs(c.offset - best.offset) > 0.6);
  if (rival && support(rival.offset) >= bestSupport * 0.8) {
    return { status: 'none', offset: 0, ...base };
  }
  return { status: 'applied', offset: best.offset, ...base };
};
