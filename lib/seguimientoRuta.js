// ============================================================
// lib/seguimientoRuta.js — Seguimiento de ruta: Celuweb + ControlT
// (+ costo de la ruta de SAP para el "costo por servir").
//
// Las tres fuentes usan el MISMO número de transporte:
//   Celuweb (por negocio: Comercial Nutresa, Meals, Proteínas; últimas 24 h)
//     service_start_work              inicio y fin de labores del manifiesto
//     service_effectiveness_deliverer clientes totales / visitados
//     service_management_document     cada factura / recolección / cobro
//   ControlT  trip_number             estado, % de avance, GPS, alarmas
//   SAP VT12  Nº de transporte        "Valor neto" = costo de la ruta
//
// Un viaje = un transporte de una placa de NUESTRA base. Estado:
//   terminado      Celuweb registró el fin de labores (o todo gestionado)
//   en_curso       inició labores en Celuweb y ControlT lo ve con GPS reciente
//   sin_iniciar    programado, sin inicio ni movimiento
//   inconsistente  las fuentes no cuadran: se mueve en ControlT sin inicio
//                  en Celuweb, ControlT "Completado" con documentos
//                  pendientes, trabaja en Celuweb sin viaje / sin GPS en
//                  ControlT, o está solo en ControlT. (Hay placas que aún
//                  no usan Celuweb: es esperado que salgan inconsistentes.)
//
// RECURSOS: las fuentes se consultan como máximo cada 15 minutos y el
// resultado (solo nuestras placas, pocos KB) se comparte entre todos.
// Cada vez que se renueva se guarda el RESUMEN de cada viaje en
// `viajes_ruta` (una fila por viaje, sin documentos ni GPS), porque
// Celuweb solo entrega 24 h. Un cron diario a las 23:30 lo asegura aunque
// nadie abra el dashboard y borra lo de más de 13 meses.
// ============================================================
import { unstable_cache } from 'next/cache';
import { supabaseAdmin } from './supabaseAdmin';
import { NEGOCIOS_CELUWEB, traerReporte, fechaCeluweb, celuwebConfigurado } from './celuweb';
import { viajesControlT, limpiarPlaca } from './controltViajes';

export const MINUTOS_CACHE_SEGUIMIENTO = 15;
const HORAS_GPS_VIEJO = 3; // en curso sin reporte GPS en este tiempo -> inconsistente
const HORAS_VIAJE_CONTROLT = 36; // viajes de ControlT activados hace más de esto ya no son "de hoy"
const MESES_HISTORIAL = 13;

const ESTADOS_NOVEDAD = new Set(['NO ENTREGA', 'PARCIAL', 'NO COBRO', 'NO RECOLECCION']);
const EN_MOVIMIENTO = new Set(['En Transíto', 'En Tránsito', 'Descargando', 'Cargando']);

export const ESTADOS_VIAJE = {
  inconsistente: { texto: 'Inconsistente', clase: 'bg-danger', orden: 0 },
  en_curso: { texto: 'En curso', clase: 'bg-success', orden: 1 },
  sin_iniciar: { texto: 'Sin iniciar', clase: 'bg-warning text-dark', orden: 2 },
  terminado: { texto: 'Terminado', clase: 'bg-secondary', orden: 3 },
};

// ------------------------------------------------------------
// Costo por servir = costo de la ruta / valor de las facturas del viaje
//   < 5 %  óptimo · 5 % a 10 % muy alto · > 10 % mal planeado
// ------------------------------------------------------------
export const UMBRALES_COSTO_SERVIR = { optimo: 5, alto: 10 };

export function costoPorServir(costo, valor) {
  if (!(costo > 0) || !(valor > 0)) return null;
  const porcentaje = Math.round((costo / valor) * 10000) / 100;
  const nivel = porcentaje < UMBRALES_COSTO_SERVIR.optimo ? 'optimo' : porcentaje <= UMBRALES_COSTO_SERVIR.alto ? 'alto' : 'mal_planeado';
  return { porcentaje, nivel };
}

// ------------------------------------------------------------
// Utilidades
// ------------------------------------------------------------
const diaColombia = (fecha) => new Date(fecha.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 10);
const hoyColombia = () => diaColombia(new Date());
const numero = (v) => (typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0);
const minIso = (a, b) => (!a ? b : !b ? a : a < b ? a : b);
const maxIso = (a, b) => (!a ? b : !b ? a : a > b ? a : b);

/** "27/11/2026" + "11:36:44 AM" (hora Colombia) -> ISO */
function fechaHoraCeluweb(fecha, hora) {
  if (!fecha) return null;
  return fechaCeluweb(`${fecha} ${hora || '0:00:00'}`)?.toISOString() || null;
}

// ------------------------------------------------------------
// 1. Celuweb: los tres reportes de los tres negocios (en paralelo)
// ------------------------------------------------------------
const REPORTES = ['service_start_work', 'service_effectiveness_deliverer', 'service_management_document'];

async function leerCeluweb() {
  if (!celuwebConfigurado()) return { porNegocio: [], errores: ['Celuweb no está configurado (credenciales).'] };
  const errores = [];
  const porNegocio = await Promise.all(
    NEGOCIOS_CELUWEB.map(async (negocio) => {
      const resultados = await Promise.allSettled(REPORTES.map((path) => traerReporte(negocio, path)));
      const datos = {};
      resultados.forEach((r, i) => {
        if (r.status === 'fulfilled') datos[REPORTES[i]] = r.value.data || [];
        else errores.push(`Celuweb ${negocio.nombre} (${REPORTES[i]}): ${r.reason?.message || r.reason}`);
      });
      return { negocio: negocio.nombre, datos };
    })
  );
  return { porNegocio, errores };
}

// ------------------------------------------------------------
// 2. Unir por transporte
// ------------------------------------------------------------
function viajeVacio(transporte, negocioCeluweb) {
  return {
    transporte,
    negocio_celuweb: negocioCeluweb,
    placa: null,
    conductor: null,
    fecha: null,
    inicio: null,
    fin: null,
    ultimo_inicio: null,
    clientes_total: null,
    clientes_visitados: null,
    docs_total: 0,
    docs_gestionados: 0,
    docs_novedad: 0,
    valor_entregar: 0,
    valor_gestionado: 0,
    ultima_gestion: null,
    en_celuweb: false,
  };
}

function unirCeluweb(porNegocio, placasBase) {
  const viajes = new Map(); // transporte -> viaje
  const tomar = (t, negocio) => {
    const clave = String(t || '').trim();
    if (!clave) return null;
    if (!viajes.has(clave)) viajes.set(clave, viajeVacio(clave, negocio));
    return viajes.get(clave);
  };

  for (const { negocio, datos } of porNegocio) {
    for (const d of datos.service_management_document || []) {
      const placa = limpiarPlaca(d.number_plate);
      if (!placasBase.has(placa)) continue;
      const v = tomar(d.number_travel_main, negocio);
      if (!v) continue;
      v.en_celuweb = true;
      v.placa = v.placa || placa;
      v.conductor = v.conductor || d.deliverer_name_ejecution || d.deliverer_name || null;
      const creado = fechaCeluweb(d.created_at);
      if (creado) v.fecha = minIso(v.fecha, diaColombia(creado));
      v.docs_total++;
      const estado = String(d.document_status || '').toUpperCase();
      if (estado && estado !== 'PENDIENTE') v.docs_gestionados++;
      if (ESTADOS_NOVEDAD.has(estado)) v.docs_novedad++;
      if (String(d.type_document || '').toUpperCase() === 'FACTURA') {
        v.valor_entregar += numero(d.total);
        if (estado && estado !== 'PENDIENTE') v.valor_gestionado += numero(d.value_management);
      }
      v.ultima_gestion = maxIso(v.ultima_gestion, fechaHoraCeluweb(d.management_date, d.management_hour));
    }

    for (const s of datos.service_start_work || []) {
      const placa = limpiarPlaca(s.number_plate);
      if (!placasBase.has(placa)) continue;
      const v = tomar(s.number_travel_main, negocio);
      if (!v) continue;
      v.en_celuweb = true;
      v.placa = v.placa || placa;
      v.conductor = v.conductor || s.deliverer_name || null;
      const ini = fechaCeluweb(s.initial_date)?.toISOString() || null;
      const fin = fechaCeluweb(s.final_date)?.toISOString() || null;
      v.inicio = minIso(v.inicio, ini);
      if (!v.fecha && ini) v.fecha = diaColombia(new Date(ini));
      // El fin que cuenta es el de la ÚLTIMA sesión iniciada (si volvió a iniciar, sigue en curso)
      if (ini && (!v.ultimo_inicio || ini >= v.ultimo_inicio)) {
        v.ultimo_inicio = ini;
        v.fin = fin;
      }
    }
  }

  // Efectividad: no trae placa; solo completa viajes que ya son nuestros
  for (const { datos } of porNegocio) {
    for (const e of datos.service_effectiveness_deliverer || []) {
      const v = viajes.get(String(e.number_travel_main || '').trim());
      if (!v || !v.placa) continue;
      v.clientes_total = numero(e.total_clients);
      v.clientes_visitados = numero(e.effective_clients);
    }
  }
  return viajes;
}

// ------------------------------------------------------------
// 3. Estado y alertas
// ------------------------------------------------------------
const horasDesde = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 3600000 : Infinity);

function evaluar(v, ct, vehiculo, viejosSinCerrar) {
  const alertas = [];
  const pendientes = v.docs_total - v.docs_gestionados;
  const seMueve = ct && (EN_MOVIMIENTO.has(ct.estado) || (ct.avance || 0) > 0);
  const gpsHoras = horasDesde(ct?.gpsEn);
  let estado;
  let motivo = null;

  if (!v.en_celuweb) {
    estado = ct?.estado === 'Completado' ? 'terminado' : 'inconsistente';
    motivo = 'Está en ControlT pero no en Celuweb';
  } else if (v.fin || (v.docs_total > 0 && pendientes === 0)) {
    estado = 'terminado';
  } else if (!v.inicio && seMueve) {
    estado = 'inconsistente';
    motivo = 'Se mueve en ControlT sin inicio de labores en Celuweb';
  } else if (ct?.estado === 'Completado' && pendientes > 0) {
    estado = 'inconsistente';
    motivo = `ControlT lo da por completado con ${pendientes} documento(s) pendientes en Celuweb`;
  } else if ((v.inicio || v.docs_gestionados > 0) && !ct) {
    estado = 'inconsistente';
    motivo = 'Trabaja en Celuweb pero no tiene viaje en ControlT';
  } else if ((v.inicio || v.docs_gestionados > 0) && gpsHoras > HORAS_GPS_VIEJO) {
    estado = 'inconsistente';
    motivo = ct?.gpsEn ? `Trabaja en Celuweb pero el GPS no reporta hace ${Math.round(gpsHoras)} h` : 'Trabaja en Celuweb pero ControlT no tiene GPS';
  } else if (v.inicio || v.docs_gestionados > 0) {
    estado = 'en_curso';
  } else {
    estado = 'sin_iniciar';
  }

  if (motivo) alertas.push(motivo);
  if (v.en_celuweb && !v.inicio && v.docs_gestionados > 0) alertas.push('Gestiona documentos sin inicio de labores');
  if (vehiculo && vehiculo.activo === false) alertas.push('Vehículo en Spot trabajando');
  if (vehiculo && vehiculo.estado_validacion !== 'aprobado') alertas.push('Vehículo sin aprobar en Control de operaciones');
  if (v.docs_novedad > 0) alertas.push(`${v.docs_novedad} documento(s) con novedad`);
  if (estado === 'sin_iniciar' && v.fecha && v.fecha < hoyColombia()) alertas.push('Programado desde un día anterior sin gestión');
  if (ct && estado !== 'terminado' && (ct.alarma || ct.novedad)) alertas.push(`ControlT: ${ct.alarma || ct.novedad}`);
  if (viejosSinCerrar > 0) alertas.push(`${viejosSinCerrar} viaje(s) viejo(s) sin cerrar en ControlT`);
  return { estado, alertas };
}

// ------------------------------------------------------------
// 4. Construir (sin caché): lo usan la caché de 15 min y el cron
// ------------------------------------------------------------
export async function construirSeguimiento() {
  const [resVehiculos, celuweb, controlt] = await Promise.all([
    supabaseAdmin.from('vehiculos').select('id, placa, activo, estado_validacion, negocio_id, tipo_vehiculo, negocios(nombre, ciudad)'),
    leerCeluweb(),
    viajesControlT().catch((err) => ({ viajes: [], error: err.message })),
  ]);
  if (resVehiculos.error) throw resVehiculos.error;

  const vehiculoPorPlaca = new Map((resVehiculos.data || []).map((v) => [limpiarPlaca(v.placa), v]));
  const placasBase = new Set(vehiculoPorPlaca.keys());
  const errores = [...celuweb.errores];
  if (controlt.error) errores.push(`ControlT: ${controlt.error}`);

  const viajes = unirCeluweb(celuweb.porNegocio, placasBase);

  // ControlT: por número de viaje (o su referencia)
  const limiteViejo = Date.now() - HORAS_VIAJE_CONTROLT * 3600 * 1000;
  const ctPorViaje = new Map();
  const viejosPorPlaca = new Map();
  for (const t of controlt.viajes || []) {
    if (t.viaje) ctPorViaje.set(t.viaje, t);
    if (t.referencia && !ctPorViaje.has(t.referencia)) ctPorViaje.set(t.referencia, t);
  }
  for (const t of controlt.viajes || []) {
    const delCeluweb = viajes.has(t.viaje) || viajes.has(t.referencia);
    const viejo = t.activadoEn && Date.parse(t.activadoEn) < limiteViejo;
    if (delCeluweb) continue;
    if (viejo) {
      if (t.estado !== 'Completado') viejosPorPlaca.set(t.placa, (viejosPorPlaca.get(t.placa) || 0) + 1);
      continue;
    }
    // Solo en ControlT: se agrega (salvo los ya completados hace rato)
    if (t.estado === 'Completado' && horasDesde(t.gpsEn) > 12) continue;
    const v = viajeVacio(t.viaje || t.referencia, null);
    v.placa = t.placa;
    v.conductor = t.conductor;
    v.fecha = t.activadoEn ? diaColombia(new Date(t.activadoEn)) : hoyColombia();
    viajes.set(v.transporte, v);
  }

  const filas = [];
  const vistasViejos = new Set();
  const ordenadas = [...viajes.values()].filter((v) => v.placa).sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
  for (const v of ordenadas) {
    const ct = ctPorViaje.get(v.transporte) || null;
    const vehiculo = vehiculoPorPlaca.get(v.placa) || null;
    // Los viajes viejos sin cerrar se avisan una sola vez por placa (en su viaje más reciente)
    const viejos = vistasViejos.has(v.placa) ? 0 : viejosPorPlaca.get(v.placa) || 0;
    vistasViejos.add(v.placa);
    const { estado, alertas } = evaluar(v, ct, vehiculo, viejos);
    filas.push({
      transporte: v.transporte,
      fecha: v.fecha || hoyColombia(),
      negocio_celuweb: v.negocio_celuweb,
      vehiculo_id: vehiculo?.id || null,
      placa: v.placa,
      negocio_id: vehiculo?.negocio_id || null,
      negocio: vehiculo?.negocios ? `${vehiculo.negocios.nombre} (${vehiculo.negocios.ciudad})` : null,
      tipo_vehiculo: vehiculo?.tipo_vehiculo || null,
      spot: vehiculo?.activo === false,
      conductor: v.conductor,
      en_celuweb: v.en_celuweb,
      inicio: v.inicio,
      fin: v.fin,
      clientes_total: v.clientes_total,
      clientes_visitados: v.clientes_visitados,
      docs_total: v.docs_total,
      docs_gestionados: v.docs_gestionados,
      docs_novedad: v.docs_novedad,
      valor_entregar: Math.round(v.valor_entregar),
      valor_gestionado: Math.round(v.valor_gestionado),
      ultima_gestion: v.ultima_gestion,
      controlt_estado: ct?.estado || null,
      controlt_avance: ct?.avance ?? null,
      controlt_paradas: ct?.paradas ?? null,
      controlt_gps_en: ct?.gpsEn || null,
      controlt_alarma: ct ? ct.alarma || ct.novedad || null : null,
      estado,
      alertas,
    });
  }

  filas.sort(
    (a, b) => ESTADOS_VIAJE[a.estado].orden - ESTADOS_VIAJE[b.estado].orden || b.alertas.length - a.alertas.length || a.placa.localeCompare(b.placa)
  );
  return { viajes: filas, errores, actualizadoEn: new Date().toISOString() };
}

// ------------------------------------------------------------
// 5. Historial en Supabase (compacto)
// ------------------------------------------------------------
const COLUMNAS_HISTORIAL = [
  'transporte', 'fecha', 'negocio_celuweb', 'vehiculo_id', 'placa', 'negocio_id', 'conductor', 'inicio', 'fin',
  'clientes_total', 'clientes_visitados', 'docs_total', 'docs_gestionados', 'docs_novedad', 'valor_entregar',
  'valor_gestionado', 'controlt_estado', 'controlt_avance', 'controlt_gps_en', 'controlt_alarma', 'estado', 'alertas',
];
const CAMPOS_DOCUMENTOS = ['docs_total', 'docs_gestionados', 'docs_novedad', 'valor_entregar', 'valor_gestionado'];

/**
 * Guarda el resumen de cada viaje. Celuweb solo entrega 24 h: si un viaje
 * ya guardado ahora llega con MENOS documentos (se salieron de la
 * ventana), se conservan los datos de documentos que ya había. Nunca toca
 * las columnas del costo (las carga /api/costos-ruta).
 */
export async function guardarHistorial(viajes) {
  if (!viajes.length) return { guardados: 0 };
  const transportes = viajes.map((v) => v.transporte);
  const existentes = new Map();
  for (let i = 0; i < transportes.length; i += 300) {
    const { data, error } = await supabaseAdmin
      .from('viajes_ruta')
      .select(`transporte, inicio, fin, ${CAMPOS_DOCUMENTOS.join(', ')}`)
      .in('transporte', transportes.slice(i, i + 300));
    if (error) throw error;
    (data || []).forEach((f) => existentes.set(f.transporte, f));
  }

  const ahora = new Date().toISOString();
  const filas = viajes.map((v) => {
    const fila = Object.fromEntries(COLUMNAS_HISTORIAL.map((c) => [c, v[c] ?? null]));
    const previa = existentes.get(v.transporte);
    if (previa) {
      if ((previa.docs_total || 0) > (fila.docs_total || 0)) CAMPOS_DOCUMENTOS.forEach((c) => (fila[c] = previa[c]));
      fila.inicio = fila.inicio || previa.inicio;
      fila.fin = fila.fin || previa.fin;
    }
    fila.alertas = fila.alertas?.length ? fila.alertas : null;
    fila.actualizado_en = ahora;
    return fila;
  });

  for (let i = 0; i < filas.length; i += 500) {
    const { error } = await supabaseAdmin.from('viajes_ruta').upsert(filas.slice(i, i + 500), { onConflict: 'transporte' });
    if (error) throw error;
  }
  return { guardados: filas.length };
}

/** Borra el historial de más de 13 meses. */
export async function limpiarHistorial() {
  const limite = new Date();
  limite.setMonth(limite.getMonth() - MESES_HISTORIAL);
  const { error, count } = await supabaseAdmin
    .from('viajes_ruta')
    .delete({ count: 'exact' })
    .lt('fecha', limite.toISOString().slice(0, 10));
  if (error) throw error;
  return { borrados: count || 0 };
}

/** Construye y guarda (lo usan la caché y el cron). */
export async function sincronizarSeguimiento() {
  const resultado = await construirSeguimiento();
  try {
    resultado.historial = await guardarHistorial(resultado.viajes);
  } catch (err) {
    // Sin la migración 2026_11l o sin conexión: el seguimiento en vivo sigue funcionando
    console.error('No se pudo guardar el historial de viajes:', err.message);
    resultado.errores.push(`Historial: ${err.message}`);
  }
  return resultado;
}

/** Seguimiento en vivo, renovado como máximo cada 15 minutos y compartido. */
export const seguimientoCacheado = unstable_cache(sincronizarSeguimiento, ['seguimiento-ruta-v1'], {
  revalidate: MINUTOS_CACHE_SEGUIMIENTO * 60,
});
