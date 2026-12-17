// ============================================================
// API: /api/mantenimientos
// POST -> registra que a un vehículo ya se le hizo el mantenimiento.
// Gracias al trigger `trg_registrar_mantenimiento` en la base de
// datos, esto automáticamente:
//   - actualiza vehiculos.kilometraje_ultimo_mantenimiento
//   - resetea vehiculos.notificado_mantenimiento a false
// para que el ciclo de "cada 5000 km" empiece de nuevo.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { negarFueraDeAlcance } from '@/lib/alcanceEntidad';
import { requerirSesion } from '@/lib/auth';
import { NextResponse } from 'next/server';

// Esta ruta SIEMPRE debe consultar la base de datos en vivo: nunca la
// cachees, o el dashboard puede quedarse mostrando datos viejos (ej: si
// la primera visita fue con la base vacía, Next.js guardaría esos ceros).
export const dynamic = 'force-dynamic';

export async function POST(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const body = await request.json();
  const { vehiculo_id, kilometraje_en_mantenimiento, tipo, descripcion } = body;
  if (vehiculo_id) {
    const fuera = await negarFueraDeAlcance(sesion.perfil, 'vehiculo', vehiculo_id);
    if (fuera) return fuera;
  }

  if (!vehiculo_id || !kilometraje_en_mantenimiento) {
    return NextResponse.json(
      { error: 'Se requiere vehiculo_id y kilometraje_en_mantenimiento' },
      { status: 400 }
    );
  }

  const { data, error } = await supabaseAdmin
    .from('mantenimientos')
    .insert({
      vehiculo_id,
      kilometraje_en_mantenimiento,
      tipo: tipo || 'preventivo',
      descripcion: descripcion || null,
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ mantenimiento: data }, { status: 201 });
}

export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const { searchParams } = new URL(request.url);
  const vehiculoId = searchParams.get('vehiculo_id');
  // Sin vehículo solo el admin ve todos; los demás, el de un vehículo de su operación
  if (!vehiculoId && !['admin', 'sst'].includes(sesion.perfil.rol)) {
    return NextResponse.json({ error: 'Indica el vehículo (vehiculo_id).' }, { status: 400 });
  }
  if (vehiculoId) {
    const fuera = await negarFueraDeAlcance(sesion.perfil, 'vehiculo', vehiculoId);
    if (fuera) return fuera;
  }

  let query = supabaseAdmin.from('mantenimientos').select('*').order('fecha', { ascending: false });
  if (vehiculoId) query = query.eq('vehiculo_id', vehiculoId);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ mantenimientos: data });
}
