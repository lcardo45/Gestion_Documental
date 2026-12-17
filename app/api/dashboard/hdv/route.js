// ============================================================
// API: /api/dashboard/hdv
// GET -> descarga la plantilla HDV de TODOS los vehículos que se ven
//        en el dashboard con los filtros actuales (operación/regional,
//        placa, negocio, categoría). Una fila por vehículo, mismas
//        columnas que la plantilla oficial (lib/hojaDeVida.js).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { ROLES_DASHBOARD } from '@/lib/roles';
import { obtenerAlcance, aplicarAlcance, leerFiltroRegional, traerTodas } from '@/lib/alcance';
import { leerFiltrosDashboard, filtrarVehiculos } from '@/lib/filtrosDashboard';
import { generarPlantillaHdv, SELECT_VEHICULO_HDV } from '@/lib/hojaDeVida';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ROLES_DASHBOARD);
  if (errorSesion) return errorSesion;

  try {
    const { searchParams } = new URL(request.url);
    const alcance = await obtenerAlcance(sesion.perfil, leerFiltroRegional(searchParams));
    const f = leerFiltrosDashboard(searchParams);

    const vehiculos = await traerTodas(() =>
      aplicarAlcance(
        filtrarVehiculos(
          supabaseAdmin.from('vehiculos').select(SELECT_VEHICULO_HDV).order('placa').order('id'),
          f
        ),
        alcance
      )
    );

    const fecha = new Date().toISOString().slice(0, 10);
    return new NextResponse(await generarPlantillaHdv(vehiculos), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="HDV-flota-${fecha}.csv"`,
      },
    });
  } catch (err) {
    console.error('Error en /api/dashboard/hdv:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
