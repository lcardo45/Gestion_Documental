// ============================================================
// lib/configuracion.js — Interruptores generales del aplicativo
// (tabla `configuracion`). Los cambia un admin en /admin/configuracion.
//
//   aprobar_documentos_no_propietario  (bool, por defecto false)
//     false -> los documentos de VEHÍCULO y CONDUCTOR quedan listos con
//              solo subirlos; solo los del PROPIETARIO se aprueban.
//     true  -> todos los documentos necesitan aprobación.
//   respaldos_servicios_adm_activos    (bool, por defecto false)
//     false -> la solicitud de InfoLAFT le llega solo a la principal.
//   dias_reconsulta_validiti           (número, por defecto 30)
//     Días desde la última consulta para permitir consultar Validiti
//     de nuevo (conductores / vehículos que trabajan de vez en cuando).
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';

export const CONFIG_POR_DEFECTO = {
  aprobar_documentos_no_propietario: false,
  respaldos_servicios_adm_activos: false,
  dias_reconsulta_validiti: 30,
};

const VALIDADORES = {
  aprobar_documentos_no_propietario: (v) => typeof v === 'boolean',
  respaldos_servicios_adm_activos: (v) => typeof v === 'boolean',
  dias_reconsulta_validiti: (v) => Number.isInteger(v) && v >= 0 && v <= 365,
};

// Caché corta: la configuración se lee en casi todas las consultas de
// documentos y casi nunca cambia.
let cache = null; // { valores, expira }

export async function leerConfiguracion() {
  if (cache && cache.expira > Date.now()) return cache.valores;

  const { data, error } = await supabaseAdmin.from('configuracion').select('clave, valor');
  // Si la tabla aún no existe (migración sin correr), se usan los valores por defecto
  const valores = { ...CONFIG_POR_DEFECTO };
  if (!error) (data || []).forEach((f) => (valores[f.clave] = f.valor));

  cache = { valores, expira: Date.now() + 30_000 };
  return valores;
}

/** Guarda los cambios válidos. Devuelve { error } si alguno es inválido. */
export async function guardarConfiguracion(cambios, quien) {
  const filas = [];
  for (const [clave, valor] of Object.entries(cambios || {})) {
    const validar = VALIDADORES[clave];
    if (!validar) return { error: `Configuración desconocida: ${clave}` };
    if (!validar(valor)) return { error: `Valor inválido para ${clave}` };
    filas.push({ clave, valor, actualizado_por: quien, actualizado_en: new Date().toISOString() });
  }
  if (filas.length === 0) return { error: 'No hay cambios.' };

  const { error } = await supabaseAdmin.from('configuracion').upsert(filas);
  if (error) throw error;
  cache = null;
  return { valores: await leerConfiguracion() };
}
