// ============================================================
// API: /api/dashboard/seguimiento-ruta — Seguimiento de ruta
// (Celuweb + ControlT + costo de SAP). Ver lib/seguimientoRuta.js.
//
// GET                 -> viajes de hoy EN VIVO (renovado cada 15 min,
//                        compartido por todos los usuarios)
// GET ?fecha=AAAA-MM-DD -> viajes de ese día desde el historial (viajes_ruta)
//
// Aplica el alcance del rol, la regional/operación y la barra de filtros
// del dashboard (placa, negocio, categoría; servicio=spot = solo Spot).
// El costo de la ruta se lee siempre de la base (lo carga /api/costos-ruta).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { ROLES_DASHBOARD } from '@/lib/roles';
import { obtenerAlcance, leerFiltroRegional, traerTodas } from '@/lib/alcance';
import { leerFiltrosDashboard } from '@/lib/filtrosDashboard';
import { seguimientoCacheado, costoPorServir, MINUTOS_CACHE_SEGUIMIENTO } from '@/lib/seguimientoRuta';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function costosDe(transportes) {
  const mapa = new Map();
  for (let i = 0; i < transportes.length; i += 300) {
    const { data, error } = await supabaseAdmin
      .from('viajes_ruta')
      .select('transporte, costo_ruta')
      .in('transporte', transportes.slice(i, i + 300))
      .not('costo_ruta', 'is', null);
    if (error) break; // sin la migración todavía: el seguimiento sigue sin costos
    (data || []).forEach((f) => mapa.set(f.transporte, Number(f.costo_ruta)));
  }
  return mapa;
}

/** Viajes de un día pasado, desde el historial. */
async function viajesDelHistorial(fecha) {
  const filas = await traerTodas(() =>
    supabaseAdmin
      .from('viajes_ruta')
      .select('*, vehiculos(tipo_vehiculo, activo), negocios(nombre, ciudad)')
      .eq('fecha', fecha)
      .order('transporte')
  );
  return filas.map(({ vehiculos, negocios, ...f }) => ({
    ...f,
    negocio: negocios ? `${negocios.nombre} (${negocios.ciudad})` : null,
    tipo_vehiculo: vehiculos?.tipo_vehiculo || null,
    spot: vehiculos?.activo === false,
    en_celuweb: (f.docs_total || 0) > 0 || Boolean(f.inicio),
    alertas: f.alertas || [],
  }));
}

export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ROLES_DASHBOARD);
  if (errorSesion) return errorSesion;

  try {
    const searchParams = new URL(request.url).searchParams;
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get('fecha') || '') ? searchParams.get('fecha') : null;
    const f = leerFiltrosDashboard(searchParams);
    const alcance = await obtenerAlcance(sesion.perfil, leerFiltroRegional(searchParams));

    let viajes;
    let actualizadoEn = null;
    let errores = [];
    if (fecha) {
      viajes = await viajesDelHistorial(fecha);
    } else {
      const vivo = await seguimientoCacheado();
      viajes = vivo.viajes;
      actualizadoEn = vivo.actualizadoEn;
      errores = vivo.errores || [];
    }

    const ids = new Set(alcance.ids);
    const negocios = new Set(f.negocioIds);
    const tipos = new Set(f.tiposVehiculo);
    viajes = viajes.filter(
      (v) =>
        (!alcance.restringido || ids.has(v.negocio_id)) &&
        (!f.placa || String(v.placa || '').includes(f.placa)) &&
        (!negocios.size || negocios.has(v.negocio_id)) &&
        (!tipos.size || tipos.has(v.tipo_vehiculo)) &&
        (f.servicio !== 'spot' || v.spot)
    );

    // Costo de la ruta (SAP) y costo por servir
    const costos = fecha ? null : await costosDe(viajes.map((v) => v.transporte));
    viajes = viajes.map((v) => {
      const costo = fecha ? (v.costo_ruta != null ? Number(v.costo_ruta) : null) : costos.get(v.transporte) ?? null;
      return { ...v, costo_ruta: costo, costo_servir: costoPorServir(costo, v.valor_entregar) };
    });

    const porEstado = {};
    let clientesTotal = 0;
    let clientesVisitados = 0;
    let valorConCosto = 0;
    let costoTotal = 0;
    for (const v of viajes) {
      porEstado[v.estado] = (porEstado[v.estado] || 0) + 1;
      clientesTotal += v.clientes_total || 0;
      clientesVisitados += v.clientes_visitados || 0;
      if (v.costo_servir) {
        valorConCosto += v.valor_entregar;
        costoTotal += v.costo_ruta;
      }
    }

    return NextResponse.json({
      fecha,
      enVivo: !fecha,
      actualizadoEn,
      minutosCache: MINUTOS_CACHE_SEGUIMIENTO,
      // Los detalles técnicos de las fuentes solo para administración
      errores: sesion.perfil.rol === 'admin' ? errores : errores.length ? ['Alguna fuente no respondió; los datos pueden estar incompletos.'] : [],
      resumen: {
        viajes: viajes.length,
        por_estado: porEstado,
        clientes_total: clientesTotal,
        clientes_visitados: clientesVisitados,
        viajes_con_costo: viajes.filter((v) => v.costo_servir).length,
        costo_servir: costoPorServir(costoTotal, valorConCosto),
      },
      viajes,
    });
  } catch (err) {
    console.error('Error en GET /api/dashboard/seguimiento-ruta:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
