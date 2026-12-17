// ============================================================
// API: /api/dashboard/resumen
// Tarjetas gerenciales del dashboard. Respeta el alcance del rol
// (coordinador y auxiliar -> sus negocios asignados) y el filtro de
// operación/regional (?area=T1&ciudad=Medellín) y los de la barra de
// filtros (?placa=&negocio_id=&tipo_vehiculo=&tipo_documento_id=&dias_max=).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { ROLES_DASHBOARD } from '@/lib/roles';
import { obtenerAlcance, aplicarAlcance, leerFiltroRegional, traerTodas } from '@/lib/alcance';
import { leerFiltrosDashboard, filtrarVehiculos, filtrarDocumentos } from '@/lib/filtrosDashboard';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ROLES_DASHBOARD);
  if (errorSesion) return errorSesion;

  try {
    const { searchParams } = new URL(request.url);
    const filtro = leerFiltroRegional(searchParams);
    const f = leerFiltrosDashboard(searchParams);
    const alcance = await obtenerAlcance(sesion.perfil, filtro);

    const [vehiculos, documentos, cumplimiento] = await Promise.all([
      traerTodas(() =>
        aplicarAlcance(
          filtrarVehiculos(
            supabaseAdmin.from('vehiculos').select('id, estado_validacion, conductor_id').order('id'),
            f
          ),
          alcance
        )
      ),
      traerTodas(() =>
        aplicarAlcance(
          filtrarDocumentos(
            supabaseAdmin
              .from('vista_documentos_por_vencer')
              .select('documento_id, dias_restantes, dias_alerta_previa')
              .order('documento_id'),
            f
          ),
          alcance
        )
      ),
      traerTodas(() => supabaseAdmin.from('vista_cumplimiento_hdv').select('vehiculo_id, cumplimiento_pct').order('vehiculo_id')),
    ]);

    const idsVehiculos = new Set(vehiculos.map((v) => v.id));
    const cumplimientoVisible = cumplimiento.filter((c) => idsVehiculos.has(c.vehiculo_id));
    const idsConductores = Array.from(new Set(vehiculos.map((v) => v.conductor_id).filter(Boolean)));

    let conductoresAprobados = 0;
    if (idsConductores.length > 0) {
      const { count } = await supabaseAdmin
        .from('conductores')
        .select('id', { count: 'exact', head: true })
        .in('id', idsConductores)
        .eq('estado_validacion', 'aprobado');
      conductoresAprobados = count || 0;
    }

    const resumen = {
      flota_activa: vehiculos.filter((v) => v.estado_validacion === 'aprobado').length,
      vehiculos_en_validacion: vehiculos.filter((v) => ['pendiente', 'en_revision', 'revision_adm'].includes(v.estado_validacion)).length,
      documentos_vencidos: documentos.filter((d) => d.dias_restantes < 0).length,
      documentos_por_vencer: documentos.filter(
        (d) => d.dias_restantes >= 0 && d.dias_restantes <= (d.dias_alerta_previa ?? 5)
      ).length,
      conductores_aprobados: conductoresAprobados,
      cumplimiento_hdv_promedio: cumplimientoVisible.length
        ? Math.round(cumplimientoVisible.reduce((s, c) => s + Number(c.cumplimiento_pct), 0) / cumplimientoVisible.length)
        : null,
    };

    return NextResponse.json({ resumen });
  } catch (err) {
    console.error('Error en /api/dashboard/resumen:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
