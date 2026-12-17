// ============================================================
// API: /api/publico/propietario-nuevo
// POST { numero_documento } -> { requiere_autorizacion }
//   true si el propietario NO existe todavía, o si existe pero no tiene
//   ni la "Autorización tratamiento de datos firmada" ni la aceptación de
//   la cláusula en línea (registro público).
// No devuelve ningún dato de la persona (solo el sí / no).
//
// Exige sesión: hoy solo lo usa el personal interno al crear un
// propietario (components/admin/BuscadorEntidad.jsx), que debe adjuntar
// la autorización firmada. El registro público ya no la pide (la
// cláusula aceptada la cumple), así que no hace falta abrirlo al público.
// Se conserva la ruta para no romper la pantalla interna.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { validarCedula } from '@/lib/validaciones';
import { traerAutorizacionesEnLinea } from '@/lib/documentos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const NOMBRE_AUTORIZACION = 'Autorización tratamiento de datos firmada';

export async function POST(request) {
  const { error: errorSesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const body = await request.json().catch(() => ({}));
  const cedula = String(body.numero_documento ?? '').trim();
  const errorCedula = validarCedula(cedula);
  if (errorCedula) return NextResponse.json({ error: errorCedula }, { status: 400 });

  const { data: propietario } = await supabaseAdmin
    .from('propietarios')
    .select('id')
    .eq('numero_documento', cedula)
    .maybeSingle();
  if (!propietario) return NextResponse.json({ requiere_autorizacion: true });

  // Aceptó la cláusula en el registro público: ya está autorizado
  if ((await traerAutorizacionesEnLinea([propietario.id])).has(propietario.id)) {
    return NextResponse.json({ requiere_autorizacion: false });
  }

  const { data: tipo } = await supabaseAdmin
    .from('tipos_documento')
    .select('id')
    .eq('nombre', NOMBRE_AUTORIZACION)
    .eq('aplica_a', 'propietario')
    .maybeSingle();
  if (!tipo) return NextResponse.json({ requiere_autorizacion: false });

  const { count } = await supabaseAdmin
    .from('documentos')
    .select('id', { count: 'exact', head: true })
    .eq('propietario_id', propietario.id)
    .eq('tipo_documento_id', tipo.id)
    .neq('estado', 'rechazado');
  return NextResponse.json({ requiere_autorizacion: !count });
}
