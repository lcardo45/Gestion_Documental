// ============================================================
// API: /api/negocios  (operaciones: negocio + ciudad + área)
// GET  -> lista negocios activos (selectores y filtros del dashboard).
//         ?visibles=1 -> solo los que el usuario puede ver por su rol.
//         ?todos=1    -> (solo admin) también los inactivos, con cuántos
//                        vehículos tiene cada uno. Para Configuración.
// POST -> (solo admin) crea operaciones:
//         { nombre, ciudad, area, direccion? }      -> una
//         { ciudad, operaciones: [{ nombre, area }] } -> varias en una
//            ciudad nueva (los mismos negocios, otra ciudad).
//         No crea duplicados (mismo nombre + ciudad + área).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { ROLES_DASHBOARD } from '@/lib/roles';
import { obtenerAlcance } from '@/lib/alcance';
import { validarOperacion, claveOperacion } from '@/lib/operaciones';
import { NextResponse } from 'next/server';

// Esta ruta SIEMPRE debe consultar la base de datos en vivo: nunca la
// cachees, o el dashboard puede quedarse mostrando datos viejos (ej: si
// la primera visita fue con la base vacía, Next.js guardaría esos ceros).
export const dynamic = 'force-dynamic';

export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ROLES_DASHBOARD);
  if (errorSesion) return errorSesion;
  const parametros = new URL(request.url).searchParams;

  // ?visibles=1 -> solo los negocios que este usuario puede ver según su
  // rol (para armar las opciones del filtro de operación/regional)
  if (parametros.get('visibles')) {
    const { negocios } = await obtenerAlcance(sesion.perfil);
    return NextResponse.json({ negocios });
  }

  if (parametros.get('todos')) {
    if (sesion.perfil.rol !== 'admin') {
      return NextResponse.json({ error: 'Solo un administrador administra las operaciones.' }, { status: 403 });
    }
    const [{ data: negocios, error }, { data: vehiculos, error: errorVeh }] = await Promise.all([
      supabaseAdmin.from('negocios').select('id, nombre, ciudad, area, direccion, activo, creado_en').order('ciudad').order('nombre'),
      supabaseAdmin.from('vehiculos').select('negocio_id').not('negocio_id', 'is', null),
    ]);
    if (error || errorVeh) return NextResponse.json({ error: (error || errorVeh).message }, { status: 500 });
    const conteo = new Map();
    for (const v of vehiculos || []) conteo.set(v.negocio_id, (conteo.get(v.negocio_id) || 0) + 1);
    return NextResponse.json({
      negocios: (negocios || []).map((n) => ({ ...n, vehiculos: conteo.get(n.id) || 0 })),
    });
  }

  const { data, error } = await supabaseAdmin
    .from('negocios')
    .select('*')
    .eq('activo', true)
    .order('nombre');

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ negocios: data });
}

export async function POST(request) {
  const { error: errorSesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;

  const body = await request.json().catch(() => ({}));

  // Una o varias (misma ciudad)
  const pedidas = Array.isArray(body.operaciones)
    ? body.operaciones.map((o) => ({ nombre: o?.nombre, area: o?.area, ciudad: body.ciudad, direccion: null }))
    : [{ nombre: body.nombre, area: body.area, ciudad: body.ciudad, direccion: body.direccion }];
  if (pedidas.length === 0) return NextResponse.json({ error: 'Elige al menos un negocio.' }, { status: 400 });
  if (pedidas.length > 100) return NextResponse.json({ error: 'Máximo 100 operaciones a la vez.' }, { status: 400 });

  const limpias = [];
  for (const p of pedidas) {
    const { error, datos } = validarOperacion(p);
    if (error) return NextResponse.json({ error }, { status: 400 });
    limpias.push(datos);
  }

  // Sin duplicados: ni contra la base ni dentro de la misma petición
  const { data: existentes, error: errorExist } = await supabaseAdmin.from('negocios').select('id, nombre, ciudad, area, activo');
  if (errorExist) return NextResponse.json({ error: errorExist.message }, { status: 500 });
  const yaEstan = new Map((existentes || []).map((n) => [claveOperacion(n), n]));
  const nuevas = [];
  const repetidas = [];
  for (const d of limpias) {
    const clave = claveOperacion(d);
    if (yaEstan.has(clave)) {
      const n = yaEstan.get(clave);
      repetidas.push(`${n.nombre} · ${n.ciudad}${n.activo === false ? ' (inactiva)' : ''}`);
      continue;
    }
    yaEstan.set(clave, d);
    nuevas.push({ ...d, activo: true });
  }

  if (nuevas.length === 0) {
    return NextResponse.json(
      { error: `Ya existe${repetidas.length > 1 ? 'n' : ''}: ${repetidas.join(', ')}. Si está inactiva, actívala en la lista.` },
      { status: 409 }
    );
  }

  const { data, error } = await supabaseAdmin.from('negocios').insert(nuevas).select();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ negocios: data, negocio: data[0], repetidas }, { status: 201 });
}
