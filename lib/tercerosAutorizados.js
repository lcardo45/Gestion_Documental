// ============================================================
// lib/tercerosAutorizados.js — Pago a un tercero, POR VEHÍCULO.
// Un propietario puede tener varios terceros autorizados; cada vehículo
// dice a cuál se le paga (vehiculos.tercero_autorizado_id, null = al
// propietario). Lo usan /api/propietarios/[id]/terceros y
// /api/propietarios/[id]/terceros/[terceroId].
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { primerError, validarNombre, validarCedula } from './validaciones';

/**
 * Limpia y valida el nombre y el documento de un tercero.
 * @returns {{ error: string } | { datos: { nombre_completo, numero_documento } }}
 */
export function leerDatosTercero(body, propietario) {
  const nombre = String(body.nombre_completo ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const documento = String(body.numero_documento ?? '').replace(/[\s.,-]/g, '').slice(0, 15);
  const error = primerError(
    validarNombre(nombre, 'El nombre del tercero'),
    validarCedula(documento, 'El documento del tercero'),
    documento === propietario.numero_documento ? 'El tercero debe ser una persona distinta al propietario.' : ''
  );
  if (error) return { error };
  return { datos: { nombre_completo: nombre.toUpperCase(), numero_documento: documento } };
}

/**
 * Deja ESTOS vehículos (del propietario) pagándole al tercero; los que
 * tenía y ya no están en la lista vuelven a pagarle al propietario.
 * @returns {Promise<string|null>} mensaje de error o null
 */
export async function asignarVehiculos(propietarioId, terceroId, vehiculoIds) {
  const ids = Array.from(new Set((Array.isArray(vehiculoIds) ? vehiculoIds : []).map(String)));
  const { data: vehiculos, error } = await supabaseAdmin
    .from('vehiculos')
    .select('id, tercero_autorizado_id')
    .eq('propietario_id', propietarioId);
  if (error) throw error;
  const propios = new Set((vehiculos || []).map((v) => v.id));
  if (ids.some((id) => !propios.has(id))) return 'Uno de los vehículos no es de este propietario.';

  const quitar = (vehiculos || []).filter((v) => v.tercero_autorizado_id === terceroId && !ids.includes(v.id)).map((v) => v.id);
  if (quitar.length) {
    const { error: e1 } = await supabaseAdmin.from('vehiculos').update({ tercero_autorizado_id: null }).in('id', quitar);
    if (e1) throw e1;
  }
  if (ids.length) {
    const { error: e2 } = await supabaseAdmin.from('vehiculos').update({ tercero_autorizado_id: terceroId }).in('id', ids);
    if (e2) throw e2;
  }
  return null;
}

/** Mensaje claro si el mismo tercero ya está registrado para el propietario. */
export function mensajeDuplicado(error) {
  return error?.code === '23505' ? 'Ese tercero ya está registrado para este propietario.' : null;
}
