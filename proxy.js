// ============================================================
// proxy.js — Mantiene viva la sesión durante sus 4 horas.
// (En Next 16 el antiguo middleware.js se llama proxy.js.)
//
// El access_token de Supabase vence en ~1 hora. Antes de que venza,
// aquí lo cambiamos por uno nuevo usando el refresh_token, y se lo
// pasamos tanto al navegador (cookie nueva) como a la página o API
// que se está pidiendo en ese mismo momento.
// No bloquea nada: la protección real sigue en el layout protegido
// y en requerirSesion() de cada API.
// ============================================================
import { NextResponse } from 'next/server';
import {
  COOKIE_TOKEN,
  COOKIE_REFRESH,
  COOKIE_EXPIRA,
  escribirCookiesSesion,
  borrarCookiesSesion,
  segundosRestantesToken,
  renovarToken,
} from './lib/sesionCookies';

const MARGEN_SEGUNDOS = 120; // renovamos si le quedan menos de 2 minutos

export async function proxy(request) {
  const token = request.cookies.get(COOKIE_TOKEN)?.value;
  const refresh = request.cookies.get(COOKIE_REFRESH)?.value;
  const expira = Number(request.cookies.get(COOKIE_EXPIRA)?.value) || 0;
  if (!token || !refresh) return NextResponse.next();

  const restantes = segundosRestantesToken(token);
  if (restantes !== null && restantes > MARGEN_SEGUNDOS) return NextResponse.next();

  // La sesión de 4 horas terminó: no se renueva
  if (Date.now() >= expira) {
    const respuesta = NextResponse.next();
    borrarCookiesSesion(respuesta);
    return respuesta;
  }

  const nuevo = await renovarToken(refresh);
  if (!nuevo) {
    const respuesta = NextResponse.next();
    borrarCookiesSesion(respuesta);
    return respuesta;
  }

  // Pasamos el token nuevo a la petición actual...
  request.cookies.set(COOKIE_TOKEN, nuevo.accessToken);
  request.cookies.set(COOKIE_REFRESH, nuevo.refreshToken);
  const respuesta = NextResponse.next({ request: { headers: request.headers } });
  // ...y al navegador, conservando el fin de sesión original
  escribirCookiesSesion(respuesta, { ...nuevo, expiraMs: expira });
  return respuesta;
}

export const config = {
  // Todo menos archivos estáticos de Next
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
