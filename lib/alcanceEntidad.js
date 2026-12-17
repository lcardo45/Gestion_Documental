// ============================================================
// lib/alcanceEntidad.js — ¿El usuario puede ver este vehículo,
// conductor o propietario? (mismo criterio que Control de operaciones:
// los registros que aún no tienen operación los ven todos)
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { obtenerAlcance, conductorEnAlcance, vehiculosDePersona } from './alcance';
import { ROLES_VEN_TODO } from './roles';
import { NextResponse } from 'next/server';

/** Devuelve el registro si está en el alcance, null si no existe, false si no es suyo. */
export async function traerEnAlcance(perfil, entidad, id) {
  const alcance = await obtenerAlcance(perfil);
  const enAlcance = (negocioId) => !alcance.restringido || !negocioId || alcance.ids.includes(negocioId);

  if (entidad === 'vehiculo') {
    const { data } = await supabaseAdmin.from('vehiculos').select('*').eq('id', id).maybeSingle();
    if (!data) return null;
    return enAlcance(data.negocio_id) ? data : false;
  }
  if (entidad === 'conductor') {
    const { data } = await supabaseAdmin
      .from('conductores')
      .select(`*, ${vehiculosDePersona('negocio_id, activo')}`)
      .eq('id', id)
      .maybeSingle();
    if (!data) return null;
    return conductorEnAlcance(alcance, data) ? data : false;
  }
  if (entidad === 'propietario') {
    const { data } = await supabaseAdmin
      .from('propietarios')
      .select('*, vehiculos(negocio_id, activo)')
      .eq('id', id)
      .maybeSingle();
    if (!data) return null;
    const vehiculos = (data.vehiculos || []).filter((v) => v.activo !== false);
    return vehiculos.length === 0 || vehiculos.some((v) => enAlcance(v.negocio_id)) ? data : false;
  }
  return null;
}

/**
 * Para el inicio de una API que recibe el id de un vehículo/persona:
 *   const fuera = await negarFueraDeAlcance(sesion.perfil, 'vehiculo', id);
 *   if (fuera) return fuera;
 * Evita ver o tocar registros de otra operación adivinando el id.
 * Admin y SST (ven todas las operaciones) siempre pasan.
 * @returns {Promise<NextResponse|null>}
 */
export async function negarFueraDeAlcance(perfil, entidad, id) {
  if (ROLES_VEN_TODO.includes(perfil.rol)) return null;
  const registro = await traerEnAlcance(perfil, entidad, id);
  if (registro === null) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
  if (registro === false) return NextResponse.json({ error: 'Este registro no pertenece a tu operación.' }, { status: 403 });
  return null;
}

/**
 * Igual que negarFueraDeAlcance, pero para un documento: se revisa el
 * vehículo o la persona a la que pertenece.
 * @param {{vehiculo_id?, propietario_id?, conductor_id?}} documento
 */
export async function negarDocumentoFueraDeAlcance(perfil, documento) {
  if (documento.vehiculo_id) return negarFueraDeAlcance(perfil, 'vehiculo', documento.vehiculo_id);
  if (documento.propietario_id) return negarFueraDeAlcance(perfil, 'propietario', documento.propietario_id);
  if (documento.conductor_id) return negarFueraDeAlcance(perfil, 'conductor', documento.conductor_id);
  return null;
}
