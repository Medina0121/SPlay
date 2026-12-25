// Detalle de playlist: mosaico 2x2, estado de vínculo, última
// revisión, Reproducir / Aleatorio / Buscar nuevas, y pestañas
// Canciones / Cuidado. Vincular una carpeta vieja pasa por
// propuesta con emparejamiento único, conflictos a elegir y
// resumen antes de confirmar; nada se mueve ni se borra.

import React, { memo, useEffect, useMemo, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { colors, isTV, sizes, spacing } from '../theme';
import type { Collection, Track } from '../types';
import { useApp } from '../state/AppProvider';
import { useOperations, type LinkProposal } from '../state/OperationsProvider';
import {
  careRepairSummary,
  findPlaylist,
  formatLocalTime,
  isRetryBlocked,
  isWaitingPhase,
  nextAttemptForEgress,
  operationWaitText,
  phaseLabel,
  type CareIssue,
  type ManifestPlaylist,
  type RepairActionType,
} from '../services/manifestCore';
import { Cover, FocusPressable } from './ui';

const formatDate = (at: number | null): string => {
  if (!at) return 'sin revisión todavía';
  const date = new Date(at);
  const today = new Date();
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  if (sameDay) return 'hoy';
  const months = [
    'ene', 'feb', 'mar', 'abr', 'may', 'jun',
    'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
  ];
  const year =
    date.getFullYear() === today.getFullYear() ? '' : ` de ${date.getFullYear()}`;
  return `${date.getDate()} ${months[date.getMonth()]}${year}`;
};

// Mosaico 2x2 con portadas reales; si faltan, bloques de cartel.
export const PlaylistMosaic = memo(
  ({ tracks, size }: { tracks: Track[]; size: number }): React.JSX.Element => {
    const cell = Math.floor((size - 4) / 2);
    const covers = tracks.slice(0, 4);
    const palette = [colors.accent, colors.cyan, colors.surfaceHigh, colors.focus];
    return (
      <View
        style={[styles.mosaic, { width: size, height: size }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {[0, 1, 2, 3].map((i) =>
          covers[i] ? (
            <Cover key={i} track={covers[i]} size={cell} />
          ) : (
            <View
              key={i}
              style={[
                styles.mosaicCell,
                { width: cell, height: cell, backgroundColor: palette[i] },
              ]}
            >
              <Ionicons name="musical-note" size={cell * 0.4} color={colors.bg} />
            </View>
          ),
        )}
      </View>
    );
  },
);
PlaylistMosaic.displayName = 'PlaylistMosaic';

type Props = {
  collection: Collection;
  onPlayTrack: (list: Track[], index: number) => void;
  onOpenPlayer: () => void;
};

export const PlaylistDetail = ({
  collection,
  onPlayTrack,
  onOpenPlayer,
}: Props): React.JSX.Element => {
  const app = useApp();
  const ops = useOperations();
  const [tab, setTab] = useState<'canciones' | 'cuidado'>('canciones');
  const [linkUrl, setLinkUrl] = useState('');
  const [proposal, setProposal] = useState<LinkProposal | null>(null);
  const [choices, setChoices] = useState<Record<string, string | null>>({});
  const [selectedTrack, setSelectedTrack] = useState<string | null>(null);
  const [busyLink, setBusyLink] = useState(false);
  // Reloj lento para que la espera por bot-check se levante sola
  // al llegar la hora, sin salir y volver a entrar.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // Al abrir, capabilities frescas: PO token recién activo
    // levanta la espera local sin esperar la hora guardada.
    ops.refreshCapabilities().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!ops.botCheckRetryAt || ops.botCheckRetryAt <= Date.now()) {
      return undefined;
    }
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [ops.botCheckRetryAt]);

  const playlist: ManifestPlaylist | null = collection.playlistLocalId
    ? findPlaylist(app.manifest, collection.playlistLocalId)
    : null;
  const issues = useMemo(
    () => (playlist ? ops.careFor(playlist, now) : []),
    [ops, playlist, now],
  );
  // Header, pestaña y Reparar todo cuentan desde las mismas
  // tarjetas deduplicadas: una canción, un pendiente.
  const repair = useMemo(() => careRepairSummary(issues), [issues]);
  const repairActions = repair.actions;
  const botRetryAt =
    ops.botCheckRetryAt !== null && ops.botCheckRetryAt > now
      ? ops.botCheckRetryAt
      : null;

  const tracks = collection.tracks;
  const withLyrics = tracks.filter((t) => t.lyricsUri).length;
  const activeHere =
    ops.active !== null &&
    playlist !== null &&
    ops.active.playlistLocalId === playlist.localId;
  // Servidor nuevo con salidas: Reparar/descargar se pide ya y el
  // servidor encola/espera ventana. La espera local por pista solo
  // frena contra servidor viejo, donde insistir alarga el bloqueo.
  const hasEgressContract = Array.isArray(ops.capabilities?.youtubeEgresses);
  const egressLimited = (ops.capabilities?.youtubeEgresses ?? []).some(
    (egress) => {
      const state = (egress.state ?? '').toLowerCase();
      return (
        state === 'limited' || state === 'egress_limited' ||
        state === 'waiting' || state === 'waiting_window' ||
        state === 'cooldown' || state === 'bot_check'
      );
    },
  );
  // Misma hora en detalle, Cuidado y Actividad: la del job
  // reconciliado, o la de su salida en capabilities si el job no
  // la trajo. Sin hora la espera parecía parcial terminal.
  const activeNextAttemptAt =
    ops.active?.nextAttemptAt ??
    nextAttemptForEgress(
      ops.capabilities?.youtubeEgresses,
      ops.active?.egressId,
    );
  const activeWaiting =
    ops.active !== null && isWaitingPhase(ops.active.phase);
  const egressNextAttemptAt = nextAttemptForEgress(
    ops.capabilities?.youtubeEgresses,
    null,
  );

  const playAll = (): void => {
    if (tracks.length === 0) return;
    onPlayTrack(tracks, 0);
    onOpenPlayer();
  };
  const playShuffle = (): void => {
    if (tracks.length === 0) return;
    if (!app.shuffle) app.toggleShuffle();
    onPlayTrack(tracks, Math.floor(Math.random() * tracks.length));
    onOpenPlayer();
  };

  const pasteLink = async (): Promise<void> => {
    const text = await Clipboard.getStringAsync().catch(() => '');
    if (text) setLinkUrl(text.trim());
  };
  const propose = async (): Promise<void> => {
    if (!linkUrl.trim() || busyLink) return;
    setBusyLink(true);
    const result = await ops.proposeLink(collection.name, linkUrl.trim());
    setBusyLink(false);
    if (result) {
      setProposal(result);
      setChoices({});
    }
  };
  const confirm = async (): Promise<void> => {
    if (!proposal) return;
    await ops.confirmLink(proposal, choices);
    setProposal(null);
    setLinkUrl('');
    setTab('cuidado');
  };

  const trackAction = (
    songId: string,
    type: RepairActionType,
  ): void => {
    if (!playlist) return;
    ops.repairPlaylist(playlist.localId, [{ songId, type }]).catch(() => undefined);
  };

  const header = (
    <View>
      <View style={styles.head}>
        <PlaylistMosaic tracks={tracks} size={isTV ? 168 : 128} />
        <View style={styles.headMeta}>
          <Text style={styles.kicker}>
            {playlist?.linked ? 'PLAYLIST VINCULADA' : 'PLAYLIST EN ESTE DISPOSITIVO'}
          </Text>
          <Text style={styles.title} accessibilityRole="header">
            {collection.name}
          </Text>
          <Text style={styles.detail}>
            {tracks.length} {tracks.length === 1 ? 'canción' : 'canciones'} ·{' '}
            {withLyrics} con letra
          </Text>
          <Text style={styles.detail}>
            {playlist?.linked
              ? `Última revisión: ${formatDate(playlist.lastCheckedAt)}`
              : 'Sin vínculo con el origen: no se revisan canciones nuevas ni faltantes.'}
          </Text>
          {issues.length > 0 ? (
            <Text style={styles.careBadge}>
              Cuidado: {issues.length}{' '}
              {issues.length === 1 ? 'pendiente' : 'pendientes'}
            </Text>
          ) : playlist?.linked ? (
            <Text style={styles.okBadge}>Sin pendientes de cuidado</Text>
          ) : null}
          {botRetryAt !== null ? (
            <Text style={styles.careBadge}>
              Descargas en pausa: YouTube bloqueó temporalmente el servidor
              de casa. Se reintenta desde las {formatLocalTime(botRetryAt)}.
            </Text>
          ) : null}
          {ops.active ? (
            <Text style={styles.careBadge} accessibilityLiveRegion="polite">
              {phaseLabel(ops.active.phase)}: {ops.active.playlistName}.{' '}
              {operationWaitText(
                ops.active.phase,
                activeNextAttemptAt,
                now,
              ) ?? 'Se sigue o se cancela desde Actividad.'}
            </Text>
          ) : null}
          {!ops.active && egressLimited ? (
            <Text style={styles.careBadge}>
              YouTube está limitando una salida de descarga. Reparar y buscar
              nuevas se pueden pedir igual: la operación queda en cola y
              espera su ventana.
              {egressNextAttemptAt !== null
                ? ` Próximo intento a las ${formatLocalTime(egressNextAttemptAt, now)}.`
                : ''}
            </Text>
          ) : null}
          {ops.message ? (
            <View style={styles.messageBox} accessibilityLiveRegion="polite">
              <Text style={styles.messageText}>{ops.message}</Text>
            </View>
          ) : null}
        </View>
      </View>

      <View style={styles.actions}>
        <FocusPressable
          style={[styles.primaryBtn, tracks.length === 0 && styles.btnDisabled]}
          onPress={playAll}
          disabled={tracks.length === 0}
          accessibilityLabel={`Reproducir ${collection.name}`}
        >
          <Ionicons name="play" size={20} color={colors.black} />
          <Text style={styles.primaryBtnText}>Reproducir</Text>
        </FocusPressable>
        <FocusPressable
          style={[styles.secondaryBtn, tracks.length === 0 && styles.btnDisabled]}
          onPress={playShuffle}
          disabled={tracks.length === 0}
          accessibilityLabel={`Reproducir ${collection.name} en aleatorio`}
        >
          <Ionicons name="shuffle" size={20} color={colors.cyan} />
          <Text style={styles.secondaryBtnText}>Aleatorio</Text>
        </FocusPressable>
        {playlist?.linked ? (
          <FocusPressable
            style={[
              styles.secondaryBtn,
              (activeHere || ops.starting || botRetryAt !== null) && styles.btnDisabled,
            ]}
            onPress={() => ops.refreshPlaylist(playlist.localId)}
            disabled={activeHere || ops.starting || botRetryAt !== null}
            accessibilityLabel={
              botRetryAt !== null
                ? `Buscar nuevas en pausa hasta las ${formatLocalTime(botRetryAt)} por bloqueo temporal de YouTube`
                : 'Buscar canciones nuevas en el origen'
            }
          >
            <Ionicons name="refresh" size={20} color={colors.accent} />
            <Text style={styles.secondaryBtnText}>
              {ops.starting ? 'Comprobando…' : activeHere ? 'Buscando…' : 'Buscar nuevas'}
            </Text>
          </FocusPressable>
        ) : null}
      </View>

      {!playlist?.linked ? (
        <View style={styles.linkBox}>
          <Text style={styles.linkTitle}>Vincular con su playlist de origen</Text>
          <Text style={styles.help}>
            Se pega el link y la app compara sin descargar ni mover nada: reconoce
            las canciones que ya están, marca las faltantes y deja elegir en caso
            de duda. Lo que no corresponda se conserva como local.
          </Text>
          <View style={styles.inputRow}>
            <TextInput
              value={linkUrl}
              onChangeText={setLinkUrl}
              placeholder="Link de la playlist o álbum"
              placeholderTextColor={colors.muted}
              style={styles.input}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Link de la playlist de origen"
            />
            <FocusPressable style={styles.smallBtn} onPress={pasteLink} accessibilityLabel="Pegar link">
              <Text style={styles.smallBtnText}>Pegar</Text>
            </FocusPressable>
          </View>
          <FocusPressable
            style={[styles.primaryBtn, (!linkUrl.trim() || busyLink) && styles.btnDisabled]}
            onPress={propose}
            disabled={!linkUrl.trim() || busyLink}
            accessibilityLabel="Comparar con la playlist de origen"
          >
            <Text style={styles.primaryBtnText}>
              {busyLink ? 'Comparando…' : 'Comparar sin descargar'}
            </Text>
          </FocusPressable>
          {proposal ? (
            <View style={styles.proposal}>
              <Text style={styles.linkTitle}>Resumen de la comparación</Text>
              <Text style={styles.help}>
                {proposal.matched.length} reconocidas · {proposal.missingCount}{' '}
                faltantes · {proposal.conflicts.length} en duda ·{' '}
                {proposal.localOnlyFiles.length} solo locales (se conservan).
              </Text>
              {proposal.conflicts.map((conflict) => (
                <View key={conflict.songId} style={styles.conflict}>
                  <Text style={styles.conflictTitle}>{conflict.title}</Text>
                  <Text style={styles.help}>
                    Hay más de un archivo posible. Se elige uno o se deja sin
                    vincular; no se adivina.
                  </Text>
                  {conflict.candidates.map((candidate) => {
                    const selected = choices[conflict.songId] === candidate;
                    return (
                      <FocusPressable
                        key={candidate}
                        style={[styles.choiceBtn, selected && styles.choiceSelected]}
                        onPress={() =>
                          setChoices((prev) => ({ ...prev, [conflict.songId]: candidate }))
                        }
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        accessibilityLabel={`Vincular ${conflict.title} con ${candidate}`}
                      >
                        <Ionicons
                          name={selected ? 'radio-button-on' : 'radio-button-off'}
                          size={20}
                          color={selected ? colors.focus : colors.muted}
                        />
                        <Text style={styles.choiceText} numberOfLines={1}>
                          {candidate}
                        </Text>
                      </FocusPressable>
                    );
                  })}
                  <FocusPressable
                    style={[
                      styles.choiceBtn,
                      choices[conflict.songId] === null && styles.choiceSelected,
                    ]}
                    onPress={() =>
                      setChoices((prev) => ({ ...prev, [conflict.songId]: null }))
                    }
                    accessibilityRole="radio"
                    accessibilityState={{ selected: choices[conflict.songId] === null }}
                    accessibilityLabel={`Dejar ${conflict.title} sin vincular`}
                  >
                    <Ionicons
                      name={
                        choices[conflict.songId] === null
                          ? 'radio-button-on'
                          : 'radio-button-off'
                      }
                      size={20}
                      color={choices[conflict.songId] === null ? colors.focus : colors.muted}
                    />
                    <Text style={styles.choiceText}>Dejar sin vincular</Text>
                  </FocusPressable>
                </View>
              ))}
              <View style={styles.actions}>
                <FocusPressable
                  style={styles.primaryBtn}
                  onPress={confirm}
                  accessibilityLabel="Confirmar vínculo de la playlist"
                >
                  <Text style={styles.primaryBtnText}>Confirmar vínculo</Text>
                </FocusPressable>
                <FocusPressable
                  style={styles.secondaryBtn}
                  onPress={() => setProposal(null)}
                  accessibilityLabel="Cancelar la vinculación"
                >
                  <Text style={styles.secondaryBtnText}>Cancelar</Text>
                </FocusPressable>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={styles.tabs} accessibilityRole="tablist">
        {(
          [
            { key: 'canciones', label: 'Canciones' },
            {
              key: 'cuidado',
              label: issues.length > 0 ? `Cuidado (${issues.length})` : 'Cuidado',
            },
          ] as const
        ).map((item) => {
          const selected = tab === item.key;
          return (
            <FocusPressable
              key={item.key}
              style={[styles.tabBtn, selected && styles.tabSelected]}
              onPress={() => setTab(item.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={item.label}
            >
              <Text style={[styles.tabText, selected && styles.tabTextSelected]}>
                {item.label}
              </Text>
            </FocusPressable>
          );
        })}
      </View>
    </View>
  );

  if (tab === 'cuidado') {
    return (
      <FlatList
        data={issues}
        keyExtractor={(item) => `${item.songId}:${item.kind}:${item.action ?? ''}`}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <>
            {header}
            <View style={styles.careHead}>
              <Text style={styles.help}>
                {playlist?.linked
                  ? `Última revisión: ${formatDate(playlist.lastCheckedAt)}. Reparar descarga solo lo pedido y guarda respaldo de lo que reemplaza.`
                  : 'Sin vínculo no hay revisión remota. Solo se muestran pendientes locales cuando la playlist se vincula.'}
              </Text>
              {issues.length > 0 ? (
                <Text style={styles.help}>
                  {issues.length}{' '}
                  {issues.length === 1 ? 'pendiente' : 'pendientes'} ·{' '}
                  {repairActions.length}{' '}
                  {repairActions.length === 1 ? 'reparable' : 'reparables'}
                  {repair.blockedCount > 0
                    ? ` · ${repair.blockedCount} en espera por el bloqueo temporal de YouTube`
                    : ''}
                  .
                </Text>
              ) : null}
              {activeHere && activeWaiting ? (
                <Text style={styles.waitText} accessibilityLiveRegion="polite">
                  {operationWaitText(
                    ops.active?.phase ?? 'waiting-window',
                    activeNextAttemptAt,
                    now,
                  )}{' '}
                  Las tarjetas de abajo son esa misma operación en curso, no
                  un parcial terminado.
                </Text>
              ) : repair.blockedCount > 0 && repair.retryAt !== null ? (
                <Text style={styles.waitText} accessibilityLiveRegion="polite">
                  YouTube bloqueó temporalmente las descargas del servidor de
                  casa; no es un problema de la playlist. Esas reparaciones
                  se habilitan a las {formatLocalTime(repair.retryAt)}: insistir
                  antes solo alarga el bloqueo. Revisar y buscar letra sí se
                  puede.
                </Text>
              ) : null}
              {playlist?.linked ? (
                <View style={styles.actions}>
                  <FocusPressable
                    style={[styles.secondaryBtn, (activeHere || ops.starting) && styles.btnDisabled]}
                    onPress={() => ops.checkPlaylist(playlist.localId)}
                    disabled={activeHere || ops.starting}
                    accessibilityLabel="Revisar la playlist contra el origen sin descargar"
                  >
                    <Ionicons name="search" size={18} color={colors.cyan} />
                    <Text style={styles.secondaryBtnText}>Revisar</Text>
                  </FocusPressable>
                  {repairActions.length > 0 ? (
                    <FocusPressable
                      style={[
                        styles.primaryBtn,
                        (activeHere || ops.starting || repair.enabled.length === 0) &&
                          styles.btnDisabled,
                      ]}
                      onPress={() =>
                        ops.repairPlaylist(playlist.localId, repair.enabled)
                      }
                      disabled={activeHere || ops.starting || repair.enabled.length === 0}
                      accessibilityLabel={
                        repair.enabled.length === 0 && repair.retryAt !== null
                          ? `Reparar todo en espera hasta las ${formatLocalTime(repair.retryAt)} por bloqueo temporal de YouTube`
                          : `Reparar ${repair.enabled.length} de ${repairActions.length} pendientes`
                      }
                    >
                      <Text style={styles.primaryBtnText}>
                        {ops.starting
                          ? 'Comprobando…'
                          : repair.blockedCount > 0 && repair.enabled.length > 0
                            ? `Reparar todo (${repair.enabled.length} de ${repairActions.length})`
                            : `Reparar todo (${repairActions.length})`}
                      </Text>
                    </FocusPressable>
                  ) : null}
                </View>
              ) : null}
            </View>
          </>
        }
        ListEmptyComponent={
          <Text style={styles.emptyText}>
            {playlist?.linked
              ? 'Sin pendientes: audio y letras están completos según la última revisión.'
              : 'Nada que revisar todavía.'}
          </Text>
        }
        initialNumToRender={10}
        maxToRenderPerBatch={8}
        windowSize={7}
        removeClippedSubviews
        renderItem={({ item }) => (
          <CareRow
            issue={item}
            disabled={activeHere || ops.starting}
            onAction={
              item.action && playlist
                ? () => trackAction(item.songId, item.action as RepairActionType)
                : null
            }
          />
        )}
      />
    );
  }

  return (
    <FlatList
      data={tracks}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.list}
      ListHeaderComponent={header}
      ListEmptyComponent={
        <Text style={styles.emptyText}>
          Sin canciones guardadas todavía. En Cuidado se ven las faltantes y se
          descargan desde ahí.
        </Text>
      }
      initialNumToRender={12}
      maxToRenderPerBatch={8}
      windowSize={7}
      removeClippedSubviews
      renderItem={({ item, index }) => {
        const manifestTrack = playlist?.tracks.find((t) => t.songId === item.songId);
        const expanded = selectedTrack === item.id;
        const downloadBlocked =
          botRetryAt !== null ||
          (!hasEgressContract &&
            isRetryBlocked(manifestTrack?.lastFailure ?? null, now));
        return (
          <View style={styles.rowWrap}>
            <View style={[styles.row, app.current?.id === item.id && styles.rowCurrent]}>
              <FocusPressable
                style={styles.rowMain}
                onPress={() => {
                  onPlayTrack(tracks, index);
                  onOpenPlayer();
                }}
                accessibilityLabel={`${item.title}, ${item.artist}`}
                accessibilityHint="Reproducir esta canción"
              >
                <Cover track={item} size={isTV ? 60 : 48} />
                <View style={styles.rowMeta}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={styles.rowArtist} numberOfLines={1}>
                    {item.artist}
                    {item.lyricsUri
                      ? ' · Con letra'
                      : item.plainLyricsUri
                        ? ' · Letra sin sincronizar'
                        : ' · Sin letra'}
                  </Text>
                </View>
              </FocusPressable>
              <FocusPressable
                style={styles.rowAction}
                onPress={() => app.toggleFavorite(item.id)}
                accessibilityLabel={
                  app.isFavorite(item.id)
                    ? `Quitar ${item.title} de favoritos`
                    : `Agregar ${item.title} a favoritos`
                }
                accessibilityState={{ selected: app.isFavorite(item.id) }}
              >
                <Ionicons
                  name={app.isFavorite(item.id) ? 'heart' : 'heart-outline'}
                  size={21}
                  color={app.isFavorite(item.id) ? colors.accent : colors.muted}
                />
              </FocusPressable>
              <FocusPressable
                style={styles.rowAction}
                onPress={() => setSelectedTrack(expanded ? null : item.id)}
                accessibilityLabel={`Acciones para ${item.title}`}
                accessibilityState={{ expanded }}
              >
                <Ionicons name="ellipsis-horizontal" size={21} color={colors.muted} />
              </FocusPressable>
            </View>
            {expanded ? (
              <View style={styles.trackActions}>
                {playlist?.linked && item.songId ? (
                  <>
                    <FocusPressable
                      style={styles.smallBtn}
                      onPress={() => trackAction(item.songId as string, 'lyrics')}
                      accessibilityLabel={`Buscar la letra de ${item.title}`}
                    >
                      <Text style={styles.smallBtnText}>Buscar letra</Text>
                    </FocusPressable>
                    <FocusPressable
                      style={[styles.smallBtn, downloadBlocked && styles.btnDisabled]}
                      onPress={() =>
                        trackAction(item.songId as string, 'download-missing')
                      }
                      disabled={downloadBlocked}
                      accessibilityLabel={`Volver a descargar ${item.title}`}
                    >
                      <Text style={styles.smallBtnText}>Volver a descargar</Text>
                    </FocusPressable>
                    <FocusPressable
                      style={[styles.smallBtn, downloadBlocked && styles.btnDisabled]}
                      onPress={() =>
                        trackAction(item.songId as string, 'replace-audio')
                      }
                      disabled={downloadBlocked}
                      accessibilityLabel={`No es la versión correcta: reemplazar ${item.title}`}
                    >
                      <Text style={styles.smallBtnText}>No es la versión</Text>
                    </FocusPressable>
                    {downloadBlocked && botRetryAt !== null ? (
                      <Text style={styles.waitText}>
                        Descarga en pausa hasta las {formatLocalTime(botRetryAt)} por
                        el bloqueo temporal de YouTube.
                      </Text>
                    ) : null}
                  </>
                ) : (
                  <Text style={styles.help}>
                    Al vincular la playlist se habilitan letra, re-descarga y
                    reemplazo por canción.
                  </Text>
                )}
                <Text style={styles.help}>
                  Archivo: {item.fileName}
                  {manifestTrack?.quality?.bitrateKbps
                    ? ` · ${Math.round(manifestTrack.quality.bitrateKbps)} kbps`
                    : ''}
                  {manifestTrack?.localOnly ? ' · Solo local' : ''}
                </Text>
              </View>
            ) : null}
          </View>
        );
      }}
    />
  );
};

const CareRow = memo(
  ({
    issue,
    disabled,
    onAction,
  }: {
    issue: CareIssue;
    disabled: boolean;
    onAction: (() => void) | null;
  }): React.JSX.Element => (
    <View style={styles.careRow}>
      <Ionicons
        name={
          issue.kind === 'missing-audio' || issue.kind === 'failed'
            ? 'cloud-download-outline'
            : issue.kind === 'missing-lyrics' || issue.kind === 'plain-lyrics'
              ? 'text-outline'
              : issue.kind === 'wrong-version'
                ? 'swap-horizontal-outline'
                : issue.kind === 'low-quality'
                  ? 'cellular-outline'
                  : issue.kind === 'duplicate'
                    ? 'copy-outline'
                    : 'phone-portrait-outline'
        }
        size={22}
        color={issue.action ? colors.warn : colors.muted}
      />
      <View style={styles.rowMeta}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {issue.title}
        </Text>
        <Text style={styles.help}>{issue.detail}</Text>
        {issue.retryAt !== null && (issue.blocked || issue.waiting) ? (
          <Text style={styles.waitText}>
            {issue.waiting
              ? `En curso: próximo intento a las ${formatLocalTime(issue.retryAt)}.`
              : `Esperando ventana hasta las ${formatLocalTime(issue.retryAt)}.`}
          </Text>
        ) : null}
      </View>
      {onAction ? (
        <FocusPressable
          style={[
            styles.smallBtn,
            (disabled || issue.blocked) && styles.btnDisabled,
          ]}
          onPress={onAction}
          disabled={disabled || issue.blocked}
          accessibilityLabel={
            issue.blocked && issue.retryAt !== null
              ? `${issue.title} en espera hasta las ${formatLocalTime(issue.retryAt)} por bloqueo temporal de YouTube`
              : `Reparar ${issue.title}: ${issue.detail}`
          }
        >
          <Text style={styles.smallBtnText}>
            {issue.blocked
              ? 'Esperando ventana'
              : issue.action === 'lyrics'
                ? 'Letra'
                : issue.action === 'replace-audio'
                  ? 'Reemplazar'
                  : 'Descargar'}
          </Text>
        </FocusPressable>
      ) : null}
    </View>
  ),
);
CareRow.displayName = 'CareRow';

const styles = StyleSheet.create({
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl, gap: spacing.xs + 2 },
  head: { flexDirection: 'row', gap: spacing.lg, paddingTop: spacing.md, flexWrap: 'wrap' },
  mosaic: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, borderRadius: sizes.cardRadius },
  mosaicCell: { borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  headMeta: { flex: 1, minWidth: 200, gap: spacing.xs, justifyContent: 'center' },
  kicker: { color: colors.cyan, fontSize: sizes.smallFont, fontWeight: '900', letterSpacing: 1 },
  title: { color: colors.text, fontSize: isTV ? 34 : 26, fontWeight: '900' },
  detail: { color: colors.muted, fontSize: sizes.bodyFont },
  careBadge: { color: colors.warn, fontSize: sizes.bodyFont, fontWeight: '800' },
  okBadge: { color: colors.ok, fontSize: sizes.bodyFont, fontWeight: '700' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.accent,
    borderRadius: 999,
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 20,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  primaryBtnText: { color: colors.black, fontWeight: '900', fontSize: sizes.bodyFont },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceHigh,
    borderRadius: 999,
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 18,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  secondaryBtnText: { color: colors.text, fontWeight: '800', fontSize: sizes.bodyFont },
  btnDisabled: { opacity: 0.45 },
  linkBox: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    padding: spacing.lg,
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  linkTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '900' },
  help: { color: colors.muted, fontSize: sizes.smallFont, lineHeight: isTV ? 22 : 18 },
  inputRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  input: {
    flex: 1,
    color: colors.text,
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 999,
    minHeight: sizes.touchMin,
    paddingHorizontal: 16,
    fontSize: sizes.bodyFont,
  },
  smallBtn: {
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  smallBtnText: { color: colors.cyan, fontWeight: '800', fontSize: sizes.smallFont },
  proposal: { gap: spacing.sm, marginTop: spacing.sm },
  conflict: {
    backgroundColor: colors.bg,
    borderRadius: sizes.cardRadius,
    padding: spacing.md,
    gap: spacing.xs,
  },
  conflictTitle: { color: colors.text, fontWeight: '800', fontSize: sizes.bodyFont },
  choiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: sizes.touchMin,
    paddingHorizontal: spacing.md,
    borderRadius: sizes.cardRadius,
    borderWidth: 3,
    borderColor: 'transparent',
    backgroundColor: colors.surface,
  },
  choiceSelected: { borderColor: colors.focus },
  choiceText: { color: colors.text, flex: 1, fontSize: sizes.smallFont },
  tabs: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg, marginBottom: spacing.sm },
  tabBtn: {
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 18,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  tabSelected: { backgroundColor: colors.surfaceHigh, borderColor: colors.accent },
  tabText: { color: colors.muted, fontWeight: '800', fontSize: sizes.bodyFont },
  tabTextSelected: { color: colors.text },
  careHead: { gap: spacing.xs, marginBottom: spacing.sm },
  messageBox: {
    backgroundColor: colors.surfaceHigh,
    borderColor: colors.warn,
    borderWidth: 1,
    borderRadius: 12,
    padding: spacing.md,
    marginTop: spacing.sm,
  },
  messageText: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  waitText: { color: colors.warn, fontSize: sizes.smallFont, lineHeight: isTV ? 22 : 18 },
  careRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: sizes.cardRadius,
    padding: spacing.md,
    minHeight: isTV ? 84 : 72,
  },
  emptyText: { color: colors.muted, fontSize: sizes.bodyFont, padding: spacing.lg, textAlign: 'center' },
  rowWrap: { gap: spacing.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: isTV ? 92 : 78,
    paddingHorizontal: spacing.xs,
    borderRadius: sizes.cardRadius,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  rowCurrent: { backgroundColor: colors.surface, borderColor: colors.accent },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: sizes.touchMin,
    borderRadius: sizes.cardRadius,
    borderWidth: 3,
    borderColor: 'transparent',
    paddingHorizontal: spacing.xs,
  },
  rowMeta: { flex: 1, gap: 2 },
  rowTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  rowArtist: { color: colors.muted, fontSize: sizes.smallFont },
  rowAction: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: sizes.touchMin / 2,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  trackActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    alignItems: 'center',
  },
});
