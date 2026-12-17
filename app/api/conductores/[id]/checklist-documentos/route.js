// ============================================================
// API: /api/conductores/[id]/checklist-documentos
// GET -> documentos que el conductor DEBERÍA tener, cruzados con los
//        que ya subió, con su estado de revisión y el contador de
//        pendientes (solo obligatorios).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { obtenerAlcance, conductorEnAlcance, vehiculosDePersona } from '@/lib/alcance';
import { checklistConductores, resumirChecklist } from '@/lib/documentos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  try {
    const { data: conductor, error } = await supabaseAdmin
      .from('conductores')
      .select(`id, ciudad, tipo, ${vehiculosDePersona('negocio_id, activo')}`)
      .eq('id', params.id)
      .maybeSingle();
    if (error) throw error;
    if (!conductor) return NextResponse.json({ error: 'Conductor no encontrado.' }, { status: 404 });

    const alcance = await obtenerAlcance(sesion.perfil);
    if (!conductorEnAlcance(alcance, conductor)) {
      return NextResponse.json({ error: 'Este conductor no pertenece a tu operación.' }, { status: 403 });
    }

    const checklist = (await checklistConductores([conductor])).get(conductor.id) || [];
    // Auxiliar: también los documentos que le faltan para pasar a conductor
    // (licencia, examen), aparte para que no cuenten en su resumen
    const paraConductor =
      conductor.tipo === 'auxiliar'
        ? ((await checklistConductores([{ ...conductor, tipo: 'conductor' }])).get(conductor.id) || []).filter(
            (f) => f.tipo_documento.aplica_auxiliar === false
          )
        : [];
    return NextResponse.json({
      checklist,
      resumen: resumirChecklist(checklist),
      para_conductor: paraConductor,
      // Los documentos del conductor los aprueba un administrador (Servicios ADM)
      puede_aprobar_documentos: sesion.perfil.rol === 'admin',
    });
  } catch (err) {
    console.error('Error en checklist de conductor:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
