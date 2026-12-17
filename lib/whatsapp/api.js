// ============================================================
// lib/whatsapp/api.js — Cliente de WhatsApp Cloud API (Meta).
// Aquí solo vive "cómo hablar con Meta"; la conversación está en
// lib/whatsapp/bot.js.
//
// Variables (.env / Vercel):
//   WHATSAPP_API_TOKEN        token permanente (usuario del sistema de Meta)
//   WHATSAPP_PHONE_NUMBER_ID  id del número (no es el número de celular)
//   WHATSAPP_VERIFY_TOKEN     texto que se inventa, para verificar el webhook
//   WHATSAPP_APP_SECRET       App Secret: firma de cada mensaje que llega
//   WHATSAPP_GRAPH_VERSION    opcional, versión del API (por defecto v23.0)
//   WHATSAPP_PLANTILLA_IDIOMA opcional, idioma de las plantillas (por defecto es)
// Guía: https://developers.facebook.com/docs/whatsapp/cloud-api/get-started
// ============================================================

const version = () => process.env.WHATSAPP_GRAPH_VERSION || 'v23.0';
const token = () => process.env.WHATSAPP_API_TOKEN;
const numeroId = () => process.env.WHATSAPP_PHONE_NUMBER_ID;

/** ¿Están las variables para enviar mensajes? */
export function whatsappConfigurado() {
  return Boolean(token() && numeroId());
}

/**
 * Teléfono en formato E.164 (+57...). Los celulares de Colombia se
 * guardan en la base con 10 dígitos (3001234567): se les pone el +57.
 * @returns {string|null}
 */
export function telefonoE164(telefono) {
  const digitos = String(telefono ?? '').replace(/\D/g, '');
  if (/^3\d{9}$/.test(digitos)) return `+57${digitos}`;
  if (/^573\d{9}$/.test(digitos)) return `+${digitos}`;
  if (digitos.length >= 8 && digitos.length <= 15 && String(telefono).trim().startsWith('+')) return `+${digitos}`;
  return null;
}

/** Celular colombiano de 10 dígitos a partir de un +57..., o null si es de otro país. */
export function celularColombiano(telefono) {
  const digitos = String(telefono ?? '').replace(/\D/g, '');
  if (/^573\d{9}$/.test(digitos)) return digitos.slice(2);
  if (/^3\d{9}$/.test(digitos)) return digitos;
  return null;
}

async function llamar(ruta, cuerpo) {
  const resp = await fetch(`https://graph.facebook.com/${version()}/${ruta}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  if (!resp.ok) {
    const detalle = await resp.text().catch(() => '');
    throw new Error(`WhatsApp respondió ${resp.status}: ${detalle.slice(0, 400)}`);
  }
  return resp.json().catch(() => ({}));
}

const corto = (t, max) => (String(t ?? '').length > max ? `${String(t).slice(0, max - 1)}…` : String(t ?? ''));

/**
 * Traduce una salida del bot al formato de Meta.
 * @param {{tipo:'texto', texto:string} | {tipo:'botones', texto:string, botones:{id:string,titulo:string}[]}} salida
 */
export function cuerpoMensaje(telefono, salida) {
  const to = String(telefono).replace(/\D/g, '');
  if (salida.tipo === 'botones') {
    return {
      messaging_product: 'whatsapp',
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: corto(salida.texto, 1024) },
        action: {
          buttons: salida.botones.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: corto(b.titulo, 20) } })),
        },
      },
    };
  }
  return { messaging_product: 'whatsapp', to, type: 'text', text: { body: corto(salida.texto, 4096), preview_url: true } };
}

/** Envía una salida del bot (texto o botones). Sin configurar, solo la deja en el log. */
export async function enviarSalida(telefono, salida) {
  if (!whatsappConfigurado()) {
    console.warn('WhatsApp sin configurar; mensaje no enviado:', salida.texto?.slice(0, 80));
    return 'pendiente';
  }
  await llamar(`${numeroId()}/messages`, cuerpoMensaje(telefono, salida));
  return 'enviado';
}

/**
 * Envía una PLANTILLA aprobada por Meta. Es la única forma de escribirle
 * primero a alguien (o 24 h después de su último mensaje): las alertas
 * del cron usan esto.
 * @param {string} telefono
 * @param {string} nombre - nombre de la plantilla en Meta
 * @param {string[]} parametros - {{1}}, {{2}}... del cuerpo, en orden
 * @param {{botonPayload?: string}} opciones - payload del botón de respuesta rápida
 */
export async function enviarPlantilla(telefono, nombre, parametros = [], opciones = {}) {
  if (!whatsappConfigurado()) return 'pendiente';
  const componentes = [];
  if (parametros.length) {
    componentes.push({
      type: 'body',
      parameters: parametros.map((p) => ({ type: 'text', text: corto(String(p ?? '').replace(/\s+/g, ' ').trim() || '-', 200) })),
    });
  }
  if (opciones.botonPayload) {
    componentes.push({ type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: opciones.botonPayload }] });
  }
  await llamar(`${numeroId()}/messages`, {
    messaging_product: 'whatsapp',
    to: String(telefono).replace(/\D/g, ''),
    type: 'template',
    template: {
      name: nombre,
      language: { code: process.env.WHATSAPP_PLANTILLA_IDIOMA || 'es' },
      components: componentes,
    },
  });
  return 'enviado';
}

/** Marca el mensaje como leído (los dos chulitos azules). Si falla, no importa. */
export async function marcarLeido(mensajeId) {
  if (!whatsappConfigurado() || !mensajeId) return;
  try {
    await llamar(`${numeroId()}/messages`, { messaging_product: 'whatsapp', status: 'read', message_id: mensajeId });
  } catch {
    /* no bloquea */
  }
}

/**
 * Descarga un archivo que la persona mandó (foto o PDF). Meta entrega un
 * media_id: primero se pide la URL temporal y luego se baja con el token.
 * @returns {Promise<{buffer: Buffer, mime: string}>}
 */
export async function descargarMedia(mediaId) {
  const respUrl = await fetch(`https://graph.facebook.com/${version()}/${mediaId}`, {
    headers: { Authorization: `Bearer ${token()}` },
  });
  if (!respUrl.ok) throw new Error(`No se pudo ubicar el archivo en WhatsApp (${respUrl.status}).`);
  const { url, mime_type: mime } = await respUrl.json();
  const respArchivo = await fetch(url, { headers: { Authorization: `Bearer ${token()}` } });
  if (!respArchivo.ok) throw new Error(`No se pudo descargar el archivo de WhatsApp (${respArchivo.status}).`);
  return { buffer: Buffer.from(await respArchivo.arrayBuffer()), mime: mime || respArchivo.headers.get('content-type') || '' };
}

/**
 * Traduce el webhook de Meta a mensajes simples para el bot. Ignora los
 * avisos de estado (entregado, leído) que llegan por el mismo webhook.
 * @returns {{telefono:string, nombrePerfil?:string, mensaje:{id:string, tipo:string, texto?:string, botonId?:string, mediaId?:string, mime?:string, nombre?:string}}[]}
 */
export function extraerMensajes(body) {
  const salida = [];
  for (const entrada of body?.entry || []) {
    for (const cambio of entrada?.changes || []) {
      const valor = cambio?.value;
      const perfiles = Object.fromEntries((valor?.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
      for (const m of valor?.messages || []) {
        const telefono = `+${m.from}`;
        const base = { id: m.id };
        let mensaje;
        if (m.type === 'text') mensaje = { ...base, tipo: 'texto', texto: m.text?.body || '' };
        else if (m.type === 'interactive') {
          const r = m.interactive?.button_reply || m.interactive?.list_reply || {};
          mensaje = { ...base, tipo: 'boton', botonId: r.id, texto: r.title || '' };
        } else if (m.type === 'button') {
          mensaje = { ...base, tipo: 'boton', botonId: m.button?.payload, texto: m.button?.text || '' };
        } else if (m.type === 'image') {
          mensaje = { ...base, tipo: 'imagen', mediaId: m.image?.id, mime: m.image?.mime_type, texto: m.image?.caption || '' };
        } else if (m.type === 'document') {
          mensaje = {
            ...base,
            tipo: 'documento',
            mediaId: m.document?.id,
            mime: m.document?.mime_type,
            nombre: m.document?.filename,
            texto: m.document?.caption || '',
          };
        } else mensaje = { ...base, tipo: 'otro' };
        salida.push({ telefono, nombrePerfil: perfiles[m.from], mensaje });
      }
    }
  }
  return salida;
}
