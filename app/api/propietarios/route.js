// ============================================================
// API: /api/propietarios
// GET  -> ?buscar=texto  búsqueda rápida (máx. 20) por cédula o nombre,
//                        usada por el buscador de /admin/vehiculos/nuevo.
//         ?lista=1       listado de la maestra de propietarios, con alcance
//                        por rol + ?area=&ciudad=: sus vehículos (enlaces) y
//                        el contador de documentos. Requiere sesión.
// POST -> crea o reutiliza un propietario. Público (usado desde /registro).
//         Un propietario NUEVO debe traer la fecha de expedición de la
//         cédula. Desde /registro llega con la cláusula aceptada (queda en
//         consentimientos y cumple la autorización de datos); creado por el
//         personal interno, la autorización firmada se sube justo después
//         (ver /api/publico/propietario-nuevo y esAutorizacionDatos).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion, obtenerSesion } from '@/lib/auth';
import { sanearTextoBusqueda } from '@/lib/seguridad';
import { obtenerAlcance, leerFiltroRegional, traerTodas, sinOperacionEnFiltro } from '@/lib/alcance';
import { checklistPropietarios, resumirChecklist } from '@/lib/documentos';
import {
  primerError, validarCedula, validarNombre, validarTelefono, validarCorreo, validarCiudad, validarFechaExpedicion,
} from '@/lib/validaciones';
import { ciudadOficial } from '@/lib/ciudades';
import { limitarPorIp } from '@/lib/limiteIntentos';
import { ocultarAntecedentes } from '@/lib/antecedentes';
import { registrarConsentimiento, vincularConsentimiento } from '@/lib/consentimientos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  // El listado/búsqueda de propietarios sigue requiriendo sesión (panel admin)
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const { searchParams } = new URL(request.url);
  if (searchParams.get('lista') === '1') return listarPropietarios(sesion.perfil, searchParams);

  const buscar = sanearTextoBusqueda(searchParams.get('buscar'));

  let query = supabaseAdmin
    .from('propietarios')
    .select('id, numero_documento, nombre_completo, contacto, correo, estado_validacion')
    .order('nombre_completo')
    .limit(20);

  if (buscar) {
    query = query.or(`numero_documento.ilike.%${buscar}%,nombre_completo.ilike.%${buscar}%`);
  }

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(ocultarAntecedentes({ propietarios: data }, sesion.perfil));
}

/**
 * Maestra de propietarios. El propietario no tiene operación propia: la
 * toma de sus vehículos activos. Los que no tienen vehículo activo los ven
 * todos los roles (con filtro de regional, solo los de esas ciudades; con
 * filtro de operación, no salen).
 */
async function listarPropietarios(perfil, searchParams) {
  try {
    const filtro = leerFiltroRegional(searchParams);
    const alcance = await obtenerAlcance(perfil, filtro);
    const ids = new Set(alcance.ids);

    const todos = await traerTodas(() =>
      supabaseAdmin
        .from('propietarios')
        .select(
          'id, numero_documento, nombre_completo, contacto, correo, ciudad_residencia, codigo_sap, estado_validacion, ' +
            'validiti_resultado, validiti_en, creado_en, ' +
            'vehiculos(id, placa, activo, negocio_id, estado_validacion, negocios(nombre, ciudad, area))'
        )
        .order('nombre_completo')
        .order('id')
    );

    const propietarios = todos
      .map((p) => ({ ...p, vehiculos: (p.vehiculos || []).filter((v) => v.activo !== false) }))
      .filter((p) => {
        const conOperacion = p.vehiculos.filter((v) => v.negocio_id);
        if (conOperacion.length === 0) return sinOperacionEnFiltro(filtro, [p.ciudad_residencia]);
        return !alcance.restringido || conOperacion.some((v) => ids.has(v.negocio_id));
      });

    if (propietarios.length > 0) {
      const checklists = await checklistPropietarios(propietarios, { soloObligatorios: true });
      propietarios.forEach((p) => (p.resumen_documentos = resumirChecklist(checklists.get(p.id) || [])));
    }

    return NextResponse.json(ocultarAntecedentes({ propietarios }, perfil));
  } catch (err) {
    console.error('Error listando propietarios:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/** Texto libre acotado (sin caracteres de control ni < >). */
function textoCorto(valor, maximo) {
  if (!valor) return null;
  return String(valor).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, maximo) || null;
}

export async function POST(request) {
  // Sin sesión = registro público (/registro): límite por IP y la persona
  // debe aceptar ANTES la autorización de tratamiento de datos.
  const sesion = await obtenerSesion(request);
  const esPublico = !sesion;
  if (esPublico) {
    const bloqueo = await limitarPorIp(request, 'registro-propietario', 15, 15);
    if (bloqueo) return bloqueo;
  }

  try {
    const body = await request.json();

    const errorValidacion = primerError(
      validarCedula(String(body.numero_documento ?? '').trim(), 'La cédula del propietario'),
      validarNombre(body.nombre_completo, 'El nombre del propietario'),
      body.contacto ? validarTelefono(String(body.contacto).trim(), 'El teléfono del propietario') : '',
      validarCorreo(body.correo),
      body.ciudad_residencia ? validarCiudad(body.ciudad_residencia) : '',
      body.fecha_expedicion_documento ? validarFechaExpedicion(body.fecha_expedicion_documento) : ''
    );
    if (errorValidacion) return NextResponse.json({ error: errorValidacion }, { status: 400 });
    // Siempre el nombre oficial de la lista ("medellin" -> "Medellín")
    if (body.ciudad_residencia) body.ciudad_residencia = ciudadOficial(body.ciudad_residencia);

    const docLimpio = body.numero_documento.toString().trim();

    // Registro público: primero la autorización (queda la prueba en consentimientos)
    let consentimientoId = null;
    if (esPublico) {
      const r = await registrarConsentimiento(request, body.consentimiento, {
        numero_documento: docLimpio,
        nombre_completo: body.nombre_completo,
        calidad: 'propietario',
        requiereDeclaracion: body.consentimiento?.con_terceros === true,
      });
      if (r.error) return NextResponse.json({ error: r.error }, { status: 400 });
      consentimientoId = r.id;
    }

    // 1. Si ya existe un propietario con esa cédula/NIT, lo devolvemos
    const { data: existente } = await supabaseAdmin
      .from('propietarios')
      .select('*')
      .eq('numero_documento', docLimpio)
      .maybeSingle();

    if (existente) {
      // Completamos lo que le faltaba (ciudad de residencia, expedición de la cédula)
      const completar = {};
      if (!existente.ciudad_residencia && body.ciudad_residencia) completar.ciudad_residencia = body.ciudad_residencia.trim();
      if (!existente.fecha_expedicion_documento && body.fecha_expedicion_documento) {
        completar.fecha_expedicion_documento = body.fecha_expedicion_documento;
      }
      if (Object.keys(completar).length > 0) {
        await supabaseAdmin.from('propietarios').update(completar).eq('id', existente.id);
        Object.assign(existente, completar);
      }
      // Sin sesión (registro público) solo se devuelve el id: con conocer una
      // cédula no se puede leer la ficha de otra persona (banco, Validiti...).
      if (esPublico) {
        await vincularConsentimiento(consentimientoId, existente.id);
        return NextResponse.json({ propietario: { id: existente.id } }, { status: 200 });
      }
      return NextResponse.json(ocultarAntecedentes({ propietario: existente }, sesion.perfil), { status: 200 });
    }

    // 2. Si es nuevo, lo creamos (la fecha de expedición es obligatoria)
    if (!body.fecha_expedicion_documento) {
      return NextResponse.json({ error: 'Falta la fecha de expedición de la cédula del propietario.' }, { status: 400 });
    }
    const { data, error } = await supabaseAdmin
      .from('propietarios')
      .insert({
        numero_documento: docLimpio,
        nombre_completo: body.nombre_completo.trim(),
        fecha_expedicion_documento: body.fecha_expedicion_documento,
        contacto: body.contacto?.toString().trim() || null,
        correo: body.correo?.trim() || null,
        direccion: textoCorto(body.direccion, 150),
        departamento: textoCorto(body.departamento, 60),
        municipio: textoCorto(body.municipio, 60),
        ciudad_residencia: body.ciudad_residencia?.trim() || null,
        // Datos bancarios: solo los registra el personal interno
        banco: esPublico ? null : body.banco || null,
        tipo_cuenta: esPublico ? null : body.tipo_cuenta || null,
        numero_cuenta: esPublico ? null : body.numero_cuenta || null,
        estado_validacion: 'pendiente',
      })
      .select()
      .single();

    if (error) {
      console.error('Error insertando propietario:', error);
      return NextResponse.json({ error: 'No se pudo registrar el propietario. Intenta de nuevo.' }, { status: 500 });
    }

    if (esPublico) {
      await vincularConsentimiento(consentimientoId, data.id);
      return NextResponse.json({ propietario: { id: data.id } }, { status: 201 });
    }
    return NextResponse.json({ propietario: data }, { status: 201 });
  } catch (err) {
    console.error('Error general en POST /api/propietarios:', err);
    return NextResponse.json({ error: 'No se pudo registrar el propietario. Intenta de nuevo.' }, { status: 500 });
  }
}
