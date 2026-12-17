// Chatbot de WhatsApp (lib/whatsapp/*): la conversación con acciones de
// ensayo (no guarda nada), la lectura del webhook de Meta y las alertas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { responder, leerFecha, trocear, ordenarDocumentos, datosAuxiliar } from '../lib/whatsapp/bot.js';
import { crearAccionesEnsayo } from '../lib/whatsapp/ensayo.js';
import { extraerMensajes, cuerpoMensaje, telefonoE164, celularColombiano } from '../lib/whatsapp/api.js';
import { agruparAlertas, parametrosDocumentos } from '../lib/whatsapp/alertas.js';

const TEL = '+573001112233';

/** Conversa: cada paso es texto o { boton } / { foto } / { pdf }. Devuelve la conversación y lo último que dijo el bot. */
async function conversar(pasos, acc = crearAccionesEnsayo(), inicial = { telefono: TEL }) {
  let conv = inicial;
  let salidas = [];
  const todo = [];
  for (const p of pasos) {
    const mensaje =
      typeof p === 'string'
        ? { tipo: 'texto', texto: p }
        : p.boton
          ? { tipo: 'boton', botonId: p.boton, texto: p.boton }
          : p.foto
            ? { tipo: 'imagen', mediaId: p.foto, mime: 'image/jpeg' }
            : { tipo: 'documento', mediaId: p.pdf, mime: 'application/pdf' };
    ({ conversacion: conv, salidas } = await responder(conv, mensaje, acc));
    todo.push(...salidas);
  }
  return { conv, salidas, todo, ultimo: salidas.map((s) => s.texto).join('\n') };
}

test('el primer mensaje saluda y muestra el menú con 3 botones', async () => {
  const { conv, salidas } = await conversar(['hola']);
  assert.equal(conv.paso, 'menu');
  assert.match(salidas[0].texto, /Encargo a Terceros/);
  assert.deepEqual(salidas[0].botones.map((b) => b.id), ['registrar', 'documentos', 'ayuda']);
});

const REGISTRO_PROPIETARIO_CONDUCTOR = [
  'hola',
  { boton: 'registrar' },
  { boton: 'acepto' },
  'Ana María Pérez',
  '43.123.456',
  '15/03/2010',
  'medellin',
  { boton: 'este' },
  { boton: 'omitir' },
  { boton: 'si' }, // ella misma maneja
  { boton: 'no' }, // sin auxiliar
  'abc 123',
  '10', // NHR
  { boton: 'Carga' },
  { boton: 'Refrigerado' },
  '152.000',
];

test('registro completo: valida, resume y pide los documentos en orden', async () => {
  const { conv, salidas } = await conversar(REGISTRO_PROPIETARIO_CONDUCTOR);
  assert.equal(conv.paso, 'reg:confirmar');
  const d = conv.datos;
  assert.equal(d.prop.numero_documento, '43123456');
  assert.equal(d.prop.fecha_expedicion_documento, '2010-03-15');
  assert.equal(d.prop.ciudad_residencia, 'Medellín');
  assert.equal(d.prop.telefono, '3001112233'); // "usar este número"
  assert.equal(d.prop.correo, '');
  assert.equal(d.veh.placa, 'ABC123');
  assert.equal(d.veh.tipo_vehiculo, 'NHR');
  assert.equal(d.veh.kilometraje_actual, 152000);
  assert.equal(d.acepta, true);
  assert.match(salidas[0].texto, /el mismo propietario/);

  // Confirmar -> registra y pide el primer documento (doble cara: frente, reverso)
  const r = await conversar([{ boton: 'confirmar' }, { foto: 'f1' }, { foto: 'r1' }], undefined, conv);
  assert.match(r.todo[0].texto, /quedó registrado/);
  assert.match(r.todo.map((s) => s.texto).join('\n'), /Cédula del propietario\* \(1 de 3\)/);
  assert.match(r.ultimo, /Unirían las 2 caras|unirían las 2 caras/i);
  assert.match(r.ultimo, /Matrícula/);
});

test('registro: errores de validación repiten la pregunta sin avanzar', async () => {
  const { conv, ultimo } = await conversar(['hola', { boton: 'registrar' }, { boton: 'acepto' }, 'Ana1']);
  assert.equal(conv.paso, 'reg:prop.nombre_completo');
  assert.match(ultimo, /solo debe tener letras/);
  const r = await conversar(['Ana Pérez', '123'], undefined, conv);
  assert.equal(r.conv.paso, 'reg:prop.numero_documento');
  assert.match(r.ultimo, /entre 5 y 10 dígitos/);
});

test('registro: sin aceptar la autorización no sigue', async () => {
  const { conv, ultimo } = await conversar(['hola', { boton: 'registrar' }, { boton: 'no_acepto' }]);
  assert.equal(conv.paso, 'menu');
  assert.match(ultimo, /Sin tu autorización/);
});

test('registro: placa ya registrada termina con aviso', async () => {
  const pasos = REGISTRO_PROPIETARIO_CONDUCTOR.slice(0, 11).concat(['AAA111']);
  const { conv, ultimo } = await conversar(pasos);
  assert.equal(conv.paso, 'menu');
  assert.match(ultimo, /ya está registrada/);
});

test('registro con otro conductor y auxiliar: pide su confirmación y cédulas distintas', async () => {
  const pasos = REGISTRO_PROPIETARIO_CONDUCTOR.slice(0, 9).concat([
    { boton: 'no' },
    'Luis Gómez',
    '43123456', // misma cédula del propietario: no
  ]);
  const { conv, ultimo } = await conversar(pasos);
  assert.equal(conv.paso, 'reg:cond.numero_documento');
  assert.match(ultimo, /persona distinta/);
  const r = await conversar(['70111222', '01/02/2005', 'Bogotá', '3109998877', { boton: 'si' }, { boton: 'no' }, 'Pedro Ruiz', '80111222', '3205556677'], undefined, conv);
  assert.equal(r.conv.paso, 'reg:declara');
  assert.match(r.ultimo, /el conductor y el auxiliar/);
  const no = await conversar([{ boton: 'no' }], undefined, r.conv);
  assert.equal(no.conv.paso, 'menu');
});

test('registro: el auxiliar puede ser el mismo propietario (si otra persona maneja)', async () => {
  const pasos = REGISTRO_PROPIETARIO_CONDUCTOR.slice(0, 9).concat([
    { boton: 'no' }, // otra persona maneja
    'Luis Gómez',
    '70111222',
    '01/02/2005',
    'Bogotá',
    '3109998877',
    { boton: 'si' }, // lleva auxiliar
  ]);
  const { conv, ultimo } = await conversar(pasos);
  assert.equal(conv.paso, 'reg:auxEsProp');
  assert.match(ultimo, /mismo \*propietario\*/);
  // Sí: no pide los datos del auxiliar y solo el conductor declara la autorización
  const r = await conversar([{ boton: 'si' }], undefined, conv);
  assert.equal(r.conv.paso, 'reg:declara');
  assert.match(r.ultimo, /¿Confirmas que el conductor conoce/);
  assert.deepEqual(datosAuxiliar(r.conv.datos), { nombre_completo: 'Ana María Pérez', numero_documento: '43123456', telefono: '3001112233' });
});

test('registro: si el propietario maneja, no se pregunta si es el auxiliar', async () => {
  const pasos = REGISTRO_PROPIETARIO_CONDUCTOR.slice(0, 10).concat([{ boton: 'si' }]);
  const { conv } = await conversar(pasos);
  assert.equal(conv.paso, 'reg:aux.nombre_completo');
});

test('mis documentos: consulta, lista por urgencia y recibe el archivo', async () => {
  const fallo = await conversar(['hola', { boton: 'documentos' }, '999999', 'ABC123']);
  assert.equal(fallo.conv.paso, 'doc:cedula');
  assert.match(fallo.ultimo, /no coinciden/);

  const { conv, ultimo } = await conversar(['12345678', 'ABC123'], undefined, fallo.conv);
  assert.equal(conv.paso, 'doc:elegir');
  assert.match(ultimo, /^\*Documentos del vehículo ABC123\*\n\n1\. ❌ SOAT/);
  assert.match(ultimo, /⬜ Cédula del conductor — sin cargar/);

  const r = await conversar(['1', { pdf: 'p1' }], undefined, conv);
  assert.equal(r.conv.paso, 'doc:elegir');
  assert.match(r.ultimo, /1\. 🕓 SOAT — recibido, en revisión/);
});

test('mis documentos: tres intentos fallidos vuelven al menú', async () => {
  const { conv } = await conversar(['hola', { boton: 'documentos' }, '111111', 'ABC123', '111111', 'ABC123', '111111', 'ABC123']);
  assert.equal(conv.paso, 'menu');
});

test('el botón de una alerta abre Mis documentos aunque la conversación sea vieja', async () => {
  const vieja = { telefono: TEL, paso: 'reg:veh.placa', datos: {}, actualizado_en: '2026-01-01T00:00:00Z' };
  const { conv } = await conversar([{ boton: 'documentos' }], undefined, vieja);
  assert.equal(conv.paso, 'doc:cedula');
  const otra = await conversar(['ABC123'], undefined, vieja);
  assert.equal(otra.conv.paso, 'menu');
  assert.match(otra.ultimo, /inactividad/);
});

test('BAJA y ALTA cambian las alertas; MENU y CANCELAR vuelven al inicio', async () => {
  const baja = await conversar(['BAJA']);
  assert.equal(baja.conv.sin_alertas, true);
  const alta = await conversar(['alta'], undefined, baja.conv);
  assert.equal(alta.conv.sin_alertas, false);
  const enCurso = await conversar(['hola', { boton: 'documentos' }, 'Cancelar']);
  assert.equal(enCurso.conv.paso, 'menu');
  assert.match(enCurso.ultimo, /cancelado/);
});

test('fechas, trozos y orden de documentos', () => {
  assert.equal(leerFecha('5/3/2010'), '2010-03-05');
  assert.equal(leerFecha('2010-03-05'), '2010-03-05');
  assert.equal(leerFecha('marzo 2010'), null);
  const partes = trocear('a'.repeat(5000) + '\n' + 'b'.repeat(100), 3500);
  assert.ok(partes.every((p) => p.length <= 3500));
  assert.equal(partes.join('').replace(/\s/g, '').length, 5100);
  assert.deepEqual(
    ordenarDocumentos([{ estado: 'vigente' }, { estado: null }, { estado: 'vencido' }]).map((d) => d.estado),
    ['vencido', null, 'vigente']
  );
});

test('webhook de Meta: texto, botones, plantilla y documento; ignora estados', () => {
  const body = {
    entry: [
      {
        changes: [
          {
            value: {
              contacts: [{ wa_id: '573001112233', profile: { name: 'Ana' } }],
              messages: [
                { id: 'w1', from: '573001112233', type: 'text', text: { body: 'hola' } },
                { id: 'w2', from: '573001112233', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'registrar', title: 'Registrar vehículo' } } },
                { id: 'w3', from: '573001112233', type: 'button', button: { payload: 'documentos', text: 'Actualizar documento' } },
                { id: 'w4', from: '573001112233', type: 'document', document: { id: 'm1', mime_type: 'application/pdf', filename: 'soat.pdf' } },
                { id: 'w5', from: '573001112233', type: 'sticker' },
              ],
            },
          },
          { value: { statuses: [{ id: 'x', status: 'delivered' }] } },
        ],
      },
    ],
  };
  const m = extraerMensajes(body);
  assert.equal(m.length, 5);
  assert.equal(m[0].telefono, '+573001112233');
  assert.equal(m[0].nombrePerfil, 'Ana');
  assert.deepEqual(m.map((x) => x.mensaje.tipo), ['texto', 'boton', 'boton', 'documento', 'otro']);
  assert.equal(m[1].mensaje.botonId, 'registrar');
  assert.equal(m[2].mensaje.botonId, 'documentos');
  assert.equal(m[3].mensaje.nombre, 'soat.pdf');
  assert.deepEqual(extraerMensajes({}), []);
});

test('formato hacia Meta: teléfonos y botones recortados a 20 caracteres', () => {
  assert.equal(telefonoE164('3001112233'), '+573001112233');
  assert.equal(telefonoE164('+57 300 111 2233'), '+573001112233');
  assert.equal(telefonoE164('12345'), null);
  assert.equal(celularColombiano('+573001112233'), '3001112233');
  assert.equal(celularColombiano('+15551234567'), null);
  const cuerpo = cuerpoMensaje('+573001112233', { tipo: 'botones', texto: 'x', botones: [{ id: 'a', titulo: 'Un título bastante largo' }] });
  assert.equal(cuerpo.to, '573001112233');
  assert.equal(cuerpo.interactive.action.buttons[0].reply.title.length, 20);
});

test('alertas: un mensaje por persona y vehículo; respeta BAJA, log y vencidos viejos', () => {
  const vehiculos = [
    {
      id: 'v1',
      placa: 'ABC123',
      activo: true,
      conductores: { nombre_completo: 'Ana Pérez', telefono: '3001112233' },
      propietarios: { nombre_completo: 'Ana Pérez', contacto: '3001112233' }, // mismo número: un aviso
    },
    { id: 'v2', placa: 'XYZ789', activo: true, conductores: { nombre_completo: 'Luis', telefono: '3109998877' }, propietarios: null },
  ];
  const docs = [
    { documento_id: 'd1', tipo_documento: 'SOAT', vehiculo_id: 'v1', fecha_vencimiento: '2026-12-10', dias_restantes: 3 },
    { documento_id: 'd2', tipo_documento: 'Tecnomecánica', vehiculo_id: 'v1', fecha_vencimiento: '2026-12-12', dias_restantes: 5 },
    { documento_id: 'd3', tipo_documento: 'SOAT', vehiculo_id: 'v1', fecha_vencimiento: '2026-12-01', dias_restantes: -6 },
    { documento_id: 'd4', tipo_documento: 'Póliza', vehiculo_id: 'v1', fecha_vencimiento: '2026-10-01', dias_restantes: -67 },
    { documento_id: 'd5', tipo_documento: 'SOAT', vehiculo_id: 'v2', fecha_vencimiento: '2026-12-10', dias_restantes: 3 },
  ];
  const grupos = agruparAlertas(docs, vehiculos, new Set(['d3|WA_VENCIDO|+573001112233']), new Set(['+573109998877']));
  assert.equal(grupos.length, 1);
  assert.equal(grupos[0].tipo, 'por_vencer');
  assert.deepEqual(grupos[0].docs.map((d) => d.documento_id), ['d1', 'd2']);
  assert.deepEqual(parametrosDocumentos(grupos[0]), ['Ana', 'SOAT y Tecnomecánica', 'ABC123', '10/12/2026']);
});
