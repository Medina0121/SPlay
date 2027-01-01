// Mini-reproductor siempre visible sobre la barra de pestañas.
// El tick de progreso vive en subcomponentes (barra y botón play):
// portada y textos no se re-renderizan 2 veces por segundo.

import React, { memo, useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes } from '../theme';
import { useApp, useProgress } from '../state/AppProvider';
import { Cover, FocusPressable, PlayerErrorBanner } from './ui';
import { SeekBar } from './SeekBar';
import { CastButton } from './CastSheet';
import { getCoverPalette, peekCoverPalette } from '../services/palette';
import { hexWithAlpha } from '../services/paletteCore';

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
  // El mini se tiñe con el dominante oscurecido de la portada
  // que suena: la música pone el color también aquí.
  const [tintFor, setTintFor] = useState<{ id: string; color: string } | null>(null);
  useEffect(() => {
    let alive = true;
    if (!current) return;
    const id = current.id;
    if (peekCoverPalette(id)) return;
    getCoverPalette(current)
      .then((found) => {
        if (alive) setTintFor({ id, color: found.colors[0] });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [current]);
  if (!current) return null;
  const tint = peekCoverPalette(current.id)?.colors[0] ?? (tintFor?.id === current.id ? tintFor.color : null);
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
      <View
        style={[
          styles.wrap,
          tint
            ? {
                backgroundColor: hexWithAlpha(tint, 0.42),
                borderTopColor: hexWithAlpha(tint, 0.85),
              }
            : null,
        ]}
      >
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
          <CastButton compact />
          <PlayPauseButton onToggle={app.togglePlay} />
          <FocusPressable style={styles.iconBtn} onPress={onNext} accessibilityLabel="Siguiente">
            <Ionicons name="play-skip-forward" size={isTV ? 28 : 22} color={colors.text} />
          </FocusPressable>
        </View>
        {/* key por pista: al cambiar de canción se descarta
            cualquier vista previa de seek de la anterior. */}
        <SeekBar key={current.id} onSeek={app.seekTo} fallbackDuration={current.preview ? 30 : undefined} />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: colors.surface,
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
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
});
