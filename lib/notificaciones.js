// ============================================================
// SERVICIO DE NOTIFICACIONES (correo + WhatsApp)
//
// Mismo principio que el OCR: una función genérica "notificar(...)"
// que decide el canal, así el resto del código (cron de vencimientos,
// cron de mantenimientos) no necesita saber los detalles de cada canal.
//
// - CORREO: dos proveedores, se elige con EMAIL_PROVIDER:
//     'graph'  -> Microsoft 365 (Microsoft Graph API). Sin costo extra con
//                 la licencia M365; límite ~10.000 destinatarios/día por
//                 buzón. Recomendado.
//     'resend' -> Resend (plan gratis: 100 correos/día).
//     'gmail'  -> Cuenta de Gmail con contraseña de aplicación (SMTP).
//                 Solución puente: ~500 correos/día, remitente @gmail.com.
//   Si EMAIL_PROVIDER no está definido, usa Graph cuando están sus
//   variables (MS_TENANT_ID...), luego Gmail (GMAIL_USER...) y si no, Resend.
// - WHATSAPP: usa la API oficial de Meta (WhatsApp Business Cloud
//   API), que es gratuita hasta 1000 conversaciones/mes.
//   Mientras no tengan la cuenta creada, esta función simplemente
//   deja el mensaje en la tabla `notificaciones` como "pendiente"
//   y loguea un aviso, sin romper el flujo.
// ============================================================

import nodemailer from 'nodemailer';
import { supabaseAdmin } from './supabaseAdmin';
import { enviarPlantilla, enviarSalida, telefonoE164, whatsappConfigurado } from './whatsapp/api';
import { obtenerTokenGraph, credencialesCorreo } from './microsoftGraph';

// Gmail: cuenta con verificación en dos pasos + contraseña de aplicación
// (myaccount.google.com/apppasswords). Respuestas -> EMAIL_REPLY_TO.
const GMAIL_USER = process.env.GMAIL_USER;
const GMAIL_APP_PASSWORD = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
const EMAIL_REPLY_TO = process.env.EMAIL_REPLY_TO;
const EMAIL_NOMBRE_REMITENTE = process.env.EMAIL_NOMBRE_REMITENTE || 'Encargo a Terceros';
const RESEND_API_KEY = process.env.RESEND_API_KEY;
// Microsoft Graph (app registrada en Entra ID con permiso Mail.Send de aplicación)
const MS_TENANT_ID = process.env.MS_TENANT_ID;
const MS_CLIENT_ID = process.env.MS_CLIENT_ID;
const MS_CLIENT_SECRET = process.env.MS_CLIENT_SECRET;
// Buzón desde el que salen los correos (recomendado: buzón compartido, no requiere licencia)
const MS_SENDER = process.env.MS_SENDER;
const EMAIL_PROVIDER =
  process.env.EMAIL_PROVIDER ||
  (MS_TENANT_ID && MS_CLIENT_ID && MS_CLIENT_SECRET && MS_SENDER
    ? 'graph'
    : GMAIL_USER && GMAIL_APP_PASSWORD
      ? 'gmail'
      : 'resend');
// Remitente: DEBE ser de un dominio verificado en Resend (resend.com/domains).
// El remitente de pruebas onboarding@resend.dev solo puede enviar al correo
// del dueño de la cuenta de Resend.
const EMAIL_FROM = process.env.EMAIL_FROM || 'Encargo a Terceros <onboarding@resend.dev>';

/**
 * Envía una notificación por el canal indicado y deja registro en BD.
 * @param {'whatsapp'|'correo'} canal
 * @param {string} destinatario - teléfono (formato E.164, ej +573001234567) o correo
 * @param {string} tipo - ej: 'documento_por_vencer', 'mantenimiento_preventivo'
 * @param {string} mensaje
 * @param {string|null} referenciaId - id del documento/vehículo relacionado (para auditoría)
 * @param {{asunto?: string, html?: string, plantilla?: {nombre: string, parametros?: string[], botonPayload?: string}}} opciones
 *   asunto/html: correo · plantilla: WhatsApp (obligatoria para escribirle primero a alguien)
 * @returns {'enviado'|'fallido'|'pendiente'} pendiente = canal sin configurar
 */
export async function notificar(canal, destinatario, tipo, mensaje, referenciaId = null, opciones = {}) {
  let estado = 'enviado';
  let motivoError = null;

  try {
    if (canal === 'correo') {
      estado = await enviarCorreo(destinatario, tipo, mensaje, opciones);
    } else if (canal === 'whatsapp') {
      estado = await enviarWhatsapp(destinatario, mensaje, opciones.plantilla);
    } else {
      throw new Error(`Canal desconocido: ${canal}`);
    }
  } catch (error) {
    console.error(`Error enviando notificación (${canal}):`, error.message);
    estado = 'fallido';
    // Se guarda el motivo para el monitor de correos (/admin/correos)
    motivoError = [error.code, error.responseCode, error.message].filter(Boolean).join(' · ').slice(0, 500);
  }
  if (estado === 'pendiente') motivoError = 'El canal no está configurado (faltan sus variables de entorno).';


  // Registramos SIEMPRE, incluso si falló, para poder auditar y reintentar
  const fila = {
    canal,
    destinatario,
    tipo,
    referencia_id: referenciaId,
    mensaje,
    estado,
    error: motivoError,
    asunto: canal === 'correo' ? opciones.asunto || ASUNTOS[tipo] || null : null,
  };
  // El HTML solo se guarda si falló (para reintentarlo igual); los enviados no lo guardan
  if (canal === 'correo' && estado !== 'enviado' && opciones.html) fila.html = opciones.html;
  const { error } = await supabaseAdmin.from('notificaciones').insert(fila);
  // Sin la migración 11m la columna html no existe: se registra sin ella
  if (error && fila.html && /html/.test(error.message || '')) {
    delete fila.html;
    await supabaseAdmin.from('notificaciones').insert(fila);
  }

  return estado;
}

/**
 * Reintenta un correo que falló (fila de `notificaciones`), con el mismo
 * destinatario, asunto y contenido. Actualiza ESA fila (no crea otra), así
 * deja de contar como fallido si sale bien.
 * Las alertas de vencimiento (documento_por_vencer) NO pasan por aquí: se
 * reenvían con enviarAlertas() para que quede su registro por documento.
 * @returns {Promise<{estado: string, error: string|null}>}
 */
export async function reintentarNotificacion(fila) {
  let estado;
  let motivoError = null;
  try {
    estado = await enviarCorreo(fila.destinatario, fila.tipo, fila.mensaje || '', {
      asunto: fila.asunto || undefined,
      html: fila.html || undefined,
    });
  } catch (error) {
    estado = 'fallido';
    motivoError = [error.code, error.responseCode, error.message].filter(Boolean).join(' · ').slice(0, 500);
  }
  if (estado === 'pendiente') motivoError = 'El canal no está configurado (faltan sus variables de entorno).';

  const cambios = {
    estado,
    error: motivoError,
    enviado_en: new Date().toISOString(),
    reintentos: (fila.reintentos || 0) + 1,
  };
  if (estado === 'enviado') cambios.html = null;
  let { error } = await supabaseAdmin.from('notificaciones').update(cambios).eq('id', fila.id);
  if (error && /reintentos|html/.test(error.message || '')) {
    // Sin la migración 11m
    ({ error } = await supabaseAdmin
      .from('notificaciones')
      .update({ estado, error: motivoError, enviado_en: cambios.enviado_en })
      .eq('id', fila.id));
  }
  if (error) console.error('No se pudo actualizar el registro del reintento:', error.message);
  return { estado, error: motivoError };
}

// ------------------------------------------------------------
// CORREO — despacha al proveedor configurado (EMAIL_PROVIDER)
// ------------------------------------------------------------
const ASUNTOS = {
  documento_por_vencer: 'Documento próximo a vencer',
  mantenimiento_preventivo: 'Mantenimiento preventivo programado',
  vehiculo_rechazado: 'Vehículo rechazado',
  vehiculo_aprobado: 'Vehículo aprobado',
  resumen_rechazados: 'Vehículos rechazados pendientes de corregir',
};

async function enviarCorreo(destinatario, tipo, mensaje, opciones = {}) {
  if (EMAIL_PROVIDER === 'graph') return enviarCorreoGraph(destinatario, tipo, mensaje, opciones);
  if (EMAIL_PROVIDER === 'gmail') return enviarCorreoGmail(destinatario, tipo, mensaje, opciones);
  return enviarCorreoResend(destinatario, tipo, mensaje, opciones);
}

// ------------------------------------------------------------
// CORREO — Gmail (SMTP con contraseña de aplicación)
// ------------------------------------------------------------
let transporteGmail = null;

async function enviarCorreoGmail(destinatario, tipo, mensaje, { asunto, html } = {}) {
  if (!GMAIL_USER || !GMAIL_APP_PASSWORD) {
    console.warn('Gmail no configurado (GMAIL_USER, GMAIL_APP_PASSWORD).');
    return 'pendiente';
  }
  if (!transporteGmail) {
    transporteGmail = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD },
    });
  }
  // Si Gmail rechaza, sendMail lanza el error y notificar() lo marca 'fallido'
  await transporteGmail.sendMail({
    from: { name: EMAIL_NOMBRE_REMITENTE, address: GMAIL_USER },
    to: destinatario,
    ...(EMAIL_REPLY_TO ? { replyTo: EMAIL_REPLY_TO } : {}),
    subject: asunto || ASUNTOS[tipo] || 'Notificación',
    text: mensaje,
    ...(html ? { html } : {}),
  });
  return 'enviado';
}

// ------------------------------------------------------------
// CORREO — Microsoft 365 vía Microsoft Graph (client credentials)
// ------------------------------------------------------------
// El token (con caché) lo da lib/microsoftGraph.js, compartido con el
// almacenamiento de archivos en SharePoint.

async function enviarCorreoGraph(destinatario, tipo, mensaje, { asunto, html } = {}) {
  if (!MS_TENANT_ID || !MS_CLIENT_ID || !MS_CLIENT_SECRET || !MS_SENDER) {
    console.warn('Microsoft Graph no configurado (MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET, MS_SENDER).');
    return 'pendiente';
  }

  const cuerpo = JSON.stringify({
    message: {
      subject: asunto || ASUNTOS[tipo] || 'Notificación',
      body: html ? { contentType: 'HTML', content: html } : { contentType: 'Text', content: mensaje },
      toRecipients: [{ emailAddress: { address: destinatario } }],
    },
    saveToSentItems: true,
  });

  // Un reintento si Microsoft pide esperar (429 / 503)
  for (let intento = 1; intento <= 2; intento++) {
    const token = await obtenerTokenGraph(credencialesCorreo());
    const resp = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(MS_SENDER)}/sendMail`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: cuerpo,
    });
    if (resp.status === 202) return 'enviado';

    const esperar = Number(resp.headers.get('retry-after')) || 5;
    if ((resp.status === 429 || resp.status === 503) && intento === 1) {
      await new Promise((r) => setTimeout(r, Math.min(esperar, 20) * 1000));
      continue;
    }
    const detalle = await resp.text().catch(() => '');
    throw new Error(`Microsoft Graph respondió ${resp.status}: ${detalle}`);
  }
}

// ------------------------------------------------------------
// CORREO — Resend (alternativa)
// ------------------------------------------------------------
async function enviarCorreoResend(destinatario, tipo, mensaje, { asunto, html } = {}) {
  if (!RESEND_API_KEY) {
    console.warn('RESEND_API_KEY no configurada, correo no enviado.');
    return 'pendiente';
  }

  const resp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: EMAIL_FROM,
      to: destinatario,
      subject: asunto || ASUNTOS[tipo] || 'Notificación',
      text: mensaje,
      ...(html ? { html } : {}),
    }),
  });

  // Antes no se revisaba la respuesta: si Resend rechazaba el correo
  // (ej: remitente de un dominio no verificado) quedaba como "enviado".
  if (!resp.ok) {
    const detalle = await resp.text().catch(() => '');
    throw new Error(`Resend respondió ${resp.status}: ${detalle}`);
  }
  return 'enviado';
}

// ------------------------------------------------------------
// WHATSAPP — API oficial de Meta (WhatsApp Business Cloud API)
// Requiere: WHATSAPP_API_TOKEN y WHATSAPP_PHONE_NUMBER_ID en el .env
// Guía para crearla: https://developers.facebook.com/docs/whatsapp/cloud-api/get-started
// ------------------------------------------------------------
async function enviarWhatsapp(telefono, mensaje, plantilla) {
  if (!whatsappConfigurado()) {
    console.warn('WhatsApp API no configurada todavía, mensaje no enviado.');
    return 'pendiente';
  }
  const numero = telefonoE164(telefono);
  if (!numero) throw new Error(`Teléfono inválido para WhatsApp: ${telefono}`);
  // Fuera de una conversación abierta (24 h) Meta solo deja enviar plantillas
  if (plantilla) return enviarPlantilla(numero, plantilla.nombre, plantilla.parametros || [], { botonPayload: plantilla.botonPayload });
  return enviarSalida(numero, { tipo: 'texto', texto: mensaje });
}
