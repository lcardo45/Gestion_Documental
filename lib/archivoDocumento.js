// ============================================================
// lib/archivoDocumento.js — Lo que comparten /api/documentos/[id]/archivo
// y /api/documentos/[id]/contenido: sesión, perfil SST (solo ver),
// alcance por negocio y dónde está el archivo.
// ============================================================
import { NextResponse } from 'next/server';
import { supabaseAdmin } from './supabaseAdmin';
import { negarDocumentoFueraDeAlcance } from './alcanceEntidad';
import { requerirSesion } from './auth';
import { ROLES_DASHBOARD, esSoloDashboard } from './roles';
import { ubicar } from './almacenamiento';

/** 'pdf' | 'imagen' | 'excel' | 'otro', según la extensión */
export function tipoArchivo(ruta) {
  const limpia = String(ruta || '').split('?')[0].toLowerCase();
  if (limpia.endsWith('.pdf')) return 'pdf';
  if (/\.(jpe?g|png|webp|gif|bmp|heic)$/.test(limpia)) return 'imagen';
  if (/\.(xlsx|xls)$/.test(limpia)) return 'excel';
  return 'otro';
}

/**
 * Verifica todo y trae el documento.
 * @returns {Promise<{respuesta: Response} | {documento, sesion, soloVer: boolean, nombreTipo: string, ubicacion: object|null}>}
 *   respuesta: la ruta debe devolverla tal cual (error o redirección al visor).
 */
export async function prepararArchivoDocumento(request, id, { descargar, vista, redirigirSoloVer = true }) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ROLES_DASHBOARD);
  if (errorSesion) return { respuesta: errorSesion };

  const soloVer = esSoloDashboard(sesion.perfil.rol);
  if (soloVer) {
    if (descargar) {
      return { respuesta: NextResponse.json({ error: 'Tu perfil solo puede ver los documentos, no descargarlos.' }, { status: 403 }) };
    }
    if (!vista && redirigirSoloVer) return { respuesta: NextResponse.redirect(new URL(`/ver-documento/${id}`, request.url)) };
  }

  const { data: documento, error } = await supabaseAdmin
    .from('documentos')
    .select('id, url_archivo, vehiculo_id, propietario_id, conductor_id, tipos_documento(nombre)')
    .eq('id', id)
    .maybeSingle();

  if (error) return { respuesta: NextResponse.json({ error: error.message }, { status: 500 }) };
  if (!documento) return { respuesta: NextResponse.json({ error: 'Documento no encontrado.' }, { status: 404 }) };
  const fuera = await negarDocumentoFueraDeAlcance(sesion.perfil, documento);
  if (fuera) return { respuesta: fuera };

  // Importados de las planillas (BBDD): tienen fecha pero aún no el PDF
  if (String(documento.url_archivo || '').startsWith('importado:')) {
    return {
      respuesta: NextResponse.json(
        { error: 'Este documento se importó de la planilla y todavía no tiene archivo. Súbelo con "Reemplazar".' },
        { status: 404 }
      ),
    };
  }

  return {
    documento,
    sesion,
    soloVer,
    nombreTipo: documento.tipos_documento?.nombre || 'documento',
    ubicacion: ubicar(documento.url_archivo),
  };
}
