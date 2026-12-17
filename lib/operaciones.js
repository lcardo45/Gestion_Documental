// ============================================================
// lib/operaciones.js — Reglas de una operación (fila de `negocios`):
// nombre del negocio + ciudad + área (ej. T2). Se usa en las APIs de
// /api/negocios. La ciudad debe ser de la lista oficial (lib/ciudades.js)
// para que el filtro por regional no la vea como otra ciudad.
// ============================================================
import { ciudadOficial } from './ciudades';

const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Clave para detectar duplicados: nombre + ciudad + área, sin tildes ni mayúsculas */
export function claveOperacion(n) {
  return [n.nombre, n.ciudad, n.area || ''].map(sinTildes).join('|');
}

/**
 * Valida y limpia { nombre, ciudad, area, direccion }.
 * @param {object} opciones.ciudadAnterior  al editar, se acepta la ciudad
 *        que ya tenía aunque no esté en la lista (datos viejos).
 * @returns {{ error: string } | { datos: object }}
 */
export function validarOperacion(o, { ciudadAnterior = null } = {}) {
  const nombre = String(o.nombre ?? '').trim().replace(/\s{2,}/g, ' ').slice(0, 80);
  const area = String(o.area ?? '').trim().toUpperCase().slice(0, 20);
  const direccion = String(o.direccion ?? '').trim().slice(0, 150) || null;
  const ciudadTexto = String(o.ciudad ?? '').trim();
  const ciudad = ciudadOficial(ciudadTexto) || (ciudadAnterior && ciudadTexto === ciudadAnterior ? ciudadAnterior : null);

  if (nombre.length < 2) return { error: 'Escribe el nombre del negocio.' };
  if (!ciudad) return { error: 'Selecciona la ciudad de la lista.' };
  if (!area) return { error: `Escribe el área de "${nombre}" (ej. T2).` };
  return { datos: { nombre, ciudad, area, direccion } };
}
