import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  pushRecentSearch,
  sanitizeRecentSearches,
  SEARCH_SUGGESTIONS,
  findInLibrary,
  findInLibraryIndex,
  libraryIndexOf,
  formatDuration,
  previewTrackOf,
  sanitizeCatalogTrack,
} from '../src/services/searchCore.ts';

const track = {
  deezerId: 1, title: 'Animals', version: null, artist: 'Martin Garrix',
  album: 'Animals', albumId: 2, durationSec: 304, isrc: 'NLZ541300467',
  coverUrl: 'https://cdn.example/c.jpg', previewUrl: 'https://prev.example/30.mp3',
  readable: true, explicit: false,
};
const local = {
  id: 'x', legacyId: 'x', songId: null, playlistLocalId: null,
  title: 'Animals', artist: 'Martin Garrix, Otro', collection: 'Banda',
  uri: 'content://x', fileName: 'a.mp3', lyricsUri: null,
  plainLyricsUri: null, source: 'carpeta',
};

describe('searchCore', () => {
  it('sanea resultados y descarta basura', () => {
    assert.equal(sanitizeCatalogTrack(track).title, 'Animals');
    assert.equal(sanitizeCatalogTrack({ title: 'x' }), null);
    assert.equal(sanitizeCatalogTrack(null), null);
  });
  it('ya en tu biblioteca por título+primer artista', () => {
    const collections = [{ name: 'Banda', folder: 'Banda', playlistLocalId: null, tracks: [local] }];
    assert.equal(findInLibrary(track, collections)?.id, 'x');
    assert.equal(findInLibrary({ ...track, title: 'Otra' }, collections), null);
    const index = libraryIndexOf(collections);
    assert.equal(findInLibraryIndex(track, index)?.id, 'x');
    assert.equal(findInLibraryIndex({ ...track, artist: 'Otro' }, index), null);
  });
  it('vista previa sintética sin contar como biblioteca', () => {
    const preview = previewTrackOf(track);
    assert.equal(preview.preview, true);
    assert.equal(preview.collection, 'Vista previa');
    assert.equal(previewTrackOf({ ...track, previewUrl: null }), null);
  });
  it('recientes: recientes primero, sin duplicados y con tope', () => {
    let list = [];
    list = pushRecentSearch(list, 'Hello');
    list = pushRecentSearch(list, 'Cumbia');
    list = pushRecentSearch(list, 'hello');
    assert.deepEqual(list, ['hello', 'Cumbia']);
    assert.deepEqual(pushRecentSearch(list, 'x'), list);
    for (let i = 0; i < 12; i += 1) list = pushRecentSearch(list, `q${i}`);
    assert.equal(list.length, 8);
    assert.deepEqual(sanitizeRecentSearches([' Cumbia ', 3, 'cumbia', 'x']), ['Cumbia']);
    assert.deepEqual(sanitizeRecentSearches('no'), []);
    assert.ok(SEARCH_SUGGESTIONS.length >= 6);
  });
  it('duración legible', () => {
    assert.equal(formatDuration(304), '5:04');
    assert.equal(formatDuration(null), null);
  });
});
