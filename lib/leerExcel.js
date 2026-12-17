// ============================================================
// lib/leerExcel.js — Lee la PRIMERA hoja de un .xlsx, sin librerías
// (sirve en el servidor y en el navegador). Descomprime el ZIP con
// DecompressionStream('deflate-raw'), que traen Node 18+ y los
// navegadores actuales.
//
//   const filas = await leerPrimeraHoja(bytes)  // [[celda, celda...], ...]
// Las celdas llegan como número (si Excel las guarda como número) o texto.
// Pensado para exportaciones de SAP (VT12) y planillas sencillas.
// ============================================================

async function descomprimir(datos) {
  const flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(flujo).arrayBuffer());
}

/** Archivos del ZIP: Map(nombre -> () => Promise<Uint8Array>) */
function leerZip(bytes) {
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Fin del directorio central (buscando hacia atrás la firma 0x06054b50)
  let fin = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (vista.getUint32(i, true) === 0x06054b50) {
      fin = i;
      break;
    }
  }
  if (fin < 0) throw new Error('El archivo no es un Excel (.xlsx) válido.');
  const total = vista.getUint16(fin + 10, true);
  let p = vista.getUint32(fin + 16, true);
  const decodificar = new TextDecoder();
  const archivos = new Map();
  for (let n = 0; n < total; n++) {
    if (vista.getUint32(p, true) !== 0x02014b50) break;
    const metodo = vista.getUint16(p + 10, true);
    const tamano = vista.getUint32(p + 20, true);
    const largoNombre = vista.getUint16(p + 28, true);
    const largoExtra = vista.getUint16(p + 30, true);
    const largoComentario = vista.getUint16(p + 32, true);
    const local = vista.getUint32(p + 42, true);
    const nombre = decodificar.decode(bytes.subarray(p + 46, p + 46 + largoNombre));
    archivos.set(nombre, async () => {
      const inicio = local + 30 + vista.getUint16(local + 26, true) + vista.getUint16(local + 28, true);
      const datos = bytes.subarray(inicio, inicio + tamano);
      if (metodo === 0) return datos;
      if (metodo === 8) return descomprimir(datos);
      throw new Error(`Compresión no soportada en el Excel (${metodo}).`);
    });
    p += 46 + largoNombre + largoExtra + largoComentario;
  }
  return archivos;
}

const desescapar = (t) =>
  t
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');

const textosDe = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => desescapar(m[1])).join('');

function columnaANumero(ref) {
  const letras = ref.match(/^[A-Z]+/)?.[0] || 'A';
  let n = 0;
  for (const c of letras) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * @param {ArrayBuffer|Uint8Array} contenido
 * @returns {Promise<(string|number|null)[][]>}
 */
export async function leerPrimeraHoja(contenido) {
  const bytes = contenido instanceof Uint8Array ? contenido : new Uint8Array(contenido);
  const zip = leerZip(bytes);
  const texto = async (nombre) => (zip.has(nombre) ? new TextDecoder().decode(await zip.get(nombre)()) : null);

  // La primera hoja según el libro (si no, la primera que haya)
  let rutaHoja = null;
  const libro = await texto('xl/workbook.xml');
  const relaciones = await texto('xl/_rels/workbook.xml.rels');
  const idPrimera = libro?.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
  if (idPrimera && relaciones) {
    const destino = relaciones.match(new RegExp(`<Relationship\\b[^>]*Id="${idPrimera}"[^>]*Target="([^"]+)"`))?.[1] ||
      relaciones.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${idPrimera}"`))?.[1];
    if (destino) rutaHoja = destino.startsWith('/') ? destino.slice(1) : `xl/${destino.replace(/^\.\//, '')}`;
  }
  if (!rutaHoja || !zip.has(rutaHoja)) rutaHoja = [...zip.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0];
  if (!rutaHoja) throw new Error('El Excel no tiene hojas.');

  const compartidos = [];
  const xmlCompartidos = await texto('xl/sharedStrings.xml');
  if (xmlCompartidos) for (const m of xmlCompartidos.matchAll(/<si>([\s\S]*?)<\/si>/g)) compartidos.push(textosDe(m[1]));

  const hoja = await texto(rutaHoja);
  const filas = [];
  for (const fila of hoja.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const celdas = [];
    for (const c of fila[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const atributos = c[1];
      const interior = c[2] || '';
      const ref = atributos.match(/\br="([A-Z]+\d+)"/)?.[1];
      const tipo = atributos.match(/\bt="([^"]+)"/)?.[1];
      const v = interior.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let valor = null;
      if (tipo === 's') valor = compartidos[Number(v)] ?? null;
      else if (tipo === 'inlineStr') valor = textosDe(interior);
      else if (tipo === 'str' || tipo === 'e') valor = v != null ? desescapar(v) : null;
      else if (tipo === 'b') valor = v === '1';
      else if (v != null) valor = Number.isFinite(Number(v)) ? Number(v) : desescapar(v);
      celdas[ref ? columnaANumero(ref) : celdas.length] = valor;
    }
    filas.push(Array.from(celdas, (x) => (x === undefined ? null : x)));
  }
  return filas;
}
