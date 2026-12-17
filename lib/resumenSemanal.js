// ============================================================
// lib/resumenSemanal.js — Resumen semanal para los ADMINISTRADORES.
// Los admin no reciben las alertas diarias (no tienen negocio fijo;
// solo les llegan las de los vehículos a los que se les asigne en el
// monitor de correos). En cambio, cada lunes les llega este resumen de
// todos los negocios:
//   - documentos vencidos / por vencer, por negocio,
//   - documentos que nadie recibe (sin auxiliar ni coordinador),
//   - correos de la semana (enviados / fallidos),
//   - vehículos que ya pasaron los 4.500 km sin mantenimiento,
//   - preoperacionales con novedades de la semana.
// Lo dispara el envío diario (los lunes, una vez por semana) o el botón
// del monitor de correos.
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { notificar } from './notificaciones';
import { traerTodas } from './alcance';
import { calcularAlertas, escaparHtml, inicioDeHoyColombia, UMBRAL_COORDINADOR } from './alertasDocumentos';
import { AVISO_MANTENIMIENTO_KM, estadoMantenimiento } from './vehiculos';

const TIPO = 'resumen_semanal';

/** ¿Ya salió el resumen en los últimos 6 días? */
async function yaSalioEstaSemana() {
  const desde = new Date(Date.now() - 6 * 86400000).toISOString();
  const { count } = await supabaseAdmin
    .from('notificaciones')
    .select('id', { count: 'exact', head: true })
    .eq('tipo', TIPO)
    .eq('estado', 'enviado')
    .gte('enviado_en', desde);
  return (count || 0) > 0;
}

export function esLunesEnColombia() {
  return new Date(Date.now() - 5 * 3600 * 1000).getUTCDay() === 1;
}

async function armarDatos() {
  const hace7 = new Date(Date.now() - 7 * 86400000).toISOString();
  const [alertas, correos, vehiculos, preop] = await Promise.all([
    calcularAlertas(),
    supabaseAdmin.from('notificaciones').select('estado').eq('canal', 'correo').neq('tipo', TIPO).gte('enviado_en', hace7),
    traerTodas(() =>
      supabaseAdmin
        .from('vehiculos')
        .select('id, placa, kilometraje_actual, kilometraje_ultimo_mantenimiento, negocios(nombre, ciudad)')
        .eq('activo', true)
        .order('id')
    ),
    supabaseAdmin
      .from('preoperacionales')
      .select('vehiculo_id, vehiculos(placa)')
      .eq('estado_general', 'con_novedades')
      .gte('fecha', hace7.slice(0, 10)),
  ]);

  // Documentos en alerta por negocio (los que ya salieron y los pendientes cuentan igual)
  const porDoc = new Map();
  for (const it of [...alertas.enviadas, ...alertas.sinDestinatario, ...[...alertas.porDestinatario.values()].flatMap((g) => g.items)]) {
    porDoc.set(it.doc.documento_id, it.doc);
  }
  const porNegocio = new Map();
  for (const d of porDoc.values()) {
    const negocio = d.negocio ? `${d.negocio}${d.ciudad ? ` (${d.ciudad})` : ''}` : 'Sin negocio';
    if (!porNegocio.has(negocio)) porNegocio.set(negocio, { negocio, vencidos: 0, urgentes: 0, proximos: 0 });
    const fila = porNegocio.get(negocio);
    if (d.dias_restantes < 0) fila.vencidos++;
    else if (d.dias_restantes <= UMBRAL_COORDINADOR) fila.urgentes++;
    else fila.proximos++;
  }

  const mantenimiento = vehiculos
    .map((v) => ({ ...v, estado: estadoMantenimiento(v) }))
    .filter((v) => !v.estado.sinKilometraje && v.estado.recorridos >= AVISO_MANTENIMIENTO_KM)
    .sort((a, b) => b.estado.recorridos - a.estado.recorridos);

  const novedades = new Map();
  for (const p of preop.data || []) {
    const placa = p.vehiculos?.placa || '—';
    novedades.set(placa, (novedades.get(placa) || 0) + 1);
  }

  const filasCorreo = correos.data || [];
  return {
    negocios: [...porNegocio.values()].sort((a, b) => b.vencidos - a.vencidos || a.negocio.localeCompare(b.negocio)),
    sinDestinatario: alertas.sinDestinatario.length,
    correosEnviados: filasCorreo.filter((c) => c.estado === 'enviado').length,
    correosFallidos: filasCorreo.filter((c) => c.estado !== 'enviado').length,
    mantenimiento,
    novedades: [...novedades].sort((a, b) => b[1] - a[1]),
  };
}

function armarCorreo(nombre, d, urlApp) {
  const celda = 'padding:5px 10px;border-bottom:1px solid #eee';
  const total = d.negocios.reduce((t, n) => ({ v: t.v + n.vencidos, u: t.u + n.urgentes, p: t.p + n.proximos }), { v: 0, u: 0, p: 0 });
  const filasNegocio = d.negocios
    .map(
      (n) => `<tr><td style="${celda}">${escaparHtml(n.negocio)}</td><td style="${celda};color:#c00"><b>${n.vencidos}</b></td><td style="${celda};color:#b36b00">${n.urgentes}</td><td style="${celda}">${n.proximos}</td></tr>`
    )
    .join('');
  const listaMto = d.mantenimiento
    .slice(0, 20)
    .map((v) => `<li><b>${escaparHtml(v.placa)}</b>: ${v.estado.recorridos.toLocaleString('es-CO')} km desde el último mantenimiento${v.negocios ? ` · ${escaparHtml(v.negocios.nombre)}` : ''}</li>`)
    .join('');
  const listaNov = d.novedades
    .slice(0, 20)
    .map(([placa, veces]) => `<li><b>${escaparHtml(placa)}</b>: ${veces} preoperacional(es) con novedades</li>`)
    .join('');

  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">
    <p>Hola ${escaparHtml(nombre)},</p>
    <p>Este es el resumen semanal de Encargo a Terceros (todos los negocios).</p>
    <h3 style="font-size:15px;margin:16px 0 6px">Documentos</h3>
    <p style="margin:0 0 6px"><b style="color:#c00">${total.v} vencidos</b> · <b style="color:#b36b00">${total.u} vencen en 3 días o menos</b> · ${total.p} vencen en 4 a 7 días</p>
    ${d.negocios.length ? `<table style="border-collapse:collapse;font-size:13px"><thead><tr style="background:#f3f3f3;text-align:left"><th style="padding:5px 10px">Negocio</th><th style="padding:5px 10px">Vencidos</th><th style="padding:5px 10px">≤ 3 días</th><th style="padding:5px 10px">4–7 días</th></tr></thead><tbody>${filasNegocio}</tbody></table>` : '<p>No hay documentos en alerta.</p>'}
    ${d.sinDestinatario ? `<p style="color:#c00"><b>${d.sinDestinatario} documento(s) en alerta no le llegan a nadie</b> (su operación no tiene auxiliar ni coordinador). Asígnalos en el monitor de correos.</p>` : ''}
    <h3 style="font-size:15px;margin:16px 0 6px">Correos de la semana</h3>
    <p style="margin:0">${d.correosEnviados} enviados · ${d.correosFallidos ? `<b style="color:#c00">${d.correosFallidos} fallaron</b>` : '0 fallaron'}</p>
    <h3 style="font-size:15px;margin:16px 0 6px">Mantenimiento preventivo</h3>
    ${d.mantenimiento.length ? `<p style="margin:0 0 4px">${d.mantenimiento.length} vehículo(s) pasaron los ${AVISO_MANTENIMIENTO_KM.toLocaleString('es-CO')} km sin mantenimiento registrado:</p><ul style="margin:0">${listaMto}</ul>` : '<p style="margin:0">Ningún vehículo pendiente.</p>'}
    <h3 style="font-size:15px;margin:16px 0 6px">Preoperacionales con novedades (últimos 7 días)</h3>
    ${d.novedades.length ? `<ul style="margin:0">${listaNov}</ul>` : '<p style="margin:0">Sin novedades.</p>'}
    ${urlApp ? `<p style="margin-top:16px"><a href="${escaparHtml(urlApp)}/admin/correos">Abrir el monitor de correos</a> · <a href="${escaparHtml(urlApp)}/dashboard">Abrir el dashboard</a></p>` : ''}
    <p style="color:#777;font-size:12px">Mensaje automático de Encargo a Terceros. Te llega por ser administrador.</p>
  </div>`;

  const texto = [
    `Hola ${nombre},`,
    '',
    `Resumen semanal: ${total.v} documentos vencidos, ${total.u} vencen en 3 días o menos, ${total.p} en 4 a 7 días.`,
    ...d.negocios.map((n) => `- ${n.negocio}: ${n.vencidos} vencidos, ${n.urgentes} ≤3 días, ${n.proximos} 4-7 días`),
    d.sinDestinatario ? `${d.sinDestinatario} documentos en alerta no le llegan a nadie.` : '',
    `Correos de la semana: ${d.correosEnviados} enviados, ${d.correosFallidos} fallaron.`,
    `Mantenimiento: ${d.mantenimiento.length} vehículos pasaron los ${AVISO_MANTENIMIENTO_KM} km.`,
    `Preoperacionales con novedades: ${d.novedades.length} vehículos.`,
  ]
    .filter(Boolean)
    .join('\n');

  const asunto = `Resumen semanal: ${total.v} vencidos, ${total.u} por vencer en 3 días${d.mantenimiento.length ? `, ${d.mantenimiento.length} mantenimientos` : ''}`;
  return { asunto, texto, html };
}

/**
 * Envía el resumen a todos los admin activos con correo.
 * @param {{forzar?: boolean, soloA?: string, urlApp?: string}} opciones
 *   forzar: aunque ya haya salido esta semana · soloA: un solo correo (prueba)
 */
export async function enviarResumenSemanal({ forzar = false, soloA = null, urlApp = null } = {}) {
  if (!forzar && !soloA && (await yaSalioEstaSemana())) return { enviado: false, motivo: 'Ya salió esta semana.' };

  let destinatarios;
  if (soloA) {
    const { data } = await supabaseAdmin.from('perfiles').select('correo, nombre_completo').eq('correo', soloA).maybeSingle();
    destinatarios = [{ correo: soloA, nombre_completo: data?.nombre_completo || '' }];
  } else {
    const { data } = await supabaseAdmin.from('perfiles').select('correo, nombre_completo').eq('rol', 'admin').eq('activo', true);
    destinatarios = (data || []).filter((p) => p.correo);
  }
  if (!destinatarios.length) return { enviado: false, motivo: 'No hay administradores activos con correo.' };

  const datos = await armarDatos();
  const url = urlApp || process.env.NEXT_PUBLIC_APP_URL || null;
  const resultados = [];
  for (const p of destinatarios) {
    const { asunto, texto, html } = armarCorreo(p.nombre_completo, datos, url);
    resultados.push({ correo: p.correo, estado: await notificar('correo', p.correo, TIPO, texto, null, { asunto, html }) });
  }
  return { enviado: true, fecha: inicioDeHoyColombia().fecha, resultados };
}
