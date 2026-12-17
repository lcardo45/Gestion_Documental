// ============================================================
// API: /api/validiti/perfiles   (solo admin)
// GET -> diagnóstico de la conexión: pide un token y, por cada perfil
//        configurado (VALIDITI_PERFIL_*), sus fuentes y los campos que
//        exige (GET /api/v2/perfiles/{id}). Sirve para confirmar
//        credenciales y perfiles antes de registrar vehículos.
// ============================================================
import { requerirSesion } from '@/lib/auth';
import { parametrosPerfiles } from '@/lib/validiti';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const { error } = await requerirSesion(request, ['admin']);
  if (error) return error;

  try {
    return NextResponse.json(await parametrosPerfiles());
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 502 });
  }
}
