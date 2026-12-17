// ============================================================
// API: /api/documentos/[id]
// DELETE -> elimina un documento: el registro y su archivo (Supabase o
//           SharePoint; en SharePoint se borra DEFINITIVO, sin papelera).
//   Body: { motivo }  (obligatorio)
//
// Lo puede hacer cualquier usuario interno (admin, coordinador o
// auxiliar) sobre registros de su alcance. No se puede deshacer, por
// eso ANTES de borrar se guarda en `documentos_eliminados` qué era, de
// quién, quién lo eliminó, cuándo y por qué (con la copia de la fila).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import { borrarDefinitivo } from '@/lib/almacenamiento';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function entidadDe(documento) {
  if (documento.vehiculo_id) return { entidad: 'vehiculo', id: documento.vehiculo_id };
  if (documento.conductor_id) return { entidad: 'conductor', id: documento.conductor_id };
  return { entidad: 'propietario', id: documento.propietario_id };
}

function textoEntidad(entidad, registro) {
  if (!registro) return null;
  if (entidad === 'vehiculo') return `Vehículo ${registro.placa}`;
  const quien = entidad === 'conductor' ? (registro.tipo === 'auxiliar' ? 'Auxiliar' : 'Conductor') : 'Propietario';
  return `${quien} ${registro.nombre_completo} (${registro.numero_documento})`;
}

export async function DELETE(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;
  const perfil = sesion.perfil;

  try {
    const body = await request.json().catch(() => ({}));
    const motivo = String(body.motivo || '').trim().slice(0, 500);
    if (motivo.length < 3) {
      return NextResponse.json({ error: 'Escribe el motivo de la eliminación.' }, { status: 400 });
    }

    const { data: documento, error } = await supabaseAdmin
      .from('documentos')
      .select('*, tipos_documento(nombre, aplica_a)')
      .eq('id', params.id)
      .maybeSingle();
    if (error) throw error;
    if (!documento) return NextResponse.json({ error: 'Documento no encontrado.' }, { status: 404 });

    const { entidad, id } = entidadDe(documento);
    const registro = await traerEnAlcance(perfil, entidad, id);
    if (registro === false) {
      return NextResponse.json({ error: 'Este registro no pertenece a tu operación.' }, { status: 403 });
    }

    const { tipos_documento: tipo, ...fila } = documento;
    const quien = perfil.nombre_completo || perfil.correo;

    // 1. Auditoría primero: si no se puede registrar, no se borra nada
    const { error: errorLog } = await supabaseAdmin.from('documentos_eliminados').insert({
      documento_id: documento.id,
      tipo_documento_id: documento.tipo_documento_id,
      tipo_documento: tipo?.nombre || null,
      aplica_a: tipo?.aplica_a || entidad,
      propietario_id: documento.propietario_id,
      vehiculo_id: documento.vehiculo_id,
      conductor_id: documento.conductor_id,
      entidad_texto: textoEntidad(entidad, registro),
      datos: fila,
      motivo,
      eliminado_por: quien,
      eliminado_por_id: perfil.id,
    });
    if (errorLog) throw new Error(`No se pudo registrar la eliminación: ${errorLog.message}`);

    // 2. El registro (las alertas enviadas se borran en cascada)
    const { error: errorBorrar } = await supabaseAdmin.from('documentos').delete().eq('id', documento.id);
    if (errorBorrar) throw errorBorrar;

    // 3. El archivo. Si falla, el documento ya no existe: solo se avisa en el log
    //    Definitivo (Ley 1581): en SharePoint no queda en la papelera
    try {
      const { errores } = await borrarDefinitivo([documento.url_archivo]);
      if (errores.length) console.error(`Documento ${documento.id} eliminado, pero su archivo no:`, errores.join(' | '));
    } catch (errorArchivo) {
      console.error(`Documento ${documento.id} eliminado, pero su archivo no:`, errorArchivo.message);
    }

    return NextResponse.json({
      ok: true,
      mensaje: `"${tipo?.nombre || 'Documento'}" eliminado. Quedó registrado a nombre de ${quien}.`,
    });
  } catch (err) {
    console.error('Error en DELETE /api/documentos/[id]:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
