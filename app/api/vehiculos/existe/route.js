// ============================================================
// API: /api/vehiculos/existe?placa=ABC123
// GET -> { existe } para avisar desde el formulario, ANTES de llenar
//        todo, que la placa ya está registrada. Es pública (la usa
//        /registro), así que a un visitante solo le dice sí/no; al
//        personal interno le dice además a dónde ir para actualizarla.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { obtenerSesion } from '@/lib/auth';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const placa = String(new URL(request.url).searchParams.get('placa') || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (placa.length < 5 || placa.length > 6) return NextResponse.json({ existe: false });

  const { data, error } = await supabaseAdmin.from('vehiculos').select('id').eq('placa', placa).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ existe: false });

  const sesion = await obtenerSesion(request);
  return NextResponse.json({
    existe: true,
    ...(sesion ? { vehiculo_id: data.id, url: `/admin/vehiculos?placa=${placa}` } : {}),
  });
}
