// ============================================================
// API: /api/auth/logout
// POST -> invalida la sesión en Supabase Auth y borra las cookies.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { COOKIE_TOKEN, borrarCookiesSesion } from '@/lib/sesionCookies';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const token = request.cookies.get(COOKIE_TOKEN)?.value;
  if (token) {
    // Le avisamos a Supabase que este token ya no debe usarse más
    await supabaseAdmin.auth.admin.signOut(token).catch(() => {});
  }

  const respuesta = NextResponse.json({ ok: true });
  borrarCookiesSesion(respuesta);
  return respuesta;
}
