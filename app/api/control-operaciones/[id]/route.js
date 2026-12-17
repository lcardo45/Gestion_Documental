// ============================================================
// API: /api/control-operaciones/[id]
// PATCH -> acciones del módulo de Control de operaciones sobre un vehículo
//          (el registro vehículo + propietario + conductor).
//
// Etapas (vehiculos.estado_validacion):
//   pendiente     1. Validar antecedentes: Validiti respondió "aprobado con
//                    alertas" (o no hubo consulta automática). Una persona
//                    revisa y marca "Verificado por Validiti", o rechaza.
//   en_revision   2. Validiti ✓: asignar operación, subir documentos y
//                    "Solicitar InfoLAFT" (correo a Servicios ADM).
//   revision_adm  3. En revisión: Servicios ADM (admin) marca InfoLAFT,
//                    Procuraduría y Policía, y aprueba o rechaza.
//   aprobado      4. Aprobados: aprobación de documentos y "Creado en el CAM".
//   rechazado     5. Rechazados.
//   + Spot (activo = false): trabajan de vez en cuando, sin alertas.
//
// Body: { accion, ... }
//   { accion: 'verificar', verificacion: 'validiti', valor }          etapa 1
//   { accion: 'operacion', negocio_id }                                etapas 1-3
//   { accion: 'solicitar_infolaft', negocio_id? }                      etapa 2 -> 3
//   { accion: 'verificar', verificacion: 'infolaft'|'procuraduria'|'policia', valor }
//                                                                      etapa 3, solo admin
//   { accion: 'aprobar' }                                              etapa 3 -> 4, solo admin (avisa por correo)
//   { accion: 'devolver' }                                             etapa 3 -> 2
//   { accion: 'rechazar', observaciones }                              (en la 3, solo admin; avisa por correo)
//   { accion: 'reabrir' }                                              4/5 -> 2 ó 1
//   (CAM ya no es una acción: se marca solo con el código SAP del propietario)
//   { accion: 'ocultar', motivo } / { accion: 'restaurar' }            Spot (admin / coordinador)
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { obtenerAlcance } from '@/lib/alcance';
import { enviarSolicitudInfolaft } from '@/lib/serviciosAdm';
import { notificarRechazo } from '@/lib/correosRechazo';
import { notificarAprobacion } from '@/lib/correosAprobacion';
import { ocultarAntecedentes } from '@/lib/antecedentes';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Validaciones de seguridad que hace Servicios ADM en la etapa 3
const VALIDACIONES_ADM = {
  infolaft: 'verificado_infolaft',
  procuraduria: 'verificado_procuraduria',
  policia: 'verificado_policia',
};

const SELECT_VEHICULO = `
  *,
  conductores!conductor_id(id, nombre_completo, numero_documento, tipo_identificacion, telefono, ciudad, validiti_resultado, validiti_detalle, validiti_en, validiti_pdf_ruta),
  propietarios(id, nombre_completo, numero_documento, contacto, ciudad_residencia, validiti_resultado, validiti_detalle, validiti_en, validiti_pdf_ruta),
  negocios(id, nombre, ciudad, area)
`;

export async function PATCH(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const perfil = sesion.perfil;
  const esAdmin = perfil.rol === 'admin';
  const vehiculoId = params.id;

  try {
    const body = await request.json().catch(() => ({}));
    const { accion } = body;

    const { data: vehiculo, error: errorVehiculo } = await supabaseAdmin
      .from('vehiculos')
      .select(SELECT_VEHICULO)
      .eq('id', vehiculoId)
      .maybeSingle();

    if (errorVehiculo) throw errorVehiculo;
    if (!vehiculo) return NextResponse.json({ error: 'Vehículo no encontrado.' }, { status: 404 });

    // El vehículo debe estar dentro del alcance del usuario (o aún sin operación asignada)
    const alcance = await obtenerAlcance(perfil);
    if (alcance.restringido && vehiculo.negocio_id && !alcance.ids.includes(vehiculo.negocio_id)) {
      return NextResponse.json({ error: 'Este vehículo no pertenece a tu operación.' }, { status: 403 });
    }
    const negocioPermitido = (id) => !alcance.restringido || alcance.ids.includes(id);

    const ahora = new Date().toISOString();
    const quien = perfil.nombre_completo || perfil.correo;
    const etapa = vehiculo.estado_validacion;
    const error = (mensaje, status = 400) => NextResponse.json({ error: mensaje }, { status });
    let cambios = {};
    let aviso = null;

    switch (accion) {
      case 'verificar': {
        const valor = Boolean(body.valor);
        if (body.verificacion === 'validiti') {
          if (!['pendiente', 'en_revision'].includes(etapa)) return error('Esta verificación ya no se puede cambiar.');
          cambios = {
            verificado_validiti: valor,
            verificado_validiti_por: valor ? quien : null,
            verificado_validiti_en: valor ? ahora : null,
            // Validiti es la que mueve la etapa 1 -> 2
            estado_validacion: valor ? 'en_revision' : 'pendiente',
          };
          break;
        }
        const columna = VALIDACIONES_ADM[body.verificacion];
        if (!columna) return error('Verificación inválida.');
        if (!esAdmin) return error('Las validaciones de seguridad las marca Servicios ADM.', 403);
        if (etapa !== 'revision_adm') return error('Estas validaciones se marcan en la etapa "3. En revisión".');
        cambios = {
          [columna]: valor,
          [`${columna}_por`]: valor ? quien : null,
          [`${columna}_en`]: valor ? ahora : null,
        };
        break;
      }

      case 'operacion': {
        if (!['pendiente', 'en_revision', 'revision_adm'].includes(etapa)) {
          return error('La operación se cambia desde el módulo de Vehículos (Reasignar).');
        }
        const negocioId = body.negocio_id || null;
        if (negocioId && !negocioPermitido(negocioId)) return error('No puedes asignar una operación que no es tuya.', 403);
        cambios = { negocio_id: negocioId };
        break;
      }

      case 'solicitar_infolaft': {
        if (etapa !== 'en_revision') return error('InfoLAFT se solicita en la etapa "2. Validiti ✓".');
        const negocioId = body.negocio_id || vehiculo.negocio_id;
        if (!negocioId) return error('Asigna la operación antes de solicitar InfoLAFT.');
        if (!negocioPermitido(negocioId)) return error('No puedes asignar una operación que no es tuya.', 403);
        cambios = {
          estado_validacion: 'revision_adm',
          negocio_id: negocioId,
          infolaft_solicitado_por: quien,
          infolaft_solicitado_en: ahora,
        };
        break;
      }

      case 'devolver':
        if (etapa !== 'revision_adm') return error('Solo se devuelven registros que están en "3. En revisión".');
        cambios = { estado_validacion: 'en_revision' };
        break;

      case 'aprobar': {
        if (!esAdmin) return error('La aprobación la hace Servicios ADM.', 403);
        if (etapa !== 'revision_adm') return error('Se aprueba desde la etapa "3. En revisión".');
        const faltan = Object.keys(VALIDACIONES_ADM).filter((k) => !vehiculo[VALIDACIONES_ADM[k]]);
        if (faltan.length > 0) return error('Para aprobar, marca InfoLAFT, Procuraduría y Policía.');
        if (!vehiculo.negocio_id) return error('El registro no tiene operación asignada.');
        cambios = { estado_validacion: 'aprobado' };
        break;
      }

      case 'rechazar':
        if (etapa === 'revision_adm' && !esAdmin) return error('En esta etapa rechaza Servicios ADM.', 403);
        cambios = {
          estado_validacion: 'rechazado',
          observaciones_validacion: body.observaciones || null,
          rechazado_por: quien,
          rechazado_en: ahora,
        };
        break;

      case 'reabrir':
        if (!['aprobado', 'rechazado'].includes(etapa)) return error('Solo se reabren registros aprobados o rechazados.');
        cambios = {
          estado_validacion: vehiculo.verificado_validiti ? 'en_revision' : 'pendiente',
          ...(etapa === 'rechazado' ? { rechazado_por: null, rechazado_en: null } : {}),
        };
        break;

      case 'cam':
        // Ya no se marca a mano: sale del código SAP del propietario (lib/cam.js)
        return error('"Creado en el CAM" se marca solo al registrar el código SAP en la ficha del propietario.');

      case 'ocultar':
      case 'restaurar': {
        if (!['admin', 'coordinador'].includes(perfil.rol)) {
          return error('Solo administradores y coordinadores pueden pasar registros a Spot.', 403);
        }
        cambios =
          accion === 'ocultar'
            ? { activo: false, oculto_motivo: body.motivo || null, oculto_por: quien, oculto_en: ahora }
            : { activo: true, oculto_motivo: null, oculto_por: null, oculto_en: null };
        break;
      }

      default:
        return error('Acción no reconocida.');
    }

    cambios.actualizado_en = ahora;

    const { data: actualizado, error: errorUpdate } = await supabaseAdmin
      .from('vehiculos')
      .update(cambios)
      .eq('id', vehiculoId)
      .select(SELECT_VEHICULO)
      .single();

    if (errorUpdate) throw errorUpdate;

    // Cambio de operación: queda en el historial de asignaciones
    if ('negocio_id' in cambios && cambios.negocio_id !== vehiculo.negocio_id) {
      const { data: negocios } = await supabaseAdmin
        .from('negocios')
        .select('id, nombre')
        .in('id', [vehiculo.negocio_id, cambios.negocio_id].filter(Boolean));
      const nombre = (id) => negocios?.find((n) => n.id === id)?.nombre || null;
      await supabaseAdmin.from('historial_asignaciones').insert({
        vehiculo_id: vehiculoId,
        campo: 'negocio',
        valor_anterior_id: vehiculo.negocio_id,
        valor_nuevo_id: cambios.negocio_id,
        valor_anterior_texto: nombre(vehiculo.negocio_id),
        valor_nuevo_texto: nombre(cambios.negocio_id),
        motivo: `Asignado en Control de operaciones por ${quien}`,
      });
    }

    // Solicitud de InfoLAFT: correo a Servicios ADM
    if (accion === 'solicitar_infolaft') {
      try {
        const envio = await enviarSolicitudInfolaft({
          vehiculo: actualizado,
          negocio: actualizado.negocios,
          solicitante: quien,
          urlApp: new URL(request.url).origin,
        });
        if (envio.sinDestinatarios) {
          aviso = 'Quedó en "En revisión", pero no hay una persona principal de Servicios ADM configurada: avisa al administrador.';
        } else if (envio.enviados.length === 0) {
          aviso = 'Quedó en "En revisión", pero el correo a Servicios ADM no se pudo enviar. Avísales directamente.';
        } else {
          aviso = `Solicitud enviada a Servicios ADM (${envio.enviados.join(', ')}).`;
        }
      } catch (errCorreo) {
        console.error('Error enviando la solicitud de InfoLAFT:', errCorreo);
        aviso = 'Quedó en "En revisión", pero el correo a Servicios ADM falló. Avísales directamente.';
      }
    }

    // Aprobación: correo al equipo de la operación (o a los administradores)
    if (accion === 'aprobar') {
      const envio = await notificarAprobacion({ vehiculoId, quien, urlApp: new URL(request.url).origin });
      if (envio.enviados.length) aviso = `Aprobado. Se avisó por correo a: ${envio.enviados.join(', ')}.`;
      else if (envio.sinDestinatarios) aviso = 'Aprobado. No hay nadie de la operación con correo para avisarle.';
      else aviso = 'Aprobado, pero el correo de aviso no se pudo enviar. Revisa el monitor de correos.';
    }

    // Rechazo: correo al equipo de la operación (o a los administradores)
    if (accion === 'rechazar') {
      const envio = await notificarRechazo({ vehiculoId, quien, urlApp: new URL(request.url).origin });
      if (envio.enviados.length) aviso = `Rechazado. Se avisó por correo a: ${envio.enviados.join(', ')}.`;
      else if (envio.sinDestinatarios) aviso = 'Rechazado. No hay nadie de la operación con correo para avisarle.';
      else aviso = 'Rechazado, pero el correo de aviso no se pudo enviar. Revisa el monitor de correos.';
    }

    return NextResponse.json(ocultarAntecedentes({ vehiculo: actualizado, aviso }, sesion.perfil));
  } catch (err) {
    console.error('Error en PATCH /api/control-operaciones/[id]:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
