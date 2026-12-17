// ============================================================
// lib/ambientes.js — Ambiente de operación del vehículo.
// Lista cerrada (se elige, no se escribe) para que la gráfica
// "Por ambiente" del dashboard no tenga variantes de un mismo valor.
// Sirve en el navegador y en las APIs.
// ============================================================

export const AMBIENTES = ['Seco', 'Refrigerado', 'Congelado'];

/** "refrigerado " -> "Refrigerado"; null si no está en la lista */
export function ambienteOficial(valor) {
  const s = String(valor ?? '').trim().toLowerCase();
  return AMBIENTES.find((a) => a.toLowerCase() === s) || null;
}
