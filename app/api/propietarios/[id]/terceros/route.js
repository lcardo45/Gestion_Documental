// ============================================================
// API: /api/propietarios/[id]/terceros   (pago a un tercero, por vehículo)
// POST -> registra un tercero autorizado del propietario
//         { nombre_completo, numero_documento, vehiculo_ids: [...] }
//         y deja esos vehículos pagándole a él. Desde ahí se le piden sus
//         documentos (los aprueba un administrador).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import { leerDatosTercero, asignarVehiculos, mensajeDuplicado } from '@/lib/tercerosAutorizados';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  try {
    const propietario = await traerEnAlcance(sesion.perfil, 'propietario', params.id);
    if (propietario === null) return NextResponse.json({ error: 'Propietario no encontrado.' }, { status: 404 });
    if (propietario === false) return NextResponse.json({ error: 'Este propietario no pertenece a tu operación.' }, { status: 403 });

    const body = await request.json().catch(() => ({}));
    const leido = leerDatosTercero(body, propietario);
    if (leido.error) return NextResponse.json({ error: leido.error }, { status: 400 });

    const { data: tercero, error } = await supabaseAdmin
      .from('terceros_autorizados')
      .insert({ propietario_id: propietario.id, ...leido.datos })
      .select()
      .single();
    if (error) {
      const duplicado = mensajeDuplicado(error);
      if (duplicado) return NextResponse.json({ error: duplicado }, { status: 400 });
      throw error;
    }

    const errorVehiculos = await asignarVehiculos(propietario.id, tercero.id, body.vehiculo_ids);
    if (errorVehiculos) {
      await supabaseAdmin.from('terceros_autorizados').delete().eq('id', tercero.id);
      return NextResponse.json({ error: errorVehiculos }, { status: 400 });
    }
    return NextResponse.json({ tercero }, { status: 201 });
  } catch (err) {
    console.error('Error en POST /api/propietarios/[id]/terceros:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
