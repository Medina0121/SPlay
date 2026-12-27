// Pruebas de la caché de biblioteca y la concurrencia acotada del
// escaneo (node --test, TS directo sin compilar).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLibraryCache,
  libraryCacheApplies,
  presentByFolderFromCache,
  sanitizeLibraryCache,
} from '../src/services/libraryCacheCore.ts';
import { mapBounded } from '../src/services/sharedLibraryCore.ts';

const track = (over = {}) => ({
  id: 'song:1',
  legacyId: 'carpeta:content://x/1',
  songId: '1',
  playlistLocalId: 'pl-1',
  title: 'Canción',
  artist: 'Artista',
  collection: 'Banda',
  uri: 'content://x/1',
  fileName: 'Artista - Canción.opus',
  lyricsUri: 'content://x/1.lrc',
  plainLyricsUri: null,
  source: 'carpeta',
  ...over,
});

test('caché: se construye, se sanea y solo aplica a su carpeta', () => {
  const cache = buildLibraryCache({
    musicDirUri: 'content://carpeta',
    savedAt: 123,
    collections: [
      { name: 'Banda', folder: 'Banda', playlistLocalId: 'pl-1', tracks: [track()] },
      { name: 'Vacía', folder: 'Vacía', playlistLocalId: null, tracks: [] },
    ],
  });
  assert.equal(cache.totalTracks, 1);
  assert.equal(cache.withLyrics, 1);
  assert.equal(libraryCacheApplies(cache, 'content://carpeta'), true);
  assert.equal(libraryCacheApplies(cache, 'content://otra'), false);
  assert.equal(libraryCacheApplies(cache, null), false);
  assert.equal(libraryCacheApplies(null, null), false);

  const roundTrip = sanitizeLibraryCache(JSON.parse(JSON.stringify(cache)));
  assert.equal(roundTrip.totalTracks, 1);
  assert.equal(roundTrip.collections[0].tracks[0].title, 'Canción');
  const present = presentByFolderFromCache(roundTrip);
  assert.equal(present.get('banda').has('artista - canción.opus'), true);
});

test('caché corrupta no pinta biblioteca inventada', () => {
  assert.equal(sanitizeLibraryCache(null), null);
  assert.equal(sanitizeLibraryCache({ version: 2, collections: [] }), null);
  const saneada = sanitizeLibraryCache({
    version: 1,
    musicDirUri: null,
    totalTracks: 999,
    collections: [
      { name: 'Banda', tracks: [track(), { id: 'x' }, 'basura'] },
      { tracks: [] },
      'basura',
    ],
  });
  // El total guardado mentía: se recalcula de lo válido.
  assert.equal(saneada.totalTracks, 1);
  assert.equal(saneada.collections.length, 1);
});

test('mapBounded: orden preservado y concurrencia acotada', async () => {
  let running = 0;
  let peak = 0;
  const results = await mapBounded([30, 5, 20, 1, 10, 1, 1], 3, async (ms, index) => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, ms));
    running -= 1;
    return index * 2;
  });
  assert.deepEqual(results, [0, 2, 4, 6, 8, 10, 12]);
  assert.ok(peak <= 3, `pico ${peak} mayor que el límite`);
  assert.ok(peak > 1, 'no hubo paralelismo');
  assert.deepEqual(await mapBounded([], 4, async () => 1), []);
});
