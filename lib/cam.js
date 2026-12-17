// ============================================================
// lib/cam.js — "Creado en el CAM" según el código SAP del PROPIETARIO.
//
// El código SAP solo está ligado al propietario: cuando se crea en el
// CAM, SAP le asigna su código. Por eso todos sus vehículos quedan
// "Creados en el CAM" en cuanto el propietario tiene código, y se
// desmarcan si se lo quitan. En conductores, auxiliares y vehículos el
// código SAP es opcional e informativo.
//
// Momentos en que se recalcula:
//   - Se guarda / borra el código SAP en la ficha del propietario.
//   - Un vehículo cambia de propietario (Reasignar).
//   - Se crea un vehículo de un propietario que ya tiene código.
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { marcaCamPorCodigoSap } from './vehiculos';

/** Código SAP (limpio) del propietario, o null. */
export async function codigoSapPropietario(propietarioId) {
  if (!propietarioId) return null;
  const { data } = await supabaseAdmin.from('propietarios').select('codigo_sap').eq('id', propietarioId).maybeSingle();
  return String(data?.codigo_sap ?? '').trim() || null;
}

/**
 * Alinea "Creado en el CAM" de TODOS los vehículos del propietario con su
 * código SAP. Devuelve cuántos vehículos cambiaron.
 */
export async function sincronizarCamPropietario(propietarioId, codigoSap, quien) {
  const { data: vehiculos, error } = await supabaseAdmin
    .from('vehiculos')
    .select('id, creado_cam')
    .eq('propietario_id', propietarioId);
  if (error) throw error;

  const ahora = new Date().toISOString();
  const porCambio = new Map(); // mismo cambio -> ids
  for (const v of vehiculos || []) {
    const cambio = marcaCamPorCodigoSap(v, codigoSap, quien, ahora);
    if (Object.keys(cambio).length === 0) continue;
    const clave = JSON.stringify(cambio);
    porCambio.set(clave, [...(porCambio.get(clave) || []), v.id]);
  }
  let cambiados = 0;
  for (const [clave, ids] of porCambio) {
    const { error: e } = await supabaseAdmin.from('vehiculos').update(JSON.parse(clave)).in('id', ids);
    if (e) throw e;
    cambiados += ids.length;
  }
  return cambiados;
}
