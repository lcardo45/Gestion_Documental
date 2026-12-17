// ============================================================
// lib/secretos.js — Comparación segura de llaves y firmas.
//
// Reglas para TODAS las APIs que llaman máquinas (crons, webhooks,
// automatizaciones):
//   - Si la llave no está configurada, se RECHAZA (antes algunas
//     dejaban pasar a cualquiera cuando faltaba la variable).
//   - Comparación en tiempo constante (no revela cuántos caracteres
//     acertó quien está probando).
// ============================================================
import { createHmac, timingSafeEqual } from 'crypto';

/** a === b sin filtrar información por el tiempo de respuesta. */
export function igualSeguro(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** ¿Trae "Authorization: Bearer <process.env[nombreVariable]>"? Falso si la variable no existe. */
export function bearerValido(request, nombreVariable) {
  const esperado = process.env[nombreVariable];
  if (!esperado) return false;
  const recibido = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return igualSeguro(recibido, esperado);
}

/** ¿El header trae exactamente process.env[nombreVariable]? Falso si la variable no existe. */
export function llaveValida(valorRecibido, nombreVariable) {
  const esperado = process.env[nombreVariable];
  if (!esperado) return false;
  return igualSeguro(String(valorRecibido || ''), esperado);
}

/**
 * Firma de Meta (WhatsApp): X-Hub-Signature-256 = "sha256=<hmac del cuerpo
 * crudo con el App Secret>". Falso si WHATSAPP_APP_SECRET no existe.
 */
export function firmaMetaValida(encabezado, cuerpoCrudo) {
  const secreto = process.env.WHATSAPP_APP_SECRET;
  if (!secreto || !encabezado) return false;
  const esperada = 'sha256=' + createHmac('sha256', secreto).update(cuerpoCrudo, 'utf8').digest('hex');
  return igualSeguro(String(encabezado).toLowerCase(), esperada);
}
