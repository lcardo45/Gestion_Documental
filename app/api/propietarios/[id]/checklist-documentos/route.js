// ============================================================
// API: /api/propietarios/[id]/checklist-documentos
// GET -> documentos que el propietario DEBERÍA tener, cruzados con los que
//        ya subió, con su estado de revisión y el contador de pendientes.
//        Los del propietario SIEMPRE los aprueba un administrador
//        (puede_aprobar_documentos = true solo para el rol admin).
// ============================================================
import { requerirSesion } from '@/lib/auth';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import { checklistPropietarios, resumirChecklist } from '@/lib/documentos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  try {
    const propietario = await traerEnAlcance(sesion.perfil, 'propietario', params.id);
    if (propietario === null) return NextResponse.json({ error: 'Propietario no encontrado.' }, { status: 404 });
    if (propietario === false) {
      return NextResponse.json({ error: 'Este propietario no pertenece a tu operación.' }, { status: 403 });
    }

    const checklist = (await checklistPropietarios([propietario])).get(propietario.id) || [];
    return NextResponse.json({
      checklist,
      resumen: resumirChecklist(checklist),
      puede_aprobar_documentos: sesion.perfil.rol === 'admin',
    });
  } catch (err) {
    console.error('Error en checklist de propietario:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
