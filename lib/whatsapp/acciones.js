// ============================================================
// lib/whatsapp/acciones.js — Lo que el bot hace "de verdad" (base,
// documentos, Validiti). Para no duplicar reglas, el bot usa las MISMAS
// rutas que el formulario web, llamándolas aquí mismo en el servidor
// (sin salir a internet), como si fuera una persona sin sesión:
//   - registro:   /api/propietarios, /api/conductores, /api/vehiculos
//                 (validaciones, autorización de datos, placa repetida...)
//   - consulta:   /api/publico/buscar-flota (cédula + placa -> checklist)
//   - archivos:   /api/documentos/upload (pase de carga, formatos, OCR)
//   - Validiti:   /api/publico/iniciar-validacion
// El límite de intentos de esas rutas se cuenta por número de WhatsApp
// (en vez de por IP), y la prueba de la autorización de datos queda con
// ese número y "WhatsApp" como navegador.
// ============================================================
import { NextRequest } from 'next/server';
import { PDFDocument } from 'pdf-lib';
import { supabaseAdmin } from '../supabaseAdmin';
import { leerClausula } from '../clausulaDatos';
import { aceptaExcel } from '../formatosDocumento';
import { descargarMedia } from './api';
import { datosAuxiliar } from './bot';
import { POST as postPropietario } from '@/app/api/propietarios/route';
import { POST as postConductor } from '@/app/api/conductores/route';
import { POST as postVehiculo } from '@/app/api/vehiculos/route';
import { POST as postBuscarFlota } from '@/app/api/publico/buscar-flota/route';
import { POST as postSubir } from '@/app/api/documentos/upload/route';
import { POST as postIniciarValidacion } from '@/app/api/publico/iniciar-validacion/route';

const EXTENSIONES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel': 'xls',
};

function urlApp() {
  const base = process.env.NEXT_PUBLIC_APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`) || '';
  return base.replace(/\/+$/, '');
}

/** Petición interna "sin sesión", identificada por el número de WhatsApp. */
function peticion(ruta, telefono, { json, form } = {}) {
  const headers = {
    'x-forwarded-for': `whatsapp-${String(telefono).replace(/\D/g, '')}`,
    'user-agent': `WhatsApp (bot Encargo a Terceros) ${telefono}`,
  };
  if (json) headers['content-type'] = 'application/json';
  return new NextRequest(`http://bot.interno${ruta}`, {
    method: 'POST',
    headers,
    body: json ? JSON.stringify(json) : form,
  });
}

async function llamar(handler, ruta, telefono, cuerpo) {
  const resp = await handler(peticion(ruta, telefono, cuerpo));
  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, data };
}

const normal = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function buscarTipo(tipos, aplicaA, contiene, excluye) {
  return tipos.find(
    (t) => t.aplica_a === aplicaA && t.activo !== false && normal(t.nombre).includes(contiene) && !(excluye && normal(t.nombre).includes(excluye))
  );
}

const objetivoDe = (tipo, titulo, campo, entidadId, extra = {}) => ({
  titulo,
  tipoId: tipo.id,
  campo,
  entidadId,
  dobleCara: Boolean(tipo.doble_cara),
  aceptaExcel: aceptaExcel(tipo),
  ...extra,
});

/** Los documentos del registro inicial: los mismos que pide /registro. */
export function documentosDelRegistro(tipos, { propietarioId, conductorId, vehiculoId, condEsProp }, urlPlantilla) {
  const lista = [];
  const cedulaProp = buscarTipo(tipos, 'propietario', 'cedula', 'tercero');
  const cedulaCond = buscarTipo(tipos, 'conductor', 'cedula');
  const matricula = buscarTipo(tipos, 'vehiculo', 'licencia de transito');
  const licencia = buscarTipo(tipos, 'conductor', 'licencia de conduccion');
  const autorizacion = buscarTipo(tipos, 'conductor', 'autorizacion tratamiento');

  if (cedulaProp) {
    // Misma persona: su cédula también queda como la del conductor
    const copias = condEsProp && cedulaCond ? [{ tipoId: cedulaCond.id, campo: 'conductor_id', entidadId: conductorId }] : [];
    lista.push(objetivoDe(cedulaProp, 'Cédula del propietario', 'propietario_id', propietarioId, { copias }));
  }
  if (matricula) lista.push(objetivoDe(matricula, 'Matrícula (licencia de tránsito)', 'vehiculo_id', vehiculoId));
  if (!condEsProp) {
    if (cedulaCond) lista.push(objetivoDe(cedulaCond, 'Cédula del conductor', 'conductor_id', conductorId));
    if (autorizacion) {
      lista.push(
        objetivoDe(autorizacion, 'Autorización de tratamiento de datos firmada por el conductor', 'conductor_id', conductorId, {
          plantilla: urlPlantilla || undefined,
        })
      );
    }
  }
  if (licencia) lista.push(objetivoDe(licencia, 'Licencia de conducción', 'conductor_id', conductorId));
  return lista;
}

/** Une varias fotos/PDF en un solo PDF (frente y reverso). */
export async function unirEnPdf(archivos) {
  const pdf = await PDFDocument.create();
  for (const { buffer, mime } of archivos) {
    if (mime === 'application/pdf') {
      const otro = await PDFDocument.load(buffer, { ignoreEncryption: true });
      const paginas = await pdf.copyPages(otro, otro.getPageIndices());
      paginas.forEach((p) => pdf.addPage(p));
      continue;
    }
    const imagen = mime === 'image/png' ? await pdf.embedPng(buffer) : await pdf.embedJpg(buffer);
    const pagina = pdf.addPage([imagen.width, imagen.height]);
    pagina.drawImage(imagen, { x: 0, y: 0, width: imagen.width, height: imagen.height });
  }
  return Buffer.from(await pdf.save());
}

export function crearAcciones() {
  return {
    contactoAyuda: process.env.WHATSAPP_CONTACTO_AYUDA || '',

    clausula: () => leerClausula(),

    async placaExiste(placa) {
      const { data } = await supabaseAdmin.from('vehiculos').select('id').eq('placa', placa).maybeSingle();
      return Boolean(data);
    },

    async consultar(cedula, placa, telefono) {
      const r = await llamar(postBuscarFlota, '/api/publico/buscar-flota', telefono, { json: { numero_documento: cedula, placa } });
      if (!r.ok) return { error: r.data.error || 'No se pudo consultar. Intenta más tarde.' };
      const documentos = (r.data.checklist || [])
        .filter((item) => item.entidad_id)
        .map((item) => ({
          tipoId: item.tipo_documento.id,
          nombre: item.tipo_documento.nombre,
          estado: item.documento_actual?.estado || null,
          vence: item.documento_actual?.fecha_vencimiento || null,
          observaciones: item.documento_actual?.observaciones || null,
          campo: `${item.entidad_tipo}_id`,
          entidadId: item.entidad_id,
          terceroId: item.tercero_autorizado_id || null,
          dobleCara: Boolean(item.tipo_documento.doble_cara),
          aceptaExcel: aceptaExcel(item.tipo_documento),
        }));
      return { vehiculo: { placa: r.data.vehiculo.placa }, pase: r.data.pase_carga, documentos };
    },

    async registrar(d, telefono) {
      const conTerceros = d.condEsProp === false || (d.tieneAux === true && d.auxEsProp !== true);
      const p = d.prop;
      const rProp = await llamar(postPropietario, '/api/propietarios', telefono, {
        json: {
          nombre_completo: p.nombre_completo,
          numero_documento: p.numero_documento,
          fecha_expedicion_documento: p.fecha_expedicion_documento,
          contacto: p.telefono,
          correo: p.correo || '',
          ciudad_residencia: p.ciudad_residencia,
          consentimiento: { acepta: d.acepta === true, version: d.version, con_terceros: conTerceros, declara_terceros: conTerceros && d.declara === true },
        },
      });
      if (!rProp.ok) return { error: rProp.data.error || 'No se pudo registrar el propietario.' };

      const c = d.condEsProp === false ? d.cond : p;
      const rCond = await llamar(postConductor, '/api/conductores', telefono, {
        json: {
          nombre_completo: c.nombre_completo,
          numero_documento: c.numero_documento,
          fecha_expedicion_documento: c.fecha_expedicion_documento,
          telefono: c.telefono,
          correo: c.correo || '',
          ciudad: c.ciudad_residencia,
          propietario_documento: p.numero_documento,
        },
      });
      if (!rCond.ok) return { error: rCond.data.error || 'No se pudo registrar el conductor.' };

      let auxiliarId = null;
      if (d.tieneAux) {
        const rAux = await llamar(postConductor, '/api/conductores', telefono, {
          json: { tipo: 'auxiliar', ...datosAuxiliar(d), propietario_documento: p.numero_documento },
        });
        if (!rAux.ok) return { error: rAux.data.error || 'No se pudo registrar el auxiliar.' };
        auxiliarId = rAux.data.conductor.id;
      }

      const v = d.veh;
      const rVeh = await llamar(postVehiculo, '/api/vehiculos', telefono, {
        json: {
          placa: v.placa,
          tipo_vehiculo: v.tipo_vehiculo,
          tipo_servicio: v.tipo_servicio,
          ambiente: v.ambiente,
          kilometraje_actual: Number(v.kilometraje_actual) || 0,
          propietario_id: rProp.data.propietario.id,
          conductor_id: rCond.data.conductor.id,
          auxiliar_id: auxiliarId,
        },
      });
      if (!rVeh.ok) return { error: rVeh.data.error || 'No se pudo registrar el vehículo.' };

      const { data: tipos } = await supabaseAdmin.from('tipos_documento').select('*');
      const documentos = documentosDelRegistro(
        tipos || [],
        {
          propietarioId: rProp.data.propietario.id,
          conductorId: rCond.data.conductor.id,
          vehiculoId: rVeh.data.vehiculo.id,
          condEsProp: d.condEsProp !== false,
        },
        urlApp() && `${urlApp()}/api/plantillas/autorizacion-datos`
      );
      return { vehiculo: { id: rVeh.data.vehiculo.id, placa: rVeh.data.vehiculo.placa }, pase: rVeh.data.pase_carga, documentos };
    },

    async subir(objetivo, partes, pase, telefono) {
      let archivos;
      try {
        archivos = await Promise.all(partes.map((p) => descargarMedia(p.mediaId).then((a) => ({ ...a, mime: a.mime || p.mime, nombre: p.nombre }))));
      } catch (err) {
        console.error('WhatsApp: no se pudo descargar el archivo:', err.message);
        return { error: 'no pude descargar el archivo de WhatsApp.' };
      }

      let buffer;
      let mime;
      let nombre;
      if (archivos.length > 1) {
        try {
          buffer = await unirEnPdf(archivos);
        } catch (err) {
          console.error('WhatsApp: no se pudieron unir las caras:', err.message);
          return { error: 'no pude unir el frente y el reverso. Envía un PDF con las dos caras.' };
        }
        mime = 'application/pdf';
        nombre = 'whatsapp_frente_reverso.pdf';
      } else {
        ({ buffer, mime } = archivos[0]);
        mime = String(mime || '').split(';')[0].trim();
        nombre = archivos[0].nombre || `whatsapp.${EXTENSIONES[mime] || 'jpg'}`;
      }

      const destinos = [{ tipoId: objetivo.tipoId, campo: objetivo.campo, entidadId: objetivo.entidadId }, ...(objetivo.copias || [])];
      let aviso = '';
      for (const [i, destino] of destinos.entries()) {
        const form = new FormData();
        form.append('file', new Blob([buffer], { type: mime }), nombre);
        form.append('tipo_documento_id', destino.tipoId);
        form.append(destino.campo, destino.entidadId);
        if (objetivo.terceroId) form.append('tercero_autorizado_id', objetivo.terceroId);
        form.append('pase_carga', pase || '');
        const r = await llamar(postSubir, '/api/documentos/upload', telefono, { form });
        if (!r.ok) {
          if (i > 0) break; // la copia (cédula como conductor) no bloquea
          if (r.status === 403 && /venci/i.test(r.data.error || '')) return { vencido: true };
          return { error: r.data.error || 'intenta de nuevo.' };
        }
        if (i === 0) aviso = r.data.aviso || '';
      }
      return { aviso };
    },

    async iniciarValidacion(vehiculoId, pase) {
      try {
        await llamar(postIniciarValidacion, '/api/publico/iniciar-validacion', 'interno', { json: { vehiculo_id: vehiculoId, pase_carga: pase } });
      } catch (err) {
        console.error('WhatsApp: no se pudo iniciar Validiti:', err.message);
      }
    },
  };
}
