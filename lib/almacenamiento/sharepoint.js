// ============================================================
// lib/almacenamiento/sharepoint.js — Archivos en una biblioteca de
// documentos de SharePoint (Opperar) vía Microsoft Graph, con token de
// aplicación (client credentials, lib/microsoftGraph.js).
//
// SEGURIDAD
//   - Permiso de aplicación Sites.Selected: la app solo entra al sitio
//     que TI le concede (POST /sites/{id}/permissions, rol write). No ve
//     ningún otro sitio ni OneDrive de la empresa.
//   - NUNCA se crean enlaces de compartir (createLink / invite): ni
//     anónimos ni de la organización. Quién ve qué lo sigue decidiendo la
//     app (requerirSesion, alcance por negocio, SST solo vista).
//   - La URL pre-autenticada de descarga (@microsoft.graph.downloadUrl)
//     solo la usa el servidor y nunca se entrega al navegador: dura ~1 h,
//     no se puede revocar y la abre cualquiera que la tenga. Ver
//     abrir() y lib/almacenamiento/index.js -> responderArchivo().
//   - Subida directa desde el navegador: sesión de carga de Graph
//     (createUploadSession). Su uploadUrl es de un solo archivo, vence
//     sola y no da acceso a nada más del sitio; el navegador la usa SIN
//     el header Authorization (Graph responde 401 si se manda).
//
// DIRECCIONAMIENTO por ruta, con la misma ruta de carpetas de Supabase:
//   /drives/{drive-id}/root:/{ruta}:      (las carpetas se crean solas)
//
// Este archivo no importa nada con rutas sin extensión: el script de
// migración lo carga con node directamente.
// ============================================================
import { GRAPH_URL, obtenerTokenGraph, credencialesSharepoint, credencialesCompletas } from '../microsoftGraph.js';

// Fragmentos de las sesiones de carga: múltiplos de 320 KiB (exigencia de
// Graph) y menos de 60 MiB por PUT. 10 MiB = 32 x 320 KiB.
export const BLOQUE_SUBIDA = 320 * 1024;
export const TAMANO_FRAGMENTO = 32 * BLOQUE_SUBIDA;
// Hasta este tamaño el servidor sube en un solo PUT (/content)
const MAXIMO_SUBIDA_SIMPLE = 4 * 1024 * 1024;

function config() {
  return {
    credenciales: credencialesSharepoint(),
    sitio: process.env.SHAREPOINT_SITE_ID || '',
    drive: process.env.SHAREPOINT_DRIVE_ID || '',
    biblioteca: process.env.SHAREPOINT_BIBLIOTECA || '',
  };
}

/** ¿Hay con qué hablar con SharePoint? (credenciales + sitio o biblioteca) */
export function sharepointConfigurado() {
  const c = config();
  return credencialesCompletas(c.credenciales) && Boolean(c.drive || c.sitio);
}

let driveResuelto = null; // { clave, id }

/** Id de la biblioteca: SHAREPOINT_DRIVE_ID, o se busca en el sitio. */
async function idBiblioteca() {
  const c = config();
  if (c.drive) return c.drive;
  const clave = `${c.sitio}|${c.biblioteca}`;
  if (driveResuelto?.clave === clave) return driveResuelto.id;
  if (!c.sitio) throw new Error('SharePoint no está configurado (SHAREPOINT_DRIVE_ID o SHAREPOINT_SITE_ID).');

  let id;
  if (c.biblioteca) {
    const r = await llamar('GET', `/sites/${encodeURIComponent(c.sitio)}/drives?$select=id,name`);
    const lista = (await leerJson(r, 'listar las bibliotecas del sitio')).value || [];
    id = lista.find((d) => d.name.toLowerCase() === c.biblioteca.toLowerCase())?.id;
    if (!id) throw new Error(`No existe la biblioteca "${c.biblioteca}" en el sitio de SharePoint.`);
  } else {
    const r = await llamar('GET', `/sites/${encodeURIComponent(c.sitio)}/drive?$select=id`);
    id = (await leerJson(r, 'leer la biblioteca del sitio')).id;
  }
  driveResuelto = { clave, id };
  return id;
}

/** Solo pruebas: olvida la biblioteca resuelta. */
export function olvidarBiblioteca() {
  driveResuelto = null;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Llamada a Graph con el token de la app. Reintenta 2 veces si Microsoft
 * pide esperar (429 / 503 / 504, respetando Retry-After).
 */
async function llamar(metodo, ruta, { cuerpo, headers = {} } = {}) {
  for (let intento = 1; ; intento++) {
    const token = await obtenerTokenGraph(config().credenciales);
    const resp = await fetch(ruta.startsWith('https://') ? ruta : `${GRAPH_URL}${ruta}`, {
      method: metodo,
      headers: { Authorization: `Bearer ${token}`, ...headers },
      body: cuerpo,
    });
    if ([429, 503, 504].includes(resp.status) && intento <= 2) {
      const segundos = Math.min(Number(resp.headers.get('retry-after')) || 2 * intento, 20);
      await esperar(segundos * 1000);
      continue;
    }
    return resp;
  }
}

async function leerJson(resp, accion) {
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const e = new Error(`SharePoint no pudo ${accion} (${resp.status}): ${data?.error?.message || data?.error?.code || ''}`.trim());
    e.status = resp.status;
    throw e;
  }
  return data;
}

/**
 * Nombre válido en SharePoint: sin  " * : < > ? \ |  ni # %, sin espacios
 * o puntos al final y sin "_vti_". Las rutas nuevas ya vienen limpias
 * (nombreArchivoSeguro); esto cubre las viejas de Supabase al migrar.
 */
export function rutaCompatible(ruta) {
  return String(ruta || '')
    .split('/')
    .filter(Boolean)
    .map((parte) => {
      const limpia = parte
        .replace(/["*:<>?\\|#%]/g, '_')
        .replace(/_vti_/gi, '_vti')
        .replace(/^~\$/, '_')
        .replace(/[\s.]+$/, '');
      return limpia || '_';
    })
    .join('/');
}

const segmentos = (ruta) => rutaCompatible(ruta).split('/').map(encodeURIComponent).join('/');

async function urlItem(ruta) {
  return `/drives/${encodeURIComponent(await idBiblioteca())}/root:/${segmentos(ruta)}:`;
}

/**
 * Datos del archivo o null si no existe.
 * @returns {Promise<{id: string, nombre: string, tamano: number, tipo: string|null, urlDescarga: string|null} | null>}
 */
export async function informacion(ruta) {
  const resp = await llamar('GET', await urlItem(ruta));
  if (resp.status === 404) return null;
  const data = await leerJson(resp, 'leer el archivo');
  return {
    id: data.id,
    nombre: data.name,
    tamano: Number(data.size ?? 0),
    tipo: data.file?.mimeType || null,
    urlDescarga: data['@microsoft.graph.downloadUrl'] || null,
  };
}

/**
 * Sube un archivo desde el servidor. conflicto: 'fail' (por defecto, las
 * rutas llevan marca de tiempo y no deben pisar nada) o 'replace'.
 * @returns {Promise<{ruta: string, tamano: number}>}
 */
export async function subir(ruta, buffer, { tipo, conflicto = 'fail' } = {}) {
  const datos = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const destino = rutaCompatible(ruta);
  if (datos.length <= MAXIMO_SUBIDA_SIMPLE) {
    const resp = await llamar('PUT', `${await urlItem(destino)}/content?@microsoft.graph.conflictBehavior=${conflicto}`, {
      cuerpo: datos,
      headers: { 'Content-Type': tipo || 'application/octet-stream' },
    });
    const item = await leerJson(resp, 'subir el archivo');
    return { ruta: destino, tamano: Number(item.size ?? datos.length) };
  }

  // Más grande: sesión de carga por fragmentos (igual que el navegador)
  const { url_subida: url } = await crearSesionCarga(destino, conflicto);
  let item = null;
  for (let inicio = 0; inicio < datos.length; inicio += TAMANO_FRAGMENTO) {
    const fin = Math.min(inicio + TAMANO_FRAGMENTO, datos.length);
    // Sin Authorization: la uploadUrl ya viene autenticada
    const resp = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Range': `bytes ${inicio}-${fin - 1}/${datos.length}` },
      body: datos.subarray(inicio, fin),
    });
    if (resp.status === 202) continue;
    item = await leerJson(resp, 'subir el archivo');
  }
  return { ruta: destino, tamano: Number(item?.size ?? datos.length) };
}

async function crearSesionCarga(ruta, conflicto) {
  const resp = await llamar('POST', `${await urlItem(ruta)}/createUploadSession`, {
    cuerpo: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': conflicto } }),
    headers: { 'Content-Type': 'application/json' },
  });
  const data = await leerJson(resp, 'preparar la subida');
  return { url_subida: data.uploadUrl, expira: data.expirationDateTime || null };
}

/**
 * Sesión de carga para que el NAVEGADOR suba el archivo directo a
 * SharePoint (sin pasar por Vercel, que no acepta más de 4,5 MB).
 * conflictBehavior=fail: nunca reemplaza un archivo existente.
 */
export async function prepararSubida(ruta) {
  const destino = rutaCompatible(ruta);
  const sesion = await crearSesionCarga(destino, 'fail');
  return { ruta: destino, ...sesion, fragmento: TAMANO_FRAGMENTO };
}

/** Contenido para el servidor (OCR, cláusula de datos, migración). */
export async function descargar(ruta) {
  const abierto = await abrir(ruta);
  if (!abierto) return null;
  const buffer = Buffer.from(await new Response(abierto.cuerpo).arrayBuffer());
  return { buffer, tamano: buffer.length, tipo: abierto.tipo };
}

/**
 * Abre el archivo como flujo (para pasarlo al navegador por nuestro
 * servidor). La downloadUrl se usa aquí y se descarta.
 * @returns {Promise<{cuerpo: ReadableStream, tamano: number, tipo: string|null, nombre: string} | null>}
 */
export async function abrir(ruta) {
  const info = await informacion(ruta);
  if (!info) return null;
  if (!info.urlDescarga) throw new Error('SharePoint no entregó el contenido del archivo.');
  const resp = await fetch(info.urlDescarga); // pre-autenticada: sin Authorization
  if (!resp.ok || !resp.body) throw new Error(`SharePoint no entregó el archivo (${resp.status}).`);
  return { cuerpo: resp.body, tamano: info.tamano, tipo: info.tipo, nombre: info.nombre };
}

/** URL pre-autenticada (~1 h). Solo para uso del servidor o scripts. */
export async function urlTemporal(ruta) {
  return (await informacion(ruta))?.urlDescarga || null;
}

async function borrarUno(ruta, definitivo) {
  const info = await informacion(ruta);
  if (!info) return; // ya no está: nada que hacer
  const base = `/drives/${encodeURIComponent(await idBiblioteca())}/items/${encodeURIComponent(info.id)}`;
  const resp = definitivo ? await llamar('POST', `${base}/permanentDelete`) : await llamar('DELETE', base);
  if (resp.status === 404 || resp.ok) return;
  await leerJson(resp, definitivo ? 'borrar definitivamente el archivo' : 'borrar el archivo');
}

/**
 * Borra a la papelera del sitio (se puede recuperar hasta 93 días).
 * @returns {Promise<string[]>} errores (vacío si todo salió bien)
 */
export async function borrar(rutas) {
  return borrarVarios(rutas, false);
}

/**
 * Borra DEFINITIVO, sin pasar por la papelera (permanentDelete). Es el que
 * usan la supresión de titulares y la eliminación de documentos (Ley 1581).
 */
export async function borrarDefinitivo(rutas) {
  return borrarVarios(rutas, true);
}

async function borrarVarios(rutas, definitivo) {
  const errores = [];
  for (const ruta of rutas) {
    try {
      await borrarUno(ruta, definitivo);
    } catch (err) {
      errores.push(err.message);
    }
  }
  return errores;
}
