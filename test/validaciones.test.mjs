// Pruebas de lib/validaciones.js: las mismas reglas corren en el navegador
// y en las APIs, así que un cambio aquí afecta el registro público.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  limpiar,
  validarCedula,
  validarTelefono,
  validarNombre,
  validarContrasena,
  validarCiudad,
  validarCorreo,
  validarPlaca,
  validarFechaExpedicion,
  primerError,
} from '../lib/validaciones.js';

const ok = (msg) => assert.equal(msg, '');
const falla = (msg) => assert.notEqual(msg, '');

describe('limpieza mientras se escribe', () => {
  test('placa: mayúsculas, sin guiones, máximo 6', () => {
    assert.equal(limpiar.placa('abc-123x'), 'ABC123');
  });
  test('dígitos con máximo', () => {
    assert.equal(limpiar.digitos('1.234.567-8', 7), '1234567');
  });
  test('nombre: quita números y símbolos, conserva tildes y ñ', () => {
    assert.equal(limpiar.nombre('  José  Muñoz3<b>'), 'José Muñozb');
  });
  test('correo sin espacios y en minúscula', () => {
    assert.equal(limpiar.correo(' Ana@Correo.COM '), 'ana@correo.com');
  });
});

describe('validaciones al enviar', () => {
  test('cédula: solo números, 5 a 10 dígitos', () => {
    ok(validarCedula('12345'));
    ok(validarCedula('1234567890'));
    falla(validarCedula('1234'));
    falla(validarCedula('12345678901'));
    falla(validarCedula('12.345'));
  });

  test('teléfono: celular de 10 dígitos que empieza por 3', () => {
    ok(validarTelefono('3001234567'));
    falla(validarTelefono('6041234567'));
    falla(validarTelefono('300123456'));
  });

  test('nombre: mínimo 3 letras', () => {
    ok(validarNombre("María O'Neil"));
    falla(validarNombre('Jo'));
    falla(validarNombre('Juan2'));
  });

  test('contraseña: 8 a 72, letras y números', () => {
    ok(validarContrasena('clave1234'));
    falla(validarContrasena('corta1'));
    falla(validarContrasena('solamenteletras'));
    falla(validarContrasena('12345678'));
    falla(validarContrasena('a1'.repeat(37)));
  });

  test('ciudad: solo de la lista (sin importar tildes)', () => {
    ok(validarCiudad('medellin'));
    falla(validarCiudad('Gotham'));
  });

  test('correo: opcional u obligatorio', () => {
    ok(validarCorreo(''));
    falla(validarCorreo('', { obligatorio: true }));
    ok(validarCorreo('ana@empresa.co'));
    falla(validarCorreo('ana@empresa'));
  });

  test('placas colombianas', () => {
    for (const p of ['ABC123', 'ABC12D', 'ABC12', 'R12345', 'S12345']) ok(validarPlaca(p));
    for (const p of ['AB1234', 'abc123', 'ABC-123', 'X12345']) falla(validarPlaca(p));
  });

  test('fecha de expedición: formato, no futura, desde 1940', () => {
    ok(validarFechaExpedicion('2010-05-20'));
    falla(validarFechaExpedicion(''));
    falla(validarFechaExpedicion('20/05/2010'));
    falla(validarFechaExpedicion('1939-12-31'));
    falla(validarFechaExpedicion('2999-01-01'));
  });

  test('primerError devuelve el primero no vacío', () => {
    assert.equal(primerError('', 'b', 'c'), 'b');
    assert.equal(primerError('', ''), '');
  });
});
