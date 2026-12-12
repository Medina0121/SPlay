// Temporizador de sueño: apagar en X minutos o al terminar la
// canción actual, con cuenta regresiva visible y cancelación fácil.

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, sizes } from '../theme';
import { useApp, useProgress } from '../state/AppProvider';
import { FocusPressable } from './ui';

const OPTIONS = [5, 10, 15, 30, 45, 60];

const formatRemaining = (sec: number): string =>
  `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

export const SleepTimerControl = (): React.JSX.Element => {
  const app = useApp();
  const progress = useProgress();
  const active = progress.sleepMode !== 'off';
  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Ionicons name="moon" size={16} color={active ? colors.cyan : colors.muted} />
        <Text style={styles.title}>Temporizador de sueño</Text>
        {progress.sleepMode === 'minutes' && progress.sleepRemainingSec !== null ? (
          <Text style={styles.countdown}>pausa en {formatRemaining(progress.sleepRemainingSec)}</Text>
        ) : progress.sleepMode === 'endOfTrack' ? (
          <Text style={styles.countdown}>pausa al terminar esta canción</Text>
        ) : null}
      </View>
      <View style={styles.chips}>
        {OPTIONS.map((minutes) => (
          <FocusPressable
            key={minutes}
            style={styles.chip}
            onPress={() => app.setSleepMinutes(minutes)}
            accessibilityLabel={`Pausar en ${minutes} minutos`}
          >
            <Text style={styles.chipText}>{minutes} min</Text>
          </FocusPressable>
        ))}
        <FocusPressable
          style={[styles.chip, progress.sleepMode === 'endOfTrack' && styles.chipActive]}
          onPress={app.setSleepEndOfTrack}
          accessibilityLabel="Pausar al terminar la canción actual"
        >
          <Text style={styles.chipText}>Fin de canción</Text>
        </FocusPressable>
        {active ? (
          <FocusPressable
            style={[styles.chip, styles.chipCancel]}
            onPress={app.cancelSleep}
            accessibilityLabel="Cancelar temporizador de sueño"
          >
            <Ionicons name="close" size={14} color={colors.danger} />
            <Text style={[styles.chipText, styles.cancelText]}>Cancelar</Text>
          </FocusPressable>
        ) : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: 'rgba(20,20,31,0.72)',
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' },
  title: { color: colors.text, fontWeight: '800', fontSize: sizes.smallFont },
  countdown: { color: colors.cyan, fontWeight: '800', fontSize: sizes.smallFont },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  chipActive: { borderColor: colors.cyan },
  chipCancel: { backgroundColor: 'transparent', borderColor: colors.danger },
  chipText: { color: colors.text, fontWeight: '700', fontSize: sizes.smallFont },
  cancelText: { color: colors.danger },
});
