// ============================================================
// lib/alcance.js — ¿Qué negocios (operación + ciudad) puede ver
// este usuario, y cuáles quedan después de aplicar el filtro
// regional que eligió en pantalla?
//
//   admin    -> todos los negocios (igual el perfil SST, solo lectura)
//   coordinador -> los negocios que tiene asignados (perfil_negocios);
//                  normalmente más que un auxiliar (varias operaciones por ciudad)
//   auxiliar    -> los negocios que tiene asignados (perfil_negocios)
//
// Encima de eso, cualquier rol puede filtrar por operación (area) y
// por regional (ciudad) para ver, por ejemplo, "solo T1 Medellín".
// El filtro solo puede ACHICAR lo que el rol ya permite, nunca ampliarlo.
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { veTodasLasOperaciones } from './roles';

const ID_IMPOSIBLE = '00000000-0000-0000-0000-000000000000';

export function normalizarCiudad(texto) {
  return (texto || '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

/**
 * Lee los filtros regionales de la URL. Son de selección múltiple:
 *   ?ciudad=Medellín&ciudad=Girardota      (regionales)
 *   ?operacion=Comercial Nutresa           (nombre del negocio, en todas sus ciudades)
 *   ?area=T2                               (se conserva, la pantalla ya no lo envía)
 */
export function leerFiltroRegional(searchParams) {
  const lista = (clave) => searchParams.getAll(clave).map((v) => String(v).trim()).filter(Boolean);
  return {
    area: searchParams.get('area') || '',
    ciudades: lista('ciudad'),
    operaciones: lista('operacion'),
  };
}

/** ¿Hay filtro de regional u operación? */
export function hayFiltroRegional(filtro) {
  return Boolean(filtro?.area || filtro?.ciudades?.length || filtro?.operaciones?.length);
}

/**
 * Registros SIN operación asignada (recién registrados): ¿entran en el
 * filtro? Con filtro de operación, no (no son de esa operación). Con
 * filtro de regional, solo si alguna de sus ciudades está elegida.
 * @param {string[]} ciudadesDelRegistro  ciudad de residencia del propietario, del conductor...
 */
export function sinOperacionEnFiltro(filtro, ciudadesDelRegistro = []) {
  if (filtro?.operaciones?.length) return false;
  if (!filtro?.ciudades?.length) return true;
  const elegidas = new Set(filtro.ciudades.map(normalizarCiudad));
  return ciudadesDelRegistro.some((c) => c && elegidas.has(normalizarCiudad(c)));
}

/**
 * Devuelve:
 *   negocios     -> lista de negocios que el usuario puede ver (sin filtro)
 *   ids          -> ids de negocio que quedan tras aplicar el filtro
 *   restringido  -> false solo para un admin sin filtros (ve todo,
 *                   incluidos vehículos sin negocio asignado)
 */
export async function obtenerAlcance(perfil, { area = '', ciudades = [], operaciones = [] } = {}) {
  const { data: todos } = await supabaseAdmin
    .from('negocios')
    .select('id, nombre, ciudad, area')
    .eq('activo', true)
    .order('nombre');

  let permitidos = todos || [];
  const veTodo = veTodasLasOperaciones(perfil.rol); // admin y SST

  if (!veTodo) {
    const { data: asignados } = await supabaseAdmin
      .from('perfil_negocios')
      .select('negocio_id')
      .eq('perfil_id', perfil.id);
    const idsAsignados = new Set((asignados || []).map((a) => a.negocio_id));
    permitidos = permitidos.filter((n) => idsAsignados.has(n.id));
  }

  let filtrados = permitidos;
  if (area) filtrados = filtrados.filter((n) => n.area === area);
  if (ciudades.length) {
    const elegidas = new Set(ciudades.map(normalizarCiudad));
    filtrados = filtrados.filter((n) => elegidas.has(normalizarCiudad(n.ciudad)));
  }
  if (operaciones.length) {
    const elegidas = new Set(operaciones.map(normalizarCiudad));
    filtrados = filtrados.filter((n) => elegidas.has(normalizarCiudad(n.nombre)));
  }

  const restringido = !(veTodo && !hayFiltroRegional({ area, ciudades, operaciones }));

  return { negocios: permitidos, ids: filtrados.map((n) => n.id), restringido };
}

/**
 * Aplica el alcance a una consulta de Supabase sobre una tabla/vista
 * que tenga una columna de negocio.
 */
export function aplicarAlcance(query, alcance, columna = 'negocio_id') {
  if (!alcance.restringido) return query;
  return query.in(columna, alcance.ids.length ? alcance.ids : [ID_IMPOSIBLE]);
}

/**
 * Versión en memoria (para filas ya traídas de la base).
 */
export function filtrarPorAlcance(filas, alcance, columna = 'negocio_id') {
  if (!alcance.restringido) return filas;
  const ids = new Set(alcance.ids);
  return filas.filter((f) => ids.has(f[columna]));
}

/**
 * Trae TODAS las filas de una consulta, paginando de a 1000 (límite de
 * Supabase por petición). `construir` debe devolver una consulta nueva
 * en cada llamada.
 */
export async function traerTodas(construir, tamanoPagina = 1000) {
  const filas = [];
  for (let desde = 0; ; desde += tamanoPagina) {
    const { data, error } = await construir().range(desde, desde + tamanoPagina - 1);
    if (error) throw error;
    filas.push(...(data || []));
    if (!data || data.length < tamanoPagina) break;
  }
  return filas;
}

/**
 * Embed de los vehículos de una persona de la tabla conductores: los que
 * maneja (conductor_id) y los que acompaña como auxiliar (auxiliar_id).
 * Hay dos enlaces vehiculos -> conductores, así que hay que nombrar la
 * columna en cada embed.
 *   .select(`*, ${vehiculosDePersona('id, placa, negocio_id, activo')}`)
 */
export function vehiculosDePersona(campos) {
  return `vehiculos!conductor_id(${campos}), vehiculos_auxiliar:vehiculos!auxiliar_id(${campos})`;
}

/** Junta en `vehiculos` los dos embeds de vehiculosDePersona(). */
export function unirVehiculosPersona(persona) {
  if (!persona) return persona;
  const vistos = new Set();
  persona.vehiculos = [...(persona.vehiculos || []), ...(persona.vehiculos_auxiliar || [])].filter((v) => {
    const clave = v.id || JSON.stringify(v);
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });
  delete persona.vehiculos_auxiliar;
  return persona;
}

/**
 * ¿Un conductor entra en el alcance? El conductor no tiene operación
 * propia: toma la de los vehículos activos que maneja. Los que no tienen
 * vehículo (esporádicos o recién registrados) los ven todos los roles;
 * con filtro de regional, solo los de esas ciudades de residencia; con
 * filtro de operación, no salen.
 * @param {object} alcance  resultado de obtenerAlcance()
 * @param {{ciudad, vehiculos?: {negocio_id, activo}[]}} conductor
 * @param {object} filtro  resultado de leerFiltroRegional() (opcional)
 */
export function conductorEnAlcance(alcance, conductor, filtro = {}) {
  const susNegocios = [...(conductor.vehiculos || []), ...(conductor.vehiculos_auxiliar || [])]
    .filter((v) => v.activo !== false && v.negocio_id)
    .map((v) => v.negocio_id);

  if (susNegocios.length === 0) return sinOperacionEnFiltro(filtro, [conductor.ciudad]);
  if (!alcance.restringido) return true;
  const ids = new Set(alcance.ids);
  return susNegocios.some((id) => ids.has(id));
}
