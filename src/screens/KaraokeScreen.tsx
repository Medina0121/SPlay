// Karaoke sing-along: letra enorme sincronizada con la canción.
// Sin separación de voz (Fase 3, en servidor) ni Cast (Fase 2).

import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, pct, sizes } from '../theme';
import { useApp, useProgress } from '../state/AppProvider';
import { useLyrics } from '../state/useLyrics';
import { Cover, FocusPressable, LyricsView } from '../components/ui';
import { LyricsSyncControl } from '../components/LyricsSync';
import { getCoverPalette } from '../services/palette';
import { LinearGradient } from 'expo-linear-gradient';
import { activeLineIndex } from '../services/lrc';
import { shareLyricLine } from '../services/share';

export const KaraokeScreen = ({
  active,
  onExit,
}: {
  // true cuando se abrió como pantalla completa desde el reproductor.
  active: boolean;
  onExit: () => void;
}): React.JSX.Element => {
  const app = useApp();
  const progressState = useProgress();
  const [choosing, setChoosing] = useState(false);
  // Modo fiesta: en TV entra solo; en celular se activa con botón.
  const [party, setParty] = useState(isTV);
  const [syncOpen, setSyncOpen] = useState(false);
  const [palette, setPalette] = useState<readonly [string, string, string]>([
    '#3B0A24',
    '#160A2E',
    colors.bg,
  ]);
  const lines = useLyrics(app.current);
  const withLyrics = useMemo(
    () => app.collections.flatMap((c) => c.tracks).filter((t) => t.lyricsUri),
    [app.collections],
  );
  const progress =
    progressState.duration > 0 ? Math.min(100, (progressState.currentTime / progressState.duration) * 100) : 0;
  const currentId = app.current?.id;
  useEffect(() => {
    let alive = true;
    if (app.current) {
      getCoverPalette(app.current).then((found) => {
        if (alive) setPalette(found.colors);
      }).catch(() => undefined);
    }
    return () => { alive = false; };
    // Solo al cambiar de canción.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId]);

  // Sin canción con letra en reproducción: elegir una para cantar.
  if (choosing || !app.current || lines.length === 0) {
    return (
      <View style={styles.root}>
        <Text style={styles.title}>Karaoke</Text>
        <Text style={styles.subtitle}>
          Elige una canción con letra sincronizada y canta encima.
        </Text>
        {app.current && lines.length === 0 ? (
          <Text style={styles.warn}>
            «{app.current.title}» no tiene letra sincronizada.
          </Text>
        ) : null}
        <FlatList
          data={withLyrics}
          initialNumToRender={12}
          maxToRenderPerBatch={8}
          windowSize={7}
          removeClippedSubviews
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <Text style={styles.subtitle}>
              Aún no hay canciones con letra en tu biblioteca.
            </Text>
          }
          renderItem={({ item, index }) => (
            <FocusPressable
              style={styles.row}
              onPress={() => { setChoosing(false); app.playTrack(withLyrics, index); }}
            >
              <Cover track={item} size={isTV ? 60 : 50} />
              <View style={styles.rowMeta}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text style={styles.rowArtist} numberOfLines={1}>
                  {item.artist} · {item.collection}
                </Text>
              </View>
              <Ionicons name="mic" size={20} color={colors.accent} />
            </FocusPressable>
          )}
        />
      </View>
    );
  }

  const offset = app.lyricsOffset(app.current.id);
  const lyricsTime = progressState.currentTime + offset;
  const activeLine = lines[activeLineIndex(lines, lyricsTime)];
  const nextTrack = app.nextInQueue;

  return (
    <View style={styles.stage}>
      <LinearGradient
        colors={[palette[1], colors.bg]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <LinearGradient
        colors={[palette[0], 'transparent']}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 0.7 }}
        style={[StyleSheet.absoluteFill, { opacity: 0.55 }]}
        pointerEvents="none"
      />
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: pct(progress) }]} />
      </View>
      {party ? (
        <View style={isTV ? styles.partyRow : styles.partyColumn}>
          <View style={styles.partyMeta}>
            <Cover track={app.current} size={isTV ? 300 : 150} />
            <Text style={styles.partyTitle} numberOfLines={2}>
              {app.current.title}
            </Text>
            <Text style={styles.partyArtist} numberOfLines={1}>
              {app.current.artist}
            </Text>
            {nextTrack ? (
              <View style={styles.nextBox}>
                <Text style={styles.nextLabel}>Siguiente en la cola</Text>
                <View style={styles.nextRow}>
                  <Cover track={nextTrack} size={isTV ? 64 : 44} />
                  <View style={styles.nextMeta}>
                    <Text style={styles.nextTitle} numberOfLines={1}>
                      {nextTrack.title}
                    </Text>
                    <Text style={styles.nextArtist} numberOfLines={1}>
                      {nextTrack.artist}
                    </Text>
                  </View>
                </View>
              </View>
            ) : (
              <Text style={styles.nextLabel}>Última de la cola</Text>
            )}
          </View>
          <View style={styles.partyLyrics}>
            <LyricsView
              lines={lines}
              currentTime={lyricsTime}
              duration={progressState.duration}
              playing={progressState.playing}
              karaoke
              onSeekLine={(lineTime) => app.seekTo(lineTime - offset)}
              onShareLine={(text) =>
                app.current && shareLyricLine(text, app.current).catch(() => undefined)
              }
            />
          </View>
        </View>
      ) : (
        <>
          <Text style={styles.nowPlaying} numberOfLines={1}>
            {app.current.title} — {app.current.artist}
          </Text>
          <View style={styles.lyricsBox}>
            <LyricsView
              lines={lines}
              currentTime={lyricsTime}
              duration={progressState.duration}
              playing={progressState.playing}
              karaoke
              onSeekLine={(lineTime) => app.seekTo(lineTime - offset)}
              onShareLine={(text) =>
                app.current && shareLyricLine(text, app.current).catch(() => undefined)
              }
            />
          </View>
        </>
      )}
      {syncOpen ? (
        <View style={styles.syncWrap}>
          <LyricsSyncControl lines={lines} />
        </View>
      ) : null}
      <View style={styles.controls}>
        <FocusPressable
          style={styles.playBtn}
          onPress={app.togglePlay}
          accessibilityLabel={progressState.playing ? 'Pausar' : 'Reproducir'}
        >
          <Ionicons name={progressState.playing ? 'pause' : 'play'} size={34} color={colors.text} />
        </FocusPressable>
        <FocusPressable
          style={styles.exitBtn}
          onPress={() => setParty((v) => !v)}
          accessibilityLabel={party ? 'Salir del modo fiesta' : 'Activar modo fiesta'}
        >
          <Ionicons name="sparkles" size={19} color={party ? colors.cyan : colors.text} />
          <Text style={styles.exitText}>Fiesta</Text>
        </FocusPressable>
        {activeLine ? (
          <FocusPressable
            style={styles.exitBtn}
            onPress={() =>
              app.current && shareLyricLine(activeLine.text, app.current).catch(() => undefined)
            }
            accessibilityLabel="Compartir la línea actual"
          >
            <Ionicons name="share-outline" size={19} color={colors.text} />
            <Text style={styles.exitText}>Compartir</Text>
          </FocusPressable>
        ) : null}
        <FocusPressable
          style={styles.exitBtn}
          onPress={() => setSyncOpen((v) => !v)}
          accessibilityLabel="Ajustar sincronía de la letra"
        >
          <Ionicons name="timer-outline" size={19} color={offset !== 0 ? colors.cyan : colors.text} />
          <Text style={styles.exitText}>
            {offset !== 0 ? `${offset > 0 ? '+' : '−'}${Math.abs(offset).toFixed(1)} s` : 'Sincronía'}
          </Text>
        </FocusPressable>
        <FocusPressable style={styles.exitBtn} onPress={active ? onExit : () => setChoosing(true)}>
          <Ionicons name="close" size={20} color={colors.text} />
          <Text style={styles.exitText}>{active ? 'Salir' : 'Elegir otra'}</Text>
        </FocusPressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingTop: isTV ? 28 : 14, paddingHorizontal: 18 },
  title: { color: colors.text, fontSize: isTV ? 38 : 30, fontWeight: '900' },
  subtitle: { color: colors.muted, fontSize: sizes.bodyFont, marginTop: 4, marginBottom: 14 },
  warn: { color: colors.warn, fontSize: sizes.bodyFont, marginBottom: 10 },
  list: { gap: 6, paddingBottom: 24 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 8,
    borderRadius: sizes.cardRadius,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  rowMeta: { flex: 1 },
  rowTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  rowArtist: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  stage: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 20, paddingTop: isTV ? 24 : 12 },
  progressTrack: { height: 4, borderRadius: 2, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
  progressFill: { height: 4, backgroundColor: colors.cyan },
  nowPlaying: {
    color: colors.muted,
    fontSize: sizes.smallFont,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 12,
  },
  lyricsBox: { flex: 1 },
  syncWrap: { paddingTop: 10 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14, paddingVertical: 18, flexWrap: 'wrap' },
  partyRow: { flex: 1, flexDirection: 'row', gap: 28, paddingTop: 18 },
  partyColumn: { flex: 1, paddingTop: 14 },
  partyMeta: { alignItems: 'center', gap: 8, width: isTV ? 340 : undefined },
  partyTitle: { color: colors.text, fontSize: isTV ? 34 : 22, fontWeight: '900', textAlign: 'center' },
  partyArtist: { color: colors.muted, fontSize: isTV ? 22 : 16, textAlign: 'center' },
  partyLyrics: { flex: 1 },
  nextBox: {
    marginTop: 14,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    padding: 12,
    alignSelf: 'stretch',
    gap: 8,
  },
  nextLabel: { color: colors.cyan, fontWeight: '800', fontSize: sizes.smallFont, textTransform: 'uppercase' },
  nextRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  nextMeta: { flex: 1 },
  nextTitle: { color: colors.text, fontWeight: '800', fontSize: isTV ? 20 : 15 },
  nextArtist: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  playBtn: {
    width: isTV ? 84 : 70,
    height: isTV ? 84 : 70,
    borderRadius: 999,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  exitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  exitText: { color: colors.text, fontWeight: '800', fontSize: sizes.bodyFont },
});
