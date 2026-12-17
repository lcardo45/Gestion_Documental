// ============================================================
// API: /api/dashboard/controlt — Seguimiento en ruta (ControlT)
//
// 1. Toma los viajes de ControlT de nuestras placas (lib/controltViajes.js:
//    una sola descarga de ControlT cada 15 minutos, compartida con el
//    Seguimiento de ruta y entre todos los usuarios).
// 2. Deja los viajes abiertos de placas activas, de las últimas 48 horas.
// 3. Ubica el destino (destiny_location_name) en el archivo de
//    localidades (data/localidades.json.gz, NO en Supabase) y calcula
//    la distancia en línea recta que le falta.
// Cada petición aplica el alcance del rol y la regional.
//
// El tablero de ofertas (Travel/search) se retiró del dashboard.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { ROLES_DASHBOARD } from '@/lib/roles';
import { viajesControlT, limpiarPlaca, MINUTOS_CACHE_CONTROLT } from '@/lib/controltViajes';
import { obtenerAlcance, leerFiltroRegional } from '@/lib/alcance';
import { buscarLocalidad } from '@/lib/localidades';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const HORAS_VENTANA = 48;

export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ROLES_DASHBOARD);
  if (errorSesion) return errorSesion;

  try {
    const filtro = leerFiltroRegional(new URL(request.url).searchParams);
    const [alcance, controlt, resVehiculos] = await Promise.all([
      obtenerAlcance(sesion.perfil, filtro),
      viajesControlT(),
      supabaseAdmin.from('vehiculos').select('placa, negocio_id').eq('activo', true),
    ]);
    if (resVehiculos.error) throw resVehiculos.error;

    const negocioPorPlaca = new Map((resVehiculos.data || []).map((v) => [limpiarPlaca(v.placa), v.negocio_id]));
    const idsPermitidos = new Set(alcance.ids);
    const limite = Date.now() - HORAS_VENTANA * 3600 * 1000;
    const viajes = [];
    const sinUbicar = new Set();

    for (const t of controlt.viajes) {
      if (!negocioPorPlaca.has(t.placa)) continue; // solo placas activas
      if (t.estado === 'Completado') continue;
      if (!Number.isFinite(t.lat) || !Number.isFinite(t.lng) || !t.destino) continue;
      if (t.activadoEn && Date.parse(t.activadoEn) < limite) continue;
      const negocioId = negocioPorPlaca.get(t.placa);
      if (alcance.restringido && !idsPermitidos.has(negocioId)) continue;

      const destino = buscarLocalidad(t.destino, { ciudad: t.ciudadDestino, cliente: t.cliente });
      if (!destino) {
        sinUbicar.add(t.destino);
        continue;
      }
      viajes.push({
        id: t.idMonitoreo || t.viaje,
        placa: t.placaOriginal,
        negocioId,
        conductor: t.conductor || 'Sin Asignar',
        transportadora: t.transportadora,
        cliente: t.cliente,
        destinoNombre: t.destino,
        ciudadDestino: t.ciudadDestino,
        estadoViaje: t.estado,
        distanciaRestanteKm: calcularHaversine(t.lat, t.lng, destino.lat, destino.lon),
        posicionActual: { lat: t.lat, lng: t.lng },
        posicionDestino: { lat: destino.lat, lng: destino.lon },
        ultimaActualizacion: t.actualizadoEn,
      });
    }
    viajes.sort((a, b) => a.distanciaRestanteKm - b.distanciaRestanteKm);

    return NextResponse.json({
      viajesConUbicacion: viajes,
      // Destinos que ControlT reporta pero no están en el archivo: hay que
      // volver a exportar las localidades y correr scripts/generar-localidades.mjs
      destinosSinUbicar: Array.from(sinUbicar),
      errorControlT: null,
      actualizadoEn: controlt.actualizadoEn,
      minutosCache: MINUTOS_CACHE_CONTROLT,
    });
  } catch (err) {
    console.error('Error en API ControlT:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

function calcularHaversine(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}
