// ============================================================
// lib/almacenamiento — Capa ÚNICA de almacenamiento de archivos
// (documentos, soportes de mantenimiento, plantillas, PDF viejos de
// Validiti). Nadie más debe usar supabaseAdmin.storage ni Graph para
// archivos: todo pasa por aquí.
//
// Dos proveedores:
//   - supabase   -> bucket privado "documentos" (lib/almacenamiento/supabase.js)
//   - sharepoint -> biblioteca de SharePoint de Opperar vía Microsoft Graph
//                   (lib/almacenamiento/sharepoint.js)
//
// ¿DÓNDE VAN LOS ARCHIVOS NUEVOS? En SharePoint solo si
// ALMACENAMIENTO=sharepoint Y están sus variables (ver .env.example);
// si no, en Supabase exactamente como antes. Apagado por defecto.
//
// ¿DÓNDE ESTÁ CADA ARCHIVO? Lo dice el valor guardado ("referencia"):
//   'sharepoint:<ruta>'                       -> SharePoint (misma ruta de carpetas)
//   'https://.../object/public/documentos/<ruta>' -> Supabase (url_archivo de siempre)
//   '<ruta>' sin esquema (ej. 'plantillas/1_x.pdf') -> Supabase (soportes, plantillas, Validiti V1)
//   'importado:...', 'validiti-v2:...', otras URL -> no es un archivo nuestro (null)
// Así conviven los archivos viejos (Supabase, hasta migrarlos con
// scripts/migrar-almacenamiento-sharepoint.mjs) y los nuevos.
//
// VER / DESCARGAR (responderArchivo):
//   - Supabase: redirección a un enlace firmado corto, como siempre.
//   - SharePoint: el archivo pasa por NUESTRO servidor como flujo
//     (streaming). Se descartó redirigir a @microsoft.graph.downloadUrl:
//       * dura ~1 hora, no se puede revocar y la abre cualquiera que
//         tenga el enlace (sin login): se reenvía o queda en el historial;
//       * SharePoint la entrega como descarga (attachment): el visor de
//         solo lectura del perfil SST no podría mostrarla en la página;
//       * habría que abrir la CSP a *.sharepoint.com para verla.
//     El límite de 4,5 MB de respuesta de Vercel NO aplica a respuestas
//     en flujo (vercel.com/docs/functions/limitations, "Response body
//     size"), y los archivos son de máximo 50 MB. Costo: tiempo de función
//     y transferencia de Vercel por cada apertura (los PDF pesan ~0,6 MB
//     en promedio).
// ============================================================
import * as supabase from './supabase';
import * as sharepoint from './sharepoint.js';

export const PREFIJO_SHAREPOINT = 'sharepoint:';
const MARCA_PUBLICA_SUPABASE = '/object/public/documentos/';
const PROVEEDORES = { supabase, sharepoint };

/** ¿SharePoint tiene sus variables? (para LEER lo que ya está allá) */
export const sharepointConfigurado = () => sharepoint.sharepointConfigurado();

/** Proveedor de los archivos NUEVOS: 'sharepoint' | 'supabase'. */
export function almacenamientoActivo() {
  const pedido = String(process.env.ALMACENAMIENTO || '').trim().toLowerCase();
  if (pedido !== 'sharepoint') return 'supabase';
  if (!sharepoint.sharepointConfigurado()) {
    if (!almacenamientoActivo.avisado) {
      console.warn('ALMACENAMIENTO=sharepoint pero faltan variables de SharePoint/Graph: los archivos nuevos siguen yendo a Supabase.');
      almacenamientoActivo.avisado = true;
    }
    return 'supabase';
  }
  return 'sharepoint';
}

/**
 * ¿Dónde está el archivo de este valor guardado?
 * @returns {{proveedor: 'supabase'|'sharepoint', ruta: string} | null} null si no es un archivo nuestro
 */
export function ubicar(valor) {
  const texto = String(valor ?? '').trim();
  if (!texto) return null;
  if (texto.startsWith(PREFIJO_SHAREPOINT)) {
    const ruta = texto.slice(PREFIJO_SHAREPOINT.length).replace(/^\/+/, '');
    return ruta && !ruta.split('/').includes('..') ? { proveedor: 'sharepoint', ruta } : null;
  }
  const i = texto.indexOf(MARCA_PUBLICA_SUPABASE);
  if (/^https?:\/\//i.test(texto)) {
    if (i === -1) return null; // archivo externo (datos de prueba, Drive...)
    const ruta = decodeURIComponent(texto.slice(i + MARCA_PUBLICA_SUPABASE.length).split('?')[0]);
    return ruta ? { proveedor: 'supabase', ruta } : null;
  }
  // 'importado:', 'validiti-v2:' u otra marca con esquema: no es un archivo
  if (/^[a-z][a-z0-9+.-]*:/i.test(texto)) return null;
  if (texto.split('/').includes('..')) return null;
  return { proveedor: 'supabase', ruta: texto.replace(/^\/+/, '') };
}

/** Valor a guardar para rutas "sueltas" (soportes, plantillas). */
export function referencia({ proveedor, ruta }) {
  return proveedor === 'sharepoint' ? `${PREFIJO_SHAREPOINT}${ruta}` : ruta;
}

/** Valor a guardar en documentos.url_archivo (Supabase conserva su formato de URL). */
export function valorUrlArchivo({ proveedor, ruta }) {
  return proveedor === 'sharepoint' ? `${PREFIJO_SHAREPOINT}${ruta}` : supabase.urlPublica(ruta);
}

function proveedorDe(valor) {
  const u = typeof valor === 'object' && valor ? valor : ubicar(valor);
  if (!u) return null;
  if (u.proveedor === 'sharepoint' && !sharepoint.sharepointConfigurado()) {
    throw new Error('El archivo está en SharePoint, pero SharePoint no está configurado en este servidor.');
  }
  return { u, p: PROVEEDORES[u.proveedor] };
}

/** Sube un archivo (servidor) al almacenamiento activo. */
export async function subir(ruta, buffer, { tipo } = {}) {
  const proveedor = almacenamientoActivo();
  const r = await PROVEEDORES[proveedor].subir(ruta, buffer, { tipo });
  return { proveedor, ruta: r.ruta, tamano: r.tamano };
}

/**
 * Permiso para que el NAVEGADOR suba directo (sin pasar por Vercel).
 * @returns {Promise<{proveedor, ruta, referencia, url_subida, fragmento?}>}
 *   ruta = referencia que el navegador devuelve al confirmar.
 */
export async function prepararSubidaDirecta(ruta) {
  const proveedor = almacenamientoActivo();
  const r = await PROVEEDORES[proveedor].prepararSubida(ruta);
  const ref = referencia({ proveedor, ruta: r.ruta });
  return {
    proveedor,
    ruta: ref,
    url_subida: r.url_subida,
    ...(r.fragmento ? { fragmento: r.fragmento } : {}),
  };
}

/** Datos del archivo o null si no existe / no es nuestro. */
export async function informacion(valor) {
  const x = proveedorDe(valor);
  return x ? x.p.informacion(x.u.ruta) : null;
}

/** Contenido completo (servidor): { buffer, tamano, tipo } o null. */
export async function descargar(valor) {
  const x = proveedorDe(valor);
  return x ? x.p.descargar(x.u.ruta) : null;
}

/** URL temporal (Supabase: firmada; SharePoint: pre-autenticada ~1 h, solo servidor). */
export async function urlTemporal(valor, opciones = {}) {
  const x = proveedorDe(valor);
  return x ? x.p.urlTemporal(x.u.ruta, opciones) : null;
}

async function borrarPorProveedor(valores, definitivo) {
  const grupos = { supabase: new Set(), sharepoint: new Set() };
  for (const v of valores) {
    const u = ubicar(v);
    if (u) grupos[u.proveedor].add(u.ruta);
  }
  const errores = [];
  let total = 0;
  for (const [nombre, rutas] of Object.entries(grupos)) {
    if (!rutas.size) continue;
    total += rutas.size;
    if (nombre === 'sharepoint' && !sharepoint.sharepointConfigurado()) {
      errores.push(`${rutas.size} archivo(s) en SharePoint no se borraron: SharePoint no está configurado.`);
      continue;
    }
    const p = PROVEEDORES[nombre];
    errores.push(...(await (definitivo ? p.borrarDefinitivo([...rutas]) : p.borrar([...rutas]))));
  }
  return { total, errores };
}

/**
 * Borra archivos. En SharePoint van a la papelera del sitio (93 días).
 * Úsalo solo para archivos sin datos personales (plantillas, soportes
 * reemplazados). @returns {{total: number, errores: string[]}}
 */
export function borrar(valores) {
  return borrarPorProveedor(valores, false);
}

/**
 * Borra DEFINITIVO (SharePoint: permanentDelete, sin papelera). Para la
 * Ley 1581: supresión de titulares, documentos eliminados, archivos
 * rechazados. @returns {{total: number, errores: string[]}}
 */
export function borrarDefinitivo(valores) {
  return borrarPorProveedor(valores, true);
}

// Tipos que se muestran en el navegador. Cualquier otro se descarga.
const TIPOS = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
};
const EN_LINEA = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp']);

const extension = (nombre) => (String(nombre || '').split('?')[0].match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();

/** Content-Disposition con nombre seguro (ASCII + UTF-8). */
export function disposicion(modo, nombre) {
  const limpio = String(nombre || 'archivo').replace(/[\r\n"\\]/g, '_');
  const ascii = limpio.normalize('NFD').replace(/[^\x20-\x7e]/g, '');
  return `${modo}; filename="${ascii || 'archivo'}"; filename*=UTF-8''${encodeURIComponent(limpio)}`;
}

/**
 * Respuesta HTTP para ver o descargar un archivo (la ruta que llama ya
 * verificó sesión, alcance y permisos).
 *   - Supabase: redirección a un enlace firmado (como siempre).
 *   - SharePoint: el archivo pasa por el servidor en flujo; el navegador
 *     nunca recibe la URL de SharePoint.
 * @param {string|object} valor referencia guardada
 * @param {{nombre?: string, descargar?: boolean, segundos?: number}} opciones
 *   nombre: nombre con que se descarga · segundos: vigencia del enlace de Supabase
 * @returns {Promise<Response|null>} null si el archivo no es nuestro o no existe
 */
export async function responderArchivo(valor, { nombre, descargar = false, segundos = 300 } = {}) {
  const x = proveedorDe(valor);
  if (!x) return null;
  const { u } = x;

  if (u.proveedor === 'supabase') {
    const url = await supabase.urlTemporal(u.ruta, { segundos, descargarComo: descargar ? nombre || u.ruta.split('/').pop() : undefined });
    return new Response(null, { status: 307, headers: { Location: url, 'Cache-Control': 'no-store' } });
  }

  const abierto = await sharepoint.abrir(u.ruta);
  if (!abierto) return null;
  const ext = extension(u.ruta);
  const tipo = TIPOS[ext] || 'application/octet-stream';
  const enLinea = !descargar && EN_LINEA.has(ext);
  const nombreFinal = nombre || abierto.nombre || u.ruta.split('/').pop();
  return new Response(abierto.cuerpo, {
    status: 200,
    headers: {
      'Content-Type': tipo,
      'Content-Disposition': disposicion(enLinea ? 'inline' : 'attachment', nombreFinal),
      ...(abierto.tamano ? { 'Content-Length': String(abierto.tamano) } : {}),
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
