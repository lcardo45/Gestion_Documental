// ============================================================
// API: /api/propietarios/[id]/terceros/[terceroId]
// PATCH  -> edita el nombre y documento del tercero y/o qué vehículos le
//           pagan a él { nombre_completo?, numero_documento?, vehiculo_ids? }
//           (vehiculo_ids reemplaza la lista: los que salen vuelven a
//           pagarle al propietario).
// DELETE -> lo borra, solo si no tiene documentos (sus vehículos vuelven a
//           pagarle al propietario). Si tiene documentos, se le quitan los
//           vehículos y ya no se le piden.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import { leerDatosTercero, asignarVehiculos, mensajeDuplicado } from '@/lib/tercerosAutorizados';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** Propietario en alcance + el tercero, que debe ser suyo. */
async function verificar(request, params) {
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return { respuesta: errorSesion };
  const propietario = await traerEnAlcance(sesion.perfil, 'propietario', params.id);
  if (propietario === null) return { respuesta: NextResponse.json({ error: 'Propietario no encontrado.' }, { status: 404 }) };
  if (propietario === false) {
    return { respuesta: NextResponse.json({ error: 'Este propietario no pertenece a tu operación.' }, { status: 403 }) };
  }
  const { data: tercero } = await supabaseAdmin
    .from('terceros_autorizados')
    .select('*')
    .eq('id', params.terceroId)
    .eq('propietario_id', propietario.id)
    .maybeSingle();
  if (!tercero) return { respuesta: NextResponse.json({ error: 'Tercero autorizado no encontrado.' }, { status: 404 }) };
  return { propietario, tercero };
}

export async function PATCH(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  try {
    const { respuesta, propietario, tercero } = await verificar(request, params);
    if (respuesta) return respuesta;
    const body = await request.json().catch(() => ({}));

    if ('nombre_completo' in body || 'numero_documento' in body) {
      const leido = leerDatosTercero({ ...tercero, ...body }, propietario);
      if (leido.error) return NextResponse.json({ error: leido.error }, { status: 400 });
      const { error } = await supabaseAdmin
        .from('terceros_autorizados')
        .update({ ...leido.datos, actualizado_en: new Date().toISOString() })
        .eq('id', tercero.id);
      if (error) {
        const duplicado = mensajeDuplicado(error);
        if (duplicado) return NextResponse.json({ error: duplicado }, { status: 400 });
        throw error;
      }
    }
    if ('vehiculo_ids' in body) {
      const errorVehiculos = await asignarVehiculos(propietario.id, tercero.id, body.vehiculo_ids);
      if (errorVehiculos) return NextResponse.json({ error: errorVehiculos }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Error en PATCH /api/propietarios/[id]/terceros/[terceroId]:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  try {
    const { respuesta, tercero } = await verificar(request, params);
    if (respuesta) return respuesta;

    const { count } = await supabaseAdmin
      .from('documentos')
      .select('id', { count: 'exact', head: true })
      .eq('tercero_autorizado_id', tercero.id);
    if (count > 0) {
      return NextResponse.json(
        {
          error:
            'Este tercero ya tiene documentos. Quítale los vehículos (quedan pagándole al propietario) y ya no se le pedirán.',
        },
        { status: 400 }
      );
    }
    const { error } = await supabaseAdmin.from('terceros_autorizados').delete().eq('id', tercero.id);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Error en DELETE /api/propietarios/[id]/terceros/[terceroId]:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
