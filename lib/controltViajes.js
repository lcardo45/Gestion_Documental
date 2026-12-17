// ============================================================
// lib/controltViajes.js — Viajes de ControlT de NUESTRAS placas.
//
// ControlT entrega ~5 MB por consulta (todos los viajes de Nutresa). Se
// pide como máximo una vez cada 15 minutos y se guarda en la caché de
// Next/Vercel YA REDUCIDO a las placas de nuestra base (incluidas las de
// Spot, para poder avisar si trabajan): unos pocos KB, compartidos por
// todos los usuarios. Nada va a Supabase.
//
// Lo usan:
//   - /api/dashboard/controlt        (mapa y distancia al destino)
//   - lib/seguimientoRuta.js         (seguimiento de ruta con Celuweb)
// ============================================================
import { unstable_cache } from 'next/cache';
import { supabaseAdmin } from './supabaseAdmin';
import { obtenerTokenControlT } from './controlt';

const URL_RESUMEN = 'https://app.controlt.com.co/apipublic/api/Resume?size=100000&page=1';
export const MINUTOS_CACHE_CONTROLT = 15;

export const limpiarPlaca = (placa) => String(placa || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * ControlT manda "MM/DD/YYYY HH:mm:ss" (a veces con AM/PM) en hora de
 * Colombia (UTC-5, todo el año). Devuelve un Date correcto en UTC.
 */
export function fechaControlT(texto) {
  if (!texto) return null;
  const m = String(texto).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (!m) return null;
  let hora = Number(m[4]);
  if (m[7]) hora = (hora % 12) + (m[7].toUpperCase() === 'PM' ? 12 : 0);
  const fecha = new Date(Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]), hora + 5, Number(m[5]), Number(m[6] || 0)));
  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

const entero = (v) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
};
const iso = (texto) => fechaControlT(texto)?.toISOString() || null;

async function consultarViajes() {
  const token = await obtenerTokenControlT();
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const [resp, resVehiculos] = await Promise.all([
    fetch(URL_RESUMEN, { headers, cache: 'no-store', signal: AbortSignal.timeout(50000) }),
    supabaseAdmin.from('vehiculos').select('placa'),
  ]);
  if (resVehiculos.error) throw resVehiculos.error;
  // Si ControlT falla no se guarda un resultado vacío: la próxima petición reintenta
  if (!resp.ok) throw new Error(`ControlT respondió ${resp.status}`);

  const nuestras = new Set((resVehiculos.data || []).map((v) => limpiarPlaca(v.placa)).filter(Boolean));
  const crudo = await resp.json();
  const lista = Array.isArray(crudo) ? crudo : crudo.data || [];

  const viajes = [];
  for (const t of lista) {
    const placa = limpiarPlaca(t.license_plate);
    if (!nuestras.has(placa)) continue;
    viajes.push({
      viaje: String(t.trip_number || ''),
      referencia: String(t.doc_ref_1 || ''),
      idMonitoreo: t.id_monitoring_order || null,
      placa,
      placaOriginal: t.license_plate,
      estado: t.state_travel || null,
      avance: entero(t.percentage_travel),
      paradas: entero(t.stops),
      siguienteParada: entero(t.state_next_point),
      conductor: t.driver_name || null,
      transportadora: t.company_transporter_name || null,
      cliente: t.company_customer_name || null,
      destino: t.destiny_location_name || null,
      ciudadDestino: t.destiny_city_name || null,
      ruta: t.description_route || null,
      lat: t.latitude ? parseFloat(t.latitude) : null,
      lng: t.longitude ? parseFloat(t.longitude) : null,
      gpsEn: iso(t.latest_gps_report),
      actualizadoEn: iso(t.update_on),
      creadoEn: iso(t.created_on),
      activadoEn: iso(t.activated_on),
      novedad: t.novelty || null,
      alarma: t.last_alarm_name || null,
      alarmaComentario: t.last_alarm_comment ? String(t.last_alarm_comment).trim().slice(0, 200) : null,
      alarmaEn: iso(t.date_last_alarm_comment),
    });
  }
  return { viajes, actualizadoEn: new Date().toISOString() };
}

/** { viajes, actualizadoEn } — renovado como máximo cada 15 minutos, compartido. */
export const viajesControlT = unstable_cache(consultarViajes, ['controlt-viajes-v2'], {
  revalidate: MINUTOS_CACHE_CONTROLT * 60,
});
