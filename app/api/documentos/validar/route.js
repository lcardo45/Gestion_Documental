// ============================================================
// API: /api/documentos/validar
// PATCH -> permite al admin:
//   - corregir/confirmar la fecha de vencimiento sugerida por el OCR
//   - marcar el documento como validado por un humano
//   - rechazar un documento (ej: foto ilegible, documento equivocado)
//
// También se usa para el otro "botón fácil" que pediste: cambiar
// el estado_validacion de un vehículo/conductor (pendiente ->
// en_revision -> aprobado/rechazado) mientras el ERP termina de
// crearlo, sin tener que esperar esa integración.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { negarDocumentoFueraDeAlcance } from '@/lib/alcanceEntidad';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function PATCH(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const body = await request.json();
  const { documento_id, fecha_vencimiento, aprobar, metadata } = body;

  if (!documento_id) {
    return NextResponse.json({ error: 'Falta documento_id' }, { status: 400 });
  }

  // Seguridad: el documento debe ser de su operación. Los del propietario
  // y del conductor los aprueba un administrador (ver /revision): otro rol
  // no los puede rechazar, y si les cambia la fecha vuelven a "por aprobar".
  const { data: documento } = await supabaseAdmin
    .from('documentos')
    .select('id, vehiculo_id, propietario_id, conductor_id, fecha_vencimiento, aprobado_en')
    .eq('id', documento_id)
    .maybeSingle();
  if (!documento) return NextResponse.json({ error: 'Documento no encontrado.' }, { status: 404 });
  const fuera = await negarDocumentoFueraDeAlcance(sesion.perfil, documento);
  if (fuera) return fuera;
  const esDePersona = Boolean(documento.propietario_id || documento.conductor_id);
  const esAdmin = sesion.perfil.rol === 'admin';
  if (esDePersona && !esAdmin && aprobar === false) {
    return NextResponse.json({ error: 'Los documentos del propietario y del conductor solo los rechaza un administrador.' }, { status: 403 });
  }

  const cambios = {};
  if (fecha_vencimiento !== undefined) {
    cambios.fecha_vencimiento = fecha_vencimiento || null;
    cambios.validado_por_humano = true;
  }
  // Datos propios de algunos documentos (aseguradora y N° de póliza,
  // concepto del acta sanitaria, entidad de la PILA...). Se combinan con
  // los que ya tenía el documento.
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const { data: actual } = await supabaseAdmin.from('documentos').select('metadata').eq('id', documento_id).maybeSingle();
    const limpio = {};
    for (const [k, v] of Object.entries(metadata)) {
      if (/^[a-z_]{1,40}$/.test(k)) limpio[k] = v === null || v === undefined ? null : String(v).trim().slice(0, 120);
    }
    cambios.metadata = { ...(actual?.metadata || {}), ...limpio };
  }
  if (aprobar === false) cambios.estado = 'rechazado';
  if (
    esDePersona &&
    !esAdmin &&
    documento.aprobado_en &&
    cambios.fecha_vencimiento !== undefined &&
    cambios.fecha_vencimiento !== documento.fecha_vencimiento
  ) {
    cambios.aprobado_en = null;
    cambios.aprobado_por = null;
  }
  if (Object.keys(cambios).length === 0) return NextResponse.json({ error: 'No hay cambios.' }, { status: 400 });

  const { data, error } = await supabaseAdmin
    .from('documentos')
    .update(cambios)
    .eq('id', documento_id)
    .select()
    .single();

  if (error) {
    console.error('Error en PATCH /api/documentos/validar:', error.message);
    return NextResponse.json({ error: 'No se pudo guardar el cambio.' }, { status: 500 });
  }
  return NextResponse.json({ documento: data });
}
