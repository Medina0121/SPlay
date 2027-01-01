// Motor de operaciones de playlist: descarga, revisión (check),
// buscar nuevas (refresh) y reparación, contra el contrato spo v2
// con fallback a descarga clásica en servidor viejo.
//
// Una sola operación activa a la vez, persistida: si la app se
// cierra, al volver se reanuda la escucha del job (sigue en el
// servidor) y al terminar se importa igual. Cancelar pide
// cancelación al servidor y deja de escuchar; lo ya guardado se
// conserva. El manifiesto solo se actualiza con hechos: metadata
// recibida, archivos importados verificados, diffs de la revisión.

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useApp } from './AppProvider';
import {
  botCheckRetryAt,
  effectiveBotCheckRetryAt,
  careIssues,
  failureRecord,
  isEgressLimited,
  isWaitingPhase,
  isYouTubeLimited,
  findPlaylist,
  findPlaylistByFolder,
  findPlaylistBySource,
  humanError,
  knownTracksPayload,
  localSongId,
  jobIsTerminal,
  nextAttemptForEgress,
  normalizeText,
  activePatchChanges,
  operationWaitOf,
  operationWaitText,
  reconcileOperationWait,
  parseAttemptAt,
  serverLyricsStateToLocal,
  matchLocalToRemote,
  operationOutcomeStatus,
  operationReasonCodeOf,
  operationStartDecision,
  sanitizeFolderName,
  serverModeForProbe,
  upsertPlaylist,
  type ActiveOperation,
  type CareIssue,
  type HistoryEntry,
  type Manifest,
  type ManifestPlaylist,
  type ManifestTrack,
  type OperationKind,
  type RepairActionType,
} from '../services/manifestCore';
import {
  loadActiveOperation,
  loadHistory,
  saveActiveOperation,
  saveHistory,
} from '../services/activity';
import {
  cancelJob,
  checkServerDetailed,
  createJob,
  createOperationJob,
  createSearchJob,
  errorCodeOf,
  getCapabilities,
  getJob,
  importOperationFiles,
  parseSpotifyRef,
  subscribeJobEvents,
  type Capabilities,
  type ImportedTrackResult,
} from '../services/spoApi';
import {
  finishDownloadNotification,
  showDownloadProgress,
  startDownloadNotification,
  clearDownloadNotification,
} from '../services/notifications';
import type { JobDetail, JobTrack } from '../types';
import {
  catalogTitleOf,
  findInLibrary,
  type CatalogTrack,
} from '../services/searchCore';

export type ServerMode =
  | 'unknown'
  | 'v2'
  | 'legacy'
  | 'unauthorized'
  | 'offline'
  | 'timeout'
  | 'unpaired'
  | 'error';

export type LinkProposal = {
  collectionName: string;
  folder: string;
  url: string;
  spotifyId: string;
  kind: 'playlist' | 'album' | 'track';
  remoteName: string;
  remoteTracks: JobTrack[];
  matched: { songId: string; title: string; fileName: string }[];
  conflicts: { songId: string; title: string; candidates: string[] }[];
  missingCount: number;
  localOnlyFiles: string[];
};

type OperationsState = {
  serverMode: ServerMode;
  capabilities: Capabilities | null;
  // target: comprobación inmediata contra URL/código recién
  // cambiados, sin esperar a que el estado se propague.
  refreshCapabilities: (target?: {
    baseUrl: string;
    accessCode: string;
  }) => Promise<{ mode: ServerMode; caps: Capabilities | null }>;
  active: ActiveOperation | null;
  starting: boolean;
  history: HistoryEntry[];
  message: string | null;
  clearMessage: () => void;
  startDownload: (url: string, trackDestFolder?: string | null) => Promise<void>;
  startSearchDownload: (
    track: CatalogTrack,
    destFolder: string | null,
  ) => Promise<void>;
  checkPlaylist: (localId: string) => Promise<void>;
  refreshPlaylist: (localId: string) => Promise<void>;
  repairPlaylist: (
    localId: string,
    actions: { songId: string; type: RepairActionType }[],
  ) => Promise<void>;
  cancelActive: () => Promise<void>;
  proposeLink: (collectionName: string, url: string) => Promise<LinkProposal | null>;
  confirmLink: (
    proposal: LinkProposal,
    choices: Record<string, string | null>,
  ) => Promise<void>;
  careFor: (playlist: ManifestPlaylist, now?: number) => CareIssue[];
  // Fin del bloqueo temporal de YouTube, si sigue vigente.
  botCheckRetryAt: number | null;
  presentFilesFor: (playlist: ManifestPlaylist) => Set<string>;
};

const OperationsContext = createContext<OperationsState | null>(null);

export const useOperations = (): OperationsState => {
  const ctx = useContext(OperationsContext);
  if (!ctx) throw new Error('useOperations fuera de OperationsProvider');
  return ctx;
};

// Terminal lo decide jobIsTerminal (manifestCore): una espera
// waiting_window/egress_limited persistente jamás es terminal,
// aunque otro campo diga failed/partial.

// Fases del servidor: queued|metadata|plan|execute|done y, en el
// contrato nuevo, status queued|waiting_window|egress_limited|
// downloading|done|failed. El status terminal manda; las esperas
// mandan sobre la fase guardada. operationWaitOf lee además
// nextAttemptAt/egressId/errorCode de raíz u operation{}.
const trackCounts = (job: JobDetail): { total: number; completed: number; failed: number } => {
  const total = job.summary?.total || job.tracks.length;
  // 'present' = ya estaba en el dispositivo (check/refresh): cuenta
  // como completada, igual que ok/skipped.
  const completed = job.tracks.filter(
    (t) => t.status === 'ok' || t.status === 'skipped' || t.status === 'present',
  ).length;
  const failed = job.tracks.filter((t) => t.status === 'failed').length;
  return { total, completed, failed };
};

export const OperationsProvider = ({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element => {
  const app = useApp();
  const [serverMode, setServerMode] = useState<ServerMode>('unknown');
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [active, setActive] = useState<ActiveOperation | null>(null);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const activeRef = useRef<ActiveOperation | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const finishingRef = useRef<string | null>(null);
  const recoveredRef = useRef(false);
  const watchingJobRef = useRef<string | null>(null);
  const capsRefreshAtRef = useRef(0);
  const historyRef = useRef<HistoryEntry[]>([]);
  const capabilitiesRef = useRef<Capabilities | null>(null);
  const appRef = useRef(app);
  useEffect(() => {
    appRef.current = app;
  }, [app]);

  const setActiveBoth = useCallback((op: ActiveOperation | null): void => {
    activeRef.current = op;
    setActive(op);
    saveActiveOperation(op).catch(() => undefined);
  }, []);

  const patchActive = useCallback(
    (patch: Partial<ActiveOperation>): void => {
      const prev = activeRef.current;
      if (!prev) return;
      // Mismo estado reportado otra vez: ni re-render ni escritura.
      if (!activePatchChanges(prev, patch)) return;
      setActiveBoth({ ...prev, ...patch, updatedAt: Date.now() });
    },
    [setActiveBoth],
  );

  const pushHistory = useCallback((entry: HistoryEntry): void => {
    setHistory((prev) => {
      const next = [entry, ...prev.filter((h) => h.clientOperationId !== entry.clientOperationId)].slice(0, 50);
      historyRef.current = next;
      saveHistory(next).catch(() => undefined);
      return next;
    });
  }, []);

  const refreshCapabilities = useCallback(
    async (target?: {
      baseUrl: string;
      accessCode: string;
    }): Promise<{ mode: ServerMode; caps: Capabilities | null }> => {
      const attempt = async (): Promise<{ mode: ServerMode; caps: Capabilities | null }> => {
      // Con target manda lo recién pegado/cambiado: appRef.current
      // todavía puede traer la URL/código anteriores.
      const baseUrl = target?.baseUrl ?? appRef.current.baseUrl;
      const accessCode = target?.accessCode ?? appRef.current.settings.accessCode;
      if (!baseUrl) {
          setServerMode('unpaired');
          capabilitiesRef.current = null;
          setCapabilities(null);
          return { mode: 'unpaired', caps: null };
        }
        try {
          const caps = await getCapabilities(baseUrl, accessCode);
          if (caps && caps.apiVersion >= 2) {
            capabilitiesRef.current = caps;
            setCapabilities(caps);
            setServerMode('v2');
            return { mode: 'v2', caps };
          }
          // Sin capabilities (404): servidor viejo. Se confirma salud
          // con la ruta clásica, distinguiendo código rechazado.
          const check = await checkServerDetailed(baseUrl, accessCode);
          capabilitiesRef.current = null;
          setCapabilities(null);
          const mode: ServerMode = serverModeForProbe(check.status, check.online, check.errorCode);
          setServerMode(mode);
          return { mode, caps: null };
        } catch (err) {
          // Capabilities respondió 401/403: hay servidor, falta el
          // código o no es correcto. No es un problema de conexión.
          capabilitiesRef.current = null;
          setCapabilities(null);
          const status =
            err && typeof err === 'object' && 'status' in err
              ? Number((err as { status: unknown }).status) || null
              : null;
          const mode: ServerMode = serverModeForProbe(status, false, errorCodeOf(err));
          setServerMode(mode);
          return { mode, caps: null };
      }
      };
      const first = await attempt();
      // Un reintento único ante tardanza/sin respuesta: el primer
      // golpe por el túnel es el lento (DNS/TLS fríos, caída de
      // IPv6 a IPv4); el segundo suele ir caliente.
      if (first.mode === 'offline' || first.mode === 'timeout') {
        return attempt();
      }
      return first;
    },
    [],
  );

  useEffect(() => {
    if (!app.hydrated) return;
    refreshCapabilities().catch(() => undefined);
    // Solo al hidratar y cuando cambia el emparejamiento.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.hydrated, app.baseUrl, app.settings.accessCode]);

  const presentFilesFor = useCallback(
    (playlist: ManifestPlaylist): Set<string> => {
      const merged = new Set<string>();
      for (const key of [playlist.folder.toLowerCase(), playlist.name.toLowerCase()]) {
        const set = appRef.current.presentByFolder.get(key);
        if (set) for (const name of set) merged.add(name);
      }
      return merged;
    },
    [],
  );

  const careFor = useCallback(
    (playlist: ManifestPlaylist, now: number = Date.now()): CareIssue[] => {
      // Operación activa esperando ventana en ESTA playlist: sus
      // tarjetas de Cuidado llevan la misma espera y hora que el
      // detalle y Actividad (nextAttemptAt reconciliado, con
      // respaldo de la salida en capabilities si el job no lo
      // trajo). Sin esto decían «se puede reparar ahora» sin hora.
      const activeOp = activeRef.current;
      const activeWait =
        activeOp && isWaitingPhase(activeOp.phase) &&
        (activeOp.playlistLocalId === playlist.localId ||
          (activeOp.playlistLocalId === null &&
            activeOp.playlistName === playlist.name))
          ? {
              nextAttemptAt:
                activeOp.nextAttemptAt ??
                nextAttemptForEgress(
                  capabilitiesRef.current?.youtubeEgresses,
                  activeOp.egressId,
                ),
              egressLimited: activeOp.phase === 'egress-limited',
            }
          : null;
      return careIssues(
        playlist,
        presentFilesFor(playlist),
        now,
        effectiveBotCheckRetryAt(
          botCheckRetryAt(appRef.current.manifest, historyRef.current, now),
          capabilitiesRef.current,
          now,
        ),
        activeWait,
      );
    },
    [presentFilesFor],
  );

  const [nowTick, setNowTick] = useState(() => Date.now());
  const botRetryAt = effectiveBotCheckRetryAt(botCheckRetryAt(app.manifest, history, nowTick), capabilities, nowTick);
  useEffect(() => {
    if (botRetryAt === null) return undefined;
    const timer = setInterval(() => setNowTick(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [botRetryAt]);

  // ── Manifiesto desde un job terminado ───────────────────────────
  const applyJobToManifest = useCallback(
    async (
      op: ActiveOperation,
      job: JobDetail,
      imported: ImportedTrackResult[],
    ): Promise<ManifestPlaylist | null> => {
      const current = appRef.current;
      const now = Date.now();
      const ref = op.url ? parseSpotifyRef(op.url) : null;
      const collectionName =
        job.collection?.name ?? op.playlistName ?? 'Playlist';
      const folder = sanitizeFolderName(job.collection?.folder ?? collectionName);
      let playlist: ManifestPlaylist | null =
        (op.playlistLocalId
          ? findPlaylist(current.manifest, op.playlistLocalId)
          : null) ??
        findPlaylistBySource(
          current.manifest,
          job.collection?.spotifyId ?? ref?.spotifyId ?? null,
          op.url,
        ) ??
        findPlaylistByFolder(current.manifest, folder);

      if (!playlist && ref?.kind === 'track') {
        // Canción suelta sin playlist destino: no se inventa una
        // playlist en el índice; el archivo ya quedó importado.
        return null;
      }
      if (!playlist) {
        playlist = {
          localId: `pl-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          name: collectionName,
          folder,
          kind:
            job.collection?.kind === 'album'
              ? 'album'
              : job.collection?.kind === 'track'
                ? 'track'
                : 'playlist',
          source: {
            provider: ref ? 'spotify' : 'local',
            spotifyId: job.collection?.spotifyId ?? ref?.spotifyId ?? null,
            url: job.collection?.url ?? op.url,
          },
          linked: Boolean(ref),
          createdAt: now,
          lastCheckedAt: null,
          lastRefreshAt: null,
          tracks: [],
        };
      }

      const importedBySong = new Map<string, ImportedTrackResult>();
      const importedByTitle = new Map<string, ImportedTrackResult>();
      for (const result of imported) {
        if (result.songId) importedBySong.set(result.songId, result);
        importedByTitle.set(result.title.toLowerCase(), result);
      }
      const operationReason = operationReasonCodeOf(job);
      const remoteSongIds = new Set<string>();
      const tracksBySong = new Map(playlist.tracks.map((t) => [t.songId, t]));

      for (const jobTrack of job.tracks) {
        const jobSongId =
          jobTrack.songId ?? localSongId(jobTrack.title, jobTrack.artists);
        // Si antes era local:<hash> y ahora llega el id real, la
        // entrada vieja se funde en la nueva (identidad estable).
        // Y al revés: si el job reanudado no trae songId pero el
        // manifiesto ya conoce la canción con id real, se funde en
        // esa entrada en vez de crear una local: duplicada que
        // inflaba Cuidado. Solo con coincidencia única de
        // título+artista: dos copias reales no se fusionan.
        const legacyId = localSongId(jobTrack.title, jobTrack.artists);
        let prev =
          tracksBySong.get(jobSongId) ??
          (legacyId !== jobSongId ? tracksBySong.get(legacyId) : undefined);
        if (!prev) {
          const identity = `${normalizeText(jobTrack.artists.join(' '))}::${normalizeText(jobTrack.title)}`;
          const matches = [...tracksBySong.values()].filter(
            (t) =>
              `${normalizeText(t.artists.join(' '))}::${normalizeText(t.title)}` ===
              identity,
          );
          if (matches.length === 1) prev = matches[0];
        }
        const songId =
          prev && jobSongId.startsWith('local:') && !prev.songId.startsWith('local:')
            ? prev.songId
            : jobSongId;
        remoteSongIds.add(songId);
        if (prev && prev.songId !== songId) tracksBySong.delete(prev.songId);
        const result =
          importedBySong.get(songId) ??
          importedByTitle.get(jobTrack.title.toLowerCase());
        const diff =
          jobTrack.diff ??
          (jobTrack.status === 'ok'
            ? 'ok'
            : jobTrack.status === 'failed'
              ? 'failed'
              : jobTrack.status === 'skipped'
                ? 'ok'
                : null);
        const next: ManifestTrack = {
          songId,
          title: jobTrack.title,
          artists: jobTrack.artists,
          album: jobTrack.album ?? prev?.album ?? null,
          durationSec: jobTrack.durationSec ?? prev?.durationSec ?? null,
          fileName: result?.fileName ?? prev?.fileName ?? null,
          folder: result?.fileName ? folder : (prev?.folder ?? null),
          fileSource: result?.fileName ? 'interna' : (prev?.fileSource ?? null),
          lyricsFileName: result?.lyricsFileName ?? prev?.lyricsFileName ?? null,
          plainLyricsFileName:
            result?.plainLyricsFileName ?? prev?.plainLyricsFileName ?? null,
          lyricsState:
            result && result.lyricsState !== 'unknown'
              ? result.lyricsState
              : // Servidor: synced|plain|none|unknown -> missing.
                (() => {
                  const fromServer = serverLyricsStateToLocal(
                    jobTrack.lyricsState,
                  );
                  if (fromServer && fromServer !== 'unknown') return fromServer;
                  if (jobTrack.lyrics) return 'synced' as const;
                  return prev?.lyricsState ?? 'unknown';
                })(),
          quality: jobTrack.quality
            ? {
                bitrateKbps: jobTrack.quality.bitrateKbps ?? null,
                codec: jobTrack.quality.codec ?? null,
              }
            : (prev?.quality ?? null),
          addedAt: prev?.addedAt ?? (result?.fileName ? now : null),
          lastCheckedAt: now,
          // Fallo nuevo: motivo exacto (bot-check manda) con su
          // backoff. Éxito real lo limpia. Una revisión (check)
          // que solo confirma que falta NO borra el bloqueo ni
          // el motivo anterior.
          lastFailure: (() => {
            if (jobTrack.status === 'failed' || result?.status === 'failed') {
              // Bot-check de la pista, o de la operación si esta
              // pista falló en el servidor. Un fallo de importación
              // local no se disfraza de bot-check ajeno.
              const botCode = isYouTubeLimited(jobTrack.reasonCode)
                ? jobTrack.reasonCode
                : jobTrack.status === 'failed' && isYouTubeLimited(operationReason)
                  ? operationReason
                  : null;
              const reasonCode =
                botCode ??
                result?.errorCode ??
                jobTrack.reasonCode ??
                (operationReason !== 'OPERATION_PARTIAL'
                  ? operationReason
                  : null) ??
                'not-found';
              return failureRecord(prev?.lastFailure ?? null, reasonCode, now);
            }
            const presentNow = Boolean(result?.fileName ?? prev?.fileName);
            const succeeded =
              result?.status === 'imported' ||
              result?.status === 'replaced' ||
              ((jobTrack.status === 'ok' ||
                jobTrack.status === 'present' ||
                jobTrack.status === 'skipped') &&
                presentNow);
            return succeeded ? null : (prev?.lastFailure ?? null);
          })(),
          localOnly: false,
          removedFromRemoteAt: null,
          lastDiff: diff,
        };
        tracksBySong.set(songId, next);
      }

      // Lo que estaba y ya no viene en el origen: se conserva local.
      // Solo en check/refresh/download de playlist completa el job
      // trae la lista entera; en repair viene parcial y no se marca.
      if (op.kind !== 'repair' && job.tracks.length > 0) {
        for (const [songId, track] of tracksBySong) {
          if (!remoteSongIds.has(songId) && !track.localOnly) {
            tracksBySong.set(songId, {
              ...track,
              localOnly: true,
              removedFromRemoteAt: track.removedFromRemoteAt ?? now,
              lastDiff: 'removed',
            });
          }
        }
      }

      const updated: ManifestPlaylist = {
        ...playlist,
        // Con destino explícito manda el nombre local; en descarga
        // de playlist manda el nombre de origen.
        name: op.playlistLocalId ? playlist.name : collectionName || playlist.name,
        folder: playlist.folder || folder,
        source: {
          provider: ref || playlist.source.provider === 'spotify' ? 'spotify' : 'local',
          spotifyId:
            job.collection?.spotifyId ?? ref?.spotifyId ?? playlist.source.spotifyId,
          url: job.collection?.url ?? op.url ?? playlist.source.url,
        },
        linked: playlist.linked || Boolean(ref),
        lastCheckedAt: now,
        lastRefreshAt:
          op.kind === 'refresh' || op.kind === 'download'
            ? now
            : playlist.lastRefreshAt,
        tracks: [...tracksBySong.values()],
      };
      const nextManifest: Manifest = upsertPlaylist(current.manifest, updated, now);
      await current.updateManifest(nextManifest);
      return updated;
    },
    [],
  );

  const finishOperation = useCallback(
    async (op: ActiveOperation, job: JobDetail): Promise<void> => {
      // Defensa en profundidad: una espera viva jamás se cierra
      // como parcial terminal, la llame quien la llame. Se
      // reconcilia la hora y la escucha sigue en watchJob.
      const wait = operationWaitOf(job);
      if (wait.waiting || !wait.terminal) {
        const reconciled = reconcileOperationWait(
          activeRef.current ?? op,
          wait,
        );
        const nextAttemptAt =
          reconciled.nextAttemptAt ??
          nextAttemptForEgress(
            capabilitiesRef.current?.youtubeEgresses,
            wait.egressId,
          );
        patchActive({ jobId: job.id, ...reconciled, nextAttemptAt });
        setMessage(operationWaitText(wait.phase, nextAttemptAt));
        return;
      }
      if (finishingRef.current === op.clientOperationId) return;
      finishingRef.current = op.clientOperationId;
      cleanupRef.current?.();
      cleanupRef.current = null;
      const current = appRef.current;
      const cancelled = job.status === 'cancelled' || job.status === 'canceled';
      // Parcial honesto del servidor v2: algo se descargó y algo
      // falló (status failed + OPERATION_PARTIAL). Se importa lo
      // que llegó y no se reporta como fracaso total.
      const partialJob = job.errorCode === 'OPERATION_PARTIAL';
      const failedJob =
        (job.status === 'failed' || job.status === 'error') && !partialJob;
      const operationReason = operationReasonCodeOf(job);
      const botBlocked = isYouTubeLimited(operationReason);
      const egressLimited = isEgressLimited(operationReason);
      let imported: ImportedTrackResult[] = [];
      let importFailed = false;

      if (!cancelled && op.kind !== 'check') {
        patchActive({ phase: 'importing' });
        const ref = op.url ? parseSpotifyRef(op.url) : null;
        const isTrack = ref?.kind === 'track' && !op.playlistLocalId;
        const targetPlaylist = op.playlistLocalId
          ? findPlaylist(current.manifest, op.playlistLocalId)
          : null;
        const folder =
          op.destFolder !== undefined
            ? op.destFolder
              ? sanitizeFolderName(op.destFolder)
              : null
            : isTrack
              ? null
              : sanitizeFolderName(
              targetPlaylist?.folder ??
                job.collection?.folder ??
                job.collection?.name ??
                op.playlistName,
            );
        try {
          imported = await importOperationFiles(
            current.baseUrl,
            job,
            {
              folder,
              sharedMusicDirUri: current.settings.musicDirUri,
              replaceSongIds: new Set(
                job.tracks
                  .filter((t) => t.action === 'replace-audio' && t.songId)
                  .map((t) => t.songId as string),
              ),
              replaceLyrics: op.kind === 'repair',
              onProgress: (done, total, title) => {
                patchActive({
                  phase: 'importing',
                  currentTitle: title
                    ? `${title} (${done + 1}/${total})`
                    : null,
                });
              },
            },
            current.settings.accessCode,
          );
        } catch {
          importFailed = true;
        }
      }

      const playlist = cancelled
        ? null
        : await applyJobToManifest(op, job, imported).catch(() => null);
      // El rescan final no puede retener el cierre de la
      // operación: si el escaneo SAF se atora, la operación se
      // cierra igual y el escaneo sigue detrás (un solo escaneo a
      // la vez ya lo garantiza AppProvider). Sin este tope, la
      // fase «Guardando en la biblioteca» duraba lo que durara el
      // escaneo, sin progreso ni salida.
      await Promise.race([
        current.rescan(true).catch(() => undefined),
        new Promise<void>((resolve) => {
          setTimeout(resolve, 45_000);
        }),
      ]);

      const counts = trackCounts(job);
      const importedCount = imported.filter(
        (r) => r.status === 'imported' || r.status === 'replaced',
      ).length;
      const completed = Math.max(counts.completed, importedCount);
      // Parcial honesto: algo listo y algo con problema jamás se
      // guarda como éxito total, aunque el job diga done.
      const status = operationOutcomeStatus({
        cancelled,
        importFailed,
        completed,
        failed: counts.failed,
        jobFailed: failedJob,
      });
      const errorCode = cancelled
        ? 'cancelled'
        : importFailed
          ? 'import-failed'
          : botBlocked
            ? operationReason
            : status === 'partial'
              ? 'OPERATION_PARTIAL'
              : failedJob
                ? (job.errorCode ?? operationReason ?? 'unknown')
                : null;
      pushHistory({
        clientOperationId: op.clientOperationId,
        kind: op.kind,
        playlistName: playlist?.name ?? op.playlistName,
        finishedAt: Date.now(),
        status,
        total: counts.total,
        // Revisión sin fallos: se revisó todo, aunque falten
        // canciones (eso vive en Cuidado, no es un parcial).
        completed:
          op.kind === 'check' && counts.failed === 0 ? counts.total : completed,
        failed: counts.failed,
        errorCode,
        jobId: job.id,
        nextAttemptAt: null,
        egressId: op.egressId,
        playlistLocalId: op.playlistLocalId,
        url: op.url,
      });
      setActiveBoth(null);
      finishingRef.current = null;
      refreshCapabilities().catch(() => undefined);
      // Buscar: al quedar guardada, suena completa. El rescan ya
      // corrió; se espera a que la biblioteca la refleje.
      if (op.autoplayTitle && importedCount > 0 && status !== 'failed') {
        for (let attempt = 0; attempt < 10; attempt += 1) {
          const found = findInLibrary(
            {
              deezerId: 0,
              title: op.autoplayTitle,
              version: null,
              artist: op.playlistName,
              album: null,
              albumId: null,
              durationSec: null,
              isrc: null,
              coverUrl: null,
              previewUrl: null,
              readable: true,
              explicit: false,
            },
            appRef.current.collections,
          );
          if (found) {
            appRef.current.playTrack([found], 0);
            break;
          }
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 300);
          });
        }
      }
      if (status === 'done') {
        setMessage(
          op.kind === 'check'
            ? `Revisión lista: ${playlist?.name ?? op.playlistName}. El detalle está en Cuidado.`
            : `${playlist?.name ?? op.playlistName} lista en la biblioteca.`,
        );
        finishDownloadNotification({
          ok: true,
          title: `${playlist?.name ?? op.playlistName} lista`,
          body: 'La biblioteca ya está actualizada.',
        });
      } else if (status === 'partial') {
        setMessage(
          botBlocked
            ? egressLimited
              ? `${playlist?.name ?? op.playlistName} quedó parcial: ${counts.failed} canción(es) no se pudieron bajar porque YouTube está limitando esta salida. No es un problema de la playlist; desde Cuidado se pide de nuevo y la operación espera su ventana.`
              : `${playlist?.name ?? op.playlistName} quedó parcial: ${counts.failed} canción(es) no se pudieron bajar porque YouTube bloqueó temporalmente las descargas del servidor de casa. No es un problema de la playlist; se reintenta más tarde desde Cuidado.`
            : `${playlist?.name ?? op.playlistName} quedó parcial: ${counts.failed} canción(es) con problema. El detalle está en Cuidado.`,
        );
        finishDownloadNotification({
          ok: false,
          title: `${playlist?.name ?? op.playlistName} quedó parcial`,
          body: egressLimited
            ? 'YouTube está limitando esta salida. Desde Cuidado se pide de nuevo y espera su ventana.'
            : botBlocked
                ? 'YouTube bloqueó temporalmente las descargas del servidor de casa. Se reintenta más tarde desde Cuidado.'
                : 'Algunas canciones quedaron con problema. El detalle está en Cuidado.',
        });
      } else if (status === 'cancelled') {
        setMessage('Operación cancelada. Lo ya guardado se conserva.');
        clearDownloadNotification();
      } else {
        setMessage(
          importFailed
            ? 'Se descargó, pero no se pudo guardar todo. Se reintenta desde Actividad o Cuidado.'
            : egressLimited
              ? 'YouTube está limitando esta salida y la operación no se completó. No es un problema de la playlist; desde Cuidado se pide de nuevo y espera su ventana.'
              : botBlocked
                  ? 'YouTube bloqueó temporalmente las descargas del servidor de casa. No es un problema de la playlist; se espera y se reintenta más tarde desde Cuidado.'
                  : humanError(errorCode),
        );
        finishDownloadNotification({
          ok: false,
          title: 'No se completó la operación',
          body: 'Se abre S!Play para ver qué pasó y reintentar.',
        });
      }
    },
    [applyJobToManifest, patchActive, pushHistory, refreshCapabilities, setActiveBoth],
  );

  const watchJob = useCallback(
    (op: ActiveOperation, jobId: string): void => {
      cleanupRef.current?.();
      watchingJobRef.current = jobId;
      const current = appRef.current;
      let stopped = false;
      let fastPoll: ReturnType<typeof setInterval> | null = null;
      // Un solo poll a la vez y con suelo de 2 s: SSE + polling
      // rápido + polling lento disparaban getJob (155 pistas de
      // JSON) en paralelo y cada respuesta re-renderizaba la app.
      let pollInFlight = false;
      let lastPollAt = 0;

      const pollOnce = async (): Promise<void> => {
        if (pollInFlight || Date.now() - lastPollAt < 2_000) return;
        pollInFlight = true;
        lastPollAt = Date.now();
        try {
          const job = await getJob(current.baseUrl, jobId, current.settings.accessCode);
          if (stopped) return;
          const counts = trackCounts(job);
          const currentTitle =
            job.tracks.find((t) => t.status === 'downloading')?.title ?? null;
          // Espera viva (queued/waiting_window/egress_limited): se
          // persiste fase + próximo intento + salida y se sigue
          // escuchando. No es terminal, no entra a historial y no
          // marca fallos en Cuidado.
          const wait = operationWaitOf(job);
          // Hora reconciliada: la del job, la ya persistida si el
          // job la omite, o la de su salida en capabilities. Una
          // espera sin hora parecía parcial terminal.
          let reconciled = reconcileOperationWait(activeRef.current ?? op, wait);
          if (wait.waiting && reconciled.nextAttemptAt === null) {
            const fromCaps = nextAttemptForEgress(
              capabilitiesRef.current?.youtubeEgresses,
              reconciled.egressId,
            );
            if (fromCaps !== null) {
              reconciled = { ...reconciled, nextAttemptAt: fromCaps };
            } else if (Date.now() - capsRefreshAtRef.current > 30_000) {
              capsRefreshAtRef.current = Date.now();
              const fresh = await refreshCapabilities().catch(() => null);
              const retryAt = nextAttemptForEgress(
                fresh?.caps?.youtubeEgresses,
                reconciled.egressId,
              );
              if (retryAt !== null) {
                reconciled = { ...reconciled, nextAttemptAt: retryAt };
              }
            }
          }
          if (stopped) return;
          patchActive({
            jobId,
            ...reconciled,
            playlistName: job.collection?.name ?? op.playlistName,
            total: counts.total,
            completed: counts.completed,
            failed: counts.failed,
            currentTitle: isWaitingPhase(wait.phase) ? null : currentTitle,
          });
          showDownloadProgress({
            collectionName: job.collection?.name ?? op.playlistName,
            done: counts.completed,
            total: counts.total,
            currentTitle,
            statusText: operationWaitText(wait.phase, reconciled.nextAttemptAt),
          });
          if (wait.terminal) {
            stopped = true;
            const latest = activeRef.current ?? op;
            try {
              await finishOperation({ ...latest, jobId }, job);
            } catch {
              // Un cierre que truena no deja la operación zombie:
              // se suelta la guarda y el siguiente poll reintenta
              // importar/cerrar (importar es idempotente).
              finishingRef.current = null;
              stopped = false;
            }
          }
        } catch {
          // Polling tolerante: el siguiente intento cubre.
        } finally {
          pollInFlight = false;
        }
      };
      const startFastPolling = (): void => {
        if (fastPoll || stopped) return;
        fastPoll = setInterval(() => {
          pollOnce().catch(() => undefined);
        }, 2500);
      };
      const unsubscribe = subscribeJobEvents(
        current.baseUrl,
        jobId,
        (event) => {
          if (event.type === 'status') {
            // waiting_window/egress_limited por SSE: espera viva,
            // no cierre. El polling confirma conteos y terminal.
            const wait = operationWaitOf({
              status: event.status,
              nextAttemptAt: event.nextAttemptAt,
              egressId: event.egressId,
              errorCode: event.errorCode,
            });
            // Un evento sin hora no borra la hora persistida.
            patchActive({
              ...reconcileOperationWait(activeRef.current, wait),
              currentTitle: isWaitingPhase(wait.phase)
                ? null
                : (activeRef.current?.currentTitle ?? null),
            });
            pollOnce().catch(() => undefined);
          } else if (
            event.type === 'operation' &&
            (event.operation.phase || event.operation.status)
          ) {
            const wait = operationWaitOf({
              status: event.operation.status ?? '',
              operation: {
                kind: event.operation.kind ?? '',
                phase: event.operation.phase ?? '',
                status: event.operation.status,
                nextAttemptAt: event.operation.nextAttemptAt,
                egressId: event.operation.egressId,
                errorCode: event.operation.errorCode,
              },
            });
            patchActive({
              ...reconcileOperationWait(activeRef.current, wait),
            });
            if (wait.waiting) pollOnce().catch(() => undefined);
          } else if (
            event.type === 'track' ||
            event.type === 'tracks' ||
            event.type === 'metadata' ||
            event.type === 'plan' ||
            event.type === 'collection' ||
            event.type === 'done'
          ) {
            pollOnce().catch(() => undefined);
          } else if (event.type === 'error') {
            // YOUTUBE_EGRESS_LIMITED puede anunciar la espera, no
            // el fin: se guarda el motivo y el polling decide si
            // el job sigue vivo (waiting) o terminó.
            patchActive({
              ...(isEgressLimited(event.errorCode)
                ? { phase: 'egress-limited' as const }
                : {}),
              errorCode: event.errorCode ?? 'unknown',
              nextAttemptAt:
                parseAttemptAt(event.nextAttemptAt) ??
                activeRef.current?.nextAttemptAt ??
                nextAttemptForEgress(
                  capabilitiesRef.current?.youtubeEgresses,
                  event.egressId ?? activeRef.current?.egressId,
                ),
              egressId:
                event.egressId ?? (activeRef.current?.egressId ?? null),
            });
            pollOnce().catch(() => undefined);
          }
        },
        startFastPolling,
        current.settings.accessCode,
      );
      const slowPoll = setInterval(() => {
        pollOnce().catch(() => undefined);
      }, 6000);
      pollOnce().catch(() => undefined);
      cleanupRef.current = () => {
        stopped = true;
        if (watchingJobRef.current === jobId) watchingJobRef.current = null;
        unsubscribe();
        if (fastPoll) clearInterval(fastPoll);
        clearInterval(slowPoll);
      };
    },
    [finishOperation, patchActive, refreshCapabilities],
  );

  const runOperationInner = useCallback(
    async (input: {
      kind: OperationKind;
      url: string;
      playlist: ManifestPlaylist | null;
      playlistName: string;
      actions: { songId: string; type: RepairActionType }[];
      searchTrack?: CatalogTrack;
      destFolder?: string | null;
    }): Promise<void> => {
      const current = appRef.current;
      const existing = activeRef.current;
      if (existing) {
        // Una operación vieja no puede bloquear en silencio para
        // siempre: se reconcilia contra el servidor al tocar.
        const staleWithoutJob =
          !existing.jobId && Date.now() - existing.updatedAt > 15_000;
        if (staleWithoutJob) {
          cleanupRef.current?.();
          cleanupRef.current = null;
          pushHistory({
            clientOperationId: existing.clientOperationId,
            kind: existing.kind,
            playlistName: existing.playlistName,
            finishedAt: Date.now(),
            status: 'failed',
            total: existing.total,
            completed: existing.completed,
            failed: existing.failed,
            errorCode: 'interrupted',
          });
          setActiveBoth(null);
        } else if (existing.jobId && current.baseUrl) {
          try {
            const job = await getJob(
              current.baseUrl,
              existing.jobId,
              current.settings.accessCode,
            );
            if (jobIsTerminal(job)) {
              cleanupRef.current?.();
              cleanupRef.current = null;
              await finishOperation(existing, job);
            } else {
              // Sigue viva (quizá esperando ventana): se reconcilia
              // la espera guardada y NO se lanza otra encima.
              const wait = operationWaitOf(job);
              const reconciled = reconcileOperationWait(existing, wait);
              const nextAttemptAt =
                reconciled.nextAttemptAt ??
                nextAttemptForEgress(
                  capabilitiesRef.current?.youtubeEgresses,
                  reconciled.egressId,
                );
              patchActive({ ...reconciled, nextAttemptAt });
              // La escucha sigue viva tras reconciliar: si el
              // watcher murió (app reabierta), se reanuda aquí.
              if (watchingJobRef.current !== existing.jobId) {
                watchJob(
                  { ...existing, ...reconciled, nextAttemptAt },
                  existing.jobId,
                );
              }
              const waitText = operationWaitText(wait.phase, nextAttemptAt);
              setMessage(
                waitText
                  ? `Ya hay una operación en curso: ${existing.playlistName}. ${waitText}`
                  : `Ya hay una operación en curso: ${existing.playlistName}. Se espera a que termine o se cancela desde Actividad.`,
              );
              return;
            }
          } catch (err) {
            const status =
              err && typeof err === 'object' && 'status' in err
                ? Number((err as { status: unknown }).status) || null
                : null;
            if (status !== 404) {
              setMessage(
                `Ya hay una operación en curso: ${existing.playlistName}, y no se pudo comprobar su estado en el servidor. Se revisa desde Actividad antes de lanzar otra.`,
              );
              return;
            }
            cleanupRef.current?.();
            cleanupRef.current = null;
            pushHistory({
              clientOperationId: existing.clientOperationId,
              kind: existing.kind,
              playlistName: existing.playlistName,
              finishedAt: Date.now(),
              status: 'failed',
              total: existing.total,
              completed: existing.completed,
              failed: existing.failed,
              errorCode: 'not-found',
            });
            setActiveBoth(null);
          }
        } else {
          setMessage(
            `Ya hay una operación en curso: ${existing.playlistName}. Se espera a que termine o se cancela desde Actividad.`,
          );
          return;
        }
      }
      if (!current.baseUrl) {
        setMessage('Este dispositivo aún no está emparejado. La invitación se pega en Ajustes, Descargas.');
        return;
      }
      // Capabilities frescas al tocar: el circuito actual del
      // servidor manda sobre la espera local guardada (reinicio,
      // circuito vencido o PO token recién activo).
      const fresh = await refreshCapabilities();
      // Buscar no se bloquea por el circuito de YouTube: el
      // servidor decide por pista y el rescate puede resolverla.
      const decision = input.searchTrack
        ? { allowed: true as const, actions: input.actions, message: null }
        : operationStartDecision({
        kind: input.kind,
        actions: input.actions,
        mode: fresh.mode,
        caps: fresh.caps,
        localRetryAt: botCheckRetryAt(
          current.manifest,
          historyRef.current,
          Date.now(),
        ),
          now: Date.now(),
        });
      if (!decision.allowed) {
        setMessage(decision.message);
        return;
      }
      const actions = decision.actions;
      setMessage(null);
      const useV2 =
        !input.searchTrack &&
        fresh.mode === 'v2' &&
        (fresh.caps === null || fresh.caps.operations.includes(input.kind));
      if (!useV2 && input.kind !== 'download') {
        setMessage('El servidor de casa aún no admite esta operación. Se actualiza el servidor y se reintenta.');
        return;
      }
      const now = Date.now();
      const op: ActiveOperation = {
        clientOperationId: `${current.deviceId || 'dev'}-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        jobId: null,
        kind: input.kind,
        phase: 'queued',
        playlistLocalId: input.playlist?.localId ?? null,
        playlistName: input.playlist?.name ?? input.playlistName,
        url: input.url,
        startedAt: now,
        updatedAt: now,
        total: 0,
        completed: 0,
        failed: 0,
        currentTitle: null,
        errorCode: null,
        nextAttemptAt: null,
        egressId: null,
        legacy: !useV2,
        destFolder: input.searchTrack ? (input.destFolder ?? null) : undefined,
        autoplayTitle: input.searchTrack
          ? catalogTitleOf(input.searchTrack)
          : null,
      };
      setActiveBoth(op);
      startDownloadNotification({ done: 0, total: 0 });
      try {
        const created = input.searchTrack
          ? await createSearchJob(
              current.baseUrl,
              input.searchTrack,
              op.clientOperationId,
              current.settings.accessCode,
            )
          : useV2
            ? await createOperationJob(
              current.baseUrl,
              {
                url: input.url,
                clientOperationId: op.clientOperationId,
                kind: input.kind,
                knownTracks: input.playlist
                  ? knownTracksPayload(input.playlist, presentFilesFor(input.playlist))
                  : [],
                actions,
              },
              current.settings.accessCode,
            )
          : await createJob(current.baseUrl, input.url, current.settings.accessCode);
        // Puede nacer en cola o esperando ventana: se guarda tal
        // cual, sin pintarlo como fallo ni como descarga activa.
        const wait = operationWaitOf({
          status: created.status,
          nextAttemptAt: created.nextAttemptAt,
          egressId: created.egressId,
          errorCode: created.errorCode,
          operation: created.operation
            ? {
                kind: created.operation.kind,
                phase: created.operation.phase,
                status: created.operation.status,
                nextAttemptAt: created.operation.nextAttemptAt,
                egressId: created.operation.egressId,
                errorCode: created.operation.errorCode,
              }
            : null,
        });
        const reconciled = reconcileOperationWait(op, wait);
        const withJob: ActiveOperation = {
          ...op,
          jobId: created.id,
          ...reconciled,
          nextAttemptAt:
            reconciled.nextAttemptAt ??
            nextAttemptForEgress(
              capabilitiesRef.current?.youtubeEgresses,
              reconciled.egressId,
            ),
        };
        setActiveBoth(withJob);
        const waitText = operationWaitText(
          wait.phase,
          withJob.nextAttemptAt,
        );
        if (waitText && wait.phase !== 'queued') setMessage(waitText);
        watchJob(withJob, created.id);
      } catch (err) {
        const errorCode = errorCodeOf(err);
        pushHistory({
          clientOperationId: op.clientOperationId,
          kind: op.kind,
          playlistName: op.playlistName,
          finishedAt: Date.now(),
          status: 'failed',
          total: 0,
          completed: 0,
          failed: 0,
          errorCode,
        });
        setActiveBoth(null);
        clearDownloadNotification();
        // Un solo traductor para todos los códigos: el 400 del
        // preflight (link malo, playlist inexistente…) se nombra
        // como lo que es y nunca como falta de conexión.
        setMessage(humanError(errorCode));
        refreshCapabilities().catch(() => undefined);
      }
    },
    [finishOperation, patchActive, presentFilesFor, pushHistory, refreshCapabilities, setActiveBoth, watchJob],
  );

  const runOperation = useCallback(
    async (input: Parameters<typeof runOperationInner>[0]): Promise<void> => {
      if (startingRef.current) {
        setMessage('Ya se está comprobando el servidor de casa para la operación anterior.');
        return;
      }
      startingRef.current = true;
      setStarting(true);
      setMessage('Comprobando el servidor de casa…');
      try {
        await runOperationInner(input);
      } catch (err) {
        setMessage(humanError(errorCodeOf(err)));
      } finally {
        startingRef.current = false;
        setStarting(false);
      }
    },
    [runOperationInner],
  );

  const startDownload = useCallback(
    async (url: string, trackDestFolder?: string | null): Promise<void> => {
      const ref = parseSpotifyRef(url);
      if (!ref) {
        setMessage('Ese link no es válido. Se pega un link de playlist, álbum o canción de Spotify.');
        return;
      }
      const existing = findPlaylistBySource(appRef.current.manifest, ref.spotifyId, url);
      if (existing && ref.kind !== 'track') {
        // Ya vinculada: descargar de nuevo = buscar nuevas.
        await runOperation({
          kind: 'refresh',
          url: existing.source.url ?? url,
          playlist: existing,
          playlistName: existing.name,
          actions: [],
        });
        return;
      }
      await runOperation({
        kind: 'download',
        url,
        playlist: trackDestFolder
          ? findPlaylistByFolder(appRef.current.manifest, trackDestFolder)
          : existing,
        playlistName:
          ref.kind === 'track' ? 'Canción' : ref.kind === 'album' ? 'Álbum' : 'Playlist',
        actions: [],
      });
    },
    [runOperation],
  );

  const startSearchDownload = useCallback(
    async (track: CatalogTrack, destFolder: string | null): Promise<void> => {
      await runOperation({
        kind: 'download',
        url: `https://www.deezer.com/track/${track.deezerId}`,
        playlist: null,
        // playlistName lleva el artista: finishOperation lo usa
        // para encontrar la pista guardada y reproducirla.
        playlistName: track.artist,
        actions: [],
        searchTrack: track,
        destFolder,
      });
    },
    [runOperation],
  );

  const playlistOrMessage = useCallback(
    (localId: string): ManifestPlaylist | null => {
      const playlist = findPlaylist(appRef.current.manifest, localId);
      if (!playlist) {
        setMessage('Esa playlist ya no está en el índice local.');
        return null;
      }
      if (!playlist.linked || !playlist.source.url) {
        setMessage('Esa playlist aún no está vinculada. Se vincula pegando su link en el detalle.');
        return null;
      }
      return playlist;
    },
    [],
  );

  const checkPlaylist = useCallback(
    async (localId: string): Promise<void> => {
      const playlist = playlistOrMessage(localId);
      if (!playlist?.source.url) return;
      await runOperation({
        kind: 'check',
        url: playlist.source.url,
        playlist,
        playlistName: playlist.name,
        actions: [],
      });
    },
    [playlistOrMessage, runOperation],
  );

  const refreshPlaylist = useCallback(
    async (localId: string): Promise<void> => {
      const playlist = playlistOrMessage(localId);
      if (!playlist?.source.url) return;
      await runOperation({
        kind: 'refresh',
        url: playlist.source.url,
        playlist,
        playlistName: playlist.name,
        actions: [],
      });
    },
    [playlistOrMessage, runOperation],
  );

  const repairPlaylist = useCallback(
    async (
      localId: string,
      actions: { songId: string; type: RepairActionType }[],
    ): Promise<void> => {
      const playlist = playlistOrMessage(localId);
      if (!playlist?.source.url) return;
      if (actions.length === 0) {
        setMessage('No hay nada que reparar en esta playlist.');
        return;
      }
      await runOperation({
        kind: 'repair',
        url: playlist.source.url,
        playlist,
        playlistName: playlist.name,
        actions,
      });
    },
    [playlistOrMessage, runOperation],
  );

  const cancelActive = useCallback(async (): Promise<void> => {
    const op = activeRef.current;
    if (!op) return;
    const current = appRef.current;
    let serverCancelled = false;
    if (op.jobId && current.baseUrl) {
      serverCancelled = await cancelJob(
        current.baseUrl,
        op.jobId,
        current.settings.accessCode,
      );
    }
    cleanupRef.current?.();
    cleanupRef.current = null;
    pushHistory({
      clientOperationId: op.clientOperationId,
      kind: op.kind,
      playlistName: op.playlistName,
      finishedAt: Date.now(),
      status: 'cancelled',
      total: op.total,
      completed: op.completed,
      failed: op.failed,
      errorCode: 'cancelled',
    });
    setActiveBoth(null);
    clearDownloadNotification();
    setMessage(
      serverCancelled
        ? 'Operación cancelada. Lo ya guardado se conserva.'
        : 'Se dejó de seguir la operación en este dispositivo. Si el servidor no admite cancelación, puede terminar por su cuenta; lo guardado se conserva y la revisión lo reconcilia.',
    );
  }, [pushHistory, setActiveBoth]);

  // ── Vincular carpeta vieja ──────────────────────────────────────
  const proposeLink = useCallback(
    async (collectionName: string, url: string): Promise<LinkProposal | null> => {
      const current = appRef.current;
      const ref = parseSpotifyRef(url);
      if (!ref || ref.kind === 'track') {
        setMessage('Para vincular se pega el link de la playlist o el álbum, no de una canción suelta.');
        return null;
      }
      if (!current.baseUrl) {
        setMessage('Este dispositivo aún no está emparejado. La invitación se pega en Ajustes, Descargas.');
        return null;
      }
      const fresh =
        serverMode === 'v2'
          ? { mode: serverMode, caps: capabilities }
          : await refreshCapabilities();
      if (fresh.mode !== 'v2') {
        setMessage(
          fresh.mode === 'unauthorized'
            ? 'Falta el código de acceso o no es correcto. Se escribe en Ajustes, Descargas, y se reintenta.'
            : fresh.mode === 'legacy'
              ? 'El servidor de casa aún no admite revisión, así que vincular sin descargar todo no es posible todavía. La descarga clásica a la misma carpeta sigue disponible y no sobrescribe.'
              : fresh.mode === 'error'
                ? 'El servidor de casa respondió con un error. Se espera un rato y se reintenta.'
                : fresh.mode === 'timeout'
                  ? 'El servidor de casa tarda en responder. Se reintenta.'
                  : 'Sin conexión con el servicio de descargas. Se revisa la conexión y se reintenta.',
        );
        return null;
      }
      if (activeRef.current) {
        setMessage('Ya hay una operación en curso. Se espera a que termine o se cancela desde Actividad.');
        return null;
      }
      // Revisión remota sin descargar: job check efímero, sin tocar
      // archivos. El resultado se presenta y la persona confirma.
      setMessage('Leyendo la playlist de origen para comparar…');
      try {
        const created = await createOperationJob(
          current.baseUrl,
          {
            url,
            clientOperationId: `${current.deviceId || 'dev'}-link-${Date.now().toString(36)}`,
            kind: 'check',
            knownTracks: [],
            actions: [],
          },
          current.settings.accessCode,
        );
        let job: JobDetail | null = null;
        for (let attempt = 0; attempt < 60; attempt += 1) {
          job = await getJob(current.baseUrl, created.id, current.settings.accessCode);
          if (jobIsTerminal(job)) break;
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        if (!job || (jobIsTerminal(job) && job.status !== 'done')) {
          setMessage(
            job?.errorCode
              ? humanError(job.errorCode)
              : 'No se pudo leer la playlist de origen. Se revisa el link y se reintenta.',
          );
          return null;
        }
        if (!jobIsTerminal(job)) {
          // Sigue en cola/esperando ventana: no se finge una
          // comparación con la lista a medias.
          const wait = operationWaitOf(job);
          setMessage(
            operationWaitText(wait.phase, wait.nextAttemptAt) ??
              'La lectura de la playlist sigue en curso en el servidor. Se reintenta en un rato.',
          );
          return null;
        }
        const collection = current.collections.find((c) => c.name === collectionName);
        const localFiles = (collection?.tracks ?? []).map((t) => ({
          fileName: t.fileName,
          title: t.title,
          artist: t.artist,
          hasSyncedLyrics: Boolean(t.lyricsUri),
          hasPlainLyrics: Boolean(t.plainLyricsUri),
        }));
        const remote = job.tracks
          .filter((t) => t.songId)
          .map((t) => ({
            songId: t.songId as string,
            title: t.title,
            artists: t.artists,
            album: t.album ?? null,
            durationSec: t.durationSec ?? null,
          }));
        const result = matchLocalToRemote(localFiles, remote);
        setMessage(null);
        return {
          collectionName,
          folder: sanitizeFolderName(collectionName),
          url,
          spotifyId: ref.spotifyId,
          kind: ref.kind,
          remoteName: job.collection?.name ?? collectionName,
          remoteTracks: job.tracks,
          matched: [...result.matched.entries()].map(([songId, file]) => ({
            songId,
            title: remote.find((r) => r.songId === songId)?.title ?? file.title,
            fileName: file.fileName,
          })),
          conflicts: [...result.conflicts.entries()].map(([songId, candidates]) => ({
            songId,
            title: remote.find((r) => r.songId === songId)?.title ?? songId,
            candidates: candidates.map((c) => c.fileName),
          })),
          missingCount: result.missingRemote.length,
          localOnlyFiles: result.unmatchedLocal.map((f) => f.fileName),
        };
      } catch (err) {
        setMessage(humanError(errorCodeOf(err)));
        return null;
      }
    },
    [capabilities, refreshCapabilities, serverMode],
  );

  const confirmLink = useCallback(
    async (
      proposal: LinkProposal,
      choices: Record<string, string | null>,
    ): Promise<void> => {
      const current = appRef.current;
      const now = Date.now();
      const collection = current.collections.find(
        (c) => c.name === proposal.collectionName,
      );
      const localByFile = new Map(
        (collection?.tracks ?? []).map((t) => [t.fileName, t]),
      );
      const chosenFile = new Map<string, string>();
      for (const match of proposal.matched) chosenFile.set(match.songId, match.fileName);
      for (const [songId, fileName] of Object.entries(choices)) {
        if (fileName) chosenFile.set(songId, fileName);
      }
      const claimed = new Set(chosenFile.values());

      const existing =
        findPlaylistBySource(current.manifest, proposal.spotifyId, proposal.url) ??
        findPlaylistByFolder(current.manifest, proposal.folder);
      const tracks: ManifestTrack[] = proposal.remoteTracks
        .filter((t) => t.songId)
        .map((t) => {
          const songId = t.songId as string;
          const fileName = chosenFile.get(songId) ?? null;
          const local = fileName ? localByFile.get(fileName) : undefined;
          return {
            songId,
            title: t.title,
            artists: t.artists,
            album: t.album ?? null,
            durationSec: t.durationSec ?? null,
            fileName,
            folder: fileName ? proposal.folder : null,
            fileSource: local
              ? local.source === 'interna'
                ? ('interna' as const)
                : ('carpeta' as const)
              : null,
            lyricsFileName: local?.lyricsUri
              ? fileName?.replace(/\.[^.]+$/, '.lrc') ?? null
              : null,
            plainLyricsFileName: local?.plainLyricsUri
              ? fileName?.replace(/\.[^.]+$/, '.lyrics.txt') ?? null
              : null,
            lyricsState: local?.lyricsUri
              ? ('synced' as const)
              : local?.plainLyricsUri
                ? ('plain' as const)
                : fileName
                  ? ('missing' as const)
                  : ('unknown' as const),
            quality: t.quality
              ? {
                  bitrateKbps: t.quality.bitrateKbps ?? null,
                  codec: t.quality.codec ?? null,
                }
              : null,
            addedAt: fileName ? now : null,
            lastCheckedAt: now,
            lastFailure: null,
            localOnly: false,
            removedFromRemoteAt: null,
            lastDiff: fileName ? 'ok' : 'missing-audio',
          };
        });
      // Archivos locales sin correspondencia: quedan como locales,
      // visibles en Cuidado, jamás borrados ni movidos.
      for (const track of collection?.tracks ?? []) {
        if (claimed.has(track.fileName)) continue;
        tracks.push({
          songId: localSongId(track.title, [track.artist]),
          title: track.title,
          artists: [track.artist],
          album: null,
          durationSec: null,
          fileName: track.fileName,
          folder: proposal.folder,
          fileSource: track.source === 'interna' ? 'interna' : 'carpeta',
          lyricsFileName: track.lyricsUri
            ? track.fileName.replace(/\.[^.]+$/, '.lrc')
            : null,
          plainLyricsFileName: track.plainLyricsUri
            ? track.fileName.replace(/\.[^.]+$/, '.lyrics.txt')
            : null,
          lyricsState: track.lyricsUri
            ? 'synced'
            : track.plainLyricsUri
              ? 'plain'
              : 'missing',
          quality: null,
          addedAt: now,
          lastCheckedAt: now,
          lastFailure: null,
          localOnly: true,
          removedFromRemoteAt: null,
          lastDiff: 'local-only',
        });
      }

      const playlist: ManifestPlaylist = {
        localId:
          existing?.localId ??
          `pl-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        name: proposal.collectionName,
        folder: proposal.folder,
        kind: proposal.kind,
        source: { provider: 'spotify', spotifyId: proposal.spotifyId, url: proposal.url },
        linked: true,
        createdAt: existing?.createdAt ?? now,
        lastCheckedAt: now,
        lastRefreshAt: existing?.lastRefreshAt ?? null,
        tracks,
      };
      await current.updateManifest(upsertPlaylist(current.manifest, playlist, now));
      await current.rescan(true).catch(() => undefined);
      setMessage(
        `Playlist vinculada: ${proposal.matched.length} canciones reconocidas, ${proposal.missingCount} faltantes por descargar. Nada se movió ni se borró.`,
      );
    },
    [],
  );

  // ── Recuperación al arrancar ────────────────────────────────────
  useEffect(() => {
    if (!app.hydrated || recoveredRef.current) return;
    recoveredRef.current = true;
    let alive = true;
    Promise.all([loadActiveOperation(), loadHistory()])
      .then(async ([savedOp, savedHistory]) => {
        if (!alive) return;
        // Si la operación sigue activa, una entrada de historial
        // con su mismo id es un cierre erróneo anterior: la activa
        // manda y la entrada se retira para no mostrar parcial y
        // espera a la vez.
        const cleanHistory = savedOp
          ? savedHistory.filter(
              (h) => h.clientOperationId !== savedOp.clientOperationId,
            )
          : savedHistory;
        historyRef.current = cleanHistory;
        setHistory(cleanHistory);
        if (cleanHistory.length !== savedHistory.length) {
          saveHistory(cleanHistory).catch(() => undefined);
        }
        if (savedOp) {
          if (savedOp.jobId) {
            // El job sigue en el servidor (quizá esperando
            // ventana): se reanuda la escucha. Sin dirección
            // todavía NO se cierra como fallida: queda persistida
            // y el efecto de abajo la retoma al emparejar.
            setActiveBoth(savedOp);
            if (appRef.current.baseUrl) {
              watchJob(savedOp, savedOp.jobId);
            }
            const waitText = operationWaitText(
              savedOp.phase,
              savedOp.nextAttemptAt,
            );
            setMessage(
              waitText
                ? `Se recuperó la operación que estaba en curso. ${waitText}`
                : 'Se recuperó la operación que estaba en curso.',
            );
          } else {
            pushHistory({
              clientOperationId: savedOp.clientOperationId,
              kind: savedOp.kind,
              playlistName: savedOp.playlistName,
              finishedAt: Date.now(),
              status: 'failed',
              total: savedOp.total,
              completed: savedOp.completed,
              failed: savedOp.failed,
              errorCode: 'interrupted',
              jobId: null,
              nextAttemptAt: savedOp.nextAttemptAt,
              egressId: savedOp.egressId,
              playlistLocalId: savedOp.playlistLocalId,
              url: savedOp.url,
            });
            saveActiveOperation(null).catch(() => undefined);
            setMessage(
              'Una operación quedó interrumpida antes de empezar en el servidor. Se puede reintentar desde la playlist.',
            );
          }
          return;
        }
        // Sin operación activa pero con un parcial por salida
        // limitada que guardó su jobId: si el job sigue waiting en
        // el servidor (o ya terminó), se reconcilia en vez de
        // dejar el parcial terminal para siempre. La entrada se
        // reemplaza por el resultado real, sin duplicar historial
        // ni Cuidado.
        const candidate = cleanHistory.find(
          (h) =>
            h.jobId &&
            (h.status === 'partial' || h.status === 'failed') &&
            isEgressLimited(h.errorCode),
        );
        const baseUrl = appRef.current.baseUrl;
        if (!candidate?.jobId || !baseUrl) return;
        try {
          const job = await getJob(
            baseUrl,
            candidate.jobId,
            appRef.current.settings.accessCode,
          );
          if (!alive) return;
          const wait = operationWaitOf(job);
          const counts = trackCounts(job);
          const playlist =
            (candidate.playlistLocalId
              ? findPlaylist(appRef.current.manifest, candidate.playlistLocalId)
              : null) ??
            findPlaylistByFolder(
              appRef.current.manifest,
              sanitizeFolderName(candidate.playlistName),
            );
          const revived: ActiveOperation = {
            clientOperationId: candidate.clientOperationId,
            jobId: candidate.jobId,
            kind: candidate.kind,
            phase: wait.phase,
            playlistLocalId: playlist?.localId ?? candidate.playlistLocalId ?? null,
            playlistName: candidate.playlistName,
            url: candidate.url ?? job.url ?? playlist?.source.url ?? null,
            startedAt: candidate.finishedAt,
            updatedAt: Date.now(),
            total: counts.total || candidate.total,
            completed: counts.completed,
            failed: counts.failed,
            currentTitle: null,
            errorCode: wait.errorCode,
            nextAttemptAt:
              wait.nextAttemptAt ?? candidate.nextAttemptAt ?? null,
            egressId: wait.egressId ?? candidate.egressId ?? null,
            legacy: false,
          };
          if (wait.waiting || !wait.terminal) {
            const withoutCandidate = cleanHistory.filter(
              (h) => h.clientOperationId !== candidate.clientOperationId,
            );
            historyRef.current = withoutCandidate;
            setHistory(withoutCandidate);
            saveHistory(withoutCandidate).catch(() => undefined);
            setActiveBoth(revived);
            watchJob(revived, candidate.jobId);
            const waitText = operationWaitText(
              wait.phase,
              revived.nextAttemptAt,
            );
            setMessage(
              waitText
                ? `La operación de ${candidate.playlistName} sigue en curso en el servidor. ${waitText}`
                : `La operación de ${candidate.playlistName} sigue en curso en el servidor.`,
            );
          } else if (job.status === 'done') {
            // Terminó mientras la app estaba cerrada: importar y
            // actualizar ahora; pushHistory reemplaza el parcial
            // por el mismo clientOperationId.
            setActiveBoth(revived);
            await finishOperation(revived, job);
          }
        } catch {
          // Sin servidor no se inventa nada: el parcial guardado
          // se queda como estaba hasta poder reconciliar.
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.hydrated]);

  // Operación persistida con job pero sin escucha (se recuperó sin
  // dirección, o el watcher murió): al aparecer la dirección se
  // reanuda sola, sin cerrar ni duplicar.
  useEffect(() => {
    if (!app.hydrated || !app.baseUrl || !active?.jobId) return;
    if (watchingJobRef.current === active.jobId) return;
    watchJob(active, active.jobId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.hydrated, app.baseUrl, active?.jobId]);

  useEffect(
    () => () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    },
    [],
  );

  const value = useMemo<OperationsState>(
    () => ({
      serverMode,
      capabilities,
      refreshCapabilities,
      active,
      starting,
      history,
      message,
      clearMessage: () => setMessage(null),
      startDownload,
      startSearchDownload,
      checkPlaylist,
      refreshPlaylist,
      repairPlaylist,
      cancelActive,
      proposeLink,
      confirmLink,
      careFor,
      presentFilesFor,
      botCheckRetryAt: botRetryAt,
    }),
    [
      serverMode,
      capabilities,
      refreshCapabilities,
      active,
      starting,
      history,
      message,
      startDownload,
      startSearchDownload,
      checkPlaylist,
      refreshPlaylist,
      repairPlaylist,
      cancelActive,
      proposeLink,
      confirmLink,
      careFor,
      presentFilesFor,
      botRetryAt,
    ],
  );

  return (
    <OperationsContext.Provider value={value}>{children}</OperationsContext.Provider>
  );
};
