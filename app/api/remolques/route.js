// ============================================================
// API: /api/remolques
// GET  -> lista de remolques activos (?buscar=placa), con el vehículo
//         al que están enganchados hoy.
// POST -> crea un remolque { placa, tipo, numero_ejes }.
// El remolque se engancha a un vehículo con PATCH /api/vehiculos/[id]
// { remolque_id } y puede pasar de un vehículo a otro (historial).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { TIPOS_REMOLQUE } from '@/lib/vehiculos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Placa de remolque en Colombia: R + 5 dígitos (ej. R12345); se aceptan
// también las de formato vehicular por si las registran así.
function placaRemolque(texto) {
  const p = String(texto || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^(R\d{5}|[A-Z]{3}\d{2}[A-Z0-9])$/.test(p) ? p : '';
}

export async function GET(request) {
  const { error: errorSesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const buscar = (new URL(request.url).searchParams.get('buscar') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  let query = supabaseAdmin
    .from('remolques')
    .select('id, placa, tipo, numero_ejes, vehiculos(id, placa)')
    .eq('activo', true)
    .order('placa')
    .limit(50);
  if (buscar) query = query.ilike('placa', `%${buscar}%`);
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({
    remolques: (data || []).map(({ vehiculos, ...r }) => ({ ...r, vehiculo: (Array.isArray(vehiculos) ? vehiculos[0] : vehiculos) || null })),
  });
}

export async function POST(request) {
  const { error: errorSesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const body = await request.json().catch(() => ({}));
  const placa = placaRemolque(body.placa);
  const numeroEjes = parseInt(body.numero_ejes, 10);
  if (!placa) return NextResponse.json({ error: 'Placa de remolque inválida (ej. R12345).' }, { status: 400 });
  if (!TIPOS_REMOLQUE.includes(body.tipo)) return NextResponse.json({ error: 'Tipo inválido: Furgón, Estacas o Refrigerado.' }, { status: 400 });
  if (!(numeroEjes >= 1 && numeroEjes <= 6)) return NextResponse.json({ error: 'Número de ejes inválido (1 a 6).' }, { status: 400 });

  const { data: existente } = await supabaseAdmin.from('remolques').select('id, activo').eq('placa', placa).maybeSingle();
  if (existente?.activo) return NextResponse.json({ error: `El remolque ${placa} ya está registrado.` }, { status: 409 });

  const datos = { placa, tipo: body.tipo, numero_ejes: numeroEjes, activo: true, actualizado_en: new Date().toISOString() };
  const { data, error } = existente
    ? await supabaseAdmin.from('remolques').update(datos).eq('id', existente.id).select().single()
    : await supabaseAdmin.from('remolques').insert(datos).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ remolque: data }, { status: 201 });
}
