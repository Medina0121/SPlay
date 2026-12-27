// Temporizador de sueño: apagar en X minutos o al terminar la
// canción actual, con cuenta regresiva visible y cancelación fácil.

import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, sizes } from '../theme';
import { useApp, useProgress } from '../state/AppProvider';
import { FocusPressable } from './ui';

const OPTIONS = [5, 10, 15, 30, 45, 60];

const formatRemaining = (sec: number): string =>
  `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

// Solo este texto escucha el tick de progreso/cuenta regresiva.
const SleepCountdown = memo((): React.JSX.Element | null => {
  const progress = useProgress();
  if (progress.sleepMode === 'minutes' && progress.sleepRemainingSec !== null) {
    return (
      <Text style={styles.countdown} accessibilityLiveRegion="polite">
        Pausa en {formatRemaining(progress.sleepRemainingSec)}
      </Text>
    );
  }
  if (progress.sleepMode === 'endOfTrack') {
    return <Text style={styles.countdown}>Pausa al terminar la canción actual</Text>;
  }
  return null;
});
SleepCountdown.displayName = 'SleepCountdown';

const SleepChips = memo((): React.JSX.Element => {
  const app = useApp();
  const progress = useProgress();
  const active = progress.sleepMode !== 'off';
  return (
    <View style={styles.chips}>
      {OPTIONS.map((minutes) => {
        const selected =
          progress.sleepMode === 'minutes' && progress.sleepMinutes === minutes;
        return (
          <FocusPressable
            key={minutes}
            style={[styles.chip, selected && styles.chipActive]}
            onPress={() => app.setSleepMinutes(minutes)}
            accessibilityLabel={`Pausar en ${minutes} minutos`}
            accessibilityState={{ selected }}
          >
            {selected ? <Ionicons name="checkmark" size={15} color={colors.cyan} /> : null}
            <Text style={[styles.chipText, selected && styles.chipTextActive]}>
              {minutes} min
            </Text>
          </FocusPressable>
        );
      })}
      <FocusPressable
        style={[styles.chip, progress.sleepMode === 'endOfTrack' && styles.chipActive]}
        onPress={app.setSleepEndOfTrack}
        accessibilityLabel="Pausar al terminar la canción actual"
        accessibilityState={{ selected: progress.sleepMode === 'endOfTrack' }}
      >
        {progress.sleepMode === 'endOfTrack' ? (
          <Ionicons name="checkmark" size={15} color={colors.cyan} />
        ) : null}
        <Text
          style={[
            styles.chipText,
            progress.sleepMode === 'endOfTrack' && styles.chipTextActive,
          ]}
        >
          Fin de canción
        </Text>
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
  );
});
SleepChips.displayName = 'SleepChips';

export const SleepTimerControl = (): React.JSX.Element => (
  <View style={styles.wrap}>
    <View style={styles.head}>
      <Ionicons name="moon" size={16} color={colors.cyan} />
      <Text style={styles.title}>Temporizador de sueño</Text>
      <SleepCountdown />
    </View>
    <SleepChips />
  </View>
);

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
    justifyContent: 'center',
    gap: 4,
    minHeight: sizes.touchMin,
    minWidth: sizes.touchMin,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  chipActive: { borderColor: colors.accent, backgroundColor: colors.surface },
  chipTextActive: { fontWeight: '900', textDecorationLine: 'underline' },
  chipCancel: { backgroundColor: 'transparent', borderColor: colors.danger },
  chipText: { color: colors.text, fontWeight: '700', fontSize: sizes.smallFont },
  cancelText: { color: colors.danger },
});
