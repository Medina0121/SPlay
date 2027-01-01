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

// Rango de desplazamiento de la hoja en el que el mini se
// revela: empieza cuando el borde superior de la hoja baja
// por debajo del techo del mini y termina cuando pasa su
// base (justo sobre la barra inferior). Ligar la opacidad del
// mini a este rango hace que reaparezca en cuanto la hoja
// deja de cubrirlo, sin esperar a que la hoja se desmonte
// (eso dejaba un hueco vacío ~1 s al minimizar) y sin ver dos
// reproductores: mientras la hoja cubre la zona, el mini
// sigue invisible.
export const miniRevealRangeOf = (
  shellHeight: number,
  miniHeight: number,
  barHeight: number,
): [number, number] => {
  // Sin pista el mini mide 0: el rango nunca debe colapsar a
  // un solo punto, la interpolación necesita dos extremos.
  const mini = Math.max(1, miniHeight);
  return [shellHeight - barHeight - mini, shellHeight - barHeight];
};
