// ============================================================
// lib/hojaDeVida.js — Plantilla HDV (hoja de vida) de la operación.
//
// Las columnas son las de la plantilla oficial, en el mismo orden.
// Se usa en la descarga masiva desde la planilla de control del
// dashboard. (La "Hoja de vida" de cada registro en Control de
// operaciones es el PDF de Validiti, ver lib/validiti.js.)
//
// Columnas de documento: muestran el estado de revisión (Aprobado,
// Por revisar, Pendiente, Rechazado, Vencido; "No aplica" si es
// opcional y no lo subieron). Fechas y "Días para vencer" salen del
// documento más reciente de ese tipo.
// ============================================================
import { checklistVehiculos, diasRestantes } from './documentos';

const ESTADO = {
  aprobado: 'Aprobado',
  por_aprobar: 'Por revisar',
  falta: 'Pendiente',
  rechazado: 'Rechazado',
  vencido: 'Vencido',
};

const siNo = (x) => (x ? 'Sí' : 'No');
const revision = (x) => ({ aprobado: 'Aprobado', rechazado: 'Rechazado', pendiente: 'Pendiente' }[x] || 'Pendiente');
const validacionAdm = (v, columna) => (v[columna] ? 'Aprobado' : v.estado_validacion === 'rechazado' ? 'Rechazado' : 'Pendiente');
const soloFecha = (x) => (x ? String(x).slice(0, 10) : '');

function diasEntre(desde, hasta) {
  if (!desde || !hasta) return '';
  return Math.round((new Date(soloFecha(hasta)) - new Date(soloFecha(desde))) / 86400000);
}

/** Arma el contexto de un vehículo: sus datos + un buscador de documentos por (rol, nombre). */
function contexto(v, filasChecklist) {
  const porTipo = new Map(filasChecklist.map((f) => [`${f.tipo_documento.aplica_a}|${f.tipo_documento.nombre}`, f]));
  const obligatorias = filasChecklist.filter((f) => f.tipo_documento.obligatorio);
  const aprobadas = obligatorias.filter((f) => f.revision === 'aprobado').length;

  const doc = (rol, nombre) => porTipo.get(`${rol}|${nombre}`) || null;
  return {
    v,
    p: v.propietarios || {},
    c: v.conductores || {},
    n: v.negocios || {},
    cumplimiento: obligatorias.length ? `${Math.round((100 * aprobadas) / obligatorias.length)}%` : '',
    estado(rol, nombre) {
      const f = doc(rol, nombre);
      // Documentos de pago a tercero de un vehículo que le paga al propietario
      if (!f && rol === 'propietario' && v.propietario_id && !v.tercero_autorizado_id) {
        return 'No aplica';
      }
      if (!f) return '';
      if (f.revision === 'falta' && !f.tipo_documento.obligatorio) return 'No aplica';
      return ESTADO[f.revision] || f.revision;
    },
    vence(rol, nombre) {
      return soloFecha(doc(rol, nombre)?.documento?.fecha_vencimiento);
    },
    dias(rol, nombre) {
      const fecha = doc(rol, nombre)?.documento?.fecha_vencimiento;
      const d = diasRestantes(fecha);
      return d === null ? '' : d;
    },
    meta(rol, nombre, clave) {
      return doc(rol, nombre)?.documento?.metadata?.[clave] ?? '';
    },
    emision(rol, nombre) {
      return soloFecha(doc(rol, nombre)?.documento?.fecha_emision);
    },
  };
}

const V = 'vehiculo';
const P = 'propietario';
const C = 'conductor';

// [encabezado de la plantilla, valor]
const COLUMNAS = [
  ['Nro', (x, i) => i + 1],
  ['Negocio', (x) => x.n.nombre || ''],
  ['Cumplimiento \nHDV', (x) => x.cumplimiento],
  ['Drive Documentos', (x) => x.v.drive_documentos_url || ''],
  ['Tipo de Servicio', (x) => x.v.tipo_servicio || ''],
  ['Fecha de Solicitud de Creacion', (x) => soloFecha(x.p.fecha_solicitud_creacion || x.v.fecha_solicitud_creacion || x.v.creado_en)],
  ['Fecha de Creación del Propietario', (x) => soloFecha(x.p.fecha_creacion_erp)],
  ['Tiempo Gestión', (x) => diasEntre(x.p.fecha_solicitud_creacion || x.v.fecha_solicitud_creacion || x.v.creado_en, x.p.fecha_creacion_erp)],
  ['Codigo SAP propietario', (x) => x.p.codigo_sap || ''],
  ['Código de Categoria Fiscal propietario ', (x) => x.p.codigo_categoria_fiscal || ''],
  ['Código de Categoria Fiscal', (x) => x.v.codigo_categoria_fiscal || ''],
  ['CC Propietario', (x) => x.p.numero_documento || ''],
  ['Nombre Propietario', (x) => x.p.nombre_completo || ''],
  ['Contacto', (x) => x.p.contacto || ''],
  ['Correo', (x) => x.p.correo || ''],
  ['Dirección', (x) => x.p.direccion || ''],
  ['Departamento Propietario', (x) => x.p.departamento || ''],
  ['MunicipIo Propietario', (x) => x.p.municipio || x.p.ciudad_residencia || ''],
  ['Fotocopia de la cédula Propietario', (x) => x.estado(P, 'Fotocopia de la cédula')],
  ['RUT Vigente no mayor a 90 días Propietario', (x) => x.estado(P, 'RUT vigente')],
  ['Banco Propietario', (x) => x.p.banco || ''],
  ['Tipo de cuenta Propietario', (x) => x.p.tipo_cuenta || ''],
  ['Número de la cuenta Propietario', (x) => x.p.numero_cuenta || ''],
  ['Certificado Cuenta bancaria vigente no mayor a 90 días a Propietario', (x) => x.estado(P, 'Certificado de cuenta bancaria')],
  // La encuesta de persona natural ya no se pide; en su lugar va la autorización de datos
  ['Autorización tratamiento de datos firmada propietario', (x) => x.estado(P, 'Autorización tratamiento de datos firmada')],
  ['Declaración de cumplimiento propietario', (x) => x.estado(P, 'Declaración de cumplimiento')],
  ['Formato de Receptor de pago  (Si aplica en caso de pago a otra cuenta de otra persona)', (x) => x.estado(P, 'Formato de receptor de pago')],
  ['Carta con firma autenticada en Notaría donde el propietario autorice el pago a un tercero (Si aplica)', (x) => x.estado(P, 'Carta autenticada autorización pago a tercero')],
  ['Fotocopia de la cédula Tercero Autorizado', (x) => x.estado(P, 'Fotocopia de la cédula (tercero autorizado)')],
  ['RUT Vigente no mayor a 90 días Tercero Autorizado', (x) => x.estado(P, 'RUT vigente (tercero autorizado)')],
  ['Oferta Comercial ($ Flete)', (x) => x.p.oferta_comercial_flete ?? ''],
  ['Contrato encargo a terceros firmada Propietario', (x) => x.estado(P, 'Contrato encargo a terceros firmado')],
  ['Fecha de vigencia Contrato', (x) => soloFecha(x.p.fecha_vigencia_contrato) || x.emision(P, 'Contrato encargo a terceros firmado')],
  ['Fecha de vencimiento Contrato', (x) => soloFecha(x.p.fecha_vencimiento_contrato) || x.vence(P, 'Contrato encargo a terceros firmado')],
  ['Dias para vencer Contrato', (x) => {
    const fecha = x.p.fecha_vencimiento_contrato || x.vence(P, 'Contrato encargo a terceros firmado');
    const d = diasRestantes(fecha);
    return d === null ? '' : d;
  }],
  ['Placa', (x) => x.v.placa || ''],
  ['Tractor SAP', (x) => x.v.tractor_sap || ''],
  ['Tipo vehículo', (x) => x.v.tipo_vehiculo || ''],
  ['Ambiente', (x) => x.v.ambiente || ''],
  ['Marca del vehículo', (x) => x.v.marca || ''],
  ['Carroceria', (x) => x.v.carroceria || ''],
  ['Modelo', (x) => x.v.anio || x.v.modelo || ''],
  ['Antiguedad', (x) => (x.v.anio ? new Date().getFullYear() - Number(x.v.anio) : '')],
  ['GPS', (x) => siNo(x.v.gps)],
  ['Satelital Autorizado', (x) => siNo(x.v.satelital_autorizado)],
  ['Constancia Satelital', (x) => x.estado(V, 'Constancia satelital')],
  ['Carta Autorizacion Ceci', (x) => x.estado(V, 'Carta autorización CECI')],
  ['Integracion al CECI', (x) => siNo(x.v.integracion_ceci)],
  ['El vehículo debe estar inscrito en el RNDC', (x) => siNo(x.v.inscrito_rndc)],
  ['Evidencia RNDC', (x) => x.estado(V, 'Evidencia inscripción RNDC')],
  ['Licencia de Transito del vehiculo', (x) => x.estado(V, 'Licencia de tránsito')],
  ['SOAT vigente', (x) => x.estado(V, 'SOAT')],
  ['Fecha vencimiento SOAT', (x) => x.vence(V, 'SOAT')],
  ['Dias para vencer Soat', (x) => x.dias(V, 'SOAT')],
  ['Revisión Tecnicomecánica\n  vigente', (x) => x.estado(V, 'Revisión Tecnicomecánica')],
  ['Fecha vencimiento Revisión Tecnicomecánica', (x) => x.vence(V, 'Revisión Tecnicomecánica')],
  ['Dias para vencer Tecnomecanica', (x) => x.dias(V, 'Revisión Tecnicomecánica')],
  ['Aseguradora', (x) => x.meta(V, 'Póliza (RC)', 'aseguradora')],
  ['No Poliza', (x) => x.meta(V, 'Póliza (RC)', 'numero_poliza')],
  ['Poliza', (x) => x.estado(V, 'Póliza (RC)')],
  ['Vencimiento Poliza', (x) => x.vence(V, 'Póliza (RC)')],
  ['Dias para vencer Poliza', (x) => x.dias(V, 'Póliza (RC)')],
  ['RC Poliza\nEn Millones', (x) => x.meta(V, 'Póliza (RC)', 'valor_rc_millones')],
  ['Acta Sanitaria', (x) => x.estado(V, 'Acta sanitaria')],
  ['Concepto (Mayor al 90%)', (x) => x.meta(V, 'Acta sanitaria', 'concepto')],
  ['Vencimiento Acta Sanitaria', (x) => x.vence(V, 'Acta sanitaria')],
  ['Dias para vencer Acta Sanitaria', (x) => x.dias(V, 'Acta sanitaria')],
  ['Certificado de Fumigación', (x) => x.estado(V, 'Certificado de fumigación')],
  ['Fumigación\nVencimiento', (x) => x.vence(V, 'Certificado de fumigación')],
  ['Dias para vencer Fumigación', (x) => x.dias(V, 'Certificado de fumigación')],
  ['Historial de Mantenimiento', (x) => x.estado(V, 'Historial de mantenimiento')],
  ['Inspeccion Fisica del Vehiculo', (x) => x.estado(V, 'Inspección física del vehículo')],
  ['T.I', (x) => (x.c.numero_documento ? x.c.tipo_identificacion || 'CC' : '')],
  ['Identif.\n Conductor', (x) => x.c.numero_documento || ''],
  ['Expedición Cédula', (x) => soloFecha(x.c.fecha_expedicion_documento)],
  ['Nombre Conductor', (x) => x.c.nombre_completo || ''],
  ['Fotocopia de la cédula Conductor', (x) => x.estado(C, 'Fotocopia de la cédula')],
  // InfoLAFT, Procuraduría y Policía las valida Servicios ADM en Control de operaciones
  ['Revision Infolaf', (x) => validacionAdm(x.v, 'verificado_infolaft')],
  ['Revisión Procuraduria', (x) => validacionAdm(x.v, 'verificado_procuraduria')],
  ['Revisión Poiicia', (x) => validacionAdm(x.v, 'verificado_policia')],
  ['Revisión Infracciones', (x) => (x.c.id ? revision(x.c.revision_infracciones) : '')],
  ['Código SAP Conductor', (x) => x.c.codigo_sap || ''],
  ['Categoria Licencia', (x) => x.c.categoria_licencia || ''],
  ['Vencimiento Licencia', (x) => x.vence(C, 'Licencia de conducción')],
  ['Fotocopia de la Licencia', (x) => x.estado(C, 'Licencia de conducción')],
  ['Dias para vencer Licencia', (x) => x.dias(C, 'Licencia de conducción')],
  ['Certificado manipulador de alimentos con vigencia anual ', (x) => x.estado(C, 'Certificado manipulador de alimentos')],
  ['Fecha de Vigencia', (x) => x.vence(C, 'Certificado manipulador de alimentos')],
  ['Dias para vencer Certificado Manipulador', (x) => x.dias(C, 'Certificado manipulador de alimentos')],
  ['EPS', (x) => x.c.eps || ''],
  ['AFP', (x) => x.c.afp || ''],
  ['ARL', (x) => x.c.arl || ''],
  ['Riesgo', (x) => x.c.nivel_riesgo_arl || ''],
  ['Soporte Pago Planilla PILA Vigente Conductor', (x) => x.estado(C, 'Soporte pago planilla PILA')],
  ['Entidad pago Planilla PILA Conductor', (x) => x.meta(C, 'Soporte pago planilla PILA', 'entidad_pago')],
  ['Fecha de vigencia Pila', (x) => x.vence(C, 'Soporte pago planilla PILA')],
  ['Dias para vencer Pila', (x) => x.dias(C, 'Soporte pago planilla PILA')],
  ['Certificado de Experiencia (minima 6 meses)', (x) => x.estado(C, 'Certificado de experiencia (mínimo 6 meses)')],
  ['Examen de aptitud de conducción anual', (x) => x.estado(C, 'Examen de aptitud de conducción')],
  ['Fecha de vigencia', (x) => x.vence(C, 'Examen de aptitud de conducción')],
  ['Dias para vencer Examen de aptitud Medica', (x) => x.dias(C, 'Examen de aptitud de conducción')],
  ['Revisión RL', (x) => (x.c.id ? revision(x.c.revision_rl) : '')],
  ['Inducción PESV realizada', (x) => (x.c.id ? siNo(x.c.induccion_pesv_realizada) : '')],
  ['Inducción SST  realizada', (x) => (x.c.id ? siNo(x.c.induccion_sst_realizada) : '')],
  ['Fecha de Vencimiento', (x) => soloFecha(x.c.fecha_vencimiento_induccion)],
  ['Dias para vencer Induccion', (x) => {
    const d = diasRestantes(x.c.fecha_vencimiento_induccion);
    return d === null ? '' : d;
  }],
];

export const SELECT_VEHICULO_HDV = '*, propietarios(*), conductores!conductor_id(*), negocios(nombre, ciudad, area)';

/**
 * Genera el archivo de la plantilla HDV para una lista de vehículos
 * (traídos con SELECT_VEHICULO_HDV). CSV con BOM y separador ";" para
 * que Excel en español lo abra con tildes y en columnas.
 */
export async function generarPlantillaHdv(vehiculos) {
  const checklists = vehiculos.length ? await checklistVehiculos(vehiculos, { incluirConductor: true }) : new Map();

  const celda = (x) => `"${String(x ?? '').replace(/"/g, '""')}"`;
  const lineas = [COLUMNAS.map(([titulo]) => celda(titulo)).join(';')];
  vehiculos.forEach((v, i) => {
    const ctx = contexto(v, checklists.get(v.id) || []);
    lineas.push(COLUMNAS.map(([, valor]) => celda(valor(ctx, i))).join(';'));
  });
  return '﻿' + lineas.join('\r\n');
}
