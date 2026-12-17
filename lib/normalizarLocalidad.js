// Normaliza nombres de localidad/ciudad para comparar los de ControlT con
// los del archivo de localidades: sin tildes, mayúsculas, espacios simples.
// Lo usan scripts/generar-localidades.mjs y lib/localidades.js.
export function normalizarLocalidad(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}
