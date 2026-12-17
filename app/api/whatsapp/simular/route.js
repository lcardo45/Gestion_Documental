// ============================================================
// API: /api/whatsapp/simular   (solo admin)
// POST { conversacion, mensaje } -> { conversacion, salidas }
// Corre el bot de WhatsApp con acciones de ENSAYO (lib/whatsapp/ensayo.js):
// no envía nada por WhatsApp ni guarda nada en la base. La conversación
// vive en el navegador (la página /admin/whatsapp la manda cada vez).
// ============================================================
import { requerirSesion } from '@/lib/auth';
import { responder } from '@/lib/whatsapp/bot';
import { crearAccionesEnsayo } from '@/lib/whatsapp/ensayo';
import { leerClausula } from '@/lib/clausulaDatos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const { error: errorSesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;
  try {
    const body = await request.json().catch(() => ({}));
    const conversacion = { paso: 'inicio', datos: {}, ...(body.conversacion || {}), telefono: '+573000000000' };
    const m = body.mensaje || {};
    const mensaje = {
      tipo: ['texto', 'boton', 'imagen', 'documento'].includes(m.tipo) ? m.tipo : 'texto',
      texto: String(m.texto ?? '').slice(0, 1000),
      botonId: m.botonId ? String(m.botonId).slice(0, 60) : undefined,
      mediaId: m.tipo === 'imagen' || m.tipo === 'documento' ? 'simulado' : undefined,
      mime: m.tipo === 'documento' ? 'application/pdf' : m.tipo === 'imagen' ? 'image/jpeg' : undefined,
    };
    const resultado = await responder(conversacion, mensaje, crearAccionesEnsayo({ clausula: leerClausula }));
    return NextResponse.json({
      conversacion: { ...resultado.conversacion, actualizado_en: new Date().toISOString() },
      salidas: resultado.salidas,
    });
  } catch (err) {
    console.error('Error en /api/whatsapp/simular:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
