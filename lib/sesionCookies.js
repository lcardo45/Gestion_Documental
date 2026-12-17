// ============================================================
// lib/sesionCookies.js — Cookies de sesión y renovación del token.
//
// Supabase entrega un access_token que vence en ~1 hora y un
// refresh_token para pedir uno nuevo. La sesión de la plataforma dura
// 4 horas, así que guardamos:
//   sesion_token    -> access_token (lo que validan las APIs)
//   sesion_refresh  -> refresh_token (para renovar el access_token)
//   sesion_expira   -> hasta cuándo vale la sesión (epoch ms); pasado
//                      ese momento NO se renueva y toca iniciar sesión.
// Las tres son httpOnly. proxy.js renueva el token antes de que
// venza. Este archivo no importa nada de Node: también corre en el
// proxy.
// ============================================================

export const COOKIE_TOKEN = 'sesion_token';
export const COOKIE_REFRESH = 'sesion_refresh';
export const COOKIE_EXPIRA = 'sesion_expira';
export const DURACION_SESION_SEGUNDOS = 60 * 60 * 4; // 4 horas

function opcionesCookie(expiraMs) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: new Date(expiraMs),
  };
}

/** Escribe las 3 cookies de sesión en una NextResponse. */
export function escribirCookiesSesion(respuesta, { accessToken, refreshToken, expiraMs }) {
  const opciones = opcionesCookie(expiraMs);
  respuesta.cookies.set(COOKIE_TOKEN, accessToken, opciones);
  respuesta.cookies.set(COOKIE_REFRESH, refreshToken, opciones);
  respuesta.cookies.set(COOKIE_EXPIRA, String(expiraMs), opciones);
}

export function borrarCookiesSesion(respuesta) {
  [COOKIE_TOKEN, COOKIE_REFRESH, COOKIE_EXPIRA].forEach((n) => respuesta.cookies.delete(n));
}

/** Segundos que le quedan a un JWT (negativo si ya venció; null si no se puede leer). */
export function segundosRestantesToken(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(payload));
    return exp - Math.floor(Date.now() / 1000);
  } catch {
    return null;
  }
}

/** Pide un access_token nuevo a Supabase con el refresh_token. */
export async function renovarToken(refreshToken) {
  const resp = await fetch(`${process.env.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  if (!resp.ok) return null;
  const data = await resp.json().catch(() => null);
  if (!data?.access_token || !data?.refresh_token) return null;
  return { accessToken: data.access_token, refreshToken: data.refresh_token };
}
