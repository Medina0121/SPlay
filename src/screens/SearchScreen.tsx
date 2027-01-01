// Buscar: catálogo del servidor de casa (Deezer público vía spo).
// Vista previa de 30 s en el reproductor de siempre; descargar
// pregunta carpeta destino y al terminar suena completa. Una
// parada de foco por fila: tocar abre las acciones de esa canción.

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  LayoutAnimation,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { colors, isTV, sizes, spacing } from '../theme';
import { useApp } from '../state/AppProvider';
import { useOperations } from '../state/OperationsProvider';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { accentFill, FocusPressable } from '../components/ui';
import { getCoverPalette, peekCoverPalette } from '../services/palette';
import { hexWithAlpha } from '../services/paletteCore';
import {
  catalogTitleOf,
  findInLibraryIndex,
  libraryIndexOf,
  formatDuration,
  previewTrackOf,
  pushRecentSearch,
  sanitizeRecentSearches,
  RECENT_SEARCHES_KEY,
  SEARCH_SUGGESTIONS,
  type CatalogAlbum,
  type CatalogArtist,
  type CatalogTrack,
  type SearchType,
} from '../services/searchCore';
import {
  errorCodeOf,
  getAlbumTracks,
  getArtistTop,
  getChartTracks,
  searchCatalog,
} from '../services/spoApi';
import { humanError } from '../services/manifestCore';

type Row =
  | { kind: 'track'; track: CatalogTrack }
  | { kind: 'album'; album: CatalogAlbum }
  | { kind: 'artist'; artist: CatalogArtist };

// Identidad mínima por género: un punto de color propio, sin
// convertir la pantalla en confeti.
const GENRE_DOTS: Record<string, string> = {
  Cumbia: '#F59E0B',
  Banda: '#EAB308',
  'Reguetón': '#FF2E88',
  'Rock en español': '#EF4444',
  Pop: '#EC4899',
  'Norteño': '#A16207',
  'Electrónica': '#22D3EE',
  Baladas: '#A78BFA',
};

const TYPE_LABELS: { type: SearchType; label: string }[] = [
  { type: 'track', label: 'Canciones' },
  { type: 'album', label: 'Álbumes' },
  { type: 'artist', label: 'Artistas' },
];

const CoverImage = memo(
  ({ uri, size }: { uri: string | null; size: number }): React.JSX.Element =>
    uri ? (
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: size * 0.14 }}
        contentFit="cover"
        cachePolicy="memory-disk"
      />
    ) : (
      <View
        style={[
          styles.coverFallback,
          { width: size, height: size, borderRadius: size * 0.14 },
        ]}
      >
        <Ionicons name="musical-note" size={size * 0.4} color={colors.muted} />
      </View>
    ),
);
CoverImage.displayName = 'CoverImage';


// Fila de canción memoizada: al expandir una, las demás no se
// re-renderizan. Sin FadeIn por fila: el escalonado hacía que
// botones y colores llegaran tarde al tocar.
const TrackRow = memo(({
  track,
  index,
  idle,
  expanded,
  previewing,
  downloading,
  inLibrary,
  tintColor,
  onToggle,
  onLayoutRow,
  children,
}: {
  track: CatalogTrack;
  index: number;
  idle: boolean;
  expanded: boolean;
  previewing: boolean;
  downloading: boolean;
  inLibrary: boolean;
  tintColor: string | null;
  onToggle: (track: CatalogTrack, index: number) => void;
  onLayoutRow: (index: number, y: number, height: number) => void;
  children: React.ReactNode;
}): React.JSX.Element => {
  const stateLabel = inLibrary
    ? 'Ya en tu biblioteca'
    : downloading
      ? 'Descargando…'
      : previewing
        ? 'Vista previa sonando'
        : null;
  const duration = formatDuration(track.durationSec);
  return (
    <View
      onLayout={(e: LayoutChangeEvent) =>
        onLayoutRow(index, e.nativeEvent.layout.y, e.nativeEvent.layout.height)
      }
      style={
        expanded || previewing
          ? [styles.rowWrap, { backgroundColor: tintColor ?? colors.surfaceHigh }]
          : undefined
      }
    >
      <FocusPressable
        style={styles.row}
        onPress={() => onToggle(track, index)}
        onPressIn={() => {
          // La paleta empieza a calcularse al apoyar el dedo,
          // no después de soltar: el tinte llega con la expansión.
          const synthetic = previewTrackOf({ ...track, previewUrl: track.previewUrl ?? 'x' });
          if (synthetic && !peekCoverPalette(synthetic.id)) {
            getCoverPalette(synthetic).catch(() => undefined);
          }
        }}
        accessibilityLabel={`${catalogTitleOf(track)}, ${track.artist}${stateLabel ? `. ${stateLabel}` : ''}`}
        accessibilityState={{ expanded }}
      >
        {idle ? (
          <Text style={[styles.rank, index < 3 ? styles.rankTop : null]}>{index + 1}</Text>
        ) : null}
        <CoverImage uri={track.coverUrl} size={isTV ? 80 : 64} />
        <View style={styles.rowMeta}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {catalogTitleOf(track)}
          </Text>
          <Text style={styles.rowArtist} numberOfLines={1}>
            {track.artist}
          </Text>
          <Text style={styles.rowSub} numberOfLines={1}>
            {[track.album, duration].filter(Boolean).join(' · ')}
          </Text>
          {stateLabel ? (
            <Text style={inLibrary ? styles.inLibrary : styles.stateAccent}>{stateLabel}</Text>
          ) : null}
        </View>
        <Ionicons
          name={
            inLibrary
              ? 'checkmark-circle'
              : downloading
                ? 'hourglass-outline'
                : previewing
                  ? 'volume-high'
                  : track.previewUrl
                    ? 'play-circle-outline'
                    : 'download-outline'
          }
          size={24}
          color={inLibrary ? colors.ok : previewing ? colors.accent : colors.muted}
        />
      </FocusPressable>
      {children}
    </View>
  );
});
TrackRow.displayName = 'TrackRow';

export const SearchScreen = (): React.JSX.Element => {
  const app = useApp();
  const ops = useOperations();
  const [query, setQuery] = useState('');
  const [type, setType] = useState<SearchType>('track');
  const [rows, setRows] = useState<Row[]>([]);
  const [context, setContext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [selected, setSelected] = useState<CatalogTrack | null>(null);
  const [chart, setChart] = useState<CatalogTrack[]>([]);
  const [chartError, setChartError] = useState<string | null>(null);
  const [recents, setRecents] = useState<string[]>([]);
  const [choosingDest, setChoosingDest] = useState(false);
  const [newFolder, setNewFolder] = useState('');
  const [tintFor, setTintFor] = useState<{ id: number; color: string } | null>(null);
  const listRef = useRef<FlatList<Row>>(null);
  const scrollOffset = useRef(0);
  const viewportH = useRef(0);
  const rowLayout = useRef(new Map<number, { y: number; height: number }>());

  const libraryIndex = useMemo(() => libraryIndexOf(app.collections), [app.collections]);
  const folders = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const collection of app.collections) {
      const folder = collection.folder || collection.name;
      if (folder && folder !== 'Descargas' && !seen.has(folder)) {
        seen.add(folder);
        out.push(folder);
      }
    }
    return out.sort((a, b) => a.localeCompare(b, 'es'));
  }, [app.collections]);

  // Buscar no amanece muerto: lo más escuchado del catálogo y las
  // búsquedas recientes locales, sin esperar a que se escriba nada.
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(RECENT_SEARCHES_KEY)
      .then((raw) => {
        if (alive && raw) setRecents(sanitizeRecentSearches(JSON.parse(raw)));
      })
      .catch(() => undefined);
    if (app.baseUrl) {
      getChartTracks(app.baseUrl, app.settings.accessCode)
        .then((tracks) => {
          if (alive) setChart(tracks);
        })
        .catch((err) => {
          if (alive) setChartError(humanError(errorCodeOf(err)));
        });
    }
    return () => {
      alive = false;
    };
  }, [app.baseUrl, app.settings.accessCode]);

  const runSearch = useCallback(
    async (nextType: SearchType, override?: string): Promise<void> => {
      const q = (override ?? query).trim();
      if (q.length < 2) {
        setError('Se escribe al menos dos letras para buscar.');
        return;
      }
      if (!app.baseUrl) {
        setError(
          'Este dispositivo aún no está emparejado. La invitación se pega en Ajustes, Descargas.',
        );
        return;
      }
      setLoading(true);
      setError(null);
      setSelected(null);
      setChoosingDest(false);
      setContext(null);
      try {
        const found = await searchCatalog(
          app.baseUrl,
          q,
          nextType,
          app.settings.accessCode,
        );
        setRows(
          nextType === 'track'
            ? found.tracks.map((track) => ({ kind: 'track' as const, track }))
            : nextType === 'album'
              ? found.albums.map((album) => ({ kind: 'album' as const, album }))
              : found.artists.map((artist) => ({
                  kind: 'artist' as const,
                  artist,
                })),
        );
        setSearched(true);
        setRecents((prev) => {
          const next = pushRecentSearch(prev, q);
          AsyncStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next)).catch(
            () => undefined,
          );
          return next;
        });
      } catch (err) {
        setRows([]);
        setError(humanError(errorCodeOf(err)));
      } finally {
        setLoading(false);
      }
    },
    [app.baseUrl, app.settings.accessCode, query],
  );

  const openAlbum = useCallback(
    async (album: CatalogAlbum): Promise<void> => {
      if (!app.baseUrl) return;
      setLoading(true);
      setError(null);
      try {
        const tracks = await getAlbumTracks(
          app.baseUrl,
          album.deezerId,
          app.settings.accessCode,
        );
        setRows(tracks.map((track) => ({ kind: 'track' as const, track })));
        setContext(album.title);
        setType('track');
      } catch (err) {
        setError(humanError(errorCodeOf(err)));
      } finally {
        setLoading(false);
      }
    },
    [app.baseUrl, app.settings.accessCode],
  );

  const openArtist = useCallback(
    async (artist: CatalogArtist): Promise<void> => {
      if (!app.baseUrl) return;
      setLoading(true);
      setError(null);
      try {
        const tracks = await getArtistTop(
          app.baseUrl,
          artist.deezerId,
          app.settings.accessCode,
        );
        setRows(tracks.map((track) => ({ kind: 'track' as const, track })));
        setContext(artist.name);
        setType('track');
      } catch (err) {
        setError(humanError(errorCodeOf(err)));
      } finally {
        setLoading(false);
      }
    },
    [app.baseUrl, app.settings.accessCode],
  );

  // Tinte de la portada de la fila abierta o sonando: lavado
  // sutil detrás de esa fila, no de toda la lista.
  const tintTrack = selected;
  useEffect(() => {
    let alive = true;
    if (!tintTrack?.coverUrl) return;
    const tintId = tintTrack.deezerId;
    const synthetic = previewTrackOf({ ...tintTrack, previewUrl: tintTrack.previewUrl ?? 'x' });
    if (!synthetic) return;
    if (peekCoverPalette(synthetic.id)) return;
    getCoverPalette(synthetic)
      .then((found) => {
        if (alive) setTintFor({ id: tintId, color: hexWithAlpha(found.colors[0], 0.32) });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [tintTrack]);

  const animateLayout = useCallback((): void => {
    // Corta y solo de layout: los botones existen desde el
    // primer frame, no aparecen desvanecidos después.
    LayoutAnimation.configureNext({
      duration: 180,
      update: { type: 'easeInEaseOut' },
    });
  }, []);

  // Tocar una fila la expande en su lugar; tocar la misma la
  // cierra. Si la expansión queda bajo el mini-reproductor, la
  // lista se acomoda lo justo, sin mandar a nadie arriba.
  const selectedRef = useRef<CatalogTrack | null>(null);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);
  const toggleTrack = useCallback(
    (track: CatalogTrack, index: number): void => {
      animateLayout();
      const opening = selectedRef.current?.deezerId !== track.deezerId;
      setSelected(opening ? track : null);
      setChoosingDest(false);
      if (opening) {
        setTimeout(() => {
          const layout = rowLayout.current.get(index);
          if (!layout || !viewportH.current) return;
          const bottom = layout.y + layout.height;
          const visibleBottom = scrollOffset.current + viewportH.current - 150;
          if (bottom > visibleBottom) {
            listRef.current?.scrollToIndex({
              index,
              animated: true,
              viewPosition: 0.32,
            });
          }
        }, 200);
      }
    },
    [animateLayout],
  );

  const onLayoutRow = useCallback((index: number, y: number, height: number): void => {
    rowLayout.current.set(index, { y, height });
  }, []);

  const downloadTo = useCallback(
    async (destFolder: string | null): Promise<void> => {
      if (!selected) return;
      const track = selected;
      setSelected(null);
      setChoosingDest(false);
      setNewFolder('');
      await ops.startSearchDownload(track, destFolder);
    },
    [ops, selected],
  );

  const selectedLocal = selected ? findInLibraryIndex(selected, libraryIndex) : null;
  const idle = !searched && !context;
  const shownRows: Row[] = idle
    ? chart.map((track) => ({ kind: 'track' as const, track }))
    : rows;
  const statusText = loading
    ? 'Buscando…'
    : error
      ? error
      : context
        ? context
        : searched && rows.length === 0
          ? 'Sin resultados para esa búsqueda.'
          : idle && chart.length > 0
            ? 'Lo más escuchado ahora.'
            : 'Canción, artista o álbum.';

  // Acciones de la canción abierta, debajo de su fila: sin
  // repetir portada ni título, que la fila ya los muestra.
  const renderExpansion = useCallback((): React.JSX.Element | null => {
    if (!selected) return null;
    return (
                <View style={styles.panel}>
                  {!choosingDest ? (
                    <View style={styles.actions}>
                      {selectedLocal ? (
                        <FocusPressable
                          style={styles.primaryBtn}
                          onPress={() => app.playTrack([selectedLocal], 0)}
                          accessibilityLabel="Reproducir la de tu biblioteca"
                        >
                          <Ionicons name="play" size={18} color={colors.text} />
                          <Text style={styles.actionText}>Reproducir</Text>
                        </FocusPressable>
                      ) : (
                        <>
                          {selected.previewUrl ? (
                            <FocusPressable
                              style={styles.primaryBtn}
                              onPress={() => {
                                const preview = previewTrackOf(selected);
                                if (preview) app.playTrack([preview], 0);
                              }}
                              accessibilityLabel="Escuchar vista previa de 30 segundos"
                            >
                              <Ionicons name="play" size={18} color={colors.text} />
                              <Text style={styles.actionText}>Vista previa</Text>
                            </FocusPressable>
                          ) : (
                            <Text style={styles.rowSub}>
                              Esta canción no trae vista previa.
                            </Text>
                          )}
                          <FocusPressable
                            style={styles.actionBtn}
                            onPress={() => { animateLayout(); setChoosingDest(true); }}
                            accessibilityLabel="Descargar"
                          >
                            <Ionicons name="download-outline" size={18} color={colors.text} />
                            <Text style={styles.actionText}>Descargar</Text>
                          </FocusPressable>
                        </>
                      )}
                      <FocusPressable
                        style={styles.textBtn}
                        onPress={() => { animateLayout(); setSelected(null); }}
                        accessibilityLabel="Cerrar"
                      >
                        <Text style={styles.actionText}>Cerrar</Text>
                      </FocusPressable>
                    </View>
                  ) : (
                    <View style={styles.destList}>
                      <Text style={styles.panelTitle}>¿Dónde se guarda?</Text>
                      {folders.map((folder) => (
                        <FocusPressable
                          key={folder}
                          style={styles.destRow}
                          onPress={() => downloadTo(folder)}
                          accessibilityLabel={`Guardar en ${folder}`}
                        >
                          <Ionicons name="folder-outline" size={20} color={colors.muted} />
                          <Text style={styles.actionText}>{folder}</Text>
                        </FocusPressable>
                      ))}
                      <FocusPressable
                        style={styles.destRow}
                        onPress={() => downloadTo(null)}
                        accessibilityLabel="Guardar en Descargas"
                      >
                        <Ionicons name="download-outline" size={20} color={colors.muted} />
                        <Text style={styles.actionText}>Descargas</Text>
                      </FocusPressable>
                      <View style={styles.inputRow}>
                        <TextInput
                          style={styles.input}
                          value={newFolder}
                          onChangeText={setNewFolder}
                          placeholder="Carpeta nueva"
                          placeholderTextColor={colors.muted}
                          accessibilityLabel="Nombre de carpeta nueva"
                        />
                        <FocusPressable
                          style={styles.searchBtn}
                          onPress={() => {
                            const name = newFolder.trim();
                            if (name) downloadTo(name);
                          }}
                          accessibilityLabel="Guardar en carpeta nueva"
                        >
                          <Ionicons name="add" size={20} color={colors.text} />
                        </FocusPressable>
                      </View>
                      <FocusPressable
                        style={styles.actionBtn}
                        onPress={() => { animateLayout(); setChoosingDest(false); }}
                        accessibilityLabel="Volver"
                      >
                        <Text style={styles.actionText}>Volver</Text>
                      </FocusPressable>
                    </View>
                  )}
                  {ops.active ? (
                    <Text style={styles.rowSub}>
                      Descargando… el avance se ve en Actividad.
                    </Text>
                  ) : null}
                </View>
    );
  }, [animateLayout, app, choosingDest, downloadTo, folders, newFolder, ops.active, selected, selectedLocal]);

  const currentId = app.current?.id;
  const renderRow = useCallback(
    ({ item, index }: { item: Row; index: number }): React.JSX.Element => {
      if (item.kind === 'album') {
        return (
          <FocusPressable
            style={styles.row}
            onPress={() => openAlbum(item.album)}
            accessibilityLabel={`Álbum ${item.album.title}`}
          >
            <CoverImage uri={item.album.coverUrl} size={isTV ? 80 : 64} />
            <View style={styles.rowMeta}>
              <Text style={styles.rowTitle} numberOfLines={1}>
                {item.album.title}
              </Text>
              <Text style={styles.rowSub} numberOfLines={1}>
                {[item.album.artist, item.album.trackCount ? `${item.album.trackCount} canciones` : null]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.muted} />
          </FocusPressable>
        );
      }
      if (item.kind === 'artist') {
        return (
          <FocusPressable
            style={styles.row}
            onPress={() => openArtist(item.artist)}
            accessibilityLabel={`Artista ${item.artist.name}`}
          >
            <CoverImage uri={item.artist.coverUrl} size={isTV ? 80 : 64} />
            <View style={styles.rowMeta}>
              <Text style={styles.rowTitle} numberOfLines={1}>
                {item.artist.name}
              </Text>
              <Text style={styles.rowSub} numberOfLines={1}>
                {item.artist.albumCount
                  ? `${item.artist.albumCount} álbumes`
                  : 'Artista'}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.muted} />
          </FocusPressable>
        );
      }
      const track = item.track;
      const expanded = selected?.deezerId === track.deezerId;
      const peekedTint = peekCoverPalette(`preview:${track.deezerId}`);
      return (
        <TrackRow
          track={track}
          index={index}
          idle={idle}
          expanded={expanded}
          previewing={currentId === `preview:${track.deezerId}`}
          downloading={ops.active?.url === `https://www.deezer.com/track/${track.deezerId}`}
          inLibrary={findInLibraryIndex(track, libraryIndex) !== null}
          tintColor={
            peekedTint
              ? hexWithAlpha(peekedTint.colors[0], 0.32)
              : tintFor?.id === track.deezerId
                ? tintFor.color
                : null
          }
          onToggle={toggleTrack}
          onLayoutRow={onLayoutRow}
        >
          {expanded ? renderExpansion() : null}
        </TrackRow>
      );
    },
    [
      currentId,
      idle,
      libraryIndex,
      onLayoutRow,
      openAlbum,
      openArtist,
      ops.active?.url,
      renderExpansion,
      selected,
      tintFor,
      toggleTrack,
    ],
  );

  return (
    <FlatList
      ref={listRef}
      data={shownRows}
      onLayout={(e: LayoutChangeEvent) => {
        viewportH.current = e.nativeEvent.layout.height;
      }}
      onScroll={(e: NativeSyntheticEvent<NativeScrollEvent>) => {
        scrollOffset.current = e.nativeEvent.contentOffset.y;
      }}
      scrollEventThrottle={32}
      onScrollToIndexFailed={() => undefined}
      keyExtractor={(item) =>
        item.kind === 'track'
          ? `t${item.track.deezerId}`
          : item.kind === 'album'
            ? `a${item.album.deezerId}`
            : `r${item.artist.deezerId}`
      }
      renderItem={renderRow}
      initialNumToRender={12}
      maxToRenderPerBatch={8}
      windowSize={7}
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <View style={styles.header}>
          <Text style={styles.title}>Buscar</Text>
          <Text style={error ? styles.error : styles.status} accessibilityLiveRegion="polite">
            {statusText}
          </Text>
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              value={query}
              onChangeText={setQuery}
              placeholder="Canción, artista o álbum"
              placeholderTextColor={colors.muted}
              returnKeyType="search"
              onSubmitEditing={() => runSearch(type)}
              accessibilityLabel="Buscar canción, artista o álbum"
            />
            <FocusPressable
              style={styles.searchBtn}
              onPress={() => runSearch(type)}
              accessibilityLabel="Buscar"
            >
              <Ionicons name="search" size={20} color={colors.text} />
            </FocusPressable>
          </View>
          <View style={styles.chips}>
            {TYPE_LABELS.map(({ type: chipType, label }) => (
              <FocusPressable
                key={chipType}
                style={[styles.chip, type === chipType ? styles.chipActive : null]}
                onPress={() => {
                  setType(chipType);
                  if (query.trim().length >= 2) runSearch(chipType);
                }}
                accessibilityLabel={label}
                accessibilityState={{ selected: type === chipType }}
              >
                <Text
                  style={[
                    styles.chipText,
                    type === chipType ? styles.chipTextActive : null,
                  ]}
                >
                  {label}
                </Text>
              </FocusPressable>
            ))}
          </View>
          {idle && recents.length > 0 ? (
            <View style={styles.suggestBlock}>
              <Text style={styles.sectionTitle}>Búsquedas recientes</Text>
              <View style={styles.chipsWrap}>
                {recents.map((recent) => (
                  <FocusPressable
                    key={recent}
                    style={styles.chip}
                    onPress={() => {
                      setQuery(recent);
                      setType('track');
                      runSearch('track', recent);
                    }}
                    accessibilityLabel={`Buscar ${recent}`}
                  >
                    <Ionicons name="time-outline" size={15} color={colors.muted} />
                    <Text style={styles.chipText}>{recent}</Text>
                  </FocusPressable>
                ))}
              </View>
            </View>
          ) : null}
          {idle ? (
            <View style={styles.suggestBlock}>
              <Text style={styles.sectionTitle}>Para explorar</Text>
              <View style={styles.chipsWrap}>
                {SEARCH_SUGGESTIONS.map((suggestion) => (
                  <FocusPressable
                    key={suggestion}
                    style={styles.chip}
                    onPress={() => {
                      setQuery(suggestion);
                      setType('track');
                      runSearch('track', suggestion);
                    }}
                    accessibilityLabel={`Buscar ${suggestion}`}
                  >
                    <View
                      style={[
                        styles.genreDot,
                        { backgroundColor: GENRE_DOTS[suggestion] ?? colors.accent },
                      ]}
                    />
                    <Text style={styles.chipText}>{suggestion}</Text>
                  </FocusPressable>
                ))}
              </View>
              {chart.length > 0 ? (
                <Text style={styles.sectionTitle}>Lo más escuchado</Text>
              ) : chartError ? (
                <Text style={styles.rowSub}>
                  No se pudo cargar lo más escuchado. La búsqueda sigue funcionando.
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      }
    />
  );
};

const styles = StyleSheet.create({
  list: {
    paddingHorizontal: isTV ? sizes.tvOverscan : spacing.lg,
    paddingTop: isTV ? 28 : 14,
    paddingBottom: spacing.xl,
  },
  header: { gap: spacing.sm, marginBottom: spacing.sm },
  title: {
    color: colors.text,
    fontSize: isTV ? 34 : 30,
    fontWeight: '900',
    letterSpacing: -0.5,
  },
  status: { color: colors.muted, fontSize: sizes.smallFont },
  error: { color: colors.danger, fontSize: sizes.smallFont },
  inputRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  input: {
    flex: 1,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: 999,
    minHeight: sizes.touchMin,
    paddingHorizontal: 16,
    fontSize: sizes.bodyFont,
  },
  searchBtn: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: sizes.touchMin / 2,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  chips: { flexDirection: 'row', gap: spacing.sm },
  chip: {
    minHeight: sizes.touchMin,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  chipActive: { backgroundColor: colors.surfaceHigh },
  chipText: { color: colors.muted, fontSize: sizes.smallFont, fontWeight: '700' },
  chipTextActive: { color: colors.text },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowMeta: { flex: 1, gap: 2 },
  rowTitle: { color: colors.text, fontSize: isTV ? 19 : 16, fontWeight: '800' },
  rowArtist: { color: colors.text, fontSize: sizes.smallFont + 1, fontWeight: '600', opacity: 0.88 },
  rank: {
    color: colors.muted,
    fontSize: 15,
    fontWeight: '900',
    width: 26,
    textAlign: 'center',
  },
  rowPlaying: { backgroundColor: colors.surface },
  rowWrap: { borderRadius: 16, paddingHorizontal: 8, marginHorizontal: -8 },
  rankTop: { color: colors.accent },
  genreDot: { width: 8, height: 8, borderRadius: 4 },
  stateAccent: { color: colors.accent, fontSize: sizes.smallFont, fontWeight: '700' },
  sectionTitle: {
    color: colors.text,
    fontSize: isTV ? 20 : 17,
    fontWeight: '900',
    marginTop: spacing.sm,
  },
  suggestBlock: { gap: spacing.sm },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  rowSub: { color: colors.muted, fontSize: sizes.smallFont },
  inLibrary: { color: colors.ok, fontSize: sizes.smallFont, fontWeight: '700' },
  coverFallback: {
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panel: {
    gap: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.md,
    paddingLeft: isTV ? 106 : 90,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 18,
    borderRadius: 999,
    backgroundColor: accentFill,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  textBtn: {
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  panelTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '900' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  actionText: { color: colors.text, fontSize: sizes.smallFont, fontWeight: '700' },
  destList: { gap: spacing.xs },
  destRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: sizes.touchMin,
    paddingHorizontal: spacing.sm,
    borderRadius: 12,
    borderWidth: 3,
    borderColor: 'transparent',
  },
});
