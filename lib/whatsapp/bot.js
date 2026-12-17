// ============================================================
// lib/whatsapp/bot.js — La conversación del chatbot de WhatsApp.
//
// Es "pura": recibe la conversación guardada y el mensaje, y devuelve la
// conversación nueva y los mensajes a responder. No habla con Meta ni con
// la base directamente: todo lo que guarda o consulta lo hace a través de
// `acc` (lib/whatsapp/acciones.js en la vida real; acciones de ensayo en
// el simulador y en las pruebas). Así se puede probar sin WhatsApp.
//
// Menú:
//   1. Registrar vehículo  -> el mismo registro de /registro (propietario,
//      conductor, auxiliar, vehículo, autorización de datos y documentos).
//   2. Mis documentos      -> cédula + placa, ver estado y enviar renovaciones
//      (lo mismo que /actualizar-documentos).
//   3. Ayuda
// Palabras que sirven siempre: MENU, CANCELAR, AYUDA, BAJA (no más
// alertas) y ALTA (volver a recibirlas).
// ============================================================
import {
  limpiar, LONGITUD, validarCedula, validarNombre, validarTelefono, validarCorreo, validarPlaca, validarFechaExpedicion,
} from '../validaciones';
import { ciudadOficial } from '../ciudades';
import { TIPOS_VEHICULO } from '../vehiculos';
import { AMBIENTES } from '../ambientes';
import { celularColombiano } from './api';

export const TIPOS_SERVICIO = ['Carga', 'Pasajeros', 'Mixto'];
const HORAS_INACTIVIDAD = 24;
const MAX_INTENTOS_CONSULTA = 3;
const TAMANO_TROZO = 3500; // un mensaje de WhatsApp admite 4.096 caracteres

// ------------------------------------------------------------
// Utilidades de texto
// ------------------------------------------------------------
const normal = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

const texto = (t) => ({ tipo: 'texto', texto: t });
const botones = (t, lista) => ({ tipo: 'botones', texto: t, botones: lista });

/** Parte un texto largo en mensajes, sin cortar párrafos si se puede. */
export function trocear(t, max = TAMANO_TROZO) {
  const partes = [];
  let resto = String(t ?? '').trim();
  while (resto.length > max) {
    let corte = resto.lastIndexOf('\n', max);
    if (corte < max * 0.5) corte = resto.lastIndexOf(' ', max);
    if (corte < max * 0.5) corte = max;
    partes.push(resto.slice(0, corte).trim());
    resto = resto.slice(corte).trim();
  }
  if (resto) partes.push(resto);
  return partes;
}

/** "15/03/2010", "15-3-2010", "2010-03-15" -> "2010-03-15" (o null) */
export function leerFecha(valor) {
  const s = String(valor ?? '').trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

const fechaCorta = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

/** Elige de una lista por número ("3") o por texto ("camion" -> "Camión"). */
function elegir(m, opciones) {
  if (m.botonId && opciones.includes(m.botonId)) return m.botonId;
  const t = normal(m.texto);
  const n = Number(t);
  if (Number.isInteger(n) && n >= 1 && n <= opciones.length) return opciones[n - 1];
  return opciones.find((o) => normal(o) === t) || null;
}

const siNo = (m) => {
  const t = m.botonId || normal(m.texto);
  if (['si', 'sí', 's', '1', 'acepto', 'confirmar', 'confirmo'].includes(t)) return true;
  if (['no', 'n', '2', 'no_acepto'].includes(t)) return false;
  return null;
};

const esArchivo = (m) => m.tipo === 'imagen' || m.tipo === 'documento';

// ------------------------------------------------------------
// Menú y comandos globales
// ------------------------------------------------------------
const MENU = (saludo = '') =>
  botones(
    `${saludo}¿Qué quieres hacer? Elige una opción.\n\n` +
      'En cualquier momento puedes escribir *MENU* para volver aquí o *CANCELAR* para dejar lo que estás haciendo.',
    [
      { id: 'registrar', titulo: 'Registrar vehículo' },
      { id: 'documentos', titulo: 'Mis documentos' },
      { id: 'ayuda', titulo: 'Ayuda' },
    ]
  );

const SALUDO = '¡Hola! 👋 Soy el asistente de *Encargo a Terceros* de Opperar.\n\n';

function textoAyuda(acc) {
  return (
    '*¿Cómo te ayudo?*\n\n' +
    '• *Registrar vehículo*: inscribe un vehículo nuevo con su propietario y conductor, y envía los documentos iniciales.\n' +
    '• *Mis documentos*: con tu cédula y la placa ves qué documentos están vencidos o faltan, y envías la foto o el PDF del documento renovado.\n\n' +
    'Palabras que sirven siempre:\n' +
    '*MENU* volver al inicio · *CANCELAR* dejar lo que estás haciendo · *BAJA* no recibir más alertas · *ALTA* volver a recibirlas.\n\n' +
    (acc.contactoAyuda ? `Para hablar con una persona: ${acc.contactoAyuda}` : 'Para hablar con una persona, comunícate con el equipo de la operación que te atiende.')
  );
}

// ------------------------------------------------------------
// Preguntas del registro (en orden). `si` decide si aplica; `leer`
// valida la respuesta y devuelve { valor } o { error } (o { fin } para
// terminar el registro con un mensaje).
// ------------------------------------------------------------
const OMITIR = { id: 'omitir', titulo: 'Omitir' };
const ESTE_NUMERO = { id: 'este', titulo: 'Usar este número' };

function leerTelefono(m, conv, etiqueta) {
  const propio = celularColombiano(conv.telefono);
  const valor = m.botonId === 'este' && propio ? propio : limpiar.digitos(m.texto, LONGITUD.telefono);
  const error = validarTelefono(valor, etiqueta);
  return error ? { error } : { valor };
}

function leerCedulaDistinta(m, d, etiqueta, otras) {
  const valor = limpiar.digitos(m.texto, 15);
  const error = validarCedula(valor, etiqueta);
  if (error) return { error };
  if (otras.filter(Boolean).includes(valor)) return { error: `${etiqueta} debe ser de una persona distinta.` };
  return { valor };
}

const leerNombre = (etiqueta) => (m) => {
  // Se valida lo que escribió (no se le quitan números en silencio)
  const valor = String(m.texto ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const error = validarNombre(valor, etiqueta);
  return error ? { error } : { valor };
};

const leerExpedicion = (etiqueta) => (m) => {
  const valor = leerFecha(m.texto);
  if (!valor) return { error: 'Escribe la fecha como día/mes/año, por ejemplo 15/03/2010.' };
  const error = validarFechaExpedicion(valor, etiqueta);
  return error ? { error } : { valor };
};

const leerCiudad = (m) => {
  const valor = ciudadOficial(m.texto);
  return valor ? { valor } : { error: 'No encontré esa ciudad. Escribe el nombre del municipio completo, sin abreviaturas (ej: Medellín, Bogotá, Itagüí).' };
};

// El auxiliar puede ser el mismo propietario (si otra persona maneja):
// entonces no es un tercero y sus datos salen del propietario.
const auxEsTercero = (d) => d.tieneAux === true && d.auxEsProp !== true;
const conTerceros = (d) => d.condEsProp === false || auxEsTercero(d);
/** Datos del auxiliar: los suyos o, si es el propietario, los del propietario. */
export const datosAuxiliar = (d) =>
  d.auxEsProp === true
    ? { nombre_completo: d.prop?.nombre_completo, numero_documento: d.prop?.numero_documento, telefono: d.prop?.telefono }
    : d.aux;

export const PREGUNTAS = [
  // ---------- Propietario ----------
  {
    clave: 'prop.nombre_completo',
    preguntar: () => texto('*1. Propietario del vehículo*\n\n¿Cuál es el *nombre completo* del propietario? (como aparece en la cédula)'),
    leer: leerNombre('El nombre del propietario'),
  },
  {
    clave: 'prop.numero_documento',
    preguntar: () => texto('Número de *cédula o NIT* del propietario (solo números, sin puntos ni dígito de verificación).'),
    leer: (m) => leerCedulaDistinta(m, null, 'La cédula del propietario', []),
  },
  {
    clave: 'prop.fecha_expedicion_documento',
    preguntar: () => texto('*Fecha de expedición* de la cédula del propietario (día/mes/año, ej: 15/03/2010).'),
    leer: leerExpedicion('La fecha de expedición de la cédula del propietario'),
  },
  {
    clave: 'prop.ciudad_residencia',
    preguntar: () => texto('*Ciudad* de residencia del propietario.'),
    leer: leerCiudad,
  },
  {
    clave: 'prop.telefono',
    preguntar: (d, conv) =>
      celularColombiano(conv.telefono)
        ? botones('*Celular* del propietario (10 dígitos). Si es este mismo número de WhatsApp, toca el botón.', [ESTE_NUMERO])
        : texto('*Celular* del propietario (10 dígitos, empieza por 3).'),
    leer: (m, d, conv) => leerTelefono(m, conv, 'El celular del propietario'),
  },
  {
    clave: 'prop.correo',
    preguntar: () => botones('*Correo electrónico* del propietario. Si no tiene, toca Omitir.', [OMITIR]),
    leer: (m) => {
      if (m.botonId === 'omitir' || normal(m.texto) === 'omitir') return { valor: '' };
      const valor = limpiar.correo(m.texto);
      const error = validarCorreo(valor);
      return error ? { error } : { valor };
    },
  },
  // ---------- Conductor ----------
  {
    clave: 'condEsProp',
    preguntar: () =>
      botones('*2. Conductor*\n\n¿Quién maneja el vehículo?', [
        { id: 'si', titulo: 'El propietario' },
        { id: 'no', titulo: 'Otra persona' },
      ]),
    leer: (m) => {
      const v = siNo(m);
      return v === null ? { error: 'Toca una de las dos opciones.' } : { valor: v };
    },
  },
  {
    clave: 'cond.nombre_completo',
    si: (d) => d.condEsProp === false,
    preguntar: () => texto('*Nombre completo* del conductor.'),
    leer: leerNombre('El nombre del conductor'),
  },
  {
    clave: 'cond.numero_documento',
    si: (d) => d.condEsProp === false,
    preguntar: () => texto('Número de *cédula* del conductor.'),
    leer: (m, d) => leerCedulaDistinta(m, d, 'La cédula del conductor', [d.prop?.numero_documento]),
  },
  {
    clave: 'cond.fecha_expedicion_documento',
    si: (d) => d.condEsProp === false,
    preguntar: () => texto('*Fecha de expedición* de la cédula del conductor (día/mes/año).'),
    leer: leerExpedicion('La fecha de expedición de la cédula del conductor'),
  },
  {
    clave: 'cond.ciudad_residencia',
    si: (d) => d.condEsProp === false,
    preguntar: () => texto('*Ciudad* de residencia del conductor.'),
    leer: leerCiudad,
  },
  {
    clave: 'cond.telefono',
    si: (d) => d.condEsProp === false,
    preguntar: (d, conv) =>
      celularColombiano(conv.telefono) && d.prop?.telefono !== celularColombiano(conv.telefono)
        ? botones('*Celular* del conductor (10 dígitos). Si es este mismo número de WhatsApp, toca el botón.', [ESTE_NUMERO])
        : texto('*Celular* del conductor (10 dígitos, empieza por 3).'),
    leer: (m, d, conv) => leerTelefono(m, conv, 'El celular del conductor'),
  },
  // ---------- Auxiliar ----------
  {
    clave: 'tieneAux',
    preguntar: () =>
      botones('¿El vehículo lleva *auxiliar* (ayudante)?', [
        { id: 'si', titulo: 'Sí' },
        { id: 'no', titulo: 'No' },
      ]),
    leer: (m) => {
      const v = siNo(m);
      return v === null ? { error: 'Toca Sí o No.' } : { valor: v };
    },
  },
  {
    clave: 'auxEsProp',
    si: (d) => d.tieneAux === true && d.condEsProp === false,
    preguntar: () =>
      botones('¿El auxiliar es el mismo *propietario*?', [
        { id: 'si', titulo: 'Sí' },
        { id: 'no', titulo: 'No' },
      ]),
    leer: (m) => {
      const v = siNo(m);
      return v === null ? { error: 'Toca Sí o No.' } : { valor: v };
    },
  },
  {
    clave: 'aux.nombre_completo',
    si: auxEsTercero,
    preguntar: () => texto('*Nombre completo* del auxiliar.'),
    leer: leerNombre('El nombre del auxiliar'),
  },
  {
    clave: 'aux.numero_documento',
    si: auxEsTercero,
    preguntar: () => texto('Número de *cédula* del auxiliar.'),
    leer: (m, d) =>
      leerCedulaDistinta(m, d, 'La cédula del auxiliar', [d.prop?.numero_documento, d.condEsProp === false && d.cond?.numero_documento]),
  },
  {
    clave: 'aux.telefono',
    si: auxEsTercero,
    preguntar: () => texto('*Celular* del auxiliar (10 dígitos).'),
    leer: (m, d, conv) => leerTelefono(m, conv, 'El celular del auxiliar'),
  },
  {
    clave: 'declara',
    si: conTerceros,
    preguntar: (d) =>
      botones(
        `¿Confirmas que ${[d.condEsProp === false && 'el conductor', auxEsTercero(d) && 'el auxiliar'].filter(Boolean).join(' y ')} ` +
          'conoce(n) y acepta(n) la autorización de tratamiento de datos personales?',
        [
          { id: 'si', titulo: 'Sí, confirmo' },
          { id: 'no', titulo: 'No' },
        ]
      ),
    leer: (m) => {
      const v = siNo(m);
      if (v === null) return { error: 'Toca una de las dos opciones.' };
      if (!v) {
        return {
          fin:
            'Sin esa confirmación no podemos seguir con el registro. Compárteles la autorización y, cuando la conozcan, escribe *MENU* para empezar de nuevo.',
        };
      }
      return { valor: true };
    },
  },
  // ---------- Vehículo ----------
  {
    clave: 'veh.placa',
    preguntar: () => texto('*3. Vehículo*\n\n¿Cuál es la *placa*? (ej: ABC123)'),
    leer: async (m, d, conv, acc) => {
      const valor = limpiar.placa(m.texto);
      const error = validarPlaca(valor);
      if (error) return { error };
      if (await acc.placaExiste(valor)) {
        return {
          fin:
            `La placa *${valor}* ya está registrada, así que no se puede inscribir de nuevo. ` +
            'Si quieres enviar o renovar sus documentos, escribe *MENU* y elige *Mis documentos*.',
        };
      }
      return { valor };
    },
  },
  {
    clave: 'veh.tipo_vehiculo',
    preguntar: () =>
      texto(
        '¿Qué *tipo de vehículo* es? Responde con el número:\n\n' + TIPOS_VEHICULO.map((t, i) => `${i + 1}. ${t}`).join('\n')
      ),
    leer: (m) => {
      const valor = elegir(m, TIPOS_VEHICULO);
      return valor ? { valor } : { error: `Responde con un número del 1 al ${TIPOS_VEHICULO.length}.` };
    },
  },
  {
    clave: 'veh.tipo_servicio',
    preguntar: () => botones('¿Qué *tipo de servicio* presta?', TIPOS_SERVICIO.map((t) => ({ id: t, titulo: t }))),
    leer: (m) => {
      const valor = elegir(m, TIPOS_SERVICIO);
      return valor ? { valor } : { error: 'Toca una de las opciones.' };
    },
  },
  {
    clave: 'veh.ambiente',
    preguntar: () => botones('¿En qué *ambiente* trabaja?', AMBIENTES.map((t) => ({ id: t, titulo: t }))),
    leer: (m) => {
      const valor = elegir(m, AMBIENTES);
      return valor ? { valor } : { error: 'Toca una de las opciones.' };
    },
  },
  {
    clave: 'veh.kilometraje_actual',
    preguntar: () => botones('*Kilometraje actual* del vehículo (solo el número, ej: 152000). Si no lo sabes, toca Omitir.', [OMITIR]),
    leer: (m) => {
      if (m.botonId === 'omitir' || normal(m.texto) === 'omitir') return { valor: 0 };
      const digitos = String(m.texto ?? '').replace(/[.,\s]/g, '');
      if (!/^\d{1,7}$/.test(digitos)) return { error: 'Escribe solo el número de kilómetros (ej: 152000).' };
      return { valor: Number(digitos) };
    },
  },
];

function leerClave(d, clave) {
  return clave.split('.').reduce((o, k) => (o == null ? undefined : o[k]), d);
}

function ponerClave(d, clave, valor) {
  const partes = clave.split('.');
  const copia = { ...d };
  if (partes.length === 1) copia[partes[0]] = valor;
  else copia[partes[0]] = { ...(d[partes[0]] || {}), [partes[1]]: valor };
  return copia;
}

function siguientePregunta(d, despuesDe) {
  const desde = despuesDe ? PREGUNTAS.findIndex((p) => p.clave === despuesDe) + 1 : 0;
  return PREGUNTAS.slice(desde).find((p) => !p.si || p.si(d)) || null;
}

export function resumenRegistro(d) {
  const p = d.prop || {};
  const lineas = [
    '*Revisa los datos antes de guardar:*',
    '',
    `*Propietario:* ${p.nombre_completo} · C.C./NIT ${p.numero_documento}`,
    `Expedición: ${fechaCorta(p.fecha_expedicion_documento)} · ${p.ciudad_residencia} · Cel. ${p.telefono}${p.correo ? ` · ${p.correo}` : ''}`,
  ];
  if (d.condEsProp === false) {
    const c = d.cond || {};
    lineas.push(`*Conductor:* ${c.nombre_completo} · C.C. ${c.numero_documento}`);
    lineas.push(`Expedición: ${fechaCorta(c.fecha_expedicion_documento)} · ${c.ciudad_residencia} · Cel. ${c.telefono}`);
  } else {
    lineas.push('*Conductor:* el mismo propietario');
  }
  if (d.auxEsProp === true && d.tieneAux) lineas.push('*Auxiliar:* el mismo propietario');
  else if (d.tieneAux) lineas.push(`*Auxiliar:* ${d.aux?.nombre_completo} · C.C. ${d.aux?.numero_documento} · Cel. ${d.aux?.telefono}`);
  const v = d.veh || {};
  lineas.push(
    `*Vehículo:* ${v.placa} · ${v.tipo_vehiculo} · ${v.tipo_servicio} · ${v.ambiente}` +
      (v.kilometraje_actual ? ` · ${Number(v.kilometraje_actual).toLocaleString('es-CO')} km` : '')
  );
  return lineas.join('\n');
}

// ------------------------------------------------------------
// Documentos: cómo se muestran y cómo se piden
// ------------------------------------------------------------
const ORDEN_ESTADO = { vencido: 0, rechazado: 1, sin_cargar: 2, por_vencer: 3, en_revision: 4, vigente: 5 };

function describirDocumento(doc) {
  switch (doc.estado) {
    case 'vencido':
      return `❌ ${doc.nombre} — vencido${doc.vence ? ` (${fechaCorta(doc.vence)})` : ''}`;
    case 'por_vencer':
      return `⚠️ ${doc.nombre} — vence el ${fechaCorta(doc.vence)}`;
    case 'rechazado':
      return `🚫 ${doc.nombre} — rechazado${doc.observaciones ? `: ${doc.observaciones}` : ''}`;
    case 'en_revision':
      return `🕓 ${doc.nombre} — recibido, en revisión`;
    case 'vigente':
      return `✅ ${doc.nombre} — vigente${doc.vence ? ` hasta ${fechaCorta(doc.vence)}` : ''}`;
    default:
      return `⬜ ${doc.nombre} — sin cargar`;
  }
}

export function ordenarDocumentos(docs) {
  return [...docs].sort((a, b) => (ORDEN_ESTADO[a.estado || 'sin_cargar'] ?? 9) - (ORDEN_ESTADO[b.estado || 'sin_cargar'] ?? 9));
}

function listaDocumentos(d) {
  return texto(
    `*Documentos del vehículo ${d.placa}*\n\n` +
      d.docs.map((doc, i) => `${i + 1}. ${describirDocumento(doc)}`).join('\n') +
      '\n\nResponde con el *número* del documento que quieres enviar, o *MENU* para volver.'
  );
}

function pedirArchivo(objetivo, enRegistro, numero, total) {
  const contador = enRegistro && total ? ` (${numero} de ${total})` : '';
  let t = `Envía la *foto* o el *PDF* de: *${objetivo.titulo}*${contador}.`;
  if (objetivo.dobleCara) t += '\nSi tiene dos caras, envía primero el *frente* y luego el *reverso* (o un PDF con las dos).';
  if (objetivo.aceptaExcel) t += '\nTambién puedes enviar el archivo de Excel.';
  if (objetivo.plantilla) t += `\nDebe estar *firmada*. Descarga la plantilla aquí: ${objetivo.plantilla}`;
  if (enRegistro) return botones(t, [{ id: 'despues', titulo: 'Enviar después' }]);
  return botones(t, [{ id: 'volver', titulo: 'Volver a la lista' }]);
}

// ------------------------------------------------------------
// Punto de entrada
// ------------------------------------------------------------
/**
 * @param {{telefono:string, paso?:string, datos?:object, actualizado_en?:string, sin_alertas?:boolean}} conversacion
 * @param {{id?:string, tipo:string, texto?:string, botonId?:string, mediaId?:string, mime?:string, nombre?:string}} mensaje
 * @param {object} acc - acciones (ver lib/whatsapp/acciones.js)
 * @returns {Promise<{conversacion: object, salidas: object[]}>}
 */
export async function responder(conversacion, mensaje, acc) {
  const salidas = [];
  const decir = (...s) => salidas.push(...s);
  let conv = { paso: 'inicio', datos: {}, ...conversacion };
  const ir = (paso, datos = conv.datos) => {
    conv = { ...conv, paso, datos };
  };
  const m = { ...mensaje, texto: mensaje.texto ?? '' };
  const comando = normal(m.texto);
  const ahora = acc.ahora ? acc.ahora() : new Date();

  // ---- Comandos que sirven siempre ----
  if (['baja', 'stop', 'parar'].includes(comando)) {
    conv = { ...conv, sin_alertas: true };
    decir(texto('Listo, no te enviaremos más alertas por WhatsApp. Si quieres volver a recibirlas, escribe *ALTA*.'));
    return { conversacion: conv, salidas };
  }
  if (comando === 'alta') {
    conv = { ...conv, sin_alertas: false };
    decir(texto('Listo, volverás a recibir las alertas de tus documentos por WhatsApp. ✅'));
    return { conversacion: conv, salidas };
  }
  if (['menu', 'inicio', 'cancelar', 'salir'].includes(comando)) {
    ir('menu', {});
    decir(MENU(comando === 'cancelar' ? 'Listo, cancelado.\n\n' : ''));
    return { conversacion: conv, salidas };
  }
  if (comando === 'ayuda' || m.botonId === 'ayuda') {
    decir(texto(textoAyuda(acc)));
    if (conv.paso === 'inicio' || conv.paso === 'menu') {
      ir('menu', {});
      decir(MENU());
    }
    return { conversacion: conv, salidas };
  }

  // ---- Conversación vieja: se empieza de nuevo ----
  const enCurso = !['inicio', 'menu'].includes(conv.paso);
  const vieja = conv.actualizado_en && ahora - new Date(conv.actualizado_en) > HORAS_INACTIVIDAD * 3600 * 1000;
  if (enCurso && vieja) {
    ir('menu', {});
    // El botón "Actualizar documento" de una alerta sí debe funcionar
    if (m.botonId !== 'documentos') {
      decir(MENU('Tu conversación anterior se cerró por inactividad.\n\n'));
      return { conversacion: conv, salidas };
    }
  }

  // ---- Botón de una alerta: va directo a Mis documentos ----
  if (m.botonId === 'documentos' && !conv.paso.startsWith('doc:') && conv.paso !== 'archivo') {
    return iniciarDocumentos();
  }

  switch (true) {
    case conv.paso === 'inicio':
      ir('menu', {});
      decir(MENU(SALUDO));
      break;

    case conv.paso === 'menu': {
      const opcion = m.botonId || { 1: 'registrar', 2: 'documentos', 3: 'ayuda' }[comando] || '';
      if (opcion === 'registrar' || comando.includes('registr')) return iniciarRegistro();
      if (opcion === 'documentos' || comando.includes('document')) return iniciarDocumentos();
      decir(MENU());
      break;
    }

    // ---------------- Registro ----------------
    case conv.paso === 'reg:clausula': {
      const v = siNo(m);
      if (v === true) {
        const datos = { ...conv.datos, acepta: true };
        const primera = siguientePregunta(datos);
        ir(`reg:${primera.clave}`, datos);
        decir(texto('Gracias. Empecemos. ✍️'), primera.preguntar(datos, conv));
      } else if (v === false) {
        ir('menu', {});
        decir(
          texto('Entendido. Sin tu autorización de tratamiento de datos no podemos hacer el registro.'),
          MENU()
        );
      } else {
        decir(botonesClausula());
      }
      break;
    }

    case conv.paso.startsWith('reg:') && conv.paso !== 'reg:confirmar': {
      const clave = conv.paso.slice(4);
      const pregunta = PREGUNTAS.find((p) => p.clave === clave);
      if (!pregunta) {
        ir('menu', {});
        decir(MENU());
        break;
      }
      if (esArchivo(m)) {
        decir(texto('Todavía no es momento de enviar archivos; primero responde la pregunta.'), pregunta.preguntar(conv.datos, conv));
        break;
      }
      const r = await pregunta.leer(m, conv.datos, conv, acc);
      if (r.fin) {
        ir('menu', {});
        decir(texto(r.fin));
        break;
      }
      if (r.error) {
        decir(texto(`⚠️ ${r.error}`), pregunta.preguntar(conv.datos, conv));
        break;
      }
      const datos = ponerClave(conv.datos, clave, r.valor);
      const siguiente = siguientePregunta(datos, clave);
      if (siguiente) {
        ir(`reg:${siguiente.clave}`, datos);
        decir(siguiente.preguntar(datos, conv));
      } else {
        ir('reg:confirmar', datos);
        decir(confirmacion(datos));
      }
      break;
    }

    case conv.paso === 'reg:confirmar': {
      const opcion = m.botonId || comando;
      if (opcion === 'corregir') {
        const datos = { version: conv.datos.version, acepta: true };
        const primera = siguientePregunta(datos);
        ir(`reg:${primera.clave}`, datos);
        decir(texto('Listo, volvamos a empezar los datos.'), primera.preguntar(datos, conv));
        break;
      }
      if (opcion !== 'confirmar' && opcion !== 'si') {
        decir(confirmacion(conv.datos));
        break;
      }
      const r = await acc.registrar(conv.datos, conv.telefono);
      if (r.error) {
        decir(
          texto(`⚠️ No se pudo guardar el registro: ${r.error}`),
          botones('¿Qué quieres hacer?', [
            { id: 'confirmar', titulo: 'Intentar de nuevo' },
            { id: 'corregir', titulo: 'Corregir datos' },
          ])
        );
        break;
      }
      const datos = { placa: r.vehiculo.placa, vehiculoId: r.vehiculo.id, pase: r.pase, cola: r.documentos, total: r.documentos.length };
      decir(texto(`✅ ¡Listo! El vehículo *${r.vehiculo.placa}* quedó registrado.\n\nAhora envía los documentos iniciales, uno por uno.`));
      return siguienteDelRegistro(datos);
    }

    // ---------------- Mis documentos ----------------
    case conv.paso === 'doc:cedula': {
      const valor = limpiar.digitos(m.texto, 15);
      const error = validarCedula(valor, 'El número de documento');
      if (error) {
        decir(texto(`⚠️ ${error}`));
        break;
      }
      ir('doc:placa', { ...conv.datos, cedula: valor });
      decir(texto('Ahora escribe la *placa* del vehículo (ej: ABC123).'));
      break;
    }

    case conv.paso === 'doc:placa': {
      const placa = limpiar.placa(m.texto);
      const error = validarPlaca(placa);
      if (error) {
        decir(texto(`⚠️ ${error}`));
        break;
      }
      const r = await acc.consultar(conv.datos.cedula, placa, conv.telefono);
      if (r.error) {
        const intentos = (conv.datos.intentos || 0) + 1;
        if (intentos >= MAX_INTENTOS_CONSULTA) {
          ir('menu', {});
          decir(texto(`⚠️ ${r.error}\n\nRevisa los datos con la operación que te atiende.`), MENU());
        } else {
          ir('doc:cedula', { intentos });
          decir(texto(`⚠️ ${r.error}\n\nIntentemos de nuevo: escribe tu número de *cédula o NIT*.`));
        }
        break;
      }
      const datos = { cedula: conv.datos.cedula, placa: r.vehiculo.placa, pase: r.pase, docs: ordenarDocumentos(r.documentos) };
      ir('doc:elegir', datos);
      decir(listaDocumentos(datos));
      break;
    }

    case conv.paso === 'doc:elegir': {
      const n = Number(comando);
      const doc = Number.isInteger(n) ? conv.datos.docs?.[n - 1] : null;
      if (!doc) {
        decir(texto(esArchivo(m) ? 'Primero dime qué documento es: responde con su número.' : 'Responde con el número de la lista.'), listaDocumentos(conv.datos));
        break;
      }
      ir('archivo', { ...conv.datos, objetivo: { ...doc, titulo: doc.nombre }, indice: n - 1, volver: 'doc', frente: null });
      decir(pedirArchivo(conv.datos.objetivo, false));
      break;
    }

    // ---------------- Recibir un archivo ----------------
    case conv.paso === 'archivo':
      return recibirArchivo();

    default:
      ir('menu', {});
      decir(MENU());
  }

  return { conversacion: conv, salidas };

  // ============ funciones internas (usan conv / decir / ir) ============

  function botonesClausula() {
    return botones('¿Aceptas la autorización de tratamiento de datos personales?', [
      { id: 'acepto', titulo: 'Acepto' },
      { id: 'no_acepto', titulo: 'No acepto' },
    ]);
  }

  function confirmacion(datos) {
    return botones(resumenRegistro(datos), [
      { id: 'confirmar', titulo: 'Confirmar' },
      { id: 'corregir', titulo: 'Corregir datos' },
    ]);
  }

  async function iniciarRegistro() {
    const clausula = await acc.clausula();
    if (!clausula) {
      ir('menu', {});
      decir(texto('El registro no está disponible en este momento (falta la autorización de datos). Comunícate con la operación.'));
      return { conversacion: conv, salidas };
    }
    ir('reg:clausula', { version: clausula.version });
    decir(
      texto(
        '*Registro de vehículo* 🚚\n\nTe haré unas preguntas sobre el propietario, el conductor y el vehículo, y al final te pediré fotos de los documentos. Toma unos 10 minutos.\n\n' +
          'Primero lee la *autorización de tratamiento de datos personales* (Ley 1581 de 2012):'
      ),
      ...trocear(clausula.texto).map(texto),
      botonesClausula()
    );
    return { conversacion: conv, salidas };
  }

  function iniciarDocumentos() {
    ir('doc:cedula', {});
    decir(texto('*Mis documentos* 📄\n\nEscribe tu número de *cédula o NIT* (el del conductor o el del propietario), solo números.'));
    return { conversacion: conv, salidas };
  }

  async function siguienteDelRegistro(datos) {
    const [objetivo, ...resto] = datos.cola;
    if (!objetivo) {
      await acc.iniciarValidacion(datos.vehiculoId, datos.pase);
      ir('menu', {});
      decir(
        texto(
          `🎉 *Registro completo.* El equipo de la operación revisará la información y los documentos del vehículo *${datos.placa}*.\n\n` +
            'Si te falta algún documento, envíalo cuando quieras desde *Mis documentos* (escribe MENU).'
        )
      );
      return { conversacion: conv, salidas };
    }
    const numero = datos.total - datos.cola.length + 1;
    ir('archivo', { ...datos, cola: resto, objetivo, volver: 'reg', frente: null });
    decir(pedirArchivo(objetivo, true, numero, datos.total));
    return { conversacion: conv, salidas };
  }

  async function recibirArchivo() {
    const d = conv.datos;
    const opcion = m.botonId || comando;

    if (!esArchivo(m)) {
      if (d.frente && ['listo', 'completo'].includes(opcion)) return subir([d.frente]);
      if (d.volver === 'reg' && ['despues', 'omitir'].includes(opcion)) {
        decir(texto(`Listo, *${d.objetivo.titulo}* queda pendiente. Lo puedes enviar después desde *Mis documentos*.`));
        return siguienteDelRegistro(d);
      }
      if (d.volver === 'doc' && ['volver', 'lista'].includes(opcion)) {
        ir('doc:elegir', { ...d, objetivo: null, frente: null });
        decir(listaDocumentos(conv.datos));
        return { conversacion: conv, salidas };
      }
      if (m.tipo === 'otro') decir(texto('Ese tipo de mensaje no lo puedo leer. Envía una *foto* o un *PDF*.'));
      if (d.frente) decir(pedirReverso());
      else decir(pedirArchivo(d.objetivo, d.volver === 'reg', d.total - d.cola?.length, d.total));
      return { conversacion: conv, salidas };
    }

    const parte = { mediaId: m.mediaId, mime: m.mime || '', nombre: m.nombre || '', tipo: m.tipo };
    // Doble cara: la primera FOTO es el frente; se espera el reverso
    if (d.objetivo.dobleCara && !d.frente && m.tipo === 'imagen') {
      ir('archivo', { ...d, frente: parte });
      decir(pedirReverso());
      return { conversacion: conv, salidas };
    }
    return subir(d.frente ? [d.frente, parte] : [parte]);
  }

  function pedirReverso() {
    return botones('Recibí el *frente*. 👍 Ahora envía la foto del *reverso*. Si el documento no tiene reverso, toca el botón.', [
      { id: 'listo', titulo: 'No tiene reverso' },
    ]);
  }

  async function subir(partes) {
    const d = conv.datos;
    const r = await acc.subir(d.objetivo, partes, d.pase, conv.telefono);
    if (r.vencido) {
      ir('doc:cedula', {});
      decir(texto('La consulta se venció por seguridad. Escribe de nuevo tu número de *cédula o NIT* para continuar.'));
      return { conversacion: conv, salidas };
    }
    if (r.error) {
      ir('archivo', { ...d, frente: null });
      decir(texto(`⚠️ No se pudo guardar el archivo: ${r.error}\n\nIntenta enviarlo de nuevo.`));
      return { conversacion: conv, salidas };
    }
    decir(texto(`✅ *${d.objetivo.titulo}* recibido.${r.aviso ? ` ${r.aviso}` : ''} El equipo lo revisará.`));
    if (d.volver === 'reg') return siguienteDelRegistro({ ...d, frente: null, objetivo: null });

    const docs = d.docs.map((doc, i) => (i === d.indice ? { ...doc, estado: 'en_revision' } : doc));
    ir('doc:elegir', { cedula: d.cedula, placa: d.placa, pase: d.pase, docs });
    decir(listaDocumentos(conv.datos));
    return { conversacion: conv, salidas };
  }
}
