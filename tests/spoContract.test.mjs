// Contrato cruzado S!Play <-> spo: la fixture es idéntica a la de
// spo test/fixtures/splay-contract-v2.json. Si un lado cambia el
// contrato, este test y el de spo deben cambiar juntos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildOperationBody,
  knownTracksPayload,
  operationPhaseFromServer,
  serverLyricsStateToLocal,
  trackFilesOf,
} from '../src/services/manifestCore.ts';

const fixture = JSON.parse(
  fs.readFileSync(new URL('./fixtures/splay-contract-v2.json', import.meta.url), 'utf8'),
);

test('contrato: el cuerpo v2 que manda la app es el de la fixture', () => {
  const body = buildOperationBody({
    url: fixture.request.url,
    clientOperationId: fixture.request.operation.clientOperationId,
    kind: 'repair',
    knownTracks: fixture.request.operation.knownTracks,
    actions: fixture.request.operation.actions.map((a) => ({
      songId: a.songId,
      type: a.type,
    })),
  });
  assert.deepEqual(body, fixture.request);
});

test('contrato: actions solo viaja en repair y sin duplicados', () => {
  const check = buildOperationBody({
    url: fixture.request.url,
    clientOperationId: 'dev-abc123-op-0001',
    kind: 'check',
    knownTracks: [],
    actions: [{ songId: 'S000000000000000000001', type: 'lyrics' }],
  });
  assert.equal('actions' in check.operation, false);
  const repair = buildOperationBody({
    url: fixture.request.url,
    clientOperationId: 'dev-abc123-op-0001',
    kind: 'repair',
    knownTracks: [],
    actions: [
      { songId: 'S000000000000000000001', type: 'lyrics' },
      { songId: 'S000000000000000000001', type: 'lyrics' },
    ],
  });
  assert.equal(repair.operation.actions.length, 1);
});

test('contrato: knownTracks sale en forma canónica (boolean + none)', () => {
  const playlist = {
    tracks: [
      { songId: 'S000000000000000000001', fileName: 'A.opus', lyricsState: 'missing' },
      { songId: 'S000000000000000000002', fileName: 'B.opus', lyricsState: 'plain' },
      // Duplicado con mejor copia: se funde, no se repite.
      { songId: 'S000000000000000000001', fileName: null, lyricsState: 'synced' },
      { songId: 'local:xyz', fileName: 'C.opus', lyricsState: 'synced' },
    ],
  };
  assert.deepEqual(knownTracksPayload(playlist, new Set(['a.opus'])), [
    { songId: 'S000000000000000000001', audio: true, lyrics: 'synced' },
    { songId: 'S000000000000000000002', audio: false, lyrics: 'plain' },
  ]);
});

test('contrato: fases del servidor y status terminal', () => {
  for (const phase of fixture.phases) {
    assert.ok(operationPhaseFromServer(phase, 'running'));
  }
  assert.equal(operationPhaseFromServer('plan', 'running'), 'planning');
  assert.equal(operationPhaseFromServer('execute', 'running'), 'downloading');
  assert.equal(operationPhaseFromServer('metadata', 'running'), 'metadata');
  // El status terminal manda sobre la última fase guardada.
  assert.equal(operationPhaseFromServer('execute', 'failed'), 'failed');
  assert.equal(operationPhaseFromServer('done', 'cancelled'), 'cancelled');
  assert.equal(operationPhaseFromServer('execute', 'done'), 'done');
});

test('contrato: lyricsState del servidor y files de la track', () => {
  assert.equal(serverLyricsStateToLocal('none'), 'missing');
  assert.equal(serverLyricsStateToLocal('missing'), 'missing');
  assert.equal(serverLyricsStateToLocal('synced'), 'synced');
  assert.equal(serverLyricsStateToLocal('plain'), 'plain');
  assert.equal(serverLyricsStateToLocal('unknown'), 'unknown');
  assert.equal(serverLyricsStateToLocal('otra-cosa'), null);
  // Repair de solo letra: file null, la letra vive en files{}.
  assert.deepEqual(trackFilesOf(fixture.track), {
    audio: null,
    lyrics: 'Cumbia/Artista - Uno.lrc',
    plainLyrics: null,
  });
  // Servidor viejo con alias planos solamente.
  assert.deepEqual(
    trackFilesOf({ file: 'A.opus', lyricsFile: 'A.lrc', plainLyricsFile: null }),
    { audio: 'A.opus', lyrics: 'A.lrc', plainLyrics: null },
  );
  assert.ok(fixture.diffs.includes(fixture.track.diff));
  assert.ok(fixture.lyricsStates.includes(fixture.track.lyricsState));
  assert.ok(fixture.trackStatuses.includes(fixture.track.status));
});
