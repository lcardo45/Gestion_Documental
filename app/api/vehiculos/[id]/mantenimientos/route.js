// ============================================================
// API: /api/vehiculos/[id]/mantenimientos
// GET   -> últimos mantenimientos, lecturas de kilometraje y preoperacionales
//          (Celuweb) del vehículo.
// POST  -> registra un mantenimiento { kilometraje, fecha, tipo, descripcion,
//          soporte_ruta?, soporte_nombre? }.
//          El trigger de la BD reinicia el contador (kilometraje del
//          último mantenimiento) y vuelve a habilitar el aviso de 4.500 km.
//          Si el kilometraje es mayor al actual, también lo actualiza.
//        { paso: 'preparar_soporte', nombre } -> { ruta, url_subida }
//          permiso (un solo uso) para subir la factura / prueba del
//          mantenimiento directo al almacenamiento (carpeta
//          mantenimientos/<id>/; Supabase o SharePoint, lib/almacenamiento),
//          sin pasar por Vercel (límite de 4,5 MB).
// PATCH -> adjunta o cambia el soporte de un mantenimiento ya registrado
//          { mantenimiento_id, soporte_ruta, soporte_nombre }.
// El soporte se abre con /api/mantenimientos/[id]/soporte.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { negarFueraDeAlcance } from '@/lib/alcanceEntidad';
import { requerirSesion } from '@/lib/auth';
import { registrarLecturaKm } from '@/lib/kilometraje';
import { nombreArchivoSeguro } from '@/lib/documentos';
import { prepararSubidaDirecta, ubicar, informacion, borrar } from '@/lib/almacenamiento';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const carpetaSoporte = (vehiculoId) => `mantenimientos/${vehiculoId}`;

/**
 * Valida que la ruta (referencia que entregó 'preparar_soporte') sea de la
 * carpeta del vehículo y que el archivo ya esté subido.
 */
async function validarSoporte(vehiculoId, ruta) {
  const carpeta = carpetaSoporte(vehiculoId);
  const ubicacion = ubicar(ruta);
  if (!ubicacion || !ubicacion.ruta.startsWith(`${carpeta}/`) || ubicacion.ruta.includes('..')) return 'Ruta del soporte inválida.';
  try {
    if (!(await informacion(ubicacion))) return 'El soporte no terminó de subir. Intenta de nuevo.';
  } catch (err) {
    return `No se pudo verificar el soporte: ${err.message}`;
  }
  return null;
}

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;
  const fuera = await negarFueraDeAlcance(sesion.perfil, 'vehiculo', params.id);
  if (fuera) return fuera;

  const [mantenimientos, lecturas, preoperacionales] = await Promise.all([
    supabaseAdmin
      .from('mantenimientos')
      .select('id, fecha, tipo, kilometraje_en_mantenimiento, descripcion, registrado_por, creado_en, soporte_ruta, soporte_nombre, soporte_subido_por, soporte_subido_en')
      .eq('vehiculo_id', params.id)
      .order('fecha', { ascending: false })
      .order('creado_en', { ascending: false })
      .limit(20),
    supabaseAdmin
      .from('lecturas_kilometraje')
      .select('kilometraje_anterior, kilometraje, fuente, registrado_por, creado_en')
      .eq('vehiculo_id', params.id)
      .order('creado_en', { ascending: false })
      .limit(10),
    supabaseAdmin
      .from('preoperacionales')
      .select('id, fecha, realizado_en, kilometraje, estado_general, novedades, negocio_celuweb')
      .eq('vehiculo_id', params.id)
      .order('fecha', { ascending: false })
      .order('realizado_en', { ascending: false })
      .limit(10),
  ]);
  if (mantenimientos.error) return NextResponse.json({ error: mantenimientos.error.message }, { status: 500 });
  return NextResponse.json({
    mantenimientos: (mantenimientos.data || []).map(({ soporte_ruta: ruta, ...m }) => ({ ...m, tiene_soporte: Boolean(ruta) })),
    lecturas: lecturas.data || [],
    preoperacionales: preoperacionales.data || [],
  });
}

export async function POST(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;
  const fuera = await negarFueraDeAlcance(sesion.perfil, 'vehiculo', params.id);
  if (fuera) return fuera;
  const quien = sesion.perfil?.nombre_completo || sesion.perfil?.correo || 'usuario';

  try {
    const body = await request.json().catch(() => ({}));

    // Permiso de subida del soporte (factura / prueba)
    if (body.paso === 'preparar_soporte') {
      const ruta = `${carpetaSoporte(params.id)}/${Date.now()}_${nombreArchivoSeguro(body.nombre)}`;
      return NextResponse.json(await prepararSubidaDirecta(ruta));
    }

    const km = Math.round(Number(body.kilometraje));
    const tipo = body.tipo === 'correctivo' ? 'correctivo' : 'preventivo';
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(body.fecha || '') ? body.fecha : new Date().toISOString().slice(0, 10);
    if (!Number.isFinite(km) || km <= 0) return NextResponse.json({ error: 'Escribe el kilometraje del mantenimiento.' }, { status: 400 });
    if (fecha > new Date().toISOString().slice(0, 10)) return NextResponse.json({ error: 'La fecha no puede ser futura.' }, { status: 400 });

    const { data: vehiculo } = await supabaseAdmin
      .from('vehiculos')
      .select('id, kilometraje_actual, kilometraje_ultimo_mantenimiento, notificado_mantenimiento')
      .eq('id', params.id)
      .maybeSingle();
    if (!vehiculo) return NextResponse.json({ error: 'Vehículo no encontrado.' }, { status: 404 });
    if (tipo === 'preventivo' && km < (vehiculo.kilometraje_ultimo_mantenimiento || 0)) {
      return NextResponse.json(
        { error: `El kilometraje no puede ser menor al del último mantenimiento (${vehiculo.kilometraje_ultimo_mantenimiento} km).` },
        { status: 400 }
      );
    }

    const soporte = {};
    if (body.soporte_ruta) {
      const errorSoporte = await validarSoporte(vehiculo.id, body.soporte_ruta);
      if (errorSoporte) return NextResponse.json({ error: errorSoporte }, { status: 400 });
      Object.assign(soporte, {
        soporte_ruta: body.soporte_ruta,
        soporte_nombre: String(body.soporte_nombre || '').slice(0, 150) || null,
        soporte_subido_por: quien,
        soporte_subido_en: new Date().toISOString(),
      });
    }

    const { error } = await supabaseAdmin.from('mantenimientos').insert({
      vehiculo_id: vehiculo.id,
      kilometraje_en_mantenimiento: km,
      fecha,
      tipo,
      descripcion: body.descripcion || null,
      registrado_por: quien,
      ...soporte,
    });
    if (error) throw error;
    // Solo el preventivo reinicia el contador de 5.000 km. El trigger de la
    // BD lo reinicia en todo insert: para el correctivo se deja como estaba.
    if (tipo === 'correctivo') {
      await supabaseAdmin
        .from('vehiculos')
        .update({
          kilometraje_ultimo_mantenimiento: vehiculo.kilometraje_ultimo_mantenimiento || 0,
          notificado_mantenimiento: vehiculo.notificado_mantenimiento || false,
        })
        .eq('id', vehiculo.id);
    }

    if (km > (vehiculo.kilometraje_actual || 0)) await registrarLecturaKm(vehiculo, km, 'mantenimiento', quien);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    console.error('Error en POST /api/vehiculos/[id]/mantenimientos:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;
  const fuera = await negarFueraDeAlcance(sesion.perfil, 'vehiculo', params.id);
  if (fuera) return fuera;
  const quien = sesion.perfil?.nombre_completo || sesion.perfil?.correo || 'usuario';

  try {
    const body = await request.json().catch(() => ({}));
    const { data: mantenimiento } = await supabaseAdmin
      .from('mantenimientos')
      .select('id, vehiculo_id, soporte_ruta')
      .eq('id', body.mantenimiento_id || '')
      .eq('vehiculo_id', params.id)
      .maybeSingle();
    if (!mantenimiento) return NextResponse.json({ error: 'Mantenimiento no encontrado.' }, { status: 404 });

    const errorSoporte = await validarSoporte(params.id, body.soporte_ruta);
    if (errorSoporte) return NextResponse.json({ error: errorSoporte }, { status: 400 });

    const { error } = await supabaseAdmin
      .from('mantenimientos')
      .update({
        soporte_ruta: body.soporte_ruta,
        soporte_nombre: String(body.soporte_nombre || '').slice(0, 150) || null,
        soporte_subido_por: quien,
        soporte_subido_en: new Date().toISOString(),
      })
      .eq('id', mantenimiento.id);
    if (error) throw error;

    // El soporte anterior (si se reemplazó) ya no se usa. Facturas sin
    // datos personales: en SharePoint va a la papelera (se puede recuperar)
    if (mantenimiento.soporte_ruta && mantenimiento.soporte_ruta !== body.soporte_ruta) {
      await borrar([mantenimiento.soporte_ruta]).catch(() => {});
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Error en PATCH /api/vehiculos/[id]/mantenimientos:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
