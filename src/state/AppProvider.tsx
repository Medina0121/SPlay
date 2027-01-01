// Estado global: ajustes, biblioteca y reproductor (expo-audio).
// Un solo AudioPlayer para toda la app; la cola es la lista desde
// la que se tocó la canción (playlist o resultados de búsqueda).

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform } from 'react-native';
import { isTV } from '../theme';
import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
} from 'expo-audio';
import type { Collection, Settings, Track } from '../types';
import {
  castBaseUrl,
  defaultSettings,
  loadDeviceId,
  loadSettings,
  savePairing,
  saveSettings,
  serverBaseUrl,
  LOCAL_SERVER_URL,
} from '../services/settings';
import { loadManifest, saveManifest } from '../services/manifest';
import {
  emptyManifest,
  remapIdList,
  remapOffsetMap,
  remapStatMap,
  type Manifest,
} from '../services/manifestCore';
import { readLyrics, scanLibrary } from '../services/library';
import { loadLibraryCache, saveLibraryCache } from '../services/libraryCache';
import {
  buildLibraryCache,
  libraryCacheApplies,
  presentByFolderFromCache,
} from '../services/libraryCacheCore';
import { runSharedMigration, runSharedTimestampRepair } from '../services/sharedLibrary';
import { checkServer } from '../services/spoApi';
import Constants, { AppOwnership, ExecutionEnvironment } from 'expo-constants';
import { getCoverUri } from '../services/cover';
import {
  AUTO_RECHECK_MS,
  clampOffset,
  loadLyricsOffsets,
  saveLyricsOffsets,
  type LyricsOffsetEntry,
  type LyricsOffsets,
  type LyricsOffsetSource,
} from '../services/lyricsOffset';
import { parseLrc } from '../services/lrc';
import { detectAutoOffset } from '../services/autoSync';
import {
  loadPlayStats,
  meaningfulThresholdSec,
  mergePlayStats,
  recordMeaningfulPlay,
  savePlayStats,
  type PlayStats,
} from '../services/stats';
import { loadFavorites, saveFavorites } from '../services/favorites';

export { useBackHandler } from './backHandler';

// Servicio de fondo + pantalla de bloqueo: SOLO en build de
// producción propio. En Expo Go de Arturo (SDK 58) ni
// executionEnvironment ni expoVersion lo identificaron y el
// servicio tronaba con Console Error no capturable en JS.
// Regla segura multi-señal: producción (__DEV__ falso) Y no
// StoreClient Y appOwnership no es 'expo'. Trade-off: un dev
// client tampoco tendrá lock screen hasta el build release;
// es preferible a un error en cada reproducción en Expo Go.
const canUseBackgroundAudio =
  !__DEV__ &&
  Constants.executionEnvironment !== ExecutionEnvironment.StoreClient &&
  Constants.appOwnership !== AppOwnership.Expo;

export type RepeatMode = 'off' | 'all' | 'one';
export type SleepMode = 'off' | 'minutes' | 'endOfTrack';

type AppState = {
  // false hasta que ajustes/favoritos/estadísticas/offsets cargaron:
  // la UI no debe pintar ni mutar nada antes (compuerta en App.tsx).
  hydrated: boolean;
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  baseUrl: string;
  castBaseUrl: string;
  serverOnline: boolean | null;
  refreshServer: (target?: {
    baseUrl: string;
    accessCode: string;
  }) => Promise<void>;
  collections: Collection[];
  manifest: Manifest;
  manifestRecovered: 'main' | 'backup' | 'empty';
  updateManifest: (next: Manifest) => Promise<void>;
  presentByFolder: Map<string, Set<string>>;
  deviceId: string;
  totalTracks: number;
  withLyrics: number;
  folderError: string | null;
  scanning: boolean;
  rescan: (force?: boolean) => Promise<void>;
  queue: Track[];
  currentIndex: number;
  current: Track | null;
  shuffle: boolean;
  repeat: RepeatMode;
  playerError: string | null;
  retryCurrent: () => void;
  dismissPlayerError: () => void;
  playStats: PlayStats;
  favorites: string[];
  isFavorite: (trackId: string) => boolean;
  toggleFavorite: (trackId: string) => void;
  lyricsOffset: (trackId: string) => number;
  lyricsOffsetSource: (trackId: string) => LyricsOffsetSource | null;
  lyricsOffsetEntry: (trackId: string) => LyricsOffsetEntry | null;
  setLyricsOffset: (trackId: string, seconds: number) => void;
  clearLyricsOffset: (trackId: string) => void;
  setSleepMinutes: (minutes: number) => void;
  setSleepEndOfTrack: () => void;
  cancelSleep: () => void;
  nextInQueue: Track | null;
  queueJump: (index: number) => void;
  queueMove: (index: number, direction: -1 | 1) => void;
  queueRemove: (index: number) => void;
  enqueue: (track: Track) => void;
  playNextInQueue: (track: Track) => void;
  playTrack: (list: Track[], index: number) => void;
  togglePlay: () => void;
  next: (auto?: boolean) => void;
  previous: () => void;
  seekTo: (seconds: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
};

const AppContext = createContext<AppState | null>(null);

// Progreso en contexto aparte: el tick del reproductor (2/s) solo
// re-renderiza a quien pinta progreso/letra, no a toda la app.
// Antes un solo contexto gigante re-renderizaba biblioteca, filas
// y pantallas 4 veces por segundo mientras sonaba musica.
export type ProgressState = {
  playing: boolean;
  currentTime: number;
  duration: number;
  sleepMode: SleepMode;
  sleepRemainingSec: number | null;
  sleepMinutes: number | null;
};
const ProgressContext = createContext<ProgressState>({
  playing: false,
  currentTime: 0,
  duration: 0,
  sleepMode: 'off',
  sleepRemainingSec: null,
  sleepMinutes: null,
});
export const useProgress = (): ProgressState => useContext(ProgressContext);

export const useApp = (): AppState => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp fuera de AppProvider');
  return ctx;
};

export const AppProvider = ({ children }: { children: React.ReactNode }): React.JSX.Element => {
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [serverOnline, setServerOnline] = useState<boolean | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [manifest, setManifest] = useState<Manifest>(() => emptyManifest(0));
  const [manifestRecovered, setManifestRecovered] =
    useState<'main' | 'backup' | 'empty'>('empty');
  const [presentByFolder, setPresentByFolder] =
    useState<Map<string, Set<string>>>(new Map());
  const [deviceId, setDeviceId] = useState('');
  const [totalTracks, setTotalTracks] = useState(0);
  const [withLyrics, setWithLyrics] = useState(0);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [queue, setQueue] = useState<Track[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  // Error lanzado en JS al cargar la pista; el error nativo se
  // deriva de status.error más abajo (sin setState en efecto).
  const [manualPlayerError, setManualPlayerError] = useState<string | null>(null);
  const [dismissedErrorKey, setDismissedErrorKey] = useState<string | null>(null);
  const [playStats, setPlayStats] = useState<PlayStats>({});
  const [favorites, setFavorites] = useState<string[]>([]);
  const [lyricsOffsets, setLyricsOffsets] = useState<LyricsOffsets>({});
  const [sleepMode, setSleepMode] = useState<SleepMode>('off');
  const [sleepEndsAt, setSleepEndsAt] = useState<number | null>(null);
  const [sleepNow, setSleepNow] = useState(() => Date.now());
  const [sleepMinutes, setSleepMinutesState] = useState<number | null>(null);
  const [hydrated, setHydrated] = useState(false);
  // Pista que se mandó a reproducir y si ya se vio el estado de
  // carga posterior: sirve para confirmar que status.duration es
  // de ESTA pista y no el resto de la anterior (auto-sincronía).
  const startedRef = useRef<{ id: string; at: number; sawUnloaded: boolean }>({
    id: '',
    at: 0,
    sawUnloaded: false,
  });

  const sleepModeRef = useRef<SleepMode>('off');
  // Sesión de escucha para stats: segundos realmente oídos de la
  // pista actual. Solo al pasar el umbral significativo se suma
  // una reproducción (ver services/stats.ts).
  const playSessionRef = useRef({
    id: '',
    listenedSec: 0,
    counted: false,
    lastPosition: 0,
    lastTickAt: 0,
    wasPlaying: false,
  });
  const finishedRef = useRef<string | null>(null);
  const statusRef = useRef({ playing: false, currentTime: 0, error: null as string | null });

  // keepAudioSessionActive solo en build propio: mantiene vivos
  // los controles de bloqueo al pausar sin pedir el servicio de
  // fondo en Expo Go (ver canUseBackgroundAudio).
  const player = useAudioPlayer(null, {
    updateInterval: 500,
    keepAudioSessionActive: canUseBackgroundAudio,
  });
  const status = useAudioPlayerStatus(player);
  useEffect(() => {
    statusRef.current = {
      playing: status.playing,
      currentTime: status.currentTime,
      error: status.error,
    };
  }, [status.playing, status.currentTime, status.error]);
  const current = currentIndex >= 0 ? (queue[currentIndex] ?? null) : null;
  const baseUrl = useMemo(() => serverBaseUrl(settings), [settings]);
  const castUrl = useMemo(() => castBaseUrl(settings), [settings]);

  const manifestRef = useRef<Manifest>(manifest);
  useEffect(() => {
    manifestRef.current = manifest;
  }, [manifest]);
  const remappedRef = useRef<string>('');
  const scannedForRef = useRef<string | null | undefined>(undefined);
  // La reparación de nombres con timestamp lista toda la carpeta;
  // es trabajo de una vez por carpeta y sesión, no de cada rescan
  // (cada descarga terminada forzaba un rescan completo con ella).
  const timestampRepairDoneForRef = useRef<Set<string>>(new Set());
  const scanInFlightRef = useRef<Promise<void> | null>(null);
  const scanPendingRef = useRef(false);
  const doRescan = useCallback(async (force = false): Promise<void> => {
    // Al arrancar, settings pasa de null a la carpeta guardada y el
    // efecto disparaba dos escaneos SAF seguidos. Sin force, cada
    // carpeta se escanea una vez; el boton y Descargas fuerzan.
    if (!force && scannedForRef.current === settings.musicDirUri) return;
    scannedForRef.current = settings.musicDirUri;
    setScanning(true);
    try {
      // Lo ya descargado en privado se mueve a la carpeta elegida
      // antes de escanear, solo en celular Android. Idempotente: con
      // la interna vacía no hace nada. Si algo falla, la biblioteca
      // se escanea igual con lo que haya.
      if (
        settings.musicDirUri &&
        Platform.OS === 'android' &&
        !isTV
      ) {
        // Con la interna vacía la migración no toca SAF: el chequeo
        // barato va primero y solo se paga si hay algo que mover.
        await runSharedMigration(settings.musicDirUri).catch(() => undefined);
        // Archivos que una descarga vieja dejó con el nombre del
        // staging (<timestamp>-<final>): se renombran al final
        // correcto antes de escanear, para que la biblioteca lea
        // bien artista/título y Cuidado no los marque faltantes.
        // Una vez por carpeta y sesión basta: lo nuevo ya se guarda
        // con su nombre final.
        if (!timestampRepairDoneForRef.current.has(settings.musicDirUri)) {
          timestampRepairDoneForRef.current.add(settings.musicDirUri);
          await runSharedTimestampRepair(settings.musicDirUri).catch(
            () => undefined,
          );
        }
      }
      const result = await scanLibrary(settings.musicDirUri, manifestRef.current);
      // Identidad estable: favoritos/estadísticas/offset que vivían
      // bajo el id por URI pasan a la clave por canción, una vez por
      // mapa nuevo y fusionando sin perder datos.
      const idMap = new Map<string, string>();
      for (const collection of result.collections) {
        for (const track of collection.tracks) {
          if (track.id !== track.legacyId) idMap.set(track.legacyId, track.id);
        }
      }
      const signature = [...idMap.entries()].map(([a, b]) => `${a}>${b}`).join('|');
      if (signature && signature !== remappedRef.current) {
        remappedRef.current = signature;
        setFavorites((prev) => {
          const next = remapIdList(prev, idMap);
          if (next.join('|') !== prev.join('|')) {
            saveFavorites(next).catch(() => undefined);
          }
          return next;
        });
        setPlayStats((prev) => {
          const next = remapStatMap(prev, idMap);
          savePlayStats(next).catch(() => undefined);
          return next;
        });
        setLyricsOffsets((prev) => {
          const next = remapOffsetMap(prev, idMap);
          saveLyricsOffsets(next).catch(() => undefined);
          return next;
        });
      }
      setCollections(result.collections);
      setPresentByFolder(result.presentByFolder);
      setTotalTracks(result.totalTracks);
      setWithLyrics(result.withLyrics);
      setFolderError(result.folderError);
      // Caché para el próximo arranque: se pinta al instante y el
      // escaneo refresca detrás. Con error de carpeta no se guarda:
      // una lectura parcial no debe pisar la última biblioteca buena.
      if (!result.folderError) {
        saveLibraryCache(
          buildLibraryCache({
            musicDirUri: settings.musicDirUri,
            collections: result.collections,
            savedAt: Date.now(),
          }),
        ).catch(() => undefined);
      }
    } finally {
      setScanning(false);
    }
  }, [settings.musicDirUri]);

  // Un solo escaneo a la vez: si llega otro pedido mientras corre
  // (descarga terminada + botón), se encola una pasada más en vez
  // de correr dos escaneos SAF peleando por pintar el resultado.
  const rescan = useCallback(
    async (force = false): Promise<void> => {
      if (scanInFlightRef.current) {
        scanPendingRef.current = true;
        return scanInFlightRef.current;
      }
      const run = (async (): Promise<void> => {
        let nextForce = force;
        do {
          scanPendingRef.current = false;
          await doRescan(nextForce);
          nextForce = true;
        } while (scanPendingRef.current);
      })();
      scanInFlightRef.current = run;
      try {
        await run;
      } finally {
        if (scanInFlightRef.current === run) scanInFlightRef.current = null;
      }
    },
    [doRescan],
  );

  const refreshServer = useCallback(
    async (target?: { baseUrl: string; accessCode: string }): Promise<void> => {
      const url = target?.baseUrl ?? baseUrl;
      if (!url) {
        setServerOnline(false);
        return;
      }
      setServerOnline(
        await checkServer(url, target?.accessCode ?? settings.accessCode),
      );
    },
    [baseUrl, settings.accessCode],
  );

  const updateManifest = useCallback(async (next: Manifest): Promise<void> => {
    manifestRef.current = next;
    setManifest(next);
    await saveManifest(next).catch(() => undefined);
  }, []);

  useEffect(() => {
    let alive = true;
    // Compuerta de hidratación: hasta que las cuatro cargas
    // terminan (bien o mal) la UI muestra carga y los mutadores
    // que persisten no escriben; así un toque temprano no pisa lo
    // guardado con los valores por defecto ni se escanea la
    // biblioteca antes de conocer la carpeta guardada.
    Promise.allSettled([
      loadPlayStats().then((loaded) => {
        // Merge, no reemplazo: si algo se contó mientras cargaba
        // el historial, no se pierde.
        if (alive) setPlayStats((prev) => mergePlayStats(loaded, prev));
      }),
      loadFavorites().then((loaded) => { if (alive) setFavorites(loaded); }),
      loadLyricsOffsets().then((loaded) => { if (alive) setLyricsOffsets(loaded); }),
      (async (): Promise<void> => {
        const [loaded, cache] = await Promise.all([
          loadSettings(),
          loadLibraryCache(),
        ]);
        if (!alive) return;
        setSettings(loaded);
        // Última biblioteca conocida al instante, si es de la
        // misma carpeta: el escaneo de fondo la refresca y el
        // indicador «escaneando…» dice que aún no es la foto final.
        if (libraryCacheApplies(cache, loaded.musicDirUri)) {
          setCollections(cache.collections);
          setPresentByFolder(presentByFolderFromCache(cache));
          setTotalTracks(cache.totalTracks);
          setWithLyrics(cache.withLyrics);
        }
      })(),
      loadManifest().then((loaded) => {
        if (!alive) return;
        manifestRef.current = loaded.manifest;
        setManifest(loaded.manifest);
        setManifestRecovered(loaded.recovered);
      }),
      loadDeviceId().then((id) => { if (alive) setDeviceId(id); }),
    ]).then(() => {
      if (alive) setHydrated(true);
    }).catch(() => undefined);
    // Ver canUseBackgroundAudio: en Expo Go/dev pedir fondo
    // arranca un servicio que no puede enlazarse y sale el
    // Console Error "Failed to start the expo-audio playback
    // service". Solo en build de producción propio.
    // Modo explícito completo según AudioMode de expo-audio
    // SDK 58: doNotMix es requisito de los controles de bloqueo;
    // no se graba ni se ruta al auricular.
    setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: canUseBackgroundAudio,
      interruptionMode: 'doNotMix',
      allowsRecording: false,
      allowsBackgroundRecording: false,
      shouldRouteThroughEarpiece: false,
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return undefined;
    const timer = setTimeout(() => {
      rescan().catch(() => undefined);
      refreshServer().catch(() => undefined);
    }, 0);
    return () => clearTimeout(timer);
  }, [hydrated, rescan, refreshServer]);

  const updateSettings = useCallback((patch: Partial<Settings>): void => {
    if (!hydrated) return;
    setSettings((prev) => {
      const nextSettings = { ...prev, ...patch };
      saveSettings(nextSettings).catch(() => undefined);
      // Dirección/código: custodia segura, no AsyncStorage. El modo
      // local conserva el emparejamiento guardado para volver.
      if (
        (patch.serverUrl !== undefined || patch.accessCode !== undefined) &&
        nextSettings.serverUrl &&
        nextSettings.serverUrl !== LOCAL_SERVER_URL
      ) {
        savePairing({
          serverUrl: nextSettings.serverUrl,
          accessCode: nextSettings.accessCode,
          migrated: false,
        }).catch(() => undefined);
      }
      return nextSettings;
    });
  }, [hydrated]);

  const startTrack = useCallback(
    (track: Track): void => {
      setManualPlayerError(null);
      setDismissedErrorKey(null);
      finishedRef.current = null;
      startedRef.current = { id: track.id, at: Date.now(), sawUnloaded: false };
      try {
        player.replace({ uri: track.uri });
        // Ver canUseBackgroundAudio: fuera de build de
        // producción propio, intentarlo genera el error nativo
        // "Failed to activate lock screen controls", que no se
        // puede capturar en JS.
        if (canUseBackgroundAudio) {
          try {
            // Sin botones de siguiente/anterior: con un solo
            // AudioPlayer expo-audio no emite ese evento a JS y
            // serían botones muertos; sí seek de 10 s, que el
            // sistema resuelve sobre esta misma pista.
            player.setActiveForLockScreen(
              true,
              {
                title: track.title,
                artist: track.artist,
                albumTitle: track.collection,
              },
              {
                showSeekForward: true,
                showSeekBackward: true,
                seekForwardIntervalSeconds: 10,
                seekBackwardIntervalSeconds: 10,
                showNextTrack: false,
                showPreviousTrack: false,
                isLiveStream: false,
              },
            );
            getCoverUri(track).then((artworkUrl) => {
              // La portada puede resolver ya con otra pista
              // sonando: no pisar sus metadatos de bloqueo.
              if (artworkUrl && startedRef.current.id === track.id) {
                try {
                  player.updateLockScreenMetadata({
                    title: track.title,
                    artist: track.artist,
                    albumTitle: track.collection,
                    artworkUrl,
                  });
                } catch {
                  // Sin portada en bloqueo la música igual suena.
                }
              }
            }).catch(() => undefined);
          } catch {
            // Sin controles de bloqueo la música igual suena.
          }
        }
        player.play();
        // Arrancar no cuenta: empieza una sesión de escucha nueva
        // y el efecto de stats suma solo al pasar el umbral.
        playSessionRef.current = {
          id: track.id,
          listenedSec: 0,
          counted: false,
          lastPosition: 0,
          lastTickAt: Date.now(),
          wasPlaying: false,
        };
      } catch {
        setManualPlayerError(`No se pudo reproducir "${track.title}". El archivo puede estar dañado o sin permiso.`);
      }
    },
    [player],
  );


  // Stats: acumula solo tiempo realmente oído. El avance de
  // posición debe caber en el tiempo de reloj desde el tick
  // anterior; así adelantar con seek no cuenta como escuchar y
  // los ticks espaciados en segundo plano sí cuentan. Pausar no
  // acumula. Al pasar el umbral (30 s o la mitad, lo menor) se
  // suma 1 y lastAt queda en ese momento: eso alimenta Más
  // escuchadas (count) y Recientes (lastAt) sin mezclarlos.
  const statsTrackId = current && !current.preview ? current.id : undefined;
  useEffect(() => {
    if (!statsTrackId) return;
    const session = playSessionRef.current;
    const now = Date.now();
    const position = status.currentTime;
    if (session.id !== statsTrackId) {
      playSessionRef.current = {
        id: statsTrackId,
        listenedSec: 0,
        counted: false,
        lastPosition: position,
        lastTickAt: now,
        wasPlaying: status.playing,
      };
      return;
    }
    // Repetir una / volver al inicio tras haber contado: es una
    // escucha nueva y puede volver a contar.
    if (session.counted && position < 2 && session.lastPosition - position > 3) {
      session.listenedSec = 0;
      session.counted = false;
    } else if (status.playing && session.wasPlaying && !session.counted) {
      const delta = position - session.lastPosition;
      const wallSec = (now - session.lastTickAt) / 1000;
      if (delta > 0 && delta <= wallSec + 1.5) session.listenedSec += delta;
    }
    session.lastPosition = position;
    session.lastTickAt = now;
    session.wasPlaying = status.playing;
    if (session.counted || (!status.playing && !status.didJustFinish)) return;
    const reachedThreshold =
      session.listenedSec >= meaningfulThresholdSec(status.duration) ||
      // Fin natural con duración desconocida o casi completa:
      // escucharla entera cuenta aunque no hubiera duración.
      (status.didJustFinish &&
        session.listenedSec >= 10 &&
        (status.duration <= 0 || session.listenedSec >= status.duration / 2));
    if (!reachedThreshold) return;
    session.counted = true;
    setPlayStats((prev) => {
      const nextStats = recordMeaningfulPlay(prev, statsTrackId, now);
      savePlayStats(nextStats).catch(() => undefined);
      return nextStats;
    });
  }, [statsTrackId, status.currentTime, status.duration, status.playing, status.didJustFinish]);

  const applySleep = useCallback(
    (mode: SleepMode, endsAt: number | null, minutes: number | null = null): void => {
      sleepModeRef.current = mode;
      setSleepMode(mode);
      setSleepEndsAt(endsAt);
      setSleepMinutesState(mode === 'minutes' ? minutes : null);
      setSleepNow(Date.now());
    },
    [],
  );

  const cancelSleep = useCallback((): void => applySleep('off', null), [applySleep]);
  const setSleepMinutes = useCallback(
    (minutes: number): void => applySleep('minutes', Date.now() + minutes * 60000, minutes),
    [applySleep],
  );
  const setSleepEndOfTrack = useCallback(
    (): void => applySleep('endOfTrack', null),
    [applySleep],
  );

  // Cuenta regresiva del temporizador: al vencer pausa suave
  // (sin saltar de canción) y se apaga solo.
  useEffect(() => {
    if (sleepMode !== 'minutes' || sleepEndsAt === null) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setSleepNow(now);
      if (now >= sleepEndsAt) {
        player.pause();
        applySleep('off', null);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [sleepMode, sleepEndsAt, player, applySleep]);

  const favoritesSet = useMemo(() => new Set(favorites), [favorites]);
  const isFavorite = useCallback(
    (trackId: string): boolean => favoritesSet.has(trackId),
    [favoritesSet],
  );
  const toggleFavorite = useCallback((trackId: string): void => {
    if (!hydrated) return;
    setFavorites((prev) => {
      const nextFavorites = prev.includes(trackId)
        ? prev.filter((id) => id !== trackId)
        : [trackId, ...prev];
      saveFavorites(nextFavorites).catch(() => undefined);
      return nextFavorites;
    });
  }, [hydrated]);

  const lyricsOffset = useCallback(
    (trackId: string): number => lyricsOffsets[trackId]?.seconds ?? 0,
    [lyricsOffsets],
  );
  const lyricsOffsetSource = useCallback(
    (trackId: string): LyricsOffsetSource | null =>
      lyricsOffsets[trackId]?.source ?? null,
    [lyricsOffsets],
  );
  // trackId -> duración confirmada con la que ya se revisó.
  const autoSyncTriedRef = useRef<Map<string, number>>(new Map());
  const lyricsOffsetEntry = useCallback(
    (trackId: string): LyricsOffsetEntry | null => lyricsOffsets[trackId] ?? null,
    [lyricsOffsets],
  );
  // Ajuste manual: gana siempre sobre el automático.
  const setLyricsOffset = useCallback((trackId: string, seconds: number): void => {
    if (!hydrated) return;
    setLyricsOffsets((prev) => {
      const nextOffsets = {
        ...prev,
        [trackId]: {
          seconds: clampOffset(seconds),
          source: 'manual' as const,
          status: 'manual' as const,
          checkedAt: Date.now(),
        },
      };
      saveLyricsOffsets(nextOffsets).catch(() => undefined);
      return nextOffsets;
    });
  }, [hydrated]);
  // Restablecer: borra la entrada (manual o auto) y dispara
  // una revisión automática nueva de esa canción. Así Arturo
  // puede soltar su ajuste manual y ver actuar la automática.
  const [autoSyncNonce, setAutoSyncNonce] = useState(0);
  const clearLyricsOffset = useCallback((trackId: string): void => {
    if (!hydrated) return;
    autoSyncTriedRef.current.delete(trackId);
    setLyricsOffsets((prev) => {
      if (!(trackId in prev)) return prev;
      const nextOffsets = { ...prev };
      delete nextOffsets[trackId];
      saveLyricsOffsets(nextOffsets).catch(() => undefined);
      return nextOffsets;
    });
    setAutoSyncNonce((n) => n + 1);
  }, [hydrated]);

  // Auto-sincronía: una vez por canción, en segundo plano, al
  // reproducirla con duración conocida. Solo aplica con
  // evidencia fuerte de LRCLIB (ver autoSyncCore); si no, queda
  // registrada la revisión y no se vuelve a consultar en un mes.
  const offsetsRef = useRef<LyricsOffsets>({});
  useEffect(() => { offsetsRef.current = lyricsOffsets; }, [lyricsOffsets]);
  const currentId = current?.id;
  // Auto-sincronía solo con duración CONFIRMADA de la pista
  // actual: status.duration puede seguir siendo el de la pista
  // anterior justo tras replace(). Se exige que la pista
  // iniciada sea la actual, que ya cargó (isLoaded), que la
  // posición quepa en esa duración y que o se vio el estado de
  // carga posterior al arranque o pasaron 700 ms de ticks de la
  // nueva fuente. Sin esto se comparaba contra la duración de
  // otra canción. El efecto escucha el tick pero las guardas
  // (manual/reciente/ya revisada con esta duración) lo dejan en
  // no-op salvo la primera vez que la duración se confirma.
  useEffect(() => {
    if (!current || !current.lyricsUri) return;
    if (startedRef.current.id !== current.id) return;
    if (!status.isLoaded) {
      startedRef.current.sawUnloaded = true;
      return;
    }
    if (status.duration <= 0 || status.currentTime > status.duration + 1) return;
    const elapsedMs = Date.now() - startedRef.current.at;
    if (!startedRef.current.sawUnloaded && elapsedMs < 700) return;
    const durationKnown = Math.round(status.duration);
    const entry = offsetsRef.current[current.id];
    if (entry?.source === 'manual') return;
    if (entry && Date.now() - entry.checkedAt < AUTO_RECHECK_MS) return;
    // Ya revisada con esta misma duración confirmada: no repetir.
    // Si la duración confirmada cambia de verdad (>2 s), sí vale
    // revisar otra vez porque la evidencia anterior era otra.
    const triedWith = autoSyncTriedRef.current.get(current.id);
    if (triedWith !== undefined && Math.abs(triedWith - durationKnown) <= 2) return;
    autoSyncTriedRef.current.set(current.id, durationKnown);
    const track = current;
    readLyrics(track)
      .then(async (content) => {
        if (!content) return null;
        const lines = parseLrc(content);
        if (lines.length < 8) return null;
        return detectAutoOffset(track, lines, durationKnown);
      })
      .then((result) => {
        if (!result || !result.conclusive) return;
        // Si se restableció la sincronía mientras tanto, la
        // revisión nueva manda y esta se descarta.
        if (autoSyncTriedRef.current.get(track.id) !== durationKnown) return;
        const detected = result.offset;
        // Si el usuario ajustó a mano mientras tanto, eso gana.
        if (offsetsRef.current[track.id]?.source === 'manual') return;
        setLyricsOffsets((prev) => {
          if (prev[track.id]?.source === 'manual') return prev;
          const nextOffsets = {
            ...prev,
            [track.id]: {
              seconds: detected ?? 0,
              source: 'auto' as const,
              status: result.status,
              checkedAt: Date.now(),
            },
          };
          saveLyricsOffsets(nextOffsets).catch(() => undefined);
          return nextOffsets;
        });
      })
      .catch(() => undefined);
    // Solo al cambiar de canción, confirmarse su duración o
    // restablecer la sincronía; el tick solo re-evalúa guardas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, status.isLoaded, status.duration, status.currentTime, autoSyncNonce]);

  const queueJump = useCallback(
    (index: number): void => {
      const track = queue[index];
      if (!track) return;
      setCurrentIndex(index);
      startTrack(track);
    },
    [queue, startTrack],
  );

  const queueMove = useCallback(
    (index: number, direction: -1 | 1): void => {
      const target = index + direction;
      if (index < 0 || target < 0 || index >= queue.length || target >= queue.length) return;
      const nextQueue = [...queue];
      [nextQueue[index], nextQueue[target]] = [nextQueue[target], nextQueue[index]];
      setQueue(nextQueue);
      if (currentIndex === index) setCurrentIndex(target);
      else if (currentIndex === target) setCurrentIndex(index);
    },
    [queue, currentIndex],
  );

  const queueRemove = useCallback(
    (index: number): void => {
      if (index < 0 || index >= queue.length) return;
      const nextQueue = queue.filter((_, i) => i !== index);
      setQueue(nextQueue);
      if (nextQueue.length === 0) {
        setCurrentIndex(-1);
        player.pause();
        startedRef.current = { id: '', at: 0, sawUnloaded: false };
        if (canUseBackgroundAudio) {
          try {
            player.clearLockScreenControls();
          } catch {
            // Sin controles que limpiar la app igual sigue.
          }
        }
        return;
      }
      if (index < currentIndex) {
        setCurrentIndex(currentIndex - 1);
      } else if (index === currentIndex) {
        const nextIndex = Math.min(index, nextQueue.length - 1);
        const wasPlaying = statusRef.current.playing;
        setCurrentIndex(nextIndex);
        startTrack(nextQueue[nextIndex]);
        // Quitar la actual no debe arrancar música si estaba en pausa.
        if (!wasPlaying) player.pause();
      }
    },
    [queue, currentIndex, player, startTrack],
  );

  const enqueue = useCallback(
    (track: Track): void => {
      if (queue.length === 0 || currentIndex < 0) {
        setQueue([track]);
        setCurrentIndex(0);
        startTrack(track);
        return;
      }
      setQueue((prev) => [...prev, track]);
    },
    [queue.length, currentIndex, startTrack],
  );

  const playNextInQueue = useCallback(
    (track: Track): void => {
      if (queue.length === 0 || currentIndex < 0) {
        setQueue([track]);
        setCurrentIndex(0);
        startTrack(track);
        return;
      }
      setQueue((prev) => [
        ...prev.slice(0, currentIndex + 1),
        track,
        ...prev.slice(currentIndex + 1),
      ]);
    },
    [queue.length, currentIndex, startTrack],
  );

  const playTrack = useCallback(
    (list: Track[], index: number): void => {
      const track = list[index];
      if (!track) return;
      setQueue(list);
      setCurrentIndex(index);
      startTrack(track);
    },
    [startTrack],
  );

  const next = useCallback(
    (auto = false): void => {
      if (queue.length === 0 || currentIndex < 0) return;
      if (auto && repeat === 'one') {
        player.seekTo(0).catch(() => undefined);
        player.play();
        return;
      }
      let nextIndex: number;
      if (shuffle && queue.length > 1) {
        do {
          nextIndex = Math.floor(Math.random() * queue.length);
        } while (nextIndex === currentIndex);
      } else {
        nextIndex = currentIndex + 1;
        if (nextIndex >= queue.length) {
          if (auto && repeat === 'off') return;
          nextIndex = 0;
        }
      }
      setCurrentIndex(nextIndex);
      startTrack(queue[nextIndex]);
    },
    [queue, currentIndex, repeat, shuffle, player, startTrack],
  );

  const previous = useCallback((): void => {
    if (queue.length === 0 || currentIndex < 0) return;
    if (statusRef.current.currentTime > 3) {
      player.seekTo(0).catch(() => undefined);
      return;
    }
    const prevIndex = currentIndex - 1 < 0 ? queue.length - 1 : currentIndex - 1;
    setCurrentIndex(prevIndex);
    startTrack(queue[prevIndex]);
  }, [queue, currentIndex, player, startTrack]);

  // Al volver a sonar lejos del final, la pista puede terminar
  // otra vez (repetir una / reproducir de nuevo): sin esto el
  // guard de fin bloqueaba el segundo fin de la misma canción.
  useEffect(() => {
    if (status.duration > 0 && status.currentTime < status.duration - 2) {
      finishedRef.current = null;
    }
  }, [status.currentTime, status.duration]);

  // Fin de pista -> siguiente según repetir/aleatorio.
  useEffect(() => {
    if (!status.didJustFinish || !current) return;
    if (finishedRef.current === current.id) return;
    finishedRef.current = current.id;
    if (sleepModeRef.current === 'endOfTrack') {
      // El temporizador gana sobre repetir/aleatorio: pausa y listo.
      player.pause();
      applySleep('off', null);
      return;
    }
    next(true);
  }, [status.didJustFinish, current, next, player, applySleep]);

  // status.error del reproductor (archivo dañado, permiso SAF
  // perdido, formato no soportado): antes solo se veía si
  // replace() lanzaba en JS y el resto quedaba en silencio.
  // Ahora se muestra con reintentar/siguiente (PlayerScreen,
  // MiniPlayer y karaoke). Se deriva del status: al volver a
  // sonar, expo-audio limpia status.error y el aviso se va solo.
  // Descartar guarda la clave pista+error para no re-mostrar el
  // mismo aviso; reintentar la limpia por si vuelve a fallar.
  const statusErrorKey =
    current && status.error ? `${current.id}:${status.error}` : null;
  const playerError =
    manualPlayerError ??
    (current && status.error && dismissedErrorKey !== statusErrorKey
      ? `No se pudo reproducir «${current.title}». ${status.error}`
      : null);

  const retryCurrent = useCallback((): void => {
    if (current) startTrack(current);
  }, [current, startTrack]);
  const dismissPlayerError = useCallback((): void => {
    setManualPlayerError(null);
    setDismissedErrorKey(statusErrorKey);
  }, [statusErrorKey]);

  const togglePlay = useCallback((): void => {
    if (!current) return;
    if (statusRef.current.playing) player.pause();
    // Con error activo, play() sobre la fuente rota no hace
    // nada: reintentar es volver a cargar la pista.
    else if (statusRef.current.error) startTrack(current);
    else player.play();
  }, [current, player, startTrack]);
  const nextManual = useCallback((): void => next(false), [next]);
  const seekTo = useCallback(
    (seconds: number): void => {
      player.seekTo(Math.max(0, seconds)).catch(() => undefined);
    },
    [player],
  );
  const toggleShuffle = useCallback((): void => setShuffle((v) => !v), []);
  const cycleRepeat = useCallback(
    (): void => setRepeat((v) => (v === 'off' ? 'all' : v === 'all' ? 'one' : 'off')),
    [],
  );

  const value = useMemo<AppState>(() => ({
    hydrated,
    settings,
    updateSettings,
    baseUrl,
    castBaseUrl: castUrl,
    serverOnline,
    refreshServer,
    collections,
    manifest,
    manifestRecovered,
    updateManifest,
    presentByFolder,
    deviceId,
    totalTracks,
    withLyrics,
    folderError,
    scanning,
    rescan,
    queue,
    currentIndex,
    current,
    shuffle,
    repeat,
    playerError,
    retryCurrent,
    dismissPlayerError,
    playStats,
    favorites,
    isFavorite,
    toggleFavorite,
    lyricsOffset,
    lyricsOffsetSource,
    lyricsOffsetEntry,
    setLyricsOffset,
    clearLyricsOffset,
    setSleepMinutes,
    setSleepEndOfTrack,
    cancelSleep,
    // Con aleatorio la siguiente no se sabe: no anunciar una falsa.
    nextInQueue:
      !shuffle && currentIndex >= 0 && queue.length > 1
        ? (queue[currentIndex + 1] ??
          (repeat === 'all' ? queue[0] : null))
        : null,
    queueJump,
    queueMove,
    queueRemove,
    enqueue,
    playNextInQueue,
    playTrack,
    togglePlay,
    next: nextManual,
    previous,
    seekTo,
    toggleShuffle,
    cycleRepeat,
  }), [
    hydrated, retryCurrent, dismissPlayerError,
    settings, updateSettings, baseUrl, castUrl, serverOnline, refreshServer,
    collections, manifest, manifestRecovered, updateManifest, presentByFolder,
    deviceId, totalTracks, withLyrics, folderError, scanning, rescan,
    queue, currentIndex, current, shuffle, repeat, playerError,
    playStats, favorites, isFavorite, toggleFavorite, lyricsOffset, lyricsOffsetSource, lyricsOffsetEntry, setLyricsOffset, clearLyricsOffset,
    setSleepMinutes, setSleepEndOfTrack, cancelSleep,
    queueJump, queueMove, queueRemove, enqueue, playNextInQueue,
    playTrack, togglePlay, nextManual, previous, seekTo,
    toggleShuffle, cycleRepeat,
  ]);

  const progress = useMemo<ProgressState>(
    () => ({
      playing: status.playing,
      currentTime: status.currentTime,
      duration: status.duration,
      sleepMode,
      sleepRemainingSec:
        sleepMode === 'minutes' && sleepEndsAt !== null
          ? Math.max(0, Math.ceil((sleepEndsAt - sleepNow) / 1000))
          : null,
      sleepMinutes,
    }),
    [status.playing, status.currentTime, status.duration, sleepMode, sleepEndsAt, sleepNow, sleepMinutes],
  );


  return (
    <AppContext.Provider value={value}>
      <ProgressContext.Provider value={progress}>{children}</ProgressContext.Provider>
    </AppContext.Provider>
  );
};
