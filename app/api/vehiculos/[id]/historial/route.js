// ============================================================
// API: /api/vehiculos/[id]/historial
// GET -> lista los cambios de conductor/propietario/negocio de un
//        vehículo, más recientes primero. Para la pantalla de
//        detalle del vehículo ("¿quién lo manejó antes?").
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { negarFueraDeAlcance } from '@/lib/alcanceEntidad';
import { requerirSesion } from '@/lib/auth';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;
  const fuera = await negarFueraDeAlcance(sesion.perfil, 'vehiculo', params.id);
  if (fuera) return fuera;

  const { data, error } = await supabaseAdmin
    .from('historial_asignaciones')
    .select('*')
    .eq('vehiculo_id', params.id)
    .order('creado_en', { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ historial: data });
}
