// ============================================================
// API: /api/cron/seguimiento-ruta
// Guarda el historial de viajes (Celuweb + ControlT) aunque nadie haya
// abierto el dashboard ese día, y borra lo de más de 13 meses.
// También aplica los tiempos de conservación de datos personales
// (lib/retencion.js: correos y sesiones 12 meses, Validiti 24 meses).
// Vercel lo corre a las 23:30 de Colombia (04:30 UTC, vercel.json), antes
// de que Celuweb saque los viajes del día de su ventana de 24 horas.
// También se puede llamar con un cron externo más seguido.
// Header: Authorization: Bearer CRON_SECRET
// ============================================================
import { sincronizarSeguimiento, limpiarHistorial } from '@/lib/seguimientoRuta';
import { bearerValido } from '@/lib/secretos';
import { aplicarRetencion } from '@/lib/retencion';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  if (!bearerValido(request, 'CRON_SECRET')) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  try {
    const resultado = await sincronizarSeguimiento();
    const limpieza = await limpiarHistorial().catch((err) => ({ error: err.message }));
    const retencion = await aplicarRetencion().catch((err) => ({ error: err.message }));
    return NextResponse.json({
      ok: true,
      viajes: resultado.viajes.length,
      historial: resultado.historial || null,
      limpieza,
      retencion,
      errores: resultado.errores,
    });
  } catch (err) {
    console.error('Error en el cron de seguimiento de ruta:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
