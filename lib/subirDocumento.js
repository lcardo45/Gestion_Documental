// ============================================================
// Subida de documentos desde el NAVEGADOR.
// El archivo va directo al almacenamiento, sin pasar por Vercel, que
// rechaza peticiones de más de 4,5 MB (error 413). Ver /api/documentos/upload
// y lib/almacenamiento. Según lo que responda el servidor al preparar:
//   - proveedor 'supabase' (o sin proveedor): permiso firmado de Supabase
//     Storage de un solo uso (un PUT con el archivo).
//   - proveedor 'sharepoint': sesión de carga de Microsoft Graph
//     (createUploadSession). Se sube por fragmentos en orden, cada uno
//     múltiplo de 320 KiB y de menos de 60 MiB, con Content-Range y SIN
//     el header Authorization (la URL ya viene autenticada).
//
// Uso:
//   const data = await subirDocumento(archivo, {
//     tipo_documento_id, vehiculo_id | propietario_id | conductor_id,
//   });
//   -> { documento, aviso }   (lanza Error con un mensaje legible si falla)
// ============================================================

export const TAMANO_MAXIMO_MB = 50;

// Pase de carga para las páginas públicas (sin sesión). Lo entregan
// /api/publico/buscar-flota y el registro (POST /api/vehiculos); se
// envía en cada paso. Ver lib/paseCarga.js.
let paseCarga = null;
export function usarPaseCarga(pase) {
  paseCarga = pase || null;
}

async function leerRespuesta(resp, mensajeError) {
  const texto = await resp.text();
  let data = {};
  try {
    data = texto ? JSON.parse(texto) : {};
  } catch {
    // Respuesta que no es JSON (ej. "Request Entity Too Large")
    data = {};
  }
  if (!resp.ok) throw new Error(data.error || data.message || `${mensajeError} (error ${resp.status}).`);
  return data;
}

async function postJson(cuerpo, mensajeError, url = '/api/documentos/upload') {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(paseCarga ? { ...cuerpo, pase_carga: paseCarga } : cuerpo),
  });
  return leerRespuesta(resp, mensajeError);
}

function validarTamano(archivo) {
  if (!archivo) throw new Error('Selecciona un archivo.');
  if (archivo.size > TAMANO_MAXIMO_MB * 1024 * 1024) {
    throw new Error(`El archivo pesa ${(archivo.size / 1024 / 1024).toFixed(1)} MB; el máximo es ${TAMANO_MAXIMO_MB} MB.`);
  }
}

// Fragmentos para SharePoint: múltiplos de 320 KiB (exigencia de Graph).
// 5 MiB = 16 x 320 KiB, dentro de lo que recomienda Microsoft (5-10 MiB).
export const BLOQUE_SHAREPOINT = 320 * 1024;
export const FRAGMENTO_SHAREPOINT = 16 * BLOQUE_SHAREPOINT;

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Archivo directo a Supabase Storage con el permiso firmado (mismo formato que usa supabase-js)
async function subirASupabase(urlSubida, archivo) {
  const cuerpo = new FormData();
  cuerpo.append('cacheControl', '3600');
  cuerpo.append('', archivo);
  const respSubida = await fetch(urlSubida, { method: 'PUT', body: cuerpo, headers: { 'x-upsert': 'false' } });
  await leerRespuesta(respSubida, 'No se pudo subir el archivo');
}

// Archivo directo a SharePoint por fragmentos (sesión de carga de Graph)
async function subirASharepoint(urlSubida, archivo, fragmentoPedido) {
  const total = archivo.size;
  if (!total) throw new Error('El archivo está vacío.');
  // El fragmento siempre múltiplo de 320 KiB, aunque el servidor pida otro
  const bloques = Math.max(1, Math.floor((Number(fragmentoPedido) || FRAGMENTO_SHAREPOINT) / BLOQUE_SHAREPOINT));
  const fragmento = Math.min(bloques, 180) * BLOQUE_SHAREPOINT; // 180 x 320 KiB = 56,25 MiB < 60 MiB
  for (let inicio = 0; inicio < total; ) {
    const fin = Math.min(inicio + fragmento, total);
    let resp;
    // Reintentos ante cortes de red o errores 5xx (recomendación de Microsoft)
    for (let intento = 1; ; intento++) {
      try {
        resp = await fetch(urlSubida, {
          method: 'PUT',
          headers: { 'Content-Range': `bytes ${inicio}-${fin - 1}/${total}` },
          body: archivo.slice(inicio, fin),
        });
        if (resp.status < 500 || intento >= 3) break;
      } catch (err) {
        if (intento >= 3) throw err;
      }
      await esperar(1000 * 2 ** intento);
    }
    if (resp.status === 202) {
      inicio = fin;
      continue;
    }
    // 200 / 201: archivo completo. Cualquier otro: error
    await leerRespuesta(resp, 'No se pudo subir el archivo');
    return;
  }
}

/**
 * Sube el archivo con lo que respondió el paso 'preparar' de cualquier
 * API de subida directa ({ url_subida, proveedor, fragmento? }).
 * La usan también las plantillas (/plantillas).
 */
export async function subirArchivoDirecto(preparado, archivo) {
  if (preparado?.proveedor === 'sharepoint') return subirASharepoint(preparado.url_subida, archivo, preparado.fragmento);
  return subirASupabase(preparado.url_subida, archivo);
}

// Si el navegador no puede hablar con SharePoint (red o CORS), los
// archivos pequeños se mandan por el envío clásico (pasan por Vercel).
const MAXIMO_ENVIO_CLASICO = 4 * 1024 * 1024;

async function subirClasico(archivo, entidad) {
  const form = new FormData();
  form.append('file', archivo, archivo.name);
  for (const [clave, valor] of Object.entries(entidad)) if (valor) form.append(clave, valor);
  if (paseCarga) form.append('pase_carga', paseCarga);
  const resp = await fetch('/api/documentos/upload', { method: 'POST', body: form });
  return leerRespuesta(resp, 'No se pudo subir el documento');
}

/**
 * Reduce el archivo antes de subirlo, para que ocupe menos en el
 * almacenamiento: las fotos a 2000 px (lib/unirCaras.js) y las imágenes
 * dentro de los PDF a 2000 px (lib/comprimirPdf.js). Se siguen leyendo
 * bien. Si no se puede, devuelve el original.
 */
export async function reducirAntesDeSubir(archivo) {
  if (/^image\//.test(archivo.type || '')) {
    const { reducirFoto } = await import('./unirCaras');
    return reducirFoto(archivo);
  }
  if (archivo.type === 'application/pdf' || /\.pdf$/i.test(archivo.name || '')) {
    const { comprimirPdf } = await import('./comprimirPdf');
    return comprimirPdf(archivo);
  }
  return archivo;
}

export async function subirDocumento(archivoOriginal, entidad) {
  validarTamano(archivoOriginal);
  const archivo = await reducirAntesDeSubir(archivoOriginal);

  // 1. Permiso de subida
  const preparado = await postJson({ paso: 'preparar', nombre: archivo.name, ...entidad }, 'No se pudo preparar la subida');

  // 2. Archivo directo al almacenamiento
  try {
    await subirArchivoDirecto(preparado, archivo);
  } catch (err) {
    // TypeError = el navegador no logró conectarse (red, CORS)
    if (preparado.proveedor === 'sharepoint' && err instanceof TypeError && archivo.size <= MAXIMO_ENVIO_CLASICO) {
      return subirClasico(archivo, entidad);
    }
    throw err;
  }
  const { ruta } = preparado;

  // 3. Registro del documento (OCR de la fecha incluido)
  return postJson({ paso: 'confirmar', ruta, ...entidad }, 'No se pudo registrar el documento');
}

/**
 * Sube la factura / prueba de un mantenimiento. Devuelve { ruta, nombre }
 * para enviarlos al registrar (POST) o adjuntar (PATCH) el mantenimiento
 * en /api/vehiculos/[id]/mantenimientos.
 */
export async function subirSoporteMantenimiento(archivoOriginal, vehiculoId) {
  validarTamano(archivoOriginal);
  const archivo = await reducirAntesDeSubir(archivoOriginal);
  const url = `/api/vehiculos/${vehiculoId}/mantenimientos`;
  const preparado = await postJson(
    { paso: 'preparar_soporte', nombre: archivo.name },
    'No se pudo preparar la subida del soporte',
    url
  );
  await subirArchivoDirecto(preparado, archivo);
  return { ruta: preparado.ruta, nombre: archivo.name };
}
