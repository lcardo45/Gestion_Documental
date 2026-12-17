// ============================================================
// lib/correosAprobacion.js — Correo cuando un vehículo pasa a APROBADO.
//
// Cuándo: Servicios ADM aprueba en Control de operaciones (etapa
// "3. En revisión" -> "4. Aprobados").
// Quién lo recibe: el mismo equipo que el de rechazo: auxiliares y
// coordinadores de la operación del vehículo, más las personas asignadas
// a mano. Si no hay nadie, los administradores.
// Recuerda el siguiente paso: si el propietario aún no tiene código SAP,
// falta crearlo en el CAM (al guardar su código se marca solo, lib/cam.js).
// Cada envío queda en `notificaciones` (monitor de correos).
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { notificar } from './notificaciones';
import { traerDestinatariosPosibles, destinatariosDe, escaparHtml } from './alertasDocumentos';

const SELECT = `
  id, placa, negocio_id, creado_cam,
  propietarios(nombre_completo, numero_documento, codigo_sap),
  conductores!conductor_id(nombre_completo, numero_documento),
  negocios(nombre, ciudad)
`;

const urlBase = (urlApp) => String(urlApp || process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
const fechaCorta = (iso) =>
  new Date(iso).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' });

/** Texto del estado del CAM para el correo. */
export function estadoCam(v) {
  if (v.creado_cam) return `Creado en el CAM (SAP del propietario: ${v.propietarios?.codigo_sap || '—'})`;
  return 'Pendiente: crear al propietario en el CAM y registrar su código SAP en la ficha del propietario';
}

export function filasAprobacion(v) {
  return [
    ['Placa', v.placa],
    ['Operación', v.negocios ? `${v.negocios.nombre} (${v.negocios.ciudad})` : 'Sin operación asignada'],
    ['Propietario', v.propietarios ? `${v.propietarios.nombre_completo} · C.C. ${v.propietarios.numero_documento}` : '—'],
    ['Conductor', v.conductores ? `${v.conductores.nombre_completo} · ${v.conductores.numero_documento}` : '—'],
    ['CAM', estadoCam(v)],
  ];
}

/**
 * Avisa la aprobación de UN vehículo. Nunca lanza: devuelve el resultado.
 * @param {{vehiculoId: string, quien?: string, urlApp?: string}} p
 */
export async function notificarAprobacion({ vehiculoId, quien = null, urlApp = null }) {
  try {
    const [{ data: v, error }, destinos] = await Promise.all([
      supabaseAdmin.from('vehiculos').select(SELECT).eq('id', vehiculoId).maybeSingle(),
      traerDestinatariosPosibles(),
    ]);
    if (error) throw error;
    if (!v) return { enviados: [], fallidos: [], sinDestinatarios: true };

    let destinatarios = destinatariosDe({ negocioId: v.negocio_id, vehiculoId: v.id, conCoordinadores: true }, destinos);
    if (destinatarios.length === 0) {
      destinatarios = destinos.perfiles.filter((p) => p.rol === 'admin').map((perfil) => ({ perfil, motivo: 'administrador' }));
    }

    const base = urlBase(urlApp);
    const enlace = base ? `${base}/admin/control-operaciones/${v.id}` : null;
    const fecha = fechaCorta(new Date().toISOString());
    const filas = filasAprobacion(v);
    const asunto = `Vehículo aprobado · Placa ${v.placa}`;
    const texto =
      `Hola,\n\nSe aprobó este registro en Control de operaciones:\n\n` +
      filas.map(([k, val]) => `${k}: ${val}`).join('\n') +
      `\nAprobado por: ${quien || '—'}\nFecha: ${fecha}\n` +
      (enlace ? `\nHoja de vida: ${enlace}\n` : '') +
      `\nEste es un mensaje automático de la plataforma Encargo a Terceros.`;

    const tabla =
      `<table cellpadding="5" style="border-collapse:collapse;margin:8px 0 16px;border-left:4px solid #198754;padding-left:8px">` +
      filas
        .map(
          ([k, val]) =>
            `<tr><td style="color:#555;vertical-align:top;white-space:nowrap">${escaparHtml(k)}</td>` +
            `<td>${k === 'Placa' || (k === 'CAM' && !v.creado_cam) ? `<strong>${escaparHtml(val)}</strong>` : escaparHtml(val)}</td></tr>`
        )
        .join('') +
      (enlace ? `<tr><td></td><td><a href="${escaparHtml(enlace)}">Ver la hoja de vida del registro</a></td></tr>` : '') +
      `</table>`;

    const enviados = [];
    const fallidos = [];
    for (const { perfil } of destinatarios) {
      const html =
        `<p>Hola ${escaparHtml(perfil.nombre_completo || '')},</p><p>Se <strong>aprobó</strong> este registro en Control de operaciones:</p>` +
        tabla +
        `<p style="color:#555">Aprobado por: ${escaparHtml(quien || '—')} · ${escaparHtml(fecha)}</p>` +
        `<p style="color:#888;font-size:12px">Mensaje automático de la plataforma Encargo a Terceros.</p>`;
      const estado = await notificar('correo', perfil.correo, 'vehiculo_aprobado', texto, v.id, { asunto, html });
      (estado === 'enviado' ? enviados : fallidos).push(perfil.correo);
    }
    return { enviados, fallidos, sinDestinatarios: destinatarios.length === 0 };
  } catch (err) {
    console.error('No se pudo enviar el correo de aprobación:', err.message);
    return { enviados: [], fallidos: [], error: err.message };
  }
}
