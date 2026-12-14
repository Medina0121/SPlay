// Reproductor completo: fondo degradado vivo derivado de la
// portada real, controles, progreso y letra estilo Spotify
// (tarjeta chica en vivo que se expande al tocarla).
// El tick de progreso (2/s) vive en subcomponentes chicos: la
// pantalla en sí no se re-renderiza mientras suena la música y
// las líneas de letra solo re-renderizan la activa.

import React, { memo, useCallback, useEffect, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, pct, sizes } from '../theme';
import type { LyricLine, Track } from '../types';
import { useApp, useBackHandler, useProgress } from '../state/AppProvider';
import { useLyrics } from '../state/useLyrics';
import { activeLineIndex, formatTime } from '../services/lrc';
import { getCoverPalette } from '../services/palette';
import { shareLyricLine } from '../services/share';
import { QueuePanel } from '../components/QueuePanel';
import { LyricsSyncControl } from '../components/LyricsSync';
import { SleepTimerControl } from '../components/SleepTimer';
import {
  accentFill,
  Cover,
  FocusPressable,
  LyricsPreview,
  LyricsView,
  PlayerErrorBanner,
} from '../components/ui';

// Degradado de fondo que se mueve lento y con rumbo variable:
// dos capas que se cruzan y derivan, sin marear ni gastar batería.
// Se pausa en pausa y cuando la app no está en primer plano:
// un fondo "vivo" animando sobre música pausada solo gasta GPU.
const LivingBackgroundInner = memo(({
  palette,
  playing,
}: {
  palette: readonly [string, string, string];
  playing: boolean;
}): React.JSX.Element => {
  const [drift] = useState(() => new Animated.Value(0));
  const [fade] = useState(() => new Animated.Value(0));

  useEffect(() => {
    fade.setValue(0);
    Animated.timing(fade, {
      toValue: 1,
      duration: 900,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [palette, fade]);

  useEffect(() => {
    let animation: Animated.CompositeAnimation | null = null;
    let alive = true;
    const run = (): void => {
      if (!alive || !playing || AppState.currentState !== 'active') return;
      const to = Math.random();
      animation = Animated.timing(drift, {
        toValue: to,
        duration: 9000 + Math.random() * 7000,
        easing: Easing.inOut(Easing.sin),
        useNativeDriver: true,
      });
      animation.start(({ finished }) => {
        if (finished) run();
      });
    };
    run();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
      else animation?.stop();
    });
    return () => {
      alive = false;
      animation?.stop();
      sub.remove();
    };
  }, [drift, playing]);

  const translateX = drift.interpolate({ inputRange: [0, 1], outputRange: [-46, 46] });
  const translateY = drift.interpolate({ inputRange: [0, 1], outputRange: [30, -38] });
  const scale = drift.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1.18, 1.3, 1.18] });

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient
        colors={[palette[1], colors.bg]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Animated.View
        style={[
          styles.glow,
          { opacity: fade, transform: [{ translateX }, { translateY }, { scale }] },
        ]}
      >
        <LinearGradient
          colors={[palette[0], 'transparent']}
          start={{ x: 0.15, y: 0 }}
          end={{ x: 0.9, y: 0.85 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      <LinearGradient
        colors={['transparent', colors.bg]}
        start={{ x: 0, y: 0.45 }}
        end={{ x: 0, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
});
LivingBackgroundInner.displayName = 'LivingBackgroundInner';

// Solo este envoltorio escucha el tick; el fondo en sí solo se
// re-renderiza si cambia la paleta o play/pausa.
const LivingBackground = memo(({
  palette,
}: {
  palette: readonly [string, string, string];
}): React.JSX.Element => {
  const { playing } = useProgress();
  return <LivingBackgroundInner palette={palette} playing={playing} />;
});
LivingBackground.displayName = 'LivingBackground';

// Barra de progreso + tiempos: único dueño del tick en esta zona.
const ProgressSection = memo(({
  onSeek,
}: {
  onSeek: (seconds: number) => void;
}): React.JSX.Element => {
  const { currentTime, duration } = useProgress();
  const [barWidth, setBarWidth] = useState(0);
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const seekBy = useCallback(
    (delta: number): void => {
      onSeek(Math.min(Math.max(0, currentTime + delta), duration || currentTime + delta));
    },
    [currentTime, duration, onSeek],
  );
  return (
    <>
      <Pressable
        style={styles.progressTouch}
        onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}
        onPress={(e) => {
          if (barWidth > 0 && duration > 0) {
            onSeek((e.nativeEvent.locationX / barWidth) * duration);
          }
        }}
        accessibilityRole="adjustable"
        accessibilityLabel="Barra de progreso"
        accessibilityValue={{
          min: 0,
          max: Math.round(duration),
          now: Math.round(currentTime),
          text: `${formatTime(currentTime)} de ${formatTime(duration)}`,
        }}
        accessibilityActions={[
          { name: 'increment', label: 'Adelantar 10 segundos' },
          { name: 'decrement', label: 'Retroceder 10 segundos' },
        ]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'increment') seekBy(10);
          else if (e.nativeEvent.actionName === 'decrement') seekBy(-10);
        }}
      >
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: pct(progress) }]} />
        </View>
      </Pressable>
      <View style={styles.times}>
        <Text style={styles.time}>{formatTime(currentTime)}</Text>
        <Text style={styles.time}>{formatTime(duration)}</Text>
      </View>
    </>
  );
});
ProgressSection.displayName = 'ProgressSection';

const PlayPauseButton = memo(({
  onToggle,
}: {
  onToggle: () => void;
}): React.JSX.Element => {
  const { playing } = useProgress();
  return (
    <FocusPressable
      style={styles.playBtn}
      onPress={onToggle}
      hasTVPreferredFocus={isTV}
      accessibilityLabel={playing ? 'Pausar' : 'Reproducir'}
      accessibilityState={{ selected: playing }}
    >
      <Ionicons name={playing ? 'pause' : 'play'} size={38} color={colors.text} />
    </FocusPressable>
  );
});
PlayPauseButton.displayName = 'PlayPauseButton';

const SleepButton = memo(({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}): React.JSX.Element => {
  const { sleepMode, sleepRemainingSec } = useProgress();
  const active = sleepMode !== 'off';
  return (
    <FocusPressable
      style={[styles.smallBtn, active && styles.smallBtnActive]}
      onPress={onToggle}
      accessibilityLabel={
        active ? 'Temporizador de sueño activado' : 'Temporizador de sueño desactivado'
      }
      accessibilityState={{ selected: active, expanded: open }}
    >
      <Ionicons name="moon" size={15} color={active ? colors.cyan : colors.muted} />
      <Text style={[styles.smallBtnText, active && styles.smallBtnTextActive]}>
        {sleepMode === 'minutes' && sleepRemainingSec !== null
          ? `Sueño ${Math.floor(sleepRemainingSec / 60)}:${String(sleepRemainingSec % 60).padStart(2, '0')}`
          : sleepMode === 'endOfTrack'
            ? 'Sueño: fin'
            : 'Sueño'}
      </Text>
    </FocusPressable>
  );
});
SleepButton.displayName = 'SleepButton';

type LyricsSharedProps = {
  lines: LyricLine[];
  offset: number;
  current: Track;
  onSeekLine: (seconds: number) => void;
  onShareLine: (text: string) => void;
};

// Letra expandida: escucha el tick y pasa callbacks estables a
// LyricsView para que solo la línea activa se re-renderice.
const ExpandedLyrics = memo(({
  lines,
  offset,
  current,
  onSeekLine,
  onShareLine,
  syncStatusText,
  syncOpen,
  onToggleSync,
  onCollapse,
}: LyricsSharedProps & {
  syncStatusText: string;
  syncOpen: boolean;
  onToggleSync: () => void;
  onCollapse: () => void;
}): React.JSX.Element => {
  const { currentTime, duration, playing } = useProgress();
  const lyricsTime = currentTime + offset;
  const activeLine = lines[activeLineIndex(lines, lyricsTime)];
  const shareActiveLine = useCallback((): void => {
    if (activeLine) shareLyricLine(activeLine.text, current).catch(() => undefined);
  }, [activeLine, current]);
  return (
    <View style={styles.lyricsBox}>
      <View style={styles.lyricsHead}>
        <Text style={styles.lyricsHeadTitle}>Letra</Text>
        {activeLine ? (
          <FocusPressable
            style={styles.lyricsClose}
            onPress={shareActiveLine}
            accessibilityLabel="Compartir la línea actual"
          >
            <Ionicons name="share-outline" size={16} color={colors.cyan} />
            <Text style={styles.lyricsCloseText}>Compartir línea</Text>
          </FocusPressable>
        ) : null}
        <FocusPressable
          style={styles.lyricsClose}
          onPress={onToggleSync}
          accessibilityLabel="Ajuste manual de sincronía de la letra"
          accessibilityState={{ expanded: syncOpen }}
        >
          <Ionicons name="timer-outline" size={16} color={colors.cyan} />
          <Text style={styles.lyricsCloseText}>Ajustar</Text>
        </FocusPressable>
        <FocusPressable
          style={styles.lyricsClose}
          onPress={onCollapse}
          accessibilityLabel="Volver a la portada"
        >
          <Ionicons name="contract-outline" size={16} color={colors.cyan} />
          <Text style={styles.lyricsCloseText}>Portada</Text>
        </FocusPressable>
      </View>
      <Text style={styles.syncStatus}>{syncStatusText}</Text>
      <LyricsView
        lines={lines}
        currentTime={lyricsTime}
        duration={duration}
        playing={playing}
        onSeekLine={onSeekLine}
        onShareLine={onShareLine}
      />
      {syncOpen ? <LyricsSyncControl lines={lines} /> : null}
    </View>
  );
});
ExpandedLyrics.displayName = 'ExpandedLyrics';

const PreviewLyrics = memo(({
  lines,
  offset,
  onExpand,
}: {
  lines: LyricLine[];
  offset: number;
  onExpand: () => void;
}): React.JSX.Element => {
  const { currentTime } = useProgress();
  return (
    <View style={styles.previewWrap}>
      <LyricsPreview lines={lines} currentTime={currentTime + offset} onExpand={onExpand} />
    </View>
  );
});
PreviewLyrics.displayName = 'PreviewLyrics';

export const PlayerScreen = ({
  onClose,
  onKaraoke,
}: {
  onClose: () => void;
  onKaraoke: () => void;
}): React.JSX.Element => {
  const app = useApp();
  const [lyricsFor, setLyricsFor] = useState<string | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [sleepOpen, setSleepOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [palette, setPalette] = useState<readonly [string, string, string]>([
    '#3B0A24',
    '#160A2E',
    colors.bg,
  ]);
  const lines = useLyrics(app.current);
  const { current, seekTo } = app;
  const showLyrics = lyricsFor !== null && lyricsFor === current?.id;
  const setShowLyrics = useCallback(
    (show: boolean): void => setLyricsFor(show ? (current?.id ?? null) : null),
    [current?.id],
  );
  const expandLyrics = useCallback((): void => setShowLyrics(true), [setShowLyrics]);
  const collapseLyrics = useCallback((): void => setShowLyrics(false), [setShowLyrics]);
  const toggleSync = useCallback((): void => setSyncOpen((v) => !v), []);
  const toggleSleep = useCallback((): void => setSleepOpen((v) => !v), []);
  const openQueue = useCallback((): void => setQueueOpen(true), []);
  const closeQueue = useCallback((): void => setQueueOpen(false), []);
  const onNext = useCallback((): void => app.next(), [app]);

  // Tiempo efectivo de letra: ajuste por canción guardado en el
  // cliente (ver lyricsOffset.ts para el signo).
  const offset = current ? app.lyricsOffset(current.id) : 0;
  // Callbacks estables para LyricsView: sin esto cada tick
  // re-renderizaba todas las líneas (memo derrotado por closures).
  const seekLine = useCallback(
    (lineTime: number): void => seekTo(lineTime - offset),
    [seekTo, offset],
  );
  const shareLine = useCallback(
    (text: string): void => {
      if (current) shareLyricLine(text, current).catch(() => undefined);
    },
    [current],
  );
  const currentId = current?.id;
  const { toggleFavorite } = app;
  const onToggleFavorite = useCallback((): void => {
    if (currentId) toggleFavorite(currentId);
  }, [currentId, toggleFavorite]);

  useEffect(() => {
    let alive = true;
    if (current) {
      getCoverPalette(current).then((found) => {
        if (alive) setPalette(found.colors);
      }).catch(() => undefined);
    }
    return () => {
      alive = false;
    };
  }, [current]);

  // Atrás por capas: cola > sincronía > sueño > letra expandida >
  // cerrar reproductor (lo último lo hace App.tsx si esto no
  // consume el atrás).
  useBackHandler(() => {
    if (queueOpen) {
      setQueueOpen(false);
      return true;
    }
    if (syncOpen) {
      setSyncOpen(false);
      return true;
    }
    if (sleepOpen) {
      setSleepOpen(false);
      return true;
    }
    if (showLyrics) {
      setShowLyrics(false);
      return true;
    }
    return false;
  });

  if (!current) {
    return (
      <View style={styles.root}>
        <Text style={styles.empty}>No hay canción en reproducción.</Text>
        <FocusPressable
          style={styles.closeBtn}
          onPress={onClose}
          hasTVPreferredFocus={isTV}
          accessibilityLabel="Cerrar reproductor"
        >
          <Text style={styles.closeText}>Cerrar</Text>
        </FocusPressable>
      </View>
    );
  }

  const syncEntry = app.lyricsOffsetEntry(current.id);
  const syncStatusText =
    syncEntry?.status === 'applied'
      ? `Sincronía automática aplicada (${offset > 0 ? '+' : '−'}${Math.abs(offset).toFixed(1)} s)`
      : syncEntry?.status === 'aligned'
        ? 'Sincronía revisada: sin desfase'
        : syncEntry?.status === 'none'
          ? 'Sincronía revisada: sin versión comparable'
          : syncEntry?.status === 'manual'
            ? `Ajuste manual (${offset > 0 ? '+' : offset < 0 ? '−' : ''}${Math.abs(offset).toFixed(1)} s)`
            : 'Sincronía automática: pendiente de revisión';
  const favorite = app.isFavorite(current.id);

  return (
    <View style={styles.root}>
      <LivingBackground palette={palette} />
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        focusable={!isTV}
      >
        <View style={styles.topRow}>
          <FocusPressable style={styles.iconBtn} onPress={onClose} accessibilityLabel="Cerrar reproductor">
            <Ionicons name="chevron-down" size={28} color={colors.text} />
          </FocusPressable>
          <Text style={styles.collection} numberOfLines={1}>
            {current.collection}
          </Text>
          <FocusPressable style={styles.iconBtn} onPress={onKaraoke} accessibilityLabel="Abrir karaoke">
            <Ionicons name="mic" size={24} color={colors.accent} />
          </FocusPressable>
        </View>

        {showLyrics ? (
          <ExpandedLyrics
            lines={lines}
            offset={offset}
            current={current}
            onSeekLine={seekLine}
            onShareLine={shareLine}
            syncStatusText={syncStatusText}
            syncOpen={syncOpen}
            onToggleSync={toggleSync}
            onCollapse={collapseLyrics}
          />
        ) : (
          <View style={styles.coverBox}>
            <Cover track={current} size={isTV ? 320 : 252} />
          </View>
        )}

        <Text style={styles.title} numberOfLines={2}>
          {current.title}
        </Text>
        <Text style={styles.artist} numberOfLines={1}>
          {current.artist}
        </Text>
        {app.lyricsOffsetSource(current.id) === 'auto' && offset !== 0 ? (
          <Text style={styles.autoSyncBadge}>Sincronía automática</Text>
        ) : null}
        {app.playerError ? (
          <PlayerErrorBanner
            error={app.playerError}
            onRetry={app.retryCurrent}
            onNext={onNext}
            onDismiss={app.dismissPlayerError}
          />
        ) : null}

        <ProgressSection onSeek={seekTo} />

        <View style={styles.controls}>
          <FocusPressable
            style={[styles.iconBtn, app.shuffle && styles.iconBtnActive]}
            onPress={app.toggleShuffle}
            accessibilityLabel={app.shuffle ? 'Aleatorio activado' : 'Aleatorio desactivado'}
            accessibilityState={{ selected: app.shuffle }}
          >
            <Ionicons name="shuffle" size={24} color={app.shuffle ? colors.cyan : colors.muted} />
            {app.shuffle ? <View style={styles.activeDot} /> : null}
          </FocusPressable>
          <FocusPressable style={styles.iconBtn} onPress={app.previous} accessibilityLabel="Anterior">
            <Ionicons name="play-skip-back" size={32} color={colors.text} />
          </FocusPressable>
          <PlayPauseButton onToggle={app.togglePlay} />
          <FocusPressable style={styles.iconBtn} onPress={onNext} accessibilityLabel="Siguiente">
            <Ionicons name="play-skip-forward" size={32} color={colors.text} />
          </FocusPressable>
          <FocusPressable
            style={[styles.iconBtn, app.repeat !== 'off' && styles.iconBtnActive]}
            onPress={app.cycleRepeat}
            accessibilityLabel={`Repetir: ${app.repeat === 'off' ? 'no' : app.repeat === 'all' ? 'todo' : 'una'}`}
            accessibilityState={{ selected: app.repeat !== 'off' }}
          >
            <Ionicons
              name={app.repeat === 'one' ? 'repeat' : 'repeat-outline'}
              size={24}
              color={app.repeat === 'off' ? colors.muted : colors.cyan}
            />
            {app.repeat === 'one' ? <Text style={styles.repeatOne}>1</Text> : null}
            {app.repeat === 'all' ? <View style={styles.activeDot} /> : null}
          </FocusPressable>
        </View>

        <View style={styles.seekRow}>
          <FocusPressable
            style={[styles.smallBtn, favorite && styles.smallBtnActive]}
            onPress={onToggleFavorite}
            accessibilityLabel={favorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}
            accessibilityState={{ selected: favorite }}
          >
            <Ionicons
              name={favorite ? 'heart' : 'heart-outline'}
              size={16}
              color={favorite ? colors.accent : colors.muted}
            />
            <Text style={[styles.smallBtnText, favorite && styles.smallBtnTextActive]}>
              Favorito
            </Text>
          </FocusPressable>
          <FocusPressable
            style={styles.smallBtn}
            onPress={openQueue}
            accessibilityLabel="Ver y editar la cola"
            accessibilityState={{ expanded: queueOpen }}
          >
            <Ionicons name="list" size={16} color={colors.cyan} />
            <Text style={styles.smallBtnText}>Cola ({app.queue.length})</Text>
          </FocusPressable>
          <SleepButton open={sleepOpen} onToggle={toggleSleep} />
          <FocusPressable style={styles.smallBtn} onPress={onKaraoke} accessibilityLabel="Cantar en karaoke">
            <Ionicons name="mic" size={15} color={colors.accent} />
            <Text style={styles.smallBtnText}>Karaoke</Text>
          </FocusPressable>
        </View>
        {sleepOpen ? (
          <View style={styles.sleepWrap}>
            <SleepTimerControl />
          </View>
        ) : null}

        <QueuePanel visible={queueOpen} onClose={closeQueue} />
        {!showLyrics ? (
          <PreviewLyrics lines={lines} offset={offset} onExpand={expandLyrics} />
        ) : null}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  glow: {
    position: 'absolute',
    left: -80,
    right: -80,
    top: -120,
    height: 560,
    borderRadius: 320,
    overflow: 'hidden',
  },
  scroll: { paddingHorizontal: 22, paddingTop: isTV ? 30 : 16, paddingBottom: 28 },
  empty: { color: colors.muted, textAlign: 'center', marginTop: 80, fontSize: sizes.bodyFont },
  closeBtn: {
    alignSelf: 'center',
    marginTop: 16,
    minHeight: sizes.touchMin,
    minWidth: 96,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 999,
  },
  closeText: { color: colors.cyan, fontWeight: '700' },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  collection: { color: colors.muted, fontSize: sizes.smallFont, fontWeight: '700', textTransform: 'uppercase', flex: 1, textAlign: 'center' },
  coverBox: { alignItems: 'center', paddingVertical: isTV ? 30 : 20 },
  lyricsBox: { height: isTV ? 448 : 368, marginVertical: 10 },
  lyricsHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 4,
  },
  lyricsHeadTitle: { color: colors.text, fontWeight: '800', fontSize: sizes.bodyFont },
  syncStatus: {
    color: colors.muted,
    fontSize: sizes.smallFont,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  lyricsClose: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: sizes.touchMin,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.surface,
  },
  lyricsCloseText: { color: colors.cyan, fontWeight: '700', fontSize: sizes.smallFont },
  title: { color: colors.text, fontSize: sizes.titleFont, fontWeight: '900', textAlign: 'center' },
  artist: { color: colors.muted, fontSize: sizes.bodyFont, textAlign: 'center', marginTop: 4 },
  autoSyncBadge: { color: colors.cyan, textAlign: 'center', marginTop: 6, fontSize: sizes.smallFont, fontWeight: '700' },
  // Área táctil >=44dp aunque la pista visual sea de 5dp.
  progressTouch: { paddingVertical: 20, marginTop: 8, justifyContent: 'center' },
  progressTrack: { height: 5, borderRadius: 3, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
  progressFill: { height: 5, backgroundColor: colors.cyan },
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { color: colors.muted, fontSize: sizes.smallFont },
  seekRow: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 10, marginTop: 14 },
  smallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: sizes.touchMin,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(20,20,31,0.72)',
  },
  // Estado activo no solo por color: borde + texto pesado/subrayado.
  smallBtnActive: { borderColor: colors.cyan },
  smallBtnText: { color: colors.muted, fontWeight: '700', fontSize: sizes.smallFont },
  smallBtnTextActive: { color: colors.text, fontWeight: '900', textDecorationLine: 'underline' },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: isTV ? 26 : 16,
    marginTop: 10,
  },
  iconBtn: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
  },
  iconBtnActive: { backgroundColor: colors.surfaceHigh },
  activeDot: {
    position: 'absolute',
    bottom: 3,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.cyan,
  },
  playBtn: {
    width: isTV ? 88 : 74,
    height: isTV ? 88 : 74,
    borderRadius: 999,
    // Blanco sobre accentFill pasa AA (4.9:1); sobre el acento no.
    backgroundColor: accentFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  repeatOne: { position: 'absolute', right: 2, top: 0, color: colors.cyan, fontSize: 11, fontWeight: '900' },
  previewWrap: { marginTop: 18 },
  sleepWrap: { marginTop: 14 },
});
