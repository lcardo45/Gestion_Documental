// ============================================================
// API: /api/validiti/sincronizar
// POST -> pide a Validiti los resultados de las consultas que siguen
//         "Consultando..." (polling). Lo llaman Control de operaciones
//         y Conductores cada pocos segundos mientras haya pendientes; es
//         el respaldo por si el callback no llega.
// ============================================================
import { requerirSesion } from '@/lib/auth';
import { sincronizarPendientes } from '@/lib/validiti';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const { error } = await requerirSesion(request);
  if (error) return error;

  try {
    return NextResponse.json(await sincronizarPendientes());
  } catch (err) {
    console.error('Error sincronizando Validiti:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
