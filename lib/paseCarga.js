// ============================================================
// lib/paseCarga.js — "Pase de carga" para subir documentos SIN sesión.
//
// Las páginas públicas (/registro y /actualizar-documentos) suben
// documentos sin cuenta. Antes /api/documentos/upload aceptaba cualquier
// id: cualquiera podía pegarle archivos a cualquier vehículo o persona.
// Ahora el servidor entrega un pase firmado (HMAC) cuando la persona
// demuestra que es la del vehículo:
//   - /api/publico/buscar-flota: cédula + placa coinciden.
//   - POST /api/vehiculos (registro público): acaba de crear el vehículo.
// El pase solo sirve para esos ids y vence en 2 horas.
//
// Llave: PASE_CARGA_SECRET o, si no está, una derivada de la llave de
// servicio de Supabase (nunca sale del servidor).
// ============================================================
import { createHmac, timingSafeEqual } from 'crypto';

const DURACION_MS = 2 * 60 * 60 * 1000;

function llave() {
  const base = process.env.PASE_CARGA_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base) throw new Error('Falta la llave para firmar los pases de carga.');
  return createHmac('sha256', base).update('pase-carga-documentos').digest();
}

function firmar(texto) {
  return createHmac('sha256', llave()).update(texto).digest('base64url');
}

/** Crea un pase para esos ids (vehículo, propietario, conductor). */
export function crearPaseCarga(ids) {
  const datos = { ids: [...new Set(ids.filter(Boolean).map(String))], exp: Date.now() + DURACION_MS };
  const cuerpo = Buffer.from(JSON.stringify(datos)).toString('base64url');
  return `${cuerpo}.${firmar(cuerpo)}`;
}

/** ¿El pase es válido, no ha vencido e incluye ese id? */
export function paseIncluye(pase, id) {
  if (!pase || !id || typeof pase !== 'string') return false;
  const [cuerpo, firma] = pase.split('.');
  if (!cuerpo || !firma) return false;
  const esperada = Buffer.from(firmar(cuerpo));
  const recibida = Buffer.from(firma);
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return false;
  try {
    const datos = JSON.parse(Buffer.from(cuerpo, 'base64url').toString());
    return datos.exp > Date.now() && Array.isArray(datos.ids) && datos.ids.includes(String(id));
  } catch {
    return false;
  }
}
