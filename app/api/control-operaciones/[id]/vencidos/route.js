// ============================================================
// API: /api/control-operaciones/[id]/vencidos
// GET -> documentos vencidos del registro (vehículo, propietario y
//        conductor). Se muestran al pasar a Spot y al reactivar.
// ============================================================
import { requerirSesion } from '@/lib/auth';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import { checklistVehiculos, listarVencidos } from '@/lib/documentos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  try {
    const vehiculo = await traerEnAlcance(sesion.perfil, 'vehiculo', params.id);
    if (vehiculo === null) return NextResponse.json({ error: 'Vehículo no encontrado.' }, { status: 404 });
    if (vehiculo === false) return NextResponse.json({ error: 'Este vehículo no pertenece a tu operación.' }, { status: 403 });

    const filas = (await checklistVehiculos([vehiculo], { incluirConductor: true })).get(vehiculo.id) || [];
    return NextResponse.json({ vencidos: listarVencidos(filas) });
  } catch (err) {
    console.error('Error en vencidos:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
