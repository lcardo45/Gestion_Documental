// ============================================================
// lib/formatosDocumento.js — Qué archivos se aceptan por tipo de documento.
// Sirve en el navegador (atributo accept del selector) y en el servidor
// (/api/documentos/upload), sin dependencias de servidor.
//
// Por defecto: PDF o imágenes. Algunos documentos se llenan en Excel
// (ej. la "Inspección física del vehículo"): esos aceptan además .xlsx y
// .xls. Nunca .xlsm (lleva macros), ni SVG/HTML (pueden ejecutar código).
// Para habilitar Excel en otro documento, agrega su nombre a TIPOS_CON_EXCEL.
// ============================================================

const TIPOS_CON_EXCEL = ['inspeccion fisica del vehiculo'];

const EXT_BASE = 'pdf|jpe?g|png|webp|heic|heif|gif|bmp|tiff?';
const EXT_EXCEL = 'xlsx|xls';
const MIME_BASE = 'application/pdf|image/(?:jpeg|png|webp|heic|heif|gif|bmp|tiff)';
const MIME_EXCEL = 'application/vnd\\.openxmlformats-officedocument\\.spreadsheetml\\.sheet|application/vnd\\.ms-excel';

const normalizar = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();

/** ¿Este tipo de documento acepta Excel? (recibe el tipo o su nombre) */
export function aceptaExcel(tipo) {
  const nombre = typeof tipo === 'string' ? tipo : tipo?.nombre;
  return TIPOS_CON_EXCEL.includes(normalizar(nombre));
}

/** ¿El nombre del archivo tiene una extensión permitida para este tipo? */
export function extensionPermitida(nombreArchivo, tipo) {
  const ext = aceptaExcel(tipo) ? `${EXT_BASE}|${EXT_EXCEL}` : EXT_BASE;
  return new RegExp(`\\.(${ext})$`, 'i').test(String(nombreArchivo || ''));
}

/** ¿El tipo MIME que reporta el navegador es permitido para este tipo? */
export function mimePermitido(mime, tipo) {
  const permitidos = aceptaExcel(tipo) ? `${MIME_BASE}|${MIME_EXCEL}` : MIME_BASE;
  return new RegExp(`^(?:${permitidos})$`, 'i').test(String(mime || ''));
}

export function esExcel(nombreArchivo) {
  return new RegExp(`\\.(${EXT_EXCEL})$`, 'i').test(String(nombreArchivo || ''));
}

/** Valor del atributo accept del <input type="file"> para este tipo. */
export function acceptDe(tipo) {
  return aceptaExcel(tipo) ? 'image/*,.pdf,.xlsx,.xls' : 'image/*,.pdf';
}

/** Texto para los mensajes de error y ayudas. */
export function formatosTexto(tipo) {
  return aceptaExcel(tipo) ? 'PDF, imágenes o Excel (.xlsx, .xls)' : 'PDF o imágenes (JPG, PNG, WEBP, HEIC)';
}
