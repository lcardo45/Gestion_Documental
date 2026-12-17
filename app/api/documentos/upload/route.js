// ============================================================
// API: /api/documentos/upload
// Sube un documento (SOAT, tecnomecánica, etc.) al almacenamiento de
// archivos (lib/almacenamiento: Supabase Storage o, si está encendido,
// SharePoint), corre el OCR para SUGERIR la fecha y crea el registro.
// Público para ser usado por /registro, /actualizar-documentos
// y el panel de administración.
//
// Vercel no acepta peticiones de más de 4,5 MB (error 413), así que el
// archivo NO pasa por aquí: va directo del navegador al almacenamiento
// (ver lib/subirDocumento.js), en dos pasos con JSON:
//   1. { paso: 'preparar', nombre, tipo_documento_id, <entidad>_id }
//      -> { ruta, url_subida, proveedor, fragmento? }
//         Supabase: permiso firmado de subida, un solo uso.
//         SharePoint: sesión de carga de Graph (por fragmentos).
//   2. El navegador sube el archivo a url_subida.
//   3. { paso: 'confirmar', ruta, tipo_documento_id, <entidad>_id }
//      -> crea el registro (OCR incluido) y responde como antes.
// Se sigue aceptando el envío clásico multipart (archivo en el cuerpo)
// para archivos pequeños.
// ============================================================
//
// QUIÉN PUEDE SUBIR (seguridad):
//   - Personal con sesión: solo a vehículos/personas de su alcance.
//   - Sin sesión: solo con un pase de carga (lib/paseCarga.js) que
//     incluya ese id; lo entregan buscar-flota y el registro público.
//   - Solo PDF o imágenes (Excel en los tipos que lo permiten, ver
//     lib/formatosDocumento.js), máximo 50 MB, y límite de intentos por IP.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { extraerFechaVencimiento } from '@/lib/ocr';
import { documentoPublico } from '@/lib/documentos';
import { obtenerSesion } from '@/lib/auth';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import { paseIncluye } from '@/lib/paseCarga';
import { limitarPorIp } from '@/lib/limiteIntentos';
import { extensionPermitida, mimePermitido, esExcel, formatosTexto } from '@/lib/formatosDocumento';
import {
  prepararSubidaDirecta, ubicar, informacion, descargar, subir, borrarDefinitivo, valorUrlArchivo,
} from '@/lib/almacenamiento';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_BYTES = 50 * 1024 * 1024;
// Formatos permitidos por tipo de documento: lib/formatosDocumento.js
// (PDF o imágenes; algunos, como la inspección física, también Excel).
// Sin SVG ni HTML ni .xlsm: podrían llevar código que se ejecuta al abrirlos.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ¿Quien llama puede subirle documentos a esta entidad?
 * @returns {Promise<string|null>} mensaje de error o null si puede
 */
async function verificarPermiso(request, entidad, pase) {
  const ids = [entidad.vehiculoId, entidad.propietarioId, entidad.conductorId].filter(Boolean);
  if (ids.length !== 1 || !UUID.test(ids[0]) || !UUID.test(String(entidad.tipoDocumentoId))) {
    return 'Datos del documento inválidos.';
  }
  const sesion = await obtenerSesion(request);
  if (sesion) {
    const tipo = entidad.vehiculoId ? 'vehiculo' : entidad.propietarioId ? 'propietario' : 'conductor';
    const registro = await traerEnAlcance(sesion.perfil, tipo, ids[0]);
    if (registro === null) return 'El registro no existe.';
    if (registro === false) return 'Este registro no pertenece a tu operación.';
    return null;
  }
  if (!paseIncluye(pase, ids[0])) {
    return 'Tu sesión de carga venció. Vuelve a consultar tu vehículo con la cédula y la placa.';
  }
  return null;
}

function nombreSeguro(nombre) {
  const limpio = String(nombre || 'archivo')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .slice(-120);
  return limpio || 'archivo';
}

function leerEntidad(origen) {
  const tipoDocumentoId = origen.tipo_documento_id || null;
  const vehiculoId = origen.vehiculo_id || null;
  const propietarioId = origen.propietario_id || null;
  const conductorId = origen.conductor_id || null;
  // Pago a tercero: documento del propietario ligado a uno de sus terceros autorizados
  const terceroAutorizadoId = origen.tercero_autorizado_id || null;
  const carpeta = vehiculoId || propietarioId || conductorId;
  return { tipoDocumentoId, vehiculoId, propietarioId, conductorId, terceroAutorizadoId, carpeta };
}

/** El tercero autorizado debe ser de ese mismo propietario. */
async function verificarTercero(entidad) {
  if (!entidad.terceroAutorizadoId) return null;
  if (!entidad.propietarioId || !UUID.test(String(entidad.terceroAutorizadoId))) return 'Tercero autorizado inválido.';
  const { data } = await supabaseAdmin
    .from('terceros_autorizados')
    .select('propietario_id')
    .eq('id', entidad.terceroAutorizadoId)
    .maybeSingle();
  if (!data || data.propietario_id !== entidad.propietarioId) return 'El tercero autorizado no es de este propietario.';
  return null;
}

const FALTAN_DATOS = 'Se requiere archivo, tipo_documento_id y (vehiculo_id, propietario_id o conductor_id)';

/** Nombre del tipo de documento (decide qué formatos acepta). null si no existe. */
async function nombreTipo(tipoDocumentoId) {
  if (!UUID.test(String(tipoDocumentoId || ''))) return null;
  const { data } = await supabaseAdmin.from('tipos_documento').select('nombre').eq('id', tipoDocumentoId).maybeSingle();
  return data?.nombre ?? null;
}

const noPermitido = (tipo) =>
  NextResponse.json({ error: `Archivo no permitido: solo ${formatosTexto(tipo)} de máximo 50 MB.` }, { status: 400 });

// Lee la fecha con OCR y crea el registro del documento.
// ubicacion = { proveedor, ruta } (lib/almacenamiento)
async function registrarDocumento({ buffer, esPdf, ubicacion, entidad }) {
  const ruta = ubicacion.ruta;
  // url_archivo dice DÓNDE está el archivo (lib/almacenamiento -> ubicar):
  //   Supabase: la URL con formato "público", solo como referencia de la
  //   ruta (el bucket es PRIVADO: esa URL no abre el archivo).
  //   SharePoint: 'sharepoint:<ruta>'.
  // Para verlo, el personal usa /api/documentos/[id]/archivo.

  let fechaVencimiento = null;
  let confianza = 0;
  // Un Excel no se lee con OCR (no es imagen ni PDF): se guarda tal cual
  const excel = esExcel(ruta);
  if (!excel) {
    try {
      const resultadoOcr = await extraerFechaVencimiento(buffer, esPdf);
      const fechaDetectada = resultadoOcr.fechaVencimiento;
      const yaEstariaVencida = fechaDetectada && new Date(fechaDetectada) < new Date();
      fechaVencimiento = yaEstariaVencida ? null : fechaDetectada;
      confianza = resultadoOcr.confianza;
    } catch (errorOcr) {
      console.error('OCR falló, se guardará el documento sin fecha automática:', errorOcr.message);
    }
  }

  const { data, error } = await supabaseAdmin
    .from('documentos')
    .insert({
      tipo_documento_id: entidad.tipoDocumentoId,
      vehiculo_id: entidad.vehiculoId,
      propietario_id: entidad.propietarioId,
      conductor_id: entidad.conductorId,
      ...(entidad.terceroAutorizadoId ? { tercero_autorizado_id: entidad.terceroAutorizadoId } : {}),
      url_archivo: valorUrlArchivo(ubicacion),
      fecha_vencimiento: fechaVencimiento,
      origen_fecha: fechaVencimiento ? 'ocr' : 'manual',
      confianza_ocr: confianza,
      validado_por_humano: false,
    })
    .select()
    .single();

  if (error) {
    console.error('No se pudo registrar el documento:', error.message);
    return NextResponse.json({ error: 'No se pudo registrar el documento. Intenta de nuevo.' }, { status: 500 });
  }

  return NextResponse.json(
    {
      // Endpoint público (registro / actualizar documentos): sin la ruta del archivo
      documento: documentoPublico(data),
      aviso: excel
        ? 'Archivo de Excel guardado.'
        : fechaVencimiento
          ? `Fecha detectada automáticamente: ${fechaVencimiento}`
          : 'No se pudo detectar la fecha automáticamente. Queda pendiente por confirmación manual.',
    },
    { status: 201 }
  );
}

export async function POST(request) {
  const bloqueo = await limitarPorIp(request, 'subir-documento', 60, 15);
  if (bloqueo) return bloqueo;
  try {
    const esJson = (request.headers.get('content-type') || '').includes('application/json');

    // ---------- Flujo en dos pasos (archivo directo al almacenamiento) ----------
    if (esJson) {
      const body = await request.json().catch(() => ({}));
      const entidad = leerEntidad(body);
      if (!entidad.tipoDocumentoId || !entidad.carpeta) {
        return NextResponse.json({ error: FALTAN_DATOS }, { status: 400 });
      }
      const sinPermiso = (await verificarPermiso(request, entidad, body.pase_carga)) || (await verificarTercero(entidad));
      if (sinPermiso) return NextResponse.json({ error: sinPermiso }, { status: 403 });

      const tipo = await nombreTipo(entidad.tipoDocumentoId);
      if (!tipo) return NextResponse.json({ error: 'Tipo de documento inválido.' }, { status: 400 });

      if (body.paso === 'preparar') {
        if (!extensionPermitida(body.nombre, tipo)) {
          return NextResponse.json({ error: `Solo se aceptan archivos ${formatosTexto(tipo)}.` }, { status: 400 });
        }
        const ruta = `${entidad.carpeta}/${Date.now()}_${nombreSeguro(body.nombre)}`;
        try {
          return NextResponse.json(await prepararSubidaDirecta(ruta));
        } catch (errorPreparar) {
          console.error('No se pudo preparar la subida:', errorPreparar.message);
          return NextResponse.json({ error: 'No se pudo preparar la subida. Intenta de nuevo.' }, { status: 500 });
        }
      }

      if (body.paso === 'confirmar') {
        // body.ruta es la referencia que entregó 'preparar' (Supabase o 'sharepoint:...')
        const ubicacion = ubicar(body.ruta);
        const ruta = ubicacion?.ruta || '';
        // Solo rutas de la carpeta de esa misma entidad
        if (!ubicacion || !ruta.startsWith(`${entidad.carpeta}/`) || ruta.includes('..')) {
          return NextResponse.json({ error: 'Ruta de archivo inválida.' }, { status: 400 });
        }
        const info = await informacion(ubicacion);
        if (!info) {
          return NextResponse.json({ error: 'El archivo no terminó de subir. Intenta de nuevo.' }, { status: 400 });
        }
        // El permiso de subida no limita tamaño ni tipo: se revisa aquí y,
        // si no sirve, el archivo se borra (definitivo: puede traer datos personales)
        if (info.tamano > MAX_BYTES || !extensionPermitida(ruta, tipo)) {
          await borrarDefinitivo([ubicacion]);
          return noPermitido(tipo);
        }
        const archivo = await descargar(ubicacion);
        if (!archivo) {
          return NextResponse.json({ error: 'El archivo no terminó de subir. Intenta de nuevo.' }, { status: 400 });
        }
        const esPdf = archivo.tipo === 'application/pdf' || ruta.toLowerCase().endsWith('.pdf');
        return registrarDocumento({ buffer: archivo.buffer, esPdf, ubicacion, entidad });
      }

      return NextResponse.json({ error: 'Paso inválido.' }, { status: 400 });
    }

    // ---------- Envío clásico multipart (archivos pequeños) ----------
    const formData = await request.formData();
    // Soporta tanto 'file' como 'archivo' en la petición de FormData
    const archivo = formData.get('file') || formData.get('archivo');
    const entidad = leerEntidad({
      tipo_documento_id: formData.get('tipo_documento_id'),
      vehiculo_id: formData.get('vehiculo_id'),
      propietario_id: formData.get('propietario_id'),
      conductor_id: formData.get('conductor_id'),
      tercero_autorizado_id: formData.get('tercero_autorizado_id'),
    });
    if (!archivo || !entidad.tipoDocumentoId || !entidad.carpeta) {
      return NextResponse.json({ error: FALTAN_DATOS }, { status: 400 });
    }
    const sinPermiso =
      (await verificarPermiso(request, entidad, formData.get('pase_carga'))) || (await verificarTercero(entidad));
    if (sinPermiso) return NextResponse.json({ error: sinPermiso }, { status: 403 });
    const tipo = await nombreTipo(entidad.tipoDocumentoId);
    if (!tipo) return NextResponse.json({ error: 'Tipo de documento inválido.' }, { status: 400 });
    if (archivo.size > MAX_BYTES || !extensionPermitida(archivo.name, tipo) || !mimePermitido(archivo.type, tipo)) {
      return noPermitido(tipo);
    }

    const buffer = Buffer.from(await archivo.arrayBuffer());
    const ruta = `${entidad.carpeta}/${Date.now()}_${nombreSeguro(archivo.name)}`;
    let ubicacion;
    try {
      ubicacion = await subir(ruta, buffer, { tipo: archivo.type });
    } catch (errorSubida) {
      console.error('Error subiendo el archivo:', errorSubida.message);
      return NextResponse.json({ error: 'No se pudo subir el archivo. Intenta de nuevo.' }, { status: 500 });
    }

    const esPdf = archivo.type === 'application/pdf' || archivo.name?.toLowerCase().endsWith('.pdf');
    return registrarDocumento({ buffer, esPdf, ubicacion, entidad });
  } catch (err) {
    console.error('Error general en POST /api/documentos/upload:', err);
    return NextResponse.json({ error: 'No se pudo subir el documento. Intenta de nuevo.' }, { status: 500 });
  }
}
