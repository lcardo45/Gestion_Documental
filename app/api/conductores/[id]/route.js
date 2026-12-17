// ============================================================
// API: /api/conductores/[id]
// GET   -> el conductor con los vehículos que maneja (y su operación)
// PATCH -> el módulo Conductores solo crea, edita y activa / desactiva.
//          Las validaciones (Validiti, InfoLAFT, Procuraduría, Policía) se
//          hacen en Control de operaciones; la consulta de Validiti de un
//          conductor suelto va por /api/validiti/consultar.
//   { accion: 'datos', ...campos }        (EPS, ARL, licencia, inducciones...)
//   { accion: 'ocultar', motivo }         pasar a Spot (admin / coordinador)
//   { accion: 'restaurar' }               volver de Spot (admin / coordinador)
//   { accion: 'promover' }                auxiliar -> conductor: exige los
//                                         documentos que el auxiliar no tenía
//                                         (licencia, examen) y consulta Validiti
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { obtenerAlcance, conductorEnAlcance, vehiculosDePersona, unirVehiculosPersona } from '@/lib/alcance';
import { checklistConductores } from '@/lib/documentos';
import { consultarEntidad } from '@/lib/validiti';
import { primerError, validarNombre, validarTelefono, validarCorreo, validarCiudad, limpiar } from '@/lib/validaciones';
import { ciudadOficial } from '@/lib/ciudades';
import { ocultarAntecedentes } from '@/lib/antecedentes';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Campos que se pueden editar con { accion: 'datos' }
const CAMPOS_EDITABLES = [
  'nombre_completo',
  'tipo_identificacion',
  'fecha_expedicion_documento',
  'telefono',
  'correo',
  'ciudad',
  'codigo_sap',
  'eps',
  'afp',
  'arl',
  'nivel_riesgo_arl',
  'categoria_licencia',
  'induccion_pesv_realizada',
  'induccion_sst_realizada',
  'fecha_vencimiento_induccion',
];

async function traerConductor(id) {
  const { data, error } = await supabaseAdmin
    .from('conductores')
    .select(`*, ${vehiculosDePersona('id, placa, negocio_id, activo, negocios(nombre, ciudad, area)')}`)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (data) {
    unirVehiculosPersona(data);
    data.vehiculos = data.vehiculos.filter((v) => v.activo !== false);
  }
  return data;
}

async function verificarAlcance(perfil, conductor) {
  const alcance = await obtenerAlcance(perfil);
  return conductorEnAlcance(alcance, conductor);
}

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  try {
    const conductor = await traerConductor(params.id);
    if (!conductor) return NextResponse.json({ error: 'Conductor no encontrado.' }, { status: 404 });
    if (!(await verificarAlcance(sesion.perfil, conductor))) {
      return NextResponse.json({ error: 'Este conductor no pertenece a tu operación.' }, { status: 403 });
    }
    return NextResponse.json(ocultarAntecedentes({ conductor }, sesion.perfil));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;
  const perfil = sesion.perfil;
  const quien = perfil.nombre_completo || perfil.correo;

  try {
    const body = await request.json().catch(() => ({}));
    const conductor = await traerConductor(params.id);
    if (!conductor) return NextResponse.json({ error: 'Conductor no encontrado.' }, { status: 404 });
    if (!(await verificarAlcance(perfil, conductor))) {
      return NextResponse.json({ error: 'Este conductor no pertenece a tu operación.' }, { status: 403 });
    }

    let cambios;
    switch (body.accion) {
      case 'datos': {
        cambios = {};
        for (const campo of CAMPOS_EDITABLES) {
          if (!(campo in body)) continue;
          let valor = body[campo];
          if (typeof valor === 'string') valor = valor.trim();
          cambios[campo] = valor === '' ? null : valor;
        }
        if ('telefono' in cambios && cambios.telefono) cambios.telefono = limpiar.digitos(cambios.telefono, 10);
        if ('correo' in cambios && cambios.correo) cambios.correo = cambios.correo.toLowerCase();
        const errorValidacion = primerError(
          'nombre_completo' in cambios ? validarNombre(cambios.nombre_completo || '', 'El nombre') : '',
          'telefono' in cambios ? validarTelefono(cambios.telefono || '') : '',
          'correo' in cambios ? validarCorreo(cambios.correo) : '',
          // Solo se exige la lista si la ciudad cambió: una ciudad vieja
          // fuera de la lista no impide guardar los demás datos.
          'ciudad' in cambios && cambios.ciudad && cambios.ciudad !== conductor.ciudad ? validarCiudad(cambios.ciudad) : ''
        );
        if ('ciudad' in cambios && cambios.ciudad) cambios.ciudad = ciudadOficial(cambios.ciudad) || cambios.ciudad;
        if (errorValidacion) return NextResponse.json({ error: errorValidacion }, { status: 400 });
        if (Object.keys(cambios).length === 0) return NextResponse.json({ error: 'No hay cambios.' }, { status: 400 });
        break;
      }

      case 'ocultar':
      case 'restaurar':
        if (!['admin', 'coordinador'].includes(perfil.rol)) {
          return NextResponse.json({ error: 'Solo admin o coordinador pueden pasar conductores a Spot.' }, { status: 403 });
        }
        cambios =
          body.accion === 'ocultar'
            ? { activo: false, oculto_motivo: body.motivo || null, oculto_por: quien, oculto_en: new Date().toISOString() }
            : { activo: true, oculto_motivo: null, oculto_por: null, oculto_en: null };
        break;

      case 'promover': {
        if (conductor.tipo !== 'auxiliar') {
          return NextResponse.json({ error: 'Esta persona ya es conductor.' }, { status: 400 });
        }
        // Los documentos que el auxiliar no tenía (licencia, examen) deben
        // estar subidos y sin rechazar ni vencer
        const checklist =
          (await checklistConductores([{ ...conductor, tipo: 'conductor' }])).get(conductor.id) || [];
        const faltantes = checklist.filter(
          (f) => f.tipo_documento.aplica_auxiliar === false && ['falta', 'rechazado', 'vencido'].includes(f.revision)
        );
        if (faltantes.length > 0) {
          return NextResponse.json(
            {
              error: `Para pasarlo a conductor primero sube: ${faltantes.map((f) => f.tipo_documento.nombre).join(', ')}.`,
              faltantes: faltantes.map((f) => f.tipo_documento.nombre),
            },
            { status: 400 }
          );
        }
        if (!body.categoria_licencia && !conductor.categoria_licencia) {
          return NextResponse.json({ error: 'Indica la categoría de la licencia de conducción.' }, { status: 400 });
        }
        cambios = { tipo: 'conductor' };
        if (body.categoria_licencia) cambios.categoria_licencia = String(body.categoria_licencia).trim().toUpperCase();
        break;
      }

      default:
        return NextResponse.json({ error: 'Acción desconocida.' }, { status: 400 });
    }

    cambios.actualizado_en = new Date().toISOString();
    const { error } = await supabaseAdmin.from('conductores').update(cambios).eq('id', conductor.id);
    if (error) throw error;

    // Recién pasado a conductor: Validiti se consulta de nuevo (sin esperar
    // los días de reconsulta, porque cambió lo que se valida)
    if (body.accion === 'promover') {
      const validiti = await consultarEntidad('conductor', conductor.id, { quien });
      return NextResponse.json(ocultarAntecedentes({ conductor: await traerConductor(conductor.id), validiti }, sesion.perfil));
    }

    return NextResponse.json(ocultarAntecedentes({ conductor: await traerConductor(conductor.id) }, sesion.perfil));
  } catch (err) {
    console.error('Error en PATCH /api/conductores/[id]:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
