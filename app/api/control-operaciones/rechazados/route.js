// ============================================================
// API: /api/control-operaciones/rechazados   (solo admin)
// POST -> envía el resumen de TODOS los vehículos que están hoy en
//         "5. Rechazados": un correo por persona de la operación con sus
//         registros (ver lib/correosRechazo.js).
// ============================================================
import { requerirSesion } from '@/lib/auth';
import { enviarResumenRechazados } from '@/lib/correosRechazo';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  const { error } = await requerirSesion(request, ['admin']);
  if (error) return error;

  try {
    const r = await enviarResumenRechazados({ urlApp: new URL(request.url).origin });
    if (r.vehiculos === 0) return NextResponse.json({ ...r, mensaje: 'No hay vehículos rechazados.' });
    return NextResponse.json({
      ...r,
      mensaje:
        `Resumen de ${r.vehiculos} rechazado(s) enviado a ${r.enviados.length} persona(s).` +
        (r.fallidos.length ? ` No se pudo enviar a: ${r.fallidos.join(', ')}.` : ''),
    });
  } catch (err) {
    console.error('Error enviando el resumen de rechazados:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
