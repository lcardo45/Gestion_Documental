// ============================================================
// lib/vehiculos.js — Listas y reglas compartidas de los vehículos
// (se usan en el navegador y en el servidor).
// ============================================================

// Tipologías por configuración de ejes (2 = sencillo de 2 ejes,
// 2S2 = tractocamión de 2 ejes con semirremolque de 2, etc.)
export const TIPOLOGIAS = ['2', '2S2', '2S3', '2L1', '2L2', '2L3', '3', '3S2', '3S3'];

// Clases y líneas que ya venían en la base (planilla) o en el registro
export const CLASES_VEHICULO = ['NHR', 'NKR', 'NPR', 'NQR', 'FRR', 'HFC', 'LHR', 'SENCILLO', 'Camión', 'Furgón', 'Camioneta', 'Automóvil', 'Moto'];

/** Todas las opciones de "Tipo de vehículo", con su grupo (para <optgroup>). */
export const GRUPOS_TIPO_VEHICULO = [
  { grupo: 'Tipología', opciones: TIPOLOGIAS },
  { grupo: 'Clase / línea', opciones: CLASES_VEHICULO },
];
export const TIPOS_VEHICULO = [...TIPOLOGIAS, ...CLASES_VEHICULO];

export const TIPOS_REMOLQUE = ['Furgón', 'Estacas', 'Refrigerado'];

// Mantenimiento preventivo: cada 5.000 km; el correo sale a los 4.500
export const CICLO_MANTENIMIENTO_KM = 5000;
export const AVISO_MANTENIMIENTO_KM = 4500;

/** Kilómetros recorridos desde el último mantenimiento y en qué punto del ciclo va. */
export function estadoMantenimiento(vehiculo) {
  const actual = Number(vehiculo?.kilometraje_actual) || 0;
  const ultimo = Number(vehiculo?.kilometraje_ultimo_mantenimiento) || 0;
  const recorridos = Math.max(actual - ultimo, 0);
  return {
    recorridos,
    faltan: CICLO_MANTENIMIENTO_KM - recorridos, // negativo = ya se pasó
    porcentaje: Math.min(Math.round((recorridos / CICLO_MANTENIMIENTO_KM) * 100), 100),
    nivel: recorridos >= CICLO_MANTENIMIENTO_KM ? 'vencido' : recorridos >= AVISO_MANTENIMIENTO_KM ? 'aviso' : 'ok',
    sinKilometraje: actual === 0,
  };
}

/**
 * "Creado en el CAM" sale del código SAP DEL PROPIETARIO: el código SAP
 * solo es obligatorio para el propietario (lo asigna SAP al crearlo en
 * el CAM); en conductores, auxiliares y vehículos es opcional y no mueve
 * nada. Se marca solo cuando el propietario tiene código y se desmarca si
 * lo borran (o si el vehículo pasa a un propietario sin código); no hay
 * casilla manual. Ver lib/cam.js.
 * @param {{creado_cam?}} actual  el vehículo antes del cambio
 * @param {string|null} codigoNuevo  el código SAP del propietario del vehículo
 * @returns {object} columnas creado_cam* a actualizar ({} si no cambia)
 */
export function marcaCamPorCodigoSap(actual, codigoNuevo, quien, ahora = new Date().toISOString()) {
  const tiene = String(codigoNuevo ?? '').trim() !== '';
  if (tiene && !actual?.creado_cam) {
    return { creado_cam: true, creado_cam_por: `${quien} (código SAP)`, creado_cam_en: ahora };
  }
  if (!tiene && actual?.creado_cam) {
    return { creado_cam: false, creado_cam_por: null, creado_cam_en: null };
  }
  return {};
}

/** Placa en formato estándar (ABC123), o '' si no parece una placa. */
export function normalizarPlaca(texto) {
  const limpio = String(texto || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z]{3}\d{2}[A-Z0-9]$/.test(limpio) ? limpio : '';
}
