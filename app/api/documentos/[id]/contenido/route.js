// ============================================================
// API: /api/documentos/[id]/contenido
// GET -> el archivo de un documento, pasado por nuestro servidor como
//        flujo (streaming). Es como se ven y descargan los archivos que
//        están en SharePoint (ver lib/almacenamiento/index.js): el
//        navegador nunca recibe la URL pre-autenticada de SharePoint.
//        ?descargar=1 -> descarga (attachment) con el nombre del tipo.
//
// Mismas reglas que /api/documentos/[id]/archivo: sesión, alcance por
// negocio, y el perfil SST solo VE (sin ?descargar=1). El visor
// /ver-documento/[id] la muestra en un iframe: next.config.mjs le permite
// enmarcarse en la propia app (frame-ancestors 'self').
//
// Las respuestas en flujo no tienen el límite de 4,5 MB de Vercel.
// ============================================================
import { prepararArchivoDocumento } from '@/lib/archivoDocumento';
import { responderArchivo } from '@/lib/almacenamiento';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const descargar = new URL(request.url).searchParams.get('descargar') === '1';

  // Sin redirección al visor: el propio visor del perfil SST carga esta ruta
  const r = await prepararArchivoDocumento(request, params.id, { descargar, vista: !descargar, redirigirSoloVer: false });
  if (r.respuesta) return r.respuesta;
  const { nombreTipo, ubicacion } = r;
  if (!ubicacion) return NextResponse.json({ error: 'Este documento no tiene archivo en el almacenamiento.' }, { status: 404 });

  const extension = ubicacion.ruta.includes('.') ? ubicacion.ruta.slice(ubicacion.ruta.lastIndexOf('.')) : '';
  try {
    const respuesta = await responderArchivo(ubicacion, { nombre: `${nombreTipo}${extension}`, descargar, segundos: 60 });
    return respuesta || NextResponse.json({ error: 'No se encontró el archivo.' }, { status: 404 });
  } catch (err) {
    console.error('Error en GET /api/documentos/[id]/contenido:', err.message);
    return NextResponse.json({ error: 'No se pudo abrir el archivo. Intenta de nuevo.' }, { status: 500 });
  }
}
