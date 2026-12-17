// ============================================================
// API: /api/documentos/eliminados
// GET -> últimos documentos eliminados de un registro, con quién, cuándo
//        y por qué. ?vehiculo_id= | ?conductor_id= | ?propietario_id=
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const ENTIDADES = { vehiculo_id: 'vehiculo', conductor_id: 'conductor', propietario_id: 'propietario' };

export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const { searchParams } = new URL(request.url);
  const columna = Object.keys(ENTIDADES).find((c) => searchParams.get(c));
  if (!columna) return NextResponse.json({ error: 'Indica el registro.' }, { status: 400 });
  const id = searchParams.get(columna);

  const registro = await traerEnAlcance(sesion.perfil, ENTIDADES[columna], id);
  if (registro === false) return NextResponse.json({ error: 'Este registro no pertenece a tu operación.' }, { status: 403 });

  const { data, error } = await supabaseAdmin
    .from('documentos_eliminados')
    .select('id, tipo_documento, motivo, eliminado_por, eliminado_en')
    .eq(columna, id)
    .order('eliminado_en', { ascending: false })
    .limit(30);
  // Si la migración aún no corre, no hay historial que mostrar
  if (error) return NextResponse.json({ eliminados: [] });
  return NextResponse.json({ eliminados: data || [] });
}
