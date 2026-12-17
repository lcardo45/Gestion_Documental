// ============================================================
// lib/filtrosDashboard.js — Filtros de la barra del dashboard
// (placa, negocio, categoría, tipo de documento, días y servicio).
// Negocio, categoría y tipo de documento son de selección múltiple:
// llegan separados por coma (?negocio_id=a,b&tipo_vehiculo=2S2,NHR).
// Servicio: 'normal' (por defecto: vehículos activos), 'spot' (los que
// se pasaron a Spot) o 'todos'. Los usan
// las tarjetas, las gráficas, la tabla de vencimientos y la planilla
// de control, para que todo el dashboard responda a los mismos filtros.
// ============================================================

const listaParam = (searchParams, clave) =>
  searchParams
    .getAll(clave)
    .flatMap((v) => String(v).split(','))
    .map((v) => v.trim())
    .filter(Boolean);

export function leerFiltrosDashboard(searchParams) {
  const dias = parseInt(searchParams.get('dias_max'), 10);
  return {
    placa: (searchParams.get('placa') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6),
    negocioIds: listaParam(searchParams, 'negocio_id'),
    tiposVehiculo: listaParam(searchParams, 'tipo_vehiculo'),
    tipoDocumentoIds: listaParam(searchParams, 'tipo_documento_id'),
    diasMax: Number.isNaN(dias) ? null : dias,
    servicio: ['spot', 'todos'].includes(searchParams.get('servicio')) ? searchParams.get('servicio') : 'normal',
  };
}

/** Filtros que aplican a una consulta de vehículos (o de una vista con placa/negocio/tipo). */
export function filtrarVehiculos(query, f) {
  if (f.servicio === 'normal') query = query.eq('activo', true);
  if (f.servicio === 'spot') query = query.eq('activo', false);
  return filtrarComunes(query, f);
}

function filtrarComunes(query, f) {
  if (f.placa) query = query.ilike('placa', `%${f.placa}%`);
  if (f.negocioIds.length) query = query.in('negocio_id', f.negocioIds);
  if (f.tiposVehiculo.length) query = query.in('tipo_vehiculo', f.tiposVehiculo);
  return query;
}

/** Filtros que aplican a la vista de documentos por vencer. */
export function filtrarDocumentos(query, f) {
  // La vista trae vehiculo_activo (null si el documento no tiene vehículo)
  if (f.servicio === 'normal') query = query.not('vehiculo_activo', 'is', false);
  if (f.servicio === 'spot') query = query.eq('vehiculo_activo', false);
  query = filtrarComunes(query, f);
  if (f.tipoDocumentoIds.length) query = query.in('tipo_documento_id', f.tipoDocumentoIds);
  if (f.diasMax !== null) query = query.lte('dias_restantes', f.diasMax);
  return query;
}
