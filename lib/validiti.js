// ============================================================
// lib/validiti.js — Consulta automática de antecedentes en Validiti
// (API V2, contrato 2.0.0 del 19-nov-2026).
//
// Cómo funciona la API (asíncrona):
//   1. POST /api/v1/external/oauth/token -> accessToken (15 min; se cachea).
//      El token sigue en la ruta de la V1 y sirve para la V2.
//   2. POST /api/v2/consultas            -> consulta_id (EN_PROCESO)
//   3. El resultado llega después, de dos formas:
//        - webhook: Validiti hace POST a /api/validiti/callback con un aviso
//          corto (consulta_id, estado, resultado) firmado con HMAC.
//        - polling: GET /api/v2/consultas/{id} (máx. 1 cada 10 s):
//          202 mientras está en proceso, 200 con TERMINADA o FALLIDA.
//      En los dos casos el detalle por fuente se lee con el GET.
//   4. PDF: GET /api/v2/consultas/{id}/pdf entrega un enlace firmado de
//      5 minutos, sin costo y cuantas veces se pida. Por eso el PDF NO se
//      copia a Supabase: se guarda solo el consulta_id y el enlace se pide
//      al descargar (ver RUTA_PDF_V2).
//   5. Si alguna fuente quedó NO_DISPONIBLE, se reintenta UNA vez de forma
//      automática (POST /reintentar). La consulta conserva su id y el
//      resultado nuevo reemplaza al anterior.
//
// Una consulta por registro (vehículo, propietario, conductor), cada
// una con su perfil (VALIDITI_PERFIL_*), para que cada uno tenga su PDF.
// El consulta_id se guarda en la columna verification_id (mismo papel que
// el verificationId de la V1).
//
// Resultado de Validiti -> resultado nuestro:
//   CUMPLE y todas las fuentes respondieron          -> aprobado
//   CUMPLE con fuentes no disponibles,
//   CUMPLE_CON_ALERTA, CUMPLE_NO_VERIFICABLE          -> aprobado_con_alertas
//   NO_CUMPLE por una fuente que no cumple            -> rechazado
//   NO_CUMPLE solo porque no respondieron fuentes     -> aprobado_con_alertas
//     (o error si no respondió ninguna)                  (revisión manual)
//   FALLIDA / sin respuesta                           -> error
//
// Resultado -> etapa del registro en Control de operaciones (solo si
// está en la etapa 1, ver aplicarEtapaValiditi):
//   todos aprobados -> 2. Validiti ✓ · alguno rechazado -> Rechazados ·
//   lo demás (alertas, pendiente, error)     -> 1. Validar antecedentes
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { leerConfiguracion } from './configuracion';
import { notificarRechazo } from './correosRechazo';
import { responderArchivo } from './almacenamiento';

// Acepta los nombres del archivo de credenciales de Validiti
// (VALIDITI_API_BASE_URL / VALIDITI_TOKEN_URL) y los anteriores. Si la base
// llega con /api, /api/v1 o /api/v2 al final, se quita: las rutas lo agregan.
const BASE_URL = (process.env.VALIDITI_BASE_URL || process.env.VALIDITI_API_BASE_URL || '')
  .trim()
  .replace(/\/+$/, '')
  .replace(/\/api(\/v[12])?$/i, '');
const TOKEN_URL = (process.env.VALIDITI_TOKEN_URL || '').trim() || `${BASE_URL}/api/v1/external/oauth/token`;
const CLIENT_ID = process.env.VALIDITI_CLIENT_ID;
const CLIENT_SECRET = process.env.VALIDITI_CLIENT_SECRET;
const PERFILES = {
  vehiculo: process.env.VALIDITI_PERFIL_VEHICULO,
  conductor: process.env.VALIDITI_PERFIL_CONDUCTOR,
  // Si no hay un perfil propio para propietarios, se usa el de conductor
  propietario: process.env.VALIDITI_PERFIL_PROPIETARIO || process.env.VALIDITI_PERFIL_CONDUCTOR,
};

// Si no llega resultado en este tiempo, se marca error. Da margen para el
// reintento automático de las fuentes no disponibles.
const MINUTOS_MAXIMO_PENDIENTE = 45;
const SEGUNDOS_ENTRE_SONDEOS = 10; // límite de la API por consulta
const REINTENTOS_AUTOMATICOS = 1;

// Marca en validiti_pdf_ruta para los PDF de la V2: el archivo no está en
// Supabase, se pide a Validiti al descargar. Las rutas viejas (V1) siguen
// apuntando al bucket "documentos" (o a SharePoint, 'sharepoint:...', si
// ya se migraron: lib/almacenamiento).
const RUTA_PDF_V2 = 'validiti-v2:';

export const RESULTADOS_VALIDITI = {
  pendiente: { texto: 'Consultando...', clase: 'bg-info text-dark' },
  aprobado: { texto: 'Aprobado', clase: 'bg-success' },
  aprobado_con_alertas: { texto: 'Aprobado con alertas', clase: 'bg-warning text-dark' },
  rechazado: { texto: 'Rechazado', clase: 'bg-danger' },
  error: { texto: 'Error en la consulta', clase: 'bg-secondary' },
  no_configurado: { texto: 'Sin consulta automática', clase: 'bg-light text-dark border' },
};

const TABLA = { vehiculo: 'vehiculos', conductor: 'conductores', propietario: 'propietarios' };

/** ¿Están las credenciales (y el perfil de esa entidad, si se pide)? */
export function validitiConfigurado(entidad) {
  if (!BASE_URL || !CLIENT_ID || !CLIENT_SECRET) return false;
  return entidad ? Boolean(PERFILES[entidad]) : true;
}

// ------------------------------------------------------------
// Cliente HTTP con token cacheado
// ------------------------------------------------------------
let token = null; // { valor, expira }

async function obtenerToken() {
  if (token && token.expira > Date.now() + 30_000) return token.valor;
  const resp = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET }),
    cache: 'no-store',
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(`Validiti no entregó el token (${resp.status} ${data.error || ''}).`);
  token = { valor: data.accessToken, expira: Date.now() + (data.expiresIn || 900) * 1000 };
  return token.valor;
}

/** Llama a la API V2. `ruta` va sin el prefijo /api/v2. */
async function llamarApi(ruta, { method = 'GET', body } = {}) {
  for (let intento = 1; intento <= 2; intento++) {
    const resp = await fetch(`${BASE_URL}/api/v2${ruta}`, {
      method,
      headers: { Authorization: `Bearer ${await obtenerToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    // Token vencido o revocado: se pide uno nuevo una vez
    if (resp.status === 401 && intento === 1) {
      token = null;
      continue;
    }
    const data = await resp.json().catch(() => ({}));
    return { status: resp.status, data };
  }
}

/** Texto de error para mostrar: la V2 ya trae la descripción en español. */
function mensajeError(status, data) {
  if (status === 429) return 'Validiti: demasiadas consultas seguidas, intenta en un minuto.';
  if (status === 402) return `Validiti: ${data?.error_description || 'sin saldo o suscripción para consultar'}. Contacta a Validiti.`;
  return `Validiti respondió ${status}: ${data?.error_description || data?.error || 'sin detalle'}`;
}

// ------------------------------------------------------------
// Datos que se envían por cada tipo de registro (paso 1)
// ------------------------------------------------------------
const TIPO_DOCUMENTO = { CC: 'CC', CE: 'CE', PEP: 'PEP', PPT: 'PPT', TI: 'TI', PASAPORTE: 'PASAPORTE', NIT: 'NIT' };

/** aaaa-mm-dd -> dd/mm/aaaa (formato recomendado por la V2). */
function fechaValiditi(fecha) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(fecha || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

async function armarConsultado(entidad, id) {
  if (entidad === 'vehiculo') {
    const { data: v } = await supabaseAdmin
      .from('vehiculos')
      .select('placa, propietarios(numero_documento)')
      .eq('id', id)
      .maybeSingle();
    if (!v) throw new Error('Vehículo no encontrado.');
    if (!v.propietarios?.numero_documento) throw new Error('El vehículo no tiene propietario: Validiti lo necesita para consultar la placa.');
    // Perfil vehicular: PLACA + documento del propietario (obligatorios)
    return {
      tipo_documento: 'PLACA',
      placa: String(v.placa || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(),
      tipo_documento_propietario: 'CC',
      numero_documento_propietario: String(v.propietarios.numero_documento),
    };
  }

  const columnas =
    entidad === 'conductor'
      ? 'numero_documento, nombre_completo, tipo_identificacion, fecha_expedicion_documento'
      : 'numero_documento, nombre_completo, fecha_expedicion_documento';
  const { data: p } = await supabaseAdmin.from(TABLA[entidad]).select(columnas).eq('id', id).maybeSingle();
  if (!p) throw new Error('Registro no encontrado.');
  const tipo = TIPO_DOCUMENTO[String(p.tipo_identificacion || 'CC').toUpperCase()] || 'CC';
  const expedicion = fechaValiditi(p.fecha_expedicion_documento);
  // El nombre real evita que las fuentes por nombre dependan de la búsqueda
  return {
    tipo_documento: tipo,
    numero_documento: String(p.numero_documento),
    ...(p.nombre_completo ? { nombre: p.nombre_completo } : {}),
    ...(expedicion ? { fecha_expedicion: expedicion } : {}),
  };
}

async function crearConsulta(entidad, id) {
  const consultado = await armarConsultado(entidad, id);
  const { status, data } = await llamarApi('/consultas', {
    method: 'POST',
    body: { perfiles: [{ perfil_id: Number(PERFILES[entidad]), consultados: [consultado] }] },
  });
  if (status !== 201 || !data.consulta_id) throw new Error(mensajeError(status, data));
  return { consultaId: data.consulta_id };
}

// ------------------------------------------------------------
// Registro de consultas y resultados
// ------------------------------------------------------------
async function actualizarEntidad(entidad, id, { resultado, detalle = null, pdfRuta = null }) {
  const cambios = { validiti_resultado: resultado, validiti_detalle: detalle, validiti_en: new Date().toISOString() };
  if (pdfRuta) cambios.validiti_pdf_ruta = pdfRuta;
  const { error } = await supabaseAdmin.from(TABLA[entidad]).update(cambios).eq('id', id);
  if (error) throw error;
}

/** Guarda una consulta (historial) y deja el resultado en el registro. */
async function registrarConsulta(entidad, id, datos, { vehiculoId = null, quien = null } = {}) {
  const { resultado, detalle = null, pdfRuta = null, consultaId = null } = datos;
  const { error } = await supabaseAdmin.from('consultas_validiti').insert({
    entidad,
    entidad_id: id,
    vehiculo_id: vehiculoId,
    resultado,
    detalle,
    pdf_ruta: pdfRuta,
    verification_id: consultaId,
    consultado_por: quien,
  });
  if (error) throw error;
  await actualizarEntidad(entidad, id, { resultado, detalle, pdfRuta });
  return { resultado, detalle, pdf_ruta: pdfRuta, consulta_id: consultaId };
}

/**
 * Crea la consulta de UNA entidad en Validiti. Queda "pendiente" hasta
 * que llegue el resultado. Nunca lanza por fallas de Validiti: las deja
 * como resultado "error".
 * @param {{vehiculoId?, quien?, compartirCon?: {entidad, id}[]}} opciones
 *   compartirCon: otros registros que usan esta misma consulta (el
 *   conductor que es el mismo propietario).
 */
export async function consultarEntidad(entidad, id, opciones = {}) {
  if (!TABLA[entidad] || !id) throw new Error('Entidad inválida para Validiti.');
  const destinos = [{ entidad, id }, ...(opciones.compartirCon || [])];

  if (!validitiConfigurado(entidad)) {
    for (const d of destinos) await registrarConsulta(d.entidad, d.id, { resultado: 'no_configurado' }, opciones);
    return { resultado: 'no_configurado' };
  }

  let creada;
  try {
    creada = await crearConsulta(entidad, id);
  } catch (err) {
    console.error(`Validiti (${entidad} ${id}):`, err.message);
    const detalle = err.message.slice(0, 500);
    for (const d of destinos) await registrarConsulta(d.entidad, d.id, { resultado: 'error', detalle }, opciones);
    return { resultado: 'error', detalle };
  }

  for (const d of destinos) {
    await registrarConsulta(d.entidad, d.id, { resultado: 'pendiente', consultaId: creada.consultaId }, opciones);
  }
  return { resultado: 'pendiente', consulta_id: creada.consultaId };
}

/** Todas las fuentes de todos los consultados de un resultado V2. */
function fuentesDe(payload) {
  const fuentes = [];
  (payload?.perfiles || []).forEach((perfil) =>
    (perfil.consultados || []).forEach((c) => (c.fuentes || []).forEach((f) => fuentes.push(f)))
  );
  return fuentes;
}

const nombresCon = (fuentes, estado) =>
  Array.from(new Set(fuentes.filter((f) => f.estado === estado).map((f) => f.nombre_corto || f.codigo)));

/** Traduce el resultado de Validiti (GET /consultas/{id}) a nuestro resultado. */
export function interpretarResultado(payload) {
  if (payload?.estado !== 'TERMINADA') {
    return { resultado: 'error', detalle: payload?.mensaje || 'La consulta de Validiti falló.', veredicto: payload?.resultado || null };
  }
  const veredicto = payload.resultado || null;
  const fuentes = fuentesDe(payload);
  const noCumplen = nombresCon(fuentes, 'NO_CUMPLE');
  const alertas = nombresCon(fuentes, 'ALERTA');
  const noVerificables = nombresCon(fuentes, 'NO_VERIFICABLE');
  const noDisponibles = nombresCon(fuentes, 'NO_DISPONIBLE');
  // Juzgados (018) puede responder a medias: lo dice el aviso del consultado
  const conAviso = (payload.perfiles || []).some((p) => (p.consultados || []).some((c) => c.aviso));

  const partes = [];
  if (noCumplen.length) partes.push(`No cumple: ${noCumplen.join(', ')}`);
  if (alertas.length) partes.push(`Alerta: ${alertas.join(', ')}`);
  if (noVerificables.length) partes.push(`No verificable: ${noVerificables.join(', ')}`);
  if (noDisponibles.length) partes.push(`Sin respuesta: ${noDisponibles.join(', ')}`);
  else if (conAviso) partes.push('Algunas fuentes no respondieron completas');
  const resumen = partes.join(' · ').slice(0, 500) || null;

  if (veredicto === 'NO_CUMPLE') {
    if (noCumplen.length) return { resultado: 'rechazado', detalle: `Validiti: NO CUMPLE. ${resumen}`.slice(0, 500), veredicto };
    // Incumple solo porque las fuentes no respondieron: no es un rechazo real
    if (fuentes.length > 0 && noDisponibles.length && fuentes.every((f) => f.estado === 'NO_DISPONIBLE')) {
      return { resultado: 'error', detalle: 'Validiti: ninguna fuente respondió. Vuelve a consultar.', veredicto };
    }
    return { resultado: 'aprobado_con_alertas', detalle: `Validiti: NO CUMPLE sin una fuente que lo rechace; revisar. ${resumen || ''}`.trim().slice(0, 500), veredicto };
  }
  if (veredicto === 'CUMPLE' && !noDisponibles.length && !conAviso) return { resultado: 'aprobado', detalle: null, veredicto };
  if (['CUMPLE', 'CUMPLE_CON_ALERTA', 'CUMPLE_NO_VERIFICABLE'].includes(veredicto)) {
    return { resultado: 'aprobado_con_alertas', detalle: resumen || `Validiti: ${veredicto}`, veredicto };
  }
  return { resultado: 'aprobado_con_alertas', detalle: `Resultado de Validiti: ${veredicto || 'sin resultado'}`, veredicto };
}

/** Lo que se guarda del resultado: sin los `datos` de cada fuente (pesan y no se usan). */
function resumirRespuesta(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const { perfiles, ...raiz } = payload;
  return {
    ...raiz,
    perfiles: (perfiles || []).map((p) => ({
      perfil_id: p.perfil_id,
      perfil_nombre: p.perfil_nombre,
      consultados: (p.consultados || []).map((c) => ({
        indice: c.indice,
        resultado: c.resultado,
        aviso: c.aviso,
        fuentes: (c.fuentes || []).map((f) => ({ codigo: f.codigo, nombre_corto: f.nombre_corto, estado: f.estado, mensaje: f.mensaje })),
      })),
    })),
  };
}

/**
 * Aplica un resultado (webhook o polling) a todas las filas de ese
 * consulta_id. Idempotente: un segundo resultado reemplaza al primero.
 * @returns {boolean} false si el consulta_id no es nuestro
 */
export async function aplicarResultadoConsulta(consultaId, payload) {
  const { data: filas, error } = await supabaseAdmin
    .from('consultas_validiti')
    .select('id, entidad, entidad_id, vehiculo_id')
    .eq('verification_id', consultaId);
  if (error) throw error;
  if (!filas?.length) return false;

  const interpretado = interpretarResultado(payload);
  // El PDF queda en Validiti; se guarda la marca para pedir el enlace al descargar
  const pdfRuta = payload?.estado === 'TERMINADA' ? `${RUTA_PDF_V2}${consultaId}` : null;

  const ahora = new Date().toISOString();
  await supabaseAdmin
    .from('consultas_validiti')
    .update({
      resultado: interpretado.resultado,
      detalle: interpretado.detalle,
      veredicto: interpretado.veredicto,
      respuesta: resumirRespuesta(payload),
      ...(pdfRuta ? { pdf_ruta: pdfRuta } : {}),
      resuelto_en: ahora,
    })
    .eq('verification_id', consultaId);

  for (const fila of filas) {
    // Si después de esta consulta se hizo otra para el mismo registro, esta ya no manda
    const { data: ultima } = await supabaseAdmin
      .from('consultas_validiti')
      .select('id')
      .eq('entidad', fila.entidad)
      .eq('entidad_id', fila.entidad_id)
      .order('consultado_en', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (ultima?.id !== fila.id) continue;

    await actualizarEntidad(fila.entidad, fila.entidad_id, { ...interpretado, pdfRuta });
    for (const vehiculoId of await vehiculosAfectados(fila)) await aplicarEtapaValiditi(vehiculoId);
  }
  return true;
}

async function vehiculosAfectados(fila) {
  if (fila.entidad === 'vehiculo') return [fila.entidad_id];
  const columna = fila.entidad === 'conductor' ? 'conductor_id' : 'propietario_id';
  const { data } = await supabaseAdmin
    .from('vehiculos')
    .select('id')
    .eq(columna, fila.entidad_id)
    .eq('estado_validacion', 'pendiente');
  return (data || []).map((v) => v.id);
}

/** Pide a Validiti que vuelva a consultar las fuentes NO_DISPONIBLE. */
async function reintentarFuentes(consultaId) {
  const { status } = await llamarApi(`/consultas/${consultaId}/reintentar`, { method: 'POST' });
  // 409 reintento_en_curso: ya hay uno andando, también sirve
  return status === 202 || status === 409;
}

/** Pide a Validiti el resultado de una consulta (polling). */
export async function sondearConsulta(consultaId, { permitirReintento = true } = {}) {
  const { status, data } = await llamarApi(`/consultas/${consultaId}`);
  await supabaseAdmin
    .from('consultas_validiti')
    .update({ ultimo_sondeo_en: new Date().toISOString() })
    .eq('verification_id', consultaId);

  if (status === 200) {
    const hayNoDisponibles = fuentesDe(data).some((f) => f.estado === 'NO_DISPONIBLE');
    if (
      permitirReintento &&
      data.estado === 'TERMINADA' &&
      hayNoDisponibles &&
      (data.reintentos || 0) < REINTENTOS_AUTOMATICOS &&
      (await reintentarFuentes(consultaId).catch(() => false))
    ) {
      // Sigue "Consultando...": el resultado completo llega al terminar el reintento
      return 'pendiente';
    }
    await aplicarResultadoConsulta(consultaId, data);
    return 'resuelta';
  }
  if (status === 202 || status === 429 || status >= 500) return 'pendiente';
  // 400 / 404: esa consulta no se puede leer
  await aplicarResultadoConsulta(consultaId, { estado: 'FALLIDA', mensaje: mensajeError(status, data) });
  return 'error';
}

/**
 * Resuelve las consultas pendientes (polling). Lo llaman las pantallas
 * mientras haya algo "Consultando...", el cron diario y el webhook.
 */
export async function sincronizarPendientes({ limite = 10 } = {}) {
  if (!validitiConfigurado()) return { resueltas: 0, pendientes: 0 };

  const { data, error } = await supabaseAdmin
    .from('consultas_validiti')
    .select('verification_id, consultado_en, ultimo_sondeo_en')
    .eq('resultado', 'pendiente')
    .not('verification_id', 'is', null)
    .order('consultado_en', { ascending: true })
    .limit(200);
  if (error) throw error;

  const porConsulta = new Map();
  (data || []).forEach((f) => porConsulta.set(f.verification_id, f));

  let resueltas = 0;
  let consultadas = 0;
  const ahora = Date.now();
  for (const [consultaId, f] of porConsulta) {
    if (f.ultimo_sondeo_en && ahora - new Date(f.ultimo_sondeo_en).getTime() < SEGUNDOS_ENTRE_SONDEOS * 1000) continue;
    const vencida = ahora - new Date(f.consultado_en).getTime() > MINUTOS_MAXIMO_PENDIENTE * 60_000;
    if (!vencida && consultadas >= limite) break;
    consultadas++;
    try {
      // Última oportunidad antes de darla por fallida: se acepta lo que haya
      const estado = await sondearConsulta(consultaId, { permitirReintento: !vencida });
      if (estado === 'pendiente' && vencida) {
        await aplicarResultadoConsulta(consultaId, {
          estado: 'FALLIDA',
          mensaje: `Validiti no entregó el resultado en ${MINUTOS_MAXIMO_PENDIENTE} minutos.`,
        });
      }
      if (estado !== 'pendiente' || vencida) resueltas++;
    } catch (err) {
      console.error(`Validiti: no se pudo consultar la consulta ${consultaId}:`, err.message);
    }
  }
  return { resueltas, pendientes: porConsulta.size - resueltas };
}

// ------------------------------------------------------------
// Etapas y reglas de reconsulta
// ------------------------------------------------------------

/** ¿Ya se puede volver a consultar? (nunca, falló, pendiente atascada, o pasaron N días) */
export function puedeReconsultar(registro, diasReconsulta) {
  if (!registro?.validiti_en) return true;
  const horas = (Date.now() - new Date(registro.validiti_en).getTime()) / 3600000;
  if (registro.validiti_resultado === 'pendiente') return horas * 60 > MINUTOS_MAXIMO_PENDIENTE;
  if (['error', 'no_configurado'].includes(registro.validiti_resultado)) return true;
  return horas / 24 >= diasReconsulta;
}

/** Combina los resultados de vehículo, propietario y conductor en una etapa. */
export function etapaSegunValiditi(resultados) {
  const validos = resultados.filter(Boolean);
  if (validos.includes('rechazado')) return 'rechazado';
  if (validos.length > 0 && validos.every((r) => r === 'aprobado')) return 'en_revision';
  return 'pendiente';
}

/** Mueve un registro que está en la etapa 1 según los resultados de Validiti. */
export async function aplicarEtapaValiditi(vehiculoId) {
  const { data: v, error } = await supabaseAdmin
    .from('vehiculos')
    .select('id, estado_validacion, validiti_resultado, propietario_id, conductor_id, propietarios(validiti_resultado), conductores!conductor_id(validiti_resultado)')
    .eq('id', vehiculoId)
    .maybeSingle();
  if (error) throw error;
  if (!v || v.estado_validacion !== 'pendiente') return v?.estado_validacion;

  const etapa = etapaSegunValiditi([
    v.validiti_resultado,
    v.propietario_id ? v.propietarios?.validiti_resultado || 'pendiente' : null,
    v.conductor_id ? v.conductores?.validiti_resultado || 'pendiente' : null,
  ]);
  if (etapa === 'pendiente') return etapa;

  const ahora = new Date().toISOString();
  const cambios =
    etapa === 'rechazado'
      ? {
          estado_validacion: 'rechazado',
          observaciones_validacion: 'Rechazado por Validiti (NO CUMPLE)',
          rechazado_por: 'Validiti (consulta automática)',
          rechazado_en: ahora,
        }
      : {
          estado_validacion: 'en_revision',
          verificado_validiti: true,
          verificado_validiti_por: 'Validiti (consulta automática)',
          verificado_validiti_en: ahora,
        };
  await supabaseAdmin.from('vehiculos').update({ ...cambios, actualizado_en: ahora }).eq('id', vehiculoId);
  // Rechazo automático: el mismo correo que un rechazo manual
  if (etapa === 'rechazado') await notificarRechazo({ vehiculoId, origen: 'validiti' });
  return etapa;
}

async function traerConValiditi(entidad, id) {
  const { data } = await supabaseAdmin
    .from(TABLA[entidad])
    .select('id, numero_documento, validiti_resultado, validiti_detalle, validiti_en, validiti_pdf_ruta')
    .eq('id', id)
    .maybeSingle();
  return data;
}

/**
 * Consulta inicial de un registro nuevo (vehículo + propietario + conductor).
 * - Propietario o conductor consultados hace menos de N días: se reutiliza.
 * - Conductor = propietario (misma cédula y mismo perfil): una sola consulta.
 */
export async function validarRegistroInicial(vehiculo, quien = null) {
  const { dias_reconsulta_validiti: dias } = await leerConfiguracion();
  const opciones = { vehiculoId: vehiculo.id, quien };

  await consultarEntidad('vehiculo', vehiculo.id, opciones);

  const propietario = vehiculo.propietario_id ? await traerConValiditi('propietario', vehiculo.propietario_id) : null;
  const conductor = vehiculo.conductor_id ? await traerConValiditi('conductor', vehiculo.conductor_id) : null;
  const consultarPropietario = propietario && puedeReconsultar(propietario, dias);
  const consultarConductor = conductor && puedeReconsultar(conductor, dias);
  const mismaPersona =
    propietario && conductor && propietario.numero_documento === conductor.numero_documento && PERFILES.propietario === PERFILES.conductor;

  if (consultarPropietario) {
    const compartir = mismaPersona && consultarConductor ? [{ entidad: 'conductor', id: conductor.id }] : [];
    await consultarEntidad('propietario', propietario.id, { ...opciones, compartirCon: compartir });
    if (compartir.length) return aplicarEtapaValiditi(vehiculo.id);
  }

  if (consultarConductor) {
    // Misma persona y el propietario ya tenía un resultado reciente: se copia
    if (mismaPersona && !consultarPropietario && !['error', 'no_configurado', 'pendiente'].includes(propietario.validiti_resultado)) {
      await registrarConsulta(
        'conductor',
        conductor.id,
        { resultado: propietario.validiti_resultado, detalle: 'Misma persona que el propietario', pdfRuta: propietario.validiti_pdf_ruta },
        opciones
      );
    } else {
      await consultarEntidad('conductor', conductor.id, opciones);
    }
  }

  return aplicarEtapaValiditi(vehiculo.id);
}

/**
 * Descarga del PDF de Validiti.
 * - V2 (marca "validiti-v2:<id>"): se pide a Validiti un enlace de 5 min.
 * - V1 (archivo nuestro, lib/almacenamiento): Supabase -> enlace firmado
 *   de 5 min; SharePoint -> el PDF pasa por el servidor.
 * @returns {{url?: string, enGeneracion?: boolean, respuesta?: Response}}
 */
export async function enlacePdfValiditi(ruta, nombreDescarga) {
  if (String(ruta).startsWith(RUTA_PDF_V2)) {
    const consultaId = Number(String(ruta).slice(RUTA_PDF_V2.length));
    const { status, data } = await llamarApi(`/consultas/${consultaId}/pdf`);
    if (status === 202) return { enGeneracion: true };
    if (status !== 200 || !data.enlace_informe) throw new Error(mensajeError(status, data));
    return { url: data.enlace_informe };
  }
  const respuesta = await responderArchivo(ruta, { nombre: nombreDescarga, descargar: Boolean(nombreDescarga) });
  if (!respuesta) throw new Error('El PDF de Validiti no está disponible.');
  return { respuesta };
}

/** Diagnóstico: fuentes y campos de cada perfil configurado (paso 0). */
export async function parametrosPerfiles() {
  const ids = Array.from(new Set(Object.values(PERFILES).filter(Boolean).map(Number)));
  if (!validitiConfigurado() || ids.length === 0) throw new Error('Validiti no está configurado (credenciales y perfiles).');
  const perfiles = {};
  for (const id of ids) {
    const { status, data } = await llamarApi(`/perfiles/${id}`);
    perfiles[id] = status === 200 ? data : { error: mensajeError(status, data) };
  }
  return { perfiles_configurados: PERFILES, perfiles };
}
