import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dragOffsetOf, shouldDismissDrag } from '../src/services/overlayCore.ts';

describe('overlayCore', () => {
  it('cierra por distancia o por velocidad, no hacia arriba', () => {
    assert.equal(shouldDismissDrag(140, 0), true);
    assert.equal(shouldDismissDrag(40, 1.2), true);
    assert.equal(shouldDismissDrag(40, 0.2), false);
    assert.equal(shouldDismissDrag(-80, 2), false);
  });
  it('el arrastre sigue el dedo al bajar y resiste al subir', () => {
    assert.equal(dragOffsetOf(90), 90);
    assert.ok(dragOffsetOf(-100) > -20);
  });
});
