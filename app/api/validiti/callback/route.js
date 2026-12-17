// ============================================================
// API: /api/validiti/callback?token=...
// POST -> Validiti avisa que terminó una consulta (webhook de la V2).
//
// Es pública (la llama Validiti), así que NO se confía en el cuerpo:
//   1. Si está VALIDITI_WEBHOOK_SECRET, se exige la firma
//      X-Validiti-Signature: t=<unix>,v1=<HMAC-SHA256(t + "." + cuerpo)>
//      con no más de 5 minutos de diferencia.
//   2. Si está VALIDITI_CALLBACK_TOKEN, la URL debe traer ese token
//      (se registra con Validiti: https://<dominio>/api/validiti/callback?token=...).
//   3. Solo se acepta un consulta_id que nosotros creamos.
//   4. El resultado se vuelve a pedir a la API de Validiti (con nuestras
//      credenciales) y se usa ESE: el aviso de la V2 no trae el detalle.
// Responde rápido (Validiti espera 2xx en < 30 s) y es idempotente: el
// mismo aviso puede llegar más de una vez.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { sondearConsulta } from '@/lib/validiti';
import { createHmac, timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const TOLERANCIA_FIRMA_SEGUNDOS = 5 * 60;

function igualesSeguro(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && timingSafeEqual(x, y);
}

// Debe estar configurada al menos una de las dos protecciones (firma o
// token); si no hay ninguna se rechaza todo (antes se aceptaba cualquiera).
function hayProteccion() {
  return Boolean(process.env.VALIDITI_WEBHOOK_SECRET || process.env.VALIDITI_CALLBACK_TOKEN);
}

function tokenValido(recibido) {
  const esperado = process.env.VALIDITI_CALLBACK_TOKEN;
  if (!esperado) return true;
  return igualesSeguro(recibido, esperado);
}

function firmaValida(encabezado, cuerpoCrudo) {
  const secreto = process.env.VALIDITI_WEBHOOK_SECRET;
  if (!secreto) return true;
  const partes = Object.fromEntries(
    String(encabezado || '')
      .split(',')
      .map((p) => p.trim().split('='))
      .filter((p) => p.length === 2)
  );
  const t = Number(partes.t);
  if (!Number.isInteger(t) || !partes.v1) return false;
  if (Math.abs(Date.now() / 1000 - t) > TOLERANCIA_FIRMA_SEGUNDOS) return false;
  const esperada = createHmac('sha256', secreto).update(`${partes.t}.${cuerpoCrudo}`, 'utf8').digest('hex');
  return igualesSeguro(partes.v1.toLowerCase(), esperada);
}

export async function POST(request) {
  if (!hayProteccion()) {
    console.error('Callback de Validiti rechazado: falta VALIDITI_WEBHOOK_SECRET o VALIDITI_CALLBACK_TOKEN.');
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
  }
  if (!tokenValido(new URL(request.url).searchParams.get('token'))) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
  }

  const cuerpoCrudo = await request.text();
  if (!firmaValida(request.headers.get('x-validiti-signature'), cuerpoCrudo)) {
    return NextResponse.json({ error: 'Firma inválida.' }, { status: 401 });
  }

  let body = {};
  try {
    body = JSON.parse(cuerpoCrudo || '{}');
  } catch {
    return NextResponse.json({ error: 'Cuerpo inválido.' }, { status: 400 });
  }
  const consultaId = Number(body.consulta_id);
  if (!Number.isInteger(consultaId) || consultaId <= 0) {
    // Avisos de la V1 (verification_id) u otros: no hay nada que hacer
    return NextResponse.json({ ok: true, ignorado: true });
  }

  const { data } = await supabaseAdmin
    .from('consultas_validiti')
    .select('id')
    .eq('verification_id', consultaId)
    .limit(1);
  // No es nuestra: se responde 200 para que Validiti no reintente
  if (!data?.length) return NextResponse.json({ ok: true, ignorado: true });

  try {
    const estado = await sondearConsulta(consultaId);
    return NextResponse.json({ ok: true, estado });
  } catch (err) {
    console.error('Error en el webhook de Validiti:', err);
    // 500 -> Validiti reintenta; el polling de las pantallas también lo recupera
    return NextResponse.json({ error: 'No se pudo procesar el resultado.' }, { status: 500 });
  }
}
