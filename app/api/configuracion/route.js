// ============================================================
// API: /api/configuracion
// GET   -> interruptores generales (cualquier usuario interno)
// PATCH -> los cambia (solo admin). Body: { clave: valor, ... }
// ============================================================
import { requerirSesion } from '@/lib/auth';
import { leerConfiguracion, guardarConfiguracion } from '@/lib/configuracion';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const { error } = await requerirSesion(request);
  if (error) return error;
  return NextResponse.json({ configuracion: await leerConfiguracion() });
}

export async function PATCH(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;

  try {
    const body = await request.json().catch(() => ({}));
    const resultado = await guardarConfiguracion(body, sesion.perfil.nombre_completo || sesion.perfil.correo);
    if (resultado.error) return NextResponse.json({ error: resultado.error }, { status: 400 });
    return NextResponse.json({ configuracion: resultado.valores });
  } catch (err) {
    console.error('Error en PATCH /api/configuracion:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
