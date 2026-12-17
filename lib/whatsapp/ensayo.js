// ============================================================
// lib/whatsapp/ensayo.js — Acciones "de mentiras" para el simulador
// (/admin/whatsapp) y las pruebas: el bot conversa igual, pero NO
// guarda nada ni consulta datos de personas. La placa AAA111 hace de
// "placa ya registrada" y la cédula 12345678 + placa ABC123 de vehículo
// que existe al consultar documentos.
// ============================================================

const TEXTO_CLAUSULA_ENSAYO =
  'AUTORIZACIÓN DE TRATAMIENTO DE DATOS PERSONALES (texto de ensayo). En el bot real aquí va el texto completo de la plantilla ' +
  'cargada en Plantillas, el mismo que se acepta en el formulario web.';

const DOCUMENTOS_ENSAYO = [
  { tipoId: 't-soat', nombre: 'SOAT', estado: 'vencido', vence: '2026-11-30', campo: 'vehiculo_id', entidadId: 'v-1' },
  { tipoId: 't-tecno', nombre: 'Revisión técnico-mecánica', estado: 'por_vencer', vence: '2026-12-12', campo: 'vehiculo_id', entidadId: 'v-1' },
  { tipoId: 't-cedula', nombre: 'Cédula del conductor', estado: null, campo: 'conductor_id', entidadId: 'c-1', dobleCara: true },
  { tipoId: 't-insp', nombre: 'Inspección física del vehículo', estado: null, campo: 'vehiculo_id', entidadId: 'v-1', aceptaExcel: true },
  { tipoId: 't-lic', nombre: 'Licencia de tránsito', estado: 'vigente', vence: null, campo: 'vehiculo_id', entidadId: 'v-1' },
];

/**
 * @param {{clausula?: () => Promise<{texto:string, version:string}|null>}} opciones
 *   clausula: para mostrar el texto real (solo lectura)
 */
export function crearAccionesEnsayo(opciones = {}) {
  return {
    ensayo: true,
    contactoAyuda: '',
    async clausula() {
      const real = opciones.clausula ? await opciones.clausula().catch(() => null) : null;
      return real || { texto: TEXTO_CLAUSULA_ENSAYO, version: 'ensayo' };
    },
    async placaExiste(placa) {
      return placa === 'AAA111';
    },
    async consultar(cedula, placa) {
      if (cedula !== '12345678' || placa !== 'ABC123') {
        return { error: 'La placa y el número de documento no coinciden con nuestros registros. (Ensayo: usa 12345678 y ABC123.)' };
      }
      return { vehiculo: { placa }, pase: 'pase-ensayo', documentos: DOCUMENTOS_ENSAYO.map((d) => ({ ...d })) };
    },
    async registrar(d) {
      const condEsProp = d.condEsProp !== false;
      const documentos = [
        { titulo: 'Cédula del propietario', tipoId: 't-cp', campo: 'propietario_id', entidadId: 'p-1', dobleCara: true },
        { titulo: 'Matrícula (licencia de tránsito)', tipoId: 't-mat', campo: 'vehiculo_id', entidadId: 'v-1', dobleCara: true },
        ...(condEsProp
          ? []
          : [
              { titulo: 'Cédula del conductor', tipoId: 't-cc', campo: 'conductor_id', entidadId: 'c-1', dobleCara: true },
              { titulo: 'Autorización de tratamiento de datos firmada por el conductor', tipoId: 't-aut', campo: 'conductor_id', entidadId: 'c-1', plantilla: 'https://…/api/plantillas/autorizacion-datos' },
            ]),
        { titulo: 'Licencia de conducción', tipoId: 't-lc', campo: 'conductor_id', entidadId: 'c-1', dobleCara: true },
      ];
      return { vehiculo: { id: 'v-1', placa: d.veh?.placa }, pase: 'pase-ensayo', documentos };
    },
    async subir(objetivo, partes) {
      return { aviso: `(Ensayo: no se guardó. ${partes.length > 1 ? 'Se unirían las 2 caras en un PDF.' : 'Un archivo.'})` };
    },
    async iniciarValidacion() {},
  };
}
