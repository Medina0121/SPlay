// S!Play — app nativa de música de spo (Expo SDK 58 + tvos).
// Celular: barra inferior flotante en píldora + mini-reproductor.
// TV: barra lateral izquierda con foco cian, como H!Play.
//
// Navegación y botón atrás viven aquí: reproductor y karaoke son
// overlays sobre el shell (que queda montado pero oculto, para no
// desmontar Descargas ni perder scroll/foco) y hardwareBackPress
// se escucha una sola vez consultando la pila de interceptores
// de src/state/backHandler.ts.

import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes } from './src/theme';
import type { TabKey } from './src/types';
import { AppProvider, useApp } from './src/state/AppProvider';
import { runBackHandlers } from './src/state/backHandler';
import { MusicScreen } from './src/screens/MusicScreen';
import { ActivityScreen } from './src/screens/ActivityScreen';
import { OperationsProvider } from './src/state/OperationsProvider';
import { KaraokeScreen } from './src/screens/KaraokeScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { PlayerScreen } from './src/screens/PlayerScreen';
import { MiniPlayer } from './src/components/MiniPlayer';
import { UpdateChecker } from './src/components/UpdateChecker';
import { accentFill, FocusPressable } from './src/components/ui';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const TABS: { key: TabKey; label: string; icon: IconName }[] = [
  { key: 'inicio', label: 'Inicio', icon: 'albums' },
  { key: 'actividad', label: 'Actividad', icon: 'pulse' },
  { key: 'karaoke', label: 'Karaoke', icon: 'mic' },
  { key: 'ajustes', label: 'Ajustes', icon: 'settings-outline' },
];

const Shell = (): React.JSX.Element => {
  const { hydrated, current } = useApp();
  const [tab, setTab] = useState<TabKey>('inicio');
  const [playerOpen, setPlayerOpen] = useState(false);
  const [karaokeFull, setKaraokeFull] = useState(false);
  const [activityVisited, setActivityVisited] = useState(false);
  // Foco TV: al arrancar y al cerrar un overlay se pide foco
  // preferido una vez (pestaña activa o mini-reproductor según
  // desde dónde se abrió) y se suelta en cuanto el foco llega,
  // para no robarlo después mientras se navega el contenido.
  const [restoreFocus, setRestoreFocus] = useState(true);
  const [restoreTarget, setRestoreTarget] = useState<'tab' | 'mini'>('tab');
  const overlayOpen = playerOpen || karaokeFull;

  const openPlayer = useCallback((from: 'tab' | 'mini'): void => {
    setRestoreTarget(from);
    setRestoreFocus(false);
    setPlayerOpen(true);
  }, []);
  const openPlayerFromContent = useCallback((): void => openPlayer('tab'), [openPlayer]);
  const openPlayerFromMini = useCallback((): void => openPlayer('mini'), [openPlayer]);
  const closePlayer = useCallback((): void => {
    setPlayerOpen(false);
    setRestoreFocus(true);
  }, []);
  const openKaraokeFull = useCallback((): void => {
    setPlayerOpen(false);
    setRestoreTarget('mini');
    setRestoreFocus(false);
    setKaraokeFull(true);
  }, []);
  const closeKaraokeFull = useCallback((): void => {
    setKaraokeFull(false);
    setRestoreFocus(true);
  }, []);
  const clearRestoreFocus = useCallback((): void => setRestoreFocus(false), []);

  // Botón atrás gestionado: primero los interceptores de la
  // pantalla visible (cola, letra expandida, sincronía, elección
  // de karaoke y, cuando se registre, la colección abierta);
  // después cerrar overlay; después volver a Música; solo en
  // Música sin nada abierto el atrás sale de la app.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (runBackHandlers()) return true;
      if (karaokeFull) {
        closeKaraokeFull();
        return true;
      }
      if (playerOpen) {
        closePlayer();
        return true;
      }
      if (tab !== 'inicio') {
        setTab('inicio');
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [tab, playerOpen, karaokeFull, closeKaraokeFull, closePlayer]);

  // Compuerta de hidratación: nada de pintar biblioteca/ajustes
  // con valores por defecto ni de aceptar toques que pisen lo
  // guardado antes de que AsyncStorage responda.
  if (!hydrated) {
    return (
      <SafeAreaView style={styles.root}>
        <View
          style={styles.loading}
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Cargando tu biblioteca"
        >
          <Text style={styles.logo}>
            S<Text style={styles.logoAccent}>!</Text>Play
          </Text>
          <ActivityIndicator size="large" color={colors.cyan} />
          <Text style={styles.loadingText}>Cargando tu biblioteca…</Text>
        </View>
      </SafeAreaView>
    );
  }

  // Actividad queda montada tras la primera visita y el shell
  // entero queda montado (oculto) bajo reproductor/karaoke. La
  // operación en curso vive en OperationsProvider, no en la
  // pantalla: cambiar de pestaña no la interrumpe.
  const screen = (
    <>
      {activityVisited ? (
        <View
          style={tab === 'actividad' ? styles.main : styles.hidden}
          accessibilityElementsHidden={tab !== 'actividad'}
          importantForAccessibility={tab === 'actividad' ? 'auto' : 'no-hide-descendants'}
        >
          <ActivityScreen />
        </View>
      ) : null}
      {tab === 'actividad' ? null : tab === 'inicio' ? (
        <MusicScreen onOpenPlayer={openPlayerFromContent} />
      ) : tab === 'karaoke' ? (
        <KaraokeScreen
          active={false}
          visible={!overlayOpen}
          onExit={() => setTab('inicio')}
        />
      ) : (
        <SettingsScreen />
      )}
    </>
  );

  const miniPreferred = restoreFocus && !overlayOpen && restoreTarget === 'mini' && Boolean(current);
  const tabPreferred = restoreFocus && !overlayOpen && !miniPreferred;

  const tabButton = (item: (typeof TABS)[number]): React.JSX.Element => {
    const active = tab === item.key;
    return (
      <FocusPressable
        key={item.key}
        style={[isTV ? styles.sideBtn : styles.pillBtn, active && styles.tabActive]}
        onPress={() => {
          setRestoreFocus(false);
          setTab(item.key);
          if (item.key === 'actividad') setActivityVisited(true);
        }}
        onFocus={clearRestoreFocus}
        hasTVPreferredFocus={isTV && active && tabPreferred}
        accessibilityRole="tab"
        accessibilityLabel={item.label}
        accessibilityState={{ selected: active }}
      >
        <Ionicons
          name={item.icon}
          size={isTV ? 26 : 22}
          color={active ? colors.text : colors.muted}
        />
        <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{item.label}</Text>
      </FocusPressable>
    );
  };

  const shell = isTV ? (
    <View style={styles.tvRow}>
      <View style={styles.sidebar}>
        <Text style={styles.logo}>
          S<Text style={styles.logoAccent}>!</Text>Play
        </Text>
        {TABS.map(tabButton)}
      </View>
      <View style={styles.tvMain}>
        {screen}
        <MiniPlayer
          onOpen={openPlayerFromMini}
          preferredFocus={miniPreferred}
          onPreferredFocus={clearRestoreFocus}
        />
      </View>
    </View>
  ) : (
    <>
      <View style={styles.main}>{screen}</View>
      <MiniPlayer
        onOpen={openPlayerFromMini}
        preferredFocus={miniPreferred}
        onPreferredFocus={clearRestoreFocus}
      />
      <View style={styles.pillBar} accessibilityRole="tablist">
        {TABS.filter((t) => t.key !== 'ajustes').map(tabButton)}
        {tabButton(TABS[3])}
      </View>
    </>
  );

  return (
    <SafeAreaView style={styles.root}>
      <View
        style={overlayOpen ? styles.hidden : styles.main}
        pointerEvents={overlayOpen ? 'none' : 'auto'}
        accessibilityElementsHidden={overlayOpen}
        importantForAccessibility={overlayOpen ? 'no-hide-descendants' : 'auto'}
      >
        {shell}
      </View>
      {karaokeFull ? (
        <View style={styles.overlay}>
          <KaraokeScreen active visible onExit={closeKaraokeFull} />
        </View>
      ) : playerOpen ? (
        <View style={styles.overlay}>
          <PlayerScreen onClose={closePlayer} onKaraoke={openKaraokeFull} />
        </View>
      ) : null}
      <UpdateChecker />
    </SafeAreaView>
  );
};

const App = (): React.JSX.Element => (
  <SafeAreaProvider>
    <AppProvider>
      <OperationsProvider>
        <StatusBar style="light" />
        <Shell />
      </OperationsProvider>
    </AppProvider>
  </SafeAreaProvider>
);

export default App;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  main: { flex: 1 },
  hidden: { display: 'none' },
  // En flujo normal (shell oculto con display:none): respeta el
  // área segura igual que antes de ser overlay.
  overlay: { flex: 1 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  loadingText: { color: colors.muted, fontSize: sizes.bodyFont },
  tvRow: { flex: 1, flexDirection: 'row' },
  sidebar: {
    width: 220,
    padding: 20,
    gap: 10,
    borderRightColor: colors.border,
    borderRightWidth: 1,
    backgroundColor: colors.surface,
  },
  logo: { color: colors.text, fontSize: 34, fontWeight: '900', marginBottom: 18 },
  logoAccent: { color: colors.accent },
  sideBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: sizes.cardRadius,
  },
  tvMain: { flex: 1, paddingBottom: 12 },
  pillBar: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 999,
    marginHorizontal: 14,
    marginTop: 10,
    marginBottom: 10,
    paddingVertical: 8,
    paddingHorizontal: 8,
  },
  pillBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    minHeight: 52,
    minWidth: 64,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
  },
  // Blanco sobre accentFill pasa AA (4.9:1); sobre el acento, no.
  tabActive: { backgroundColor: accentFill },
  // Etiqueta legible: en TV nunca por debajo de 17dp.
  tabLabel: { color: colors.muted, fontSize: isTV ? 17 : 12, fontWeight: '700' },
  // Activa clara sin adornos: fondo magenta (tabActive), icono y
  // etiqueta blancos y peso 900 frente al 700 atenuado del resto.
  // Sin bolita ni subrayado: en la píldora se leían como ruido.
  tabLabelActive: { color: colors.text, fontWeight: '900' },
});
