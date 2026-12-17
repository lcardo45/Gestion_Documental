// ============================================================
// lib/consentimientos.js — Prueba de la autorización de tratamiento de
// datos aceptada en el registro público (Ley 1581, art. 9: la
// autorización debe ser previa, expresa e informada, y el Responsable
// debe conservar prueba de ella).
//
// Se guarda: quién (cédula y nombre), en qué calidad, el TEXTO EXACTO que
// se le mostró y su huella (version), la plantilla de origen, la fecha,
// la IP y el navegador.
//
// Orden en el registro: 1) se acepta la cláusula (aquí), 2) se crean
// propietario, conductor, auxiliar y vehículo, 3) se suben documentos,
// 4) recién entonces se consulta Validiti (/api/publico/iniciar-validacion).
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { leerClausula } from './clausulaDatos';
import { ipDe } from './limiteIntentos';

const HORAS_VIGENCIA_REGISTRO = 24;

/**
 * Valida y guarda la aceptación que manda el formulario.
 * @param {Request} request
 * @param {{acepta?: boolean, version?: string, declara_terceros?: boolean}} consentimiento
 * @param {{numero_documento: string, nombre_completo: string, calidad?: string, requiereDeclaracion?: boolean}} titular
 * @returns {Promise<{error?: string, id?: string}>}
 */
export async function registrarConsentimiento(request, consentimiento, titular) {
  if (!consentimiento || consentimiento.acepta !== true) {
    return { error: 'Debes leer y aceptar la autorización de tratamiento de datos personales para registrarte.' };
  }
  const clausula = await leerClausula();
  if (!clausula) {
    return { error: 'El registro no está disponible en este momento (falta la autorización de datos). Comunícate con la operación.' };
  }
  // Debe haber aceptado ESTE texto (si la plantilla cambió mientras llenaba el formulario, se le pide releer)
  if (consentimiento.version !== clausula.version) {
    return { error: 'La autorización de datos se actualizó. Recarga la página, léela de nuevo y acéptala.' };
  }
  if (titular.requiereDeclaracion && consentimiento.declara_terceros !== true) {
    return { error: 'Debes confirmar que el conductor y/o el auxiliar conocen y aceptan la autorización de datos.' };
  }

  const { data, error } = await supabaseAdmin
    .from('consentimientos')
    .insert({
      numero_documento: String(titular.numero_documento).trim(),
      nombre_completo: String(titular.nombre_completo).trim().slice(0, 200),
      calidad: titular.calidad || 'propietario',
      declara_terceros: consentimiento.declara_terceros === true,
      version: clausula.version,
      texto: clausula.texto,
      plantilla: clausula.plantilla,
      ip: ipDe(request).slice(0, 64),
      navegador: (request.headers.get('user-agent') || '').slice(0, 300),
    })
    .select('id')
    .single();
  if (error) {
    console.error('No se pudo guardar el consentimiento:', error.message);
    return { error: 'No se pudo guardar tu autorización. Intenta de nuevo.' };
  }
  return { id: data.id };
}

/** Une el consentimiento con el propietario ya creado. */
export async function vincularConsentimiento(id, propietarioId) {
  if (!id || !propietarioId) return;
  await supabaseAdmin.from('consentimientos').update({ propietario_id: propietarioId }).eq('id', id);
}

/** ¿Esta cédula aceptó la autorización en las últimas 24 h? (registro en curso) */
export async function tieneConsentimientoReciente(numeroDocumento) {
  if (!numeroDocumento) return false;
  const desde = new Date(Date.now() - HORAS_VIGENCIA_REGISTRO * 3600 * 1000).toISOString();
  const { count } = await supabaseAdmin
    .from('consentimientos')
    .select('id', { count: 'exact', head: true })
    .eq('numero_documento', String(numeroDocumento).trim())
    .gte('aceptado_en', desde);
  return (count || 0) > 0;
}
