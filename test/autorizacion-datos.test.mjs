// Autorización de tratamiento de datos (Ley 1581) en los checklists:
//   - Propietario que aceptó la cláusula en el registro público: la
//     autorización queda cumplida sin documento firmado.
//   - Propietario inscrito por el personal interno (sin aceptación en
//     línea): se sigue pidiendo el documento firmado.
//   - Conductor que es OTRA persona: sigue necesitando su firma (el
//     propietario no puede autorizar por él).
//   - Conductor que es el mismo propietario: lo cubre la aceptación.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fijarTablas } from './supabaseFalso.mjs';
import {
  checklistPropietarios,
  checklistConductores,
  checklistVehiculos,
  resumirChecklist,
  esAutorizacionDatos,
} from '../lib/documentos.js';

const TIPOS = [
  { id: 't-aut-p', nombre: 'Autorización tratamiento de datos firmada', aplica_a: 'propietario', obligatorio: true, tiene_vencimiento: false },
  { id: 't-ced-p', nombre: 'Cédula', aplica_a: 'propietario', obligatorio: true, tiene_vencimiento: false },
  { id: 't-aut-c', nombre: 'Autorización tratamiento de datos firmada', aplica_a: 'conductor', obligatorio: true, tiene_vencimiento: false },
  { id: 't-aut-tercero', nombre: 'Autorización tratamiento de datos firmada (tercero autorizado)', aplica_a: 'propietario', obligatorio: true, tiene_vencimiento: false, pago_tercero: 'tercero' },
];

const ACEPTACION = { id: 'cons1', propietario_id: 'p-linea', numero_documento: '111', aceptado_en: '2026-12-01T15:00:00Z', version: 'v1' };

beforeEach(() =>
  fijarTablas({
    tipos_documento: TIPOS,
    documentos: [],
    consentimientos: [ACEPTACION],
    terceros_autorizados: [],
    configuracion: [],
    conductores: [
      { id: 'c-otro', numero_documento: '999' }, // otra persona
      { id: 'c-mismo', numero_documento: '111' }, // es el propietario p-linea
    ],
    propietarios: [
      { id: 'p-linea', numero_documento: '111' },
      { id: 'p-interno', numero_documento: '222' },
    ],
    vehiculos: [],
  })
);

const fila = (filas, tipoId) => filas.find((f) => f.tipo_documento.id === tipoId);

test('resumirChecklist cuenta los aprobados (antes siempre daba 0)', () => {
  const ob = { obligatorio: true };
  const r = resumirChecklist([
    { tipo_documento: ob, revision: 'aprobado' },
    { tipo_documento: ob, revision: 'aprobado' },
    { tipo_documento: ob, revision: 'por_aprobar' },
    { tipo_documento: ob, revision: 'falta' },
    { tipo_documento: { obligatorio: false }, revision: 'falta' }, // opcional: no cuenta
    { tipo_documento: ob, revision: 'falta', cubierto_por_propietario: true }, // se cuenta en el propietario
  ]);
  assert.deepEqual(
    { total: r.total, aprobados: r.aprobados, por_aprobar: r.por_aprobar, falta: r.falta, pendientes: r.pendientes, completo: r.completo },
    { total: 4, aprobados: 2, por_aprobar: 1, falta: 1, pendientes: 2, completo: false }
  );
  const todo = resumirChecklist([{ tipo_documento: ob, revision: 'aprobado' }]);
  assert.equal(todo.completo, true);
  assert.equal(todo.pendientes, 0);
});

test('esAutorizacionDatos: la propia sí, la del tercero autorizado no', () => {
  assert.equal(esAutorizacionDatos(TIPOS[0]), true);
  assert.equal(esAutorizacionDatos(TIPOS[2]), true);
  assert.equal(esAutorizacionDatos(TIPOS[1]), false);
  assert.equal(esAutorizacionDatos(TIPOS[3]), false);
});

describe('propietario', () => {
  test('aceptó en línea -> autorización cumplida sin documento', async () => {
    const filas = (await checklistPropietarios([{ id: 'p-linea' }])).get('p-linea');
    const aut = fila(filas, 't-aut-p');
    assert.equal(aut.revision, 'aprobado');
    assert.equal(aut.documento, null);
    assert.equal(aut.aceptada_en_linea.aceptado_en, ACEPTACION.aceptado_en);
    // Los demás documentos no cambian
    assert.equal(fila(filas, 't-ced-p').revision, 'falta');
    assert.equal(resumirChecklist(filas).pendientes, 1); // solo la cédula
  });

  test('inscrito por el personal interno -> se pide la autorización firmada', async () => {
    const filas = (await checklistPropietarios([{ id: 'p-interno' }])).get('p-interno');
    const aut = fila(filas, 't-aut-p');
    assert.equal(aut.revision, 'falta');
    assert.equal(aut.aceptada_en_linea, undefined);
  });

  test('en el checklist del vehículo también queda cumplida', async () => {
    const mapa = await checklistVehiculos([{ id: 'v1', propietario_id: 'p-linea', conductor_id: null }], { roles: ['propietario'] });
    assert.equal(fila(mapa.get('v1'), 't-aut-p').revision, 'aprobado');
  });
});

describe('conductor', () => {
  test('otra persona -> sigue necesitando su autorización firmada', async () => {
    const filas = (await checklistConductores([{ id: 'c-otro' }])).get('c-otro');
    const aut = fila(filas, 't-aut-c');
    assert.equal(aut.revision, 'falta');
    assert.equal(aut.aceptada_en_linea, undefined);
  });

  test('el mismo propietario -> lo cubre su aceptación en línea', async () => {
    const filas = (await checklistConductores([{ id: 'c-mismo' }])).get('c-mismo');
    const aut = fila(filas, 't-aut-c');
    assert.equal(aut.revision, 'aprobado');
    assert.equal(aut.cubierto_por_propietario, true);
    assert.ok(aut.aceptada_en_linea);
  });
});
