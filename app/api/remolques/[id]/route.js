// ============================================================
// API: /api/remolques/[id]
// PATCH -> corrige tipo / número de ejes o lo da de baja (solo admin).
//          Al darlo de baja se suelta del vehículo donde esté.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { TIPOS_REMOLQUE } from '@/lib/vehiculos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function PATCH(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;

  const body = await request.json().catch(() => ({}));
  const cambios = { actualizado_en: new Date().toISOString() };
  if ('tipo' in body) {
    if (!TIPOS_REMOLQUE.includes(body.tipo)) return NextResponse.json({ error: 'Tipo inválido.' }, { status: 400 });
    cambios.tipo = body.tipo;
  }
  if ('numero_ejes' in body) {
    const n = parseInt(body.numero_ejes, 10);
    if (!(n >= 1 && n <= 6)) return NextResponse.json({ error: 'Número de ejes inválido (1 a 6).' }, { status: 400 });
    cambios.numero_ejes = n;
  }
  if ('activo' in body) cambios.activo = Boolean(body.activo);

  if (cambios.activo === false) {
    const { error: errorSoltar } = await supabaseAdmin.from('vehiculos').update({ remolque_id: null }).eq('remolque_id', params.id);
    if (errorSoltar) return NextResponse.json({ error: errorSoltar.message }, { status: 500 });
  }
  const { data, error } = await supabaseAdmin.from('remolques').update(cambios).eq('id', params.id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ remolque: data });
}
