// ============================================================
// API: /api/vehiculos/[id]/desactivar/route.js
// Desactivación lógica de vehículos (Soft Delete)
// Acceso: 'admin' y 'coordinador' (este último, solo en sus negocios)
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { obtenerAlcance } from '@/lib/alcance';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function PATCH(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  // 1. Solo admin o coordinador
  const { error: errorSesion, sesion } = await requerirSesion(request, ['admin', 'coordinador']);
  if (errorSesion) return errorSesion;

  const { id } = params;
  const perfil = sesion.perfil;

  try {
    // 2. El coordinador solo desactiva vehículos de sus negocios
    if (perfil.rol === 'coordinador') {
      const [{ data: vehiculo }, alcance] = await Promise.all([
        supabaseAdmin.from('vehiculos').select('negocio_id').eq('id', id).maybeSingle(),
        obtenerAlcance(perfil),
      ]);
      if (!vehiculo || !alcance.ids.includes(vehiculo.negocio_id)) {
        return NextResponse.json(
          { error: 'No tienes permiso para desactivar vehículos fuera de tus negocios.' },
          { status: 403 }
        );
      }
    }

    // 3. Ocultar / Desactivar vehículo
    const { error: errorUpdate } = await supabaseAdmin
      .from('vehiculos')
      .update({ activo: false })
      .eq('id', id);

    if (errorUpdate) throw errorUpdate;

    return NextResponse.json({
      ok: true,
      mensaje: 'El vehículo ha sido desactivado correctamente.',
    });
  } catch (err) {
    console.error('Error al desactivar vehículo:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}