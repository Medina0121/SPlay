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
import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
} from 'expo-audio';
import type { Collection, Settings, Track } from '../types';
import { loadSettings, saveSettings, serverBaseUrl } from '../services/settings';
import { readLyrics, scanLibrary } from '../services/library';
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
import { loadPlayStats, savePlayStats, type PlayStats } from '../services/stats';
import { loadFavorites, saveFavorites } from '../services/favorites';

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
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  baseUrl: string;
  serverOnline: boolean | null;
  refreshServer: () => Promise<void>;
  collections: Collection[];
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
};
const ProgressContext = createContext<ProgressState>({
  playing: false,
  currentTime: 0,
  duration: 0,
  sleepMode: 'off',
  sleepRemainingSec: null,
});
export const useProgress = (): ProgressState => useContext(ProgressContext);

export const useApp = (): AppState => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp fuera de AppProvider');
  return ctx;
};

export const AppProvider = ({ children }: { children: React.ReactNode }): React.JSX.Element => {
  const [settings, setSettings] = useState<Settings>({
    serverHost: '127.0.0.1',
    serverPort: '3000',
    musicDirUri: null,
  });
  const [serverOnline, setServerOnline] = useState<boolean | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [totalTracks, setTotalTracks] = useState(0);
  const [withLyrics, setWithLyrics] = useState(0);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [queue, setQueue] = useState<Track[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [playStats, setPlayStats] = useState<PlayStats>({});
  const [favorites, setFavorites] = useState<string[]>([]);
  const [lyricsOffsets, setLyricsOffsets] = useState<LyricsOffsets>({});
  const [sleepMode, setSleepMode] = useState<SleepMode>('off');
  const [sleepEndsAt, setSleepEndsAt] = useState<number | null>(null);
  const [sleepNow, setSleepNow] = useState(() => Date.now());
  const sleepModeRef = useRef<SleepMode>('off');
  const lastCountedRef = useRef<{ id: string; at: number }>({ id: '', at: 0 });
  const finishedRef = useRef<string | null>(null);
  const statusRef = useRef({ playing: false, currentTime: 0 });

  const player = useAudioPlayer(null, { updateInterval: 500 });
  const status = useAudioPlayerStatus(player);
  useEffect(() => {
    statusRef.current = { playing: status.playing, currentTime: status.currentTime };
  }, [status.playing, status.currentTime]);
  const current = currentIndex >= 0 ? (queue[currentIndex] ?? null) : null;
  const baseUrl = useMemo(() => serverBaseUrl(settings), [settings]);

  const scannedForRef = useRef<string | null | undefined>(undefined);
  const rescan = useCallback(async (force = false): Promise<void> => {
    // Al arrancar, settings pasa de null a la carpeta guardada y el
    // efecto disparaba dos escaneos SAF seguidos. Sin force, cada
    // carpeta se escanea una vez; el boton y Descargas fuerzan.
    if (!force && scannedForRef.current === settings.musicDirUri) return;
    scannedForRef.current = settings.musicDirUri;
    const timer = setTimeout(() => setScanning(true), 0);
    try {
      const result = await scanLibrary(settings.musicDirUri);
      setCollections(result.collections);
      setTotalTracks(result.totalTracks);
      setWithLyrics(result.withLyrics);
      setFolderError(result.folderError);
    } finally {
      clearTimeout(timer);
      setScanning(false);
    }
    // El indicador se enciende tras el primer tick para no bloquear
    // el render inicial del escaneo.
  }, [settings.musicDirUri]);

  const refreshServer = useCallback(async (): Promise<void> => {
    setServerOnline(await checkServer(baseUrl));
  }, [baseUrl]);

  useEffect(() => {
    let alive = true;
    loadPlayStats().then((loaded) => { if (alive) setPlayStats(loaded); }).catch(() => undefined);
    loadFavorites().then((loaded) => { if (alive) setFavorites(loaded); }).catch(() => undefined);
    loadLyricsOffsets().then((loaded) => { if (alive) setLyricsOffsets(loaded); }).catch(() => undefined);
    loadSettings().then((loaded) => {
      if (alive) setSettings(loaded);
    }).catch(() => undefined);
    // Ver canUseBackgroundAudio: en Expo Go/dev pedir fondo
    // arranca un servicio que no puede enlazarse y sale el
    // Console Error "Failed to start the expo-audio playback
    // service". Solo en build de producción propio.
    setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: canUseBackgroundAudio,
      interruptionMode: 'doNotMix',
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      rescan().catch(() => undefined);
      refreshServer().catch(() => undefined);
    }, 0);
    return () => clearTimeout(timer);
  }, [rescan, refreshServer]);

  const updateSettings = useCallback((patch: Partial<Settings>): void => {
    setSettings((prev) => {
      const nextSettings = { ...prev, ...patch };
      saveSettings(nextSettings).catch(() => undefined);
      return nextSettings;
    });
  }, []);

  const startTrack = useCallback(
    (track: Track): void => {
      setPlayerError(null);
      finishedRef.current = null;
      try {
        player.replace({ uri: track.uri });
        // Ver canUseBackgroundAudio: fuera de build de
        // producción propio, intentarlo genera el error nativo
        // "Failed to activate lock screen controls", que no se
        // puede capturar en JS.
        if (canUseBackgroundAudio) {
          try {
            player.setActiveForLockScreen(true, {
              title: track.title,
              artist: track.artist,
              albumTitle: track.collection,
            });
            getCoverUri(track).then((artworkUrl) => {
              if (artworkUrl) {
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
        const now = Date.now();
        if (lastCountedRef.current.id !== track.id || now - lastCountedRef.current.at > 30000) {
          lastCountedRef.current = { id: track.id, at: now };
          setPlayStats((prev) => {
            const nextStats = {
              ...prev,
              [track.id]: { count: (prev[track.id]?.count ?? 0) + 1, lastAt: now },
            };
            savePlayStats(nextStats).catch(() => undefined);
            return nextStats;
          });
        }
      } catch {
        setPlayerError(`No se pudo reproducir "${track.title}". El archivo puede estar dañado o sin permiso.`);
      }
    },
    [player],
  );


  const applySleep = useCallback((mode: SleepMode, endsAt: number | null): void => {
    sleepModeRef.current = mode;
    setSleepMode(mode);
    setSleepEndsAt(endsAt);
    setSleepNow(Date.now());
  }, []);

  const cancelSleep = useCallback((): void => applySleep('off', null), [applySleep]);
  const setSleepMinutes = useCallback(
    (minutes: number): void => applySleep('minutes', Date.now() + minutes * 60000),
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
    setFavorites((prev) => {
      const nextFavorites = prev.includes(trackId)
        ? prev.filter((id) => id !== trackId)
        : [trackId, ...prev];
      saveFavorites(nextFavorites).catch(() => undefined);
      return nextFavorites;
    });
  }, []);

  const lyricsOffset = useCallback(
    (trackId: string): number => lyricsOffsets[trackId]?.seconds ?? 0,
    [lyricsOffsets],
  );
  const lyricsOffsetSource = useCallback(
    (trackId: string): LyricsOffsetSource | null =>
      lyricsOffsets[trackId]?.source ?? null,
    [lyricsOffsets],
  );
  const autoSyncTriedRef = useRef<Set<string>>(new Set());
  const lyricsOffsetEntry = useCallback(
    (trackId: string): LyricsOffsetEntry | null => lyricsOffsets[trackId] ?? null,
    [lyricsOffsets],
  );
  // Ajuste manual: gana siempre sobre el automático.
  const setLyricsOffset = useCallback((trackId: string, seconds: number): void => {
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
  }, []);
  // Restablecer: borra la entrada (manual o auto) y dispara
  // una revisión automática nueva de esa canción. Así Arturo
  // puede soltar su ajuste manual y ver actuar la automática.
  const [autoSyncNonce, setAutoSyncNonce] = useState(0);
  const clearLyricsOffset = useCallback((trackId: string): void => {
    autoSyncTriedRef.current.delete(trackId);
    setLyricsOffsets((prev) => {
      if (!(trackId in prev)) return prev;
      const nextOffsets = { ...prev };
      delete nextOffsets[trackId];
      saveLyricsOffsets(nextOffsets).catch(() => undefined);
      return nextOffsets;
    });
    setAutoSyncNonce((n) => n + 1);
  }, []);

  // Auto-sincronía: una vez por canción, en segundo plano, al
  // reproducirla con duración conocida. Solo aplica con
  // evidencia fuerte de LRCLIB (ver autoSyncCore); si no, queda
  // registrada la revisión y no se vuelve a consultar en un mes.
  const offsetsRef = useRef<LyricsOffsets>({});
  useEffect(() => { offsetsRef.current = lyricsOffsets; }, [lyricsOffsets]);
  const currentId = current?.id;
  const durationKnown = status.duration > 0 ? Math.round(status.duration) : 0;
  useEffect(() => {
    if (!current || !current.lyricsUri || durationKnown <= 0) return;
    const entry = offsetsRef.current[current.id];
    if (entry?.source === 'manual') return;
    if (entry && Date.now() - entry.checkedAt < AUTO_RECHECK_MS) return;
    if (autoSyncTriedRef.current.has(current.id)) return;
    autoSyncTriedRef.current.add(current.id);
    let alive = true;
    const track = current;
    readLyrics(track)
      .then(async (content) => {
        if (!content) return null;
        const lines = parseLrc(content);
        if (lines.length < 8) return null;
        return detectAutoOffset(track, lines, durationKnown);
      })
      .then((result) => {
        if (!alive || !result || !result.conclusive) return;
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
    return () => { alive = false; };
    // Solo al cambiar de canción o conocerse su duración.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, durationKnown, autoSyncNonce]);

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

  const togglePlay = useCallback((): void => {
    if (!current) return;
    if (statusRef.current.playing) player.pause();
    else player.play();
  }, [current, player]);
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
    settings,
    updateSettings,
    baseUrl,
    serverOnline,
    refreshServer,
    collections,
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
    settings, updateSettings, baseUrl, serverOnline, refreshServer,
    collections, totalTracks, withLyrics, folderError, scanning, rescan,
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
    }),
    [status.playing, status.currentTime, status.duration, sleepMode, sleepEndsAt, sleepNow],
  );


  return (
    <AppContext.Provider value={value}>
      <ProgressContext.Provider value={progress}>{children}</ProgressContext.Provider>
    </AppContext.Provider>
  );
};
