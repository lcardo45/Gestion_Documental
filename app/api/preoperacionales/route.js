// ============================================================
// API: /api/preoperacionales
// POST -> punto de entrada donde la API externa del preoperacional
//         diario envía el kilometraje y estado de cada vehículo.
//
// Este endpoint:
//   1) Guarda el registro crudo en `preoperacionales` (auditoría)
//   2) Actualiza `vehiculos.kilometraje_actual`
// La NOTIFICACIÓN de "cerca de los 5000 km" no se hace aquí, sino
// en el cron diario (/api/cron/notificaciones-diarias), para no
// depender de que este endpoint se llame todos los días sin falta.
//
// Body esperado (ajusta los nombres de campo a lo que realmente
// entregue esa API externa, esto es un mapeo de ejemplo):
//   { placa: "AAA111", kilometraje: 15320, estado_general: "ok", novedades: "" }
//
// SEGURIDAD: a este endpoint lo llama un SISTEMA externo (la API del
// preoperacional), no una persona con sesión iniciada — por eso no usa
// login, sino una llave fija en el header 'x-api-key' que debe
// coincidir con PREOPERACIONAL_API_SECRET (ver .env.local).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { llaveValida } from '@/lib/secretos';
import { NextResponse } from 'next/server';

export async function POST(request) {
  const llaveRecibida = request.headers.get('x-api-key');
  if (!llaveValida(llaveRecibida, 'PREOPERACIONAL_API_SECRET')) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const body = await request.json();
  const { placa, kilometraje, estado_general, novedades } = body;

  if (!placa || kilometraje === undefined) {
    return NextResponse.json({ error: 'Se requiere placa y kilometraje' }, { status: 400 });
  }

  // Buscamos el vehículo por placa (normalizada, igual que en el registro)
  const placaNormalizada = placa.toUpperCase().replace(/\s/g, '');
  const { data: vehiculo, error: errorBusqueda } = await supabaseAdmin
    .from('vehiculos')
    .select('id, kilometraje_actual')
    .eq('placa', placaNormalizada)
    .maybeSingle();

  if (errorBusqueda) {
    return NextResponse.json({ error: errorBusqueda.message }, { status: 500 });
  }
  if (!vehiculo) {
    return NextResponse.json({ error: `No existe un vehículo registrado con placa ${placaNormalizada}` }, { status: 404 });
  }

  // 1) Guardamos el registro crudo del preoperacional (guardamos también
  //    el payload completo en datos_crudos, por si la API externa manda
  //    más campos que en el futuro queramos revisar sin perder nada)
  const { error: errorInsert } = await supabaseAdmin.from('preoperacionales').insert({
    vehiculo_id: vehiculo.id,
    kilometraje,
    estado_general: estado_general || null,
    novedades: novedades || null,
    datos_crudos: body,
  });
  if (errorInsert) {
    return NextResponse.json({ error: errorInsert.message }, { status: 500 });
  }

  // 2) Actualizamos el kilometraje actual del vehículo, solo si el nuevo
  //    valor es mayor (evita que un envío duplicado o desordenado lo baje)
  if (kilometraje > (vehiculo.kilometraje_actual || 0)) {
    const { error: errorUpdate } = await supabaseAdmin
      .from('vehiculos')
      .update({ kilometraje_actual: kilometraje })
      .eq('id', vehiculo.id);
    if (errorUpdate) {
      return NextResponse.json({ error: errorUpdate.message }, { status: 500 });
    }
  }

  return NextResponse.json({ ok: true, vehiculo_id: vehiculo.id }, { status: 201 });
}
