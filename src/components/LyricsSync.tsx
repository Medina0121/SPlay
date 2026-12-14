// Control de sincronía de letra de la canción actual: ajuste fino
// manual y calibración por toque. El offset se guarda por canción
// y se aplica igual en preview, letra completa, karaoke y fiesta.

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, sizes } from '../theme';
import type { LyricLine } from '../types';
import { useApp, useProgress } from '../state/AppProvider';
import { activeLineIndex } from '../services/lrc';
import { formatOffset } from '../services/lyricsOffset';
import { accentFill, FocusPressable } from './ui';

export const LyricsSyncControl = ({
  lines,
}: {
  lines: LyricLine[];
}): React.JSX.Element | null => {
  const app = useApp();
  const progress = useProgress();
  const current = app.current;
  if (!current || lines.length === 0) return null;

  const offset = app.lyricsOffset(current.id);
  const entry = app.lyricsOffsetEntry(current.id);
  const effective = progress.currentTime + offset;
  const active = activeLineIndex(lines, effective);
  // Calibración: la siguiente línea que aún no se muestra. Al tocar
  // justo cuando empieza a sonar, su tiempo .lrc debe coincidir
  // con el tiempo real: offset = tiempoLinea - tiempoReal.
  const target = lines[active + 1] ?? lines[active] ?? null;

  const nudge = (delta: number): void => {
    app.setLyricsOffset(current.id, offset + delta);
  };
  const calibrate = (): void => {
    if (!target) return;
    app.setLyricsOffset(current.id, target.time - progress.currentTime);
  };

  return (
    <View style={styles.box}>
      <View style={styles.head}>
        <Ionicons name="timer-outline" size={16} color={colors.cyan} />
        <Text style={styles.title}>Sincronía de letra</Text>
        <Text style={styles.offset}>{formatOffset(offset)}</Text>
        {entry ? (
          <FocusPressable
            style={styles.resetBtn}
            onPress={() => app.clearLyricsOffset(current.id)}
            accessibilityLabel="Restablecer sincronía y revisar de nuevo automáticamente"
          >
            <Text style={styles.resetText}>Restablecer</Text>
          </FocusPressable>
        ) : null}
      </View>
      <Text style={styles.help}>
        {entry?.status === 'applied'
          ? `Sincronía automática aplicada (${formatOffset(offset)}). Si aún no calza, corrígela aquí: tu ajuste manda. Restablecer vuelve a revisar sola.`
          : entry?.status === 'aligned'
            ? 'Sincronía revisada automáticamente: sin desfase. Si no calza, ajústala aquí: adelantada, baja; atrasada, sube.'
            : entry?.status === 'none'
              ? 'Sincronía revisada: sin versión comparable en LRCLIB. Si no calza, ajústala aquí: adelantada, baja; atrasada, sube.'
              : entry?.status === 'manual'
                ? 'Ajuste manual tuyo: manda sobre el automático. Restablecer lo suelta y la app revisa sola de nuevo.'
                : 'La sincronía se detecta sola al reproducir. Si una letra no calza, ajústala aquí: adelantada, baja; atrasada, sube.'}
      </Text>
      <View style={styles.row}>
        <FocusPressable style={styles.btn} onPress={() => nudge(-0.5)} accessibilityLabel="Letra adelantada: bajar medio segundo">
          <Text style={styles.btnText}>−0.5 s</Text>
        </FocusPressable>
        <FocusPressable style={styles.btn} onPress={() => nudge(-0.1)} accessibilityLabel="Bajar una décima de segundo">
          <Text style={styles.btnText}>−0.1 s</Text>
        </FocusPressable>
        <FocusPressable style={styles.btn} onPress={() => nudge(0.1)} accessibilityLabel="Subir una décima de segundo">
          <Text style={styles.btnText}>+0.1 s</Text>
        </FocusPressable>
        <FocusPressable style={styles.btn} onPress={() => nudge(0.5)} accessibilityLabel="Letra atrasada: subir medio segundo">
          <Text style={styles.btnText}>+0.5 s</Text>
        </FocusPressable>
      </View>
      {target ? (
        <FocusPressable
          style={styles.calibrateBtn}
          onPress={calibrate}
          accessibilityLabel={`Sincronizar ahora: toca cuando empiece la línea ${target.text}`}
        >
          <Ionicons name="locate-outline" size={16} color={colors.text} />
          <Text style={styles.calibrateText} numberOfLines={2}>
            Toca justo cuando empiece: “{target.text}”
          </Text>
        </FocusPressable>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  box: {
    backgroundColor: 'rgba(20,20,31,0.82)',
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  title: { color: colors.text, fontWeight: '800', fontSize: sizes.smallFont, flex: 1 },
  offset: { color: colors.cyan, fontWeight: '900', fontSize: sizes.bodyFont },
  resetBtn: {
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  resetText: { color: colors.muted, fontWeight: '700', fontSize: sizes.smallFont },
  help: { color: colors.muted, fontSize: sizes.smallFont, lineHeight: sizes.smallFont * 1.4 },
  row: { flexDirection: 'row', gap: 8 },
  btn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: sizes.touchMin,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  btnText: { color: colors.text, fontWeight: '800', fontSize: sizes.smallFont },
  calibrateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    minHeight: 48,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 999,
    // Blanco sobre accentFill pasa AA; sobre colors.accent no.
    backgroundColor: accentFill,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  calibrateText: { color: colors.text, fontWeight: '800', fontSize: sizes.smallFont, flexShrink: 1 },
});
