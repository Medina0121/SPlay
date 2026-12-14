// Cola visible editable: siguientes, subir/bajar con botones,
// quitar y tocar para saltar. Sin drag: en TV no hay dedo y en
// celular los botones son más seguros.
// En TV cada fila es UNA parada de foco (la canción): subir,
// bajar y quitar solo se enfocan en la fila en edición, que se
// abre manteniendo presionado OK sobre la fila y se cierra con
// atrás. Recorrer la cola con el control no pasa por 4 botones
// por canción.

import React, { memo, useCallback, useState } from 'react';
import { FlatList, Modal, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes } from '../theme';
import type { Track } from '../types';
import { useApp, useBackHandler } from '../state/AppProvider';
import { Cover, FocusPressable } from './ui';

type QueueRowProps = {
  item: Track;
  index: number;
  isCurrent: boolean;
  isEditing: boolean;
  isFirst: boolean;
  isLast: boolean;
  onJump: (index: number) => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onRemove: (index: number) => void;
  onEdit: (index: number) => void;
};

const QueueRow = memo(({
  item,
  index,
  isCurrent,
  isEditing,
  isFirst,
  isLast,
  onJump,
  onMove,
  onRemove,
  onEdit,
}: QueueRowProps): React.JSX.Element => {
  // En celular los botones siempre están; en TV solo en edición.
  const actionsFocusable = !isTV || isEditing;
  return (
    <View style={[styles.row, isCurrent && styles.rowCurrent, isEditing && styles.rowEditing]}>
      <FocusPressable
        style={styles.rowMain}
        onPress={() => onJump(index)}
        onLongPress={isTV ? () => onEdit(index) : undefined}
        hasTVPreferredFocus={isTV && isCurrent && !isEditing}
        accessibilityLabel={
          `Saltar a ${item.title}, ${item.artist}` +
          (isCurrent ? '. Sonando ahora' : '') +
          (isTV ? '. OK prolongado: editar la fila' : '')
        }
        accessibilityState={{ selected: isCurrent }}
      >
        <Cover track={item} size={isTV ? 56 : 48} />
        <View style={styles.rowMeta}>
          <Text style={[styles.rowTitle, isCurrent && styles.rowTitleCurrent]} numberOfLines={1}>
            {item.title}
          </Text>
          <Text style={styles.rowArtist} numberOfLines={1}>
            {item.artist} · {item.collection}
          </Text>
          {isCurrent ? <Text style={styles.nowBadge}>▶ Sonando ahora</Text> : null}
        </View>
      </FocusPressable>
      <FocusPressable
        style={styles.smallBtn}
        onPress={() => onMove(index, -1)}
        disabled={isFirst}
        focusable={actionsFocusable}
        accessible={actionsFocusable}
        hasTVPreferredFocus={isTV && isEditing && !isFirst}
        accessibilityLabel={`Subir ${item.title} en la cola`}
      >
        <Ionicons name="chevron-up" size={20} color={isFirst ? colors.border : colors.cyan} />
      </FocusPressable>
      <FocusPressable
        style={styles.smallBtn}
        onPress={() => onMove(index, 1)}
        disabled={isLast}
        focusable={actionsFocusable}
        accessible={actionsFocusable}
        accessibilityLabel={`Bajar ${item.title} en la cola`}
      >
        <Ionicons name="chevron-down" size={20} color={isLast ? colors.border : colors.cyan} />
      </FocusPressable>
      <FocusPressable
        style={styles.smallBtn}
        onPress={() => onRemove(index)}
        focusable={actionsFocusable}
        accessible={actionsFocusable}
        accessibilityLabel={`Quitar ${item.title} de la cola`}
      >
        <Ionicons name="trash-outline" size={19} color={colors.danger} />
      </FocusPressable>
    </View>
  );
});
QueueRow.displayName = 'QueueRow';

export const QueuePanel = ({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}): React.JSX.Element => {
  const app = useApp();
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const { queueJump, queueMove, queueRemove } = app;
  const onJump = useCallback((index: number): void => queueJump(index), [queueJump]);
  const onMove = useCallback(
    (index: number, direction: -1 | 1): void => queueMove(index, direction),
    [queueMove],
  );
  const onRemove = useCallback(
    (index: number): void => {
      setEditingIndex(null);
      queueRemove(index);
    },
    [queueRemove],
  );
  const onEdit = useCallback((index: number): void => setEditingIndex(index), []);

  // Atrás cierra primero la edición de fila; si no hay edición,
  // el Modal se encarga de cerrar el panel (onRequestClose).
  useBackHandler(() => {
    if (editingIndex !== null) {
      setEditingIndex(null);
      return true;
    }
    return false;
  }, visible);

  const close = useCallback((): void => {
    setEditingIndex(null);
    onClose();
  }, [onClose]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} transparent>
      <View style={styles.backdrop}>
        <View style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.head}>
            <View style={styles.headMeta}>
              <Text style={styles.title}>Cola</Text>
              <Text style={styles.subtitle}>
                {app.queue.length} {app.queue.length === 1 ? 'canción' : 'canciones'}
                {app.shuffle ? ' · aleatorio activado' : ''}
                {app.repeat !== 'off' ? ` · repetir ${app.repeat === 'one' ? 'una' : 'todo'}` : ''}
                {isTV ? ' · OK prolongado en una fila abre su edición' : ''}
              </Text>
            </View>
            <FocusPressable
              style={styles.iconBtn}
              onPress={close}
              hasTVPreferredFocus={isTV && app.queue.length === 0}
              accessibilityLabel="Cerrar cola"
            >
              <Ionicons name="close" size={24} color={colors.text} />
            </FocusPressable>
          </View>
          <FlatList
            data={app.queue}
            initialNumToRender={14}
            maxToRenderPerBatch={10}
            windowSize={7}
            removeClippedSubviews
            keyExtractor={(item, index) => `${item.id}-${index}`}
            extraData={`${app.currentIndex}-${editingIndex ?? -1}`}
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              <Text style={styles.empty}>
                Cola vacía. Las canciones se agregan desde la biblioteca.
              </Text>
            }
            renderItem={({ item, index }) => (
              <QueueRow
                item={item}
                index={index}
                isCurrent={index === app.currentIndex}
                isEditing={editingIndex === index}
                isFirst={index === 0}
                isLast={index === app.queue.length - 1}
                onJump={onJump}
                onMove={onMove}
                onRemove={onRemove}
                onEdit={onEdit}
              />
            )}
          />
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.62)', justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '86%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderColor: colors.border,
    borderWidth: 1,
    paddingHorizontal: isTV ? 28 : 16,
    paddingTop: 16,
    paddingBottom: 22,
  },
  head: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  headMeta: { flex: 1 },
  title: { color: colors.text, fontSize: isTV ? 28 : 21, fontWeight: '900' },
  subtitle: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  iconBtn: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
  },
  list: { gap: 6, paddingBottom: 12 },
  empty: { color: colors.muted, fontSize: sizes.bodyFont, textAlign: 'center', padding: 20 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    padding: 6,
    borderRadius: sizes.cardRadius,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  rowCurrent: { backgroundColor: colors.surfaceHigh },
  // Edición visible sin depender solo del color de foco.
  rowEditing: { borderColor: colors.cyan, borderStyle: 'dashed' },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderRadius: 10,
    minHeight: sizes.touchMin,
  },
  rowMeta: { flex: 1 },
  rowTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  rowTitleCurrent: { color: colors.accent, fontWeight: '900' },
  rowArtist: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  nowBadge: { color: colors.cyan, fontSize: sizes.smallFont, fontWeight: '800', marginTop: 2 },
  smallBtn: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
  },
});
