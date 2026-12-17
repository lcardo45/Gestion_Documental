// ============================================================
// API: /api/whatsapp/webhook
// El único endpoint que se configura en Meta for Developers
// (WhatsApp > Configuración > Webhook, campo "messages").
//
// GET  -> Meta lo llama UNA VEZ al guardar la configuración: si el
//         verify_token coincide, le devolvemos su "challenge".
// POST -> Meta lo llama por cada mensaje. Se verifica la firma
//         (X-Hub-Signature-256 con el App Secret), se responde 200 de
//         inmediato y el mensaje se procesa justo después (after), porque
//         si Meta no recibe respuesta rápido reintenta el mismo mensaje.
// La conversación está en lib/whatsapp/bot.js.
// ============================================================
import { after, NextResponse } from 'next/server';
import { llaveValida, firmaMetaValida } from '@/lib/secretos';
import { extraerMensajes } from '@/lib/whatsapp/api';
import { procesarMensaje } from '@/lib/whatsapp/estado';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const modo = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');

  if (modo === 'subscribe' && llaveValida(token, 'WHATSAPP_VERIFY_TOKEN')) {
    return new Response(challenge, { status: 200 });
  }
  return NextResponse.json({ error: 'Verificación fallida' }, { status: 403 });
}

export async function POST(request) {
  // Solo mensajes firmados por Meta: sin esto cualquiera podría inventar
  // mensajes "de" cualquier teléfono.
  const cuerpoCrudo = await request.text();
  if (!firmaMetaValida(request.headers.get('x-hub-signature-256'), cuerpoCrudo)) {
    return NextResponse.json({ error: 'Firma inválida' }, { status: 401 });
  }
  let body;
  try {
    body = JSON.parse(cuerpoCrudo || '{}');
  } catch {
    return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 });
  }

  const mensajes = extraerMensajes(body);
  if (mensajes.length) {
    after(async () => {
      for (const m of mensajes) await procesarMensaje(m);
    });
  }
  return NextResponse.json({ ok: true });
}
