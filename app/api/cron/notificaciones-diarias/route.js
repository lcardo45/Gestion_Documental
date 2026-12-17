// ============================================================
// API: /api/cron/notificaciones-diarias
// Cron diario (vercel.json): alertas de vencimiento + kilometraje y
// mantenimientos.
//
// 1) Documentos por vencer y vencidos: reglas y destinatarios en
//    lib/alertasDocumentos.js (auxiliares, coordinadores y las personas
//    asignadas a mano desde el monitor de correos). A cada persona le
//    llega un solo correo con todos sus documentos, una vez por alerta.
// 3) Los lunes: resumen semanal para los administradores
//    (lib/resumenSemanal.js; una vez por semana).
// 2) Kilometraje: se sincroniza con Celuweb (lib/celuweb.js) y, a los
//    4.500 km desde el último mantenimiento, sale el aviso (una vez por
//    ciclo de 5.000 km) al conductor y a la operación del vehículo.
//
// Correo de prueba (verifica la configuración del proveedor):
//   GET /api/cron/notificaciones-diarias?prueba=tu@correo.com
//   (ábrelo en el navegador con sesión de ADMIN iniciada)
//   Alarma real de ejemplo (tabla con documentos en alerta, asunto [PRUEBA]):
//   GET /api/cron/notificaciones-diarias?prueba=tu@correo.com&alerta=1
// Prueba sin enviar nada: GET /api/cron/notificaciones-diarias?simular=1
// (sesión de ADMIN, o el header Authorization: Bearer CRON_SECRET)
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { notificar } from '@/lib/notificaciones';
import { requerirSesion } from '@/lib/auth';
import { sincronizarPendientes } from '@/lib/validiti';
import { sincronizarKilometraje, celuwebConfigurado } from '@/lib/celuweb';
import {
  UMBRAL_AUXILIAR,
  armarCorreo,
  calcularAlertas,
  enviarAlertas,
  traerDestinatariosPosibles,
  destinatariosDe,
  escaparHtml,
} from '@/lib/alertasDocumentos';
import { AVISO_MANTENIMIENTO_KM, CICLO_MANTENIMIENTO_KM } from '@/lib/vehiculos';
import { enviarResumenSemanal, esLunesEnColombia } from '@/lib/resumenSemanal';
import { bearerValido } from '@/lib/secretos';
import { alertasWhatsappActivas, enviarAlertasDocumentosWhatsapp, telefonosSinAlertas, PLANTILLAS } from '@/lib/whatsapp/alertas';
import { telefonoE164 } from '@/lib/whatsapp/api';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  const { searchParams } = new URL(request.url);

  const correoPrueba = searchParams.get('prueba');
  if (correoPrueba) {
    const { error: errorSesion } = await requerirSesion(request, ['admin']);
    if (errorSesion) return errorSesion;
    // Solo a correos de usuarios de la plataforma: un enlace malicioso abierto
    // por un admin no puede mandar datos reales a un correo de afuera
    const { data: usuarioPrueba } = await supabaseAdmin
      .from('perfiles')
      .select('id')
      .eq('correo', correoPrueba.trim().toLowerCase())
      .eq('activo', true)
      .maybeSingle();
    if (!usuarioPrueba) {
      return NextResponse.json({ error: 'La prueba solo se envía a correos de usuarios activos de la plataforma.' }, { status: 400 });
    }

    // &alerta=1 -> manda una ALARMA REAL de ejemplo (misma tabla y asunto que
    // el cron, con documentos que hoy están en alerta) para ver si Microsoft
    // la deja pasar. No queda en log_alertas_documentos: no afecta el cron.
    if (searchParams.get('alerta') === '1') {
      const { data: docs, error: errorDocs } = await supabaseAdmin
        .from('vista_documentos_por_vencer')
        .select('*')
        .lte('dias_restantes', UMBRAL_AUXILIAR)
        .not('vehiculo_activo', 'is', false)
        .order('dias_restantes')
        .limit(15);
      if (errorDocs) return NextResponse.json({ error: errorDocs.message }, { status: 500 });
      if (!docs?.length) return NextResponse.json({ error: 'Hoy no hay documentos en alerta para armar el ejemplo.' }, { status: 400 });
      const { asunto, texto, html } = armarCorreo('(correo de prueba)', docs);
      const estado = await notificar('correo', correoPrueba, 'prueba', texto, null, { asunto: `[PRUEBA] ${asunto}`, html });
      return NextResponse.json({
        correo: correoPrueba,
        estado,
        documentos_en_el_correo: docs.length,
        detalle: 'Si el estado es "enviado" y no llega, revisa Correo no deseado y la cuarentena de Microsoft 365.',
      });
    }

    const estado = await notificar(
      'correo',
      correoPrueba,
      'prueba',
      'Correo de prueba de Encargo a Terceros. Si lo recibes, el envío de alertas está bien configurado.',
      null,
      { asunto: 'Prueba de alertas - Encargo a Terceros' }
    );
    return NextResponse.json({ correo: correoPrueba, estado, detalle: 'Si el estado es "fallido", revisa los logs del servidor (Vercel > Logs).' });
  }

  const simular = searchParams.get('simular') === '1';

  // Sin CRON_SECRET configurado NO corre (antes corría para cualquiera)
  if (!bearerValido(request, 'CRON_SECRET')) {
    // La simulación (no envía nada) también se puede abrir en el navegador
    // con sesión de ADMIN, para ver a quién le llegaría cada alarma.
    if (!simular) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    const { error: errorSesion } = await requerirSesion(request, ['admin']);
    if (errorSesion) return errorSesion;
  }

  const resultado = {
    simulacion: simular,
    estados_documentos_actualizados: null,
    documentos_en_alerta: 0,
    documentos_sin_destinatario: [],
    correos: [],
    kilometraje: null,
    mantenimientos_notificados: 0,
    errores: [],
  };

  try {
    // ------------------------------------------------------------
    // 0) Refrescar el estado guardado de los documentos (vigente /
    //    por_vencer / vencido), que el trigger solo calcula al guardar.
    // ------------------------------------------------------------
    if (!simular) {
      const { data: filas, error: errorRefresco } = await supabaseAdmin.rpc('refrescar_estados_documentos');
      if (errorRefresco) resultado.errores.push(`Refresco de estados: ${errorRefresco.message}`);
      else resultado.estados_documentos_actualizados = filas;

      // Respaldo: consultas de Validiti que se quedaron sin resultado
      try {
        resultado.validiti = await sincronizarPendientes({ limite: 30 });
      } catch (errValiditi) {
        resultado.errores.push(`Validiti: ${errValiditi.message}`);
      }
    }

    // ------------------------------------------------------------
    // 1) DOCUMENTOS POR VENCER Y VENCIDOS
    // ------------------------------------------------------------
    const alertas = await calcularAlertas();
    resultado.documentos_en_alerta = alertas.documentos_en_alerta;
    resultado.documentos_sin_destinatario = alertas.sinDestinatario.map(
      ({ doc }) => `${doc.placa || 'Sin vehículo'} - ${doc.tipo_documento} (${doc.negocio || 'sin negocio asignado'})`
    );

    for (const [correo, { perfil, items }] of alertas.porDestinatario) {
      const resumen = {
        correo,
        rol: perfil.rol,
        documentos: items.map((it) => `${it.doc.placa || 'Sin vehículo'} - ${it.doc.tipo_documento} (${it.tipoAlerta})`),
        estado: 'simulado',
      };
      if (!simular) {
        const { estado, errorLog } = await enviarAlertas(correo, perfil.nombre_completo, items);
        resumen.estado = estado;
        if (errorLog) resultado.errores.push(`Log alertas (${correo}): ${errorLog}`);
      }
      resultado.correos.push(resumen);
    }

    // 1b) Las mismas alertas por WhatsApp al conductor y al propietario
    //     (solo con WHATSAPP_ALERTAS=activas; ver lib/whatsapp/alertas.js)
    try {
      resultado.whatsapp = await enviarAlertasDocumentosWhatsapp({ simular });
    } catch (errWa) {
      resultado.errores.push(`WhatsApp: ${errWa.message}`);
    }
    // Ids de mensajes de WhatsApp ya procesados: con 30 días basta
    if (!simular) {
      await supabaseAdmin
        .from('whatsapp_mensajes')
        .delete()
        .lt('recibido_en', new Date(Date.now() - 30 * 86400000).toISOString());
    }

    // ------------------------------------------------------------
    // 2) KILOMETRAJE (Celuweb) Y MANTENIMIENTO PREVENTIVO
    // ------------------------------------------------------------
    if (celuwebConfigurado()) {
      try {
        const km = await sincronizarKilometraje({ simular });
        resultado.kilometraje = {
          placas_en_celuweb: km.placas_en_celuweb,
          actualizados: km.actualizados.length,
          ignorados: km.ignorados.length,
          servicios: km.servicios,
        };
      } catch (errKm) {
        resultado.errores.push(`Celuweb: ${errKm.message}`);
      }
    }

    if (!simular) {
      const { data: vehiculos, error: errorVehiculos } = await supabaseAdmin
        .from('vehiculos')
        .select(
          'id, placa, negocio_id, kilometraje_actual, kilometraje_ultimo_mantenimiento, ' +
            'conductores!conductor_id(nombre_completo, telefono, correo)'
        )
        .eq('activo', true)
        .eq('notificado_mantenimiento', false);

      if (errorVehiculos) {
        resultado.errores.push(`Vehículos: ${errorVehiculos.message}`);
      } else {
        const destinos = await traerDestinatariosPosibles();
        const sinAlertasWa = alertasWhatsappActivas() ? await telefonosSinAlertas() : new Set();
        for (const v of vehiculos || []) {
          const kmRecorridos = (v.kilometraje_actual || 0) - (v.kilometraje_ultimo_mantenimiento || 0);
          if (kmRecorridos < AVISO_MANTENIMIENTO_KM) continue;

          const kmRestantes = Math.max(CICLO_MANTENIMIENTO_KM - kmRecorridos, 0);
          const detalle = `lleva ${kmRecorridos.toLocaleString('es-CO')} km desde el último mantenimiento (faltan ${kmRestantes.toLocaleString('es-CO')} km para los ${CICLO_MANTENIMIENTO_KM.toLocaleString('es-CO')}).`;
          const asunto = `Mantenimiento preventivo: ${v.placa} (${kmRecorridos.toLocaleString('es-CO')} km)`;

          // Conductor
          const conductor = v.conductores;
          if (conductor) {
            const mensaje = `Hola ${conductor.nombre_completo}, tu vehículo ${v.placa} ${detalle} Por favor agenda la revisión preventiva.`;
            // WhatsApp: con plantilla aprobada y si el conductor no escribió BAJA
            const telefono = telefonoE164(conductor.telefono);
            if (telefono && alertasWhatsappActivas() && !sinAlertasWa.has(telefono)) {
              await notificar('whatsapp', telefono, 'mantenimiento_preventivo', mensaje, v.id, {
                plantilla: {
                  nombre: PLANTILLAS.mantenimiento,
                  parametros: [
                    String(conductor.nombre_completo || '').trim().split(/\s+/)[0] || 'hola',
                    v.placa,
                    kmRecorridos.toLocaleString('es-CO'),
                    CICLO_MANTENIMIENTO_KM.toLocaleString('es-CO'),
                  ],
                },
              });
            }
            if (conductor.correo) await notificar('correo', conductor.correo, 'mantenimiento_preventivo', mensaje, v.id, { asunto });
          }

          // Operación del vehículo (auxiliares, coordinadores y asignados a mano)
          for (const { perfil } of destinatariosDe({ negocioId: v.negocio_id, vehiculoId: v.id, conCoordinadores: true }, destinos)) {
            const mensaje = `Hola ${perfil.nombre_completo}, el vehículo ${v.placa} ${detalle} Hay que programar su mantenimiento preventivo.`;
            const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222"><p>Hola ${escaparHtml(perfil.nombre_completo)},</p><p>El vehículo <b>${escaparHtml(v.placa)}</b> ${escaparHtml(detalle)}</p><p>Hay que programar su mantenimiento preventivo.</p><p style="color:#777;font-size:12px">Mensaje automático de Encargo a Terceros.</p></div>`;
            await notificar('correo', perfil.correo, 'mantenimiento_preventivo', mensaje, v.id, { asunto, html });
          }

          await supabaseAdmin.from('vehiculos').update({ notificado_mantenimiento: true }).eq('id', v.id);
          resultado.mantenimientos_notificados++;
        }
      }
    }

    // ------------------------------------------------------------
    // 3) RESUMEN SEMANAL PARA LOS ADMINISTRADORES (los lunes)
    // ------------------------------------------------------------
    if (!simular && esLunesEnColombia()) {
      try {
        resultado.resumen_semanal = await enviarResumenSemanal({ urlApp: new URL(request.url).origin });
      } catch (errResumen) {
        resultado.errores.push(`Resumen semanal: ${errResumen.message}`);
      }
    }

    return NextResponse.json(resultado);
  } catch (err) {
    console.error('Error en /api/cron/notificaciones-diarias:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
