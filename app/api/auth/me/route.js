// ============================================================
// API: /api/auth/me
// GET -> devuelve el usuario logueado (correo, nombre, rol) si la
//        sesión es válida, o 401 si no. El frontend usa esto para
//        saber qué mostrar y para redirigir a /login si hace falta.
// ============================================================
import { obtenerSesion } from '@/lib/auth';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const sesion = await obtenerSesion(request);
  if (!sesion) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  return NextResponse.json({
    id: sesion.perfil.id,
    area: sesion.perfil.area || null,
    correo: sesion.perfil.correo,
    nombre_completo: sesion.perfil.nombre_completo,
    rol: sesion.perfil.rol,
  });
}
