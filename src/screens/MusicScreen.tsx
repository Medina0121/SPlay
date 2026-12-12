// Música: inicio por colecciones (playlists reales de spo) con
// portadas, vistas Todas / Con letra / Más escuchadas / Recientes
// y buscador local. Nada de chips cortados: tarjetas legibles.

import React, { useMemo, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes } from '../theme';
import type { Track } from '../types';
import { useApp } from '../state/AppProvider';
import { pickMusicDirectory } from '../services/library';
import { Cover, FocusPressable } from '../components/ui';

const normalize = (s: string): string =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

type ViewKey = 'inicio' | 'todas' | 'favoritos' | 'con-letra' | 'mas-escuchadas' | 'recientes' | string;

type Card = {
  key: ViewKey;
  name: string;
  detail: string;
  icon: keyof typeof Ionicons.glyphMap;
  coverTrack: Track | null;
  count: number;
};

export const MusicScreen = ({
  onOpenPlayer,
}: {
  onOpenPlayer: () => void;
}): React.JSX.Element => {
  const {
    collections,
    totalTracks,
    withLyrics,
    folderError,
    scanning,
    rescan,
    settings,
    updateSettings,
    playTrack,
    current,
    playing,
    playStats,
    favorites,
    isFavorite,
    toggleFavorite,
    enqueue,
    playNextInQueue,
  } = useApp();
  const [query, setQuery] = useState('');
  const [view, setView] = useState<ViewKey>('inicio');

  const allTracks = useMemo(() => collections.flatMap((c) => c.tracks), [collections]);

  const cards: Card[] = useMemo(() => {
    const played = allTracks.filter((t) => (playStats[t.id]?.count ?? 0) > 0);
    const special: Card[] = [
      {
        key: 'todas',
        name: 'Todas',
        detail: `${totalTracks} canciones`,
        icon: 'library-outline',
        coverTrack: allTracks[0] ?? null,
        count: totalTracks,
      },
      {
        key: 'favoritos',
        name: 'Favoritos',
        detail: favorites.length ? `${favorites.length} con corazón` : 'Toca el corazón de una canción',
        icon: 'heart-outline',
        coverTrack: allTracks.find((t) => favorites.includes(t.id)) ?? null,
        count: favorites.length,
      },
      {
        key: 'con-letra',
        name: 'Con letra',
        detail: `${withLyrics} para cantar`,
        icon: 'text-outline',
        coverTrack: allTracks.find((t) => t.lyricsUri) ?? null,
        count: withLyrics,
      },
      {
        key: 'mas-escuchadas',
        name: 'Más escuchadas',
        detail: played.length ? 'Tu conteo local' : 'Empieza a escuchar',
        icon: 'flame-outline',
        coverTrack:
          [...played].sort(
            (a, b) => (playStats[b.id]?.count ?? 0) - (playStats[a.id]?.count ?? 0),
          )[0] ?? null,
        count: played.length,
      },
      {
        key: 'recientes',
        name: 'Recientes',
        detail: played.length ? 'Lo último que sonó' : 'Aún nada por aquí',
        icon: 'time-outline',
        coverTrack:
          [...played].sort(
            (a, b) => (playStats[b.id]?.lastAt ?? 0) - (playStats[a.id]?.lastAt ?? 0),
          )[0] ?? null,
        count: played.length,
      },
    ];
    const playlists: Card[] = collections.map((c) => ({
      key: c.name,
      name: c.name,
      detail: `${c.tracks.length} canciones · ${c.tracks.filter((t) => t.lyricsUri).length} con letra`,
      icon: 'albums-outline',
      coverTrack: c.tracks[0] ?? null,
      count: c.tracks.length,
    }));
    return [...special, ...playlists];
  }, [allTracks, collections, playStats, totalTracks, withLyrics, favorites]);

  const visible: Track[] = useMemo(() => {
    const q = normalize(query.trim());
    let base: Track[];
    if (q) {
      base = allTracks;
    } else if (view === 'todas') {
      base = allTracks;
    } else if (view === 'favoritos') {
      const order = new Map(favorites.map((id, i) => [id, i]));
      base = allTracks
        .filter((t) => order.has(t.id))
        .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    } else if (view === 'con-letra') {
      base = allTracks.filter((t) => t.lyricsUri);
    } else if (view === 'mas-escuchadas') {
      base = allTracks
        .filter((t) => (playStats[t.id]?.count ?? 0) > 0)
        .sort((a, b) => (playStats[b.id]?.count ?? 0) - (playStats[a.id]?.count ?? 0));
    } else if (view === 'recientes') {
      base = allTracks
        .filter((t) => (playStats[t.id]?.lastAt ?? 0) > 0)
        .sort((a, b) => (playStats[b.id]?.lastAt ?? 0) - (playStats[a.id]?.lastAt ?? 0));
    } else {
      base = collections.find((c) => c.name === view)?.tracks ?? [];
    }
    if (!q) return base;
    return base.filter((t) => normalize(`${t.artist} ${t.title} ${t.collection}`).includes(q));
  }, [query, view, collections, allTracks, playStats, favorites]);

  const searching = query.trim().length > 0;
  const showGrid = view === 'inicio' && !searching;
  const viewTitle =
    view === 'todas'
      ? 'Todas'
      : view === 'favoritos'
        ? 'Favoritos'
      : view === 'con-letra'
        ? 'Con letra'
        : view === 'mas-escuchadas'
          ? 'Más escuchadas'
          : view === 'recientes'
            ? 'Recientes'
            : view;

  const chooseFolder = async (): Promise<void> => {
    const uri = await pickMusicDirectory().catch(() => null);
    if (uri) updateSettings({ musicDirUri: uri });
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.logo}>
          S<Text style={styles.logoAccent}>!</Text>Play
        </Text>
        <Text style={styles.subtitle}>
          {totalTracks} canciones · {withLyrics} con letra
          {scanning ? ' · escaneando…' : ''}
        </Text>
      </View>

      {!settings.musicDirUri ? (
        <View style={styles.empty}>
          <Ionicons name="folder-open-outline" size={44} color={colors.accent} />
          <Text style={styles.emptyTitle}>Elige tu carpeta de música</Text>
          <Text style={styles.emptyText}>
            La que ya usa spo en Termux: Almacenamiento interno › Music › Spotify.
            S!Play la lee tal cual, sin copiar ni duplicar tus canciones.
          </Text>
          <FocusPressable style={styles.primaryBtn} onPress={chooseFolder}>
            <Text style={styles.primaryBtnText}>Elegir carpeta</Text>
          </FocusPressable>
          {isTV ? (
            <Text style={styles.emptyText}>
              En TV el selector de carpeta puede no estar disponible en todos los
              boxes; si no abre, usa Descargas con el servidor por IP.
            </Text>
          ) : null}
        </View>
      ) : null}

      {folderError ? <Text style={styles.error}>{folderError}</Text> : null}

      <View style={styles.searchRow}>
        <Ionicons name="search" size={18} color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Buscar en tu biblioteca"
          placeholderTextColor={colors.muted}
          style={styles.search}
          returnKeyType="search"
          accessibilityLabel="Buscar en tu biblioteca"
        />
        {searching ? (
          <FocusPressable
            style={styles.refreshBtn}
            onPress={() => setQuery('')}
            accessibilityLabel="Limpiar búsqueda"
          >
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </FocusPressable>
        ) : null}
        <FocusPressable style={styles.refreshBtn} onPress={() => rescan()} accessibilityLabel="Re-escanear biblioteca">
          <Ionicons name="refresh" size={18} color={colors.cyan} />
        </FocusPressable>
      </View>

      {showGrid ? (
        <FlatList
          key="grid"
          data={cards}
          numColumns={isTV ? 4 : 2}
          keyExtractor={(item) => item.key}
          contentContainerStyle={styles.grid}
          columnWrapperStyle={styles.gridRow}
          ListHeaderComponent={
            <Text style={styles.sectionTitle}>Tus playlists y colecciones</Text>
          }
          renderItem={({ item }) => (
            <FocusPressable
              style={styles.card}
              onPress={() => setView(item.key)}
              accessibilityLabel={`${item.name}, ${item.detail}`}
            >
              {item.coverTrack ? (
                <Cover track={item.coverTrack} size={isTV ? 150 : 132} />
              ) : (
                <View style={[styles.cardIcon, { width: isTV ? 150 : 132, height: isTV ? 150 : 132 }]}>
                  <Ionicons name={item.icon} size={44} color={colors.accent} />
                </View>
              )}
              <View style={styles.cardMeta}>
                <Ionicons name={item.icon} size={15} color={colors.cyan} />
                <Text style={styles.cardName} numberOfLines={1}>
                  {item.name}
                </Text>
              </View>
              <Text style={styles.cardDetail} numberOfLines={1}>
                {item.detail}
              </Text>
            </FocusPressable>
          )}
        />
      ) : (
        <>
          <View style={styles.listHead}>
            <FocusPressable
              style={styles.backBtn}
              onPress={() => {
                setView('inicio');
                setQuery('');
              }}
              accessibilityLabel="Volver a colecciones"
            >
              <Ionicons name="chevron-back" size={20} color={colors.cyan} />
              <Text style={styles.backText}>Colecciones</Text>
            </FocusPressable>
            <Text style={styles.listTitle} numberOfLines={1}>
              {searching ? `Resultados (${visible.length})` : `${viewTitle} · ${visible.length}`}
            </Text>
          </View>
          <FlatList
            key="list"
            data={visible}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.list}
            initialNumToRender={16}
            windowSize={9}
            ListEmptyComponent={
              settings.musicDirUri ? (
                <Text style={styles.emptyText}>
                  {scanning
                    ? 'Escaneando tu carpeta…'
                    : view === 'favoritos'
                      ? 'Aún no tienes favoritos. Toca el corazón en una canción o en el reproductor.'
                      : view === 'mas-escuchadas' || view === 'recientes'
                        ? 'Todavía no hay reproducciones registradas. Pon una canción y aquí empieza tu conteo.'
                        : 'No hay canciones aquí todavía.'}
                </Text>
              ) : undefined
            }
            renderItem={({ item, index }) => {
              const isCurrent = current?.id === item.id;
              const plays = playStats[item.id]?.count ?? 0;
              return (
                <FocusPressable
                  style={[styles.row, isCurrent && styles.rowCurrent]}
                  onPress={() => {
                    playTrack(visible, index);
                    onOpenPlayer();
                  }}
                  accessibilityLabel={`${item.title}, ${item.artist}`}
                >
                  <Cover track={item} size={isTV ? 60 : 52} />
                  <View style={styles.rowMeta}>
                    <Text style={[styles.rowTitle, isCurrent && styles.rowTitleCurrent]} numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text style={styles.rowArtist} numberOfLines={1}>
                      {item.artist} · {item.collection}
                      {plays > 0 ? ` · ${plays} ${plays === 1 ? 'vez' : 'veces'}` : ''}
                    </Text>
                  </View>
                  <FocusPressable
                    style={styles.rowAction}
                    onPress={() => toggleFavorite(item.id)}
                    accessibilityLabel={isFavorite(item.id) ? `Quitar ${item.title} de favoritos` : `Agregar ${item.title} a favoritos`}
                  >
                    <Ionicons
                      name={isFavorite(item.id) ? 'heart' : 'heart-outline'}
                      size={21}
                      color={isFavorite(item.id) ? colors.accent : colors.muted}
                    />
                  </FocusPressable>
                  <FocusPressable
                    style={styles.rowAction}
                    onPress={() => playNextInQueue(item)}
                    accessibilityLabel={`Reproducir ${item.title} a continuación`}
                  >
                    <Ionicons name="play-forward-outline" size={20} color={colors.muted} />
                  </FocusPressable>
                  <FocusPressable
                    style={styles.rowAction}
                    onPress={() => enqueue(item)}
                    accessibilityLabel={`Agregar ${item.title} a la cola`}
                  >
                    <Ionicons name="add-circle-outline" size={21} color={colors.muted} />
                  </FocusPressable>
                  {item.lyricsUri ? (
                    <View style={styles.lyricsBadge}>
                      <Text style={styles.lyricsBadgeText}>Con letra</Text>
                    </View>
                  ) : null}
                  {isCurrent ? (
                    <Ionicons
                      name={playing ? 'volume-high' : 'pause'}
                      size={20}
                      color={colors.accent}
                    />
                  ) : null}
                </FocusPressable>
              );
            }}
          />
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingTop: isTV ? 28 : 14 },
  header: { paddingHorizontal: 18, marginBottom: 10 },
  logo: { color: colors.text, fontSize: isTV ? 38 : 30, fontWeight: '900' },
  logoAccent: { color: colors.accent },
  subtitle: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  empty: { alignItems: 'center', padding: 24, gap: 10 },
  emptyTitle: { color: colors.text, fontSize: sizes.titleFont, fontWeight: '800' },
  emptyText: { color: colors.muted, fontSize: sizes.bodyFont, textAlign: 'center', padding: 16 },
  primaryBtn: {
    backgroundColor: colors.accent,
    borderRadius: 999,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  primaryBtnText: { color: colors.text, fontWeight: '800', fontSize: sizes.bodyFont },
  error: { color: colors.danger, paddingHorizontal: 18, marginBottom: 8, fontSize: sizes.smallFont },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 14,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
  },
  search: { flex: 1, color: colors.text, fontSize: sizes.bodyFont, paddingVertical: isTV ? 14 : 10 },
  refreshBtn: { padding: 8, borderRadius: 20, borderWidth: 2, borderColor: 'transparent' },
  sectionTitle: {
    color: colors.text,
    fontSize: isTV ? 24 : 18,
    fontWeight: '800',
    marginBottom: 12,
  },
  grid: { paddingHorizontal: 14, paddingTop: 14, paddingBottom: 24 },
  gridRow: { gap: 12, marginBottom: 16 },
  card: {
    flex: 1,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    padding: 10,
    alignItems: 'center',
    gap: 4,
  },
  cardIcon: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceHigh,
    borderRadius: 18,
  },
  cardMeta: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6, maxWidth: '100%' },
  cardName: { color: colors.text, fontSize: isTV ? 19 : 16, fontWeight: '800', flexShrink: 1 },
  cardDetail: { color: colors.muted, fontSize: sizes.smallFont },
  listHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 4,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  backText: { color: colors.cyan, fontWeight: '700', fontSize: sizes.smallFont },
  listTitle: { color: colors.text, fontWeight: '800', fontSize: isTV ? 22 : 17, flex: 1 },
  list: { paddingHorizontal: 14, paddingBottom: 24, gap: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 8,
    borderRadius: sizes.cardRadius,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  rowCurrent: { backgroundColor: colors.surface },
  rowMeta: { flex: 1 },
  rowTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  rowTitleCurrent: { color: colors.accent },
  rowArtist: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  rowAction: {
    width: 38,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 19,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  lyricsBadge: {
    borderColor: colors.cyan,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  lyricsBadgeText: { color: colors.cyan, fontSize: 11, fontWeight: '700' },
});
