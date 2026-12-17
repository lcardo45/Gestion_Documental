// ============================================================
// lib/plantillas.js — Maestra de plantillas (formatos para descargar:
// autorización de datos, contrato, manuales...).
//
// - Las descarga CUALQUIERA (también los propietarios en el registro),
//   salvo las marcadas "solo_internos" (ej. manuales internos), que piden
//   sesión iniciada.
// - Solo los administradores las suben, reemplazan, editan o eliminan.
// - Los archivos van a la carpeta plantillas/ del almacenamiento
//   (lib/almacenamiento: bucket privado "documentos" de Supabase o, si
//   está encendido, SharePoint). `ruta` guarda la referencia: 'plantillas/...'
//   (Supabase) o 'sharepoint:plantillas/...'. Supabase: enlaces firmados
//   de 5 minutos; SharePoint: el archivo pasa por el servidor.
// - La lista vive en la tabla `configuracion` (clave "plantillas", un
//   JSON pequeño): no ocupa una tabla nueva ni necesita migración.
// - Una plantilla puede ligarse a un tipo de documento (ej. el contrato
//   al "Contrato encargo a terceros firmado"): así su checklist ofrece
//   "Descargar plantilla" junto al documento.
// - La de clave "autorizacion_datos" es la que usa el registro de
//   propietarios nuevos (/api/plantillas/autorizacion-datos): se puede
//   reemplazar pero no eliminar.
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { ubicar, informacion, borrar, responderArchivo } from './almacenamiento';

export const CARPETA_PLANTILLAS = 'plantillas';
const CLAVE = 'plantillas';
const CLAVE_ANTIGUA = 'plantilla_autorizacion_datos'; // antes vivía sola en Configuración
export const CLAVE_AUTORIZACION = 'autorizacion_datos';

/** Lista completa (con la ruta del archivo: solo para el servidor). */
export async function leerPlantillas() {
  const { data, error } = await supabaseAdmin.from('configuracion').select('clave, valor').in('clave', [CLAVE, CLAVE_ANTIGUA]);
  if (error) throw error;
  const lista = data?.find((f) => f.clave === CLAVE)?.valor;
  if (Array.isArray(lista)) return lista;

  // Primera vez: se trae la plantilla de autorización que estaba en Configuración
  const antigua = data?.find((f) => f.clave === CLAVE_ANTIGUA)?.valor;
  if (!antigua?.ruta) return [];
  return [
    {
      // id fijo: hasta que se guarde la lista, cada lectura arma esta misma fila
      id: 'autorizacion-datos',
      clave: CLAVE_AUTORIZACION,
      nombre: 'Autorización de tratamiento de datos',
      descripcion: 'El propietario la descarga, la firma y la sube al registrarse.',
      tipo_documento_id: null,
      ruta: antigua.ruta,
      archivo: antigua.nombre || 'Autorizacion_tratamiento_de_datos.pdf',
      tamano: null,
      subido_por: antigua.subido_por || null,
      subido_en: antigua.subido_en || null,
    },
  ];
}

export async function guardarPlantillas(lista, quien) {
  const { error } = await supabaseAdmin
    .from('configuracion')
    .upsert({ clave: CLAVE, valor: lista, actualizado_por: quien, actualizado_en: new Date().toISOString() });
  if (error) throw error;
}

/** Versión pública (sin la ruta interna del archivo). */
export function plantillaPublica(p) {
  const { ruta: _ruta, ...resto } = p;
  void _ruta;
  return resto;
}

/** Respuesta de descarga (Supabase: enlace firmado de 5 min; SharePoint: por el servidor). */
export async function descargaPlantilla(p) {
  const respuesta = await responderArchivo(p.ruta, { nombre: p.archivo || 'plantilla', descargar: true });
  if (!respuesta) throw new Error('El archivo de la plantilla no está disponible.');
  return respuesta;
}

/** ¿La referencia es de la carpeta de plantillas? */
export function rutaDePlantillas(ruta) {
  const u = ubicar(ruta);
  return Boolean(u && u.ruta.startsWith(`${CARPETA_PLANTILLAS}/`) && !u.ruta.includes('..'));
}

/** ¿El archivo ya está subido? (al confirmar una subida) -> { tamano } o null */
export async function archivoExiste(ruta) {
  return informacion(ruta);
}

/** Plantillas: sin datos personales; en SharePoint va a la papelera. */
export async function borrarArchivo(ruta) {
  if (ruta) await borrar([ruta]).catch(() => {});
}
