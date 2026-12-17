// Pruebas de las reglas de alertas (lib/alertasDocumentos.js) y del ciclo
// de mantenimiento (lib/vehiculos.js). Solo lógica pura: no envían correos.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  UMBRAL_AUXILIAR,
  UMBRAL_COORDINADOR,
  clasificarAlerta,
  describirDias,
  escaparHtml,
  armarCorreo,
  destinatariosDe,
  inicioDeHoyColombia,
} from '../lib/alertasDocumentos.js';
import { estadoMantenimiento, normalizarPlaca, marcaCamPorCodigoSap } from '../lib/vehiculos.js';
import { estadoCam } from '../lib/correosAprobacion.js';

describe('"Creado en el CAM" sale del código SAP del propietario', () => {
  const AHORA = '2026-12-04T15:00:00.000Z';

  test('al guardar un código SAP se marca, con quién y cuándo', () => {
    assert.deepEqual(marcaCamPorCodigoSap({ creado_cam: false }, '  4500123 ', 'Ana', AHORA), {
      creado_cam: true,
      creado_cam_por: 'Ana (código SAP)',
      creado_cam_en: AHORA,
    });
  });

  test('si ya estaba marcado no cambia (conserva quién y cuándo)', () => {
    assert.deepEqual(marcaCamPorCodigoSap({ creado_cam: true, codigo_sap: '1' }, '2', 'Ana', AHORA), {});
  });

  test('al borrar el código SAP se desmarca', () => {
    assert.deepEqual(marcaCamPorCodigoSap({ creado_cam: true }, '   ', 'Ana', AHORA), {
      creado_cam: false,
      creado_cam_por: null,
      creado_cam_en: null,
    });
  });

  test('sin código y sin marca no hace nada', () => {
    assert.deepEqual(marcaCamPorCodigoSap({ creado_cam: false }, null, 'Ana', AHORA), {});
  });
  test('el correo de aprobación dice si falta crear al propietario en el CAM', () => {
    assert.match(estadoCam({ creado_cam: false, propietarios: { codigo_sap: null } }), /^Pendiente: crear al propietario en el CAM/);
    assert.match(estadoCam({ creado_cam: true, propietarios: { codigo_sap: '4500123' } }), /SAP del propietario: 4500123/);
  });
});

describe('clasificación de alertas de documentos', () => {
  test('umbrales: vencido, coordinador (3 días), auxiliar (7 días)', () => {
    assert.equal(clasificarAlerta(-1), 'VENCIDO');
    assert.equal(clasificarAlerta(0), `${UMBRAL_COORDINADOR}_DIAS`);
    assert.equal(clasificarAlerta(UMBRAL_COORDINADOR), `${UMBRAL_COORDINADOR}_DIAS`);
    assert.equal(clasificarAlerta(UMBRAL_COORDINADOR + 1), `${UMBRAL_AUXILIAR}_DIAS`);
    assert.equal(clasificarAlerta(UMBRAL_AUXILIAR), `${UMBRAL_AUXILIAR}_DIAS`);
    assert.equal(clasificarAlerta(UMBRAL_AUXILIAR + 1), null);
  });

  test('texto de los días', () => {
    assert.equal(describirDias(-2), 'Vencido hace 2 día(s)');
    assert.equal(describirDias(0), 'Vence HOY');
    assert.equal(describirDias(5), 'Vence en 5 día(s)');
  });
});

describe('correo de alerta', () => {
  const docs = [
    { placa: 'ABC123', tipo_documento: 'SOAT', aplica_a: 'vehiculo', dias_restantes: 5, fecha_vencimiento: '2026-12-09' },
    { placa: 'XYZ987', tipo_documento: 'Licencia', aplica_a: 'conductor', dias_restantes: -1, fecha_vencimiento: '2026-12-03' },
  ];

  test('asunto cuenta vencidos y por vencer', () => {
    const correo = armarCorreo('Ana', docs);
    assert.match(correo.asunto, /1 documento\(s\) vencido\(s\) y 1 por vencer/);
  });

  test('ordena del más urgente al menos urgente', () => {
    const { texto } = armarCorreo('Ana', docs);
    assert.ok(texto.indexOf('XYZ987') < texto.indexOf('ABC123'));
  });

  test('el HTML escapa datos que vienen de formularios', () => {
    const { html } = armarCorreo('<script>x</script>', [{ ...docs[0], placa: '<img src=x>' }]);
    assert.ok(!html.includes('<script>'));
    assert.ok(!html.includes('<img src=x>'));
    assert.equal(escaparHtml(`"a" & 'b'`), '&quot;a&quot; &amp; &#39;b&#39;');
  });
});

describe('a quién le llega', () => {
  const perfiles = [
    { id: 'a1', rol: 'auxiliar', perfil_negocios: [{ negocio_id: 'n1' }] },
    { id: 'c1', rol: 'coordinador', perfil_negocios: [{ negocio_id: 'n1' }] },
    { id: 'a2', rol: 'auxiliar', perfil_negocios: [{ negocio_id: 'n2' }] },
  ];
  const asignados = new Map([['v1', [{ id: 'x1', rol: 'admin' }, { id: 'a1', rol: 'auxiliar' }]]]);
  const ids = (lista) => lista.map((d) => `${d.perfil.id}:${d.motivo}`);

  test('auxiliares del negocio + asignados a mano, sin repetir', () => {
    const lista = destinatariosDe({ negocioId: 'n1', vehiculoId: 'v1', conCoordinadores: false }, { perfiles, asignados });
    assert.deepEqual(ids(lista), ['a1:auxiliar', 'x1:asignado']);
  });

  test('coordinadores solo cuando corresponde', () => {
    const lista = destinatariosDe({ negocioId: 'n1', vehiculoId: null, conCoordinadores: true }, { perfiles, asignados });
    assert.deepEqual(ids(lista), ['a1:auxiliar', 'c1:coordinador']);
  });

  test('vehículo sin negocio: solo los asignados', () => {
    const lista = destinatariosDe({ negocioId: null, vehiculoId: 'v1', conCoordinadores: true }, { perfiles, asignados });
    assert.deepEqual(ids(lista), ['x1:asignado', 'a1:asignado']);
  });
});

test('inicio del día en Colombia es las 05:00 UTC', () => {
  const { fecha, desde } = inicioDeHoyColombia();
  assert.match(fecha, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(desde, `${fecha}T05:00:00.000Z`);
});

describe('mantenimiento por kilometraje (ciclo de 5.000 km, aviso a los 4.500)', () => {
  const estado = (actual, ultimo) =>
    estadoMantenimiento({ kilometraje_actual: actual, kilometraje_ultimo_mantenimiento: ultimo });

  test('niveles ok / aviso / vencido', () => {
    assert.equal(estado(14_499, 10_000).nivel, 'ok');
    assert.equal(estado(14_500, 10_000).nivel, 'aviso');
    assert.equal(estado(15_000, 10_000).nivel, 'vencido');
  });

  test('faltan, porcentaje y sin kilometraje', () => {
    const e = estado(12_500, 10_000);
    assert.equal(e.recorridos, 2_500);
    assert.equal(e.faltan, 2_500);
    assert.equal(e.porcentaje, 50);
    assert.equal(estado(0, 0).sinKilometraje, true);
    assert.equal(estado(9_000, 10_000).recorridos, 0); // lectura menor que el último mantenimiento
  });

  test('normalizarPlaca (lectura de Celuweb)', () => {
    assert.equal(normalizarPlaca('abc-123'), 'ABC123');
    assert.equal(normalizarPlaca('ABC12D'), 'ABC12D');
    assert.equal(normalizarPlaca('placa?'), '');
  });
});
