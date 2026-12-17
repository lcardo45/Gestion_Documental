// ============================================================
// lib/limiteIntentos.js — Límite de intentos por IP.
//
// Frena a quien prueba cédulas, placas o contraseñas en masa, o
// satura la subida pública de documentos. Vercel corre muchas copias
// de la app a la vez, así que el conteo vive en Supabase (función
// registrar_intento, migración 2026_11n). La IP se guarda cifrada
// (SHA-256 con sal), nunca en claro.
//
// Si la migración no se ha corrido, NO bloquea (deja pasar y avisa en
// el log), para no tumbar el registro público.
// ============================================================
import { createHash } from 'crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from './supabaseAdmin';

export function ipDe(request) {
  const reenviada = request.headers.get('x-forwarded-for') || '';
  return reenviada.split(',')[0].trim() || request.headers.get('x-real-ip') || 'desconocida';
}

// Sal propia (LIMITE_INTENTOS_SAL). Mientras no esté configurada se usa la
// llave de Supabase, como antes, para no tumbar nada; al configurarla los
// conteos en curso se reinician (las ventanas son de minutos, no importa).
let avisoSinSal = false;
function sal() {
  if (process.env.LIMITE_INTENTOS_SAL) return process.env.LIMITE_INTENTOS_SAL;
  if (!avisoSinSal) {
    avisoSinSal = true;
    console.warn('Falta LIMITE_INTENTOS_SAL: el límite de intentos usa la llave de Supabase como sal.');
  }
  return process.env.SUPABASE_SERVICE_ROLE_KEY || 'sal';
}

function huella(texto) {
  return createHash('sha256').update(`${sal()}:${texto}`).digest('hex').slice(0, 32);
}

/**
 * Cuenta un intento y dice si se pasó del límite.
 * @returns {Promise<boolean>} true = bloqueado
 */
export async function excedeLimite(clave, maximo, minutos) {
  const { data, error } = await supabaseAdmin.rpc('registrar_intento', {
    p_clave: huella(clave),
    p_ventana_min: minutos,
  });
  if (error) {
    console.warn('Límite de intentos sin migración 2026_11n (no se bloquea):', error.message);
    return false;
  }
  return Number(data) > maximo;
}

/**
 * Para usar al inicio de una API pública:
 *   const bloqueo = await limitarPorIp(request, 'login', 10, 15);
 *   if (bloqueo) return bloqueo;
 * @returns {Promise<NextResponse|null>} respuesta 429 o null si puede seguir
 */
export async function limitarPorIp(request, accion, maximo, minutos) {
  if (await excedeLimite(`${accion}:${ipDe(request)}`, maximo, minutos)) {
    return NextResponse.json(
      { error: `Demasiados intentos. Espera ${minutos} minutos e intenta de nuevo.` },
      { status: 429, headers: { 'Retry-After': String(minutos * 60) } }
    );
  }
  return null;
}
