// ============================================================
// API: /api/cron/sincronizar-preoperacionales
// Sincroniza a demanda los preoperacionales de Celuweb (solo los de
// nuestros vehículos) y el kilometraje. Ver lib/celuweb.js.
// El envío diario (/api/cron/notificaciones-diarias) ya lo hace cada
// mañana antes de revisar los 4.500 km; esta ruta sirve para correrlo
// más seguido con un cron externo (header Authorization: Bearer CRON_SECRET).
// ============================================================
import { sincronizarKilometraje } from '@/lib/celuweb';
import { bearerValido } from '@/lib/secretos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  const authHeader = request.headers.get('authorization');
  if (!bearerValido(request, 'CRON_SECRET')) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  try {
    const resultado = await sincronizarKilometraje();
    if (!resultado.configurado) {
      return NextResponse.json({ error: 'Faltan API_PREOPERACIONALES_USER y API_PREOPERACIONALES_PASS.' }, { status: 400 });
    }
    return NextResponse.json({ ok: true, ...resultado });
  } catch (err) {
    console.error('Error en sincronización de preoperacionales:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
