// ============================================================
// lib/comprimirPdf.js — Comprime un PDF en el NAVEGADOR antes de subirlo.
//
// Casi todo el peso de los documentos son escaneos o fotos de celular
// metidas en un PDF (imágenes JPEG enormes). Aquí se reduce cada imagen
// JPEG a máximo 2000 px por lado (≈170 ppp en una hoja A4, se sigue
// leyendo bien) con calidad 0,7. El texto y lo vectorial no se tocan.
//
// No se toca (se sube el original):
//   - PDF firmados digitalmente (/ByteRange): cambiarlos rompe la firma.
//   - PDF cifrados (/Encrypt).
//   - Imágenes que no son JPEG RGB/gris de 8 bits (CMYK, máscaras...).
//   - Si el resultado no pesa al menos un 15 % menos.
// Cualquier error -> el original. Nunca frena una subida.
//
// La lógica (comprimirPdfBytes) no depende del navegador: recibe la
// función que recodifica cada imagen, así se puede probar en Node.
// ============================================================
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFArray, PDFDict } from 'pdf-lib';

export const MAX_LADO_PX = 2000;
export const CALIDAD_JPEG = 0.7;
const MINIMO_IMAGEN = 150 * 1024; // imágenes más pequeñas no valen la pena
const AHORRO_MINIMO = 0.85; // el resultado debe pesar <= 85 % del original
export const MINIMO_PDF = 300 * 1024; // PDF más pequeños se suben tal cual

const latin1 = (bytes) => new TextDecoder('latin1').decode(bytes);

/** ¿Se puede tocar este PDF? (ni firmado ni cifrado) */
export function pdfComprimible(bytes) {
  const texto = latin1(bytes);
  if (texto.includes('/ByteRange')) return { ok: false, motivo: 'firmado' };
  if (texto.includes('/Encrypt')) return { ok: false, motivo: 'cifrado' };
  return { ok: true };
}

function nombreDe(valor) {
  if (valor instanceof PDFName) return valor.asString();
  if (valor instanceof PDFArray && valor.size() === 1) return nombreDe(valor.get(0));
  return null;
}

/** Imagen JPEG que sabemos recodificar sin cambiar cómo se ve. */
function esJpegRecodificable(dict, context) {
  if (nombreDe(dict.get(PDFName.of('Subtype'))) !== '/Image') return false;
  if (nombreDe(dict.get(PDFName.of('Filter'))) !== '/DCTDecode') return false;
  if (dict.get(PDFName.of('ImageMask')) || dict.get(PDFName.of('Decode'))) return false;
  const bits = dict.get(PDFName.of('BitsPerComponent'));
  if (!(bits instanceof PDFNumber) || bits.asNumber() !== 8) return false;
  let cs = dict.get(PDFName.of('ColorSpace'));
  cs = cs ? context.lookup(cs) : cs;
  const nombre = nombreDe(cs);
  if (nombre === '/DeviceRGB' || nombre === '/DeviceGray') return true;
  // [/ICCBased <<... /N 1|3>>]
  if (cs instanceof PDFArray && cs.size() === 2 && nombreDe(cs.get(0)) === '/ICCBased') {
    const perfil = context.lookup(cs.get(1));
    const n = (perfil instanceof PDFRawStream ? perfil.dict : perfil instanceof PDFDict ? perfil : null)?.get(PDFName.of('N'));
    return n instanceof PDFNumber && [1, 3].includes(n.asNumber());
  }
  return false;
}

/**
 * @param {Uint8Array} bytes  el PDF
 * @param {(img: {bytes: Uint8Array, ancho: number, alto: number, maxLado: number, calidad: number}) =>
 *         Promise<{bytes: Uint8Array, ancho: number, alto: number} | null>} recodificar
 * @returns {Promise<{bytes: Uint8Array, comprimido: boolean, motivo?: string, imagenes?: number}>}
 */
export async function comprimirPdfBytes(bytes, recodificar, { maxLado = MAX_LADO_PX, calidad = CALIDAD_JPEG } = {}) {
  const revision = pdfComprimible(bytes);
  if (!revision.ok) return { bytes, comprimido: false, motivo: revision.motivo };

  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const { context } = doc;
  let imagenes = 0;
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.contents.length < MINIMO_IMAGEN) continue;
    if (!esJpegRecodificable(obj.dict, context)) continue;
    const ancho = context.lookup(obj.dict.get(PDFName.of('Width')))?.asNumber?.();
    const alto = context.lookup(obj.dict.get(PDFName.of('Height')))?.asNumber?.();
    if (!ancho || !alto) continue;
    const nueva = await recodificar({ bytes: obj.contents, ancho, alto, maxLado, calidad }).catch(() => null);
    if (!nueva || nueva.bytes.length >= obj.contents.length * 0.9) continue;

    const dict = obj.dict.clone(context);
    dict.set(PDFName.of('Width'), PDFNumber.of(nueva.ancho));
    dict.set(PDFName.of('Height'), PDFNumber.of(nueva.alto));
    dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB')); // el canvas siempre entrega RGB
    dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
    dict.delete(PDFName.of('DecodeParms'));
    dict.delete(PDFName.of('Length'));
    context.assign(ref, PDFRawStream.of(dict, nueva.bytes));
    imagenes++;
  }
  if (imagenes === 0) return { bytes, comprimido: false, motivo: 'sin imágenes que reducir' };

  const nuevo = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  if (nuevo.length > bytes.length * AHORRO_MINIMO) return { bytes, comprimido: false, motivo: 'ahorro pequeño' };
  return { bytes: nuevo, comprimido: true, imagenes };
}

/** Recodifica un JPEG con canvas (solo navegador). */
async function recodificarEnNavegador({ bytes, ancho, alto, maxLado, calidad }) {
  const escala = Math.min(1, maxLado / Math.max(ancho, alto));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * escala));
    canvas.height = Math.max(1, Math.round(bitmap.height * escala));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolver) => canvas.toBlob(resolver, 'image/jpeg', calidad));
    if (!blob) return null;
    return { bytes: new Uint8Array(await blob.arrayBuffer()), ancho: canvas.width, alto: canvas.height };
  } finally {
    bitmap.close?.();
  }
}

/**
 * Comprime un PDF (File) antes de subirlo. Si no se puede o no vale la
 * pena, devuelve el mismo archivo.
 * @param {File} archivo
 * @returns {Promise<File>}
 */
export async function comprimirPdf(archivo) {
  try {
    if (!archivo || archivo.size < MINIMO_PDF || typeof createImageBitmap !== 'function') return archivo;
    const bytes = new Uint8Array(await archivo.arrayBuffer());
    const r = await comprimirPdfBytes(bytes, recodificarEnNavegador);
    if (!r.comprimido) return archivo;
    return new File([r.bytes], archivo.name, { type: 'application/pdf' });
  } catch (err) {
    console.warn('No se pudo comprimir el PDF; se sube el original:', err?.message);
    return archivo;
  }
}
