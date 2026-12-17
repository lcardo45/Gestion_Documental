// ============================================================
// API: /api/vehiculos
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion, obtenerSesion } from '@/lib/auth';
import { obtenerAlcance, aplicarAlcance, leerFiltroRegional, traerTodas, hayFiltroRegional, sinOperacionEnFiltro } from '@/lib/alcance';
import { checklistVehiculos, resumirChecklist, listarVencidos } from '@/lib/documentos';
import { validarPlaca } from '@/lib/validaciones';
import { ambienteOficial } from '@/lib/ambientes';
import { validarRegistroInicial } from '@/lib/validiti';
import { crearPaseCarga } from '@/lib/paseCarga';
import { limitarPorIp } from '@/lib/limiteIntentos';
import { ocultarAntecedentes } from '@/lib/antecedentes';
import { tieneConsentimientoReciente } from '@/lib/consentimientos';
import { TIPOS_VEHICULO } from '@/lib/vehiculos';
import { codigoSapPropietario } from '@/lib/cam';

const TIPOS_SERVICIO = ['Carga', 'Pasajeros', 'Mixto'];
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// GET -> lista vehículos visibles para el usuario.
//   Alcance por rol: admin todo; coordinador y auxiliar, sus negocios asignados.
//   Filtros: ?placa= &negocio_id= &tipo_vehiculo= &estado_validacion=
//            ?ciudad=A&ciudad=B &operacion=Comercial Nutresa  (regional / operación, múltiples)
//            ?ocultos=1                  (solo los de Spot; admin/coordinador)
//            ?con_documentos=1           (agrega resumen_documentos: contador de
//                                          pendientes, solo para los "aprobado";
//                                          con ?ocultos=1 agrega `vencidos` de Spot)
//            ?incluir_sin_negocio=1      (Control de operaciones: también los
//                                          registros nuevos que aún no tienen
//                                          operación; con filtro de regional se
//                                          cruzan por ciudad de residencia)
export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const perfil = sesion.perfil;
  const { searchParams } = new URL(request.url);
  const placa = searchParams.get('placa');
  const negocioId = searchParams.get('negocio_id');
  const tipoVehiculo = searchParams.get('tipo_vehiculo');
  const estadoValidacion = searchParams.get('estado_validacion');
  const verOcultos = searchParams.get('ocultos') === '1' && ['admin', 'coordinador'].includes(perfil.rol);
  const incluirSinNegocio = searchParams.get('incluir_sin_negocio') === '1';
  const conDocumentos = searchParams.get('con_documentos') === '1';

  try {
    const filtro = leerFiltroRegional(searchParams);
    const alcance = await obtenerAlcance(perfil, filtro);

    const vehiculos = await traerTodas(() => {
      let query = supabaseAdmin
        .from('vehiculos')
        .select(`
          *,
          conductores!conductor_id(id, nombre_completo, numero_documento, telefono, ciudad, validiti_resultado, validiti_detalle, validiti_en, validiti_pdf_ruta),
          auxiliar:conductores!auxiliar_id(id, nombre_completo, numero_documento),
          remolques(id, placa, tipo),
          propietarios(id, nombre_completo, numero_documento, contacto, ciudad_residencia, validiti_resultado, validiti_detalle, validiti_en, validiti_pdf_ruta),
          negocios(id, nombre, ciudad, area)
        `)
        .eq('activo', !verOcultos)
        .order('creado_en', { ascending: false })
        .order('id', { ascending: true });

      if (incluirSinNegocio && alcance.restringido) {
        const ids = alcance.ids.length ? alcance.ids.join(',') : '00000000-0000-0000-0000-000000000000';
        query = query.or(`negocio_id.is.null,negocio_id.in.(${ids})`);
      } else {
        query = aplicarAlcance(query, alcance);
      }

      if (placa) query = query.ilike('placa', `%${placa}%`);
      if (negocioId) query = query.eq('negocio_id', negocioId);
      if (tipoVehiculo) query = query.eq('tipo_vehiculo', tipoVehiculo);
      if (estadoValidacion === 'pendiente') {
        query = query.in('estado_validacion', ['pendiente', 'en_revision', 'revision_adm']);
      } else if (estadoValidacion) {
        query = query.eq('estado_validacion', estadoValidacion);
      }
      return query;
    });

    // Registros sin operación asignada: con filtro de regional, solo los de
    // esas ciudades de residencia (propietario o conductor); con filtro de
    // operación, ninguno
    const resultado = hayFiltroRegional(filtro)
      ? vehiculos.filter(
          (v) => v.negocio_id || sinOperacionEnFiltro(filtro, [v.propietarios?.ciudad_residencia, v.conductores?.ciudad])
        )
      : vehiculos;

    if (conDocumentos && verOcultos && resultado.length > 0) {
      // Spot: lo que se venció desde la última vez que trabajó
      const checklists = await checklistVehiculos(resultado, { incluirConductor: true });
      resultado.forEach((v) => (v.vencidos = listarVencidos(checklists.get(v.id) || [])));
    } else if (conDocumentos) {
      const aprobados = resultado.filter((v) => v.estado_validacion === 'aprobado');
      if (aprobados.length > 0) {
        const checklists = await checklistVehiculos(aprobados, { soloObligatorios: true });
        aprobados.forEach((v) => (v.resumen_documentos = resumirChecklist(checklists.get(v.id) || [])));
      }
    }

    return NextResponse.json(ocultarAntecedentes({ vehiculos: resultado }, sesion.perfil));
  } catch (err) {
    console.error('Error en GET /api/vehiculos:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  // Sin sesión = registro público (/registro):
  //   - límite por IP;
  //   - solo los campos del formulario (operación, GPS, etc. los pone el personal);
  //   - el propietario debe haber aceptado la autorización de datos (24 h);
  //   - Validiti NO corre aquí: corre al final, cuando ya están las
  //     autorizaciones firmadas (/api/publico/iniciar-validacion).
  const sesion = await obtenerSesion(request);
  const esPublico = !sesion;
  if (esPublico) {
    const bloqueo = await limitarPorIp(request, 'registro-vehiculo', 10, 15);
    if (bloqueo) return bloqueo;
  }
  try {
    const body = await request.json();
    if (esPublico) {
      // Solo valores de las listas del formulario y textos cortos
      if (!TIPOS_VEHICULO.includes(body.tipo_vehiculo) || !TIPOS_SERVICIO.includes(body.tipo_servicio)) {
        return NextResponse.json({ error: 'Tipo de vehículo o de servicio inválido.' }, { status: 400 });
      }
      for (const campo of ['marca', 'modelo']) {
        if (body[campo]) body[campo] = String(body[campo]).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
      }
      for (const campo of ['negocio_id', 'es_fijo', 'gps', 'satelital_autorizado', 'integracion_ceci', 'inscrito_rndc', 'tractor_sap', 'carroceria', 'peso_runt', 'anio']) {
        delete body[campo];
      }
    }

    // Personas del vehículo: deben existir y ser del tipo correcto
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const campo of ['propietario_id', 'conductor_id', 'auxiliar_id']) {
      if (body[campo] && !UUID.test(String(body[campo]))) {
        return NextResponse.json({ error: 'Datos de personas inválidos.' }, { status: 400 });
      }
    }
    for (const [campo, tipoEsperado] of [['conductor_id', 'conductor'], ['auxiliar_id', 'auxiliar']]) {
      if (!body[campo]) continue;
      const { data: persona } = await supabaseAdmin.from('conductores').select('tipo').eq('id', body[campo]).maybeSingle();
      if (!persona || (persona.tipo || 'conductor') !== tipoEsperado) {
        return NextResponse.json({ error: `El ${tipoEsperado} indicado no es válido.` }, { status: 400 });
      }
    }
    if (esPublico) {
      const { data: prop } = body.propietario_id
        ? await supabaseAdmin.from('propietarios').select('numero_documento').eq('id', body.propietario_id).maybeSingle()
        : { data: null };
      if (!prop || !(await tieneConsentimientoReciente(prop.numero_documento))) {
        return NextResponse.json(
          { error: 'Primero acepta la autorización de tratamiento de datos en el registro del propietario.' },
          { status: 400 }
        );
      }
    }

    const camposObligatorios = ['placa', 'tipo_vehiculo', 'tipo_servicio'];
    const faltantes = camposObligatorios.filter((campo) => !body[campo]);
    if (faltantes.length > 0) {
      return NextResponse.json(
        { error: `Faltan campos obligatorios: ${faltantes.join(', ')}` },
        { status: 400 }
      );
    }

    // Ambiente: de la lista cerrada (Seco / Refrigerado / Congelado)
    if (body.ambiente) {
      const ambiente = ambienteOficial(body.ambiente);
      if (!ambiente) return NextResponse.json({ error: 'Ambiente inválido: Seco, Refrigerado o Congelado.' }, { status: 400 });
      body.ambiente = ambiente;
    }

    const placaNormalizada = String(body.placa).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const errorPlaca = validarPlaca(placaNormalizada);
    if (errorPlaca) return NextResponse.json({ error: errorPlaca }, { status: 400 });

    const kilometraje = Number(body.kilometraje_actual) || 0;
    const anio = body.anio ? Number(body.anio) : null;
    if (!Number.isInteger(kilometraje) || kilometraje < 0 || kilometraje > 9999999) {
      return NextResponse.json({ error: 'El kilometraje debe ser un número entero válido.' }, { status: 400 });
    }
    if (anio !== null && (!Number.isInteger(anio) || anio < 1970 || anio > new Date().getFullYear() + 1)) {
      return NextResponse.json({ error: 'El año del vehículo no es válido.' }, { status: 400 });
    }

    // Placa repetida: NO se crea de nuevo (antes devolvía el existente
    // en silencio y parecía que se había registrado). Se avisa para que
    // lo actualicen en el módulo de Vehículos.
    const { data: existente } = await supabaseAdmin
      .from('vehiculos')
      .select('id, placa, activo')
      .eq('placa', placaNormalizada)
      .maybeSingle();

    if (existente) {
      const sesion = await obtenerSesion(request);
      return NextResponse.json(
        {
          error: `La placa ${placaNormalizada} ya está registrada. Actualiza sus datos en el módulo de Vehículos en vez de crearla de nuevo.`,
          placa_existente: true,
          // Solo el personal interno recibe a dónde ir
          ...(sesion ? { vehiculo_id: existente.id, url: `/admin/vehiculos?placa=${placaNormalizada}` } : {}),
        },
        { status: 409 }
      );
    }

    const codigoSapProp = await codigoSapPropietario(body.propietario_id || null);
    const { data, error } = await supabaseAdmin
      .from('vehiculos')
      .insert({
        placa: placaNormalizada,
        tipo_vehiculo: body.tipo_vehiculo,
        tipo_servicio: body.tipo_servicio,
        marca: body.marca || null,
        modelo: body.modelo || null,
        anio,
        propietario_id: body.propietario_id || null,
        conductor_id: body.conductor_id || null,
        auxiliar_id: body.auxiliar_id || null,
        negocio_id: body.negocio_id || null,
        es_fijo: body.es_fijo || false,
        gps: body.gps || false,
        satelital_autorizado: body.satelital_autorizado || false,
        integracion_ceci: body.integracion_ceci || false,
        inscrito_rndc: body.inscrito_rndc || false,
        tractor_sap: body.tractor_sap || null,
        ambiente: body.ambiente || null,
        carroceria: body.carroceria || null,
        peso_runt: body.peso_runt || null,
        kilometraje_actual: kilometraje,
        kilometraje_ultimo_mantenimiento: kilometraje,
        estado_validacion: 'pendiente',
        // Propietario que ya tiene código SAP = ya está creado en el CAM (lib/cam.js)
        ...(codigoSapProp ? { creado_cam: true, creado_cam_por: 'Automático (código SAP del propietario)', creado_cam_en: new Date().toISOString() } : {}),
      })
      .select()
      .single();

    if (error) {
      // Dos registros de la misma placa al mismo tiempo: la base lo frena
      if (error.code === '23505') {
        return NextResponse.json(
          { error: `La placa ${placaNormalizada} ya está registrada.`, placa_existente: true },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Pase para subir los documentos del registro sin sesión (lib/paseCarga.js)
    const pase_carga = crearPaseCarga([data.id, data.propietario_id, data.conductor_id, data.auxiliar_id]);

    // Registro público: Validiti espera a las autorizaciones firmadas
    if (esPublico) {
      return NextResponse.json(
        { vehiculo: { id: data.id, placa: data.placa, estado_validacion: data.estado_validacion }, pase_carga },
        { status: 201 }
      );
    }

    // Personal interno: consulta automática de antecedentes (vehículo +
    // propietario + conductor). Si Validiti falla o no está configurado,
    // el registro queda en la etapa 1.
    let etapa = data.estado_validacion;
    try {
      etapa = (await validarRegistroInicial(data, sesion.perfil?.nombre_completo || 'Registro interno')) || etapa;
    } catch (errValiditi) {
      console.error('Validiti en el registro inicial:', errValiditi);
    }

    return NextResponse.json(
      ocultarAntecedentes({ vehiculo: { ...data, estado_validacion: etapa }, pase_carga }, sesion.perfil),
      { status: 201 }
    );
  } catch (err) {
    console.error('Error general en POST /api/vehiculos:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
