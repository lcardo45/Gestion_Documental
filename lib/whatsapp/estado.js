// ============================================================
// lib/whatsapp/estado.js — Dónde queda cada conversación del bot
// (tabla conversaciones_whatsapp) y el procesamiento de un mensaje:
//
//   1. Mensaje repetido (Meta reintenta si tardamos): se ignora
//      (tabla whatsapp_mensajes, migración 2026_12e).
//   2. Se "toma el turno" de ese teléfono: si llegan dos mensajes casi
//      juntos (frente y reverso), el segundo espera a que termine el
//      primero, así no se pisan.
//   3. El bot responde (lib/whatsapp/bot.js), se guarda la conversación
//      y se envían las respuestas.
// ============================================================
import { supabaseAdmin } from '../supabaseAdmin';
import { responder } from './bot';
import { crearAcciones } from './acciones';
import { enviarSalida, marcarLeido } from './api';

const TURNO_SEGUNDOS = 90;
const ESPERA_MS = 1500;
const MAX_ESPERAS = 30;

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** true si el mensaje es nuevo; false si ya se había recibido. */
async function primeraVez(mensajeId) {
  if (!mensajeId) return true;
  const { error } = await supabaseAdmin.from('whatsapp_mensajes').insert({ id: mensajeId });
  if (!error) return true;
  if (error.code === '23505') return false;
  // Sin la migración 2026_12e no se puede deduplicar: se procesa igual
  console.warn('whatsapp_mensajes:', error.message);
  return true;
}

async function tomarTurno(telefono) {
  await supabaseAdmin.from('conversaciones_whatsapp').upsert({ telefono }, { onConflict: 'telefono', ignoreDuplicates: true });
  for (let i = 0; i < MAX_ESPERAS; i++) {
    const ahora = new Date();
    const { data, error } = await supabaseAdmin
      .from('conversaciones_whatsapp')
      .update({ ocupado_hasta: new Date(ahora.getTime() + TURNO_SEGUNDOS * 1000).toISOString() })
      .eq('telefono', telefono)
      .or(`ocupado_hasta.is.null,ocupado_hasta.lt.${ahora.toISOString()}`)
      .select('*');
    if (error) throw new Error(`conversaciones_whatsapp: ${error.message}`);
    if (data?.length) return data[0];
    await dormir(ESPERA_MS);
  }
  throw new Error(`El turno de ${telefono} sigue ocupado.`);
}

async function guardar(conv) {
  const { error } = await supabaseAdmin
    .from('conversaciones_whatsapp')
    .update({
      paso: conv.paso,
      datos: conv.datos || {},
      sin_alertas: Boolean(conv.sin_alertas),
      actualizado_en: new Date().toISOString(),
      ocupado_hasta: null,
    })
    .eq('telefono', conv.telefono);
  if (error) throw new Error(`No se pudo guardar la conversación: ${error.message}`);
}

async function soltarTurno(telefono) {
  await supabaseAdmin.from('conversaciones_whatsapp').update({ ocupado_hasta: null }).eq('telefono', telefono);
}

/** Procesa un mensaje que llegó por el webhook. Nunca lanza error. */
export async function procesarMensaje({ telefono, mensaje }) {
  try {
    if (!(await primeraVez(mensaje.id))) return;
    await marcarLeido(mensaje.id);
    const actual = await tomarTurno(telefono);
    let resultado;
    try {
      resultado = await responder(actual, mensaje, crearAcciones());
      await guardar({ ...resultado.conversacion, telefono });
    } catch (err) {
      await soltarTurno(telefono);
      throw err;
    }
    for (const salida of resultado.salidas) await enviarSalida(telefono, salida);
  } catch (err) {
    console.error('WhatsApp: error procesando mensaje:', err);
    try {
      await enviarSalida(telefono, {
        tipo: 'texto',
        texto: 'Tuvimos un problema procesando tu mensaje. 😓 Intenta de nuevo en unos minutos o escribe *MENU*.',
      });
    } catch {
      /* nada más que hacer */
    }
  }
}
