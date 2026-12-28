// Piezas visuales compartidas: portada real embebida, botón con
// foco visible para TV, letra sincronizada y karaoke.

import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type ScrollViewInstance,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes, spacing } from '../theme';
import { staggerDelay } from '../services/disclosureCore';
import type { LyricLine, Track } from '../types';
import { activeLineIndex } from '../services/lrc';
import { Image } from 'expo-image';
import { peekCoverUri, requestCover } from '../services/cover';

// Magenta de relleno cuando encima va texto/icono blanco: el
// acento #FF2E88 con blanco da 3.5:1 (falla AA para texto
// normal); este tono da 4.9:1 y se sigue viendo magenta neón.
// El acento como texto sobre fondo oscuro sí pasa (5.6:1).
export const accentFill = '#D81B6A';

// Sin portada real: duotonos apagados, no arcoíris de plantilla.
// La portada de verdad es la que pone el color en la app.
const GRADIENTS: readonly (readonly [string, string])[] = [
  ['#3F3F46', '#18181B'],
  ['#831843', '#18181B'],
  ['#44403C', '#1C1917'],
  ['#27272A', '#09090B'],
  ['#500724', '#18181B'],
];

// Portada real extraída del audio; el degradado con inicial solo
// aparece mientras carga o si la pista de verdad no trae portada.
export const Cover = memo(({
  track,
  size,
}: {
  track: Track;
  size: number;
}): React.JSX.Element => {
  const [loaded, setLoaded] = useState<{ id: string; uri: string | null }>(() => ({
    id: track.id,
    uri: peekCoverUri(track) ?? null,
  }));
  const uri = track.coverUrl ?? (loaded.id === track.id ? loaded.uri : (peekCoverUri(track) ?? null));
  useEffect(() => {
    if (peekCoverUri(track) !== undefined) return;
    let alive = true;
    const request = requestCover(track);
    request.promise.then((found) => {
      if (alive) setLoaded({ id: track.id, uri: found });
    });
    return () => {
      alive = false;
      request.release();
    };
    // Solo el id: el objeto track puede recrearse sin cambiar pista.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.id]);

  const radius = size * 0.14;
  if (uri) {
    return (
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: radius }}
        contentFit="cover"
        cachePolicy="memory-disk"
        recyclingKey={track.id}
        transition={120}
        accessibilityLabel={`Portada de ${track.title}`}
      />
    );
  }
  const seed = [...track.artist].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const gradient = GRADIENTS[seed % GRADIENTS.length];
  return (
    <LinearGradient
      colors={[gradient[0], gradient[1]]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.cover, { width: size, height: size, borderRadius: radius }]}
    >
      <Ionicons name="musical-note" size={size * 0.42} color="rgba(255,255,255,0.92)" />
    </LinearGradient>
  );
});
Cover.displayName = 'Cover';

type FocusPressableProps = PressableProps & {
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
};

// Pressable con anillo ámbar al enfocar (control remoto en TV) y
// escala 0.96 al presionar, como el diseño aprobado. Rol botón y
// estado disabled por defecto para TalkBack; quien necesite otro
// rol (tab, adjustable) o estado selected lo pasa explícito.
// El borde transparente base evita el salto de layout al enfocar
// en botones que no declaraban borde.
export const FocusPressable = memo(({
  style,
  children,
  onFocus,
  onBlur,
  accessibilityRole = 'button',
  accessibilityState,
  disabled,
  ...rest
}: FocusPressableProps): React.JSX.Element => {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      {...rest}
      disabled={disabled}
      accessibilityRole={accessibilityRole}
      accessibilityState={{
        ...accessibilityState,
        disabled: disabled ?? accessibilityState?.disabled,
      }}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        onBlur?.(e);
      }}
      style={({ pressed }) => [
        styles.pressableBase,
        style,
        focused && styles.focused,
        pressed && styles.pressed,
      ]}
    >
      {children}
    </Pressable>
  );
});
FocusPressable.displayName = 'FocusPressable';

// Entrada suave de listas y tarjetas: solo opacity/transform con
// driver nativo, retraso escalonado con techo. En la Mirati no
// cuesta layout ni repinta texto.
export const FadeIn = memo(({
  index = 0,
  children,
  style,
}: {
  index?: number;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element => {
  const [anim] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(anim, {
      toValue: 1,
      duration: 220,
      delay: staggerDelay(index),
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
    // Solo al montar: reciclar la fila no re-anima.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: anim,
          transform: [
            {
              translateY: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [10, 0],
              }),
            },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
});
FadeIn.displayName = 'FadeIn';

// Fila desplegable: etiqueta + valor a la derecha y la explicación
// detrás de un toque. Es la pieza que saca los párrafos de la
// pantalla sin perder la información.
export const Disclosure = memo(({
  label,
  value,
  expanded,
  onToggle,
  children,
}: {
  label: string;
  value?: string;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}): React.JSX.Element => (
  <View style={styles.disclosure}>
    <FocusPressable
      style={styles.disclosureHead}
      onPress={onToggle}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      accessibilityLabel={value ? `${label}: ${value}` : label}
      accessibilityHint={expanded ? 'Ocultar el detalle' : 'Mostrar el detalle'}
    >
      <Text style={styles.disclosureLabel}>{label}</Text>
      {value ? (
        <Text style={styles.disclosureValue} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      <Ionicons
        name={expanded ? 'chevron-up' : 'chevron-down'}
        size={18}
        color={colors.muted}
      />
    </FocusPressable>
    {expanded ? <View style={styles.disclosureBody}>{children}</View> : null}
  </View>
));
Disclosure.displayName = 'Disclosure';

// Error de reproducción visible con salida: reintentar la misma
// pista o saltar a la siguiente. Lo usan reproductor, mini y
// karaoke para que el error nunca quede solo en silencio.
export const PlayerErrorBanner = memo(({
  error,
  onRetry,
  onNext,
  onDismiss,
  compact = false,
}: {
  error: string;
  onRetry: () => void;
  onNext: () => void;
  onDismiss: () => void;
  compact?: boolean;
}): React.JSX.Element => (
  <View
    style={[styles.errorBanner, compact && styles.errorBannerCompact]}
    accessibilityLiveRegion="polite"
  >
    <Ionicons name="alert-circle" size={20} color={colors.danger} />
    <Text style={styles.errorText} numberOfLines={compact ? 2 : 3}>
      {error}
    </Text>
    <FocusPressable
      style={styles.errorBtn}
      onPress={onRetry}
      accessibilityLabel="Reintentar reproducir esta canción"
      hasTVPreferredFocus={isTV && !compact}
    >
      <Ionicons name="refresh" size={17} color={colors.text} />
      <Text style={styles.errorBtnText}>Reintentar</Text>
    </FocusPressable>
    <FocusPressable
      style={styles.errorBtn}
      onPress={onNext}
      accessibilityLabel="Saltar a la siguiente canción"
    >
      <Ionicons name="play-skip-forward" size={17} color={colors.text} />
      <Text style={styles.errorBtnText}>Siguiente</Text>
    </FocusPressable>
    <FocusPressable
      style={styles.errorDismiss}
      onPress={onDismiss}
      accessibilityLabel="Descartar el aviso de error"
    >
      <Ionicons name="close" size={18} color={colors.muted} />
    </FocusPressable>
  </View>
));
PlayerErrorBanner.displayName = 'PlayerErrorBanner';

// Línea de karaoke: la activa se ilumina completa en cuanto
// llega su momento, sin barrido progresivo. Solo un leve pop de
// escala con driver nativo al activarse; en TV no cuesta frames
// continuos ni repinta texto cada frame.
const KaraokeLine = memo(({
  text,
  isActive,
  isNext,
}: {
  text: string;
  isActive: boolean;
  isNext: boolean;
}): React.JSX.Element => {
  const [pop] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.timing(pop, {
      toValue: isActive ? 1 : 0,
      duration: isActive ? 220 : 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [isActive, pop]);

  const scale = pop.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1.03] });
  return (
    <Animated.View style={{ transform: [{ scale }], opacity: isActive ? 1 : 0.82 }}>
      <Text
        style={[
          styles.karaokeLine,
          isNext && styles.lyricNext,
          isActive && styles.karaokeActive,
        ]}
      >
        {text}
      </Text>
    </Animated.View>
  );
});
KaraokeLine.displayName = 'KaraokeLine';

type LyricRowProps = {
  line: LyricLine;
  isActive: boolean;
  isNext: boolean;
  karaoke: boolean;
  onSeekLine?: (seconds: number) => void;
  onShareLine?: (text: string) => void;
  onLayoutY: (time: number, y: number) => void;
};

const LyricRow = memo(({
  line,
  isActive,
  isNext,
  karaoke,
  onSeekLine,
  onShareLine,
  onLayoutY,
}: LyricRowProps): React.JSX.Element => (
  // En TV la letra no es enfocable línea a línea: con el control
  // remoto sería una parada por línea para llegar a los controles.
  // En celular sí: tocar salta a la línea y mantener comparte.
  <Pressable
    onPress={!isTV && onSeekLine ? () => onSeekLine(line.time) : undefined}
    onLongPress={!isTV && onShareLine ? () => onShareLine(line.text) : undefined}
    onLayout={(e) => onLayoutY(line.time, e.nativeEvent.layout.y)}
    style={styles.lyricRow}
    focusable={!isTV}
    accessible={!isTV}
    accessibilityRole="button"
    accessibilityState={{ selected: isActive }}
    accessibilityLabel={`Ir a: ${line.text}. Mantén presionado para compartir esta línea`}
  >
    {karaoke ? (
      <KaraokeLine text={line.text} isActive={isActive} isNext={isNext} />
    ) : (
      <View style={styles.lyricLineWrap}>
        <Text
          style={[
            styles.lyricLine,
            styles.lyricLineFlex,
            isActive && styles.lyricActive,
            isNext && styles.lyricNext,
          ]}
        >
          {line.text}
        </Text>
        {isActive && onShareLine ? (
          <Pressable
            onPress={() => onShareLine(line.text)}
            style={styles.shareBtn}
            focusable={!isTV}
            accessible={!isTV}
            accessibilityRole="button"
            accessibilityLabel="Compartir esta línea de letra"
          >
            <Ionicons name="share-outline" size={18} color={colors.cyan} />
          </Pressable>
        ) : null}
      </View>
    )}
  </Pressable>
));
LyricRow.displayName = 'LyricRow';

// Letra completa con ScrollView y filas mapeadas (~50-100 lineas):
// sin VirtualizedList anidada dentro del ScrollView del reproductor
// (era el Console Error de la captura) y con scroll programatico
// por offsets medidos en onLayout. Los callbacks deben venir
// estables (useCallback) para que el tick solo re-renderice la
// línea activa y no las ~80 filas.
export const LyricsView = ({
  lines,
  currentTime,
  karaoke = false,
  onSeekLine,
  onShareLine,
}: {
  lines: LyricLine[];
  currentTime: number;
  karaoke?: boolean;
  onSeekLine?: (seconds: number) => void;
  onShareLine?: (text: string) => void;
}): React.JSX.Element => {
  const scrollRef = useRef<ScrollViewInstance>(null);
  const offsetsRef = useRef(new Map<number, number>());
  const viewportRef = useRef(0);
  const active = activeLineIndex(lines, currentTime);
  const activeTime = lines[active]?.time;

  const onLayoutY = useCallback((time: number, y: number): void => {
    offsetsRef.current.set(time, y);
  }, []);

  useEffect(() => {
    if (activeTime === undefined) return;
    const y = offsetsRef.current.get(activeTime);
    if (y === undefined) return;
    scrollRef.current?.scrollTo({
      y: Math.max(0, y - viewportRef.current * 0.42),
      animated: true,
    });
  }, [activeTime]);

  if (lines.length === 0) {
    return (
      <View style={styles.noLyrics}>
        <Text style={styles.noLyricsText}>Sin letra sincronizada</Text>
      </View>
    );
  }

  return (
    <ScrollView
      ref={scrollRef}
      showsVerticalScrollIndicator={false}
      nestedScrollEnabled
      focusable={!isTV}
      onLayout={(e) => { viewportRef.current = e.nativeEvent.layout.height; }}
      contentContainerStyle={styles.lyricsContent}
    >
      {lines.map((line, index) => (
        <LyricRow
          key={`${line.time}-${index}`}
          line={line}
          isActive={index === active}
          isNext={index === active + 1}
          karaoke={karaoke}
          onSeekLine={onSeekLine}
          onShareLine={onShareLine}
          onLayoutY={onLayoutY}
        />
      ))}
    </ScrollView>
  );
};

// Tarjeta de letra estilo Spotify: tres líneas chicas en vivo,
// tocarla expande a la letra completa.
export const LyricsPreview = ({
  lines,
  currentTime,
  onExpand,
}: {
  lines: LyricLine[];
  currentTime: number;
  onExpand: () => void;
}): React.JSX.Element => {
  const active = activeLineIndex(lines, currentTime);
  const shown = [active - 1, active, active + 1]
    .map((i) => ({ i, line: lines[i] as LyricLine | undefined }))
    .filter((x) => x.line);
  return (
    <FocusPressable
      style={styles.previewCard}
      onPress={onExpand}
      accessibilityLabel="Ver letra completa"
    >
      <View style={styles.previewHead}>
        <Ionicons name="text" size={15} color={colors.cyan} />
        <Text style={styles.previewTitle}>Letra</Text>
        <Ionicons name="expand-outline" size={15} color={colors.muted} />
      </View>
      {lines.length === 0 ? (
        <Text style={styles.previewEmpty}>Sin letra sincronizada para esta canción.</Text>
      ) : active < 0 ? (
        <Text style={styles.previewNext} numberOfLines={2}>
          {lines[0]?.text}
        </Text>
      ) : (
        shown.map(({ i, line }) => (
          <Text
            key={`${line?.time}-${i}`}
            numberOfLines={2}
            style={i === active ? styles.previewActive : styles.previewSide}
          >
            {line?.text}
          </Text>
        ))
      )}
    </FocusPressable>
  );
};

const styles = StyleSheet.create({
  cover: { alignItems: 'center', justifyContent: 'center' },
  pressableBase: { borderWidth: 2, borderColor: 'transparent' },
  // Foco ámbar grueso: en TV se distingue del magenta/cian de cartel.
  focused: {
    borderColor: colors.focus,
    borderWidth: 3,
    transform: [{ scale: 1.02 }],
  },
  pressed: { transform: [{ scale: 0.96 }], opacity: 0.9 },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    backgroundColor: 'rgba(60,12,20,0.88)',
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 12,
  },
  errorBannerCompact: { marginHorizontal: 12, marginTop: 8 },
  errorText: { color: colors.text, fontSize: sizes.smallFont, flex: 1, minWidth: 140 },
  errorBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: sizes.touchMin,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: colors.surfaceHigh,
  },
  errorBtnText: { color: colors.text, fontWeight: '800', fontSize: sizes.smallFont },
  errorDismiss: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
  },
  noLyrics: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  noLyricsText: { color: colors.muted, fontSize: sizes.bodyFont },
  lyricsContent: { paddingVertical: isTV ? 120 : 80, paddingHorizontal: 20 },
  lyricRow: {
    paddingVertical: isTV ? 10 : 7,
    minHeight: sizes.touchMin,
    justifyContent: 'center',
  },
  lyricLineWrap: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  lyricLineFlex: { flexShrink: 1 },
  shareBtn: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
  },
  lyricLine: {
    color: colors.muted,
    fontSize: isTV ? 24 : 18,
    fontWeight: '600',
    textAlign: 'center',
  },
  karaokeLine: {
    color: colors.muted,
    fontSize: sizes.karaokeFont,
    fontWeight: '800',
    textAlign: 'center',
    lineHeight: sizes.karaokeFont * 1.25,
  },
  // Activa no solo por color: más grande y más pesada que el resto.
  lyricActive: { color: colors.accent, fontSize: isTV ? 30 : 22, fontWeight: '900' },
  karaokeActive: {
    color: colors.accent,
    fontWeight: '900',
    // Sombra solo en celular: en TV cuesta GPU por línea y no aporta.
    ...(isTV
      ? {}
      : {
          textShadowColor: colors.accent,
          textShadowRadius: 18,
          textShadowOffset: { width: 0, height: 0 },
        }),
  },
  lyricNext: { color: '#D1D5DB' },
  previewCard: {
    borderLeftColor: colors.accent,
    borderLeftWidth: 3,
    paddingHorizontal: 16,
    paddingVertical: 10,
    minHeight: sizes.touchMin,
    gap: 3,
  },
  previewHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  previewTitle: { color: colors.muted, fontWeight: '800', fontSize: sizes.smallFont, flex: 1 },
  previewActive: { color: colors.accent, fontSize: isTV ? 21 : 17, fontWeight: '900' },
  previewSide: { color: colors.muted, fontSize: isTV ? 18 : 15, fontWeight: '600' },
  previewNext: { color: '#D1D5DB', fontSize: isTV ? 18 : 15, fontWeight: '600' },
  previewEmpty: { color: colors.muted, fontSize: sizes.bodyFont },
  disclosure: {
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  disclosureHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: sizes.touchMin,
    paddingVertical: spacing.sm,
  },
  disclosureLabel: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700', flex: 1 },
  disclosureValue: { color: colors.muted, fontSize: sizes.bodyFont, flexShrink: 1 },
  disclosureBody: { paddingBottom: spacing.md, gap: spacing.sm },
});
