// ============================================================
// lib/celuweb.js — Preoperacionales de los vehículos (Celuweb)
// (documento "Descripción del uso de la API Entregadores", 30-05-2025).
//
// El preoperacional que diligencia el conductor en Celuweb es el reporte
// service_safe_route_sections ("Chequeo ruta secciones"; trae los
// últimos 7 días de TODOS los vehículos de Nutresa). Se consulta una vez
// por negocio, cada uno con su business_id y su token (el mismo usuario
// y clave sirven para los tres):
//
//   Comercial Nutresa  business_id 1000  service=deliverers
//   Meals              business_id 1015  service=meals_deliverers
//   Proteínas          business_id 1011  service=zenu_deliverers
//
//   1. POST https://core.celuwebcloud.com/auth
//        { business_id, username, password, environment: "production" }
//        -> token (24 h, se cachea por business_id)
//   2. POST https://nutresa.syncallinone.celuwebcloud.com/api/sync/endpoints
//        ?service=<servicio>&environment=prd
//      body: [{ "path": "service_safe_route_sections", "body": {} }]
//      -> [{ relationship: [{key, value}], data: [ {...}, ... ] }]
//      `relationship` da el título de cada columna de `data`. Hoy:
//        "201" = "Digite la placa" (ej. "ZNN 016"), "202" = "Digite el
//        kilometraje", "204"/"1004" = observaciones, "id" = id del chequeo,
//        "created_at" = "16/11/2026 6:31:30 AM"; el resto son las
//        preguntas del chequeo (si / no, bueno / malo).
//      Placa y kilometraje se reconocen por su título (por si cambian de
//      número); se pueden fijar con CELUWEB_CAMPO_PLACA y CELUWEB_CAMPO_KM.
//
// De todo lo que llega SOLO se usan los vehículos que están en nuestra
// base (se cruzan por placa en memoria):
//   - cada preoperacional se guarda en `preoperacionales` (sin repetir,
//     por id_externo), con las respuestas negativas como novedades;
//   - el kilometraje del vehículo se actualiza con la lectura MÁS RECIENTE.
//     Se descarta una lectura menor a la actual o un salto de más de
//     15.000 km si el kilometraje ya venía de Celuweb o de un mantenimiento.
//
// Credenciales: API_PREOPERACIONALES_USER y API_PREOPERACIONALES_PASS
// (o CELUWEB_USUARIO y CELUWEB_CLAVE).
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { registrarLecturaKm } from './kilometraje';
import { normalizarPlaca } from './vehiculos';

const URL_AUTH = 'https://core.celuwebcloud.com/auth';
const URL_DATOS = 'https://nutresa.syncallinone.celuwebcloud.com/api/sync/endpoints';
const REPORTE = 'service_safe_route_sections';
const SALTO_MAXIMO_KM = 15000;

export const NEGOCIOS_CELUWEB = [
  { nombre: 'Comercial Nutresa', businessId: '1000', servicio: 'deliverers' },
  { nombre: 'Meals', businessId: '1015', servicio: 'meals_deliverers' },
  { nombre: 'Proteínas', businessId: '1011', servicio: 'zenu_deliverers' },
];

const tokens = new Map(); // businessId -> { token, vence }

const usuario = () => process.env.CELUWEB_USUARIO || process.env.API_PREOPERACIONALES_USER;
const clave = () => process.env.CELUWEB_CLAVE || process.env.API_PREOPERACIONALES_PASS;

export function celuwebConfigurado() {
  return Boolean(usuario() && clave());
}

/** fetch con un reintento si la red se corta ("fetch failed"), y un motivo legible. */
async function pedir(url, opciones, timeoutMs) {
  let ultimo;
  for (let intento = 1; intento <= 2; intento++) {
    try {
      return await fetch(url, { ...opciones, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      ultimo = err;
      if (intento === 1) await new Promise((r) => setTimeout(r, 1500));
    }
  }
  const causa = ultimo?.name === 'TimeoutError' ? `no respondió en ${timeoutMs / 1000} s` : ultimo?.cause?.code || ultimo?.cause?.message || ultimo?.message;
  throw new Error(`No hubo conexión con Celuweb (${new URL(url).host}): ${causa}.`);
}

async function obtenerToken(businessId) {
  const cache = tokens.get(businessId);
  if (cache && cache.vence > Date.now()) return cache.token;
  const resp = await pedir(
    URL_AUTH,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ business_id: businessId, username: usuario(), password: clave(), environment: 'production' }),
    },
    20000
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.token) throw new Error(`Celuweb no entregó el token (business_id ${businessId}, HTTP ${resp.status}).`);
  tokens.set(businessId, { token: data.token, vence: Date.now() + 23 * 3600 * 1000 }); // vive 24 h
  return data.token;
}

/**
 * Trae un reporte de un negocio: { relationship, data }.
 * `path`: service_safe_route_sections (preoperacionales, por defecto),
 * service_management_document, service_start_work,
 * service_effectiveness_deliverer... (ver lib/seguimientoRuta.js).
 */
export async function traerReporte({ businessId, servicio }, path = REPORTE) {
  const token = await obtenerToken(businessId);
  const resp = await pedir(
    `${URL_DATOS}?service=${encodeURIComponent(servicio)}&environment=prd`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify([{ path, body: {} }]),
    },
    45000
  );
  if (resp.status === 401) tokens.delete(businessId);
  const texto = await resp.text();
  if (!resp.ok) throw new Error(`Celuweb respondió ${resp.status}: ${texto.slice(0, 200)}`);
  let json;
  try {
    json = JSON.parse(texto);
  } catch {
    throw new Error('La respuesta de Celuweb no es JSON.');
  }
  const bloque = Array.isArray(json) ? json[0] : json;
  return { relationship: bloque?.relationship || [], data: Array.isArray(bloque?.data) ? bloque.data : [] };
}

// ---------- reconocer columnas ----------
const sinTildes = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Columna cuyos valores, en la mayoría de filas, son placas (para cuando el título no lo dice). */
function columnaConPlacas(data, excluir) {
  const muestra = (data || []).slice(0, 300);
  if (muestra.length === 0) return null;
  const conteo = new Map();
  for (const fila of muestra) {
    for (const [key, valor] of Object.entries(fila)) {
      if (excluir.has(key) || typeof valor !== 'string') continue;
      if (normalizarPlaca(valor)) conteo.set(key, (conteo.get(key) || 0) + 1);
    }
  }
  const [mejor, veces] = [...conteo].sort((a, b) => b[1] - a[1])[0] || [];
  return veces >= muestra.length * 0.5 ? mejor : null;
}

/**
 * Decide qué columnas traen placa, kilometraje y observaciones: por su
 * título en `relationship` y, para la placa, si el título no lo dice
 * (cada negocio arma su formulario), por el contenido de `data`.
 */
export function detectarCampos(relationship, data = []) {
  const cols = (relationship || []).map((r) => ({ key: String(r.key), titulo: r.value || '', texto: sinTildes(r.value) }));
  const km = process.env.CELUWEB_CAMPO_KM || cols.find((c) => /kilometraje|odometro|odometer|mileage/.test(c.texto))?.key || null;
  const placa =
    process.env.CELUWEB_CAMPO_PLACA ||
    cols.find((c) => /placa/.test(c.texto))?.key ||
    cols.find((c) => /\bplate\b/.test(c.texto))?.key ||
    // Proteínas no pregunta la placa en el formulario: el usuario que lo llena
    // (deliverer_id) ES la placa, p. ej. "LCL684". Se reconoce por contenido.
    columnaConPlacas(data, new Set([km, 'id', 'created_at', 'dinamyc_forms'])) ||
    null;
  const observaciones = cols.filter((c) => /observacion|novedad/.test(c.texto)).map((c) => c.key);
  // Preguntas del chequeo: lo que no es dato de identificación ni texto libre
  const informativas = new Set(['deliverer_name', 'created_at', 'dinamyc_forms', placa, km, ...observaciones]);
  const preguntas = cols.filter((c) => !informativas.has(c.key) && !/manifiesto|nombre|fecha|codigo/.test(c.texto));
  return { placa, km, observaciones, preguntas, columnas: cols.map(({ key, titulo }) => ({ key, titulo })) };
}

function numero(valor) {
  if (typeof valor === 'number') return valor;
  const t = String(valor ?? '').replace(/[^\d.,]/g, '');
  if (!t) return NaN;
  // "162.465" o "162,465" son miles; "162465.5" es decimal
  const normal = /^\d{1,3}([.,]\d{3})+$/.test(t) ? t.replace(/[.,]/g, '') : t.replace(',', '.');
  return Number(normal);
}

/** "16/11/2026 6:31:30 AM" (hora Colombia) -> Date en UTC, o null */
export function fechaCeluweb(texto) {
  const m = String(texto || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (!m) return null;
  let h = Number(m[4]);
  if (m[7]) h = (h % 12) + (/pm/i.test(m[7]) ? 12 : 0);
  // Colombia es UTC-5 todo el año
  return new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), h + 5, Number(m[5]), Number(m[6] || 0)));
}

function placaDeFila(fila, campoPlaca) {
  const texto = String(fila[campoPlaca] ?? '').toUpperCase();
  return normalizarPlaca(texto) || normalizarPlaca(texto.match(/[A-Z]{3}\s?-?\d{2}[A-Z0-9]/)?.[0]);
}

const NEGATIVAS = new Set(['no', 'malo', 'mala', 'regular', 'deficiente', 'no cumple']);

/** Novedades del chequeo: observaciones escritas + preguntas respondidas en negativo. */
function novedadesDe(fila, campos) {
  const textos = campos.observaciones.map((k) => String(fila[k] ?? '').trim()).filter(Boolean);
  const negativas = campos.preguntas
    .filter((p) => NEGATIVAS.has(sinTildes(fila[p.key]).trim()))
    .map((p) => `${p.titulo.slice(0, 90)}: ${fila[p.key]}`);
  return { texto: [...textos, ...negativas].join(' | ') || null, conNovedad: negativas.length > 0 };
}

/**
 * Lee los preoperacionales de los tres negocios y se queda solo con los de
 * nuestros vehículos. Devuelve los registros y la lectura más reciente por vehículo.
 */
async function leerPreoperacionales(vehiculos) {
  const porPlaca = new Map((vehiculos || []).map((v) => [v.placa, v]));
  const registros = [];
  const ultimaPorVehiculo = new Map(); // vehiculo_id -> { km, fecha, negocio }
  const detalle = [];

  for (const negocio of NEGOCIOS_CELUWEB) {
    try {
      const { relationship, data } = await traerReporte(negocio);
      const campos = detectarCampos(relationship, data);
      let nuestros = 0;
      if (campos.placa && campos.km) {
        for (const fila of data) {
          const v = porPlaca.get(placaDeFila(fila, campos.placa));
          if (!v) continue; // no es de nuestra flota
          nuestros++;
          const km = numero(fila[campos.km]);
          const realizado = fechaCeluweb(fila.created_at);
          const { texto, conNovedad } = novedadesDe(fila, campos);
          registros.push({
            vehiculo_id: v.id,
            id_externo: fila.id ? `${negocio.businessId}-${fila.id}` : null,
            negocio_celuweb: negocio.nombre,
            realizado_en: realizado?.toISOString() || null,
            fecha: (realizado ? new Date(realizado.getTime() - 5 * 3600 * 1000) : new Date()).toISOString().slice(0, 10),
            kilometraje: Number.isFinite(km) && km > 0 ? Math.round(km) : 0,
            estado_general: conNovedad ? 'con_novedades' : 'ok',
            novedades: texto,
            datos_crudos: { ...fila, photo: undefined },
          });
          if (!Number.isFinite(km) || km <= 0) continue;
          const t = realizado?.getTime() || 0;
          const previa = ultimaPorVehiculo.get(v.id);
          if (!previa || t > previa.fecha || (t === previa.fecha && km > previa.km)) {
            ultimaPorVehiculo.set(v.id, { km: Math.round(km), fecha: t, negocio: negocio.nombre });
          }
        }
      }
      detalle.push({
        servicio: negocio.servicio,
        negocio: negocio.nombre,
        filas: data.length,
        filas_con_km: nuestros, // preoperacionales de nuestros vehículos
        campo_placa: campos.placa,
        campo_km: campos.km,
      });
    } catch (err) {
      detalle.push({ servicio: negocio.servicio, negocio: negocio.nombre, error: err.message });
    }
  }
  return { registros, ultimaPorVehiculo, detalle };
}

/** Sincroniza: guarda los preoperacionales de nuestros vehículos y actualiza su kilometraje. */
export async function sincronizarKilometraje({ simular = false } = {}) {
  if (!celuwebConfigurado()) return { configurado: false };

  const { data: vehiculos, error } = await supabaseAdmin.from('vehiculos').select('id, placa, kilometraje_actual, kilometraje_fuente');
  if (error) throw error;
  const { registros, ultimaPorVehiculo, detalle } = await leerPreoperacionales(vehiculos);
  const porId = new Map(vehiculos.map((v) => [v.id, v]));

  const resultado = {
    configurado: true,
    servicios: detalle,
    preoperacionales_nuestros: registros.length,
    preoperacionales_guardados: 0,
    placas_en_celuweb: ultimaPorVehiculo.size, // vehículos nuestros con kilometraje
    actualizados: [],
    ignorados: [],
    sin_vehiculo: [],
  };

  // 1) Preoperacionales (sin repetir los que ya estaban)
  const conId = registros.filter((r) => r.id_externo);
  if (!simular && conId.length) {
    for (let i = 0; i < conId.length; i += 500) {
      const { data: guardados, error: errorPreop } = await supabaseAdmin
        .from('preoperacionales')
        .upsert(conId.slice(i, i + 500), { onConflict: 'id_externo', ignoreDuplicates: true })
        .select('id');
      if (errorPreop) throw new Error(`preoperacionales: ${errorPreop.message}`);
      resultado.preoperacionales_guardados += guardados?.length || 0;
    }
  }

  // 2) Kilometraje: la lectura más reciente de cada vehículo
  for (const [vehiculoId, { km, negocio }] of ultimaPorVehiculo) {
    const v = porId.get(vehiculoId);
    const actual = v.kilometraje_actual || 0;
    if (km === actual) continue;
    const automatico = ['celuweb', 'mantenimiento'].includes(v.kilometraje_fuente);
    if (km < actual && automatico) {
      resultado.ignorados.push({ placa: v.placa, actual, celuweb: km, motivo: 'menor al actual' });
      continue;
    }
    if (actual > 0 && automatico && km - actual > SALTO_MAXIMO_KM) {
      resultado.ignorados.push({ placa: v.placa, actual, celuweb: km, motivo: `salto de más de ${SALTO_MAXIMO_KM.toLocaleString('es-CO')} km` });
      continue;
    }
    if (!simular) await registrarLecturaKm(v, km, 'celuweb', `Celuweb (${negocio})`);
    resultado.actualizados.push({ placa: v.placa, anterior: actual, nuevo: km });
  }
  return resultado;
}

/** Para la pantalla de diagnóstico: columnas reales y unas filas de muestra. */
export async function diagnosticoCeluweb() {
  if (!celuwebConfigurado()) return { configurado: false };
  const salida = [];
  for (const negocio of NEGOCIOS_CELUWEB) {
    try {
      const { relationship, data } = await traerReporte(negocio);
      const { placa, km, columnas } = detectarCampos(relationship, data);
      // Muestra solo con lo necesario (sin nombres ni documentos de los conductores)
      const muestra = data.slice(0, 3).map((f) => ({
        created_at: f.created_at,
        ...(placa ? { [placa]: f[placa] } : {}),
        ...(km ? { [km]: f[km] } : {}),
      }));
      salida.push({ servicio: `${negocio.nombre} (${negocio.servicio})`, filas: data.length, placa, km, columnas, muestra });
    } catch (err) {
      salida.push({ servicio: `${negocio.nombre} (${negocio.servicio})`, error: err.message });
    }
  }
  return { configurado: true, reporte: REPORTE, servicios: salida };
}
