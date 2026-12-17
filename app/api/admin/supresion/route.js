// ============================================================
// API: /api/admin/supresion   (SOLO administradores)
// Derecho de supresión del titular (Ley 1581). Ver lib/supresion.js.
//
// GET  ?entidad=propietario|conductor&id=  -> vista previa: qué se borra
//        y si se puede (no, si tiene vehículos activos)
// POST { entidad, id, motivo, confirmar_documento } -> borra todo
//        definitivamente. confirmar_documento = la cédula del titular.
// ============================================================
import { requerirSesion } from '@/lib/auth';
import { revisarSupresion, suprimirTitular } from '@/lib/supresion';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ENTIDADES = ['propietario', 'conductor'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function leer(entidad, id) {
  if (!ENTIDADES.includes(entidad) || !UUID.test(String(id || ''))) return 'Parámetros inválidos.';
  return null;
}

export async function GET(request) {
  const { error: errorSesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;
  const params = new URL(request.url).searchParams;
  const entidad = params.get('entidad');
  const id = params.get('id');
  const invalido = leer(entidad, id);
  if (invalido) return NextResponse.json({ error: invalido }, { status: 400 });
  try {
    const r = await revisarSupresion(entidad, id);
    if (r.error) return NextResponse.json({ error: r.error }, { status: r.status || 400 });
    return NextResponse.json(r);
  } catch (err) {
    console.error('Error en GET /api/admin/supresion:', err);
    return NextResponse.json({ error: 'No se pudo revisar el titular.' }, { status: 500 });
  }
}

export async function POST(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;
  const body = await request.json().catch(() => ({}));
  const invalido = leer(body.entidad, body.id);
  if (invalido) return NextResponse.json({ error: invalido }, { status: 400 });
  if (!String(body.motivo || '').trim()) {
    return NextResponse.json({ error: 'Escribe el motivo (ej. "Solicitud del titular por correo del 1/12/2026").' }, { status: 400 });
  }
  try {
    const r = await suprimirTitular({
      entidad: body.entidad,
      id: body.id,
      motivo: body.motivo,
      confirmarDocumento: body.confirmar_documento,
      quien: sesion.perfil.nombre_completo || sesion.perfil.correo,
    });
    if (r.error) return NextResponse.json({ error: r.error }, { status: r.status || 400 });
    return NextResponse.json({
      ok: true,
      mensaje: `Datos suprimidos: ${r.documentos} documento(s) y ${r.archivos_borrados} archivo(s) borrados. Si tenía hoja de vida de Validiti V2, pide también a Validiti que la elimine.`,
    });
  } catch (err) {
    console.error('Error en POST /api/admin/supresion:', err);
    return NextResponse.json({ error: 'No se pudo completar la supresión.' }, { status: 500 });
  }
}
