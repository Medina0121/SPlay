// Actividad: pegar un link para descargar, operación en curso con
// fase/progreso/ETA/cancelar, e historial. Sin logs crudos: estados
// en lenguaje humano y tercera persona.

import React, { memo, useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { colors, isTV, pct, sizes, spacing } from '../theme';
import { useApp } from '../state/AppProvider';
import { useOperations } from '../state/OperationsProvider';
import {
  estimateEtaSec,
  formatEta,
  formatLocalDateTime,
  formatLocalTime,
  historyStatusOf,
  humanError,
  isEgressLimited,
  isWaitingPhase,
  isYouTubeLimited,
  nextAttemptForEgress,
  operationKindLabel,
  operationWaitText,
  phaseLabel,
  rescueSessionNotice,
  type HistoryEntry,
} from '../services/manifestCore';
import { parseSpotifyKind } from '../services/spoApi';
import { Disclosure, FocusPressable } from '../components/ui';
import { egressSummary, nextExpanded } from '../services/disclosureCore';
import { EgressHealthList } from '../components/EgressHealth';

const HistoryRow = memo(({ item }: { item: HistoryEntry }): React.JSX.Element => {
  // Parcial jamás en verde: algo listo y algo con problema se
  // pinta ámbar, también en entradas viejas guardadas como done.
  const status = historyStatusOf(item);
  return (
    <View style={styles.historyRow}>
      <Ionicons
        name={
          status === 'done'
            ? 'checkmark-circle'
            : status === 'partial'
              ? 'alert-circle'
              : status === 'cancelled'
                ? 'close-circle-outline'
                : 'alert-circle-outline'
        }
        size={24}
        color={
          status === 'done'
            ? colors.ok
            : status === 'partial'
              ? colors.warn
              : status === 'cancelled'
                ? colors.muted
                : colors.danger
        }
      />
      <View style={styles.historyMeta}>
        <Text style={styles.historyTitle} numberOfLines={1}>
          {operationKindLabel(item.kind)} · {item.playlistName}
        </Text>
        <Text style={styles.help}>
          {status === 'done'
            ? `${item.completed} de ${item.total} listas`
            : status === 'partial'
              ? `Parcial: ${item.completed} de ${item.total} listas · ${item.failed} con problema${
                  isEgressLimited(item.errorCode)
                    ? ` · YouTube está limitando esta salida; desde Cuidado se pide de nuevo y espera su ventana${
                        item.nextAttemptAt
                          ? ` · próximo intento a las ${formatLocalTime(item.nextAttemptAt)}`
                          : ''
                      }`
                    : isYouTubeLimited(item.errorCode)
                      ? ' · YouTube bloqueó temporalmente las descargas del servidor de casa; se reintenta más tarde desde Cuidado'
                      : ''
                }`
              : status === 'cancelled'
                ? 'Cancelada; lo guardado se conserva.'
                : humanError(item.errorCode)}
          {' · '}
          {formatLocalDateTime(item.finishedAt)}
        </Text>
      </View>
    </View>
  );
});
HistoryRow.displayName = 'HistoryRow';

export const ActivityScreen = (): React.JSX.Element => {
  const app = useApp();
  const ops = useOperations();
  const [url, setUrl] = useState('');
  const [trackDest, setTrackDest] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const kind = parseSpotifyKind(url);
  const active = ops.active;

  useEffect(() => {
    // Salud de salidas fresca al abrir Actividad.
    ops.refreshCapabilities().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!active && !ops.botCheckRetryAt) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [active, ops.botCheckRetryAt]);
  const botRetryAt =
    ops.botCheckRetryAt !== null && ops.botCheckRetryAt > now
      ? ops.botCheckRetryAt
      : null;

  const paste = async (): Promise<void> => {
    const text = await Clipboard.getStringAsync().catch(() => '');
    if (text) setUrl(text.trim());
  };
  const start = async (): Promise<void> => {
    const trimmed = url.trim();
    if (!trimmed || active) return;
    await ops.startDownload(trimmed, kind === 'track' ? trackDest : null);
    setUrl('');
  };

  const serverText =
    ops.serverMode === 'unpaired'
      ? 'Sin emparejar · Ajustes, Descargas'
      : ops.serverMode === 'v2'
        ? 'Servidor de casa listo'
        : ops.serverMode === 'legacy'
          ? 'Servidor de casa · modo clásico'
          : ops.serverMode === 'unauthorized'
            ? 'Falta el código de acceso · Ajustes, Descargas'
            : ops.serverMode === 'timeout'
              ? 'El servidor de casa tarda en responder'
              : ops.serverMode === 'offline'
                ? 'Sin conexión con el servicio de descargas'
              : ops.serverMode === 'error'
                ? 'El servidor respondió con un error'
                : 'Buscando el servicio de descargas…';

  const activeWaiting = active !== null && isWaitingPhase(active.phase);
  const activeNextAttemptAt =
    active?.nextAttemptAt ??
    nextAttemptForEgress(ops.capabilities?.youtubeEgresses, active?.egressId);
  // Esperando ventana, las que faltan no son «con problema» ni el
  // progreso es 7 de 7: es parcial en curso, no terminal.
  const activePending = active
    ? Math.max(0, active.total - active.completed)
    : 0;
  const percent =
    active && active.total > 0
      ? Math.min(
          100,
          Math.round(
            ((activeWaiting
              ? active.completed
              : active.completed + active.failed) /
              active.total) *
              100,
          ),
        )
      : 0;
  const eta = active ? formatEta(estimateEtaSec(active, now)) : null;

  const header = (
    <View>
      <Text style={styles.title} accessibilityRole="header">
        Actividad
      </Text>
      <View style={styles.serverRow}>
        <View
          style={[
            styles.dot,
            {
              backgroundColor:
                ops.serverMode === 'v2' || ops.serverMode === 'legacy'
                  ? colors.ok
                  : ops.serverMode === 'unknown'
                    ? colors.warn
                    : colors.danger,
            },
          ]}
        />
        <Text style={styles.help}>{serverText}</Text>
        <FocusPressable
          style={styles.iconBtn}
          onPress={() => ops.refreshCapabilities()}
          accessibilityLabel="Reintentar conexión con el servidor"
        >
          <Ionicons name="refresh" size={18} color={colors.cyan} />
        </FocusPressable>
      </View>

      {rescueSessionNotice(ops.capabilities?.rescueSession) ? (
        <Text style={styles.waitText} accessibilityLiveRegion="polite">
          {rescueSessionNotice(ops.capabilities?.rescueSession)}
        </Text>
      ) : null}

      {ops.capabilities?.youtubeEgresses &&
      ops.capabilities.youtubeEgresses.length > 0 ? (
        <Disclosure
          label="Salidas de descarga"
          value={egressSummary(
            ops.capabilities.youtubeEgresses.map((e) => e.state ?? ''),
          )}
          expanded={expanded === 'salidas'}
          onToggle={() => setExpanded((cur) => nextExpanded(cur, 'salidas'))}
        >
          <EgressHealthList
            egresses={ops.capabilities.youtubeEgresses}
            now={now}
          />
        </Disclosure>
      ) : null}

      <View style={styles.downloadBlock}>
        <Text style={styles.cardTitle}>Descargar desde Spotify</Text>
        <View style={styles.inputRow}>
          <TextInput
            value={url}
            onChangeText={setUrl}
            placeholder="Link de playlist, álbum o canción"
            placeholderTextColor={colors.muted}
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="go"
            onSubmitEditing={start}
            accessibilityLabel="Link de Spotify para descargar"
          />
          <FocusPressable style={styles.smallBtn} onPress={paste} accessibilityLabel="Pegar link">
            <Text style={styles.smallBtnText}>Pegar</Text>
          </FocusPressable>
        </View>
        {kind === 'track' ? (
          <View>
            <Text style={styles.help}>Guardar en:</Text>
            <View style={styles.chipsRow}>
              {[null, ...app.collections.map((c) => c.folder)].filter(
                (folder, index, all) => all.indexOf(folder) === index,
              ).map((folder) => {
                const selected = trackDest === folder;
                const label = folder ?? 'Descargas (suelta)';
                return (
                  <FocusPressable
                    key={label}
                    style={[styles.chip, selected && styles.chipSelected]}
                    onPress={() => setTrackDest(folder)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Guardar la canción en ${label}`}
                  >
                    <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                      {label}
                    </Text>
                  </FocusPressable>
                );
              })}
            </View>
          </View>
        ) : null}
        {url.trim() && !kind ? (
          <Text style={styles.error}>
            Ese link no parece de Spotify. Se pega un link de playlist, álbum o canción.
          </Text>
        ) : null}
        {botRetryAt !== null ? (
          <Text style={styles.waitText} accessibilityLiveRegion="polite">
            YouTube bloqueó temporalmente las descargas del servidor de casa;
            no es un problema de la playlist. Se reintenta desde las{' '}
            {formatLocalTime(botRetryAt)}
            : insistir antes solo alarga el bloqueo.
          </Text>
        ) : null}
        <FocusPressable
          style={[
            styles.primaryBtn,
            (!kind ||
              active !== null ||
              ops.serverMode === 'unpaired' ||
              botRetryAt !== null) &&
              styles.btnDisabled,
          ]}
          onPress={start}
          disabled={
            !kind ||
            active !== null ||
            ops.serverMode === 'unpaired' ||
            botRetryAt !== null
          }
          accessibilityLabel={
            botRetryAt !== null
              ? 'Descarga en pausa por bloqueo temporal de YouTube'
              : 'Empezar la descarga'
          }
        >
          <Ionicons name="download" size={20} color={colors.black} />
          <Text style={styles.primaryBtnText}>
            {active
              ? 'Hay una operación en curso'
              : botRetryAt !== null
                ? 'En espera por bloqueo de YouTube'
                : 'Descargar'}
          </Text>
        </FocusPressable>
        <Disclosure
          label="¿Dónde se guarda?"
          expanded={expanded === 'guardado'}
          onToggle={() => setExpanded((cur) => nextExpanded(cur, 'guardado'))}
        >
          <Text style={styles.help}>
            Playlist o álbum se guarda en su propia carpeta dentro de la app,
            sin elegir carpetas. Canción suelta va a Descargas. Si la playlist
            ya está vinculada, se buscan solo las nuevas.
          </Text>
        </Disclosure>
      </View>

      {ops.message ? (
        <View style={styles.messageBox} accessibilityLiveRegion="polite">
          <Text style={styles.messageText}>{ops.message}</Text>
          <FocusPressable
            style={styles.iconBtn}
            onPress={ops.clearMessage}
            accessibilityLabel="Cerrar el aviso"
          >
            <Ionicons name="close" size={18} color={colors.muted} />
          </FocusPressable>
        </View>
      ) : null}

      {active ? (
        <View style={styles.card} accessibilityLiveRegion="polite">
          <Text style={styles.kicker}>{operationKindLabel(active.kind).toUpperCase()}</Text>
          <Text style={styles.cardTitle}>{active.playlistName}</Text>
          <Text style={styles.help}>
            {phaseLabel(active.phase)}
            {active.total > 0
              ? activeWaiting
                ? ` · ${active.completed} de ${active.total} listas${
                    activePending > 0 ? ` · ${activePending} en espera` : ''
                  }`
                : ` · ${active.completed + active.failed} de ${active.total}`
              : ''}
            {eta ? ` · ${eta}` : ''}
            {active.legacy ? ' · modo clásico' : ''}
          </Text>
          {operationWaitText(active.phase, activeNextAttemptAt, now) ? (
            <Text style={styles.waitText} accessibilityLiveRegion="polite">
              {operationWaitText(active.phase, activeNextAttemptAt, now)}
            </Text>
          ) : null}
          {active.currentTitle ? (
            <Text style={styles.help} numberOfLines={1}>
              Ahora: {active.currentTitle}
            </Text>
          ) : null}
          <View
            style={styles.progressTrack}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: percent }}
            accessibilityLabel={`Progreso ${percent} por ciento`}
          >
            <View style={[styles.progressFill, { width: pct(percent) }]} />
          </View>
          <FocusPressable
            style={styles.cancelBtn}
            onPress={() => ops.cancelActive()}
            accessibilityLabel="Cancelar la operación en curso"
          >
            <Text style={styles.cancelText}>Cancelar</Text>
          </FocusPressable>
        </View>
      ) : null}

      <Text style={styles.section} accessibilityRole="header">
        Historial
      </Text>
      {app.manifestRecovered === 'backup' ? (
        <Text style={styles.help}>
          El índice local se recuperó de su respaldo. La música no se tocó.
        </Text>
      ) : null}
    </View>
  );

  return (
    <FlatList
      data={ops.history.filter(
        (item) => item.clientOperationId !== active?.clientOperationId,
      )}
      keyExtractor={(item) => item.clientOperationId}
      contentContainerStyle={styles.list}
      ListHeaderComponent={header}
      ListEmptyComponent={
        <Text style={styles.emptyText}>Sin operaciones todavía.</Text>
      }
      initialNumToRender={10}
      maxToRenderPerBatch={8}
      windowSize={7}
      removeClippedSubviews
      renderItem={({ item }) => <HistoryRow item={item} />}
    />
  );
};

const styles = StyleSheet.create({
  list: {
    paddingHorizontal: isTV ? sizes.tvOverscan : spacing.lg,
    paddingTop: isTV ? 28 : 14,
    paddingBottom: spacing.xl,
    gap: spacing.sm,
  },
  kicker: { color: colors.muted, fontSize: sizes.smallFont, fontWeight: '800', letterSpacing: 0.6 },
  title: { color: colors.text, fontSize: isTV ? 34 : 26, fontWeight: '900', letterSpacing: -0.5 },
  section: {
    color: colors.text,
    fontSize: isTV ? 24 : 18,
    fontWeight: '900',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  serverRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
  dot: { width: 12, height: 12, borderRadius: 6 },
  help: { color: colors.muted, fontSize: sizes.smallFont, lineHeight: isTV ? 22 : 18, flexShrink: 1 },
  error: { color: colors.danger, fontSize: sizes.smallFont },
  waitText: { color: colors.warn, fontSize: sizes.smallFont, lineHeight: isTV ? 22 : 18 },
  iconBtn: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: sizes.touchMin / 2,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  card: {
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing.lg,
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  downloadBlock: {
    gap: spacing.sm,
    marginTop: spacing.xl,
  },
  cardTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '900' },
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
  smallBtn: {
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  smallBtnText: { color: colors.text, fontWeight: '800', fontSize: sizes.smallFont },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.accent,
    borderRadius: 999,
    minHeight: sizes.touchMin,
    paddingHorizontal: 20,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  primaryBtnText: { color: colors.black, fontWeight: '900', fontSize: sizes.bodyFont },
  btnDisabled: { opacity: 0.45 },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  chip: {
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  chipSelected: { borderColor: colors.focus },
  chipText: { color: colors.muted, fontWeight: '700', fontSize: sizes.smallFont },
  chipTextSelected: { color: colors.text },
  messageBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderLeftColor: colors.accent,
    borderLeftWidth: 3,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginTop: spacing.lg,
  },
  messageText: { color: colors.text, flex: 1, fontSize: sizes.bodyFont },
  progressTrack: {
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.bg,
    overflow: 'hidden',
  },
  progressFill: { height: 10, borderRadius: 5, backgroundColor: colors.accent },
  cancelBtn: {
    alignSelf: 'flex-start',
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 18,
    borderRadius: 999,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  cancelText: { color: colors.danger, fontWeight: '800', fontSize: sizes.bodyFont },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing.md,
    minHeight: isTV ? 84 : 68,
  },
  historyMeta: { flex: 1, gap: 2 },
  historyTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  emptyText: { color: colors.muted, fontSize: sizes.bodyFont, padding: spacing.lg, textAlign: 'center' },
});
