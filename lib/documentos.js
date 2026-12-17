// ============================================================
// lib/documentos.js — Checklist de documentos.
//   Vehículo   -> los suyos + los de su propietario
//   Conductor  -> los suyos (puede ser esporádico, sin vehículo)
//   Auxiliar   -> los del conductor, menos los que tienen
//                 tipos_documento.aplica_auxiliar = false (licencia, examen)
//
// Estado de cada documento OBLIGATORIO esperado:
//   falta        -> no lo han subido
//   rechazado    -> lo rechazó una persona; deben subirlo de nuevo
//   vencido      -> la fecha de vencimiento ya pasó
//   por_aprobar  -> subido, esperando revisión humana
//   aprobado     -> revisado y aprobado
// "Pendientes" = todo lo que no esté aprobado.
//
// Interruptor "aprobar_documentos_no_propietario" (lib/configuracion.js):
// mientras esté apagado, los documentos del VEHÍCULO que ya se subieron
// cuentan como aprobados (fila.aprobacion_automatica = true). Los del
// PROPIETARIO y los del CONDUCTOR (y auxiliar) SIEMPRE esperan a que un
// administrador (Servicios ADM) los apruebe.
//
// Conductor que es el mismo propietario (misma cédula): los documentos
// que los dos comparten por nombre (ej. "Fotocopia de la cédula") no se
// piden dos veces. Si el conductor no tiene el suyo, la fila es la del
// propietario (fila.cubierto_por_propietario = true), con su revisión; si
// el propietario tampoco lo ha subido, queda "falta" y se sube en la
// ficha del propietario. Esas filas NO cuentan en el resumen del
// conductor (resumirChecklist) y las pantallas del conductor no las
// muestran: solo se ven los documentos que no tienen en común.
//
// Tipos de documento inactivos (tipos_documento.activo = false, ej. la
// encuesta de persona natural) no se piden ni se muestran.
//
// Pago a un tercero (por VEHÍCULO: vehiculos.tercero_autorizado_id). Un
// propietario puede tener varios terceros autorizados (tabla
// terceros_autorizados), uno por vehículo o uno para varios. Los tipos
// con tipos_documento.pago_tercero se piden UNA VEZ POR TERCERO:
// 'propietario' = carta autenticada y formato de receptor (del propietario
// hacia ese tercero); 'tercero' = los del tercero (cédula, RUT, certificado
// bancario...). Se guardan con el propietario_id y el
// tercero_autorizado_id: los aprueba un administrador, como los del
// propietario. Cada fila trae tercero_autorizado_id y tercero; cada tipo
// del tercero trae tipo_base_id (el equivalente del propietario) para
// ofrecer su plantilla.
// ============================================================
import { supabaseAdmin } from './supabaseAdmin';
import { leerConfiguracion } from './configuracion';

/** Aplica el interruptor de aprobación a las filas de un checklist. */
function aplicarAprobacionAutomatica(filas, aprobarNoPropietario) {
  if (aprobarNoPropietario) return filas;
  for (const f of filas) {
    // El documento prestado del propietario sigue su propia aprobación
    if (f.cubierto_por_propietario) continue;
    if (f.tipo_documento.aplica_a === 'vehiculo' && f.revision === 'por_aprobar') {
      f.revision = 'aprobado';
      f.aprobacion_automatica = true;
    }
  }
  return filas;
}

export function estadoRevision(documento, tipo = null) {
  if (!documento) return 'falta';
  if (documento.estado === 'rechazado') return 'rechazado';
  // Tipo sin vencimiento (ej: contrato): nunca vence, aunque traiga fecha
  const vence = tipo?.tiene_vencimiento ?? true;
  if (vence && documento.estado === 'vencido') return 'vencido';
  // La fecha manda aunque el estado guardado esté desactualizado
  if (vence && documento.fecha_vencimiento && diasRestantes(documento.fecha_vencimiento) < 0) return 'vencido';
  if (documento.aprobado_en) return 'aprobado';
  return 'por_aprobar';
}

async function traerEnLotes(columna, ids) {
  const unicos = Array.from(new Set(ids.filter(Boolean)));
  const filas = [];
  for (let i = 0; i < unicos.length; i += 150) {
    const { data, error } = await supabaseAdmin
      .from('documentos')
      .select('*')
      .in(columna, unicos.slice(i, i + 150));
    if (error) throw error;
    filas.push(...(data || []));
  }
  return filas;
}

/** Días que faltan para una fecha (negativo = días vencido). null si no hay fecha. */
export function diasRestantes(fecha) {
  if (!fecha) return null;
  const hoy = new Date();
  const hoyUtc = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const [a, m, d] = String(fecha).slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(a, m - 1, d) - hoyUtc) / 86400000);
}

async function traerTipos(soloObligatorios, aplicaA) {
  let consulta = supabaseAdmin.from('tipos_documento').select('*').order('aplica_a').order('nombre');
  if (soloObligatorios) consulta = consulta.eq('obligatorio', true);
  if (aplicaA) consulta = consulta.in('aplica_a', aplicaA);
  const { data, error } = await consulta;
  if (error) throw error;
  // Los inactivos ya no se piden (se filtra aquí: la columna puede no existir aún)
  const tipos = (data || []).filter((t) => t.activo !== false);
  // Los del tercero autorizado usan las plantillas de su equivalente del propietario
  const porNombre = new Map(tipos.map((t) => [`${t.aplica_a}|${normalizarNombre(t.nombre)}`, t.id]));
  for (const t of tipos) {
    if (t.pago_tercero !== 'tercero') continue;
    const base = normalizarNombre(t.nombre).replace(SUFIJO_TERCERO, '');
    t.tipo_base_id = porNombre.get(`${t.aplica_a}|${base}`) || null;
  }
  return tipos;
}

const SUFIJO_TERCERO = / \(tercero autorizado\)$/;

/**
 * Map vehiculo_id -> tercero_autorizado_id (o null si se le paga al
 * propietario). Si la migración 2026-12c aún no corre, ninguno tiene tercero.
 */
async function traerTerceroDeVehiculos(ids) {
  const unicos = Array.from(new Set(ids.filter(Boolean)));
  const mapa = new Map();
  for (let i = 0; i < unicos.length; i += 150) {
    const { data, error } = await supabaseAdmin
      .from('vehiculos')
      .select('id, tercero_autorizado_id')
      .in('id', unicos.slice(i, i + 150));
    if (error) {
      console.error('No se pudo leer el tercero autorizado de los vehículos:', error.message);
      return mapa;
    }
    (data || []).forEach((v) => mapa.set(v.id, v.tercero_autorizado_id || null));
  }
  return mapa;
}

/**
 * Map propietario_id -> sus terceros autorizados
 * [{ id, nombre_completo, numero_documento, placas: [...], vehiculo_ids: [...] }].
 */
export async function traerTercerosDePropietarios(ids) {
  const unicos = Array.from(new Set(ids.filter(Boolean)));
  const mapa = new Map();
  for (let i = 0; i < unicos.length; i += 150) {
    const { data, error } = await supabaseAdmin
      .from('terceros_autorizados')
      .select('id, propietario_id, nombre_completo, numero_documento, creado_en, vehiculos(id, placa)')
      .in('propietario_id', unicos.slice(i, i + 150))
      .order('creado_en');
    if (error) {
      console.error('No se pudieron leer los terceros autorizados:', error.message);
      return mapa;
    }
    for (const t of data || []) {
      const tercero = {
        id: t.id,
        nombre_completo: t.nombre_completo,
        numero_documento: t.numero_documento,
        placas: (t.vehiculos || []).map((v) => v.placa).sort(),
        vehiculo_ids: (t.vehiculos || []).map((v) => v.id),
      };
      mapa.set(t.propietario_id, [...(mapa.get(t.propietario_id) || []), tercero]);
    }
  }
  return mapa;
}

/** Fila de un documento de pago a tercero (del propietario, ligado a ese tercero). */
function filaTercero(tipo, docsProp, propietarioId, tercero) {
  const documento =
    docsProp
      .filter((d) => d.tipo_documento_id === tipo.id && d.propietario_id === propietarioId && d.tercero_autorizado_id === tercero.id)
      .sort((a, b) => new Date(b.creado_en) - new Date(a.creado_en))[0] || null;
  return {
    tipo_documento: tipo,
    documento,
    entidad_id: propietarioId,
    revision: estadoRevision(documento, tipo),
    tercero_autorizado_id: tercero.id,
    tercero: { id: tercero.id, nombre_completo: tercero.nombre_completo || null, numero_documento: tercero.numero_documento || null },
  };
}

function normalizarNombre(t) {
  return (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

// ------------------------------------------------------------
// Autorización de datos del PROPIETARIO aceptada en línea.
// En el registro público el propietario acepta la cláusula (queda la
// prueba en `consentimientos`: texto exacto, fecha, IP, navegador), así
// que no se le pide además el documento firmado: la aceptación cumple
// "Autorización tratamiento de datos firmada" del propietario. Si lo
// inscribe el personal interno (sin aceptación en línea), se sigue
// pidiendo el documento firmado. El conductor que es OTRA persona sigue
// firmando la suya: el propietario no puede autorizar por él.
// ------------------------------------------------------------
const NOMBRE_AUTORIZACION_DATOS = 'autorizacion tratamiento de datos firmada';

/** ¿Es la autorización de datos (propia, no la de un tercero autorizado)? */
export function esAutorizacionDatos(tipo) {
  return !tipo?.pago_tercero && normalizarNombre(tipo?.nombre) === NOMBRE_AUTORIZACION_DATOS;
}

/**
 * Map propietario_id -> { aceptado_en, version } de su aceptación en línea
 * más reciente. Si la tabla no existe aún, ninguno la tiene.
 */
export async function traerAutorizacionesEnLinea(propietarioIds) {
  const unicos = Array.from(new Set((propietarioIds || []).filter(Boolean)));
  const mapa = new Map();
  for (let i = 0; i < unicos.length; i += 150) {
    const { data, error } = await supabaseAdmin
      .from('consentimientos')
      .select('propietario_id, aceptado_en, version')
      .in('propietario_id', unicos.slice(i, i + 150))
      .order('aceptado_en', { ascending: false });
    if (error) {
      console.error('No se pudieron leer las autorizaciones en línea:', error.message);
      return mapa;
    }
    for (const c of data || []) {
      if (!mapa.has(c.propietario_id)) mapa.set(c.propietario_id, { aceptado_en: c.aceptado_en, version: c.version });
    }
  }
  return mapa;
}

/**
 * Si la fila es la autorización de datos y el propietario la aceptó en
 * línea, queda cumplida (aunque no haya documento firmado).
 */
function cumplirConAceptacionEnLinea(fila, aceptacion) {
  if (!aceptacion || !esAutorizacionDatos(fila.tipo_documento) || fila.revision === 'aprobado') return fila;
  return { ...fila, revision: 'aprobado', aceptada_en_linea: aceptacion };
}

/** Fila de un documento propio del propietario. */
function filaPropietario(tipo, docs, propietarioId, enLinea) {
  const documento = masReciente(docs, 'propietario_id', tipo.id, propietarioId);
  return cumplirConAceptacionEnLinea(
    { tipo_documento: tipo, documento, entidad_id: propietarioId, revision: estadoRevision(documento, tipo) },
    enLinea.get(propietarioId)
  );
}

/**
 * Conductores que son también propietarios (misma cédula). Devuelve una
 * función que, para un conductor y un tipo de documento de conductor,
 * entrega el documento equivalente del propietario (mismo nombre de tipo)
 * o null.
 */
async function prepararEspejoPropietario(conductorIds) {
  const ids = Array.from(new Set(conductorIds.filter(Boolean)));
  const ninguno = () => null;
  if (ids.length === 0) return ninguno;

  const cedulaPorConductor = new Map();
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await supabaseAdmin
      .from('conductores')
      .select('id, numero_documento')
      .in('id', ids.slice(i, i + 150));
    if (error) throw error;
    (data || []).forEach((c) => c.numero_documento && cedulaPorConductor.set(c.id, c.numero_documento));
  }
  const cedulas = Array.from(new Set(cedulaPorConductor.values()));
  if (cedulas.length === 0) return ninguno;

  const propietarioPorCedula = new Map();
  for (let i = 0; i < cedulas.length; i += 150) {
    const { data, error } = await supabaseAdmin
      .from('propietarios')
      .select('id, numero_documento')
      .in('numero_documento', cedulas.slice(i, i + 150));
    if (error) throw error;
    (data || []).forEach((p) => propietarioPorCedula.set(p.numero_documento, p.id));
  }
  if (propietarioPorCedula.size === 0) return ninguno;

  const [tiposProp, docsProp, enLinea] = await Promise.all([
    traerTipos(false, ['propietario']),
    traerEnLotes('propietario_id', Array.from(propietarioPorCedula.values())),
    traerAutorizacionesEnLinea(Array.from(propietarioPorCedula.values())),
  ]);
  const tipoPropPorNombre = new Map(tiposProp.map((t) => [normalizarNombre(t.nombre), t]));

  return (conductorId, tipoConductor) => {
    const propietarioId = propietarioPorCedula.get(cedulaPorConductor.get(conductorId));
    if (!propietarioId) return null;
    const nombre = normalizarNombre(tipoConductor.nombre);
    if (nombre === 'otros soportes') return null;
    const tipoProp = tipoPropPorNombre.get(nombre);
    if (!tipoProp) return null;
    // Aunque el propietario aún no lo haya subido: se pide una sola vez (como propietario)
    const documento = masReciente(docsProp, 'propietario_id', tipoProp.id, propietarioId);
    return { documento, propietario_id: propietarioId, tipo_propietario: tipoProp, aceptacion: enLinea.get(propietarioId) };
  };
}

/** Fila de un documento de conductor; usa el del propietario si es la misma persona y no tiene el suyo. */
function filaConductor(tipo, docsCond, conductorId, espejo) {
  const documento = masReciente(docsCond, 'conductor_id', tipo.id, conductorId);
  if (!documento) {
    const prestado = espejo(conductorId, tipo);
    if (prestado) {
      // Conductor = propietario: su aceptación en línea también le cumple la autorización
      return cumplirConAceptacionEnLinea(
        {
          tipo_documento: tipo,
          documento: prestado.documento,
          entidad_id: conductorId,
          revision: estadoRevision(prestado.documento, prestado.tipo_propietario),
          cubierto_por_propietario: true,
          propietario_id: prestado.propietario_id,
        },
        prestado.aceptacion
      );
    }
  }
  return { tipo_documento: tipo, documento, entidad_id: conductorId, revision: estadoRevision(documento, tipo) };
}

function masReciente(fuente, columna, tipoId, entidadId) {
  return (
    fuente
      .filter((d) => d.tipo_documento_id === tipoId && d[columna] === entidadId)
      .sort((a, b) => new Date(b.creado_en) - new Date(a.creado_en))[0] || null
  );
}

/**
 * Checklist de varios vehículos a la vez: documentos del VEHÍCULO y de
 * su PROPIETARIO. Los del conductor van aparte (checklistConductores),
 * porque un conductor puede ser esporádico y manejar varios vehículos.
 * Con `incluirConductor: true` agrega también los del conductor asignado
 * (lo usa la planilla de control del dashboard).
 * @param {{id, propietario_id, conductor_id}[]} vehiculos
 * @returns {Map<string, {tipo_documento, documento, entidad_id, revision}[]>}
 */
export async function checklistVehiculos(vehiculos, { soloObligatorios = false, incluirConductor = false, roles: soloRoles = null } = {}) {
  // `roles` limita a ciertos dueños (ej. ['vehiculo'] en la maestra de vehículos)
  const roles = soloRoles || (incluirConductor ? ['vehiculo', 'propietario', 'conductor'] : ['vehiculo', 'propietario']);
  const conConductor = roles.includes('conductor');
  const [tipos, config] = await Promise.all([traerTipos(soloObligatorios, roles), leerConfiguracion()]);

  const conPropietario = roles.includes('propietario');
  const [docsVeh, docsProp, docsCond, espejo, terceroDeVehiculo, tercerosProp, enLinea] = await Promise.all([
    roles.includes('vehiculo') ? traerEnLotes('vehiculo_id', vehiculos.map((v) => v.id)) : [],
    conPropietario ? traerEnLotes('propietario_id', vehiculos.map((v) => v.propietario_id)) : [],
    conConductor ? traerEnLotes('conductor_id', vehiculos.map((v) => v.conductor_id)) : [],
    conConductor ? prepararEspejoPropietario(vehiculos.map((v) => v.conductor_id)) : () => null,
    conPropietario ? traerTerceroDeVehiculos(vehiculos.map((v) => v.id)) : new Map(),
    conPropietario ? traerTercerosDePropietarios(vehiculos.map((v) => v.propietario_id)) : new Map(),
    conPropietario ? traerAutorizacionesEnLinea(vehiculos.map((v) => v.propietario_id)) : new Map(),
  ]);

  const resultado = new Map();
  for (const v of vehiculos) {
    const filas = [];
    for (const tipo of tipos) {
      const entidadId =
        tipo.aplica_a === 'vehiculo' ? v.id : tipo.aplica_a === 'propietario' ? v.propietario_id : v.conductor_id;
      if (!entidadId) continue;
      // Pago a tercero: solo si ESTE vehículo le paga a un tercero, con los documentos de ese tercero
      if (tipo.aplica_a === 'propietario' && tipo.pago_tercero) {
        const terceroId = terceroDeVehiculo.get(v.id);
        const tercero = terceroId && (tercerosProp.get(entidadId) || []).find((t) => t.id === terceroId);
        if (tercero) filas.push(filaTercero(tipo, docsProp, entidadId, tercero));
        continue;
      }

      if (tipo.aplica_a === 'conductor') {
        filas.push(filaConductor(tipo, docsCond, entidadId, espejo));
        continue;
      }
      if (tipo.aplica_a === 'propietario') {
        filas.push(filaPropietario(tipo, docsProp, entidadId, enLinea));
        continue;
      }
      // El más reciente (ej: uno vencido y su renovación)
      const documento = masReciente(docsVeh, 'vehiculo_id', tipo.id, entidadId);
      filas.push({ tipo_documento: tipo, documento, entidad_id: entidadId, revision: estadoRevision(documento, tipo) });
    }
    resultado.set(v.id, aplicarAprobacionAutomatica(filas, config.aprobar_documentos_no_propietario));
  }
  return resultado;
}

/** ¿Este tipo de documento se le pide a esta persona? (los auxiliares no llevan licencia ni examen) */
export function tipoAplicaAPersona(tipo, persona) {
  return persona?.tipo !== 'auxiliar' || tipo.aplica_auxiliar !== false;
}

/**
 * Checklist de documentos de varios conductores (o auxiliares).
 * @param {{id, tipo?}[]} conductores  con tipo = 'auxiliar' se omiten los
 *   documentos que no aplican al auxiliar.
 */
export async function checklistConductores(conductores, { soloObligatorios = false } = {}) {
  const [tipos, config, docs, espejo] = await Promise.all([
    traerTipos(soloObligatorios, ['conductor']),
    leerConfiguracion(),
    traerEnLotes('conductor_id', conductores.map((c) => c.id)),
    prepararEspejoPropietario(conductores.map((c) => c.id)),
  ]);

  const resultado = new Map();
  for (const c of conductores) {
    const filas = tipos.filter((tipo) => tipoAplicaAPersona(tipo, c)).map((tipo) => filaConductor(tipo, docs, c.id, espejo));
    resultado.set(c.id, aplicarAprobacionAutomatica(filas, config.aprobar_documentos_no_propietario));
  }
  return resultado;
}

/**
 * Checklist de documentos de varios propietarios. Los documentos del
 * propietario SIEMPRE necesitan la aprobación de un administrador.
 */
export async function checklistPropietarios(propietarios, { soloObligatorios = false } = {}) {
  const [tipos, docs, terceros, enLinea] = await Promise.all([
    traerTipos(soloObligatorios, ['propietario']),
    traerEnLotes('propietario_id', propietarios.map((p) => p.id)),
    traerTercerosDePropietarios(propietarios.map((p) => p.id)),
    traerAutorizacionesEnLinea(propietarios.map((p) => p.id)),
  ]);
  const propios = tipos.filter((t) => !t.pago_tercero);
  // Por cada tercero: primero la carta y el formato (del propietario), luego los del tercero
  const deTercero = [
    ...tipos.filter((t) => t.pago_tercero === 'propietario'),
    ...tipos.filter((t) => t.pago_tercero === 'tercero'),
  ];

  const resultado = new Map();
  for (const p of propietarios) {
    const filas = propios.map((tipo) => filaPropietario(tipo, docs, p.id, enLinea));
    // Solo los terceros a los que hoy se les paga algún vehículo
    for (const tercero of (terceros.get(p.id) || []).filter((t) => t.placas.length > 0)) {
      filas.push(...deTercero.map((tipo) => filaTercero(tipo, docs, p.id, tercero)));
    }
    resultado.set(p.id, filas);
  }
  return resultado;
}

/** Cuenta, para el contador de pendientes, solo los documentos obligatorios. */
export function resumirChecklist(filas) {
  // Los compartidos con el propietario se cuentan (y aprueban) en su ficha
  const obligatorias = filas.filter((f) => f.tipo_documento.obligatorio && !f.cubierto_por_propietario);
  const conteo = { total: obligatorias.length, aprobados: 0, por_aprobar: 0, falta: 0, rechazado: 0, vencido: 0 };
  // revision 'aprobado' (singular) se cuenta en `aprobados` (plural): antes
  // caía en otra clave y ningún documento salía aprobado en los contadores
  obligatorias.forEach((f) => conteo[f.revision === 'aprobado' ? 'aprobados' : f.revision]++);
  conteo.pendientes = conteo.total - conteo.aprobados;
  conteo.completo = conteo.total > 0 && conteo.pendientes === 0;
  return conteo;
}

/**
 * Versión de un documento apta para páginas PÚBLICAS (terceros sin sesión):
 * sin la ruta del archivo ni datos internos de revisión.
 */
export function documentoPublico(d) {
  if (!d) return null;
  return {
    id: d.id,
    tipo_documento_id: d.tipo_documento_id,
    estado: d.estado,
    fecha_vencimiento: d.fecha_vencimiento,
    observaciones: d.estado === 'rechazado' ? d.observaciones || null : null,
    creado_en: d.creado_en,
  };
}

/** Nombre de archivo apto para una ruta del bucket (sin tildes ni símbolos). */
export function nombreArchivoSeguro(nombre) {
  const limpio = String(nombre || 'archivo')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .slice(-120);
  return limpio || 'archivo';
}

/**
 * Ruta interna del archivo dentro del bucket "documentos" de Supabase, a
 * partir de su URL pública. Solo entiende Supabase: para saber dónde está
 * cualquier archivo (Supabase o SharePoint) usa ubicar() de lib/almacenamiento.
 */
export function rutaEnBucket(urlArchivo) {
  const marcador = '/object/public/documentos/';
  const i = (urlArchivo || '').indexOf(marcador);
  if (i === -1) return null;
  return decodeURIComponent(urlArchivo.slice(i + marcador.length).split('?')[0]);
}

const DE_QUIEN = { vehiculo: 'vehículo', propietario: 'propietario', conductor: 'conductor' };

/** Documentos vencidos de un checklist (para Spot), del más vencido al menos. */
export function listarVencidos(filas) {
  return filas
    // El compartido conductor = propietario ya sale como del propietario
    .filter((f) => f.revision === 'vencido' && !f.cubierto_por_propietario)
    .map((f) => ({
      documento: f.tipo_documento.nombre,
      de: DE_QUIEN[f.tipo_documento.aplica_a] || f.tipo_documento.aplica_a,
      fecha_vencimiento: f.documento?.fecha_vencimiento || null,
      dias_vencido: Math.abs(diasRestantes(f.documento?.fecha_vencimiento) ?? 0),
    }))
    .sort((a, b) => b.dias_vencido - a.dias_vencido);
}
