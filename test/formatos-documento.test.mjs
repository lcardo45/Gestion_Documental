// Formatos aceptados por tipo de documento (lib/formatosDocumento.js):
// la inspección física acepta Excel; el resto sigue en PDF o imágenes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aceptaExcel,
  extensionPermitida,
  mimePermitido,
  esExcel,
  acceptDe,
} from '../lib/formatosDocumento.js';

const INSPECCION = { nombre: 'Inspección física del vehículo' };
const SOAT = { nombre: 'SOAT' };
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

test('solo la inspección física acepta Excel (sin importar tildes ni mayúsculas)', () => {
  assert.equal(aceptaExcel(INSPECCION), true);
  assert.equal(aceptaExcel('INSPECCION FISICA DEL VEHICULO'), true);
  assert.equal(aceptaExcel(SOAT), false);
  assert.equal(aceptaExcel(null), false);
});

test('inspección: PDF, imágenes y Excel; nunca .xlsm, SVG ni HTML', () => {
  for (const ok of ['insp.xlsx', 'INSP.XLS', 'insp.pdf', 'foto.jpg']) assert.equal(extensionPermitida(ok, INSPECCION), true, ok);
  for (const no of ['insp.xlsm', 'x.svg', 'x.html', 'insp.xlsx.exe', 'insp']) assert.equal(extensionPermitida(no, INSPECCION), false, no);
});

test('los demás documentos siguen sin aceptar Excel', () => {
  assert.equal(extensionPermitida('soat.xlsx', SOAT), false);
  assert.equal(extensionPermitida('soat.pdf', SOAT), true);
  assert.equal(mimePermitido(XLSX, SOAT), false);
});

test('tipo MIME del navegador', () => {
  assert.equal(mimePermitido(XLSX, INSPECCION), true);
  assert.equal(mimePermitido('application/vnd.ms-excel', INSPECCION), true);
  assert.equal(mimePermitido('application/pdf', SOAT), true);
  assert.equal(mimePermitido('image/svg+xml', INSPECCION), false);
});

test('accept del selector y detección de Excel', () => {
  assert.equal(acceptDe(INSPECCION), 'image/*,.pdf,.xlsx,.xls');
  assert.equal(acceptDe(SOAT), 'image/*,.pdf');
  assert.equal(esExcel('vehiculo/123_inspeccion.xlsx'), true);
  assert.equal(esExcel('vehiculo/123_soat.pdf'), false);
});
