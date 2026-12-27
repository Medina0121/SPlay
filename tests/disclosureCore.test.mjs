// Pruebas de la lógica pura del rediseño (node --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  egressSummary,
  nextExpanded,
  staggerDelay,
} from '../src/services/disclosureCore.ts';

test('acordeón: una explicación abierta a la vez', () => {
  assert.equal(nextExpanded(null, 'a'), 'a');
  assert.equal(nextExpanded('a', 'a'), null);
  assert.equal(nextExpanded('a', 'b'), 'b');
});

test('entrada escalonada con techo', () => {
  assert.equal(staggerDelay(0), 0);
  assert.equal(staggerDelay(3), 90);
  assert.equal(staggerDelay(40), 240);
  assert.equal(staggerDelay(-2), 0);
});

test('resumen de salidas en una línea', () => {
  assert.equal(egressSummary([]), 'Sin datos');
  assert.equal(egressSummary(['available']), 'Lista');
  assert.equal(egressSummary(['available', 'ready']), 'Listas');
  assert.equal(egressSummary(['available', 'limited']), 'Una en espera');
  assert.equal(egressSummary(['bot_check', 'waiting_window']), 'En espera');
});
