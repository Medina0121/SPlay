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
  careRepairSummary,
  dedupeCareIssues,
  failureRecord,
  botCheckBackoffMs,
  botCheckRetryAt,
  effectiveBotCheckRetryAt,
  operationStartDecision,
  historyStatusOf,
  operationOutcomeStatus,
  operationReasonCodeOf,
  sanitizeHistory,
  YOUTUBE_BOT_CHECK,
  YOUTUBE_EGRESS_LIMITED,
  sanitizeEgresses,
  egressDisplayName,
  egressStateText,
  activePatchChanges,
  operationWaitOf,
  operationWaitText,
  jobIsTerminal,
  reconcileOperationWait,
  nextAttemptForEgress,
  operationPhaseFromServer,
  phaseLabel,
  parseAttemptAt,
  knownTracksPayload,
  estimateEtaSec,
  encodeInvite,
  decodeInvite,
  sanitizeFolderName,
  remapIdList,
  remapStatMap,
  humanError,
  normalizeErrorCode,
  rescueSessionNotice,
  sanitizeRescueSession,
  failureDetail,
  sanitizeActiveOperation,
  serverModeForProbe,
  formatLocalTime,
  formatLocalDateTime,
} from '../src/services/manifestCore.ts';

// Las horas se prueban en la zona de Arturo: sin fijarla, la
// suite pasaría en UTC y no atraparía un «02:11» por 14:11.
process.env.TZ = 'America/Mexico_City';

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

test('cuidado: nombre con timestamp sigue faltante; con nombre final ya no', () => {
  const pl = playlist({
    tracks: [
      track({
        songId: '1',
        title: 'Las Manos Quietas - 85 Versión',
        artists: ['Carlos Pérez'],
        fileName: 'Carlos Pérez - Las Manos Quietas (85 Versión).mp3',
        lyricsState: 'synced',
      }),
      track({
        songId: '2',
        title: 'Animals',
        artists: ['Martin Garrix'],
        fileName: 'Martin Garrix - Animals.mp3',
        lyricsState: 'synced',
      }),
    ],
  });
  // Lo que deja una descarga con el nombre del staging: el archivo
  // está, pero el manifiesto espera el nombre final.
  const withTimestamp = new Set([
    '1798397758051-carlos pérez - las manos quietas (85 versión).mp3',
    '1798397769590-martin garrix - animals.mp3',
  ]);
  const issuesTimestamp = careIssues(pl, withTimestamp);
  assert.equal(
    issuesTimestamp.filter((i) => i.kind === 'missing-audio').length,
    2,
  );
  // Tras renombrar al final correcto, Cuidado ya no las marca.
  const fixed = new Set([
    'carlos pérez - las manos quietas (85 versión).mp3',
    'martin garrix - animals.mp3',
  ]);
  const issuesFixed = careIssues(pl, fixed);
  assert.equal(
    issuesFixed.filter((i) => i.kind === 'missing-audio').length,
    0,
  );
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
  // Hubo respuesta HTTP: es error del servidor, no la conexión.
  assert.equal(serverModeForProbe(429, false), 'error');
  assert.equal(serverModeForProbe(500, false), 'error');
  assert.equal(serverModeForProbe(0, false), 'offline');
  // Tardanza (abort por timeout) no es sin conexión.
  assert.equal(serverModeForProbe(0, false, 'timeout'), 'timeout');
  assert.equal(serverModeForProbe(null, false, 'timeout'), 'timeout');
});

test('códigos del servidor en mayúsculas se traducen, nunca a sin conexión', () => {
  // Evidencia 27 dic: link malo rechazado al instante por el
  // preflight y la app pintó «Sin conexión» con el servidor verde.
  assert.equal(normalizeErrorCode('INVALID_URL'), 'invalid-url');
  assert.equal(normalizeErrorCode('PLAYLIST_NOT_FOUND'), 'playlist-not-found');
  assert.equal(normalizeErrorCode('UNSUPPORTED_SPOTIFY_TYPE'), 'unsupported-type');
  assert.equal(normalizeErrorCode('RATE_LIMITED'), 'rate-limited');
  assert.equal(normalizeErrorCode('AUTH_RATE_LIMITED'), 'rate-limited');
  assert.equal(normalizeErrorCode('UNAUTHORIZED'), 'unauthorized');
  assert.equal(normalizeErrorCode('PLAYLIST_EMPTY'), 'playlist-empty');
  assert.equal(normalizeErrorCode('PLAYLIST_TOO_LARGE'), 'too-large');
  assert.equal(normalizeErrorCode('DISK_SPACE_LOW'), 'disk-full');
  assert.equal(normalizeErrorCode('JOB_NOT_FOUND'), 'job-not-found');
  assert.equal(normalizeErrorCode('JOB_CANCELLED'), 'cancelled');
  assert.equal(normalizeErrorCode('METADATA_PATHFINDER_429'), 'rate-limited');
  assert.equal(normalizeErrorCode('METADATA_EMBED_FAILED'), 'metadata-failed');
  assert.equal(normalizeErrorCode('DEEZER_AUTH'), 'deezer-auth');
  assert.equal(normalizeErrorCode('DEEMIX_DOWN'), 'backup-source-failed');
  assert.equal(normalizeErrorCode('SOUNDCLOUD_DRM'), 'drm');
  assert.equal(normalizeErrorCode('YTDLP_SABR_ONLY'), 'sabr-only');
  assert.equal(normalizeErrorCode('YOUTUBE_BOT_CHECK'), 'YOUTUBE_BOT_CHECK');
  assert.equal(normalizeErrorCode('YOUTUBE_EGRESS_LIMITED'), 'YOUTUBE_EGRESS_LIMITED');
  // Desconocido del servidor: respondió, no es la conexión.
  assert.equal(normalizeErrorCode('CODIGO_NUEVO_DEL_SERVIDOR'), 'server-error');
  // Códigos viejos de la app en historial persistido pasan tal cual.
  assert.equal(normalizeErrorCode('invalid-url'), 'invalid-url');
  assert.equal(normalizeErrorCode('offline'), 'offline');
  assert.equal(normalizeErrorCode(null), 'unknown');

  assert.match(humanError('INVALID_URL'), /link no es válido/);
  assert.match(humanError('PLAYLIST_NOT_FOUND'), /no existe en Spotify o no es público/);
  assert.doesNotMatch(humanError('PLAYLIST_NOT_FOUND'), /Sin conexión/);
  assert.doesNotMatch(humanError('INVALID_URL'), /Sin conexión/);
  assert.match(failureDetail('DEEZER_AUTH'), /fuente de respaldo/);
  assert.match(failureDetail('YTDLP_SABR_ONLY'), /formato que por ahora no se puede descargar/);
});

test('errores humanos y operación saneada', () => {
  assert.match(humanError('unauthorized'), /código de acceso/);
  assert.match(humanError('timeout'), /tarda en responder/);
  assert.doesNotMatch(humanError('timeout'), /Sin conexión/);
  assert.equal(sanitizeActiveOperation({ nope: true }), null);
  const op = sanitizeActiveOperation({
    clientOperationId: 'op1', kind: 'refresh', phase: 'downloading', total: 3,
  });
  assert.equal(op.kind, 'refresh');
  assert.equal(op.total, 3);
});


test('cuidado: faltante + fallo bot-check es una tarjeta, conteos cuadran', () => {
  // Evidencia: playlist de 7, 5 presentes, faltan 2. Reparar todo
  // (2) falló por bot-check y Cuidado pasó a (4) duplicando cada
  // canción: Falta audio + último intento. Debe seguir en (2).
  const now = 1_000_000;
  const present = new Set();
  const tracks = [];
  for (let i = 1; i <= 5; i += 1) {
    tracks.push(track({ songId: `ok${i}`, title: `Lista ${i}`, fileName: `A - Lista ${i}.opus` }));
    present.add(`a - lista ${i}.opus`);
  }
  for (let i = 1; i <= 2; i += 1) {
    tracks.push(track({
      songId: `falta${i}`,
      title: `Falta ${i}`,
      fileName: null,
      lyricsState: 'unknown',
      lastFailure: failureRecord(null, YOUTUBE_BOT_CHECK, now),
    }));
  }
  const issues = careIssues(playlist({ tracks }), present, now + 1000);
  assert.equal(issues.length, 2);
  assert.ok(issues.every((i) => i.kind === 'missing-audio'));
  assert.ok(issues.every((i) => i.reasonCode === YOUTUBE_BOT_CHECK));
  assert.match(issues[0].detail, /Falta el audio/);
  assert.match(issues[0].detail, /YouTube bloqueó temporalmente/);
  assert.match(issues[0].detail, /No es un problema de la playlist/);
  assert.ok(issues.every((i) => i.blocked));
  const repair = careRepairSummary(issues);
  assert.equal(repair.actions.length, 2);
  assert.equal(repair.enabled.length, 0);
  assert.equal(repair.blockedCount, 2);
  assert.equal(repair.retryAt, now + botCheckBackoffMs(1));
  // Al llegar la hora se habilita sola, sin borrar el motivo.
  const later = careIssues(playlist({ tracks }), present, repair.retryAt + 1);
  assert.equal(later.length, 2);
  assert.ok(later.every((i) => !i.blocked));
  assert.equal(careRepairSummary(later).enabled.length, 2);
});

test('cuidado: dedupe por songId+acción y fallo genérico fusionado', () => {
  const pl = playlist({
    tracks: [
      track({
        songId: '1', fileName: null, lyricsState: 'unknown',
        lastFailure: { at: 5, reasonCode: 'not-found' },
      }),
      // Misma canción repetida en el manifiesto: una tarjeta.
      track({
        songId: '1', fileName: null, lyricsState: 'unknown',
        lastFailure: { at: 5, reasonCode: 'not-found' },
      }),
    ],
  });
  const issues = careIssues(pl, new Set(), 1000);
  assert.equal(issues.length, 1);
  assert.match(issues[0].detail, /versión confiable/);
  assert.equal(issues[0].blocked, false);
  const deduped = dedupeCareIssues([
    { kind: 'failed', songId: '9', title: 'X', detail: 'El último intento no se completó.', action: 'download-missing', reasonCode: 'unknown', retryAt: null, blocked: false },
    { kind: 'missing-audio', songId: '9', title: 'X', detail: 'Falta el audio.', action: 'download-missing', reasonCode: null, retryAt: null, blocked: false },
  ]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].kind, 'missing-audio');
});

test('bot-check: backoff persistido escala y frena otras playlists', () => {
  const first = failureRecord(null, YOUTUBE_BOT_CHECK, 0);
  assert.equal(first.nextRetryAt, 30 * 60_000);
  const second = failureRecord(first, YOUTUBE_BOT_CHECK, first.nextRetryAt);
  assert.equal(second.attempts, 2);
  assert.equal(second.nextRetryAt, first.nextRetryAt + 60 * 60_000);
  assert.equal(failureRecord(second, 'not-found', 10).nextRetryAt, null);
  // Manifiesto viejo sin nextRetryAt: se calcula del intento.
  const manifest = {
    version: 1, updatedAt: 0,
    playlists: [playlist({
      tracks: [track({ lastFailure: { at: 0, reasonCode: YOUTUBE_BOT_CHECK } })],
    })],
  };
  assert.equal(botCheckRetryAt(manifest, [], 1000), 30 * 60_000);
  assert.equal(botCheckRetryAt(manifest, [], 30 * 60_000 + 1), null);
  // El historial con bot-check también marca la espera global.
  const history = [{
    clientOperationId: 'op', kind: 'repair', playlistName: 'Banda',
    finishedAt: 0, status: 'partial', total: 7, completed: 5, failed: 2,
    errorCode: YOUTUBE_BOT_CHECK,
  }];
  assert.equal(botCheckRetryAt(emptyManifest(0), history, 1000), 30 * 60_000);
  // Otra playlist sin fallos propios: descargar queda en espera,
  // pero la letra no depende de YouTube.
  const other = playlist({
    tracks: [
      track({ songId: 'm', title: 'Falta', fileName: null, lyricsState: 'unknown' }),
      track({ songId: 'l', title: 'Sin letra', fileName: 'A - Sin letra.opus', lyricsState: 'missing' }),
    ],
  });
  const issues = careIssues(other, new Set(['a - sin letra.opus']), 1000, 30 * 60_000);
  const missing = issues.find((i) => i.songId === 'm');
  const lyrics = issues.find((i) => i.songId === 'l');
  assert.equal(missing.blocked, true);
  assert.equal(missing.reasonCode, YOUTUBE_BOT_CHECK);
  assert.equal(lyrics.blocked, false);
  assert.deepEqual(careRepairSummary(issues).enabled, [{ songId: 'l', type: 'lyrics' }]);
});

test('PO token activo levanta espera local; circuito servidor manda', () => {
  const local = 30 * 60_000;
  assert.equal(effectiveBotCheckRetryAt(local, null, 1000), local);
  assert.equal(effectiveBotCheckRetryAt(local, { youtubePoTokenAvailable: true, youtubeBotCheckCircuitOpen: false, youtubeBotCheckRetryAfterSec: 0 }, 1000), 0);
  assert.equal(effectiveBotCheckRetryAt(local, { youtubePoTokenAvailable: true, youtubeBotCheckCircuitOpen: true, youtubeBotCheckRetryAfterSec: 3600, youtubeBotCheckRetryAt: new Date(3601000).toISOString() }, 1000), 3601000);
  const pl = playlist({ tracks: [track({ fileName: null, lastFailure: failureRecord(null, YOUTUBE_BOT_CHECK, 0) })] });
  const issues = careIssues(pl, new Set(), 1000, 0);
  assert.equal(issues[0].blocked, false);
  assert.match(issues[0].detail, /Se puede reparar ahora/);
});

test('arranque: capabilities frescas reconcilian espera vieja y nunca callan', () => {
  const now = 1_000_000;
  const local = now + 3 * 60 * 60_000;
  const actions = [{ songId: '1', type: 'download-missing' }];
  // Reinicio del servidor: circuito cerrado manda sobre la espera
  // local escalada, con o sin PO token.
  assert.equal(effectiveBotCheckRetryAt(local, { youtubeBotCheckCircuitOpen: false, youtubeBotCheckRetryAfterSec: 0 }, now), 0);
  const retry = operationStartDecision({
    kind: 'repair', actions, mode: 'v2', localRetryAt: local, now,
    caps: { youtubePoTokenAvailable: true, youtubeBotCheckCircuitOpen: false, youtubeBotCheckRetryAfterSec: 0 },
  });
  assert.equal(retry.allowed, true);
  assert.deepEqual(retry.actions, actions);
  // Circuito abierto: manda la hora del servidor, no la local vieja.
  const serverRetryAt = now + 30 * 60_000;
  const blocked = operationStartDecision({
    kind: 'repair', actions, mode: 'v2', localRetryAt: local, now,
    caps: { youtubePoTokenAvailable: true, youtubeBotCheckCircuitOpen: true, youtubeBotCheckRetryAfterSec: 1800, youtubeBotCheckRetryAt: new Date(serverRetryAt).toISOString() },
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'bot-check');
  assert.equal(blocked.retryAt, serverRetryAt);
  assert.match(blocked.message, /Se reintenta desde las/);
  // Sin conexión no se disfraza de espera por bot-check.
  const offline = operationStartDecision({
    kind: 'repair', actions, mode: 'offline', caps: null, localRetryAt: local, now,
  });
  assert.equal(offline.allowed, false);
  assert.equal(offline.reason, 'offline');
  assert.match(offline.message, /Sin conexión/);
  assert.doesNotMatch(offline.message, /YouTube bloqueó/);
  const slow = operationStartDecision({
    kind: 'repair', actions, mode: 'timeout', caps: null, localRetryAt: local, now,
  });
  assert.equal(slow.allowed, false);
  assert.equal(slow.reason, 'timeout');
  assert.match(slow.message, /tarda en responder/);
  assert.doesNotMatch(slow.message, /Sin conexión/);
  // En reparación mixta solo viaja la letra durante el bloqueo.
  const mixed = operationStartDecision({
    kind: 'repair', mode: 'v2', localRetryAt: local, now, caps: null,
    actions: [...actions, { songId: '2', type: 'lyrics' }],
  });
  assert.equal(mixed.allowed, true);
  assert.deepEqual(mixed.actions, [{ songId: '2', type: 'lyrics' }]);
});

test('historial: parcial no es éxito total, ni el ya guardado', () => {
  assert.equal(operationOutcomeStatus({
    cancelled: false, importFailed: false, completed: 5, failed: 2, jobFailed: false,
  }), 'partial');
  assert.equal(operationOutcomeStatus({
    cancelled: false, importFailed: false, completed: 5, failed: 2, jobFailed: true,
  }), 'partial');
  assert.equal(operationOutcomeStatus({
    cancelled: false, importFailed: false, completed: 0, failed: 2, jobFailed: true,
  }), 'failed');
  assert.equal(operationOutcomeStatus({
    cancelled: false, importFailed: false, completed: 7, failed: 0, jobFailed: false,
  }), 'done');
  // Entrada vieja en verde con 2 con problema: se lee parcial.
  const saved = sanitizeHistory([{
    clientOperationId: 'op1', kind: 'repair', playlistName: 'Banda',
    finishedAt: 1, status: 'done', total: 7, completed: 5, failed: 2,
    errorCode: 'OPERATION_PARTIAL',
  }]);
  assert.equal(saved[0].status, 'partial');
  assert.equal(historyStatusOf({ status: 'done', failed: 0, errorCode: null }), 'done');
  assert.match(humanError(YOUTUBE_BOT_CHECK), /bloqueó temporalmente/);
  assert.match(humanError(YOUTUBE_BOT_CHECK), /No es un problema de la playlist/);
});

test('contrato: reasonCode bot-check por pista u operación manda', () => {
  assert.equal(operationReasonCodeOf({
    errorCode: 'OPERATION_PARTIAL',
    tracks: [{ status: 'failed', reasonCode: YOUTUBE_BOT_CHECK }],
  }), YOUTUBE_BOT_CHECK);
  assert.equal(operationReasonCodeOf({
    operation: { reasonCode: YOUTUBE_BOT_CHECK }, tracks: [],
  }), YOUTUBE_BOT_CHECK);
  assert.equal(operationReasonCodeOf({ reasonCode: YOUTUBE_BOT_CHECK }), YOUTUBE_BOT_CHECK);
  assert.equal(operationReasonCodeOf({
    errorCode: 'OPERATION_PARTIAL',
    tracks: [{ status: 'failed', reasonCode: 'not-found' }],
  }), 'OPERATION_PARTIAL');
});

test('hora local 24 h: 14:41 no es 02:41 y la espera de mañana lleva fecha', () => {
  // Captura 2026-12-25 14:13 CST: encabezado «desde las 14:41» y
  // tarjeta «hasta las 02:11». 02:11 era la espera local escalada
  // (12 h desde las 14:11, día siguiente) sin fecha, no una
  // conversión UTC; y el formato es-MX de 12 h dejaba 14:11 como
  // «2:11 p.m.» (sin p.m. en Hermes, «02:11» ambiguo).
  const now = Date.parse('2026-12-25T14:13:00-06:00');
  const serverRetryAt = Date.parse('2026-12-25T14:41:00-06:00');
  const localRetryAt = Date.parse('2026-12-26T02:11:00-06:00');
  assert.equal(formatLocalTime(serverRetryAt, now), '14:41');
  assert.equal(
    formatLocalTime(Date.parse('2026-12-25T14:11:00-06:00'), now),
    '14:11',
  );
  // Instante ISO en UTC del servidor: se muestra local, no 20:41.
  assert.equal(formatLocalTime(Date.parse('2026-12-25T20:41:00Z'), now), '14:41');
  assert.equal(formatLocalTime(localRetryAt, now), '02:11 del 26 dic');
  assert.equal(
    formatLocalTime(Date.parse('2026-12-25T00:05:00-06:00'), now),
    '00:05',
  );
  assert.equal(
    formatLocalTime(Date.parse('2026-12-25T12:00:00-06:00'), now),
    '12:00',
  );
  assert.equal(formatLocalDateTime(serverRetryAt, now), '25 dic, 14:41');
  // Mensaje al tocar Reparar: misma hora 24 h que el encabezado.
  const blocked = operationStartDecision({
    kind: 'repair',
    actions: [{ songId: '1', type: 'download-missing' }],
    mode: 'v2',
    localRetryAt,
    now,
    caps: {
      youtubePoTokenAvailable: true,
      youtubeBotCheckCircuitOpen: true,
      youtubeBotCheckRetryAfterSec: 28 * 60,
      youtubeBotCheckRetryAt: new Date(serverRetryAt).toISOString(),
    },
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAt, serverRetryAt);
  assert.match(blocked.message, /Se reintenta desde las 14:41;/);
  assert.doesNotMatch(blocked.message, /02:41|p\.m\./);
  // Tarjeta de Cuidado: con la espera efectiva del servidor manda
  // 14:41, no el máximo con la local escalada de mañana 02:11.
  const pl = playlist({
    tracks: [track({
      fileName: null,
      lyricsState: 'unknown',
      lastFailure: {
        at: Date.parse('2026-12-25T14:11:00-06:00'),
        reasonCode: YOUTUBE_BOT_CHECK,
        attempts: 5,
        nextRetryAt: localRetryAt,
      },
    })],
  });
  const issues = careIssues(pl, new Set(), now, serverRetryAt);
  assert.equal(issues[0].blocked, true);
  assert.equal(issues[0].retryAt, serverRetryAt);
  assert.equal(careRepairSummary(issues).retryAt, serverRetryAt);
  // Sin espera efectiva del servidor, la local escalada se
  // conserva y se lee con fecha, no como hora ya pasada.
  const localOnly = careIssues(pl, new Set(), now, null);
  assert.equal(localOnly[0].retryAt, localRetryAt);
  assert.equal(formatLocalTime(localOnly[0].retryAt, now), '02:11 del 26 dic');
});

test('salidas: saneado sin IP/host y nombres sin id crudo', () => {
  // Servidor viejo: el campo no viene -> null, no se inventa salud.
  assert.equal(sanitizeEgresses(undefined), null);
  assert.equal(sanitizeEgresses(null), null);
  assert.deepEqual(sanitizeEgresses([]), []);
  const now = Date.parse('2026-12-25T14:13:00-06:00');
  const next = Date.parse('2026-12-25T14:41:00-06:00');
  const egresses = sanitizeEgresses([
    {
      id: 'casa-1', kind: 'direct', state: 'limited',
      nextAttemptAt: new Date(next).toISOString(),
      poAvailable: true, proxyConfigured: false,
      ip: '203.0.113.9', host: 'secreto.invalid', accessCode: 'no',
    },
    {
      id: 'warp-1', kind: 'warp', state: 'available',
      nextAttemptAt: null, poAvailable: false, proxyConfigured: true,
    },
    { id: 'raro', kind: 'inventado', state: '???', nextAttemptAt: 'basura' },
    'basura',
  ]);
  assert.equal(egresses.length, 3);
  assert.deepEqual(Object.keys(egresses[0]).sort(), [
    'id', 'kind', 'nextAttemptAt', 'poAvailable', 'proxyConfigured', 'state',
  ]);
  assert.equal(egresses[0].nextAttemptAt, next);
  assert.equal(egressDisplayName(egresses[0], 0, egresses), 'Salida principal');
  assert.equal(egressDisplayName(egresses[1], 1, egresses), 'Salida alterna');
  assert.equal(egressDisplayName(egresses[2], 2, egresses), 'Salida 3');
  assert.match(egressStateText(egresses[0], now), /YouTube está limitando esta salida/);
  assert.match(egressStateText(egresses[0], now), /Próximo intento a las 14:41/);
  assert.equal(egressStateText(egresses[1], now), 'Lista para descargar.');
  assert.equal(egressStateText(egresses[2], now), 'Estado no confirmado.');
  // nextAttemptAt en epoch s y ms se normaliza igual.
  assert.equal(parseAttemptAt(next / 1000), next);
  assert.equal(parseAttemptAt(next), next);
  assert.equal(parseAttemptAt('no-es-fecha'), null);
});

test('espera del job: waiting no es fallo y trae hora local', () => {
  const now = Date.parse('2026-12-25T14:13:00-06:00');
  const next = Date.parse('2026-12-25T14:41:00-06:00');
  assert.equal(operationPhaseFromServer('execute', 'waiting_window'), 'waiting-window');
  assert.equal(operationPhaseFromServer('execute', 'egress_limited'), 'egress-limited');
  assert.equal(operationPhaseFromServer(null, 'queued'), 'queued');
  assert.equal(operationPhaseFromServer(null, 'downloading'), 'downloading');
  // Terminal manda sobre la espera guardada.
  assert.equal(operationPhaseFromServer('waiting_window', 'failed'), 'failed');
  assert.equal(operationPhaseFromServer('waiting_window', 'done'), 'done');
  assert.equal(phaseLabel('queued'), 'En cola');
  assert.equal(phaseLabel('waiting-window'), 'Esperando ventana');
  assert.equal(phaseLabel('egress-limited'), 'YouTube está limitando esta salida');

  const wait = operationWaitOf({
    status: 'egress_limited',
    nextAttemptAt: new Date(next).toISOString(),
    egressId: 'casa-1',
    errorCode: YOUTUBE_EGRESS_LIMITED,
    operation: { kind: 'repair', phase: 'execute', status: 'egress_limited' },
  });
  assert.equal(wait.phase, 'egress-limited');
  assert.equal(wait.nextAttemptAt, next);
  assert.equal(wait.egressId, 'casa-1');
  assert.equal(wait.errorCode, YOUTUBE_EGRESS_LIMITED);
  // También dentro de operation{} y con status solo ahí.
  const nested = operationWaitOf({
    status: 'running',
    operation: {
      kind: 'repair', phase: 'execute', status: 'waiting_window',
      nextAttemptAt: next, egressId: 'warp-1',
      errorCode: YOUTUBE_EGRESS_LIMITED,
    },
  });
  assert.equal(nested.phase, 'waiting-window');
  assert.equal(nested.nextAttemptAt, next);
  // Terminal del job manda sobre una espera anidada vieja.
  assert.equal(operationWaitOf({
    status: 'done',
    operation: { kind: 'repair', phase: 'execute', status: 'waiting_window' },
  }).phase, 'done');
  // Servidor viejo: sin campos nuevos, fase clásica y todo null.
  const legacy = operationWaitOf({
    status: 'running', operation: { kind: 'download', phase: 'execute' },
  });
  assert.equal(legacy.phase, 'downloading');
  assert.equal(legacy.nextAttemptAt, null);
  assert.equal(legacy.egressId, null);

  const text = operationWaitText('egress-limited', next, now);
  assert.match(text, /YouTube está limitando esta salida/);
  assert.match(text, /próximo intento es a las 14:41/);
  assert.match(text, /No es un problema de la playlist/);
  assert.match(operationWaitText('waiting-window', next, now), /Esperando ventana/);
  assert.match(operationWaitText('queued', null, now), /En cola/);
  assert.equal(operationWaitText('downloading', next, now), null);
  assert.match(humanError(YOUTUBE_EGRESS_LIMITED), /limitando esta salida/);
  assert.equal(operationReasonCodeOf({
    errorCode: 'OPERATION_PARTIAL',
    tracks: [{ status: 'failed', reasonCode: YOUTUBE_EGRESS_LIMITED }],
  }), YOUTUBE_EGRESS_LIMITED);
});

test('servidor nuevo encola: Reparar no se bloquea; viejo sí espera', () => {
  const now = Date.parse('2026-12-25T14:13:00-06:00');
  const localRetryAt = now + 30 * 60_000;
  const egresses = sanitizeEgresses([
    { id: 'casa-1', kind: 'direct', state: 'limited', nextAttemptAt: localRetryAt },
  ]);
  // Con salidas, la espera efectiva es 0: el servidor programa el
  // reintento, la app no convierte la espera en fallo inmediato.
  assert.equal(
    effectiveBotCheckRetryAt(localRetryAt, { youtubeEgresses: egresses }, now),
    0,
  );
  const allowed = operationStartDecision({
    kind: 'repair',
    actions: [{ songId: '1', type: 'download-missing' }],
    mode: 'v2',
    caps: { youtubeEgresses: egresses },
    localRetryAt,
    now,
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.actions.length, 1);
  // Cuidado con espera efectiva 0: una tarjeta, sin bloquear y sin
  // duplicar por el fallo egress anterior.
  const pl = playlist({
    tracks: [track({
      fileName: null,
      lyricsState: 'unknown',
      lastFailure: failureRecord(null, YOUTUBE_EGRESS_LIMITED, now),
    })],
  });
  const issues = careIssues(pl, new Set(), now + 1000, 0);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].blocked, false);
  assert.equal(careRepairSummary(issues).enabled.length, 1);
  // Servidor viejo (sin egresses): la espera local sigue mandando.
  assert.equal(
    effectiveBotCheckRetryAt(localRetryAt, { youtubeEgresses: null }, now),
    localRetryAt,
  );
  const blocked = operationStartDecision({
    kind: 'repair',
    actions: [{ songId: '1', type: 'download-missing' }],
    mode: 'v2',
    caps: { youtubeEgresses: null },
    localRetryAt,
    now,
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'bot-check');
});

test('operación en espera persiste y se reconcilia al reabrir', () => {
  const next = Date.parse('2026-12-25T14:41:00-06:00');
  const saved = sanitizeActiveOperation({
    clientOperationId: 'op-wait', jobId: 'job-1', kind: 'repair',
    phase: 'egress-limited', playlistName: 'Prueba', total: 7,
    completed: 5, failed: 0, nextAttemptAt: next, egressId: 'casa-1',
    errorCode: YOUTUBE_EGRESS_LIMITED, legacy: false,
  });
  assert.equal(saved.phase, 'egress-limited');
  assert.equal(saved.nextAttemptAt, next);
  assert.equal(saved.egressId, 'casa-1');
  assert.equal(saved.jobId, 'job-1');
  // Operación guardada por una versión anterior: campos nuevos null.
  const old = sanitizeActiveOperation({
    clientOperationId: 'op-old', kind: 'download', phase: 'downloading',
  });
  assert.equal(old.nextAttemptAt, null);
  assert.equal(old.egressId, null);
  // Sin ETA inventado mientras espera, aunque haya ritmo previo.
  assert.equal(estimateEtaSec({ ...saved, completed: 5 }, next), null);
});

test('regresión 16:40: waiting con hora no es parcial terminal', () => {
  // Captura Arturo 2026-12-25 16:40: Prueba de chillonas 5 de 7,
  // mensaje de salida limitada sin hora, Cuidado (2), aspecto
  // terminal. Contrato corregido: job waiting persistente que
  // reanuda solo a nextAttemptAt.
  const now = Date.parse('2026-12-25T16:40:00-06:00');
  const next = Date.parse('2026-12-25T17:10:00-06:00');
  const job = {
    status: 'waiting_window',
    errorCode: YOUTUBE_EGRESS_LIMITED,
    nextAttemptAt: new Date(next).toISOString(),
    egressId: 'warp',
    operation: { kind: 'repair', phase: 'execute', status: 'egress_limited' },
    tracks: [
      { status: 'ok' }, { status: 'ok' }, { status: 'ok' },
      { status: 'ok' }, { status: 'ok' },
      { status: 'failed', reasonCode: YOUTUBE_EGRESS_LIMITED },
      { status: 'failed', reasonCode: YOUTUBE_EGRESS_LIMITED },
    ],
  };
  const wait = operationWaitOf(job);
  assert.equal(wait.waiting, true);
  assert.equal(wait.terminal, false);
  assert.equal(jobIsTerminal(job), false);
  assert.equal(wait.phase, 'egress-limited');
  assert.equal(wait.nextAttemptAt, next);
  assert.equal(wait.egressId, 'warp');
  const text = operationWaitText(wait.phase, wait.nextAttemptAt, now);
  assert.match(text, /YouTube está limitando esta salida/);
  assert.match(text, /próximo intento es a las 17:10/);
  assert.doesNotMatch(text, /parcial/);

  // La espera manda sobre failed/partial que la acompañen, venga
  // en raíz u operation; sin hora en el evento no se borra la
  // persistida.
  for (const variant of [
    { status: 'partial', errorCode: YOUTUBE_EGRESS_LIMITED, nextAttemptAt: next, egressId: 'warp' },
    { status: 'failed', operation: { kind: 'repair', phase: 'execute', status: 'waiting_window', nextAttemptAt: next } },
    { status: 'egress_limited', operation: { kind: 'repair', phase: 'failed', status: 'failed' }, nextAttemptAt: next },
  ]) {
    const w = operationWaitOf(variant);
    assert.equal(w.waiting, true, JSON.stringify(variant));
    assert.equal(w.terminal, false, JSON.stringify(variant));
    assert.equal(w.nextAttemptAt, next);
  }
  const persisted = {
    phase: 'egress-limited', nextAttemptAt: next,
    egressId: 'warp', errorCode: YOUTUBE_EGRESS_LIMITED,
  };
  const sseSinHora = operationWaitOf({ status: 'egress_limited' });
  assert.deepEqual(reconcileOperationWait(persisted, sseSinHora), persisted);
  // Al reanudar y descargar, la hora vieja se limpia.
  const downloading = operationWaitOf({ status: 'downloading' });
  assert.equal(reconcileOperationWait(persisted, downloading).nextAttemptAt, null);
  assert.equal(downloading.terminal, false);

  // Hora vencida pero job aún waiting: se sigue mostrando.
  const overdue = operationWaitText('egress-limited', next, next + 5 * 60_000);
  assert.match(overdue, /era a las 17:10/);
  // Epoch como texto y respaldo por salida en capabilities.
  assert.equal(parseAttemptAt(String(next)), next);
  assert.equal(parseAttemptAt(String(next / 1000)), next);
  const egresses = sanitizeEgresses([
    { id: 'direct', kind: 'direct', state: 'ready', nextAttemptAt: null },
    { id: 'warp', kind: 'warp', state: 'limited', nextAttemptAt: next },
  ]);
  assert.equal(nextAttemptForEgress(egresses, 'warp'), next);
  assert.equal(nextAttemptForEgress(egresses, null), next);
  assert.equal(nextAttemptForEgress(null, 'warp'), null);

  // Servidor viejo: failed + bot-check sin próximo intento sigue
  // terminal parcial; done manda sobre espera anidada vieja y
  // cancelada manda sobre todo.
  const legacy = operationWaitOf({
    status: 'failed', errorCode: YOUTUBE_BOT_CHECK,
    operation: { kind: 'repair', phase: 'execute' },
  });
  assert.equal(legacy.waiting, false);
  assert.equal(legacy.terminal, true);
  assert.equal(operationWaitOf({
    status: 'done',
    operation: { kind: 'repair', phase: 'execute', status: 'waiting_window', nextAttemptAt: next },
  }).terminal, true);
  assert.equal(operationWaitOf({
    status: 'waiting_window', nextAttemptAt: next,
    operation: { kind: 'repair', phase: 'execute', status: 'cancelled' },
  }).phase, 'cancelled');

  // Cuidado de esa playlist: exactamente 2 tarjetas, en curso,
  // misma hora 17:10, sin acción habilitada ni duplicados.
  const pl = playlist({
    name: 'Prueba de chillonas',
    tracks: [1, 2].map((n) => track({
      songId: `song-${n}`,
      title: `Canción ${n}`,
      fileName: null,
      lyricsState: 'unknown',
      lastFailure: failureRecord(null, YOUTUBE_EGRESS_LIMITED, now),
    })),
  });
  const issues = careIssues(pl, new Set(), now, 0, {
    nextAttemptAt: next, egressLimited: true,
  });
  assert.equal(issues.length, 2);
  for (const issue of issues) {
    assert.equal(issue.waiting, true);
    assert.equal(issue.blocked, true);
    assert.equal(issue.retryAt, next);
    assert.match(issue.detail, /limitando esta salida/);
    assert.match(issue.detail, /reintenta sola a las 17:10/);
    assert.doesNotMatch(issue.detail, /se puede reparar ahora/);
  }
  const summary = careRepairSummary(issues);
  assert.equal(summary.blockedCount, 2);
  assert.equal(summary.enabled.length, 0);
  assert.equal(summary.retryAt, next);

  // Historial guarda jobId/hora/salida para reconciliar un
  // parcial mal cerrado contra el job waiting al reabrir.
  const history = sanitizeHistory([{
    clientOperationId: 'op-1640', kind: 'repair',
    playlistName: 'Prueba de chillonas', finishedAt: now,
    status: 'partial', total: 7, completed: 5, failed: 2,
    errorCode: YOUTUBE_EGRESS_LIMITED, jobId: 'job-1640',
    nextAttemptAt: next, egressId: 'warp',
    playlistLocalId: 'pl-1', url: 'https://example.invalid/p',
  }]);
  assert.equal(history[0].jobId, 'job-1640');
  assert.equal(history[0].nextAttemptAt, next);
  assert.equal(history[0].egressId, 'warp');
});


test('activePatchChanges: mismo estado no re-renderiza ni persiste', () => {
  const prev = {
    clientOperationId: 'op-1', jobId: 'job-1', kind: 'repair',
    phase: 'downloading', playlistLocalId: 'pl-1', playlistName: 'Todo',
    url: null, startedAt: 1, updatedAt: 2, total: 155, completed: 140,
    failed: 3, currentTitle: 'X', errorCode: null, nextAttemptAt: null,
    egressId: null, legacy: false,
  };
  assert.equal(activePatchChanges(prev, { phase: 'downloading', completed: 140 }), false);
  assert.equal(activePatchChanges(prev, { updatedAt: 999 }), false);
  assert.equal(activePatchChanges(prev, { completed: 141 }), true);
  assert.equal(activePatchChanges(prev, { phase: 'importing' }), true);
});


test('aviso de sesión de rescate: solo expiring/expired, sin aviso falso', () => {
  assert.equal(rescueSessionNotice(null), null);
  assert.equal(rescueSessionNotice({ state: 'ok', daysLeft: 80 }), null);
  assert.equal(rescueSessionNotice({ state: 'not-configured', daysLeft: null }), null);
  assert.equal(rescueSessionNotice({ state: 'disabled', daysLeft: null }), null);
  assert.match(
    rescueSessionNotice({ state: 'expiring', daysLeft: 9 }),
    /vence en unos 9 días; hay que renovarla en el servidor de casa/,
  );
  assert.match(
    rescueSessionNotice({ state: 'expired', daysLeft: -2 }),
    /venció y hay que renovarla en el servidor de casa/,
  );
  assert.deepEqual(sanitizeRescueSession({ state: 'expiring', daysLeft: 9 }), {
    state: 'expiring',
    daysLeft: 9,
  });
  assert.equal(sanitizeRescueSession('basura'), null);
  assert.equal(sanitizeRescueSession(null), null);
});

test('límites del servidor: códigos nuevos con mensaje llano, nunca sin conexión', () => {
  assert.equal(normalizeErrorCode('TOO_MANY_ACTIVE_JOBS'), 'too-many-active');
  assert.equal(normalizeErrorCode('SERVER_QUEUE_FULL'), 'queue-full');
  assert.equal(normalizeErrorCode('SERVER_RESTARTED'), 'interrupted');
  assert.match(humanError('TOO_MANY_ACTIVE_JOBS'), /Ya hay descargas en curso en este dispositivo/);
  assert.match(humanError('SERVER_QUEUE_FULL'), /cola de descargas .* está llena/);
  assert.doesNotMatch(humanError('TOO_MANY_ACTIVE_JOBS'), /Sin conexión/);
});
