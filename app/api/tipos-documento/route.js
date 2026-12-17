// ============================================================
// API: /api/tipos-documento
// GET -> lista el catálogo de tipos de documento (SOAT, ARL, etc.)
//        usado para poblar el filtro del dashboard y los formularios
//        públicos y privados de subida de documentos.
//
// Sin sesión (lo necesitan /registro y /plantillas): solo los ACTIVOS.
// ?todos=1 -> incluye los inactivos (ej. la encuesta de persona
//             natural); exige sesión de administrador.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const todos = new URL(request.url).searchParams.get('todos') === '1';
  if (todos) {
    const { error: errorSesion } = await requerirSesion(request, ['admin']);
    if (errorSesion) return errorSesion;
  }

  let consulta = supabaseAdmin.from('tipos_documento').select('*').order('nombre');
  if (!todos) consulta = consulta.not('activo', 'is', false); // activos y sin marcar
  const { data, error } = await consulta;

  if (error) {
    console.error('Error en GET /api/tipos-documento:', error.message);
    return NextResponse.json({ error: 'No se pudo cargar el catálogo de documentos.' }, { status: 500 });
  }
  return NextResponse.json({ tipos: data || [] });
}
