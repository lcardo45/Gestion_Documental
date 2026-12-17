// ============================================================
// API: /api/negocios/[id]  (solo admin)
// PATCH -> edita una operación: { nombre?, ciudad?, area?, direccion?, activo? }
//   - Desactivar no borra nada: la operación deja de salir en selectores
//     y filtros; los vehículos que la tengan la conservan.
//   - No deja crear un duplicado (mismo nombre + ciudad + área).
// No hay DELETE: los vehículos, usuarios e historial apuntan a ella.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { validarOperacion, claveOperacion } from '@/lib/operaciones';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function PATCH(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;

  const body = await request.json().catch(() => ({}));
  const { data: actual, error: errorActual } = await supabaseAdmin
    .from('negocios')
    .select('id, nombre, ciudad, area, direccion, activo')
    .eq('id', params.id)
    .maybeSingle();
  if (errorActual) return NextResponse.json({ error: errorActual.message }, { status: 500 });
  if (!actual) return NextResponse.json({ error: 'Operación no encontrada.' }, { status: 404 });

  const cambios = {};
  const tocaDatos = ['nombre', 'ciudad', 'area', 'direccion'].some((c) => c in body);
  if (tocaDatos) {
    const { error, datos } = validarOperacion({ ...actual, ...body }, { ciudadAnterior: actual.ciudad });
    if (error) return NextResponse.json({ error }, { status: 400 });
    Object.assign(cambios, datos);

    const { data: otras, error: errorOtras } = await supabaseAdmin.from('negocios').select('id, nombre, ciudad, area').neq('id', actual.id);
    if (errorOtras) return NextResponse.json({ error: errorOtras.message }, { status: 500 });
    if ((otras || []).some((n) => claveOperacion(n) === claveOperacion(datos))) {
      return NextResponse.json({ error: `Ya existe la operación ${datos.nombre} · ${datos.ciudad} · ${datos.area}.` }, { status: 409 });
    }
  }
  if ('activo' in body) cambios.activo = body.activo === true;
  if (Object.keys(cambios).length === 0) return NextResponse.json({ error: 'No hay cambios.' }, { status: 400 });

  const { data, error } = await supabaseAdmin.from('negocios').update(cambios).eq('id', actual.id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ negocio: data });
}
