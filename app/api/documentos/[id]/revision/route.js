// ============================================================
// API: /api/documentos/[id]/revision
// PATCH -> una persona aprueba o rechaza un documento.
//   { vehiculo_id | conductor_id | propietario_id, accion: 'aprobar' }
//   { ..., accion: 'rechazar', motivo }
//   { ..., accion: 'deshacer' }   (vuelve a "por aprobar")
//
// Documentos del vehículo: con vehiculo_id, cuando el vehículo está en la
// etapa Aprobado.
// Documentos del PROPIETARIO y del CONDUCTOR / AUXILIAR: SIEMPRE los
// revisa un administrador (Servicios ADM), en cualquier etapa (desde su
// maestra, desde el vehículo o desde la hoja de vida).
// Queda guardado quién y cuándo (aprobado_por / aprobado_en).
// Al RECHAZAR, el registro completo (vehículo, o todos los vehículos activos
// del propietario / conductor / auxiliar) pasa a "5. Rechazados" con el
// documento y el motivo, y se envía el correo de rechazo a su operación.
// Si el interruptor de aprobación está apagado, los del vehículo no
// necesitan esto (ver lib/documentos.js).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { obtenerAlcance, conductorEnAlcance, vehiculosDePersona } from '@/lib/alcance';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import { notificarRechazo } from '@/lib/correosRechazo';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Pasa a "rechazado" los vehículos activos a los que pertenece el documento
 * y envía el correo de rechazo. Devuelve el texto para mostrar en pantalla.
 */
async function rechazarVehiculos(documento, motivo, quien, urlApp) {
  try {
    let consulta = supabaseAdmin.from('vehiculos').select('id, placa, estado_validacion, activo');
    if (documento.vehiculo_id) consulta = consulta.eq('id', documento.vehiculo_id);
    // Pago a tercero: solo los vehículos que le pagan a ese tercero
    else if (documento.tercero_autorizado_id) consulta = consulta.eq('tercero_autorizado_id', documento.tercero_autorizado_id);
    else if (documento.propietario_id) consulta = consulta.eq('propietario_id', documento.propietario_id);
    else if (documento.conductor_id) {
      consulta = consulta.or(`conductor_id.eq.${documento.conductor_id},auxiliar_id.eq.${documento.conductor_id}`);
    } else return null;

    const { data: vehiculos, error } = await consulta;
    if (error) throw error;
    const afectados = (vehiculos || []).filter((v) => v.activo !== false && v.estado_validacion !== 'rechazado');
    if (afectados.length === 0) return null;

    const { data: tipo } = await supabaseAdmin
      .from('tipos_documento')
      .select('nombre')
      .eq('id', documento.tipo_documento_id)
      .maybeSingle();
    const observaciones =
      `Documento rechazado: ${tipo?.nombre || 'documento'}` + (String(motivo || '').trim() ? ` — ${String(motivo).trim().slice(0, 500)}` : '');

    const { error: errorUpdate } = await supabaseAdmin
      .from('vehiculos')
      .update({
        estado_validacion: 'rechazado',
        observaciones_validacion: observaciones,
        rechazado_por: quien,
        rechazado_en: new Date().toISOString(),
        actualizado_en: new Date().toISOString(),
      })
      .in('id', afectados.map((v) => v.id));
    if (errorUpdate) throw errorUpdate;

    const placas = afectados.map((v) => v.placa).join(', ');
    const correos = new Set();
    let fallos = 0;
    for (const v of afectados) {
      const envio = await notificarRechazo({ vehiculoId: v.id, quien, urlApp });
      envio.enviados.forEach((c) => correos.add(c));
      fallos += envio.fallidos?.length || (envio.error ? 1 : 0);
    }
    if (correos.size > 0) {
      return `El registro ${placas} pasó a Rechazados. Se avisó por correo a: ${[...correos].join(', ')}.` +
        (fallos ? ' Algunos correos fallaron: revisa el monitor de correos.' : '');
    }
    return `El registro ${placas} pasó a Rechazados, pero no se envió el correo (sin destinatarios o falló). Revisa el monitor de correos.`;
  } catch (err) {
    console.error('Rechazo de documento: no se pudo rechazar el registro:', err);
    return 'El documento quedó rechazado, pero no se pudo pasar el registro a Rechazados. Hazlo en Control de operaciones.';
  }
}

export async function PATCH(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const perfil = sesion.perfil;

  try {
    const {
      vehiculo_id: vehiculoId,
      conductor_id: conductorId,
      propietario_id: propietarioId,
      accion,
      motivo,
    } = await request.json();
    if ((!vehiculoId && !conductorId && !propietarioId) || !['aprobar', 'rechazar', 'deshacer'].includes(accion)) {
      return NextResponse.json({ error: 'Parámetros inválidos.' }, { status: 400 });
    }

    const { data: documento } = await supabaseAdmin.from('documentos').select('*').eq('id', params.id).maybeSingle();
    if (!documento) return NextResponse.json({ error: 'Documento no encontrado.' }, { status: 404 });

    // Los documentos del propietario y del conductor solo los revisa un administrador
    if ((documento.propietario_id || documento.conductor_id) && perfil.rol !== 'admin') {
      return NextResponse.json(
        {
          error: documento.propietario_id
            ? 'Los documentos del propietario solo los aprueba o rechaza un administrador.'
            : 'Los documentos del conductor solo los aprueba o rechaza un administrador (Servicios ADM).',
        },
        { status: 403 }
      );
    }

    const alcance = await obtenerAlcance(perfil);

    if (propietarioId) {
      // Documento del propietario (maestra de propietarios)
      if (documento.propietario_id !== propietarioId) {
        return NextResponse.json({ error: 'El documento no pertenece a este propietario.' }, { status: 400 });
      }
      const propietario = await traerEnAlcance(perfil, 'propietario', propietarioId);
      if (propietario === null) return NextResponse.json({ error: 'Propietario no encontrado.' }, { status: 404 });
      if (propietario === false) {
        return NextResponse.json({ error: 'Este propietario no pertenece a tu operación.' }, { status: 403 });
      }
    } else if (conductorId) {
      // Documento de un conductor (módulo Conductores)
      const { data: conductor } = await supabaseAdmin
        .from('conductores')
        .select(`id, ciudad, ${vehiculosDePersona('negocio_id, activo')}`)
        .eq('id', conductorId)
        .maybeSingle();
      if (!conductor) return NextResponse.json({ error: 'Conductor no encontrado.' }, { status: 404 });
      if (documento.conductor_id !== conductor.id) {
        return NextResponse.json({ error: 'El documento no pertenece a este conductor.' }, { status: 400 });
      }
      if (!conductorEnAlcance(alcance, conductor)) {
        return NextResponse.json({ error: 'Este conductor no pertenece a tu operación.' }, { status: 403 });
      }
    } else {
      const { data: vehiculo } = await supabaseAdmin
        .from('vehiculos')
        .select('id, negocio_id, propietario_id, estado_validacion')
        .eq('id', vehiculoId)
        .maybeSingle();
      if (!vehiculo) return NextResponse.json({ error: 'Vehículo no encontrado.' }, { status: 404 });

      const perteneceAlVehiculo =
        documento.vehiculo_id === vehiculo.id ||
        (documento.propietario_id && documento.propietario_id === vehiculo.propietario_id);
      if (!perteneceAlVehiculo) {
        return NextResponse.json({ error: 'El documento no pertenece a este vehículo.' }, { status: 400 });
      }
      // Los del vehículo esperan a la etapa Aprobado; los del propietario
      // (solo admin, ya validado arriba) se pueden revisar en cualquier etapa
      if (documento.vehiculo_id && vehiculo.estado_validacion !== 'aprobado') {
        return NextResponse.json(
          { error: 'Los documentos se aprueban cuando el registro está en la etapa "Aprobado".' },
          { status: 400 }
        );
      }
      if (alcance.restringido && !alcance.ids.includes(vehiculo.negocio_id)) {
        return NextResponse.json({ error: 'Este vehículo no pertenece a tu operación.' }, { status: 403 });
      }
    }

    const quien = perfil.nombre_completo || perfil.correo;
    let cambios;
    if (accion === 'aprobar') {
      if (documento.estado === 'vencido') {
        return NextResponse.json({ error: 'No se puede aprobar un documento vencido.' }, { status: 400 });
      }
      cambios = { aprobado_por: quien, aprobado_en: new Date().toISOString(), observaciones: null, validado_por_humano: true };
      if (documento.estado === 'rechazado') cambios.estado = 'vigente'; // el trigger recalcula según la fecha
    } else if (accion === 'rechazar') {
      cambios = {
        estado: 'rechazado',
        aprobado_por: null,
        aprobado_en: null,
        observaciones: motivo ? `${motivo} (${quien})` : `Rechazado por ${quien}`,
      };
    } else {
      cambios = { aprobado_por: null, aprobado_en: null, observaciones: null };
      if (documento.estado === 'rechazado') cambios.estado = 'vigente';
    }

    const { data: actualizado, error } = await supabaseAdmin
      .from('documentos')
      .update(cambios)
      .eq('id', documento.id)
      .select()
      .single();
    if (error) throw error;

    // Documento rechazado: el registro completo pasa a "5. Rechazados" y se
    // avisa por correo al equipo de la operación (igual que al rechazar en
    // Control de operaciones). Si es del propietario o del conductor,
    // aplica a todos sus vehículos activos.
    let aviso = null;
    if (accion === 'rechazar') {
      aviso = await rechazarVehiculos(documento, motivo, quien, new URL(request.url).origin);
    }

    return NextResponse.json({ documento: actualizado, aviso });
  } catch (err) {
    console.error('Error en PATCH /api/documentos/[id]/revision:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
