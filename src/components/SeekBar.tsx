// Barra de progreso arrastrable compartida por el mini
// reproductor y el reproductor expandido. Zona táctil de 44dp;
// al arrastrar solo se mueve una vista previa local (relleno,
// pulgar y tiempo destino) y el seek real se hace una sola vez
// al soltar. La vista previa se mantiene hasta que el tick del
// reproductor confirma la nueva posición, sin rebote.

import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, isTV, pct, sizes } from '../theme';
import { formatTime } from '../services/lrc';
import { useProgress } from '../state/AppProvider';

export const SeekBar = memo(({
  onSeek,
  tvFocusable = false,
  fallbackDuration,
}: {
  onSeek: (seconds: number) => void;
  // Vista previa de 30 s: al terminar, el reproductor reporta
  // duración 0 y la barra no debe decir 0:00 / 0:00.
  fallbackDuration?: number;
  // En el mini no gana parada de foco TV; en el reproductor
  // completo sí, para adelantar/retroceder con el control.
  tvFocusable?: boolean;
}): React.JSX.Element => {
  const { currentTime, duration: reportedDuration } = useProgress();
  const duration = reportedDuration > 0 ? reportedDuration : (fallbackDuration ?? 0);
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
        focusable={isTV ? tvFocusable : false}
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
SeekBar.displayName = 'SeekBar';

const styles = StyleSheet.create({
  seekRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
  },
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
  timeLabelActive: { color: colors.text, fontWeight: '900' },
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
  progressFill: { height: '100%', backgroundColor: colors.accent },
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
