// ============================================================
// lib/clausulaDatos.js — Cláusula de tratamiento de datos del registro.
//
// El texto que se muestra y se acepta en el registro público es EL MISMO
// de la plantilla de autorización que firman los terceros (maestra de
// Plantillas, clave "autorizacion_datos"): se lee directamente del PDF.
// Si un administrador cambia la plantilla, la cláusula cambia sola.
//
// version = huella SHA-256 del texto: queda en cada consentimiento como
// prueba de QUÉ texto exactamente aceptó la persona.
// ============================================================
import { createHash } from 'crypto';
import { unstable_cache } from 'next/cache';
import { leerPlantillas, CLAVE_AUTORIZACION } from './plantillas';
import { descargar } from './almacenamiento';

/** Quita la zona de firma (nombre, cédula, fecha) y ordena los saltos de línea. */
function limpiarTexto(crudo) {
  let texto = String(crudo || '').replace(/\r/g, '');
  const firma = texto.search(/Titular de los Datos Personales\s*\n\s*_{5,}/i);
  if (firma > 0) texto = texto.slice(0, firma);
  return texto
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    // Une las líneas cortadas por el ancho de la página; conserva los
    // párrafos (línea que termina en . : ) o empieza con número de lista)
    .replace(/([^.:)\n])\n(?!\d+\.\s|[A-ZÁÉÍÓÚÑ ]{12,}\n)/g, '$1 ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function extraerTexto(ruta) {
  const archivo = await descargar(ruta).catch(() => null);
  if (!archivo) throw new Error('No se pudo leer la plantilla de autorización.');
  const { default: pdfParse } = await import('pdf-parse/lib/pdf-parse.js');
  const { text } = await pdfParse(archivo.buffer);
  return limpiarTexto(text);
}

// Caché por archivo: un archivo nuevo (otra ruta) se vuelve a leer
const textoCacheado = (ruta) => unstable_cache(() => extraerTexto(ruta), ['clausula-datos', ruta], { revalidate: 86400 })();

/**
 * @returns {Promise<{texto: string, version: string, plantilla: string} | null>}
 *   null si la plantilla no está cargada o no es un PDF legible.
 */
export async function leerClausula() {
  const plantilla = (await leerPlantillas()).find((p) => p.clave === CLAVE_AUTORIZACION);
  if (!plantilla?.ruta || !/\.pdf$/i.test(plantilla.ruta)) return null;
  const texto = await textoCacheado(plantilla.ruta);
  if (!texto || texto.length < 200) return null;
  return {
    texto,
    version: createHash('sha256').update(texto).digest('hex'),
    plantilla: plantilla.archivo || plantilla.ruta,
  };
}
