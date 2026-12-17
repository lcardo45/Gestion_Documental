// ============================================================
// API: /api/documentos/[id]/archivo
// GET -> abre el archivo de un documento (solo personal con sesión).
//        ?descargar=1 fuerza la descarga en vez de verlo en el navegador.
//        ?modo=vista  -> JSON { url, tipo, nombre } para el visor
//                        /ver-documento/[id].
//   Perfil SST: solo puede VER. No se le permite ?descargar=1 y si abre
//   este enlace directo se le manda al visor (sin barra de descarga).
//
// Dónde está el archivo lo dice url_archivo (lib/almacenamiento):
//   - Supabase: enlace FIRMADO que vence en 5 minutos (60 s para el
//     visor); el bucket "documentos" es privado.
//   - SharePoint: se redirige a /api/documentos/[id]/contenido, que pasa
//     el archivo por nuestro servidor (verifica sesión y alcance en cada
//     apertura). El navegador nunca recibe una URL de SharePoint.
// ============================================================
import { prepararArchivoDocumento, tipoArchivo } from '@/lib/archivoDocumento';
import { urlTemporal } from '@/lib/almacenamiento';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const parametros = new URL(request.url).searchParams;
  const descargar = parametros.get('descargar') === '1';
  const vista = parametros.get('modo') === 'vista';

  const r = await prepararArchivoDocumento(request, params.id, { descargar, vista });
  if (r.respuesta) return r.respuesta;
  const { documento, nombreTipo, ubicacion } = r;

  if (!ubicacion) {
    if (!/^https?:\/\//i.test(String(documento.url_archivo || ''))) {
      return NextResponse.json({ error: 'Este documento no tiene un archivo válido.' }, { status: 404 });
    }
    // Archivo que no está en nuestro almacenamiento (ej: datos de prueba / importados)
    if (vista) return NextResponse.json({ url: documento.url_archivo, tipo: tipoArchivo(documento.url_archivo), nombre: nombreTipo });
    return NextResponse.redirect(documento.url_archivo);
  }

  const ruta = ubicacion.ruta;
  const tipo = tipoArchivo(ruta);

  // SharePoint: el contenido sale por nuestra propia ruta
  if (ubicacion.proveedor === 'sharepoint') {
    const contenido = `/api/documentos/${documento.id}/contenido`;
    if (vista) return NextResponse.json({ url: contenido, tipo, nombre: nombreTipo }, { headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.redirect(new URL(`${contenido}${descargar ? '?descargar=1' : ''}`, request.url));
  }

  const extension = ruta.includes('.') ? ruta.slice(ruta.lastIndexOf('.')) : '';
  const nombreDescarga = `${nombreTipo}${extension}`;

  let url;
  try {
    url = await urlTemporal(ubicacion, { segundos: vista ? 60 : 300, descargarComo: descargar ? nombreDescarga : undefined });
  } catch (errorFirma) {
    return NextResponse.json({ error: errorFirma.message }, { status: 500 });
  }
  if (vista) return NextResponse.json({ url, tipo, nombre: nombreTipo }, { headers: { 'Cache-Control': 'no-store' } });
  return NextResponse.redirect(url);
}
