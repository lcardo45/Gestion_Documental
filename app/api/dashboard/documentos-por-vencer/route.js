// ============================================================
// API: /api/dashboard/documentos-por-vencer
// Documentos vencidos o por vencer (próximos 30 días) desde la vista
// 'vista_documentos_por_vencer'. Respeta el alcance del rol y acepta:
//   ?area=T1&ciudad=Medellín          (filtro operación/regional)
//   ?placa=&negocio_id=&tipo_vehiculo=&tipo_documento_id=&dias_max=
// Son los mismos nombres que envía components/dashboard/BarraFiltros.jsx
// (antes la API leía otros nombres y esos filtros no hacían nada).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { ROLES_DASHBOARD } from '@/lib/roles';
import { obtenerAlcance, aplicarAlcance, leerFiltroRegional, traerTodas } from '@/lib/alcance';
import { leerFiltrosDashboard, filtrarDocumentos } from '@/lib/filtrosDashboard';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ROLES_DASHBOARD);
  if (errorSesion) return errorSesion;

  const { searchParams } = new URL(request.url);
  const f = leerFiltrosDashboard(searchParams);

  try {
    const alcance = await obtenerAlcance(sesion.perfil, leerFiltroRegional(searchParams));

    const filas = await traerTodas(() => {
      const q = filtrarDocumentos(aplicarAlcance(supabaseAdmin.from('vista_documentos_por_vencer').select('*'), alcance), f);
      return q.order('fecha_vencimiento', { ascending: true }).order('documento_id');
    });

    const documentos = filas.map((d) => ({
      documento_id: d.documento_id,
      placa: d.placa,
      tipo_documento: d.tipo_documento,
      aplica_a: d.aplica_a,
      negocio: d.negocio ? `${d.negocio}${d.ciudad ? ` (${d.ciudad})` : ''}` : null,
      responsable: d.responsable,
      fecha_vencimiento: d.fecha_vencimiento,
      dias_restantes: d.dias_restantes,
    }));

    return NextResponse.json({ documentos });
  } catch (err) {
    console.error('Error en documentos-por-vencer:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
