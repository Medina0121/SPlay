// Reproductor completo: fondo degradado vivo derivado de la
// portada real, controles, progreso y letra estilo Spotify
// (tarjeta chica en vivo que se expande al tocarla).

import React, { memo, useEffect, useState } from 'react';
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
import { useApp, useProgress } from '../state/AppProvider';
import { useLyrics } from '../state/useLyrics';
import { activeLineIndex, formatTime } from '../services/lrc';
import { getCoverPalette } from '../services/palette';
import { shareLyricLine } from '../services/share';
import { QueuePanel } from '../components/QueuePanel';
import { LyricsSyncControl } from '../components/LyricsSync';
import { SleepTimerControl } from '../components/SleepTimer';
import { Cover, FocusPressable, LyricsPreview, LyricsView } from '../components/ui';

// Degradado de fondo que se mueve lento y con rumbo variable:
// dos capas que se cruzan y derivan, sin marear ni gastar batería.
// Se pausa cuando la app no está en primer plano.
const LivingBackground = memo(({
  palette,
}: {
  palette: readonly [string, string, string];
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
      if (!alive || AppState.currentState !== 'active') return;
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
  }, [drift]);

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
LivingBackground.displayName = 'LivingBackground';

export const PlayerScreen = ({
  onClose,
  onKaraoke,
}: {
  onClose: () => void;
  onKaraoke: () => void;
}): React.JSX.Element => {
  const app = useApp();
  const progressState = useProgress();
  const [lyricsFor, setLyricsFor] = useState<string | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [sleepOpen, setSleepOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [barWidth, setBarWidth] = useState(0);
  const [palette, setPalette] = useState<readonly [string, string, string]>([
    '#3B0A24',
    '#160A2E',
    colors.bg,
  ]);
  const lines = useLyrics(app.current);
  const { current } = app;
  const showLyrics = lyricsFor !== null && lyricsFor === current?.id;
  const setShowLyrics = (show: boolean): void => setLyricsFor(show ? (current?.id ?? null) : null);

  useEffect(() => {
    let alive = true;
    if (current) {
      getCoverPalette(current).then((found) => {
        if (alive) setPalette(found.colors);
      });
    }
    return () => {
      alive = false;
    };
  }, [current]);

  if (!current) {
    return (
      <View style={styles.root}>
        <Text style={styles.empty}>No hay canción en reproducción.</Text>
        <FocusPressable style={styles.closeBtn} onPress={onClose}>
          <Text style={styles.closeText}>Cerrar</Text>
        </FocusPressable>
      </View>
    );
  }

  const progress = progressState.duration > 0 ? Math.min(100, (progressState.currentTime / progressState.duration) * 100) : 0;
  // Tiempo efectivo de letra: ajuste por canción guardado en el
  // cliente (ver lyricsOffset.ts para el signo).
  const offset = app.lyricsOffset(current.id);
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
  const lyricsTime = progressState.currentTime + offset;
  const activeLine = lines[activeLineIndex(lines, lyricsTime)];
  const shareActiveLine = (): void => {
    if (activeLine) shareLyricLine(activeLine.text, current).catch(() => undefined);
  };

  return (
    <View style={styles.root}>
      <LivingBackground palette={palette} />
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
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
                onPress={() => setSyncOpen((v) => !v)}
                accessibilityLabel="Ajuste manual de sincronía de la letra"
              >
                <Ionicons name="timer-outline" size={16} color={colors.cyan} />
                <Text style={styles.lyricsCloseText}>Ajustar</Text>
              </FocusPressable>
              <FocusPressable
                style={styles.lyricsClose}
                onPress={() => setShowLyrics(false)}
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
              duration={progressState.duration}
              playing={progressState.playing}
              onSeekLine={(lineTime) => app.seekTo(lineTime - offset)}
              onShareLine={(text) => shareLyricLine(text, current).catch(() => undefined)}
            />
            {syncOpen ? <LyricsSyncControl lines={lines} /> : null}
          </View>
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
        {app.playerError ? <Text style={styles.error}>{app.playerError}</Text> : null}

        <Pressable
          style={styles.progressTouch}
          onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}
          onPress={(e) => {
            if (barWidth > 0 && progressState.duration > 0) {
              app.seekTo((e.nativeEvent.locationX / barWidth) * progressState.duration);
            }
          }}
          accessibilityLabel="Barra de progreso"
        >
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: pct(progress) }]} />
          </View>
        </Pressable>
        <View style={styles.times}>
          <Text style={styles.time}>{formatTime(progressState.currentTime)}</Text>
          <Text style={styles.time}>{formatTime(progressState.duration)}</Text>
        </View>

        <View style={styles.controls}>
          <FocusPressable
            style={styles.iconBtn}
            onPress={app.toggleShuffle}
            accessibilityLabel={app.shuffle ? 'Aleatorio activado' : 'Aleatorio desactivado'}
          >
            <Ionicons name="shuffle" size={24} color={app.shuffle ? colors.cyan : colors.muted} />
          </FocusPressable>
          <FocusPressable style={styles.iconBtn} onPress={app.previous} accessibilityLabel="Anterior">
            <Ionicons name="play-skip-back" size={32} color={colors.text} />
          </FocusPressable>
          <FocusPressable style={styles.playBtn} onPress={app.togglePlay} accessibilityLabel={progressState.playing ? 'Pausar' : 'Reproducir'}>
            <Ionicons name={progressState.playing ? 'pause' : 'play'} size={38} color={colors.text} />
          </FocusPressable>
          <FocusPressable style={styles.iconBtn} onPress={() => app.next()} accessibilityLabel="Siguiente">
            <Ionicons name="play-skip-forward" size={32} color={colors.text} />
          </FocusPressable>
          <FocusPressable
            style={styles.iconBtn}
            onPress={app.cycleRepeat}
            accessibilityLabel={`Repetir: ${app.repeat === 'off' ? 'no' : app.repeat === 'all' ? 'todo' : 'una'}`}
          >
            <Ionicons
              name={app.repeat === 'one' ? 'repeat' : 'repeat-outline'}
              size={24}
              color={app.repeat === 'off' ? colors.muted : colors.cyan}
            />
            {app.repeat === 'one' ? <Text style={styles.repeatOne}>1</Text> : null}
          </FocusPressable>
        </View>

        <View style={styles.seekRow}>
          <FocusPressable
            style={styles.smallBtn}
            onPress={() => app.toggleFavorite(current.id)}
            accessibilityLabel={app.isFavorite(current.id) ? 'Quitar de favoritos' : 'Agregar a favoritos'}
          >
            <Ionicons
              name={app.isFavorite(current.id) ? 'heart' : 'heart-outline'}
              size={16}
              color={app.isFavorite(current.id) ? colors.accent : colors.muted}
            />
            <Text style={styles.smallBtnText}>Favorito</Text>
          </FocusPressable>
          <FocusPressable style={styles.smallBtn} onPress={() => setQueueOpen(true)} accessibilityLabel="Ver y editar la cola">
            <Ionicons name="list" size={16} color={colors.cyan} />
            <Text style={styles.smallBtnText}>Cola ({app.queue.length})</Text>
          </FocusPressable>
          <FocusPressable
            style={styles.smallBtn}
            onPress={() => setSleepOpen((v) => !v)}
            accessibilityLabel="Temporizador de sueño"
          >
            <Ionicons name="moon" size={15} color={progressState.sleepMode !== 'off' ? colors.cyan : colors.muted} />
            <Text style={styles.smallBtnText}>
              {progressState.sleepMode === 'minutes' && progressState.sleepRemainingSec !== null
                ? `Sueño ${Math.floor(progressState.sleepRemainingSec / 60)}:${String(progressState.sleepRemainingSec % 60).padStart(2, '0')}`
                : progressState.sleepMode === 'endOfTrack'
                  ? 'Sueño: fin'
                  : 'Sueño'}
            </Text>
          </FocusPressable>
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

        <QueuePanel visible={queueOpen} onClose={() => setQueueOpen(false)} />
        {!showLyrics ? (
          <View style={styles.previewWrap}>
            <LyricsPreview
              lines={lines}
              currentTime={lyricsTime}
              onExpand={() => setShowLyrics(true)}
            />
          </View>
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
  closeBtn: { alignSelf: 'center', marginTop: 16, padding: 12, borderRadius: 999, borderWidth: 2, borderColor: 'transparent' },
  closeText: { color: colors.cyan, fontWeight: '700' },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  collection: { color: colors.muted, fontSize: sizes.smallFont, fontWeight: '700', textTransform: 'uppercase', flex: 1, textAlign: 'center' },
  coverBox: { alignItems: 'center', paddingVertical: isTV ? 30 : 20 },
  lyricsBox: { height: isTV ? 448 : 368, marginVertical: 10 },
  lyricsHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  lyricsCloseText: { color: colors.cyan, fontWeight: '700', fontSize: sizes.smallFont },
  title: { color: colors.text, fontSize: sizes.titleFont, fontWeight: '900', textAlign: 'center' },
  artist: { color: colors.muted, fontSize: sizes.bodyFont, textAlign: 'center', marginTop: 4 },
  autoSyncBadge: { color: colors.cyan, textAlign: 'center', marginTop: 6, fontSize: sizes.smallFont, fontWeight: '700' },
  error: { color: colors.danger, textAlign: 'center', marginTop: 8, fontSize: sizes.smallFont },
  progressTouch: { paddingVertical: 14, marginTop: 8 },
  progressTrack: { height: 5, borderRadius: 3, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
  progressFill: { height: 5, backgroundColor: colors.cyan },
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { color: colors.muted, fontSize: sizes.smallFont },
  seekRow: { flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 14 },
  smallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(20,20,31,0.72)',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  smallBtnText: { color: colors.muted, fontWeight: '700', fontSize: sizes.smallFont },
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
    borderWidth: 2,
    borderColor: 'transparent',
  },
  playBtn: {
    width: isTV ? 88 : 74,
    height: isTV ? 88 : 74,
    borderRadius: 999,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  repeatOne: { position: 'absolute', right: 2, top: 0, color: colors.cyan, fontSize: 11, fontWeight: '900' },
  previewWrap: { marginTop: 18 },
  sleepWrap: { marginTop: 14 },
});
