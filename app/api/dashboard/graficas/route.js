// ============================================================
// API: /api/dashboard/graficas
// Datos de las gráficas del dashboard en una sola llamada.
// Respeta el alcance del rol, el filtro de operación/regional y los
// de la barra de filtros (placa, negocio, categoría, documento, días).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { ROLES_DASHBOARD } from '@/lib/roles';
import { obtenerAlcance, aplicarAlcance, leerFiltroRegional, traerTodas } from '@/lib/alcance';
import { leerFiltrosDashboard, filtrarVehiculos, filtrarDocumentos } from '@/lib/filtrosDashboard';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function contarPor(filas, clave) {
  const conteo = new Map();
  for (const f of filas) {
    const k = f[clave] || 'Sin definir';
    conteo.set(k, (conteo.get(k) || 0) + 1);
  }
  return Array.from(conteo, ([valor, total]) => ({ [clave]: valor, total }));
}

export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ROLES_DASHBOARD);
  if (errorSesion) return errorSesion;

  try {
    const { searchParams } = new URL(request.url);
    const filtro = leerFiltroRegional(searchParams);
    const f = leerFiltrosDashboard(searchParams);
    const alcance = await obtenerAlcance(sesion.perfil, filtro);

    const [vehiculos, documentos, cumplimiento, mantenimiento] = await Promise.all([
      traerTodas(() =>
        aplicarAlcance(
          filtrarVehiculos(
            supabaseAdmin
              .from('vehiculos')
              .select('id, placa, tipo_vehiculo, ambiente, estado_validacion, negocio_id')
              .order('id'),
            f
          ),
          alcance
        )
      ),
      traerTodas(() =>
        aplicarAlcance(
          filtrarDocumentos(
            supabaseAdmin.from('vista_documentos_por_vencer').select('tipo_documento, dias_restantes').order('documento_id'),
            f
          ),
          alcance
        )
      ),
      traerTodas(() => supabaseAdmin.from('vista_cumplimiento_hdv').select('*').order('vehiculo_id')),
      traerTodas(() => supabaseAdmin.from('vista_proximos_mantenimiento').select('*').order('vehiculo_id')),
    ]);

    const idsVehiculos = new Set(vehiculos.map((v) => v.id));

    // Composición por negocio: todos los negocios dentro del filtro (aunque tengan 0)
    const idsFiltrados = new Set(alcance.ids);
    let negociosVisibles = alcance.restringido
      ? alcance.negocios.filter((n) => idsFiltrados.has(n.id))
      : alcance.negocios;
    if (f.negocioIds.length) negociosVisibles = negociosVisibles.filter((n) => f.negocioIds.includes(n.id));
    // Un mismo negocio existe en varias ciudades (ej. Comercial Nutresa):
    // se agrupa por nombre y la cantidad cambia según la ciudad filtrada.
    const porNombre = new Map();
    for (const n of negociosVisibles) {
      const total = vehiculos.filter((v) => v.negocio_id === n.id).length;
      porNombre.set(n.nombre, (porNombre.get(n.nombre) || 0) + total);
    }
    const composicionNegocio = Array.from(porNombre, ([negocio, total_vehiculos]) => ({ negocio, total_vehiculos }));
    const sinNegocio = vehiculos.filter((v) => !v.negocio_id).length;
    if (sinNegocio > 0) composicionNegocio.push({ negocio: 'Sin negocio', ciudad: null, total_vehiculos: sinNegocio });

    const vencidos = documentos.filter((d) => d.dias_restantes < 0);

    return NextResponse.json({
      composicion_vehiculo: contarPor(vehiculos, 'tipo_vehiculo'),
      composicion_ambiente: contarPor(vehiculos, 'ambiente'),
      composicion_negocio: composicionNegocio,
      estado_validacion: contarPor(vehiculos, 'estado_validacion'),
      vencidos_por_tipo: contarPor(vencidos, 'tipo_documento')
        .map((f) => ({ tipo_documento: f.tipo_documento, total_vencidos: f.total }))
        .sort((a, b) => b.total_vencidos - a.total_vencidos),
      proximos_mantenimiento: mantenimiento.filter((m) => idsVehiculos.has(m.vehiculo_id)),
      cumplimiento_hdv: cumplimiento
        .filter((c) => idsVehiculos.has(c.vehiculo_id))
        .map((c) => ({ ...c, cumplimiento_pct: Number(c.cumplimiento_pct) }))
        .sort((a, b) => a.cumplimiento_pct - b.cumplimiento_pct)
        .slice(0, 10),
    });
  } catch (err) {
    console.error('Error en /api/dashboard/graficas:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
