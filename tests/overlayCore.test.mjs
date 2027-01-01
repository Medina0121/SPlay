import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { closedOffsetOf, dragOffsetOf, miniRevealRangeOf, shouldDismissDrag } from '../src/services/overlayCore.ts';

describe('overlayCore', () => {
  it('cierra por distancia o por velocidad, no hacia arriba', () => {
    assert.equal(shouldDismissDrag(140, 0), true);
    assert.equal(shouldDismissDrag(40, 1.2), true);
    assert.equal(shouldDismissDrag(40, 0.2), false);
    assert.equal(shouldDismissDrag(-80, 2), false);
  });
  it('el cierre sale de pantalla con margen, sin asomar', () => {
    assert.ok(closedOffsetOf(800) > 800);
    assert.equal(closedOffsetOf(800), 864);
  });
  it('el mini se revela cuando la hoja deja de cubrir su zona', () => {
    // Ventana 800, mini 110, barra 62: el mini vive entre 628 y 738.
    assert.deepEqual(miniRevealRangeOf(800, 110, 62), [628, 738]);
    // El revelado termina antes del destino de cierre: no hay
    // que esperar al desmontaje para ver el mini.
    assert.ok(miniRevealRangeOf(800, 110, 62)[1] < closedOffsetOf(800));
  });
  it('el arrastre sigue el dedo al bajar y resiste al subir', () => {
    assert.equal(dragOffsetOf(90), 90);
    assert.ok(dragOffsetOf(-100) > -20);
  });
});
