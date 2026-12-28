// Biblioteca compartida: descargas del servidor a la carpeta elegida
// (SAF) y migración de la biblioteca interna. Núcleo puro: sin
// imports de React Native ni de Expo, para probarse con node --test.
//
// Por qué SAF y no MediaStore: la carpeta ya la eligió la persona y
// la app ya la lee por SAF; escribir ahí no pide permisos nuevos ni
// dependencias nuevas. El proveedor de documentos del sistema
// indexa en MediaStore lo que se crea o mueve por SAF
// (FileSystemProvider.updateMediaStore -> MediaStore.scanFile), así
// que el gestor de archivos ve los archivos sin escaneo manual.
// El destino es la misma subcarpeta por playlist que ya usa la
// biblioteca real (Music/Spotify/<playlist>/).
//
// Reglas:
//  - Solo celular Android con carpeta elegida (no TV, no iOS).
//  - Sin carpeta elegida, todo sigue como antes (biblioteca interna).
//  - Nunca se pisa sin respaldo: al reemplazar, el anterior se copia
//    a .saf-bak-<fecha>/ dentro de la carpeta privada y se restaura
//    si la escritura falla. Nada se borra sin verificar antes.
//  - La migración nunca tira la corrida por un archivo: junta
//    fallos y sigue con el resto.

import { sanitizeFolderName } from './manifestCore.ts';

export type SharedDirEntry = {
  uri: string;
  name: string;
  isDirectory: boolean;
  // Null = no se preguntó. En SAF pedir el tamaño de cada entrada
  // al listar es una consulta al proveedor de documentos por
  // archivo: listar «Todo» (300+ archivos) antes y después de
  // colocar cada canción convertía la importación en decenas de
  // miles de consultas y la fase parecía colgada una hora. El
  // tamaño se resuelve solo del archivo que importa, con fileSize.
  size: number | null;
};

// Tamaño real de una entrada: el del listado si vino, o una sola
// consulta puntual si el listado no lo trajo (SAF).
export const entrySize = async (
  ops: SharedFsOps,
  entry: SharedDirEntry,
): Promise<number> =>
  entry.size !== null && entry.size > 0
    ? entry.size
    : ops.fileSize(entry.uri).catch(() => 0);

// Mapa asíncrono con concurrencia acotada y orden preservado.
// Listar carpetas SAF una por una era gran parte del arranque de
// casi un minuto; en paralelo sin límite, el proveedor de
// documentos se satura. Cuatro a la vez es el punto seguro.
export const mapBounded = async <T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index], index);
    }
  };
  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    () => worker(),
  );
  await Promise.all(workers);
  return results;
};

// Operaciones mínimas sobre archivos, inyectadas para probar sin
// Expo. Las URIs pueden ser file:// (privado) o content:// (SAF);
// la implementación real usa la API nueva de expo-file-system, cuyo
// copy/move nativo sí admite destinos SAF (la legacy no: su
// copyAsync trata el destino como ruta de archivo).
export type SharedFsOps = {
  listDir(dirUri: string): Promise<SharedDirEntry[]>;
  makeDir(parentUri: string, name: string): Promise<string>;
  copyIntoDir(
    fromFileUri: string,
    toDirUri: string,
    opts?: { overwrite?: boolean },
  ): Promise<void>;
  moveIntoDir(
    fromFileUri: string,
    toDirUri: string,
    opts?: { overwrite?: boolean },
  ): Promise<void>;
  // Renombra un archivo dentro de su propia carpeta y devuelve la
  // URI nueva. Sin efecto si ya se llama así. Sirve para quitarle
  // al staging el prefijo <timestamp>- antes de moverlo a la
  // carpeta compartida: el move a carpeta conserva el nombre.
  renameFile(fileUri: string, newName: string): Promise<string>;
  copyToFile(
    fromFileUri: string,
    toFileUri: string,
    opts?: { overwrite?: boolean },
  ): Promise<void>;
  deleteUri(uri: string): Promise<void>;
  fileSize(uri: string): Promise<number>;
};

// Solo celular Android con carpeta elegida. La TV no descarga al
// almacenamiento compartido igual, y en iOS no hay SAF.
export const shouldUseSharedFolder = (input: {
  os: string;
  isTV: boolean;
  musicDirUri: string | null | undefined;
}): boolean =>
  input.os === 'android' &&
  !input.isTV &&
  Boolean(input.musicDirUri?.trim());

// Nombre visible desde una URI SAF: último segmento decodificado.
// (Igual que nameFromUri en library.ts; aquí sin imports de Expo.
// Para URIs file:// no se usa: ahí el nombre ya viene bien.)
export const safEntryName = (uri: string): string => {
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    // Nombre con % suelto: se usa tal cual.
  }
  const tail = decoded.split('/').filter(Boolean).pop() ?? decoded;
  return tail.includes(':') ? (tail.split(':').pop() ?? tail) : tail;
};

const sameName = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase();

const findFileByName = (
  entries: SharedDirEntry[],
  fileName: string,
): SharedDirEntry | null =>
  entries.find((e) => !e.isDirectory && sameName(e.name, fileName)) ?? null;

const findDirByName = (
  entries: SharedDirEntry[],
  dirName: string,
): SharedDirEntry | null =>
  entries.find((e) => e.isDirectory && sameName(e.name, dirName)) ?? null;

// Subcarpeta de la playlist dentro de la carpeta elegida; la crea
// si no existe. Sin carpeta de playlist, la raíz elegida.
export const ensureSharedPlaylistDir = async (
  ops: SharedFsOps,
  rootUri: string,
  folder: string | null,
): Promise<string> => {
  if (!folder) return rootUri;
  const name = sanitizeFolderName(folder);
  const entries = await ops.listDir(rootUri);
  const existing = findDirByName(entries, name);
  if (existing) return existing.uri;
  return ops.makeDir(rootUri, name);
};

export type PlaceSharedStatus = 'imported' | 'replaced' | 'skipped-existing';

export type PlaceSharedResult = {
  status: PlaceSharedStatus;
  destUri: string | null;
};

// Coloca un archivo ya descargado (staging local verificado) en la
// carpeta compartida, con la misma semántica que placeWithBackup:
// sin reemplazar no se pisa; al reemplazar se respalda antes y se
// restaura si la escritura falla. El destino se verifica por tamaño.
export const placeSharedFile = async (
  ops: SharedFsOps,
  input: {
    rootUri: string;
    folder: string | null;
    stagingUri: string;
    stagingSize: number;
    fileName: string;
    replace: boolean;
    backupDirUri: string;
  },
): Promise<PlaceSharedResult> => {
  const dirUri = await ensureSharedPlaylistDir(ops, input.rootUri, input.folder);
  const entries = await ops.listDir(dirUri);
  const existing = findFileByName(entries, input.fileName);
  if (existing && !input.replace) {
    return { status: 'skipped-existing', destUri: existing.uri };
  }

  // Respaldo del anterior antes de pisar: copia con el mismo nombre
  // en .saf-bak-<fecha>/ dentro de la carpeta privada, para poder
  // restaurarlo con su nombre exacto si la escritura falla.
  let backupFileUri: string | null = null;
  let originalSize = 0;
  if (existing && input.replace) {
    originalSize = await entrySize(ops, existing);
    const backupDir = await ops.makeDir(
      input.backupDirUri,
      `.saf-bak-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    );
    await ops.copyToFile(existing.uri, `${backupDir}/${input.fileName}`);
    backupFileUri = `${backupDir}/${input.fileName}`;
  }

  try {
    // El staging baja como <timestamp>-<fileName> para no chocar
    // en caché; al moverlo a la carpeta se conservaría ese nombre
    // y la biblioteca leería el número como parte del cantante
    // (y Cuidado seguiría marcando la pista como faltante, porque
    // el manifiesto espera el nombre final). Se renombra en caché
    // al nombre final antes de moverlo.
    const renamedUri = await ops.renameFile(input.stagingUri, input.fileName);
    await ops.moveIntoDir(renamedUri, dirUri, {
      overwrite: input.replace,
    });
    const after = await ops.listDir(dirUri);
    const placed = findFileByName(after, input.fileName);
    if (!placed || (await entrySize(ops, placed)) !== input.stagingSize) {
      throw new Error('destino sin verificar');
    }
    return { status: existing ? 'replaced' : 'imported', destUri: placed.uri };
  } catch (err) {
    if (backupFileUri) {
      // Si el original sigue intacto no se toca; si no, vuelve el respaldo.
      const now = await ops.listDir(dirUri).catch(() => [] as SharedDirEntry[]);
      const current = findFileByName(now, input.fileName);
      if (!current || (await entrySize(ops, current)) !== originalSize) {
        await ops
          .copyIntoDir(backupFileUri, dirUri, { overwrite: true })
          .catch(() => undefined);
      }
    }
    throw err;
  }
};

export type InternalFileKind = 'audio' | 'lyrics' | 'plain' | 'other';

export type InternalFile = {
  uri: string;
  name: string;
  folder: string | null;
  size: number;
  kind: InternalFileKind;
};

export type MigrationCounts = {
  moved: number;
  alreadyShared: number;
  conflicts: number;
  failed: number;
  failures: string[];
};

// Tipo por extensión. (Duplica AUDIO_EXTS de library.ts a propósito:
// este módulo no puede importarla sin arrastrar Expo.)
export const kindOfFileName = (name: string): InternalFileKind => {
  const lower = name.toLowerCase();
  if (lower.endsWith('.lrc')) return 'lyrics';
  if (lower.endsWith('.lyrics.txt')) return 'plain';
  if (
    ['.opus', '.mp3', '.m4a', '.ogg', '.flac', '.wav'].some((ext) =>
      lower.endsWith(ext),
    )
  ) {
    return 'audio';
  }
  return 'other';
};

const isBackupOrTemp = (name: string): boolean =>
  name.includes('.bak-') || name.endsWith('.tmp');

// Mueve lo que vive en la biblioteca interna (y descargas sueltas)
// a su carpeta compartida. Por archivo: si ya existe con el mismo
// tamaño se deja (ya está compartido); si existe con otro tamaño se
// deja y se cuenta como conflicto (no se pisa una versión distinta);
// si no existe se copia, se verifica por tamaño y entonces se
// borra el original. Los respaldos .bak- y temporales no se mueven.
export const migrateInternalToShared = async (
  ops: SharedFsOps,
  input: { rootUri: string; files: InternalFile[] },
): Promise<MigrationCounts> => {
  const counts: MigrationCounts = {
    moved: 0,
    alreadyShared: 0,
    conflicts: 0,
    failed: 0,
    failures: [],
  };
  const byFolder = new Map<string | null, InternalFile[]>();
  for (const file of input.files) {
    if (isBackupOrTemp(file.name)) continue;
    if (file.kind === 'other') continue;
    const list = byFolder.get(file.folder) ?? [];
    list.push(file);
    byFolder.set(file.folder, list);
  }
  for (const [folder, files] of byFolder) {
    let dirUri: string;
    try {
      dirUri = await ensureSharedPlaylistDir(ops, input.rootUri, folder);
    } catch {
      counts.failed += files.length;
      for (const f of files) {
        counts.failures.push(`${f.folder ?? 'Descargas'}/${f.name}`);
      }
      continue;
    }
    for (const file of files) {
      try {
        const entries = await ops.listDir(dirUri);
        const existing = findFileByName(entries, file.name);
        if (existing) {
          if ((await entrySize(ops, existing)) === file.size && file.size > 0) {
            counts.alreadyShared += 1;
          } else {
            counts.conflicts += 1;
          }
          continue;
        }
        await ops.copyIntoDir(file.uri, dirUri);
        const after = await ops.listDir(dirUri);
        const placed = findFileByName(after, file.name);
        if (!placed || (await entrySize(ops, placed)) !== file.size) {
          // Copia a medias: se retira lo que quedó para no dejar basura.
          if (placed) await ops.deleteUri(placed.uri).catch(() => undefined);
          throw new Error('copia sin verificar');
        }
        // El original se borra solo con la copia verificada. Si el
        // borrado falla, la copia compartida ya es válida y el
        // duplicado queda oculto por el dedupe de la biblioteca.
        await ops.deleteUri(file.uri).catch(() => undefined);
        counts.moved += 1;
      } catch {
        counts.failed += 1;
        counts.failures.push(`${file.folder ?? 'Descargas'}/${file.name}`);
      }
    }
  }
  return counts;
};

// Prefijo de milisegundos que la descarga pone al staging
// (<timestamp>-<Artista> - <Título>.mp3). En la carpeta compartida
// el move conservaba ese nombre y la biblioteca leía el número
// como parte del cantante, además de que Cuidado seguía marcando
// la pista como faltante (el manifiesto espera el nombre final).
const TIMESTAMP_PREFIX = /^(\d{12,})-(.+)$/;

// Nombre final de un archivo con prefijo de timestamp, o null si
// no lo tiene o si lo que queda no es audio ni letra.
export const stripTimestampPrefix = (name: string): string | null => {
  const match = TIMESTAMP_PREFIX.exec(name);
  if (!match) return null;
  const rest = match[2];
  // Sin base (p. ej. "1798397758051-.mp3") no es una canción.
  if (!rest || rest.lastIndexOf('.') <= 0) return null;
  if (kindOfFileName(rest) === 'other') return null;
  return rest;
};

export type TimestampRepairCounts = {
  renamed: number;
  deduped: number;
  conflicts: number;
  failed: number;
  failures: string[];
};

// Renombra en la carpeta compartida los archivos que quedaron con
// el nombre del staging (<timestamp>-<final>). Por archivo: copia
// a temporal con el nombre final, mueve a la carpeta, verifica por
// tamaño y entonces borra el original. Si el final ya existe con
// el mismo tamaño, el viejo es duplicado y se borra; con otro
// tamaño es conflicto y se dejan los dos. Un fallo no tumba el
// resto. La letra (.lrc) se trata igual que el audio, así queda
// con la misma base y el escaneo la asocia.
export const repairTimestampedSharedFiles = async (
  ops: SharedFsOps,
  input: { rootUri: string; stagingDirUri: string },
): Promise<TimestampRepairCounts> => {
  const counts: TimestampRepairCounts = {
    renamed: 0,
    deduped: 0,
    conflicts: 0,
    failed: 0,
    failures: [],
  };
  const rootEntries = await ops
    .listDir(input.rootUri)
    .catch(() => [] as SharedDirEntry[]);
  const dirs: { uri: string; label: string }[] = [
    { uri: input.rootUri, label: '' },
  ];
  for (const entry of rootEntries) {
    if (entry.isDirectory) dirs.push({ uri: entry.uri, label: entry.name });
  }
  // Listar todas las carpetas en paralelo acotado; renombrar sigue
  // en serie, un archivo a la vez, como antes.
  const listings = await mapBounded(dirs, 4, async (dir) => ({
    ...dir,
    entries: await ops.listDir(dir.uri).catch(() => [] as SharedDirEntry[]),
  }));
  for (const { uri: dirUri, label, entries } of listings) {
    const candidates = entries.filter(
      (entry) => !entry.isDirectory && stripTimestampPrefix(entry.name) !== null,
    );
    for (const entry of candidates) {
      const finalName = stripTimestampPrefix(entry.name) as string;
      const where = label ? `${label}/${entry.name}` : entry.name;
      try {
        // La lista se relee por archivo: otro renombre previo del
        // mismo directorio puede haber creado ya el final.
        const current = await ops
          .listDir(dirUri)
          .catch(() => [] as SharedDirEntry[]);
        const existing = findFileByName(current, finalName);
        const entryBytes = await entrySize(ops, entry);
        if (existing) {
          const size = await entrySize(ops, existing);
          if (size > 0 && size === entryBytes) {
            await ops.deleteUri(entry.uri);
            counts.deduped += 1;
          } else {
            counts.conflicts += 1;
          }
          continue;
        }
        // El move a la carpeta conserva el nombre del origen, así
        // que el temporal ya debe llamarse como el final.
        const stagingUri = `${input.stagingDirUri}/${finalName}`;
        await ops.copyToFile(entry.uri, stagingUri, { overwrite: true });
        try {
          await ops.moveIntoDir(stagingUri, dirUri, { overwrite: false });
        } catch (err) {
          await ops.deleteUri(stagingUri).catch(() => undefined);
          throw err;
        }
        const after = await ops.listDir(dirUri);
        const placed = findFileByName(after, finalName);
        if (!placed || (await entrySize(ops, placed)) !== entryBytes) {
          if (placed) await ops.deleteUri(placed.uri).catch(() => undefined);
          throw new Error('copia sin verificar');
        }
        await ops.deleteUri(entry.uri).catch(() => undefined);
        counts.renamed += 1;
      } catch {
        counts.failed += 1;
        counts.failures.push(where);
      }
    }
  }
  return counts;
};
