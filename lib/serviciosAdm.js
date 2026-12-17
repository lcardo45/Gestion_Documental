// ============================================================
// lib/serviciosAdm.js — Área Servicios ADM.
//
// Una persona principal y sus respaldos (perfiles.servicios_adm =
// 'principal' | 'respaldo'). Tienen permisos de admin. Solo reciben UN
// tipo de correo: la solicitud de validación InfoLAFT / Procuraduría /
// Policía que se envía desde Control de operaciones (etapa 2 -> 3).
// Los respaldos reciben el correo solo si el interruptor
// "respaldos_servicios_adm_activos" está encendido (/admin/configuracion).
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { leerConfiguracion } from './configuracion';
import { notificar } from './notificaciones';

export async function destinatariosServiciosAdm() {
  const { respaldos_servicios_adm_activos: conRespaldos } = await leerConfiguracion();
  const { data, error } = await supabaseAdmin
    .from('perfiles')
    .select('correo, nombre_completo, servicios_adm')
    .eq('activo', true)
    .in('servicios_adm', conRespaldos ? ['principal', 'respaldo'] : ['principal']);
  if (error) throw error;
  return (data || []).filter((p) => p.correo);
}

const escapar = (t) =>
  String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Envía la solicitud de InfoLAFT a Servicios ADM.
 * @returns {{ enviados: string[], fallidos: string[] }}
 */
export async function enviarSolicitudInfolaft({ vehiculo, negocio, solicitante, urlApp }) {
  const destinatarios = await destinatariosServiciosAdm();
  const p = vehiculo.propietarios || {};
  const c = vehiculo.conductores || {};
  const asunto = `Solicitud InfoLAFT · Placa ${vehiculo.placa}`;
  const enlace = `${urlApp}/admin/control-operaciones`;

  const filas = [
    ['Placa', vehiculo.placa],
    ['Operación', negocio ? `${negocio.nombre} (${negocio.area || '—'} · ${negocio.ciudad})` : '—'],
    ['Propietario', p.nombre_completo ? `${p.nombre_completo} · C.C. ${p.numero_documento}` : '—'],
    ['Conductor', c.nombre_completo ? `${c.nombre_completo} · ${c.tipo_identificacion || 'C.C.'} ${c.numero_documento}` : '—'],
    ['Solicitado por', solicitante],
  ];
  const texto =
    `Hola,\n\nSe solicita la validación de seguridad (InfoLAFT, Procuraduría y Policía) de este registro:\n\n` +
    filas.map(([k, v]) => `${k}: ${v}`).join('\n') +
    `\n\nIngresa a Control de operaciones → "3. En revisión" para marcar las validaciones y aprobar o rechazar:\n${enlace}\n`;
  const html =
    `<p>Hola,</p><p>Se solicita la validación de seguridad (<strong>InfoLAFT, Procuraduría y Policía</strong>) de este registro:</p>` +
    `<table cellpadding="6" style="border-collapse:collapse">` +
    filas.map(([k, v]) => `<tr><td style="color:#555">${escapar(k)}</td><td><strong>${escapar(v)}</strong></td></tr>`).join('') +
    `</table><p>Ingresa a <a href="${escapar(enlace)}">Control de operaciones → 3. En revisión</a> para marcar las validaciones y aprobar o rechazar.</p>`;

  const enviados = [];
  const fallidos = [];
  for (const d of destinatarios) {
    const estado = await notificar('correo', d.correo, 'solicitud_infolaft', texto, vehiculo.id, { asunto, html });
    (estado === 'enviado' ? enviados : fallidos).push(d.correo);
  }
  return { enviados, fallidos, sinDestinatarios: destinatarios.length === 0 };
}
