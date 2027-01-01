// S!Play — app nativa de música de spo (Expo SDK 58 + tvos).
// Celular: barra inferior plana + mini-reproductor.
// TV: barra lateral izquierda con foco cian, como H!Play.
//
// Navegación y botón atrás viven aquí: reproductor y karaoke son
// overlays sobre el shell (que queda montado pero oculto, para no
// desmontar Descargas ni perder scroll/foco) y hardwareBackPress
// se escucha una sola vez consultando la pila de interceptores
// de src/state/backHandler.ts.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  PanResponder,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderHandlers,
} from 'react-native';
import {
  closedOffsetOf,
  dragOffsetOf,
  miniRevealRangeOf,
  shouldDismissDrag,
} from './src/services/overlayCore';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes } from './src/theme';
import type { TabKey } from './src/types';
import { AppProvider, useApp } from './src/state/AppProvider';
import { runBackHandlers } from './src/state/backHandler';
import { MusicScreen } from './src/screens/MusicScreen';
import { ActivityScreen } from './src/screens/ActivityScreen';
import { SearchScreen } from './src/screens/SearchScreen';
import { OperationsProvider } from './src/state/OperationsProvider';
import { KaraokeScreen } from './src/screens/KaraokeScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { PlayerScreen } from './src/screens/PlayerScreen';
import { MiniPlayer } from './src/components/MiniPlayer';
import { UpdateChecker } from './src/components/UpdateChecker';
import { FocusPressable } from './src/components/ui';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const TABS: { key: TabKey; label: string; icon: IconName }[] = [
  { key: 'inicio', label: 'Inicio', icon: 'albums' },
  { key: 'buscar', label: 'Buscar', icon: 'search' },
  { key: 'actividad', label: 'Actividad', icon: 'pulse' },
  { key: 'karaoke', label: 'Karaoke', icon: 'mic' },
  { key: 'ajustes', label: 'Ajustes', icon: 'settings-outline' },
];

// Reproductor/karaoke entran como hoja sólida que se desliza:
// fondo opaco siempre, sin desvanecer la pantalla completa (eso
// dejaba ver la lista a través, como burbuja translúcida). Un
// solo valor de desplazamiento para entrada, arrastre y cierre:
// el gesto continúa donde va, sin saltos de velocidad. Lo pesado
// de adentro espera a `settled`.
const AnimatedOverlay = ({
  closing,
  offset,
  onClosed,
  onDismissRequest,
  children,
}: {
  closing: boolean;
  // Desplazamiento compartido con el shell: la opacidad del
  // mini se liga a este mismo valor, así reaparece en cuanto
  // la hoja deja de cubrir su zona y desaparece cuando la
  // hoja lo tapa al abrir, sin esperar montaje/desmontaje.
  offset: Animated.Value;
  onClosed: () => void;
  onDismissRequest?: () => void;
  children: (dragHandlers: GestureResponderHandlers, settled: boolean) => React.ReactNode;
}): React.JSX.Element => {
  const { height } = useWindowDimensions();
  // Cierre con margen más allá de la ventana: la hoja no asoma
  // ni un píxel bajo la barra inferior al minimizar.
  const closedOffset = closedOffsetOf(height);
  const [settled, setSettled] = useState(false);
  const closedRef = useRef(false);

  // Antes del primer pintado la hoja ya está fuera de pantalla:
  // el valor compartido puede traer el reposo de un overlay
  // anterior y no debe verse un frame de hoja cubriendo todo.
  useLayoutEffect(() => {
    offset.setValue(closedOffset);
    // Solo al montar: closedOffset cambia si rota la ventana y
    // eso no debe teletransportar una hoja ya abierta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const spring = Animated.spring(offset, {
      toValue: 0,
      stiffness: 190,
      damping: 27,
      mass: 0.9,
      useNativeDriver: true,
    });
    spring.start(({ finished }) => {
      if (finished) setSettled(true);
    });
    return () => spring.stop();
  }, [offset]);

  useEffect(() => {
    if (!closing) return;
    // Desmontar sí o sí al terminar: si la primavera se
    // interrumpe o su cola lenta nunca declara reposo, el
    // respaldo desmonta igual y la hoja no queda asomando ni
    // bloqueando toques. Los umbrales de reposo son anchos a
    // propósito: con el margen, «casi llegó» ya es invisible.
    const finish = (): void => {
      if (closedRef.current) return;
      closedRef.current = true;
      onClosed();
    };
    const spring = Animated.spring(offset, {
      toValue: closedOffset,
      stiffness: 230,
      damping: 30,
      mass: 0.9,
      restSpeedThreshold: 24,
      restDisplacementThreshold: 24,
      useNativeDriver: true,
    });
    spring.start(({ finished }) => {
      if (finished) finish();
    });
    const fallback = setTimeout(finish, 650);
    return () => {
      spring.stop();
      clearTimeout(fallback);
    };
  }, [closing, closedOffset, offset, onClosed]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
      // Solo reclama el gesto si baja claro y vertical: el scroll
      // de la letra y los botones siguen siendo suyos.
      onMoveShouldSetPanResponderCapture: (_e, gesture) =>
        gesture.dy > 14 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.4,
      onPanResponderMove: (_e, gesture) => {
        offset.setValue(dragOffsetOf(gesture.dy));
      },
      onPanResponderRelease: (_e, gesture) => {
        if (shouldDismissDrag(gesture.dy, gesture.vy)) {
          // La hoja sigue bajando desde donde la dejó el dedo;
          // el cierre de App dispara la misma primavera.
          onDismissRequest?.();
        } else {
          Animated.spring(offset, {
            toValue: 0,
            stiffness: 220,
            damping: 26,
            useNativeDriver: true,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(offset, {
          toValue: 0,
          stiffness: 220,
          damping: 26,
          useNativeDriver: true,
        }).start();
      },
      }),
    [offset, onDismissRequest],
  );
  return (
    <Animated.View
      style={[styles.overlay, { transform: [{ translateY: offset }] }]}
      pointerEvents={closing ? 'none' : 'auto'}
    >
      {children(panResponder.panHandlers, settled && !closing)}
    </Animated.View>
  );
};

const Shell = (): React.JSX.Element => {
  const { hydrated, current } = useApp();
  const [tab, setTab] = useState<TabKey>('inicio');
  const [playerOpen, setPlayerOpen] = useState(false);
  const [karaokeFull, setKaraokeFull] = useState(false);
  const [closingOverlay, setClosingOverlay] = useState<'player' | 'karaoke' | null>(null);
  const [activityVisited, setActivityVisited] = useState(false);
  // Foco TV: al arrancar y al cerrar un overlay se pide foco
  // preferido una vez (pestaña activa o mini-reproductor según
  // desde dónde se abrió) y se suelta en cuanto el foco llega,
  // para no robarlo después mientras se navega el contenido.
  const [restoreFocus, setRestoreFocus] = useState(true);
  const [restoreTarget, setRestoreTarget] = useState<'tab' | 'mini'>('tab');
  const overlayOpen = playerOpen || karaokeFull;
  const { height: windowHeight } = useWindowDimensions();
  // Alto real del shell dentro del área segura: la hoja y el
  // mini viven en esas coordenadas, no en las de la ventana
  // completa con barras del sistema.
  const [shellHeight, setShellHeight] = useState(windowHeight);
  // Un solo desplazamiento para hoja y mini: ver AnimatedOverlay.
  // Arranca lejos de pantalla para que el mini nazca visible.
  const [sheetOffset] = useState(() => new Animated.Value(10000));
  // Zona real del mini y la barra, medida en layout: el rango
  // de revelado sale de ahí, no de constantes adivinadas. Los
  // valores iniciales solo cubren el primer frame.
  const [miniHeight, setMiniHeight] = useState(110);
  const [barHeight, setBarHeight] = useState(isTV ? 12 : 62);
  const miniOpacity = useMemo(
    () =>
      sheetOffset.interpolate({
        inputRange: miniRevealRangeOf(shellHeight, miniHeight, barHeight),
        outputRange: [0, 1],
        extrapolate: 'clamp',
      }),
    [sheetOffset, shellHeight, miniHeight, barHeight],
  );

  const openPlayer = useCallback((from: 'tab' | 'mini'): void => {
    setRestoreTarget(from);
    setRestoreFocus(false);
    setPlayerOpen(true);
  }, []);
  const openPlayerFromContent = useCallback((): void => openPlayer('tab'), [openPlayer]);
  const openPlayerFromMini = useCallback((): void => openPlayer('mini'), [openPlayer]);
  const closePlayer = useCallback((): void => {
    setClosingOverlay('player');
  }, []);
  const finishClosePlayer = useCallback((): void => {
    setPlayerOpen(false);
    setClosingOverlay(null);
    setRestoreFocus(true);
  }, []);
  const openKaraokeFull = useCallback((): void => {
    setPlayerOpen(false);
    setRestoreTarget('mini');
    setRestoreFocus(false);
    setKaraokeFull(true);
  }, []);
  const closeKaraokeFull = useCallback((): void => {
    setClosingOverlay('karaoke');
  }, []);
  const finishCloseKaraoke = useCallback((): void => {
    setKaraokeFull(false);
    setClosingOverlay(null);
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
          <ActivityIndicator size="large" color={colors.accent} />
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
      ) : tab === 'buscar' ? (
        <SearchScreen />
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
          color={active ? colors.accent : colors.muted}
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
        <Animated.View
          style={{ opacity: overlayOpen ? miniOpacity : 1 }}
          onLayout={(event) => setMiniHeight(event.nativeEvent.layout.height)}
          pointerEvents={overlayOpen ? 'none' : 'auto'}
          accessibilityElementsHidden={overlayOpen}
          importantForAccessibility={overlayOpen ? 'no-hide-descendants' : 'auto'}
        >
          <MiniPlayer
            onOpen={openPlayerFromMini}
            preferredFocus={miniPreferred}
            onPreferredFocus={clearRestoreFocus}
          />
        </Animated.View>
      </View>
    </View>
  ) : (
    <>
      <View style={styles.main}>{screen}</View>
      {/* El mini es la misma hoja en su forma chica: su opacidad
          va ligada al desplazamiento de la hoja, así se apaga
          cuando la hoja lo cubre al abrir y reaparece en cuanto
          la hoja baja por debajo de su zona al minimizar, sin
          hueco vacío esperando el desmontaje y sin dos
          reproductores a la vez. Opacidad, no display: el
          layout de la lista no se mueve. */}
      <Animated.View
        style={{ opacity: overlayOpen ? miniOpacity : 1 }}
        onLayout={(event) => setMiniHeight(event.nativeEvent.layout.height)}
        pointerEvents={overlayOpen ? 'none' : 'auto'}
        accessibilityElementsHidden={overlayOpen}
        importantForAccessibility={overlayOpen ? 'no-hide-descendants' : 'auto'}
      >
        <MiniPlayer
          onOpen={openPlayerFromMini}
          preferredFocus={miniPreferred}
          onPreferredFocus={clearRestoreFocus}
        />
      </Animated.View>
      <View
        style={styles.pillBar}
        accessibilityRole="tablist"
        onLayout={(event) => setBarHeight(event.nativeEvent.layout.height)}
      >
        {TABS.map(tabButton)}
      </View>
    </>
  );

  return (
    <SafeAreaView style={styles.root}>
      <View
        style={styles.main}
        onLayout={(event) => setShellHeight(event.nativeEvent.layout.height)}
        pointerEvents={overlayOpen ? 'none' : 'auto'}
        accessibilityElementsHidden={overlayOpen}
        importantForAccessibility={overlayOpen ? 'no-hide-descendants' : 'auto'}
      >
        {shell}
      </View>
      {karaokeFull ? (
        <AnimatedOverlay closing={closingOverlay === 'karaoke'} offset={sheetOffset} onClosed={finishCloseKaraoke}>
          {() => <KaraokeScreen active visible onExit={closeKaraokeFull} />}
        </AnimatedOverlay>
      ) : playerOpen ? (
        <AnimatedOverlay
          closing={closingOverlay === 'player'}
          offset={sheetOffset}
          onClosed={finishClosePlayer}
          onDismissRequest={closePlayer}
        >
          {(dragHandlers, settled) => (
            <PlayerScreen
              onClose={closePlayer}
              onKaraoke={openKaraokeFull}
              dragHandlers={dragHandlers}
              settled={settled}
            />
          )}
        </AnimatedOverlay>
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
  // Hoja sólida: opaca, esquinas superiores redondeadas y borde
  // propio; nada se transparenta salvo las esquinas al deslizar.
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.bg,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
    elevation: 24,
    shadowColor: '#000000',
    shadowOpacity: 0.55,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: -8 },
  },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  loadingText: { color: colors.muted, fontSize: sizes.bodyFont },
  tvRow: { flex: 1, flexDirection: 'row' },
  sidebar: {
    width: 220,
    padding: 20,
    gap: 10,
    borderRightColor: colors.border,
    borderRightWidth: StyleSheet.hairlineWidth,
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
  // Barra plana con hairline: sin píldora flotante de plantilla.
  pillBar: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 6,
    paddingBottom: 4,
    paddingHorizontal: 8,
  },
  pillBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    minHeight: 52,
    minWidth: 58,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 999,
  },
  // Activa por acento y peso, sin relleno: el magenta marca, no tapa.
  tabActive: {},
  // Etiqueta legible: en TV nunca por debajo de 17dp.
  tabLabel: { color: colors.muted, fontSize: isTV ? 17 : 12, fontWeight: '700' },
  tabLabelActive: { color: colors.text, fontWeight: '900' },
});
