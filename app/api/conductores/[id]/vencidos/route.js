// ============================================================
// API: /api/conductores/[id]/vencidos
// GET -> documentos vencidos del conductor. Se muestran al pasarlo a
//        Spot y al reactivarlo.
// ============================================================
import { requerirSesion } from '@/lib/auth';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import { checklistConductores, listarVencidos } from '@/lib/documentos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  try {
    const conductor = await traerEnAlcance(sesion.perfil, 'conductor', params.id);
    if (conductor === null) return NextResponse.json({ error: 'Conductor no encontrado.' }, { status: 404 });
    if (conductor === false) return NextResponse.json({ error: 'Este conductor no pertenece a tu operación.' }, { status: 403 });

    const filas = (await checklistConductores([conductor])).get(conductor.id) || [];
    return NextResponse.json({ vencidos: listarVencidos(filas) });
  } catch (err) {
    console.error('Error en vencidos del conductor:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
