// ============================================================
// API: /api/conductores
// Sirve también para los AUXILIARES (misma tabla, tipo = 'auxiliar'):
//   ?tipo=auxiliar en GET y { tipo: 'auxiliar' } en POST. Sin tipo, conductores.
// GET  -> ?buscar=   búsqueda rápida (máx. 20) para los buscadores
//         ?lista=1   listado completo del módulo Conductores, con alcance
//                    por rol + ?area=&ciudad= + ?ocultos=1 (Spot; admin/coordinador).
//                    Trae el contador de documentos (y en Spot, los vencidos).
// POST -> registra un conductor nuevo (formulario de registro y módulo
//         Conductores; un conductor puede no tener vehículo fijo). Una
//         persona nueva debe traer la fecha de expedición de la cédula.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion, obtenerSesion } from '@/lib/auth';
import { sanearTextoBusqueda } from '@/lib/seguridad';
import { ciudadOficial } from '@/lib/ciudades';
import { obtenerAlcance, leerFiltroRegional, traerTodas, conductorEnAlcance, vehiculosDePersona, unirVehiculosPersona } from '@/lib/alcance';
import { checklistConductores, resumirChecklist, listarVencidos } from '@/lib/documentos';
import {
  primerError, validarCedula, validarNombre, validarTelefono, validarCorreo, validarCiudad, validarFechaExpedicion,
} from '@/lib/validaciones';
import { limitarPorIp } from '@/lib/limiteIntentos';
import { ocultarAntecedentes } from '@/lib/antecedentes';
import { tieneConsentimientoReciente } from '@/lib/consentimientos';
import { NextResponse } from 'next/server';

// Esta ruta SIEMPRE debe consultar la base de datos en vivo: nunca la
// cachees, o el dashboard puede quedarse mostrando datos viejos (ej: si
// la primera visita fue con la base vacía, Next.js guardaría esos ceros).
export const dynamic = 'force-dynamic';

const TIPOS_PERSONA = ['conductor', 'auxiliar'];
const leerTipo = (valor) => (TIPOS_PERSONA.includes(valor) ? valor : 'conductor');

export async function GET(request) {
  // Listar/buscar conductores expone teléfono y correo -> solo personal interno
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const { searchParams } = new URL(request.url);
  if (searchParams.get('lista') === '1') return listarConductores(sesion.perfil, searchParams);

  const buscar = sanearTextoBusqueda(searchParams.get('buscar'));

  let query = supabaseAdmin
    .from('conductores')
    .select('id, numero_documento, nombre_completo, telefono, correo, estado_validacion, tipo')
    .eq('tipo', leerTipo(searchParams.get('tipo')))
    .order('creado_en', { ascending: false })
    .limit(20);

  if (buscar) {
    query = query.or(`numero_documento.ilike.%${buscar}%,nombre_completo.ilike.%${buscar}%`);
  }

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(ocultarAntecedentes({ conductores: data }, sesion.perfil));
}

async function listarConductores(perfil, searchParams) {
  const verOcultos = searchParams.get('ocultos') === '1' && ['admin', 'coordinador'].includes(perfil.rol);
  try {
    const filtro = leerFiltroRegional(searchParams);
    const alcance = await obtenerAlcance(perfil, filtro);

    const todos = await traerTodas(() =>
      supabaseAdmin
        .from('conductores')
        .select(`*, ${vehiculosDePersona('id, placa, negocio_id, activo, negocios(nombre, ciudad, area)')}`)
        .eq('tipo', leerTipo(searchParams.get('tipo')))
        .eq('activo', !verOcultos)
        .order('creado_en', { ascending: false })
        .order('id', { ascending: true })
    );

    const conductores = todos
      .filter((c) => conductorEnAlcance(alcance, c, filtro))
      .map(unirVehiculosPersona)
      .map((c) => ({ ...c, vehiculos: (c.vehiculos || []).filter((v) => v.activo !== false) }));

    if (conductores.length > 0) {
      const checklists = await checklistConductores(conductores);
      conductores.forEach((c) => {
        const filas = checklists.get(c.id) || [];
        c.resumen_documentos = resumirChecklist(filas);
        if (verOcultos) c.vencidos = listarVencidos(filas);
      });
    }

    return NextResponse.json(ocultarAntecedentes({ conductores }, perfil));
  } catch (err) {
    console.error('Error listando conductores:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// POST se deja SIN sesión a propósito: es el que usa el formulario
// público /registro (conductor y auxiliar del vehículo) para que los
// dueños se registren solos, sin cuenta. Sin sesión:
//   - límite por IP;
//   - el propietario que los inscribe (propietario_documento) debe haber
//     aceptado la autorización de datos en las últimas 24 h;
//   - solo se devuelve el id.
export async function POST(request) {
  const sesion = await obtenerSesion(request);
  const esPublico = !sesion;
  if (esPublico) {
    const bloqueo = await limitarPorIp(request, 'registro-conductor', 15, 15);
    if (bloqueo) return bloqueo;
  }
  const body = await request.json().catch(() => ({}));
  const tipo = leerTipo(body.tipo);
  if (esPublico && !(await tieneConsentimientoReciente(body.propietario_documento))) {
    return NextResponse.json(
      { error: 'Primero acepta la autorización de tratamiento de datos en el registro del propietario.' },
      { status: 400 }
    );
  }
  const etiqueta = tipo === 'auxiliar' ? 'del auxiliar' : 'del conductor';
  body.numero_documento = String(body.numero_documento ?? '').trim();
  body.telefono = String(body.telefono ?? '').trim();
  body.nombre_completo = String(body.nombre_completo ?? '').trim();
  body.correo = body.correo ? String(body.correo).trim().toLowerCase() : '';

  const errorValidacion = primerError(
    validarCedula(body.numero_documento, `La cédula ${etiqueta}`),
    validarNombre(body.nombre_completo, `El nombre ${etiqueta}`),
    validarTelefono(body.telefono, `El teléfono ${etiqueta}`),
    validarCorreo(body.correo),
    body.ciudad ? validarCiudad(body.ciudad) : '',
    body.fecha_expedicion_documento ? validarFechaExpedicion(body.fecha_expedicion_documento) : ''
  );
  if (errorValidacion) return NextResponse.json({ error: errorValidacion }, { status: 400 });
  // Siempre el nombre oficial de la lista ("medellin" -> "Medellín")
  if (body.ciudad) body.ciudad = ciudadOficial(body.ciudad);

  // Si el conductor ya existe (mismo número de documento), lo reutilizamos
  // en vez de fallar, porque un mismo dueño puede registrar varios vehículos.
  const { data: existente } = await supabaseAdmin
    .from('conductores')
    .select('*')
    .eq('numero_documento', body.numero_documento)
    .maybeSingle();

  if (existente) {
    // La misma cédula no puede ser conductor y auxiliar a la vez
    if ((existente.tipo || 'conductor') !== tipo) {
      const yaEs = existente.tipo === 'auxiliar' ? 'auxiliar' : 'conductor';
      return NextResponse.json(
        {
          error: `La cédula ${body.numero_documento} ya está registrada como ${yaEs}.` +
            (yaEs === 'auxiliar' ? ' Para que maneje, usa "Pasar a conductor" en el módulo Auxiliares.' : ''),
        },
        { status: 409 }
      );
    }
    // Completamos lo que le faltaba (ciudad de residencia, expedición de la cédula)
    const completar = {};
    if (!existente.ciudad && body.ciudad) completar.ciudad = body.ciudad.trim();
    if (!existente.fecha_expedicion_documento && body.fecha_expedicion_documento) {
      completar.fecha_expedicion_documento = body.fecha_expedicion_documento;
    }
    if (Object.keys(completar).length > 0) {
      await supabaseAdmin.from('conductores').update(completar).eq('id', existente.id);
      Object.assign(existente, completar);
    }
    // Sin sesión (registro público) solo se devuelve el id: con conocer una
    // cédula no se puede leer la ficha de otra persona (EPS, Validiti...).
    if (esPublico) return NextResponse.json({ conductor: { id: existente.id } }, { status: 200 });
    return NextResponse.json(ocultarAntecedentes({ conductor: existente }, sesion.perfil), { status: 200 });
  }

  // Persona nueva: la fecha de expedición de la cédula es obligatoria para
  // el conductor (la pide Validiti). Del auxiliar el registro pide lo básico.
  if (!body.fecha_expedicion_documento && tipo !== 'auxiliar') {
    return NextResponse.json({ error: `Falta la fecha de expedición de la cédula ${etiqueta}.` }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from('conductores')
    .insert({
      nombre_completo: body.nombre_completo,
      numero_documento: body.numero_documento,
      fecha_expedicion_documento: body.fecha_expedicion_documento || null,
      telefono: body.telefono,
      correo: body.correo || null,
      ciudad: body.ciudad || null,
      tipo,
      estado_validacion: 'pendiente',
    })
    .select()
    .single();

  if (error) {
    console.error('Error insertando conductor:', error.message);
    return NextResponse.json({ error: `No se pudo registrar ${etiqueta.replace('del ', 'el ')}. Intenta de nuevo.` }, { status: 500 });
  }
  if (esPublico) return NextResponse.json({ conductor: { id: data.id } }, { status: 201 });
  return NextResponse.json({ conductor: data }, { status: 201 });
}
