// Operaciones reales sobre la carpeta compartida (SAF) para el
// núcleo puro de sharedLibraryCore. Solo este módulo toca Expo.
//
// Detalle que decide la implementación: la API legacy de
// expo-file-system NO escribe en SAF (su copyAsync trata el destino
// como ruta file://); la API nueva (File/Directory) sí, porque su
// copy/move nativo resuelve destinos SAF con CopyMoveStrategy. Por
// eso listDir/makeDir/copy/move usan la API nueva, y solo
// delete/size usan la legacy (getInfoAsync/deleteAsync sí aceptan
// URIs content://).
//
// Nombre de las entradas: Directory.list() devuelve name =
// basename de la URI, que para documentos SAF es el ID codificado,
// no el nombre visible. Para content:// se decodifica con
// safEntryName; para file:// el nombre ya viene bien.

import { Directory, File, Paths } from 'expo-file-system';
import { deleteAsync, getInfoAsync } from 'expo-file-system/legacy';
import { downloadsDirectory, internalLibraryDirectory } from './library';
import {
  kindOfFileName,
  migrateInternalToShared,
  repairTimestampedSharedFiles,
  safEntryName,
  type InternalFile,
  type MigrationCounts,
  type SharedDirEntry,
  type SharedFsOps,
  type TimestampRepairCounts,
} from './sharedLibraryCore';

const entryName = (entry: File | Directory): string =>
  entry.uri.startsWith('content://') ? safEntryName(entry.uri) : entry.name;

export const expoSharedFsOps: SharedFsOps = {
  listDir: async (dirUri: string): Promise<SharedDirEntry[]> => {
    const dir = new Directory(dirUri);
    if (!dir.exists) return [];
    return dir.list().map((entry) => ({
      uri: entry.uri,
      name: entryName(entry),
      isDirectory: entry instanceof Directory,
      // En SAF no se pide el tamaño al listar: sería una consulta
      // al proveedor por archivo y «Todo» tiene cientos. El núcleo
      // lo resuelve puntual con fileSize solo donde importa.
      size:
        entry instanceof File && !entry.uri.startsWith('content://')
          ? entry.size
          : entry instanceof File
            ? null
            : 0,
    }));
  },
  makeDir: async (parentUri: string, name: string): Promise<string> =>
    new Directory(parentUri).createDirectory(name).uri,
  copyIntoDir: async (
    fromFileUri: string,
    toDirUri: string,
    opts?: { overwrite?: boolean },
  ): Promise<void> => {
    await new File(fromFileUri).copy(new Directory(toDirUri), {
      overwrite: opts?.overwrite ?? false,
    });
  },
  // Renombra un archivo dentro de su propia carpeta. Solo se usa
  // sobre staging en caché (file://): ahí el padre es una ruta
  // normal y el destino se construye bien.
  renameFile: async (fileUri: string, newName: string): Promise<string> => {
    const file = new File(fileUri);
    if (file.name === newName) return file.uri;
    const dest = new File(file.parentDirectory, newName);
    await file.move(dest, { overwrite: true });
    return dest.uri;
  },
  moveIntoDir: async (
    fromFileUri: string,
    toDirUri: string,
    opts?: { overwrite?: boolean },
  ): Promise<void> => {
    await new File(fromFileUri).move(new Directory(toDirUri), {
      overwrite: opts?.overwrite ?? false,
    });
  },
  copyToFile: async (
    fromFileUri: string,
    toFileUri: string,
    opts?: { overwrite?: boolean },
  ): Promise<void> => {
    await new File(fromFileUri).copy(new File(toFileUri), {
      overwrite: opts?.overwrite ?? false,
    });
  },
  deleteUri: async (uri: string): Promise<void> => {
    await deleteAsync(uri, { idempotent: true }).catch(() => undefined);
  },
  fileSize: async (uri: string): Promise<number> => {
    const info = await getInfoAsync(uri).catch(() => null);
    return info?.exists ? (info.size ?? 0) : 0;
  },
};

// Archivos de la biblioteca interna y descargas sueltas, listos
// para migrar. Solo audio y letras; lo demás (respaldos, portadas
// en caché) se queda donde está.
export const gatherInternalFiles = (): InternalFile[] => {
  const files: InternalFile[] = [];
  const root = internalLibraryDirectory();
  if (root.exists) {
    for (const entry of root.list()) {
      if (!(entry instanceof Directory)) continue;
      for (const f of entry.list()) {
        if (f instanceof File) {
          files.push({
            uri: f.uri,
            name: f.name,
            folder: entry.name,
            size: f.size,
            kind: kindOfFileName(f.name),
          });
        }
      }
    }
  }
  const loose = downloadsDirectory();
  if (loose.exists) {
    for (const f of loose.list()) {
      if (f instanceof File) {
        files.push({
          uri: f.uri,
          name: f.name,
          folder: null,
          size: f.size,
          kind: kindOfFileName(f.name),
        });
      }
    }
  }
  return files;
};

// Repara en la carpeta elegida los archivos que quedaron con el
// nombre del staging (<timestamp>-<final>): los renombra al final
// correcto para que la biblioteca lea bien artista/título y
// Cuidado deje de marcarlos. Null sin carpeta elegida. Idempotente:
// sin archivos con timestamp no hace nada, así que puede correr en
// cada rescan.
export const runSharedTimestampRepair = async (
  musicDirUri: string | null,
): Promise<TimestampRepairCounts | null> => {
  if (!musicDirUri?.trim()) return null;
  const stagingRoot = new Directory(Paths.cache, 'splay-repair');
  if (!stagingRoot.exists) stagingRoot.create({ intermediates: true });
  return repairTimestampedSharedFiles(expoSharedFsOps, {
    rootUri: musicDirUri,
    stagingDirUri: stagingRoot.uri,
  });
};

// Migración de lo ya descargado en privado a la carpeta elegida.
// Null sin carpeta elegida. Idempotente: con la biblioteca interna
// vacía no hace nada, así que puede correr en cada rescan.
export const runSharedMigration = async (
  musicDirUri: string | null,
): Promise<MigrationCounts | null> => {
  if (!musicDirUri?.trim()) return null;
  const files = gatherInternalFiles();
  if (files.length === 0) {
    return { moved: 0, alreadyShared: 0, conflicts: 0, failed: 0, failures: [] };
  }
  return migrateInternalToShared(expoSharedFsOps, {
    rootUri: musicDirUri,
    files,
  });
};
