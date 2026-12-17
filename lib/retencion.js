// ============================================================
// lib/retencion.js — Tiempos de conservación de datos personales
// (Ley 1581: los datos se guardan solo el tiempo necesario).
//
// Aprobado por la operación:
//   - Correos enviados (notificaciones: destinatario y texto)  12 meses
//   - Historial de inicios de sesión (correo, IP)             12 meses
//   - Respuesta completa de Validiti (consultas_validiti)     24 meses
//     (se borra el detalle crudo; queda el resultado y la fecha)
// El historial de viajes (viajes_ruta, 13 meses) lo limpia
// lib/seguimientoRuta.js. Lo corre el cron diario de seguimiento de ruta.
//
// ARCHIVOS: hoy ninguna regla de retención borra archivos (los documentos
// se borran al eliminarlos o con la supresión del titular). Si se agrega
// una, debe usar borrarDefinitivo() de lib/almacenamiento: en SharePoint
// hace permanentDelete y el archivo NO queda en la papelera del sitio
// (que lo guardaría hasta 93 días más).
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';

const hace = (meses) => {
  const fecha = new Date();
  fecha.setMonth(fecha.getMonth() - meses);
  return fecha.toISOString();
};

export async function aplicarRetencion() {
  const resultado = {};

  const correos = await supabaseAdmin.from('notificaciones').delete({ count: 'exact' }).lt('enviado_en', hace(12));
  resultado.correos_borrados = correos.error ? `error: ${correos.error.message}` : correos.count || 0;

  const logins = await supabaseAdmin.from('historial_login').delete({ count: 'exact' }).lt('creado_en', hace(12));
  resultado.inicios_sesion_borrados = logins.error ? `error: ${logins.error.message}` : logins.count || 0;

  const validiti = await supabaseAdmin
    .from('consultas_validiti')
    .update({ respuesta: null, detalle: null }, { count: 'exact' })
    .lt('consultado_en', hace(24))
    .not('respuesta', 'is', null);
  resultado.validiti_depuradas = validiti.error ? `error: ${validiti.error.message}` : validiti.count || 0;

  return resultado;
}
