// ============================================================
// lib/whatsapp/alertas.js — Alertas por WhatsApp a los TERCEROS
// (conductor y propietario del vehículo). Las del personal interno
// siguen saliendo por correo (lib/alertasDocumentos.js).
//
// Para escribirle primero a alguien, Meta exige PLANTILLAS aprobadas
// (categoría "Utilidad"). Nombres y textos que hay que crear en Meta:
// ver PLANTILLAS abajo. Mientras no estén aprobadas, deja la variable
// WHATSAPP_ALERTAS sin poner: así no se intenta enviar nada.
//
// Reglas:
//   - Documento por vencer (7 días o menos): un aviso por documento.
//   - Documento vencido (en los últimos 7 días): un aviso por documento.
//     Los vencidos más viejos no se avisan (al activar no llega un
//     chorro de alertas de documentos vencidos hace meses).
//   - Varios documentos del mismo vehículo van en UN solo mensaje.
//   - Quien escribió BAJA al bot no recibe alertas.
//   - Queda en log_alertas_documentos (enviado_a = teléfono): no se repite.
// ============================================================
import { supabaseAdmin } from '../supabaseAdmin';
import { notificar } from '../notificaciones';
import { telefonoE164 } from './api';

export const PLANTILLAS = {
  por_vencer: 'documento_por_vencer',
  vencido: 'documento_vencido',
  mantenimiento: 'mantenimiento_preventivo',
};
const DIAS_ANTES = 7;
const DIAS_DESPUES = 7;
const BOTON = 'documentos'; // el bot abre "Mis documentos" con este botón

/** Teléfonos (E.164) que le escribieron BAJA al bot. */
export async function telefonosSinAlertas() {
  const { data, error } = await supabaseAdmin.from('conversaciones_whatsapp').select('telefono').eq('sin_alertas', true);
  if (error) return new Set(); // sin la migración 2026_12e
  return new Set((data || []).map((f) => f.telefono));
}

export function alertasWhatsappActivas() {
  return process.env.WHATSAPP_ALERTAS === 'activas';
}

const fechaCorta = (iso) => String(iso || '').slice(0, 10).split('-').reverse().join('/');
const primerNombre = (n) => String(n || '').trim().split(/\s+/)[0] || 'hola';

/**
 * Arma los mensajes (sin enviar): uno por teléfono + vehículo + tipo.
 * @returns {{telefono, nombre, placa, tipo:'por_vencer'|'vencido', docs:{documento_id, tipo_documento, fecha_vencimiento}[]}[]}
 */
export function agruparAlertas(documentos, vehiculos, yaEnviadas, sinAlertas) {
  const porId = new Map(vehiculos.map((v) => [v.id, v]));
  const grupos = new Map();
  for (const doc of documentos) {
    const dias = Number(doc.dias_restantes);
    const tipo = dias < 0 ? 'vencido' : 'por_vencer';
    if (dias > DIAS_ANTES || dias < -DIAS_DESPUES) continue;
    const v = porId.get(doc.vehiculo_id);
    if (!v || v.activo === false) continue;
    // Conductor y propietario (si es la misma persona/número, un solo aviso)
    const personas = [
      { nombre: v.conductores?.nombre_completo, telefono: telefonoE164(v.conductores?.telefono) },
      { nombre: v.propietarios?.nombre_completo, telefono: telefonoE164(v.propietarios?.contacto) },
    ];
    for (const p of personas) {
      if (!p.telefono || sinAlertas.has(p.telefono)) continue;
      const claveLog = `${doc.documento_id}|WA_${tipo.toUpperCase()}|${p.telefono}`;
      if (yaEnviadas.has(claveLog)) continue;
      const clave = `${p.telefono}|${v.id}|${tipo}`;
      if (!grupos.has(clave)) grupos.set(clave, { telefono: p.telefono, nombre: p.nombre, placa: v.placa, tipo, docs: [] });
      const g = grupos.get(clave);
      if (!g.docs.some((d) => d.documento_id === doc.documento_id)) g.docs.push(doc);
    }
  }
  return [...grupos.values()];
}

/** Parámetros {{1}}..{{4}} de la plantilla de documentos. */
export function parametrosDocumentos(g) {
  const nombres = g.docs.map((d) => d.tipo_documento);
  const lista = nombres.length > 1 ? `${nombres.slice(0, -1).join(', ')} y ${nombres.at(-1)}` : nombres[0];
  const fecha = g.docs.map((d) => String(d.fecha_vencimiento)).sort()[0];
  return [primerNombre(g.nombre), lista, g.placa, fechaCorta(fecha)];
}

/** Envía las alertas de documentos por WhatsApp. `simular` solo cuenta. */
export async function enviarAlertasDocumentosWhatsapp({ simular = false } = {}) {
  const resumen = { activas: alertasWhatsappActivas(), mensajes: 0, enviados: 0, fallidos: 0, detalle: [] };
  if (!resumen.activas && !simular) return resumen;

  const { data: documentos, error } = await supabaseAdmin
    .from('vista_documentos_por_vencer')
    .select('documento_id, tipo_documento, vehiculo_id, placa, fecha_vencimiento, dias_restantes')
    .lte('dias_restantes', DIAS_ANTES)
    .gte('dias_restantes', -DIAS_DESPUES);
  if (error) throw new Error(`vista_documentos_por_vencer: ${error.message}`);
  if (!documentos?.length) return resumen;

  const idsVehiculos = [...new Set(documentos.map((d) => d.vehiculo_id).filter(Boolean))];
  const { data: vehiculos, error: errorV } = await supabaseAdmin
    .from('vehiculos')
    .select('id, placa, activo, conductores!conductor_id(nombre_completo, telefono), propietarios(nombre_completo, contacto)')
    .in('id', idsVehiculos);
  if (errorV) throw new Error(`vehiculos: ${errorV.message}`);

  const { data: logs } = await supabaseAdmin
    .from('log_alertas_documentos')
    .select('documento_id, tipo_alerta, enviado_a')
    .in('documento_id', documentos.map((d) => d.documento_id))
    .like('tipo_alerta', 'WA_%');
  const yaEnviadas = new Set((logs || []).map((l) => `${l.documento_id}|${l.tipo_alerta}|${l.enviado_a}`));

  const grupos = agruparAlertas(documentos, vehiculos || [], yaEnviadas, await telefonosSinAlertas());
  resumen.mensajes = grupos.length;

  for (const g of grupos) {
    const parametros = parametrosDocumentos(g);
    const texto =
      g.tipo === 'vencido'
        ? `Hola ${parametros[0]}, el documento ${parametros[1]} del vehículo ${parametros[2]} venció el ${parametros[3]}.`
        : `Hola ${parametros[0]}, el documento ${parametros[1]} del vehículo ${parametros[2]} vence el ${parametros[3]}.`;
    resumen.detalle.push({ placa: g.placa, tipo: g.tipo, documentos: g.docs.length });
    if (simular) continue;

    const estado = await notificar('whatsapp', g.telefono, g.tipo === 'vencido' ? 'documento_vencido' : 'documento_por_vencer', texto, g.docs[0].documento_id, {
      plantilla: { nombre: PLANTILLAS[g.tipo], parametros, botonPayload: BOTON },
    });
    if (estado === 'enviado') {
      resumen.enviados++;
      await supabaseAdmin.from('log_alertas_documentos').insert(
        g.docs.map((d) => ({ documento_id: d.documento_id, tipo_alerta: `WA_${g.tipo.toUpperCase()}`, enviado_a: g.telefono }))
      );
    } else resumen.fallidos++;
  }
  return resumen;
}
