// ============================================================
// lib/kilometraje.js — Actualiza el kilometraje actual de un vehículo
// y deja el registro de la lectura (lecturas_kilometraje).
// Fuentes: 'manual' (ficha, solo la primera vez), 'mantenimiento'
// (al registrar uno) y 'celuweb' (API de Celuweb, a diario).
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';

/**
 * @param {{id: string, kilometraje_actual?: number}} vehiculo
 * @returns {Promise<boolean>} true si cambió
 */
export async function registrarLecturaKm(vehiculo, kilometraje, fuente, registradoPor = null) {
  const anterior = Number(vehiculo.kilometraje_actual) || 0;
  const nuevo = Math.round(Number(kilometraje));
  if (!Number.isFinite(nuevo) || nuevo < 0 || nuevo === anterior) return false;

  const { error } = await supabaseAdmin
    .from('vehiculos')
    .update({ kilometraje_actual: nuevo, kilometraje_fuente: fuente, kilometraje_actualizado_en: new Date().toISOString() })
    .eq('id', vehiculo.id);
  if (error) throw error;

  await supabaseAdmin.from('lecturas_kilometraje').insert({
    vehiculo_id: vehiculo.id,
    kilometraje_anterior: anterior,
    kilometraje: nuevo,
    fuente,
    registrado_por: registradoPor,
  });
  return true;
}
