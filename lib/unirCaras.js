// ============================================================
// lib/unirCaras.js — Une el FRENTE y el REVERSO de un documento (cédula,
// licencias...) en un solo PDF, en el NAVEGADOR, antes de subirlo.
// Así el documento queda como un único archivo, igual que los demás.
//
// Acepta fotos (JPG, PNG, WEBP...) o PDF en cada cara. Las fotos se
// reducen a máximo 2000 px por lado (pesan menos y se siguen leyendo bien).
// ============================================================
import { PDFDocument } from 'pdf-lib';

const MAX_LADO_PX = 2000;
const LADO_LARGO_PAGINA = 842; // puntos: el lado largo de una hoja A4

const esPdf = (archivo) => archivo.type === 'application/pdf' || /\.pdf$/i.test(archivo.name || '');

async function imagenAJpeg(archivo) {
  const url = URL.createObjectURL(archivo);
  try {
    const img = await new Promise((resolver, rechazar) => {
      const i = new Image();
      i.onload = () => resolver(i);
      i.onerror = () => rechazar(new Error(`No se pudo leer la imagen "${archivo.name}". Usa una foto JPG o PNG, o un PDF.`));
      i.src = url;
    });
    const escala = Math.min(1, MAX_LADO_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * escala));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * escala));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; // fondo blanco para PNG con transparencia
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolver) => canvas.toBlob(resolver, 'image/jpeg', 0.85));
    if (!blob) throw new Error(`No se pudo procesar la imagen "${archivo.name}".`);
    return { bytes: new Uint8Array(await blob.arrayBuffer()), ancho: canvas.width, alto: canvas.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Reduce una foto (máx. 2000 px por lado, JPG) antes de subirla, para que
 * ocupe menos en Storage. Si no es una imagen, ya es pequeña o el
 * navegador no la puede leer (ej. HEIC), devuelve el archivo tal cual.
 * @param {File} archivo
 * @returns {Promise<File>}
 */
export async function reducirFoto(archivo) {
  if (!archivo || esPdf(archivo) || !/^image\//.test(archivo.type || '')) return archivo;
  if (archivo.size < 400 * 1024) return archivo;
  try {
    const { bytes } = await imagenAJpeg(archivo);
    if (bytes.length >= archivo.size) return archivo;
    const nombre = (archivo.name || 'foto').replace(/\.[^.]+$/, '') + '.jpg';
    return new File([bytes], nombre, { type: 'image/jpeg' });
  } catch {
    return archivo;
  }
}

/**
 * @param {File} frente
 * @param {File} reverso
 * @param {string} nombreBase  nombre del archivo resultante (sin extensión)
 * @returns {Promise<File>} PDF con el frente en la página 1 y el reverso en la 2
 */
export async function unirCaras(frente, reverso, nombreBase = 'documento') {
  const pdf = await PDFDocument.create();

  for (const archivo of [frente, reverso]) {
    if (esPdf(archivo)) {
      let origen;
      try {
        origen = await PDFDocument.load(await archivo.arrayBuffer(), { ignoreEncryption: true });
      } catch {
        throw new Error(`No se pudo leer el PDF "${archivo.name}".`);
      }
      const paginas = await pdf.copyPages(origen, origen.getPageIndices());
      paginas.forEach((p) => pdf.addPage(p));
    } else {
      const { bytes, ancho, alto } = await imagenAJpeg(archivo);
      const imagen = await pdf.embedJpg(bytes);
      const factor = LADO_LARGO_PAGINA / Math.max(ancho, alto);
      const pagina = pdf.addPage([ancho * factor, alto * factor]);
      pagina.drawImage(imagen, { x: 0, y: 0, width: ancho * factor, height: alto * factor });
    }
  }

  const bytes = await pdf.save();
  const nombre = String(nombreBase || 'documento')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return new File([bytes], `${nombre || 'documento'}_frente_y_reverso.pdf`, { type: 'application/pdf' });
}
