// ============================================================
// API: /api/mantenimientos/[id]/soporte
// GET -> abre la factura / prueba de un mantenimiento (solo personal con
//        sesión). ?descargar=1 la descarga. Supabase: enlace firmado de
//        5 minutos; SharePoint: pasa por el servidor (lib/almacenamiento).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { negarFueraDeAlcance } from '@/lib/alcanceEntidad';
import { requerirSesion } from '@/lib/auth';
import { responderArchivo } from '@/lib/almacenamiento';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const { data: mantenimiento, error } = await supabaseAdmin
    .from('mantenimientos')
    .select('id, fecha, soporte_ruta, soporte_nombre, vehiculo_id')
    .eq('id', params.id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (mantenimiento?.vehiculo_id) {
    const fuera = await negarFueraDeAlcance(sesion.perfil, 'vehiculo', mantenimiento.vehiculo_id);
    if (fuera) return fuera;
  }
  if (!mantenimiento?.soporte_ruta) {
    return NextResponse.json({ error: 'Este mantenimiento no tiene soporte.' }, { status: 404 });
  }

  const descargar = new URL(request.url).searchParams.get('descargar') === '1';
  try {
    const respuesta = await responderArchivo(mantenimiento.soporte_ruta, {
      nombre: mantenimiento.soporte_nombre || `mantenimiento_${mantenimiento.fecha}`,
      descargar,
    });
    return respuesta || NextResponse.json({ error: 'No se encontró el soporte.' }, { status: 404 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
