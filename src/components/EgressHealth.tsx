// Salud de las salidas de descarga (contrato nuevo spo).
//
// Solo nombre de salida + estado humano + hora local del próximo
// intento. Sin IP, sin host, sin código de acceso y sin el id
// crudo: eso es detalle de red, no información para la persona.
// Servidor viejo (egresses null) no muestra nada: no se inventa
// una salud que el servidor no reporta.

import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes, spacing } from '../theme';
import {
  egressDisplayName,
  egressStateText,
  type EgressHealth as EgressHealthData,
} from '../services/manifestCore';

const isLimited = (egress: EgressHealthData): boolean => {
  const state = (egress.state ?? '').toLowerCase();
  return (
    state === 'limited' ||
    state === 'egress_limited' ||
    state === 'egress-limited' ||
    state === 'bot_check' ||
    state === 'bot-check' ||
    state === 'cooldown' ||
    state === 'rate_limited' ||
    state === 'blocked' ||
    state === 'waiting' ||
    state === 'waiting_window' ||
    state === 'waiting-window' ||
    state === 'queued'
  );
};

const isReady = (egress: EgressHealthData): boolean => {
  const state = (egress.state ?? '').toLowerCase();
  return (
    state === 'available' ||
    state === 'ready' ||
    state === 'ok' ||
    state === 'healthy' ||
    state === 'idle' ||
    state === 'active' ||
    state === 'downloading'
  );
};

export const EgressHealthList = memo(
  ({
    egresses,
    now,
  }: {
    egresses: EgressHealthData[] | null | undefined;
    now?: number;
  }): React.JSX.Element | null => {
    if (!egresses || egresses.length === 0) return null;
    const at = now ?? Date.now();
    return (
      <View style={styles.wrap}>
        <Text style={styles.title}>Salidas de descarga</Text>
        {egresses.map((egress, index) => {
          const name = egressDisplayName(egress, index, egresses);
          const stateText = egressStateText(egress, at);
          const extras = [
            egress.poAvailable ? 'Refuerzo de sesión activo' : null,
            egress.proxyConfigured ? 'Ruta alterna configurada' : null,
          ].filter(Boolean);
          return (
            <View
              key={`${name}-${index}`}
              style={styles.row}
              accessibilityLabel={`${name}: ${stateText}`}
            >
              <View
                style={[
                  styles.dot,
                  {
                    backgroundColor: isReady(egress)
                      ? colors.ok
                      : isLimited(egress)
                        ? colors.warn
                        : colors.muted,
                  },
                ]}
              />
              <Ionicons
                name={isLimited(egress) ? 'hourglass-outline' : 'cloud-download-outline'}
                size={20}
                color={isLimited(egress) ? colors.warn : colors.cyan}
              />
              <View style={styles.meta}>
                <Text style={styles.name}>{name}</Text>
                <Text style={styles.help}>
                  {stateText}
                  {extras.length > 0 ? ` ${extras.join(' · ')}.` : ''}
                </Text>
              </View>
            </View>
          );
        })}
        <Text style={styles.help}>
          Si YouTube limita una salida, la operación queda en cola y espera su
          ventana: no hace falta insistir ni dejar la app abierta.
        </Text>
      </View>
    );
  },
);
EgressHealthList.displayName = 'EgressHealthList';

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  title: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '900' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dot: { width: 12, height: 12, borderRadius: 6 },
  meta: { flex: 1, gap: 2 },
  name: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  help: { color: colors.muted, fontSize: sizes.smallFont, lineHeight: isTV ? 22 : 18 },
});
