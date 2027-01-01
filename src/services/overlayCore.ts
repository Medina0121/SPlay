// Núcleo puro del gesto de minimizar el reproductor: decidir si
// un arrastre hacia abajo cierra o regresa, sin React Native,
// para probarlo con node --test.

export const DISMISS_DISTANCE = 110;
export const DISMISS_VELOCITY = 0.65;

// Cierra si bajó lo suficiente, o si el gesto fue rápido aunque
// corto. Un arrastre hacia arriba nunca cierra.
export const shouldDismissDrag = (dy: number, vy: number): boolean =>
  dy > DISMISS_DISTANCE || (dy > 24 && vy > DISMISS_VELOCITY);

// Resistencia al arrastrar: sigue el dedo 1:1 al bajar y casi
// no se mueve al intentar subir más allá de su sitio.
export const dragOffsetOf = (dy: number): number =>
  dy >= 0 ? dy : dy * 0.12;

// Destino de cierre: altura de ventana más margen. La hoja
// queda fuera de pantalla garantizado aunque la primavera se
// detenga unos píxeles antes de su destino; sin esto asomaba
// la pestaña del reproductor bajo la barra inferior.
export const CLOSED_MARGIN = 64;
export const closedOffsetOf = (windowHeight: number): number =>
  windowHeight + CLOSED_MARGIN;
