// S!Play — app nativa de música de spo (Expo SDK 58 + tvos).
// Celular: barra inferior flotante en píldora + mini-reproductor.
// TV: barra lateral izquierda con foco cian, como H!Play.

import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes } from './src/theme';
import type { TabKey } from './src/types';
import { AppProvider } from './src/state/AppProvider';
import { MusicScreen } from './src/screens/MusicScreen';
import { DownloadsScreen } from './src/screens/DownloadsScreen';
import { KaraokeScreen } from './src/screens/KaraokeScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { PlayerScreen } from './src/screens/PlayerScreen';
import { MiniPlayer } from './src/components/MiniPlayer';
import { FocusPressable } from './src/components/ui';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const TABS: { key: TabKey; label: string; icon: IconName }[] = [
  { key: 'musica', label: 'Música', icon: 'musical-notes' },
  { key: 'descargas', label: 'Descargas', icon: 'download' },
  { key: 'karaoke', label: 'Karaoke', icon: 'mic' },
  { key: 'ajustes', label: 'Ajustes', icon: 'settings-outline' },
];

const Shell = (): React.JSX.Element => {
  const [tab, setTab] = useState<TabKey>('musica');
  const [playerOpen, setPlayerOpen] = useState(false);
  const [karaokeFull, setKaraokeFull] = useState(false);
  const [downloadsVisited, setDownloadsVisited] = useState(false);

  if (karaokeFull) {
    return (
      <SafeAreaView style={styles.root}>
        <KaraokeScreen active onExit={() => setKaraokeFull(false)} />
      </SafeAreaView>
    );
  }
  if (playerOpen) {
    return (
      <SafeAreaView style={styles.root}>
        <PlayerScreen
          onClose={() => setPlayerOpen(false)}
          onKaraoke={() => {
            setPlayerOpen(false);
            setKaraokeFull(true);
          }}
        />
      </SafeAreaView>
    );
  }

  // Descargas queda montada tras la primera visita: cambiar de
  // pestaña no debe matar el SSE/polling de un job en curso.
  const screen = (
    <>
      {downloadsVisited ? (
        <View style={tab === 'descargas' ? styles.main : styles.hidden}>
          <DownloadsScreen />
        </View>
      ) : null}
      {tab === 'descargas' ? null : tab === 'musica' ? (
      <MusicScreen onOpenPlayer={() => setPlayerOpen(true)} />
    ) : tab === 'karaoke' ? (
      <KaraokeScreen active={false} onExit={() => setTab('musica')} />
    ) : (
      <SettingsScreen />
    )}
    </>
  );

  const tabButton = (item: (typeof TABS)[number]): React.JSX.Element => {
    const active = tab === item.key;
    return (
      <FocusPressable
        key={item.key}
        style={[isTV ? styles.sideBtn : styles.pillBtn, active && styles.tabActive]}
        onPress={() => { setTab(item.key); if (item.key === 'descargas') setDownloadsVisited(true); }}
        accessibilityLabel={item.label}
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

  if (isTV) {
    return (
      <SafeAreaView style={styles.root}>
        <View style={styles.tvRow}>
          <View style={styles.sidebar}>
            <Text style={styles.logo}>
              S<Text style={styles.logoAccent}>!</Text>Play
            </Text>
            {TABS.map(tabButton)}
          </View>
          <View style={styles.tvMain}>
            {screen}
            <MiniPlayer onOpen={() => setPlayerOpen(true)} />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.main}>{screen}</View>
      <MiniPlayer onOpen={() => setPlayerOpen(true)} />
      <View style={styles.pillBar}>
        {TABS.filter((t) => t.key !== 'ajustes').map(tabButton)}
        {tabButton(TABS[3])}
      </View>
    </SafeAreaView>
  );
};

const App = (): React.JSX.Element => (
  <SafeAreaProvider>
    <AppProvider>
      <StatusBar style="light" />
      <Shell />
    </AppProvider>
  </SafeAreaProvider>
);

export default App;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  main: { flex: 1 },
  hidden: { display: 'none' },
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
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: sizes.cardRadius,
    borderWidth: 2,
    borderColor: 'transparent',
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
    gap: 2,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  tabActive: { backgroundColor: colors.accent },
  tabLabel: { color: colors.muted, fontSize: 11, fontWeight: '700' },
  tabLabelActive: { color: colors.text },
});
