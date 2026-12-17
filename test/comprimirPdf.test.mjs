// Compresión de PDF antes de subir (lib/comprimirPdf.js). El navegador
// recodifica con canvas; aquí se usa una recodificación falsa para
// probar la parte que reescribe el PDF.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { comprimirPdfBytes, pdfComprimible } from '../lib/comprimirPdf.js';

/** JPEG "de mentiras": encabezado válido (SOF0 con medidas) y relleno. */
function jpegFalso(ancho, alto, relleno) {
  const cabeza = [0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, alto >> 8, alto & 255, ancho >> 8, ancho & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01];
  const bytes = new Uint8Array(cabeza.length + relleno + 2);
  bytes.set(cabeza);
  bytes.fill(0x55, cabeza.length, cabeza.length + relleno);
  bytes.set([0xff, 0xd9], bytes.length - 2);
  return bytes;
}

async function pdfConImagen(ancho, alto, relleno, { firmado = false } = {}) {
  const doc = await PDFDocument.create();
  const img = await doc.embedJpg(jpegFalso(ancho, alto, relleno));
  const pagina = doc.addPage([595, 842]);
  pagina.drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
  const bytes = await doc.save();
  if (!firmado) return bytes;
  // Marca de firma digital (como la deja una actualización incremental)
  const marca = new TextEncoder().encode('\n% /Sig /ByteRange [0 100 200 300]\n');
  const todo = new Uint8Array(bytes.length + marca.length);
  todo.set(bytes);
  todo.set(marca, bytes.length);
  return todo;
}

const llamadas = [];
async function recodificarFalso({ ancho, alto, maxLado }) {
  llamadas.push({ ancho, alto, maxLado });
  const escala = Math.min(1, maxLado / Math.max(ancho, alto));
  const a = Math.round(ancho * escala);
  const h = Math.round(alto * escala);
  return { bytes: jpegFalso(a, h, 20_000), ancho: a, alto: h };
}

function imagenesDe(doc) {
  return doc.context
    .enumerateIndirectObjects()
    .map(([, o]) => o)
    .filter((o) => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype'))?.asString?.() === '/Image');
}

test('reduce las imágenes JPEG grandes a 2000 px y el PDF pesa mucho menos', async () => {
  const original = await pdfConImagen(4000, 3000, 600_000);
  llamadas.length = 0;
  const r = await comprimirPdfBytes(original, recodificarFalso);
  assert.equal(r.comprimido, true);
  assert.equal(r.imagenes, 1);
  assert.deepEqual(llamadas, [{ ancho: 4000, alto: 3000, maxLado: 2000 }]);
  assert.ok(r.bytes.length < original.length * 0.2);

  const doc = await PDFDocument.load(r.bytes);
  assert.equal(doc.getPageCount(), 1);
  const [img] = imagenesDe(doc);
  assert.equal(img.dict.get(PDFName.of('Width')).asNumber(), 2000);
  assert.equal(img.dict.get(PDFName.of('Height')).asNumber(), 1500);
  assert.equal(img.dict.get(PDFName.of('ColorSpace')).asString(), '/DeviceRGB');
});

test('no toca PDF firmados ni cifrados', async () => {
  const firmado = await pdfConImagen(4000, 3000, 600_000, { firmado: true });
  assert.equal(pdfComprimible(firmado).motivo, 'firmado');
  const r = await comprimirPdfBytes(firmado, recodificarFalso);
  assert.equal(r.comprimido, false);
  assert.equal(r.bytes, firmado);
  assert.equal(pdfComprimible(new TextEncoder().encode('%PDF-1.7 trailer << /Encrypt 5 0 R >>')).motivo, 'cifrado');
});

test('imágenes pequeñas o que no se dejan recodificar: se deja el original', async () => {
  const pequeno = await pdfConImagen(800, 600, 50_000);
  const r1 = await comprimirPdfBytes(pequeno, recodificarFalso);
  assert.equal(r1.comprimido, false);
  assert.equal(r1.bytes, pequeno);

  const grande = await pdfConImagen(4000, 3000, 600_000);
  const r2 = await comprimirPdfBytes(grande, async () => {
    throw new Error('el navegador no pudo leer la imagen');
  });
  assert.equal(r2.comprimido, false);
  assert.equal(r2.bytes, grande);
});
