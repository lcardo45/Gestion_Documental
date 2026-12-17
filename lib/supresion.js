// ============================================================
// lib/supresion.js — Derecho de supresión del titular (Ley 1581, art. 8 y 15).
//
// Borra DEFINITIVAMENTE a un propietario o conductor/auxiliar con todo lo
// suyo: documentos y sus archivos, documentos eliminados, consultas y PDF
// de Validiti, consentimientos, conversación de WhatsApp, y su nombre en el
// historial de asignaciones de los vehículos (queda "Titular suprimido").
//
// No se puede si tiene vehículos ACTIVOS asignados (hay una relación
// contractual vigente: primero se desvincula o se pasa el vehículo a Spot).
// De los vehículos inactivos se desvincula.
//
// Queda constancia en `supresiones`: una huella de la cédula, quién lo
// hizo, cuándo y por qué.
//
// La huella es un HMAC-SHA256 con la llave secreta SUPRESION_SAL (solo en
// las variables de entorno, nunca en la base ni en el repo). Un SHA-256
// simple de la cédula se revierte en minutos probando todas las cédulas
// posibles; con la llave no. Sirve para responder "¿me suprimieron?":
// se recalcula con la cédula del titular y se compara.
// SUPRESION_SAL NO SE CAMBIA NUNCA: con otra llave, las huellas guardadas
// ya no se pueden verificar. Sin ella, la supresión no arranca.
//
// OJO: los PDF de Validiti V2 viven en Validiti; si el titular lo pide,
// hay que solicitarle también a Validiti que los borre.
// ============================================================
import { createHmac } from 'crypto';
import { supabaseAdmin } from './supabaseAdmin';
import { ubicar, borrarDefinitivo } from './almacenamiento';

const TEXTO_SUPRIMIDO = 'Titular suprimido';

/**
 * Huella de la cédula para la constancia (HMAC con SUPRESION_SAL), o null
 * si la llave no está configurada. También sirve para verificar después:
 * huellaDocumento(cedula) === supresiones.huella_documento.
 */
export function huellaDocumento(documento) {
  const llave = process.env.SUPRESION_SAL;
  if (!llave) return null;
  return createHmac('sha256', llave).update(String(documento ?? '').trim()).digest('hex');
}

/**
 * Vista previa: qué se va a borrar y si se puede.
 * @param {'propietario'|'conductor'} entidad
 */
export async function revisarSupresion(entidad, id) {
  const tabla = entidad === 'propietario' ? 'propietarios' : 'conductores';
  const { data: persona } = await supabaseAdmin.from(tabla).select('*').eq('id', id).maybeSingle();
  if (!persona) return { error: 'Registro no encontrado.', status: 404 };

  const filtroVehiculos =
    entidad === 'propietario' ? `propietario_id.eq.${id}` : `conductor_id.eq.${id},auxiliar_id.eq.${id}`;
  const { data: vehiculos } = await supabaseAdmin.from('vehiculos').select('id, placa, activo').or(filtroVehiculos);
  const activos = (vehiculos || []).filter((v) => v.activo !== false);

  const columna = `${entidad}_id`;
  const [{ count: documentos }, { count: consultas }] = await Promise.all([
    supabaseAdmin.from('documentos').select('id', { count: 'exact', head: true }).eq(columna, id),
    supabaseAdmin.from('consultas_validiti').select('id', { count: 'exact', head: true }).eq('entidad', entidad).eq('entidad_id', id),
  ]);

  return {
    persona: { id: persona.id, nombre_completo: persona.nombre_completo, numero_documento: persona.numero_documento },
    vehiculos_activos: activos.map((v) => v.placa),
    vehiculos_inactivos: (vehiculos || []).filter((v) => v.activo === false).map((v) => v.placa),
    documentos: documentos || 0,
    consultas_validiti: consultas || 0,
    puede: activos.length === 0,
  };
}

/**
 * Ejecuta la supresión. `confirmarDocumento` debe ser la cédula del titular
 * (doble confirmación: no se borra a nadie por un clic equivocado).
 */
export async function suprimirTitular({ entidad, id, motivo, confirmarDocumento, quien }) {
  const revision = await revisarSupresion(entidad, id);
  if (revision.error) return revision;
  if (!revision.puede) {
    return {
      error: `Tiene vehículos activos (${revision.vehiculos_activos.join(', ')}). Desvincúlelo o pase esos vehículos a Spot antes de suprimir sus datos.`,
      status: 409,
    };
  }
  if (String(confirmarDocumento || '').trim() !== String(revision.persona.numero_documento || '').trim()) {
    return { error: 'Para confirmar, escribe exactamente la cédula del titular.', status: 400 };
  }

  // La huella se calcula ANTES de borrar: sin llave no se borra nada
  const huella = huellaDocumento(revision.persona.numero_documento);
  if (!huella) {
    console.error('Supresión: falta la variable SUPRESION_SAL; no se borró nada.');
    return {
      error: 'La supresión no está configurada en el servidor (falta SUPRESION_SAL). No se borró nada; avisa al administrador técnico.',
      status: 500,
    };
  }

  const tabla = entidad === 'propietario' ? 'propietarios' : 'conductores';
  const columna = `${entidad}_id`;
  const { data: persona } = await supabaseAdmin.from(tabla).select('*').eq('id', id).single();

  // 1. Archivos: documentos, PDF de Validiti V1. Estén en Supabase o en
  //    SharePoint (lib/almacenamiento); en SharePoint se borran DEFINITIVO
  //    (permanentDelete), no a la papelera de 93 días. Los 'validiti-v2:'
  //    e 'importado:' no son archivos nuestros: ubicar() los descarta.
  const [docs, consultas] = await Promise.all([
    supabaseAdmin.from('documentos').select('id, url_archivo').eq(columna, id),
    supabaseAdmin.from('consultas_validiti').select('id, pdf_ruta').eq('entidad', entidad).eq('entidad_id', id),
  ]);
  const valores = [
    ...(docs.data || []).map((d) => d.url_archivo),
    ...(consultas.data || []).map((c) => c.pdf_ruta),
    persona.validiti_pdf_ruta,
  ];
  const unicas = [...new Set(valores.map(ubicar).filter(Boolean).map((u) => `${u.proveedor}|${u.ruta}`))];
  const { errores } = await borrarDefinitivo(valores);
  if (errores.length) console.error('Supresión: no se pudieron borrar algunos archivos:', errores.join(' | '));

  // 2. Registros relacionados
  await supabaseAdmin.from('documentos').delete().eq(columna, id);
  await supabaseAdmin.from('documentos_eliminados').delete().eq(columna, id);
  await supabaseAdmin.from('consultas_validiti').delete().eq('entidad', entidad).eq('entidad_id', id);
  if (persona.numero_documento) {
    await supabaseAdmin.from('consentimientos').delete().eq('numero_documento', persona.numero_documento);
  }
  const telefono = persona.telefono || persona.contacto;
  if (telefono) {
    const digitos = String(telefono).replace(/\D/g, '');
    await supabaseAdmin.from('conversaciones_whatsapp').delete().in('telefono', [`+${digitos}`, `+57${digitos}`, digitos]);
  }
  // Su nombre en el historial de cambios de los vehículos
  await supabaseAdmin.from('historial_asignaciones').update({ valor_anterior_texto: TEXTO_SUPRIMIDO }).eq('valor_anterior_id', id);
  await supabaseAdmin.from('historial_asignaciones').update({ valor_nuevo_texto: TEXTO_SUPRIMIDO }).eq('valor_nuevo_id', id);
  // Vehículos inactivos: se desvinculan (la FK también lo haría al borrar)
  if (entidad === 'propietario') {
    await supabaseAdmin.from('vehiculos').update({ propietario_id: null }).eq('propietario_id', id);
  } else {
    await supabaseAdmin.from('vehiculos').update({ conductor_id: null }).eq('conductor_id', id);
    await supabaseAdmin.from('vehiculos').update({ auxiliar_id: null }).eq('auxiliar_id', id);
  }

  // 3. La persona
  const { error: errorBorrado } = await supabaseAdmin.from(tabla).delete().eq('id', id);
  if (errorBorrado) {
    console.error('Supresión: no se pudo borrar el registro:', errorBorrado.message);
    return { error: 'No se pudo completar la supresión. Revisa los registros relacionados.', status: 500 };
  }

  // 4. Constancia (la huella no se revierte sin SUPRESION_SAL)
  await supabaseAdmin.from('supresiones').insert({
    entidad,
    huella_documento: huella,
    motivo: String(motivo || '').slice(0, 500) || null,
    archivos_borrados: unicas.length,
    suprimido_por: quien,
  });

  return { ok: true, archivos_borrados: unicas.length, documentos: revision.documentos };
}
