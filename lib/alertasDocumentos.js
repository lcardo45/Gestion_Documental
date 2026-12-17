// ============================================================
// lib/alertasDocumentos.js — Quién recibe cada alerta de vencimiento.
// Lo usan el envío diario (cron) y el monitor de correos (/admin/correos).
//
// REGLAS (documentos del vehículo, propietario o conductor):
//   - Faltan 7 días o menos (y más de 3) -> AUXILIARES de la operación
//   - Faltan 3 días o menos              -> AUXILIARES + COORDINADORES
//   - Vencido                            -> AUXILIARES + COORDINADORES
//   - Además, siempre: las personas ASIGNADAS A MANO a ese vehículo
//     (tabla responsables_alertas, desde el monitor de correos).
//   - Los ADMIN no reciben estas alertas salvo que se les asigne un
//     vehículo; a ellos les llega el resumen semanal (lib/resumenSemanal.js).
// "De la operación" = tienen asignado el negocio del vehículo.
// Cada alerta sale UNA vez por documento y destinatario
// (log_alertas_documentos). Vehículos en Spot no reciben alertas.
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { notificar } from './notificaciones';
import { traerTodas } from './alcance';

export const UMBRAL_AUXILIAR = 7;
export const UMBRAL_COORDINADOR = 3;

export function clasificarAlerta(dias) {
  if (dias < 0) return 'VENCIDO';
  if (dias <= UMBRAL_COORDINADOR) return `${UMBRAL_COORDINADOR}_DIAS`;
  if (dias <= UMBRAL_AUXILIAR) return `${UMBRAL_AUXILIAR}_DIAS`;
  return null;
}

const ENTIDADES_HTML = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escaparHtml(t) {
  return String(t ?? '').replace(/[&<>"']/g, (c) => ENTIDADES_HTML[c]);
}

export function describirDias(dias) {
  if (dias < 0) return `Vencido hace ${Math.abs(dias)} día(s)`;
  if (dias === 0) return 'Vence HOY';
  return `Vence en ${dias} día(s)`;
}

/** Un correo por persona con todos sus documentos. */
export function armarCorreo(nombre, docs) {
  const ordenados = [...docs].sort((a, b) => a.dias_restantes - b.dias_restantes);
  const vencidos = ordenados.filter((d) => d.dias_restantes < 0).length;
  const asunto = vencidos
    ? `${vencidos} documento(s) vencido(s) y ${ordenados.length - vencidos} por vencer`
    : `${ordenados.length} documento(s) por vencer en los próximos días`;

  const texto = [
    `Hola ${nombre || ''},`,
    '',
    'Estos documentos de tu operación requieren atención:',
    ...ordenados.map(
      (d) =>
        `- ${d.placa || 'Sin vehículo'} | ${d.tipo_documento} (${d.aplica_a}) | ${d.responsable || ''} | ${d.negocio || ''} | ${describirDias(d.dias_restantes)} (${d.fecha_vencimiento})`
    ),
  ].join('\n');

  const celda = 'padding:6px 10px;border-bottom:1px solid #eee';
  const filas = ordenados
    .map((d) => {
      const color = d.dias_restantes < 0 ? '#c00' : d.dias_restantes <= UMBRAL_COORDINADOR ? '#b36b00' : '#555';
      return `<tr>
        <td style="${celda}"><b>${escaparHtml(d.placa || 'Sin vehículo')}</b></td>
        <td style="${celda}">${escaparHtml(d.tipo_documento)}<br><small style="color:#777">${escaparHtml(d.aplica_a)} · ${escaparHtml(d.responsable)}</small></td>
        <td style="${celda}">${escaparHtml(d.negocio)}</td>
        <td style="${celda}">${escaparHtml(d.fecha_vencimiento)}</td>
        <td style="${celda};color:${color}"><b>${escaparHtml(describirDias(d.dias_restantes))}</b></td>
      </tr>`;
    })
    .join('');

  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">
    <p>Hola ${escaparHtml(nombre)},</p>
    <p>Estos documentos de tu operación requieren atención:</p>
    <table style="border-collapse:collapse;font-size:13px">
      <thead><tr style="background:#f3f3f3;text-align:left">
        <th style="padding:6px 10px">Placa</th><th style="padding:6px 10px">Documento</th>
        <th style="padding:6px 10px">Negocio</th><th style="padding:6px 10px">Vencimiento</th><th style="padding:6px 10px">Estado</th>
      </tr></thead>
      <tbody>${filas}</tbody>
    </table>
    <p style="color:#777;font-size:12px">Mensaje automático de Encargo a Terceros.</p>
  </div>`;

  return { asunto, texto, html };
}

/** Perfiles activos con correo, y las asignaciones manuales por vehículo. */
export async function traerDestinatariosPosibles() {
  const [perfiles, responsables] = await Promise.all([
    traerTodas(() =>
      supabaseAdmin
        .from('perfiles')
        .select('id, correo, nombre_completo, rol, perfil_negocios (negocio_id)')
        .eq('activo', true)
        .order('id')
    ),
    supabaseAdmin.from('responsables_alertas').select('vehiculo_id, perfil_id'),
  ]);
  const conCorreo = perfiles.filter((p) => p.correo);
  const porId = new Map(conCorreo.map((p) => [p.id, p]));
  const asignados = new Map(); // vehiculo_id -> [perfil]
  for (const r of responsables.data || []) {
    const p = porId.get(r.perfil_id);
    if (!p) continue;
    if (!asignados.has(r.vehiculo_id)) asignados.set(r.vehiculo_id, []);
    asignados.get(r.vehiculo_id).push(p);
  }
  return { perfiles: conCorreo, asignados };
}

/**
 * Personas de la operación de un vehículo (auxiliares y, si `conCoordinadores`,
 * coordinadores) + las asignadas a mano a ese vehículo. Sin repetidos.
 */
export function destinatariosDe({ negocioId, vehiculoId, conCoordinadores }, { perfiles, asignados }) {
  const lista = [];
  const agregar = (p, motivo) => {
    if (!lista.some((x) => x.perfil.id === p.id)) lista.push({ perfil: p, motivo });
  };
  if (negocioId) {
    for (const p of perfiles) {
      const tieneNegocio = p.perfil_negocios?.some((pn) => pn.negocio_id === negocioId);
      if (!tieneNegocio) continue;
      if (p.rol === 'auxiliar') agregar(p, 'auxiliar');
      if (p.rol === 'coordinador' && conCoordinadores) agregar(p, 'coordinador');
    }
  }
  for (const p of (vehiculoId && asignados.get(vehiculoId)) || []) agregar(p, 'asignado');
  return lista;
}

/**
 * Calcula las alertas de hoy.
 * @returns {{
 *   documentos_en_alerta: number,
 *   porDestinatario: Map<string, {perfil, motivo, items: {doc, tipoAlerta}[]}>,  // aún no enviadas
 *   sinDestinatario: {doc, tipoAlerta}[],
 *   enviadas: {doc, tipoAlerta, correo}[],                                      // ya enviadas antes
 * }}
 */
export async function calcularAlertas() {
  const [documentos, destinos] = await Promise.all([
    traerTodas(() =>
      supabaseAdmin
        .from('vista_documentos_por_vencer')
        .select('*')
        .lte('dias_restantes', UMBRAL_AUXILIAR)
        .not('vehiculo_activo', 'is', false) // Spot no recibe alertas
        .order('documento_id')
    ),
    traerDestinatariosPosibles(),
  ]);

  const ids = documentos.map((d) => d.documento_id);
  const logs = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabaseAdmin
      .from('log_alertas_documentos')
      .select('documento_id, tipo_alerta, enviado_a')
      .in('documento_id', ids.slice(i, i + 200));
    if (error) throw new Error(`log_alertas_documentos: ${error.message}`);
    logs.push(...(data || []));
  }
  const yaEnviadas = new Set(logs.map((l) => `${l.documento_id}|${l.tipo_alerta}|${l.enviado_a}`));

  const resultado = { documentos_en_alerta: 0, porDestinatario: new Map(), sinDestinatario: [], enviadas: [] };
  for (const doc of documentos) {
    const tipoAlerta = clasificarAlerta(doc.dias_restantes);
    if (!tipoAlerta) continue;
    resultado.documentos_en_alerta++;

    const destinatarios = destinatariosDe(
      { negocioId: doc.negocio_id, vehiculoId: doc.vehiculo_id, conCoordinadores: tipoAlerta !== `${UMBRAL_AUXILIAR}_DIAS` },
      destinos
    );
    if (destinatarios.length === 0) {
      resultado.sinDestinatario.push({ doc, tipoAlerta });
      continue;
    }
    for (const { perfil, motivo } of destinatarios) {
      const correo = perfil.correo.toLowerCase();
      if (yaEnviadas.has(`${doc.documento_id}|${tipoAlerta}|${correo}`)) {
        resultado.enviadas.push({ doc, tipoAlerta, correo });
        continue;
      }
      if (!resultado.porDestinatario.has(correo)) resultado.porDestinatario.set(correo, { perfil, motivo, items: [] });
      const grupo = resultado.porDestinatario.get(correo);
      if (!grupo.items.some((it) => it.doc.documento_id === doc.documento_id)) grupo.items.push({ doc, tipoAlerta });
    }
  }
  return resultado;
}

/** Envía UN correo con varios documentos y, si salió, lo deja en el log. */
export async function enviarAlertas(correo, nombre, items) {
  const { asunto, texto, html } = armarCorreo(nombre, items.map((it) => it.doc));
  const estado = await notificar('correo', correo, 'documento_por_vencer', texto, null, { asunto, html });
  let errorLog = null;
  if (estado === 'enviado') {
    const { error } = await supabaseAdmin.from('log_alertas_documentos').insert(
      items.map((it) => ({ documento_id: it.doc.documento_id, tipo_alerta: it.tipoAlerta, enviado_a: correo.toLowerCase() }))
    );
    errorLog = error?.message || null;
  }
  return { estado, errorLog };
}

/** Inicio del día de hoy en Colombia (UTC-5, sin horario de verano), en ISO. */
export function inicioDeHoyColombia() {
  const fecha = new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
  return { fecha, desde: `${fecha}T05:00:00.000Z` };
}
