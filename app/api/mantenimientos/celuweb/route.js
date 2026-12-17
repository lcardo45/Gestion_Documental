// ============================================================
// API: /api/mantenimientos/celuweb   (solo admin, desde Configuración)
// GET  -> diagnóstico: columnas reales del reporte de Celuweb y filas
//         de muestra, y qué columnas se tomaron como placa y kilometraje.
// POST -> sincroniza el kilometraje ahora ({ simular: true } no guarda).
// El envío diario (cron) también sincroniza antes de revisar los 4.500 km.
// ============================================================
import { requerirSesion } from '@/lib/auth';
import { diagnosticoCeluweb, sincronizarKilometraje } from '@/lib/celuweb';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_CONFIGURADO = 'Faltan las variables API_PREOPERACIONALES_USER y API_PREOPERACIONALES_PASS (en Vercel y en .env.local).';

export async function GET(request) {
  const { error: errorSesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;
  try {
    const datos = await diagnosticoCeluweb();
    if (!datos.configurado) return NextResponse.json({ error: NO_CONFIGURADO }, { status: 400 });
    return NextResponse.json(datos);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { error: errorSesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;
  try {
    const body = await request.json().catch(() => ({}));
    const simular = Boolean(body.simular);
    const resultado = await sincronizarKilometraje({ simular });
    if (!resultado.configurado) return NextResponse.json({ error: NO_CONFIGURADO }, { status: 400 });
    return NextResponse.json({ ...resultado, simular });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
