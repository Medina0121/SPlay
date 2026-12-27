// Lógica pura del rediseño: acordeón de explicaciones (una
// abierta a la vez), entrada escalonada acotada y resumen corto
// de salidas de descarga para la fila colapsada. Sin React ni
// Expo: se prueba con node --test.

// Acordeón: tocar la abierta la cierra; tocar otra la abre y
// cierra la anterior. La pantalla nunca acumula párrafos.
export const nextExpanded = (
  current: string | null,
  id: string,
): string | null => (current === id ? null : id);

// Retraso de entrada por posición, con techo: la fila 40 no
// espera más que la 8 y en TV no se encadenan animaciones largas.
export const staggerDelay = (index: number): number =>
  Math.min(Math.max(index, 0), 8) * 30;

// Resumen de una línea para la fila colapsada de salidas: el
// detalle completo vive dentro del desplegable.
export const egressSummary = (
  states: readonly string[],
): string => {
  if (states.length === 0) return 'Sin datos';
  const limited = states.filter((state) => {
    const s = state.toLowerCase();
    return (
      s.includes('limited') ||
      s.includes('bot') ||
      s.includes('cooldown') ||
      s.includes('blocked') ||
      s.includes('waiting') ||
      s.includes('queued')
    );
  }).length;
  if (limited === 0) return states.length === 1 ? 'Lista' : 'Listas';
  if (limited === states.length) return 'En espera';
  return 'Una en espera';
};
