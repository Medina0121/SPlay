// Persistencia del manifiesto: archivo propio de la app, escritura
// atómica (temporal + reemplazo) con respaldo .bak anterior.
//
// Corrupción: si el principal no parsea se intenta el respaldo; si
// tampoco, se empieza vacío y se avisa (recovered='empty'). La
// música jamás se toca desde aquí: esto solo lee/escribe el índice.

import { Directory, File, Paths } from 'expo-file-system';
import {
  emptyManifest,
  parseManifest,
  type Manifest,
} from './manifestCore';

export type ManifestLoad = {
  manifest: Manifest;
  // 'main' normal, 'backup' se recuperó del respaldo,
  // 'empty' no había manifiesto utilizable (primera vez o daño).
  recovered: 'main' | 'backup' | 'empty';
};

const manifestDir = (): Directory => new Directory(Paths.document, 'splay-datos');
const mainFile = (): File => new File(manifestDir(), 'manifiesto.json');
const backupFile = (): File => new File(manifestDir(), 'manifiesto.json.bak');
const tempFile = (): File => new File(manifestDir(), 'manifiesto.json.tmp');

const readText = async (file: File): Promise<string | null> => {
  try {
    if (!file.exists) return null;
    return await file.text();
  } catch {
    return null;
  }
};

export const loadManifest = async (): Promise<ManifestLoad> => {
  const main = parseManifest(await readText(mainFile()));
  if (main) return { manifest: main, recovered: 'main' };
  const backup = parseManifest(await readText(backupFile()));
  if (backup) return { manifest: backup, recovered: 'backup' };
  return { manifest: emptyManifest(Date.now()), recovered: 'empty' };
};

// Cola de escritura: dos guardados seguidos no se pisan el temporal.
let writeQueue: Promise<void> = Promise.resolve();

export const saveManifest = (manifest: Manifest): Promise<void> => {
  const run = async (): Promise<void> => {
    const dir = manifestDir();
    if (!dir.exists) dir.create({ intermediates: true });
    const main = mainFile();
    const backup = backupFile();
    const temp = tempFile();
    // 1) Temporal completo y verificado releyendo el parseo.
    if (temp.exists) temp.delete();
    temp.create();
    await temp.write(JSON.stringify(manifest));
    const written = parseManifest(await readText(temp));
    if (!written) throw new Error('manifiesto temporal inválido');
    // 2) El principal anterior pasa a respaldo antes de reemplazar.
    if (main.exists) {
      if (backup.exists) backup.delete();
      await main.copy(backup);
    }
    // 3) Reemplazo: mover el temporal sobre el principal. Si el
    // movimiento falla, el principal anterior sigue intacto.
    await temp.move(main, { overwrite: true });
  };
  writeQueue = writeQueue.then(run, run);
  return writeQueue;
};
