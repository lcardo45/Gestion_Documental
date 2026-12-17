// Pruebas de lib/alcance.js: qué negocios ve cada rol y cómo achica el
// filtro regional. Regla clave: el filtro NUNCA amplía lo que el rol permite.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fijarTablas } from './supabaseFalso.mjs';
import {
  normalizarCiudad,
  leerFiltroRegional,
  hayFiltroRegional,
  sinOperacionEnFiltro,
  obtenerAlcance,
  aplicarAlcance,
  filtrarPorAlcance,
  conductorEnAlcance,
  unirVehiculosPersona,
} from '../lib/alcance.js';

const NEGOCIOS = [
  { id: 'n1', nombre: 'Comercial Nutresa', ciudad: 'Medellín', area: 'T1', activo: true },
  { id: 'n2', nombre: 'Comercial Nutresa', ciudad: 'Bogotá', area: 'T1', activo: true },
  { id: 'n3', nombre: 'Novaventa', ciudad: 'Medellín', area: 'T2', activo: true },
  { id: 'n4', nombre: 'Cerrado', ciudad: 'Cali', area: 'T2', activo: false },
];
const ASIGNACIONES = [
  { perfil_id: 'aux1', negocio_id: 'n1' },
  { perfil_id: 'coord1', negocio_id: 'n1' },
  { perfil_id: 'coord1', negocio_id: 'n3' },
];

beforeEach(() => fijarTablas({ negocios: NEGOCIOS, perfil_negocios: ASIGNACIONES }));

describe('normalizarCiudad y filtros de la URL', () => {
  test('quita tildes, espacios y mayúsculas', () => {
    assert.equal(normalizarCiudad('  Medellín '), 'medellin');
    assert.equal(normalizarCiudad('BOGOTÁ'), 'bogota');
    assert.equal(normalizarCiudad(null), '');
  });

  test('lee ciudades y operaciones múltiples, ignora vacíos', () => {
    const f = leerFiltroRegional(new URLSearchParams('ciudad=Medellín&ciudad=&ciudad=Bogotá&operacion=Novaventa'));
    assert.deepEqual(f, { area: '', ciudades: ['Medellín', 'Bogotá'], operaciones: ['Novaventa'] });
    assert.equal(hayFiltroRegional(f), true);
    assert.equal(hayFiltroRegional(leerFiltroRegional(new URLSearchParams(''))), false);
  });
});

describe('obtenerAlcance por rol', () => {
  test('admin sin filtro: ve todo y no se restringe (incluye vehículos sin negocio)', async () => {
    const a = await obtenerAlcance({ id: 'adm', rol: 'admin' });
    assert.deepEqual(a.ids, ['n1', 'n2', 'n3']); // el inactivo no sale
    assert.equal(a.restringido, false);
  });

  test('SST ve lo mismo que admin', async () => {
    const a = await obtenerAlcance({ id: 'sst1', rol: 'sst' });
    assert.equal(a.restringido, false);
    assert.equal(a.ids.length, 3);
  });

  test('auxiliar: solo sus negocios asignados', async () => {
    const a = await obtenerAlcance({ id: 'aux1', rol: 'auxiliar' });
    assert.deepEqual(a.ids, ['n1']);
    assert.equal(a.restringido, true);
  });

  test('usuario sin asignaciones no ve nada', async () => {
    const a = await obtenerAlcance({ id: 'nadie', rol: 'coordinador' });
    assert.deepEqual(a.ids, []);
    assert.equal(a.restringido, true);
  });

  test('el filtro achica: coordinador filtra por ciudad', async () => {
    const a = await obtenerAlcance({ id: 'coord1', rol: 'coordinador' }, { ciudades: ['medellin'] });
    assert.deepEqual(a.ids.sort(), ['n1', 'n3']);
    const b = await obtenerAlcance({ id: 'coord1', rol: 'coordinador' }, { operaciones: ['Novaventa'] });
    assert.deepEqual(b.ids, ['n3']);
  });

  test('el filtro NUNCA amplía: auxiliar pidiendo Bogotá no ve n2', async () => {
    const a = await obtenerAlcance({ id: 'aux1', rol: 'auxiliar' }, { ciudades: ['Bogotá'] });
    assert.deepEqual(a.ids, []);
    assert.equal(a.restringido, true);
  });

  test('admin con filtro queda restringido a lo filtrado', async () => {
    const a = await obtenerAlcance({ id: 'adm', rol: 'admin' }, { area: 'T2' });
    assert.deepEqual(a.ids, ['n3']);
    assert.equal(a.restringido, true);
  });
});

describe('aplicar el alcance', () => {
  const restringido = { restringido: true, ids: ['n1'] };
  const libre = { restringido: false, ids: [] };

  test('filtrarPorAlcance en memoria', () => {
    const filas = [{ negocio_id: 'n1' }, { negocio_id: 'n2' }, { negocio_id: null }];
    assert.deepEqual(filtrarPorAlcance(filas, restringido), [{ negocio_id: 'n1' }]);
    assert.equal(filtrarPorAlcance(filas, libre).length, 3);
  });

  test('aplicarAlcance sin ids usa un id imposible (no devuelve todo)', () => {
    const llamadas = [];
    const query = { in: (col, vals) => (llamadas.push([col, vals]), query) };
    aplicarAlcance(query, { restringido: true, ids: [] });
    assert.equal(llamadas.length, 1);
    assert.equal(llamadas[0][1].length, 1);
    assert.match(llamadas[0][1][0], /^0{8}-/);
    llamadas.length = 0;
    aplicarAlcance(query, libre);
    assert.equal(llamadas.length, 0);
  });
});

describe('conductores', () => {
  const alcance = { restringido: true, ids: ['n1'] };

  test('entra por un vehículo activo de su alcance (como conductor o auxiliar)', () => {
    assert.equal(conductorEnAlcance(alcance, { vehiculos: [{ negocio_id: 'n1', activo: true }] }), true);
    assert.equal(conductorEnAlcance(alcance, { vehiculos_auxiliar: [{ negocio_id: 'n1' }] }), true);
  });

  test('no entra si su vehículo es de otro negocio o está inactivo', () => {
    assert.equal(conductorEnAlcance(alcance, { vehiculos: [{ negocio_id: 'n2', activo: true }] }), false);
    assert.equal(
      conductorEnAlcance(alcance, { ciudad: 'Cali', vehiculos: [{ negocio_id: 'n1', activo: false }] }, { operaciones: ['X'] }),
      false
    );
  });

  test('sin vehículo: lo ven todos, salvo con filtro de operación o de otra ciudad', () => {
    const sinVehiculo = { ciudad: 'Medellín', vehiculos: [] };
    assert.equal(conductorEnAlcance(alcance, sinVehiculo), true);
    assert.equal(conductorEnAlcance(alcance, sinVehiculo, { ciudades: ['medellin'] }), true);
    assert.equal(conductorEnAlcance(alcance, sinVehiculo, { ciudades: ['Cali'] }), false);
    assert.equal(sinOperacionEnFiltro({ operaciones: ['Novaventa'] }, ['Medellín']), false);
  });

  test('unirVehiculosPersona junta los dos embeds sin repetir', () => {
    const p = unirVehiculosPersona({ vehiculos: [{ id: 'v1' }], vehiculos_auxiliar: [{ id: 'v1' }, { id: 'v2' }] });
    assert.deepEqual(p.vehiculos.map((v) => v.id), ['v1', 'v2']);
    assert.equal('vehiculos_auxiliar' in p, false);
  });
});
