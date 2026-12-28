// Pruebas del núcleo de biblioteca compartida (node --test).
// Importa el TS directo: Node 22+ retira tipos sin compilar.
// El FS es falso y en memoria; nada toca Expo ni el disco.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ensureSharedPlaylistDir,
  kindOfFileName,
  migrateInternalToShared,
  placeSharedFile,
  repairTimestampedSharedFiles,
  safEntryName,
  shouldUseSharedFolder,
  stripTimestampPrefix,
} from '../src/services/sharedLibraryCore.ts';

// FS falso: nodos por URI. Dirs guardan hijos por nombre.
const createFakeFs = () => {
  const nodes = new Map();
  const failMoveNames = new Set();
  const failCopyNames = new Set();
  const failRenameNames = new Set();

  const parentUri = (uri) => {
    const i = uri.lastIndexOf('/');
    return i > 0 ? uri.slice(0, i) : '';
  };
  const baseName = (uri) => uri.slice(uri.lastIndexOf('/') + 1);

  const dir = (parent, name) => {
    const uri = parent ? `${parent}/${name}` : name;
    const node = {
      uri,
      name,
      isDirectory: true,
      size: 0,
      children: new Map(),
    };
    nodes.set(uri, node);
    if (parent) nodes.get(parent)?.children?.set(name, node);
    return uri;
  };

  const file = (dirUri, name, size) => {
    const uri = `${dirUri}/${name}`;
    const node = { uri, name, isDirectory: false, size, children: null };
    nodes.set(uri, node);
    nodes.get(dirUri)?.children?.set(name, node);
    return uri;
  };

  const ops = () => ({
    listDir: async (dirUri) => {
      const node = nodes.get(dirUri);
      if (!node || !node.isDirectory) return [];
      return [...node.children.values()].map((c) => ({
        uri: c.uri,
        name: c.name,
        isDirectory: c.isDirectory,
        size: c.size,
      }));
    },
    makeDir: async (parentUri, name) => {
      const parent = nodes.get(parentUri);
      if (!parent || !parent.isDirectory) {
        throw new Error(`sin padre ${parentUri}`);
      }
      if (parent.children.has(name)) throw new Error('ya existe');
      return dir(parentUri, name);
    },
    copyIntoDir: async (fromFileUri, toDirUri, opts) => {
      const src = nodes.get(fromFileUri);
      if (!src || src.isDirectory) throw new Error('sin origen');
      if (failCopyNames.has(src.name)) throw new Error('copia rota');
      const dest = nodes.get(toDirUri);
      if (!dest || !dest.isDirectory) throw new Error('sin destino');
      const existing = dest.children.get(src.name);
      if (existing && !opts?.overwrite) throw new Error('ya existe');
      if (existing) nodes.delete(existing.uri);
      file(toDirUri, src.name, src.size);
    },
    moveIntoDir: async (fromFileUri, toDirUri, opts) => {
      const src = nodes.get(fromFileUri);
      if (!src || src.isDirectory) throw new Error('sin origen');
      if (failMoveNames.has(src.name)) throw new Error('movimiento roto');
      const dest = nodes.get(toDirUri);
      if (!dest || !dest.isDirectory) throw new Error('sin destino');
      const existing = dest.children.get(src.name);
      if (existing && !opts?.overwrite) throw new Error('ya existe');
      if (existing) nodes.delete(existing.uri);
      file(toDirUri, src.name, src.size);
      nodes.delete(fromFileUri);
      nodes.get(parentUri(fromFileUri))?.children?.delete(src.name);
    },
    copyToFile: async (fromFileUri, toFileUri, opts) => {
      const src = nodes.get(fromFileUri);
      if (!src || src.isDirectory) throw new Error('sin origen');
      const parent = nodes.get(parentUri(toFileUri));
      if (!parent || !parent.isDirectory) throw new Error('sin padre');
      const name = baseName(toFileUri);
      const existing = parent.children.get(name);
      if (existing && !opts?.overwrite) throw new Error('ya existe');
      if (existing) nodes.delete(existing.uri);
      file(parentUri(toFileUri), name, src.size);
    },
    renameFile: async (fileUri, newName) => {
      const src = nodes.get(fileUri);
      if (!src || src.isDirectory) throw new Error('sin origen');
      if (failRenameNames.has(src.name)) throw new Error('renombre roto');
      if (src.name === newName) return fileUri;
      const parent = nodes.get(parentUri(fileUri));
      if (!parent || !parent.isDirectory) throw new Error('sin padre');
      const existing = parent.children.get(newName);
      if (existing) nodes.delete(existing.uri);
      const uri = file(parentUri(fileUri), newName, src.size);
      nodes.delete(fileUri);
      parent.children.delete(src.name);
      return uri;
    },
    deleteUri: async (uri) => {
      const node = nodes.get(uri);
      if (!node) return;
      nodes.delete(uri);
      nodes.get(parentUri(uri))?.children?.delete(node.name);
    },
    fileSize: async (uri) => nodes.get(uri)?.size ?? 0,
  });

  return { nodes, dir, file, ops, failMoveNames, failCopyNames, failRenameNames };
};

const setup = () => {
  const fs = createFakeFs();
  const root = fs.dir(null, 'saf://musica');
  const stagingDir = fs.dir(null, 'file:///cache/splay-import');
  const repairDir = fs.dir(null, 'file:///cache/splay-repair');
  const backupRoot = fs.dir(null, 'file:///privado/splay-biblioteca');
  return { fs, ops: fs.ops(), root, stagingDir, repairDir, backupRoot };
};

test('decisión: solo celular Android con carpeta elegida', () => {
  assert.equal(
    shouldUseSharedFolder({ os: 'android', isTV: false, musicDirUri: 'saf://x' }),
    true,
  );
  assert.equal(
    shouldUseSharedFolder({ os: 'android', isTV: true, musicDirUri: 'saf://x' }),
    false,
  );
  assert.equal(
    shouldUseSharedFolder({ os: 'ios', isTV: false, musicDirUri: 'saf://x' }),
    false,
  );
  assert.equal(
    shouldUseSharedFolder({ os: 'android', isTV: false, musicDirUri: null }),
    false,
  );
  assert.equal(
    shouldUseSharedFolder({ os: 'android', isTV: false, musicDirUri: '   ' }),
    false,
  );
});

test('safEntryName: decodifica el documento y no el árbol', () => {
  assert.equal(
    safEntryName(
      'content://com.android.externalstorage.documents/tree/primary%3AMusic%2FSpotify/document/primary%3AMusic%2FSpotify%2FPrueba%20de%20chillonas%2FMartin%20Garrix%20-%20Animals.mp3',
    ),
    'Martin Garrix - Animals.mp3',
  );
  assert.equal(
    safEntryName(
      'content://com.android.externalstorage.documents/tree/primary%3AMusic%2FSpotify/document/primary%3AMusic%2FSpotify%2FPrueba%20de%20chillonas',
    ),
    'Prueba de chillonas',
  );
  assert.equal(safEntryName('file:///a/b/Canción.mp3'), 'Canción.mp3');
  assert.equal(safEntryName('raro%zz%nombre.mp3'), 'raro%zz%nombre.mp3');
});

test('place: archivo nuevo crea la subcarpeta y queda importado', async () => {
  const { fs, ops, root, stagingDir, backupRoot } = setup();
  const staging = fs.file(stagingDir, 'Martin Garrix - Animals.mp3', 4990430);
  const out = await placeSharedFile(ops, {
    rootUri: root,
    folder: 'Prueba de chillonas',
    stagingUri: staging,
    stagingSize: 4990430,
    fileName: 'Martin Garrix - Animals.mp3',
    replace: false,
    backupDirUri: backupRoot,
  });
  assert.equal(out.status, 'imported');
  const playlist = fs.nodes.get(`${root}/Prueba de chillonas`);
  assert.ok(playlist?.isDirectory);
  const placed = playlist.children.get('Martin Garrix - Animals.mp3');
  assert.equal(placed?.size, 4990430);
  assert.equal(fs.nodes.has(staging), false);
});

test('place: subcarpeta existente se reutiliza sin duplicar', async () => {
  const { fs, ops, root, stagingDir, backupRoot } = setup();
  fs.dir(root, 'Prueba de chillonas');
  const staging = fs.file(stagingDir, 'A.mp3', 100);
  await placeSharedFile(ops, {
    rootUri: root,
    folder: 'prueba de CHILLONAS',
    stagingUri: staging,
    stagingSize: 100,
    fileName: 'A.mp3',
    replace: false,
    backupDirUri: backupRoot,
  });
  const kids = [...fs.nodes.get(root).children.keys()];
  assert.deepEqual(kids, ['Prueba de chillonas']);
});

test('place: existente sin reemplazar no se pisa', async () => {
  const { fs, ops, root, stagingDir, backupRoot } = setup();
  const dir = fs.dir(root, 'Prueba de chillonas');
  fs.file(dir, 'Martin Garrix - Animals.mp3', 111);
  const staging = fs.file(stagingDir, 'Martin Garrix - Animals.mp3', 4990430);
  const out = await placeSharedFile(ops, {
    rootUri: root,
    folder: 'Prueba de chillonas',
    stagingUri: staging,
    stagingSize: 4990430,
    fileName: 'Martin Garrix - Animals.mp3',
    replace: false,
    backupDirUri: backupRoot,
  });
  assert.equal(out.status, 'skipped-existing');
  assert.equal(
    fs.nodes.get(`${dir}/Martin Garrix - Animals.mp3`).size,
    111,
  );
  assert.equal(fs.nodes.has(staging), true);
});

test('place: reemplazar respalda el anterior con su nombre', async () => {
  const { fs, ops, root, stagingDir, backupRoot } = setup();
  const dir = fs.dir(root, 'Prueba de chillonas');
  fs.file(dir, 'Martin Garrix - Animals.mp3', 111);
  const staging = fs.file(stagingDir, 'Martin Garrix - Animals.mp3', 4990430);
  const out = await placeSharedFile(ops, {
    rootUri: root,
    folder: 'Prueba de chillonas',
    stagingUri: staging,
    stagingSize: 4990430,
    fileName: 'Martin Garrix - Animals.mp3',
    replace: true,
    backupDirUri: backupRoot,
  });
  assert.equal(out.status, 'replaced');
  assert.equal(
    fs.nodes.get(`${dir}/Martin Garrix - Animals.mp3`).size,
    4990430,
  );
  const backups = [...fs.nodes.get(backupRoot).children.values()];
  assert.equal(backups.length, 1);
  assert.ok(backups[0].name.startsWith('.saf-bak-'));
  const kept = [...fs.nodes.get(backups[0].uri).children.values()];
  assert.deepEqual(
    kept.map((k) => [k.name, k.size]),
    [['Martin Garrix - Animals.mp3', 111]],
  );
});

test('place: si la escritura falla, el original vuelve', async () => {
  const { fs, ops, root, stagingDir, backupRoot } = setup();
  const dir = fs.dir(root, 'Prueba de chillonas');
  fs.file(dir, 'Martin Garrix - Animals.mp3', 111);
  const staging = fs.file(stagingDir, 'Martin Garrix - Animals.mp3', 4990430);
  fs.failMoveNames.add('Martin Garrix - Animals.mp3');
  await assert.rejects(
    placeSharedFile(ops, {
      rootUri: root,
      folder: 'Prueba de chillonas',
      stagingUri: staging,
      stagingSize: 4990430,
      fileName: 'Martin Garrix - Animals.mp3',
      replace: true,
      backupDirUri: backupRoot,
    }),
  );
  assert.equal(
    fs.nodes.get(`${dir}/Martin Garrix - Animals.mp3`).size,
    111,
  );
  assert.equal(fs.nodes.has(staging), true);
});

test('place: sin carpeta de playlist escribe en la raíz elegida', async () => {
  const { fs, ops, root, stagingDir, backupRoot } = setup();
  const staging = fs.file(stagingDir, 'Suelta.mp3', 50);
  const out = await placeSharedFile(ops, {
    rootUri: root,
    folder: null,
    stagingUri: staging,
    stagingSize: 50,
    fileName: 'Suelta.mp3',
    replace: false,
    backupDirUri: backupRoot,
  });
  assert.equal(out.status, 'imported');
  assert.equal(fs.nodes.get(`${root}/Suelta.mp3`).size, 50);
});

test('migración: mueve audio y letra, y borra el original', async () => {
  const { fs, ops, root } = setup();
  const internal = fs.dir(null, 'file:///privado/splay-biblioteca');
  const playlist = fs.dir(internal, 'Prueba de chillonas');
  fs.file(playlist, 'Martin Garrix - Animals.mp3', 4990430);
  fs.file(playlist, 'Martin Garrix - Animals.lrc', 1200);
  const loose = fs.dir(null, 'file:///privado/splay-descargas');
  fs.file(loose, 'Suelta.mp3', 70);
  const counts = await migrateInternalToShared(ops, {
    rootUri: root,
    files: [
      {
        uri: `${playlist}/Martin Garrix - Animals.mp3`,
        name: 'Martin Garrix - Animals.mp3',
        folder: 'Prueba de chillonas',
        size: 4990430,
        kind: 'audio',
      },
      {
        uri: `${playlist}/Martin Garrix - Animals.lrc`,
        name: 'Martin Garrix - Animals.lrc',
        folder: 'Prueba de chillonas',
        size: 1200,
        kind: 'lyrics',
      },
      {
        uri: `${loose}/Suelta.mp3`,
        name: 'Suelta.mp3',
        folder: null,
        size: 70,
        kind: 'audio',
      },
    ],
  });
  assert.deepEqual(counts, {
    moved: 3,
    alreadyShared: 0,
    conflicts: 0,
    failed: 0,
    failures: [],
  });
  assert.equal(
    fs.nodes.get(`${root}/Prueba de chillonas/Martin Garrix - Animals.mp3`)
      .size,
    4990430,
  );
  assert.equal(
    fs.nodes.get(`${root}/Prueba de chillonas/Martin Garrix - Animals.lrc`)
      .size,
    1200,
  );
  assert.equal(fs.nodes.get(`${root}/Suelta.mp3`).size, 70);
  assert.equal(fs.nodes.has(`${playlist}/Martin Garrix - Animals.mp3`), false);
  assert.equal(fs.nodes.has(`${loose}/Suelta.mp3`), false);
});

test('migración: ya compartido y conflicto se dejan en su sitio', async () => {
  const { fs, ops, root } = setup();
  const sharedDir = fs.dir(root, 'Prueba de chillonas');
  fs.file(sharedDir, 'Ya.mp3', 100);
  fs.file(sharedDir, 'Otro.mp3', 999);
  const internal = fs.dir(null, 'file:///privado/splay-biblioteca');
  const playlist = fs.dir(internal, 'Prueba de chillonas');
  fs.file(playlist, 'Ya.mp3', 100);
  fs.file(playlist, 'Otro.mp3', 50);
  const counts = await migrateInternalToShared(ops, {
    rootUri: root,
    files: [
      {
        uri: `${playlist}/Ya.mp3`,
        name: 'Ya.mp3',
        folder: 'Prueba de chillonas',
        size: 100,
        kind: 'audio',
      },
      {
        uri: `${playlist}/Otro.mp3`,
        name: 'Otro.mp3',
        folder: 'Prueba de chillonas',
        size: 50,
        kind: 'audio',
      },
    ],
  });
  assert.deepEqual(counts, {
    moved: 0,
    alreadyShared: 1,
    conflicts: 1,
    failed: 0,
    failures: [],
  });
  assert.equal(fs.nodes.has(`${playlist}/Ya.mp3`), true);
  assert.equal(fs.nodes.has(`${playlist}/Otro.mp3`), true);
  assert.equal(fs.nodes.get(`${sharedDir}/Otro.mp3`).size, 999);
});

test('migración: salta respaldos, temporales y otros; un fallo no tumba el resto', async () => {
  const { fs, ops, root } = setup();
  const internal = fs.dir(null, 'file:///privado/splay-biblioteca');
  const playlist = fs.dir(internal, 'Prueba de chillonas');
  fs.file(playlist, 'Buena.mp3', 10);
  fs.file(playlist, 'Rota.mp3', 20);
  fs.file(playlist, 'Vieja.mp3.bak-123', 30);
  fs.file(playlist, 'Mitad.mp3.tmp', 40);
  fs.file(playlist, 'Portada.jpg', 50);
  fs.failCopyNames.add('Rota.mp3');
  const counts = await migrateInternalToShared(ops, {
    rootUri: root,
    files: [
      {
        uri: `${playlist}/Buena.mp3`,
        name: 'Buena.mp3',
        folder: 'Prueba de chillonas',
        size: 10,
        kind: 'audio',
      },
      {
        uri: `${playlist}/Rota.mp3`,
        name: 'Rota.mp3',
        folder: 'Prueba de chillonas',
        size: 20,
        kind: 'audio',
      },
      {
        uri: `${playlist}/Vieja.mp3.bak-123`,
        name: 'Vieja.mp3.bak-123',
        folder: 'Prueba de chillonas',
        size: 30,
        kind: 'other',
      },
      {
        uri: `${playlist}/Mitad.mp3.tmp`,
        name: 'Mitad.mp3.tmp',
        folder: 'Prueba de chillonas',
        size: 40,
        kind: 'other',
      },
      {
        uri: `${playlist}/Portada.jpg`,
        name: 'Portada.jpg',
        folder: 'Prueba de chillonas',
        size: 50,
        kind: 'other',
      },
    ],
  });
  assert.equal(counts.moved, 1);
  assert.equal(counts.failed, 1);
  assert.deepEqual(counts.failures, ['Prueba de chillonas/Rota.mp3']);
  assert.equal(fs.nodes.has(`${playlist}/Vieja.mp3.bak-123`), true);
  assert.equal(fs.nodes.has(`${playlist}/Portada.jpg`), true);
});

test('migración: sin archivos no hace nada', async () => {
  const { ops, root } = setup();
  const counts = await migrateInternalToShared(ops, {
    rootUri: root,
    files: [],
  });
  assert.deepEqual(counts, {
    moved: 0,
    alreadyShared: 0,
    conflicts: 0,
    failed: 0,
    failures: [],
  });
});

test('kindOfFileName: audio, letra y resto', () => {
  assert.equal(kindOfFileName('A.mp3'), 'audio');
  assert.equal(kindOfFileName('A.OPUS'), 'audio');
  assert.equal(kindOfFileName('A.lrc'), 'lyrics');
  assert.equal(kindOfFileName('A.lyrics.txt'), 'plain');
  assert.equal(kindOfFileName('A.jpg'), 'other');
  assert.equal(kindOfFileName('A.mp3.bak-1'), 'other');
});

test('place: staging con timestamp queda con el nombre final', async () => {
  const { fs, ops, root, stagingDir, backupRoot } = setup();
  const staging = fs.file(
    stagingDir,
    '1798397758051-Carlos Pérez - Las Manos Quietas (85 Versión).mp3',
    3728975,
  );
  const out = await placeSharedFile(ops, {
    rootUri: root,
    folder: 'Prueba de chillonas',
    stagingUri: staging,
    stagingSize: 3728975,
    fileName: 'Carlos Pérez - Las Manos Quietas (85 Versión).mp3',
    replace: false,
    backupDirUri: backupRoot,
  });
  assert.equal(out.status, 'imported');
  const playlist = fs.nodes.get(`${root}/Prueba de chillonas`);
  assert.equal(
    playlist.children.get('Carlos Pérez - Las Manos Quietas (85 Versión).mp3')
      ?.size,
    3728975,
  );
  assert.equal(
    playlist.children.has(
      '1798397758051-Carlos Pérez - Las Manos Quietas (85 Versión).mp3',
    ),
    false,
  );
  assert.equal(fs.nodes.has(staging), false);
});

test('place: staging con timestamp y reemplazo respalda el anterior', async () => {
  const { fs, ops, root, stagingDir, backupRoot } = setup();
  const dir = fs.dir(root, 'Prueba de chillonas');
  fs.file(dir, 'Martin Garrix - Animals.mp3', 111);
  const staging = fs.file(
    stagingDir,
    '1798397769590-Martin Garrix - Animals.mp3',
    4990430,
  );
  const out = await placeSharedFile(ops, {
    rootUri: root,
    folder: 'Prueba de chillonas',
    stagingUri: staging,
    stagingSize: 4990430,
    fileName: 'Martin Garrix - Animals.mp3',
    replace: true,
    backupDirUri: backupRoot,
  });
  assert.equal(out.status, 'replaced');
  assert.equal(
    fs.nodes.get(`${dir}/Martin Garrix - Animals.mp3`).size,
    4990430,
  );
  const backups = [...fs.nodes.get(backupRoot).children.values()];
  assert.equal(backups.length, 1);
  const kept = [...fs.nodes.get(backups[0].uri).children.values()];
  assert.deepEqual(
    kept.map((k) => [k.name, k.size]),
    [['Martin Garrix - Animals.mp3', 111]],
  );
});

test('place: si el renombrado falla, no se toca el destino', async () => {
  const { fs, ops, root, stagingDir, backupRoot } = setup();
  const dir = fs.dir(root, 'Prueba de chillonas');
  fs.file(dir, 'Martin Garrix - Animals.mp3', 111);
  const staging = fs.file(
    stagingDir,
    '1798397769590-Martin Garrix - Animals.mp3',
    4990430,
  );
  fs.failRenameNames.add('1798397769590-Martin Garrix - Animals.mp3');
  await assert.rejects(
    placeSharedFile(ops, {
      rootUri: root,
      folder: 'Prueba de chillonas',
      stagingUri: staging,
      stagingSize: 4990430,
      fileName: 'Martin Garrix - Animals.mp3',
      replace: true,
      backupDirUri: backupRoot,
    }),
  );
  assert.equal(
    fs.nodes.get(`${dir}/Martin Garrix - Animals.mp3`).size,
    111,
  );
  assert.equal(fs.nodes.has(staging), true);
});

test('stripTimestampPrefix: solo prefijo de milisegundos en audio o letra', () => {
  assert.equal(
    stripTimestampPrefix(
      '1798397758051-Carlos Pérez - Las Manos Quietas (85 Versión).mp3',
    ),
    'Carlos Pérez - Las Manos Quietas (85 Versión).mp3',
  );
  assert.equal(
    stripTimestampPrefix('1798397758051-Carlos Pérez - Las Manos Quietas (85 Versión).lrc'),
    'Carlos Pérez - Las Manos Quietas (85 Versión).lrc',
  );
  assert.equal(stripTimestampPrefix('Martin Garrix - Animals.mp3'), null);
  assert.equal(stripTimestampPrefix('123-A.mp3'), null);
  assert.equal(stripTimestampPrefix('1798397758051-Portada.jpg'), null);
  assert.equal(stripTimestampPrefix('1798397758051-.mp3'), null);
});

test('repair: renombra audio y letra con timestamp y los deja asociados', async () => {
  const { fs, ops, root, repairDir } = setup();
  const dir = fs.dir(root, 'Prueba de chillonas');
  fs.file(
    dir,
    '1798397758051-Carlos Pérez - Las Manos Quietas (85 Versión).mp3',
    3728975,
  );
  fs.file(
    dir,
    '1798397758051-Carlos Pérez - Las Manos Quietas (85 Versión).lrc',
    1200,
  );
  fs.file(dir, 'Martin Garrix - Animals.mp3', 4990430);
  const counts = await repairTimestampedSharedFiles(ops, {
    rootUri: root,
    stagingDirUri: repairDir,
  });
  assert.deepEqual(counts, {
    renamed: 2,
    deduped: 0,
    conflicts: 0,
    failed: 0,
    failures: [],
  });
  const names = [...fs.nodes.get(dir).children.keys()].sort();
  assert.deepEqual(names, [
    'Carlos Pérez - Las Manos Quietas (85 Versión).lrc',
    'Carlos Pérez - Las Manos Quietas (85 Versión).mp3',
    'Martin Garrix - Animals.mp3',
  ]);
  assert.equal(
    fs.nodes.get(`${dir}/Carlos Pérez - Las Manos Quietas (85 Versión).mp3`)
      .size,
    3728975,
  );
  assert.equal(
    fs.nodes.get(`${dir}/Carlos Pérez - Las Manos Quietas (85 Versión).lrc`)
      .size,
    1200,
  );
  // Misma base: el escaneo asocia la letra con el audio.
  const base = (n) => n.slice(0, n.lastIndexOf('.'));
  assert.equal(
    base('Carlos Pérez - Las Manos Quietas (85 Versión).mp3'),
    base('Carlos Pérez - Las Manos Quietas (85 Versión).lrc'),
  );
});

test('repair: final existente con mismo tamaño es duplicado y se borra', async () => {
  const { fs, ops, root, repairDir } = setup();
  const dir = fs.dir(root, 'Prueba de chillonas');
  fs.file(dir, 'Martin Garrix - Animals.mp3', 4990430);
  fs.file(dir, '1798397769590-Martin Garrix - Animals.mp3', 4990430);
  const counts = await repairTimestampedSharedFiles(ops, {
    rootUri: root,
    stagingDirUri: repairDir,
  });
  assert.deepEqual(counts, {
    renamed: 0,
    deduped: 1,
    conflicts: 0,
    failed: 0,
    failures: [],
  });
  assert.equal(
    fs.nodes.get(`${dir}/Martin Garrix - Animals.mp3`).size,
    4990430,
  );
  assert.equal(
    fs.nodes.get(dir).children.has('1798397769590-Martin Garrix - Animals.mp3'),
    false,
  );
});

test('repair: final existente con otro tamaño es conflicto y se dejan los dos', async () => {
  const { fs, ops, root, repairDir } = setup();
  const dir = fs.dir(root, 'Prueba de chillonas');
  fs.file(dir, 'Martin Garrix - Animals.mp3', 111);
  fs.file(dir, '1798397769590-Martin Garrix - Animals.mp3', 4990430);
  const counts = await repairTimestampedSharedFiles(ops, {
    rootUri: root,
    stagingDirUri: repairDir,
  });
  assert.deepEqual(counts, {
    renamed: 0,
    deduped: 0,
    conflicts: 1,
    failed: 0,
    failures: [],
  });
  assert.equal(
    fs.nodes.get(`${dir}/Martin Garrix - Animals.mp3`).size,
    111,
  );
  assert.equal(
    fs.nodes.get(`${dir}/1798397769590-Martin Garrix - Animals.mp3`).size,
    4990430,
  );
});

test('repair: un fallo no tumba el resto y el original queda', async () => {
  const { fs, ops, root, repairDir } = setup();
  const dir = fs.dir(root, 'Prueba de chillonas');
  fs.file(dir, '1798397769590-Martin Garrix - Animals.mp3', 4990430);
  fs.file(
    dir,
    '1798397758051-Carlos Pérez - Las Manos Quietas (85 Versión).mp3',
    3728975,
  );
  fs.failMoveNames.add('Martin Garrix - Animals.mp3');
  const counts = await repairTimestampedSharedFiles(ops, {
    rootUri: root,
    stagingDirUri: repairDir,
  });
  assert.equal(counts.renamed, 1);
  assert.equal(counts.failed, 1);
  assert.deepEqual(counts.failures, [
    'Prueba de chillonas/1798397769590-Martin Garrix - Animals.mp3',
  ]);
  assert.equal(
    fs.nodes.get(`${dir}/1798397769590-Martin Garrix - Animals.mp3`).size,
    4990430,
  );
  assert.equal(
    fs.nodes.get(`${dir}/Carlos Pérez - Las Manos Quietas (85 Versión).mp3`)
      .size,
    3728975,
  );
});

test('repair: sin archivos con timestamp no hace nada', async () => {
  const { fs, ops, root, repairDir } = setup();
  const dir = fs.dir(root, 'Prueba de chillonas');
  fs.file(dir, 'Martin Garrix - Animals.mp3', 4990430);
  fs.file(dir, 'Vieja.mp3.bak-123', 30);
  fs.file(dir, 'Portada.jpg', 50);
  fs.file(dir, '1798397758051-Portada.jpg', 60);
  const counts = await repairTimestampedSharedFiles(ops, {
    rootUri: root,
    stagingDirUri: repairDir,
  });
  assert.deepEqual(counts, {
    renamed: 0,
    deduped: 0,
    conflicts: 0,
    failed: 0,
    failures: [],
  });
  assert.equal(fs.nodes.get(dir).children.size, 4);
});

test('place: listado SAF sin tamaños resuelve solo el archivo colocado', async () => {
  const { fs, ops, root, stagingDir, backupRoot } = setup();
  const dir = fs.dir(root, 'Todo');
  // Carpeta grande tipo «Todo»: cientos de archivos ajenos.
  for (let i = 0; i < 300; i += 1) fs.file(dir, `Otra ${i}.mp3`, 1000 + i);
  let sizeQueries = 0;
  const safOps = {
    ...ops,
    listDir: async (dirUri) =>
      (await ops.listDir(dirUri)).map((e) => ({ ...e, size: null })),
    fileSize: async (uri) => {
      sizeQueries += 1;
      return ops.fileSize(uri);
    },
  };
  const staging = fs.file(stagingDir, 'Plan B - Es un Secreto.mp3', 4990430);
  const out = await placeSharedFile(safOps, {
    rootUri: root,
    folder: 'Todo',
    stagingUri: staging,
    stagingSize: 4990430,
    fileName: 'Plan B - Es un Secreto.mp3',
    replace: false,
    backupDirUri: backupRoot,
  });
  assert.equal(out.status, 'imported');
  // Solo se pregunta el tamaño del archivo colocado, no el de los
  // 300 ajenos en cada listado.
  assert.ok(sizeQueries <= 2, `consultas de tamaño: ${sizeQueries}`);
});
