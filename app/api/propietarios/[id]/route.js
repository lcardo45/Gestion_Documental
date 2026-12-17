// ============================================================
// API: /api/propietarios/[id]   (maestra de propietarios)
// GET   -> el propietario con TODOS sus vehículos (cada uno con su
//          operación y conductor, para enlazarlos) y, si también es
//          conductor (misma cédula), ese registro.
//          Incluye sus terceros autorizados (pago a tercero, por vehículo).
// PATCH -> edita los datos de la ficha (no la cédula). Al guardar o
//          borrar el código SAP se marca/desmarca "Creado en el CAM" en
//          todos sus vehículos (lib/cam.js).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import { ciudadOficial } from '@/lib/ciudades';
import {
  primerError, validarNombre, validarTelefono, validarCorreo, validarCiudad, validarFechaExpedicion,
} from '@/lib/validaciones';
import { ocultarAntecedentes } from '@/lib/antecedentes';
import { traerTercerosDePropietarios } from '@/lib/documentos';
import { sincronizarCamPropietario } from '@/lib/cam';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const CAMPOS_EDITABLES = [
  'nombre_completo',
  'fecha_expedicion_documento',
  'contacto',
  'correo',
  'ciudad_residencia',
  'direccion',
  'departamento',
  'municipio',
  'codigo_sap',
  'codigo_categoria_fiscal',
  'banco',
  'tipo_cuenta',
  'numero_cuenta',
];

async function verificar(perfil, id) {
  const registro = await traerEnAlcance(perfil, 'propietario', id);
  if (registro === null) return NextResponse.json({ error: 'Propietario no encontrado.' }, { status: 404 });
  if (registro === false) return NextResponse.json({ error: 'Este propietario no pertenece a tu operación.' }, { status: 403 });
  return null;
}

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  try {
    const rechazo = await verificar(sesion.perfil, params.id);
    if (rechazo) return rechazo;

    const { data: propietario, error } = await supabaseAdmin
      .from('propietarios')
      .select(`
        *,
        vehiculos(
          id, placa, tipo_vehiculo, estado_validacion, activo, codigo_sap,
          negocios(nombre, ciudad, area),
          conductores!conductor_id(id, nombre_completo)
        )
      `)
      .eq('id', params.id)
      .single();
    if (error) throw error;

    // ¿También es conductor? (misma cédula)
    const { data: comoConductor } = await supabaseAdmin
      .from('conductores')
      .select('id, nombre_completo, tipo')
      .eq('numero_documento', propietario.numero_documento)
      .maybeSingle();

    // Pago a tercero: a quién se le paga cada vehículo
    propietario.terceros_autorizados = (await traerTercerosDePropietarios([propietario.id])).get(propietario.id) || [];

    propietario.vehiculos = (propietario.vehiculos || []).sort(
      (a, b) => Number(b.activo !== false) - Number(a.activo !== false) || a.placa.localeCompare(b.placa)
    );
    return NextResponse.json(ocultarAntecedentes({ propietario, como_conductor: comoConductor || null }, sesion.perfil));
  } catch (err) {
    console.error('Error en GET /api/propietarios/[id]:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  try {
    const rechazo = await verificar(sesion.perfil, params.id);
    if (rechazo) return rechazo;

    const body = await request.json().catch(() => ({}));
    const cambios = {};
    for (const campo of CAMPOS_EDITABLES) {
      if (!(campo in body)) continue;
      const valor = typeof body[campo] === 'string' ? body[campo].trim().slice(0, 120) : body[campo];
      cambios[campo] = valor === '' || valor === undefined ? null : valor;
    }
    if (Object.keys(cambios).length === 0) return NextResponse.json({ error: 'No hay cambios.' }, { status: 400 });

    const errorValidacion = primerError(
      'nombre_completo' in cambios ? validarNombre(cambios.nombre_completo) : '',
      cambios.contacto ? validarTelefono(cambios.contacto, 'El celular') : '',
      cambios.correo ? validarCorreo(cambios.correo) : '',
      cambios.ciudad_residencia ? validarCiudad(cambios.ciudad_residencia) : '',
      cambios.fecha_expedicion_documento ? validarFechaExpedicion(cambios.fecha_expedicion_documento) : '',
      cambios.tipo_cuenta && !['ahorros', 'corriente'].includes(cambios.tipo_cuenta) ? 'Tipo de cuenta inválido.' : ''
    );
    if (errorValidacion) return NextResponse.json({ error: errorValidacion }, { status: 400 });

    if (cambios.ciudad_residencia) cambios.ciudad_residencia = ciudadOficial(cambios.ciudad_residencia);
    if (cambios.correo) cambios.correo = cambios.correo.toLowerCase();
    cambios.actualizado_en = new Date().toISOString();

    // La ficha manda todos los campos: el CAM solo se recalcula si el código SAP cambió
    let sapAntes = null;
    if ('codigo_sap' in cambios) {
      const { data: antes } = await supabaseAdmin.from('propietarios').select('codigo_sap').eq('id', params.id).maybeSingle();
      sapAntes = antes?.codigo_sap ?? null;
    }

    const { data, error } = await supabaseAdmin.from('propietarios').update(cambios).eq('id', params.id).select().single();
    if (error) throw error;

    // Código SAP del propietario = ya está creado en el CAM (todos sus vehículos)
    let aviso = null;
    if ('codigo_sap' in cambios && (cambios.codigo_sap || null) !== (sapAntes || null)) {
      const quien = sesion.perfil.nombre_completo || sesion.perfil.correo;
      const n = await sincronizarCamPropietario(params.id, cambios.codigo_sap, quien);
      if (n > 0) {
        aviso = cambios.codigo_sap
          ? `${n} vehículo(s) quedaron "Creados en el CAM".`
          : `${n} vehículo(s) ya no aparecen como "Creados en el CAM".`;
      }
    }
    return NextResponse.json(ocultarAntecedentes({ propietario: data, aviso }, sesion.perfil));
  } catch (err) {
    console.error('Error en PATCH /api/propietarios/[id]:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
