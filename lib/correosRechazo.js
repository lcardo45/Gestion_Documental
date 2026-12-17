// ============================================================
// lib/correosRechazo.js — Correo cuando se RECHAZA un vehículo.
//
// Quién lo recibe: el equipo de la operación del vehículo (auxiliares y
// coordinadores de ese negocio, más las personas asignadas a mano al
// vehículo), que son quienes corrigen y vuelven a enviar. Si el registro
// aún no tiene operación, les llega a los administradores.
//
// Cuándo:
//   - Control de operaciones → "Rechazar" (con el motivo escrito).
//   - Validiti lo rechaza automáticamente (NO CUMPLE).
//   - Resumen: todos los que están hoy en "5. Rechazados", un solo correo
//     por persona con SUS registros (botón en Control de operaciones).
// Cada envío queda en `notificaciones` (monitor de correos).
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { notificar } from './notificaciones';
import { traerDestinatariosPosibles, destinatariosDe, escaparHtml } from './alertasDocumentos';

const SELECT = `
  id, placa, negocio_id, observaciones_validacion, actualizado_en, activo,
  propietarios(nombre_completo, numero_documento),
  conductores!conductor_id(nombre_completo, numero_documento),
  negocios(nombre, ciudad)
`;

const urlBase = (urlApp) => String(urlApp || process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
const fechaCorta = (iso) =>
  iso ? new Date(iso).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' }) : '';

/** Personas que deben enterarse del rechazo de este vehículo. */
function destinatariosDelVehiculo(vehiculo, destinos) {
  const lista = destinatariosDe({ negocioId: vehiculo.negocio_id, vehiculoId: vehiculo.id, conCoordinadores: true }, destinos);
  if (lista.length > 0) return lista;
  // Sin operación asignada (o nadie en ella): los administradores
  return destinos.perfiles.filter((p) => p.rol === 'admin').map((perfil) => ({ perfil, motivo: 'administrador' }));
}

function filasVehiculo(v) {
  return [
    ['Placa', v.placa],
    ['Operación', v.negocios ? `${v.negocios.nombre} (${v.negocios.ciudad})` : 'Sin operación asignada'],
    ['Propietario', v.propietarios ? `${v.propietarios.nombre_completo} · C.C. ${v.propietarios.numero_documento}` : '—'],
    ['Conductor', v.conductores ? `${v.conductores.nombre_completo} · ${v.conductores.numero_documento}` : '—'],
    ['Motivo', v.observaciones_validacion || 'Sin motivo escrito'],
  ];
}

function bloqueHtml(v, base) {
  const enlace = base ? `${base}/admin/control-operaciones/${v.id}` : null;
  return (
    `<table cellpadding="5" style="border-collapse:collapse;margin:8px 0 16px;border-left:4px solid #dc3545;padding-left:8px">` +
    filasVehiculo(v)
      .map(
        ([k, val]) =>
          `<tr><td style="color:#555;vertical-align:top;white-space:nowrap">${escaparHtml(k)}</td>` +
          `<td style="white-space:pre-wrap">${k === 'Placa' ? `<strong>${escaparHtml(val)}</strong>` : escaparHtml(val)}</td></tr>`
      )
      .join('') +
    (enlace ? `<tr><td></td><td><a href="${escaparHtml(enlace)}">Ver la hoja de vida del registro</a></td></tr>` : '') +
    `</table>`
  );
}

const pieTexto = (base) =>
  `\nPara corregirlo: revisa el motivo, sube o reemplaza lo que falte y pide que se reabra el registro en Control de operaciones.` +
  (base ? `\nAutorización de tratamiento de datos (plantilla): ${base}/api/plantillas/autorizacion-datos` : '') +
  `\nLos demás formatos están en "Plantillas", en el menú de la plataforma.` +
  `\n\nEste es un mensaje automático de la plataforma Encargo a Terceros.`;

const pieHtml = (base) =>
  `<p>Para corregirlo: revisa el motivo, sube o reemplaza lo que falte y pide que se reabra el registro en Control de operaciones.</p>` +
  `<p>` +
  (base ? `<a href="${escaparHtml(`${base}/api/plantillas/autorizacion-datos`)}">Descargar la plantilla de autorización de tratamiento de datos</a>. ` : '') +
  `Los demás formatos (contrato...) están en <strong>Plantillas</strong>, en el menú de la plataforma.</p>` +
  `<p style="color:#888;font-size:12px">Mensaje automático de la plataforma Encargo a Terceros.</p>`;

/**
 * Avisa el rechazo de UN vehículo. Nunca lanza: devuelve el resultado.
 * @param {{vehiculoId: string, quien?: string, urlApp?: string, origen?: 'manual'|'validiti'}} p
 */
export async function notificarRechazo({ vehiculoId, quien = null, urlApp = null, origen = 'manual' }) {
  try {
    const [{ data: v, error }, destinos] = await Promise.all([
      supabaseAdmin.from('vehiculos').select(SELECT).eq('id', vehiculoId).maybeSingle(),
      traerDestinatariosPosibles(),
    ]);
    if (error) throw error;
    if (!v) return { enviados: [], fallidos: [], sinDestinatarios: true };

    const base = urlBase(urlApp);
    const destinatarios = destinatariosDelVehiculo(v, destinos);
    const quienTexto = origen === 'validiti' ? 'Validiti (consulta automática: NO CUMPLE)' : quien || '—';
    const asunto = `Vehículo rechazado · Placa ${v.placa}`;
    const texto =
      `Hola,\n\nSe rechazó este registro en Control de operaciones:\n\n` +
      filasVehiculo(v).map(([k, val]) => `${k}: ${val}`).join('\n') +
      `\nRechazado por: ${quienTexto}\nFecha: ${fechaCorta(new Date().toISOString())}\n` +
      (base ? `\nHoja de vida: ${base}/admin/control-operaciones/${v.id}\n` : '') +
      pieTexto(base);

    const enviados = [];
    const fallidos = [];
    for (const { perfil } of destinatarios) {
      const html =
        `<p>Hola ${escaparHtml(perfil.nombre_completo || '')},</p><p>Se <strong>rechazó</strong> este registro en Control de operaciones:</p>` +
        bloqueHtml(v, base) +
        `<p style="color:#555">Rechazado por: ${escaparHtml(quienTexto)} · ${escaparHtml(fechaCorta(new Date().toISOString()))}</p>` +
        pieHtml(base);
      const estado = await notificar('correo', perfil.correo, 'vehiculo_rechazado', texto, v.id, { asunto, html });
      (estado === 'enviado' ? enviados : fallidos).push(perfil.correo);
    }
    return { enviados, fallidos, sinDestinatarios: destinatarios.length === 0 };
  } catch (err) {
    console.error('No se pudo enviar el correo de rechazo:', err.message);
    return { enviados: [], fallidos: [], error: err.message };
  }
}

/**
 * Resumen de TODOS los vehículos que hoy están en "5. Rechazados": un
 * correo por persona, con los registros de su operación.
 */
export async function enviarResumenRechazados({ urlApp = null } = {}) {
  const [{ data: vehiculos, error }, destinos] = await Promise.all([
    supabaseAdmin.from('vehiculos').select(SELECT).eq('estado_validacion', 'rechazado').order('placa'),
    traerDestinatariosPosibles(),
  ]);
  if (error) throw error;
  if (!vehiculos?.length) return { vehiculos: 0, enviados: [], fallidos: [] };

  const base = urlBase(urlApp);
  const porPersona = new Map(); // correo -> { perfil, vehiculos[] }
  for (const v of vehiculos) {
    for (const { perfil } of destinatariosDelVehiculo(v, destinos)) {
      if (!porPersona.has(perfil.correo)) porPersona.set(perfil.correo, { perfil, vehiculos: [] });
      porPersona.get(perfil.correo).vehiculos.push(v);
    }
  }

  const enviados = [];
  const fallidos = [];
  for (const { perfil, vehiculos: suyos } of porPersona.values()) {
    const asunto = `Vehículos rechazados pendientes de corregir (${suyos.length})`;
    const texto =
      `Hola,\n\nEstos registros de tu operación están en "5. Rechazados" en Control de operaciones:\n\n` +
      suyos
        .map(
          (v) =>
            filasVehiculo(v).map(([k, val]) => `${k}: ${val}`).join('\n') +
            `\nRechazado: ${fechaCorta(v.actualizado_en)}` +
            (base ? `\nHoja de vida: ${base}/admin/control-operaciones/${v.id}` : '')
        )
        .join('\n\n----------\n\n') +
      `\n` +
      pieTexto(base);
    const html =
      `<p>Hola ${escaparHtml(perfil.nombre_completo || '')},</p>` +
      `<p>Estos <strong>${suyos.length}</strong> registro(s) de tu operación están en <strong>5. Rechazados</strong> en Control de operaciones:</p>` +
      suyos.map((v) => bloqueHtml(v, base)).join('') +
      pieHtml(base);
    const estado = await notificar('correo', perfil.correo, 'resumen_rechazados', texto, null, { asunto, html });
    (estado === 'enviado' ? enviados : fallidos).push(perfil.correo);
  }
  return { vehiculos: vehiculos.length, enviados, fallidos };
}
