// Pruebas de la huella de supresión (lib/supresion.js, Ley 1581).
// La huella debe: ser estable con la misma llave (para verificar después),
// cambiar con otra llave, no ser el SHA-256 simple de la cédula (que se
// revierte probando cédulas) y faltar si no hay llave (la supresión no arranca).
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fijarTablas } from './supabaseFalso.mjs';
import { huellaDocumento, suprimirTitular } from '../lib/supresion.js';

const llaveOriginal = process.env.SUPRESION_SAL;
afterEach(() => {
  if (llaveOriginal === undefined) delete process.env.SUPRESION_SAL;
  else process.env.SUPRESION_SAL = llaveOriginal;
});

describe('huellaDocumento', () => {
  test('misma cédula y llave -> misma huella (se puede verificar después)', () => {
    process.env.SUPRESION_SAL = 'llave-de-prueba';
    const h = huellaDocumento('1234567890');
    assert.match(h, /^[0-9a-f]{64}$/);
    assert.equal(huellaDocumento(' 1234567890 '), h); // ignora espacios
    assert.notEqual(huellaDocumento('1234567891'), h);
  });

  test('otra llave -> otra huella', () => {
    process.env.SUPRESION_SAL = 'llave-a';
    const a = huellaDocumento('1234567890');
    process.env.SUPRESION_SAL = 'llave-b';
    assert.notEqual(huellaDocumento('1234567890'), a);
  });

  test('no es el SHA-256 simple de la cédula (el formato viejo, reversible)', () => {
    process.env.SUPRESION_SAL = 'llave-de-prueba';
    const viejo = createHash('sha256').update('supresion:1234567890').digest('hex');
    const simple = createHash('sha256').update('1234567890').digest('hex');
    const h = huellaDocumento('1234567890');
    assert.notEqual(h, viejo);
    assert.notEqual(h, simple);
  });

  test('sin llave no hay huella', () => {
    delete process.env.SUPRESION_SAL;
    assert.equal(huellaDocumento('1234567890'), null);
  });
});

test('sin SUPRESION_SAL la supresión se detiene antes de borrar nada', async () => {
  delete process.env.SUPRESION_SAL;
  // El Supabase falso lanza error ante cualquier escritura: si llega a
  // borrar algo, la prueba falla con "escritura inesperada".
  fijarTablas({
    propietarios: [{ id: 'p1', nombre_completo: 'Titular de prueba', numero_documento: '1234567890' }],
    vehiculos: [],
    documentos: [],
    consultas_validiti: [],
  });
  const r = await suprimirTitular({
    entidad: 'propietario',
    id: 'p1',
    motivo: 'Prueba',
    confirmarDocumento: '1234567890',
    quien: 'prueba',
  });
  assert.equal(r.status, 500);
  assert.match(r.error, /SUPRESION_SAL/);
  assert.match(r.error, /No se borró nada/);
});
