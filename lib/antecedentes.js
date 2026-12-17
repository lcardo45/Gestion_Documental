// ============================================================
// lib/antecedentes.js — Quién ve los antecedentes (Validiti).
//
// Los antecedentes (judiciales, Procuraduría, Contraloría, Policía...)
// son datos SENSIBLES (Ley 1581). Solo los ven:
//   - administradores
//   - Servicios ADM (perfiles.servicios_adm = 'principal' o 'respaldo')
// Los demás roles ven solo el semáforo (validiti_resultado: cumple / no
// cumple / con alertas), que necesita el flujo de Control de operaciones,
// pero NO el detalle (validiti_detalle) ni el PDF (validiti_pdf_ruta).
// ============================================================

const CAMPOS_SENSIBLES = ['validiti_detalle', 'validiti_pdf_ruta'];

export function puedeVerAntecedentes(perfil) {
  return perfil?.rol === 'admin' || ['principal', 'respaldo'].includes(perfil?.servicios_adm);
}

/**
 * Devuelve la respuesta sin el detalle de antecedentes si el usuario no
 * puede verlo. Recorre objetos y listas anidados (vehículo -> propietario...).
 */
export function ocultarAntecedentes(valor, perfil) {
  if (puedeVerAntecedentes(perfil)) return valor;
  return limpiar(valor);
}

function limpiar(valor) {
  if (Array.isArray(valor)) return valor.map(limpiar);
  if (!valor || typeof valor !== 'object' || valor instanceof Date) return valor;
  const copia = {};
  for (const [clave, v] of Object.entries(valor)) {
    if (CAMPOS_SENSIBLES.includes(clave)) continue;
    copia[clave] = limpiar(v);
  }
  return copia;
}
