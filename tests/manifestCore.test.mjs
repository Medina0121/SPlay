// Pruebas del núcleo puro (node --test). Importa el TS directo:
// Node 22+ retira tipos sin compilar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseManifest,
  emptyManifest,
  upsertPlaylist,
  matchLocalToRemote,
  careIssues,
  knownTracksPayload,
  estimateEtaSec,
  encodeInvite,
  decodeInvite,
  sanitizeFolderName,
  remapIdList,
  remapStatMap,
  humanError,
  sanitizeActiveOperation,
  serverModeForProbe,
} from '../src/services/manifestCore.ts';

const track = (over = {}) => ({
  songId: 'abc',
  title: 'Canción',
  artists: ['Artista'],
  album: null,
  durationSec: 200,
  fileName: 'Artista - Canción.opus',
  folder: 'Banda',
  fileSource: 'interna',
  lyricsFileName: 'Artista - Canción.lrc',
  plainLyricsFileName: null,
  lyricsState: 'synced',
  quality: { bitrateKbps: 160, codec: 'opus' },
  addedAt: 1,
  lastCheckedAt: 2,
  lastFailure: null,
  localOnly: false,
  removedFromRemoteAt: null,
  lastDiff: 'ok',
  ...over,
});
const playlist = (over = {}) => ({
  localId: 'pl-1',
  name: 'Banda',
  folder: 'Banda',
  kind: 'playlist',
  source: { provider: 'spotify', spotifyId: 'xyz', url: 'https://example.invalid/p' },
  linked: true,
  createdAt: 1,
  lastCheckedAt: 2,
  lastRefreshAt: null,
  tracks: [track()],
  ...over,
});

test('manifiesto: parsea, sanea y descarta entradas dañadas', () => {
  const raw = JSON.stringify({
    version: 1,
    updatedAt: 5,
    playlists: [playlist(), { localId: 42 }, playlist({ localId: 'pl-1' })],
  });
  const parsed = parseManifest(raw);
  assert.equal(parsed.playlists.length, 1);
  assert.equal(parsed.playlists[0].tracks[0].songId, 'abc');
});

test('manifiesto: corrupción o versión futura devuelve null', () => {
  assert.equal(parseManifest('{roto'), null);
  assert.equal(parseManifest(JSON.stringify({ version: 99, playlists: [] })), null);
  assert.equal(parseManifest(null), null);
});

test('upsert reemplaza por localId sin mutar', () => {
  const base = upsertPlaylist(emptyManifest(0), playlist(), 1);
  const next = upsertPlaylist(base, playlist({ name: 'Banda nueva' }), 2);
  assert.equal(base.playlists[0].name, 'Banda');
  assert.equal(next.playlists.length, 1);
  assert.equal(next.playlists[0].name, 'Banda nueva');
});

test('emparejamiento: único se vincula, ambiguo va a conflicto', () => {
  const local = [
    { fileName: 'A - Uno.opus', title: 'Uno', artist: 'A', hasSyncedLyrics: true, hasPlainLyrics: false },
    { fileName: 'B - Dos.opus', title: 'Dos', artist: 'B', hasSyncedLyrics: false, hasPlainLyrics: false },
    { fileName: 'C - Dos.opus', title: 'Dos', artist: 'C', hasSyncedLyrics: false, hasPlainLyrics: false },
    { fileName: 'D - Extra.opus', title: 'Extra', artist: 'D', hasSyncedLyrics: false, hasPlainLyrics: false },
  ];
  const remote = [
    { songId: '1', title: 'Uno', artists: ['A'], album: null, durationSec: 100 },
    { songId: '2', title: 'Dos', artists: ['B'], album: null, durationSec: 100 },
    { songId: '3', title: 'Tres', artists: ['E'], album: null, durationSec: 100 },
  ];
  const result = matchLocalToRemote(local, remote);
  assert.equal(result.matched.get('1')?.fileName, 'A - Uno.opus');
  // Dos: el artista B desambigua a un solo candidato, pero hay dos
  // archivos con el título; el emparejamiento por artista es único.
  assert.equal(result.matched.get('2')?.fileName, 'B - Dos.opus');
  assert.equal(result.missingRemote.length, 1);
  assert.ok(result.unmatchedLocal.some((f) => f.fileName === 'D - Extra.opus'));
});

test('emparejamiento: mismo título y artista duplicado es conflicto', () => {
  const local = [
    { fileName: 'A - Uno.opus', title: 'Uno', artist: 'A', hasSyncedLyrics: false, hasPlainLyrics: false },
    { fileName: 'A - Uno (1).opus', title: 'Uno', artist: 'A', hasSyncedLyrics: false, hasPlainLyrics: false },
  ];
  const remote = [{ songId: '1', title: 'Uno', artists: ['A'], album: null, durationSec: 1 }];
  const result = matchLocalToRemote(local, remote);
  assert.equal(result.matched.size, 0);
  assert.equal(result.conflicts.get('1')?.length, 2);
});

test('cuidado: faltantes, letra, calidad, quitadas y duplicados', () => {
  const pl = playlist({
    tracks: [
      track({ songId: '1', fileName: null, lyricsState: 'unknown' }),
      track({ songId: '2', title: 'Dos', fileName: 'A - Dos.opus', lyricsState: 'plain' }),
      track({ songId: '3', title: 'Tres', fileName: 'A - Tres.opus', quality: { bitrateKbps: 64, codec: 'opus' } }),
      track({ songId: '4', title: 'Cuatro', fileName: 'A - Cuatro.opus', localOnly: true, removedFromRemoteAt: 9 }),
      track({ songId: '5', title: 'Cinco', artists: ['A'], fileName: 'A - Cinco.opus' }),
      track({ songId: '6', title: 'Cinco', artists: ['A'], fileName: 'A - Cinco2.opus' }),
    ],
  });
  const present = new Set(['a - dos.opus', 'a - tres.opus', 'a - cuatro.opus', 'a - cinco.opus', 'a - cinco2.opus']);
  const issues = careIssues(pl, present);
  const kinds = issues.map((i) => i.kind);
  assert.ok(kinds.includes('missing-audio'));
  assert.ok(kinds.includes('plain-lyrics'));
  assert.ok(kinds.includes('low-quality'));
  assert.ok(kinds.includes('removed-from-remote'));
  assert.equal(kinds.filter((k) => k === 'duplicate').length, 2);
  // Lo quitado del origen nunca propone borrar ni descargar.
  const removed = issues.find((i) => i.kind === 'removed-from-remote');
  assert.equal(removed.action, null);
});

test('knownTracks: excluye ids locales y refleja presencia', () => {
  const pl = playlist({
    tracks: [
      track({ songId: 'real', fileName: 'A.opus' }),
      track({ songId: 'local:xyz', fileName: 'B.opus' }),
      track({ songId: 'gone', fileName: 'C.opus', lyricsState: 'missing' }),
    ],
  });
  const payload = knownTracksPayload(pl, new Set(['a.opus']));
  assert.equal(payload.length, 2);
  // Forma canónica del contrato v2: audio boolean, letra 'none'.
  assert.deepEqual(payload[0], { songId: 'real', audio: true, lyrics: 'synced' });
  assert.deepEqual(payload[1], { songId: 'gone', audio: false, lyrics: 'none' });
});

test('ETA: solo con ritmo medible', () => {
  const op = {
    clientOperationId: 'x', jobId: null, kind: 'download', phase: 'downloading',
    playlistLocalId: null, playlistName: 'P', url: null, startedAt: 0,
    updatedAt: 0, total: 10, completed: 1, failed: 0, currentTitle: null,
    errorCode: null, legacy: false,
  };
  assert.equal(estimateEtaSec(op, 60_000), null);
  assert.equal(estimateEtaSec({ ...op, completed: 5 }, 50_000), 50);
});

test('invitación: ida y vuelta, rechazo de basura', () => {
  const invite = encodeInvite({ serverUrl: 'https://example.invalid', accessCode: 'secreto' });
  assert.deepEqual(decodeInvite(invite), {
    serverUrl: 'https://example.invalid',
    accessCode: 'secreto',
  });
  assert.equal(decodeInvite('hola'), null);
  assert.equal(decodeInvite('SPLAY1.@@@'), null);
});

test('carpeta segura y remapeo de identidad', () => {
  assert.equal(sanitizeFolderName('Rock / Pop: 2026'), 'Rock Pop 2026');
  assert.equal(sanitizeFolderName('...'), 'Playlist');
  const map = new Map([['viejo', 'song:1']]);
  assert.deepEqual(remapIdList(['viejo', 'song:1', 'otro'], map), ['song:1', 'otro']);
  const stats = remapStatMap(
    { viejo: { count: 3, lastAt: 10 }, 'song:1': { count: 5, lastAt: 4 } },
    map,
  );
  assert.deepEqual(stats['song:1'], { count: 5, lastAt: 10 });
});

test('401 es código rechazado, no sin conexión', () => {
  assert.equal(serverModeForProbe(401, false), 'unauthorized');
  assert.equal(serverModeForProbe(403, false), 'unauthorized');
  assert.equal(serverModeForProbe(200, true), 'legacy');
  assert.equal(serverModeForProbe(null, false), 'offline');
});

test('errores humanos y operación saneada', () => {
  assert.match(humanError('unauthorized'), /código de acceso/);
  assert.equal(sanitizeActiveOperation({ nope: true }), null);
  const op = sanitizeActiveOperation({
    clientOperationId: 'op1', kind: 'refresh', phase: 'downloading', total: 3,
  });
  assert.equal(op.kind, 'refresh');
  assert.equal(op.total, 3);
});
