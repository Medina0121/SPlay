// Cola visible editable: siguientes, subir/bajar con botones
// (foco TV compatible), quitar y tocar para saltar. Sin drag:
// en TV no hay dedo y en celular los botones son más seguros.

import React from 'react';
import { FlatList, Modal, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes } from '../theme';
import { useApp } from '../state/AppProvider';
import { Cover, FocusPressable } from './ui';

export const QueuePanel = ({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}): React.JSX.Element => {
  const app = useApp();
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} transparent>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.head}>
            <View style={styles.headMeta}>
              <Text style={styles.title}>Cola</Text>
              <Text style={styles.subtitle}>
                {app.queue.length} canciones
                {app.shuffle ? ' · aleatorio activado' : ''}
                {app.repeat !== 'off' ? ` · repetir ${app.repeat === 'one' ? 'una' : 'todo'}` : ''}
              </Text>
            </View>
            <FocusPressable style={styles.iconBtn} onPress={onClose} accessibilityLabel="Cerrar cola">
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
            extraData={app.currentIndex}
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              <Text style={styles.empty}>
                La cola está vacía. Pon una canción o agrégala desde la biblioteca.
              </Text>
            }
            renderItem={({ item, index }) => {
              const isCurrent = index === app.currentIndex;
              return (
                <View style={[styles.row, isCurrent && styles.rowCurrent]}>
                  <FocusPressable
                    style={styles.rowMain}
                    onPress={() => app.queueJump(index)}
                    accessibilityLabel={`Saltar a ${item.title}, ${item.artist}`}
                  >
                    <Cover track={item} size={isTV ? 56 : 48} />
                    <View style={styles.rowMeta}>
                      <Text style={[styles.rowTitle, isCurrent && styles.rowTitleCurrent]} numberOfLines={1}>
                        {isCurrent ? '▶ ' : ''}{item.title}
                      </Text>
                      <Text style={styles.rowArtist} numberOfLines={1}>
                        {item.artist} · {item.collection}
                      </Text>
                    </View>
                  </FocusPressable>
                  <FocusPressable
                    style={styles.smallBtn}
                    onPress={() => app.queueMove(index, -1)}
                    disabled={index === 0}
                    accessibilityLabel={`Subir ${item.title} en la cola`}
                  >
                    <Ionicons name="chevron-up" size={20} color={index === 0 ? colors.border : colors.cyan} />
                  </FocusPressable>
                  <FocusPressable
                    style={styles.smallBtn}
                    onPress={() => app.queueMove(index, 1)}
                    disabled={index === app.queue.length - 1}
                    accessibilityLabel={`Bajar ${item.title} en la cola`}
                  >
                    <Ionicons
                      name="chevron-down"
                      size={20}
                      color={index === app.queue.length - 1 ? colors.border : colors.cyan}
                    />
                  </FocusPressable>
                  <FocusPressable
                    style={styles.smallBtn}
                    onPress={() => app.queueRemove(index)}
                    accessibilityLabel={`Quitar ${item.title} de la cola`}
                  >
                    <Ionicons name="trash-outline" size={19} color={colors.danger} />
                  </FocusPressable>
                </View>
              );
            }}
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
    borderWidth: 2,
    borderColor: 'transparent',
  },
  list: { gap: 6, paddingBottom: 12 },
  empty: { color: colors.muted, fontSize: sizes.bodyFont, textAlign: 'center', padding: 20 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    padding: 6,
    borderRadius: sizes.cardRadius,
  },
  rowCurrent: { backgroundColor: colors.surfaceHigh },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  rowMeta: { flex: 1 },
  rowTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  rowTitleCurrent: { color: colors.accent },
  rowArtist: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  smallBtn: {
    width: 40,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    borderWidth: 2,
    borderColor: 'transparent',
  },
});
