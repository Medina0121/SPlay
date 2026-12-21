// Operación activa persistida + historial de Actividad.
//
// Si la app se cierra a mitad de una descarga/revisión, al volver se
// recupera la operación: con jobId se reanuda la escucha contra el
// servidor (el job sigue ahí); sin jobId (murió antes de crearlo) se
// ofrece reintentar. Nunca se finge que terminó.

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  sanitizeActiveOperation,
  sanitizeHistory,
  type ActiveOperation,
  type HistoryEntry,
} from './manifestCore';

const ACTIVE_KEY = 'splay:active-operation:v1';
const HISTORY_KEY = 'splay:activity-history:v1';

export const loadActiveOperation = async (): Promise<ActiveOperation | null> => {
  try {
    const raw = await AsyncStorage.getItem(ACTIVE_KEY);
    if (!raw) return null;
    const op = sanitizeActiveOperation(JSON.parse(raw) as unknown);
    if (!op) return null;
    // Una operación terminal no se recupera como activa.
    if (op.phase === 'done' || op.phase === 'failed' || op.phase === 'cancelled') {
      return null;
    }
    return op;
  } catch {
    return null;
  }
};

export const saveActiveOperation = async (
  op: ActiveOperation | null,
): Promise<void> => {
  try {
    if (op === null) await AsyncStorage.removeItem(ACTIVE_KEY);
    else await AsyncStorage.setItem(ACTIVE_KEY, JSON.stringify(op));
  } catch {
    // Sin persistencia, la operación sigue en memoria.
  }
};

export const loadHistory = async (): Promise<HistoryEntry[]> => {
  try {
    const raw = await AsyncStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    return sanitizeHistory(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
};

export const saveHistory = async (history: HistoryEntry[]): Promise<void> => {
  try {
    await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 50)));
  } catch {
    // Historial es informativo; no bloquea nada.
  }
};
