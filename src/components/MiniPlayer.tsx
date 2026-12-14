// Mini-reproductor siempre visible sobre la barra de pestañas.
// El tick de progreso vive en subcomponentes (barra y botón play):
// portada y textos no se re-renderizan 2 veces por segundo.

import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, pct, sizes } from '../theme';
import { formatTime } from '../services/lrc';
import { useApp, useProgress } from '../state/AppProvider';
import { Cover, FocusPressable, PlayerErrorBanner } from './ui';

// Barra de progreso arrastrable. Antes era una línea de 3dp sin
// gesto: tocarla no hacía nada (o abría el reproductor si el dedo
// caía unos dp más arriba), de ahí la sensación de que se atoraba.
// Ahora tiene fila propia con zona táctil de 44dp de alto que no
// roba toques a los botones ni a la portada. Al arrastrar solo se
// mueve una vista previa local (relleno, pulgar y tiempo destino);
// el seek real se hace una sola vez al soltar, sin saturar el
// reproductor con un seek por cada evento de movimiento. La
// vista previa se mantiene tras soltar hasta que el tick del
// reproductor (500 ms) confirma la nueva posición, para que la
// barra no rebote a la posición vieja y luego salte.
const ProgressSeek = memo(({
  onSeek,
}: {
  onSeek: (seconds: number) => void;
}): React.JSX.Element => {
  const { currentTime, duration } = useProgress();
  const [scrub, setScrub] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const widthRef = useRef(0);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelClear = useCallback((): void => {
    if (clearTimerRef.current !== null) {
      clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
  }, []);
  const scheduleClear = useCallback((): void => {
    cancelClear();
    clearTimerRef.current = setTimeout(() => {
      clearTimerRef.current = null;
      setScrub(null);
    }, 1400);
  }, [cancelClear]);

  useEffect(() => cancelClear, [cancelClear]);
  // El tick ya llegó a la posición pedida: soltar la vista previa
  // en el propio render, sin esperar al temporizador de respaldo.
  if (scrub !== null && !dragging && Math.abs(currentTime - scrub) <= 1.5) {
    setScrub(null);
  }

  const timeFromX = (x: number): number | null => {
    const width = widthRef.current;
    if (width <= 0 || duration <= 0) return null;
    return Math.min(duration, Math.max(0, (x / width) * duration));
  };
  const previewFromX = (x: number): void => {
    const time = timeFromX(x);
    if (time === null) return;
    if (scrub !== null && Math.abs(time - scrub) < 0.02) return;
    setScrub(time);
  };
  const seekBy = (delta: number): void => {
    if (duration <= 0) return;
    const base = scrub ?? currentTime;
    const time = Math.min(duration, Math.max(0, base + delta));
    cancelClear();
    setScrub(time);
    onSeek(time);
    scheduleClear();
  };

  const displayTime = scrub ?? currentTime;
  const progress =
    duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0;
  return (
    <View style={styles.seekRow}>
      <Text style={[styles.timeLabel, dragging && styles.timeLabelActive]}>
        {formatTime(displayTime)}
      </Text>
      <View
        style={styles.seekTouch}
        onLayout={(e) => {
          widthRef.current = e.nativeEvent.layout.width;
        }}
        accessible
        // Sin parada de foco en TV: el seek con control remoto
        // sigue en el reproductor completo y el mini no gana una
        // parada extra entre los botones y las pestañas.
        focusable={false}
        accessibilityRole="adjustable"
        accessibilityLabel="Barra de progreso"
        accessibilityState={{ disabled: duration <= 0 }}
        accessibilityValue={{
          min: 0,
          max: Math.round(duration),
          now: Math.round(displayTime),
          text: `${formatTime(displayTime)} de ${formatTime(duration)}`,
        }}
        accessibilityActions={[
          { name: 'increment', label: 'Adelantar 10 segundos' },
          { name: 'decrement', label: 'Retroceder 10 segundos' },
        ]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'increment') seekBy(10);
          else if (e.nativeEvent.actionName === 'decrement') seekBy(-10);
        }}
        onStartShouldSetResponder={() => duration > 0}
        onMoveShouldSetResponder={() => duration > 0}
        // El arrastre es nuestro hasta soltar: que ningún padre
        // (scroll de la pantalla) lo robe a mitad de gesto.
        onResponderTerminationRequest={() => false}
        onResponderGrant={(e) => {
          cancelClear();
          setDragging(true);
          previewFromX(e.nativeEvent.locationX);
        }}
        onResponderMove={(e) => previewFromX(e.nativeEvent.locationX)}
        onResponderRelease={(e) => {
          setDragging(false);
          const time = timeFromX(e.nativeEvent.locationX) ?? scrub;
          if (time === null) {
            setScrub(null);
            return;
          }
          setScrub(time);
          onSeek(time);
          scheduleClear();
        }}
        onResponderTerminate={() => {
          setDragging(false);
          setScrub(null);
        }}
      >
        <View
          pointerEvents="none"
          style={[styles.progressTrack, dragging && styles.progressTrackActive]}
        >
          <View style={[styles.progressFill, { width: pct(progress) }]} />
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.thumb,
            dragging && styles.thumbActive,
            { left: pct(progress) },
          ]}
        />
      </View>
      <Text style={styles.timeLabel}>{formatTime(duration)}</Text>
    </View>
  );
});
ProgressSeek.displayName = 'ProgressSeek';

const PlayPauseButton = memo(({
  onToggle,
}: {
  onToggle: () => void;
}): React.JSX.Element => {
  const { playing } = useProgress();
  return (
    <FocusPressable
      style={styles.iconBtn}
      onPress={onToggle}
      accessibilityLabel={playing ? 'Pausar' : 'Reproducir'}
      accessibilityState={{ selected: playing }}
    >
      <Ionicons name={playing ? 'pause' : 'play'} size={isTV ? 32 : 26} color={colors.text} />
    </FocusPressable>
  );
});
PlayPauseButton.displayName = 'PlayPauseButton';

export const MiniPlayer = ({
  onOpen,
  preferredFocus = false,
  onPreferredFocus,
}: {
  onOpen: () => void;
  // Restauración de foco TV al cerrar el reproductor abierto desde aquí.
  preferredFocus?: boolean;
  onPreferredFocus?: () => void;
}): React.JSX.Element | null => {
  const app = useApp();
  const { current } = app;
  const currentId = current?.id;
  const { toggleFavorite } = app;
  const onToggleFavorite = useCallback((): void => {
    if (currentId) toggleFavorite(currentId);
  }, [currentId, toggleFavorite]);
  const onNext = useCallback((): void => app.next(), [app]);
  if (!current) return null;
  const favorite = app.isFavorite(current.id);

  return (
    <View>
      {app.playerError ? (
        <PlayerErrorBanner
          compact
          error={app.playerError}
          onRetry={app.retryCurrent}
          onNext={onNext}
          onDismiss={app.dismissPlayerError}
        />
      ) : null}
      <View style={styles.wrap}>
        <View style={styles.row}>
          <FocusPressable
            style={styles.bar}
            onPress={onOpen}
            onFocus={onPreferredFocus}
            hasTVPreferredFocus={isTV && preferredFocus}
            accessibilityLabel={`Abrir reproductor: ${current.title}, ${current.artist}`}
          >
            <Cover track={current} size={isTV ? 56 : 46} />
            <View style={styles.meta}>
              <Text style={styles.title} numberOfLines={1}>
                {current.title}
              </Text>
              <Text style={styles.artist} numberOfLines={1}>
                {current.artist}
                {current.lyricsUri ? ' · Con letra' : ''}
              </Text>
            </View>
          </FocusPressable>
          <FocusPressable
            style={styles.iconBtn}
            onPress={onToggleFavorite}
            accessibilityLabel={favorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}
            accessibilityState={{ selected: favorite }}
          >
            <Ionicons
              name={favorite ? 'heart' : 'heart-outline'}
              size={isTV ? 28 : 23}
              color={favorite ? colors.accent : colors.muted}
            />
          </FocusPressable>
          <PlayPauseButton onToggle={app.togglePlay} />
          <FocusPressable style={styles.iconBtn} onPress={onNext} accessibilityLabel="Siguiente">
            <Ionicons name="play-skip-forward" size={isTV ? 28 : 22} color={colors.text} />
          </FocusPressable>
        </View>
        {/* key por pista: al cambiar de canción se descarta
            cualquier vista previa de seek de la anterior. */}
        <ProgressSeek key={current.id} onSeek={app.seekTo} />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: colors.surfaceHigh,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    marginHorizontal: 12,
    marginTop: 8,
    paddingHorizontal: 8,
    paddingTop: 8,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 10,
    minHeight: sizes.touchMin,
  },
  meta: { flex: 1 },
  title: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  artist: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  iconBtn: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
  },
  seekRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
  },
  // Zona táctil completa de 44dp de alto; la pista visual va
  // centrada y solo se engrosa mientras se arrastra.
  seekTouch: {
    flex: 1,
    height: sizes.touchMin,
    position: 'relative',
  },
  timeLabel: {
    minWidth: 38,
    textAlign: 'center',
    color: colors.muted,
    fontSize: sizes.smallFont,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  timeLabelActive: { color: colors.cyan, fontWeight: '900' },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '50%',
    marginTop: -2,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    overflow: 'hidden',
  },
  progressTrackActive: { marginTop: -3, height: 6, borderRadius: 3 },
  progressFill: { height: '100%', backgroundColor: colors.cyan },
  thumb: {
    position: 'absolute',
    top: '50%',
    width: 12,
    height: 12,
    marginLeft: -6,
    marginTop: -6,
    borderRadius: 6,
    backgroundColor: colors.cyan,
  },
  thumbActive: {
    width: 18,
    height: 18,
    marginLeft: -9,
    marginTop: -9,
    borderRadius: 9,
  },
});
