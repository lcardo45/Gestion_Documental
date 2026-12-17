// scripts/importar-hoja-vida.js
const fs = require('fs');
const csv = require('csv-parser');
const { createClient } = require('@supabase/supabase-js');

// Configuración de Supabase con Service Role Key (Permiso Administrador)
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://1.supabase.co';
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'sb_pub1';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

// Convierte banderas de texto "SI"/"NO"/Boolean a Boolean estricto
const parseBoolean = (val) => {
  if (!val) return false;
  const texto = String(val).trim().toUpperCase();
  return texto === 'SI' || texto === 'TRUE' || texto === '1' || texto === 'APLICA';
};

// Convierte fechas texto a YYYY-MM-DD
const parseFecha = (val) => {
  if (!val || val.trim() === '' || val === 'N/A') return null;
  const fecha = new Date(val);
  return isNaN(fecha.getTime()) ? null : fecha.toISOString().split('T')[0];
};

async function importarDatos() {
  console.log('🚀 Iniciando proceso de importación masiva...');

  // 1. Cargar el catálogo de tipos de documento en memoria para buscar IDs rápidamente
  const { data: catalogoDocs, error: errCat } = await supabase.from('tipos_documento').select('*');
  if (errCat || !catalogoDocs) {
    console.error('❌ Error al obtener el catálogo de documentos:', errCat);
    return;
  }

  const mapaTiposDoc = new Map(catalogoDocs.map(d => [d.nombre.toLowerCase().trim(), d.id]));

  const filas = [];
  // Leer archivo CSV configurando separador por COMAS (,)
  let esPrimeraFila = true;
  let cabecerasReales = [];

  fs.createReadStream('hoja_de_vida.csv')
    .pipe(csv({
      separator: ',', // CAMBIADO A COMA
      headers: false
    }))
    .on('data', (filaRaw) => {
      // Fila 1: Títulos de secciones agrupadoras -> Ignorar
      if (esPrimeraFila) {
        esPrimeraFila = false;
        return;
      }

      // Fila 2: Encabezados reales -> Limpiar y guardar
      if (cabecerasReales.length === 0) {
        cabecerasReales = Object.values(filaRaw).map(h => 
          h.replace(/[\r\n]+/g, ' ').trim().replace(/^\uFEFF/, '')
        );
        return;
      }

      // Filas 3 en adelante: Mapear datos
      const objetoFila = {};
      Object.values(filaRaw).forEach((valor, i) => {
        const llave = cabecerasReales[i];
        if (llave) {
          objetoFila[llave] = valor ? valor.trim() : '';
        }
      });

      filas.push(objetoFila);
    })
    .on('end', async () => {
      console.log(`📄 Se procesarán ${filas.length} registros de datos.`);

      if (filas.length > 0) {
        console.log('📌 Muestra de columnas separadas correctamente:', Object.keys(filas[0]).slice(0, 10));
      }

      for (const [index, fila] of filas.entries()) {
        try {
          // Búsqueda flexible de Placa
          const placa = (
            fila['Placa'] || 
            fila['PLACA'] || 
            fila['placa'] || 
            ''
          ).toUpperCase().trim();

          console.log(`\n--------------------------------------------------`);
          console.log(`⏳ Procesando Fila ${index + 1}: Placa ${placa || 'Sin Placa'}`);

          // A. PROCESAR NEGOCIO
          let negocioId = null;
          const valorNegocio = fila['Negocio'];
          if (valorNegocio) {
            const { data: negExistente } = await supabase
              .from('negocios')
              .select('id')
              .eq('nombre', valorNegocio)
              .maybeSingle();

            if (negExistente) {
              negocioId = negExistente.id;
            } else {
              const { data: nuevoNeg, error: errNeg } = await supabase
                .from('negocios')
                .insert([{ nombre: valorNegocio, ciudad: 'Principal' }])
                .select()
                .single();
              if (!errNeg && nuevoNeg) negocioId = nuevoNeg.id;
            }
          }

          // B. PROCESAR PROPIETARIO
          let propietarioId = null;
          const docProp = fila['CC Propietario'];

          if (docProp) {
            const payloadPropietario = {
              numero_documento: docProp,
              nombre_completo: fila['Nombre Propietario'] || 'Sin Nombre',
              contacto: fila['Contacto'],
              correo: fila['Correo'],
              direccion: fila['Dirección'],
              departamento: fila['Departamento Propietario'],
              municipio: fila['MunicipIo Propietario'] || fila['Municipio Propietario'],
              banco: fila['Banco Propietario'],
              tipo_cuenta: String(fila['Tipo de cuenta Propietario']).toLowerCase().includes('ahorro') ? 'ahorros' : 'corriente',
              numero_cuenta: fila['Número de la cuenta Propietario'],
              tiene_tercero_autorizado: parseBoolean(fila['Carta con firma autenticada en Notaría donde el propietario autorice el pago a un tercero (Si aplica)']),
              nombre_tercero_autorizado: fila['Fotocopia de la cédula Tercero Autorizado'],
              oferta_comercial_flete: parseFloat(fila['Oferta Comercial ($ Flete)']) || null,
              fecha_vigencia_contrato: parseFecha(fila['Fecha de vigencia Contrato']),
              fecha_vencimiento_contrato: parseFecha(fila['Fecha de vencimiento Contrato']),
              codigo_sap: fila['Codigo SAP propietario'],
              codigo_categoria_fiscal: fila['Código de Categoria Fiscal propietario '],
              fecha_solicitud_creacion: parseFecha(fila['Fecha de Solicitud de Creacion']),
              fecha_creacion_erp: parseFecha(fila['Fecha de Creación del Propietario']),
              estado_validacion: 'aprobado'
            };

            const { data: propData, error: errProp } = await supabase
              .from('propietarios')
              .upsert(payloadPropietario, { onConflict: 'numero_documento' })
              .select()
              .single();

            if (!errProp && propData) propietarioId = propData.id;
          }

          // C. PROCESAR CONDUCTOR
          let conductorId = null;
          const docCond = fila['Identif. Conductor'] || fila['Identif.  Conductor'];

          if (docCond) {
            const payloadConductor = {
              tipo_identificacion: fila['T.I'] || 'CC',
              numero_documento: docCond,
              nombre_completo: fila['Nombre Conductor'] || 'Sin Nombre',
              telefono: fila['Contacto'] || '0000000000',
              fecha_expedicion_documento: parseFecha(fila['Expedición Cédula']),
              codigo_sap: fila['Código SAP Conductor'],
              eps: fila['EPS'],
              afp: fila['AFP'],
              arl: fila['ARL'],
              nivel_riesgo_arl: fila['Riesgo'],
              revision_infolaf: String(fila['Revision Infolaf']).toLowerCase() === 'aprobado' ? 'aprobado' : 'pendiente',
              revision_procuraduria: String(fila['Revisión Procuraduria']).toLowerCase() === 'aprobado' ? 'aprobado' : 'pendiente',
              revision_policia: String(fila['Revisión Poiicia']).toLowerCase() === 'aprobado' ? 'aprobado' : 'pendiente',
              revision_infracciones: String(fila['Revisión Infracciones']).toLowerCase() === 'aprobado' ? 'aprobado' : 'pendiente',
              induccion_pesv_realizada: parseBoolean(fila['Inducción PESV realizada']),
              induccion_sst_realizada: parseBoolean(fila['Inducción SST  realizada']),
              estado_validacion: 'aprobado'
            };

            const { data: condData, error: errCond } = await supabase
              .from('conductores')
              .upsert(payloadConductor, { onConflict: 'numero_documento' })
              .select()
              .single();

            if (!errCond && condData) conductorId = condData.id;
          }

          // D. PROCESAR VEHÍCULO
          let vehiculoId = null;

          if (placa) {
            const payloadVehiculo = {
              placa: placa,
              tractor_sap: fila['Tractor SAP'],
              tipo_vehiculo: fila['Tipo vehículo'] || 'Camión',
              tipo_servicio: fila['Tipo de Servicio'] || 'General',
              ambiente: fila['Ambiente'],
              marca: fila['Marca del vehículo'],
              carroceria: fila['Carroceria'],
              modelo: fila['Modelo'],
              anio: parseInt(fila['Antiguedad']) ? new Date().getFullYear() - parseInt(fila['Antiguedad']) : null,
              propietario_id: propietarioId,
              conductor_id: conductorId,
              negocio_id: negocioId,
              gps: parseBoolean(fila['GPS']),
              satelital_autorizado: parseBoolean(fila['Satelital Autorizado']),
              integracion_ceci: parseBoolean(fila['Integracion al CECI']),
              inscrito_rndc: parseBoolean(fila['El vehículo debe estar inscrito en el RNDC']),
              drive_documentos_url: fila['Drive Documentos'],
              estado_validacion: 'aprobado'
            };

            const { data: vehData, error: errVeh } = await supabase
              .from('vehiculos')
              .upsert(payloadVehiculo, { onConflict: 'placa' })
              .select()
              .single();

            if (!errVeh && vehData) vehiculoId = vehData.id;
          }

          // E. PROCESAR DOCUMENTOS CON VENCIMIENTO
          const mapeoDocumentosFila = [
            { nombre: 'RUT vigente', ent: 'propietario', idEnt: propietarioId, fecha: fila['RUT Vigente no mayor a 90 días Propietario'], url: null },
            { nombre: 'Contrato encargo a terceros firmado', ent: 'propietario', idEnt: propietarioId, fecha: fila['Fecha de vencimiento Contrato'], url: null },
            { nombre: 'SOAT', ent: 'vehiculo', idEnt: vehiculoId, fecha: fila['Fecha vencimiento SOAT'], url: null },
            { nombre: 'Revisión Tecnicomecánica', ent: 'vehiculo', idEnt: vehiculoId, fecha: fila['Fecha vencimiento Revisión Tecnicomecánica'], url: null },
            { nombre: 'Póliza (RC)', ent: 'vehiculo', idEnt: vehiculoId, fecha: fila['Vencimiento Poliza'], url: fila['Poliza'] },
            { nombre: 'Acta sanitaria', ent: 'vehiculo', idEnt: vehiculoId, fecha: fila['Vencimiento Acta Sanitaria'], url: fila['Acta Sanitaria'] },
            { nombre: 'Certificado de fumigación', ent: 'vehiculo', idEnt: vehiculoId, fecha: fila['Fumigación Vencimiento'] || fila['Fumigacion Vencimiento'], url: fila['Certificado de Fumigación'] },
            { nombre: 'Licencia de conducción', ent: 'conductor', idEnt: conductorId, fecha: fila['Vencimiento Licencia'], url: fila['Fotocopia de la Licencia'] },
            { nombre: 'Certificado manipulador de alimentos', ent: 'conductor', idEnt: conductorId, fecha: fila['Fecha de Vigencia'], url: fila['Certificado manipulador de alimentos con vigencia anual '] },
            { nombre: 'Soporte pago planilla PILA', ent: 'conductor', idEnt: conductorId, fecha: fila['Fecha de vigencia Pila'], url: fila['Soporte Pago Planilla PILA Vigente Conductor'] },
            { nombre: 'Examen de aptitud de conducción', ent: 'conductor', idEnt: conductorId, fecha: fila['Fecha de Vencimiento'], url: null }
          ];

          for (const doc of mapeoDocumentosFila) {
            if (doc.idEnt) {
              const tipoDocId = mapaTiposDoc.get(doc.nombre.toLowerCase().trim());
              const fechaVenc = parseFecha(doc.fecha);

              if (tipoDocId && fechaVenc) {
                const payloadDoc = {
                  tipo_documento_id: tipoDocId,
                  propietario_id: doc.ent === 'propietario' ? doc.idEnt : null,
                  vehiculo_id: doc.ent === 'vehiculo' ? doc.idEnt : null,
                  conductor_id: doc.ent === 'conductor' ? doc.idEnt : null,
                  fecha_vencimiento: fechaVenc,
                  url_archivo: doc.url || 'https://drive.google.com'
                };

                await supabase.from('documentos').insert([payloadDoc]);
              }
            }
          }

          console.log(`✅ Fila procesada con éxito para la Placa: ${placa || 'Sin Placa'}`);

        } catch (errFila) {
          console.error(`❌ Error en la fila ${index + 1}:`, errFila);
        }
      }

      console.log('\n🎉 ¡Importación completada con éxito!');
    });
  }

  importarDatos();