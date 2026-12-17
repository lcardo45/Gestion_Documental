// ============================================================
// API: /api/vehiculos/[id]/checklist-documentos
// GET -> lista completa de documentos que este vehículo DEBERÍA tener
//        (los suyos + los de su propietario + los de su conductor),
//        cruzada con los que ya subió, con su estado de revisión
//        (falta / por_aprobar / aprobado / rechazado / vencido) y el
//        contador de pendientes (solo obligatorios).
//        ?solo=vehiculo -> solo los documentos del vehículo (maestra de
//        vehículos: cada maestra muestra únicamente los suyos).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { negarFueraDeAlcance } from '@/lib/alcanceEntidad';
import { requerirSesion } from '@/lib/auth';
import { checklistVehiculos, resumirChecklist } from '@/lib/documentos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;
  const fuera = await negarFueraDeAlcance(sesion.perfil, 'vehiculo', params.id);
  if (fuera) return fuera;

  try {
    const { data: vehiculo, error: errorVehiculo } = await supabaseAdmin
      .from('vehiculos')
      .select('id, propietario_id, conductor_id, estado_validacion, creado_cam, creado_cam_por, creado_cam_en')
      .eq('id', params.id)
      .single();

    if (errorVehiculo) return NextResponse.json({ error: errorVehiculo.message }, { status: 500 });

    const soloVehiculo = new URL(request.url).searchParams.get('solo') === 'vehiculo';
    const checklist =
      (await checklistVehiculos([vehiculo], soloVehiculo ? { roles: ['vehiculo'] } : {})).get(vehiculo.id) || [];

    return NextResponse.json({
      checklist,
      resumen: resumirChecklist(checklist),
      etapa: vehiculo.estado_validacion,
      puede_aprobar_documentos: vehiculo.estado_validacion === 'aprobado',
      creado_cam: { valor: vehiculo.creado_cam, por: vehiculo.creado_cam_por, en: vehiculo.creado_cam_en },
    });
  } catch (err) {
    console.error('Error en checklist-documentos:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
