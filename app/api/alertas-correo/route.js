// ============================================================
// API: /api/alertas-correo   (monitor de correos; admin y coordinador)
// GET  -> estado de las alertas de HOY:
//           correos_hoy : lo que se intentó enviar hoy (enviado /
//                         fallido + motivo), según `notificaciones`
//           documentos  : una fila por documento en alerta, con sus
//                         destinatarios (enviado / pendiente) y la
//                         situación: enviado | por_enviar | sin_destinatario
//           asignaciones: personas asignadas a mano por vehículo
// POST -> { accion: 'enviar', correo }  envía YA las pendientes de esa persona
//         { accion: 'enviar_documentos', documento_ids }  envía YA las
//             pendientes de esos documentos (un correo por persona)
//         { accion: 'enviar_todo' }  envía YA todo lo pendiente que el usuario
//             ve (sirve para reintentar los que fallaron hoy)
//         { accion: 'asignar', perfil_id, documento_ids }  asigna esa persona
//             a los vehículos de esos documentos (desde mañana el envío
//             diario se los manda) y le envía ya lo que no le haya llegado
//         { accion: 'quitar', vehiculo_id, perfil_id }  quita una asignación
//         { accion: 'resumen_semanal' }  (admin) le envía YA el resumen
//             semanal a quien lo pide, para revisarlo
//         { accion: 'reintentar', ids }  reintenta esos correos que fallaron
// GET también trae fallidos_anteriores: los que fallaron en los 7 días
// previos y siguen sin enviarse (para poder reintentarlos).
// El coordinador solo ve y gestiona los documentos de sus negocios.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { obtenerAlcance } from '@/lib/alcance';
import { calcularAlertas, enviarAlertas, inicioDeHoyColombia } from '@/lib/alertasDocumentos';
import { enviarResumenSemanal } from '@/lib/resumenSemanal';
import { reintentarNotificacion } from '@/lib/notificaciones';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ROLES = ['admin', 'coordinador'];

function resumenDoc({ doc, tipoAlerta }) {
  return {
    documento_id: doc.documento_id,
    vehiculo_id: doc.vehiculo_id,
    placa: doc.placa,
    tipo_documento: doc.tipo_documento,
    aplica_a: doc.aplica_a,
    responsable: doc.responsable,
    negocio: doc.negocio ? `${doc.negocio}${doc.ciudad ? ` (${doc.ciudad})` : ''}` : null,
    negocio_id: doc.negocio_id,
    dias_restantes: doc.dias_restantes,
    fecha_vencimiento: doc.fecha_vencimiento,
    tipo_alerta: tipoAlerta,
  };
}

async function contexto(perfil) {
  const alcance = await obtenerAlcance(perfil);
  const ids = new Set(alcance.ids);
  // El admin ve todo (también lo que no tiene negocio); el coordinador, sus negocios
  const visible = (item) => perfil.rol === 'admin' || ids.has(item.doc.negocio_id);
  return { visible };
}

export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ROLES);
  if (errorSesion) return errorSesion;

  try {
    const { visible } = await contexto(sesion.perfil);
    const { fecha, desde } = inicioDeHoyColombia();

    const hace7 = new Date(new Date(desde).getTime() - 7 * 86400000).toISOString();
    const [alertas, correosHoy, fallidosAnteriores, perfiles, asignaciones] = await Promise.all([
      calcularAlertas(),
      supabaseAdmin
        .from('notificaciones')
        .select('id, destinatario, tipo, estado, error, asunto, enviado_en')
        .eq('canal', 'correo')
        .gte('enviado_en', desde)
        .order('enviado_en', { ascending: false })
        .limit(500),
      supabaseAdmin
        .from('notificaciones')
        .select('id, destinatario, tipo, estado, error, asunto, enviado_en')
        .eq('canal', 'correo')
        .neq('estado', 'enviado')
        .gte('enviado_en', hace7)
        .lt('enviado_en', desde)
        .order('enviado_en', { ascending: false })
        .limit(200),
      supabaseAdmin.from('perfiles').select('id, nombre_completo, correo, rol').eq('activo', true).order('nombre_completo'),
      supabaseAdmin
        .from('responsables_alertas')
        .select('vehiculo_id, perfil_id, asignado_por, asignado_en, vehiculos(placa, negocio_id), perfiles(nombre_completo, correo)')
        .order('asignado_en', { ascending: false }),
    ]);
    if (correosHoy.error) throw correosHoy.error;

    // Una fila por DOCUMENTO en alerta, con a quién le llegó / le falta llegar
    const perfilPorCorreo = new Map((perfiles.data || []).filter((p) => p.correo).map((p) => [p.correo.toLowerCase(), p]));
    const documentos = new Map();
    const fila = (it) => {
      if (!documentos.has(it.doc.documento_id)) documentos.set(it.doc.documento_id, { ...resumenDoc(it), destinatarios: [] });
      return documentos.get(it.doc.documento_id);
    };
    const agregarDestino = (f, correo, estado, perfil, motivo) => {
      if (f.destinatarios.some((d) => d.correo === correo)) return;
      f.destinatarios.push({ correo, estado, nombre: perfil?.nombre_completo || correo, rol: perfil?.rol || null, motivo: motivo || null });
    };
    for (const it of alertas.enviadas.filter(visible)) agregarDestino(fila(it), it.correo, 'enviado', perfilPorCorreo.get(it.correo));
    for (const [correo, grupo] of alertas.porDestinatario) {
      for (const it of grupo.items.filter(visible)) agregarDestino(fila(it), correo, 'pendiente', grupo.perfil, grupo.motivo);
    }
    for (const it of alertas.sinDestinatario.filter(visible)) fila(it);
    const listaDocs = [...documentos.values()]
      .map((d) => ({
        ...d,
        situacion: d.destinatarios.length === 0 ? 'sin_destinatario' : d.destinatarios.some((x) => x.estado === 'pendiente') ? 'por_enviar' : 'enviado',
      }))
      .sort((a, b) => a.dias_restantes - b.dias_restantes || String(a.placa).localeCompare(String(b.placa)));
    const contar = (s) => listaDocs.filter((d) => d.situacion === s).length;
    const filasHoy = correosHoy.data || [];

    return NextResponse.json({
      fecha,
      resumen: {
        documentos_en_alerta: listaDocs.length,
        enviados_hoy: filasHoy.filter((c) => c.estado === 'enviado').length,
        fallidos_hoy: filasHoy.filter((c) => c.estado !== 'enviado').length,
        avisados: contar('enviado'),
        pendientes: contar('por_enviar'),
        sin_destinatario: contar('sin_destinatario'),
      },
      correos_hoy: filasHoy,
      fallidos_anteriores: fallidosAnteriores.data || [],
      documentos: listaDocs,
      perfiles: (perfiles.data || []).filter((p) => p.correo),
      asignaciones: (asignaciones.data || [])
        .filter((a) => sesion.perfil.rol === 'admin' || !a.vehiculos?.negocio_id || visible({ doc: { negocio_id: a.vehiculos.negocio_id } }))
        .map((a) => ({
          vehiculo_id: a.vehiculo_id,
          perfil_id: a.perfil_id,
          placa: a.vehiculos?.placa,
          nombre: a.perfiles?.nombre_completo,
          correo: a.perfiles?.correo,
          asignado_por: a.asignado_por,
          asignado_en: a.asignado_en,
        })),
      puede_quitar: sesion.perfil.rol === 'admin',
      es_admin: sesion.perfil.rol === 'admin',
    });
  } catch (err) {
    console.error('Error en GET /api/alertas-correo:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ROLES);
  if (errorSesion) return errorSesion;
  const quien = sesion.perfil.nombre_completo || sesion.perfil.correo;

  try {
    const body = await request.json().catch(() => ({}));
    const { visible } = await contexto(sesion.perfil);

    if (body.accion === 'quitar') {
      if (sesion.perfil.rol !== 'admin') return NextResponse.json({ error: 'Solo un administrador quita asignaciones.' }, { status: 403 });
      const { error } = await supabaseAdmin
        .from('responsables_alertas')
        .delete()
        .eq('vehiculo_id', body.vehiculo_id)
        .eq('perfil_id', body.perfil_id);
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }

    if (body.accion === 'resumen_semanal') {
      if (sesion.perfil.rol !== 'admin') return NextResponse.json({ error: 'El resumen semanal es para administradores.' }, { status: 403 });
      const r = await enviarResumenSemanal({ soloA: sesion.perfil.correo, urlApp: new URL(request.url).origin });
      const estado = r.resultados?.[0]?.estado;
      if (estado !== 'enviado') return NextResponse.json({ error: r.motivo || `No se pudo enviar (estado: ${estado}).` }, { status: 502 });
      return NextResponse.json({ ok: true, mensaje: `Resumen semanal enviado a ${sesion.perfil.correo}. A los admin les llega solo cada lunes.` });
    }

    if (body.accion === 'reintentar') return reintentar(body, visible);

    const alertas = await calcularAlertas();

    if (body.accion === 'enviar') {
      const correo = String(body.correo || '').toLowerCase();
      const grupo = alertas.porDestinatario.get(correo);
      const items = (grupo?.items || []).filter(visible);
      if (!items.length) return NextResponse.json({ error: 'Esa persona no tiene alertas pendientes.' }, { status: 400 });
      const { estado, errorLog } = await enviarAlertas(correo, grupo.perfil.nombre_completo, items);
      return respuestaEnvio(estado, errorLog, correo, items.length);
    }

    // Envía YA las alertas pendientes de esos documentos (un correo por persona).
    // enviar_todo: todas las pendientes visibles (reintento de las que fallaron).
    if (body.accion === 'enviar_documentos' || body.accion === 'enviar_todo') {
      const todos = body.accion === 'enviar_todo';
      const idsDocs = new Set(Array.isArray(body.documento_ids) ? body.documento_ids : []);
      let enviados = 0;
      const fallos = [];
      for (const [correo, grupo] of alertas.porDestinatario) {
        const items = grupo.items.filter((it) => (todos || idsDocs.has(it.doc.documento_id)) && visible(it));
        if (!items.length) continue;
        const { estado } = await enviarAlertas(correo, grupo.perfil.nombre_completo, items);
        if (estado === 'enviado') enviados++;
        else fallos.push(correo);
      }
      if (!enviados && !fallos.length) {
        return NextResponse.json(
          { error: todos ? 'No hay alertas pendientes por enviar.' : 'Esos documentos no tienen alertas pendientes (sin destinatario o ya enviadas).' },
          { status: 400 }
        );
      }
      if (fallos.length) {
        return NextResponse.json(
          { error: `Salieron ${enviados} correo(s); fallaron ${fallos.length}: ${fallos.join(', ')}. Revisa el motivo en "Correos de hoy".` },
          { status: 502 }
        );
      }
      return NextResponse.json({ ok: true, mensaje: `Listo: ${enviados} correo(s) enviados.` });
    }

    if (body.accion === 'asignar') {
      const { data: perfil } = await supabaseAdmin
        .from('perfiles')
        .select('id, nombre_completo, correo, activo')
        .eq('id', body.perfil_id)
        .maybeSingle();
      if (!perfil?.activo || !perfil.correo) return NextResponse.json({ error: 'Selecciona una persona activa con correo.' }, { status: 400 });

      // Cualquier documento en alerta (no solo los sin destinatario): la persona
      // se suma a quienes ya lo reciben. No se le repite lo que ya le llegó.
      const idsDocs = new Set(Array.isArray(body.documento_ids) ? body.documento_ids : []);
      const correoPerfil = perfil.correo.toLowerCase();
      const todos = [
        ...alertas.sinDestinatario,
        ...[...alertas.porDestinatario.values()].flatMap((g) => g.items),
        ...alertas.enviadas,
      ];
      const yaLeLlego = new Set(alertas.enviadas.filter((e) => e.correo === correoPerfil).map((e) => e.doc.documento_id));
      const porId = new Map();
      for (const it of todos) {
        if (idsDocs.has(it.doc.documento_id) && visible(it) && !porId.has(it.doc.documento_id)) porId.set(it.doc.documento_id, it);
      }
      const seleccionados = [...porId.values()];
      if (!seleccionados.length) return NextResponse.json({ error: 'Esos documentos ya no están en alerta.' }, { status: 400 });
      const items = seleccionados.filter((it) => !yaLeLlego.has(it.doc.documento_id));

      // Queda asignada a esos vehículos para los próximos envíos
      const vehiculos = [...new Set(seleccionados.map((it) => it.doc.vehiculo_id).filter(Boolean))];
      if (vehiculos.length) {
        const { error } = await supabaseAdmin
          .from('responsables_alertas')
          .upsert(vehiculos.map((vehiculo_id) => ({ vehiculo_id, perfil_id: perfil.id, asignado_por: quien })), {
            onConflict: 'vehiculo_id,perfil_id',
          });
        if (error) throw error;
      }
      if (!items.length) {
        return NextResponse.json({ ok: true, mensaje: `${perfil.nombre_completo} ya había recibido esos documentos. Queda asignado a ${vehiculos.length} vehículo(s).` });
      }
      const { estado, errorLog } = await enviarAlertas(perfil.correo, perfil.nombre_completo, items);
      return respuestaEnvio(estado, errorLog, perfil.correo, items.length, vehiculos.length);
    }

    return NextResponse.json({ error: 'Acción no reconocida.' }, { status: 400 });
  } catch (err) {
    console.error('Error en POST /api/alertas-correo:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/**
 * Reintenta correos que fallaron (filas de `notificaciones`).
 *  - Alertas de vencimiento: se reenvía lo que la persona tenga pendiente
 *    HOY (enviarAlertas deja su registro por documento y una fila nueva);
 *    la fila vieja que falló se borra para no contarla dos veces.
 *  - Los demás (rechazos, resúmenes...): se reenvía el mismo correo y se
 *    actualiza esa misma fila.
 */
async function reintentar(body, visible) {
  const ids = (Array.isArray(body.ids) ? body.ids : []).filter((id) => typeof id === 'string').slice(0, 200);
  if (!ids.length) return NextResponse.json({ error: 'Selecciona al menos un correo.' }, { status: 400 });

  const { data: filas, error } = await supabaseAdmin
    .from('notificaciones')
    .select('*')
    .in('id', ids)
    .eq('canal', 'correo')
    .neq('estado', 'enviado');
  if (error) throw error;
  if (!filas?.length) return NextResponse.json({ error: 'Esos correos ya se enviaron o no existen.' }, { status: 400 });

  let enviados = 0;
  let sinPendiente = 0;
  const fallos = [];

  // 1. Alertas de vencimiento, agrupadas por persona
  const deAlertas = filas.filter((f) => f.tipo === 'documento_por_vencer');
  if (deAlertas.length) {
    const alertas = await calcularAlertas();
    const porCorreo = new Map();
    for (const f of deAlertas) {
      const correo = f.destinatario.toLowerCase();
      porCorreo.set(correo, [...(porCorreo.get(correo) || []), f.id]);
    }
    for (const [correo, idsViejos] of porCorreo) {
      const grupo = alertas.porDestinatario.get(correo);
      const items = (grupo?.items || []).filter(visible);
      if (items.length) {
        const { estado } = await enviarAlertas(correo, grupo.perfil.nombre_completo, items);
        if (estado === 'enviado') enviados++;
        else fallos.push(correo);
      } else {
        sinPendiente++; // ya le llegó por otro envío o el documento salió de alerta
      }
      await supabaseAdmin.from('notificaciones').delete().in('id', idsViejos);
    }
  }

  // 2. Los demás correos, tal cual se intentaron
  for (const fila of filas.filter((f) => f.tipo !== 'documento_por_vencer')) {
    const r = await reintentarNotificacion(fila);
    if (r.estado === 'enviado') enviados++;
    else fallos.push(fila.destinatario);
  }

  const partes = [`${enviados} correo(s) enviados`];
  if (sinPendiente) partes.push(`${sinPendiente} ya no tenían alertas pendientes (se quitaron de la lista)`);
  if (fallos.length) {
    return NextResponse.json(
      { error: `${partes.join('; ')}. Volvieron a fallar ${fallos.length}: ${[...new Set(fallos)].join(', ')}. Revisa el motivo en la lista.` },
      { status: 502 }
    );
  }
  return NextResponse.json({ ok: true, mensaje: `Listo: ${partes.join('; ')}.` });
}

function respuestaEnvio(estado, errorLog, correo, documentos, vehiculosAsignados = 0) {
  if (estado !== 'enviado') {
    return NextResponse.json(
      { error: `No se pudo enviar a ${correo} (estado: ${estado}). Revisa el motivo en la lista de correos de hoy.`, estado },
      { status: 502 }
    );
  }
  return NextResponse.json({
    ok: true,
    estado,
    mensaje:
      `Enviado a ${correo} (${documentos} documento(s)).` +
      (vehiculosAsignados ? ` Queda asignado a ${vehiculosAsignados} vehículo(s) para los próximos envíos.` : '') +
      (errorLog ? ` Ojo: no se guardó el registro (${errorLog}).` : ''),
  });
}
