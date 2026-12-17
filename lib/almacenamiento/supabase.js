// ============================================================
// lib/almacenamiento/supabase.js — Archivos en el bucket PRIVADO
// "documentos" de Supabase Storage (el almacenamiento de siempre).
// Mismo comportamiento que antes de la capa: enlaces firmados de corta
// duración y permisos firmados de subida de un solo uso.
// ============================================================
import { supabaseAdmin } from '../supabaseAdmin';

export const BUCKET = 'documentos';

const bucket = () => supabaseAdmin.storage.from(BUCKET);

/** URL "pública" (solo como referencia de la ruta: el bucket es privado). */
export function urlPublica(ruta) {
  return bucket().getPublicUrl(ruta).data.publicUrl;
}

/** Datos del archivo o null si no existe (se busca en su carpeta). */
export async function informacion(ruta) {
  const i = ruta.lastIndexOf('/');
  const carpeta = i === -1 ? '' : ruta.slice(0, i);
  const nombre = ruta.slice(i + 1);
  const { data, error } = await bucket().list(carpeta, { search: nombre, limit: 5 });
  if (error) throw new Error(`No se pudo verificar el archivo: ${error.message}`);
  const f = (data || []).find((x) => x.name === nombre);
  if (!f) return null;
  return { nombre, tamano: Number(f.metadata?.size ?? 0), tipo: f.metadata?.mimetype || null };
}

export async function subir(ruta, buffer, { tipo } = {}) {
  const { error } = await bucket().upload(ruta, buffer, { contentType: tipo });
  if (error) throw new Error(error.message);
  return { ruta, tamano: buffer.length };
}

/** Permiso firmado de subida (un solo uso) para el navegador. */
export async function prepararSubida(ruta) {
  const { data, error } = await bucket().createSignedUploadUrl(ruta);
  if (error) throw new Error(error.message);
  return { ruta: data.path, url_subida: data.signedUrl };
}

export async function descargar(ruta) {
  const { data: blob, error } = await bucket().download(ruta);
  if (error || !blob) return null;
  const buffer = Buffer.from(await blob.arrayBuffer());
  return { buffer, tamano: buffer.length, tipo: blob.type || null };
}

/** Enlace firmado. descargarComo: fuerza la descarga con ese nombre. */
export async function urlTemporal(ruta, { segundos = 300, descargarComo } = {}) {
  const { data, error } = await bucket().createSignedUrl(ruta, segundos, descargarComo ? { download: descargarComo } : undefined);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

// Supabase Storage no tiene papelera: borrar ya es definitivo
export async function borrar(rutas) {
  const errores = [];
  for (let i = 0; i < rutas.length; i += 100) {
    const { error } = await bucket().remove(rutas.slice(i, i + 100));
    if (error) errores.push(error.message);
  }
  return errores;
}

export const borrarDefinitivo = borrar;
