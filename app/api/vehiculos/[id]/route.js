// ============================================================
// API: /api/vehiculos/[id]
// GET   -> trae el vehículo con propietario, conductor y negocio ya
//          resueltos (para la pantalla de detalle/reasignación).
// PATCH -> actualiza cualquier subconjunto de campos del vehículo.
//          Si el campo es conductor_id, auxiliar_id, propietario_id o negocio_id,
//          además de guardar el cambio, deja un registro en
//          `historial_asignaciones` con el valor anterior y el nuevo
//          (para poder responder "quién manejaba esto el mes pasado").
//          El remolque también es reasignable: si estaba enganchado a otro
//          vehículo, se suelta de ese (y queda en el historial de ambos).
//          Ficha (admin, coordinador y auxiliar, en su operación): tipo, marca, modelo, código SAP, volumen, capacidad de
//          carga y el kilometraje inicial (solo la primera vez; luego lo
//          alimentan los mantenimientos y Celuweb).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { traerEnAlcance, negarFueraDeAlcance } from '@/lib/alcanceEntidad';
import { obtenerAlcance } from '@/lib/alcance';
import { ambienteOficial } from '@/lib/ambientes';
import { TIPOS_VEHICULO, marcaCamPorCodigoSap } from '@/lib/vehiculos';
import { codigoSapPropietario } from '@/lib/cam';
import { ocultarAntecedentes } from '@/lib/antecedentes';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;
  const fuera = await negarFueraDeAlcance(sesion.perfil, 'vehiculo', params.id);
  if (fuera) return fuera;

  const { data, error } = await supabaseAdmin
    .from('vehiculos')
    .select(`
      *,
      propietarios(id, numero_documento, nombre_completo, contacto, correo),
      conductores!conductor_id(id, numero_documento, nombre_completo, telefono),
      auxiliar:conductores!auxiliar_id(id, numero_documento, nombre_completo, telefono),
      negocios(id, nombre, ciudad),
      remolques(id, placa, tipo, numero_ejes)
    `)
    .eq('id', params.id)
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(ocultarAntecedentes({ vehiculo: data }, sesion.perfil));
}

// Campos que, al cambiar, generan una entrada en el historial de asignaciones
const CAMPOS_REASIGNABLES = {
  conductor_id: { campo: 'conductor', tabla: 'conductores', etiqueta: 'nombre_completo' },
  auxiliar_id: { campo: 'auxiliar', tabla: 'conductores', etiqueta: 'nombre_completo' },
  propietario_id: { campo: 'propietario', tabla: 'propietarios', etiqueta: 'nombre_completo' },
  negocio_id: { campo: 'negocio', tabla: 'negocios', etiqueta: 'nombre' },
  remolque_id: { campo: 'remolque', tabla: 'remolques', etiqueta: 'placa' },
};

// Ficha del vehículo (la modifican admin, coordinador y auxiliar)
const CAMPOS_FICHA = ['tipo_vehiculo', 'marca', 'modelo', 'codigo_sap', 'volumen_m3', 'capacidad_carga_kg', 'kilometraje_actual'];
const NUMERICOS_FICHA = ['volumen_m3', 'capacidad_carga_kg', 'kilometraje_actual'];

// Lo único que se puede cambiar por esta ruta. Etapas, Spot, CAM, etc.
// van por /api/control-operaciones/[id], que valida rol y flujo.
const CAMPOS_EDITABLES = [...Object.keys(CAMPOS_REASIGNABLES), 'ambiente', ...CAMPOS_FICHA];

export async function PATCH(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;

  const body = await request.json();
  const quien = sesion.perfil?.nombre_completo || sesion.perfil?.correo || 'usuario';
  const vehiculoId = params.id;

  // Solo vehículos de la operación del usuario (admin ve todos)
  const enAlcance = await traerEnAlcance(sesion.perfil, 'vehiculo', vehiculoId);
  if (enAlcance === null) return NextResponse.json({ error: 'Vehículo no encontrado.' }, { status: 404 });
  if (enAlcance === false) return NextResponse.json({ error: 'Este vehículo no pertenece a tu operación.' }, { status: 403 });

  // 1) Traemos el vehículo actual, para saber los valores "anteriores"
  //    antes de sobreescribirlos (y poder resolver sus nombres legibles)
  const { data: vehiculoActual, error: errorActual } = await supabaseAdmin
    .from('vehiculos')
    .select('id, placa, tipo_vehiculo, conductor_id, auxiliar_id, propietario_id, negocio_id, remolque_id, kilometraje_actual, kilometraje_fuente, codigo_sap, creado_cam')
    .eq('id', vehiculoId)
    .single();

  if (errorActual) return NextResponse.json({ error: errorActual.message }, { status: 500 });

  // Cambio de operación: solo a una de las suyas (un auxiliar no puede
  // pasar el vehículo a otra operación ni dejarlo sin operación)
  if (
    sesion.perfil.rol !== 'admin' &&
    body.negocio_id !== undefined &&
    (body.negocio_id || null) !== (vehiculoActual.negocio_id || null)
  ) {
    const { ids: misNegocios } = await obtenerAlcance(sesion.perfil);
    if (!body.negocio_id || !misNegocios.includes(body.negocio_id)) {
      return NextResponse.json({ error: 'Solo puedes asignar el vehículo a una operación que tengas asignada.' }, { status: 403 });
    }
  }

  // Conductor y auxiliar están en la misma tabla: cada campo exige su tipo
  for (const [campoId, tipoEsperado] of [['conductor_id', 'conductor'], ['auxiliar_id', 'auxiliar']]) {
    if (!body[campoId]) continue;
    const { data: persona } = await supabaseAdmin.from('conductores').select('tipo, activo').eq('id', body[campoId]).maybeSingle();
    if (!persona) return NextResponse.json({ error: `El ${tipoEsperado} seleccionado no existe.` }, { status: 400 });
    if ((persona.tipo || 'conductor') !== tipoEsperado) {
      return NextResponse.json(
        { error: tipoEsperado === 'conductor' ? 'Esa persona es auxiliar: primero pásala a conductor en el módulo Auxiliares.' : 'Esa persona es conductor, no auxiliar.' },
        { status: 400 }
      );
    }
  }

  // Ficha: valida números y tipo; el kilometraje solo se pone a mano la
  // primera vez (después lo alimentan los mantenimientos y Celuweb)
  for (const campo of NUMERICOS_FICHA) {
    if (!(campo in body) || body[campo] === '' || body[campo] === null) continue;
    const n = Number(body[campo]);
    if (!Number.isFinite(n) || n < 0) return NextResponse.json({ error: `Valor inválido en ${campo}.` }, { status: 400 });
    body[campo] = campo === 'kilometraje_actual' ? Math.round(n) : n;
  }
  // Un tipo antiguo (ej. "Sin definir") se puede dejar igual; uno nuevo debe ser de la lista
  if ('tipo_vehiculo' in body && body.tipo_vehiculo === vehiculoActual.tipo_vehiculo) delete body.tipo_vehiculo;
  if ('tipo_vehiculo' in body && !TIPOS_VEHICULO.includes(body.tipo_vehiculo)) {
    return NextResponse.json({ error: 'Tipo de vehículo inválido.' }, { status: 400 });
  }
  let lecturaKm = null;
  if ('kilometraje_actual' in body) {
    const nuevoKm = body.kilometraje_actual || 0;
    if (nuevoKm === (vehiculoActual.kilometraje_actual || 0)) {
      delete body.kilometraje_actual;
    } else if (['mantenimiento', 'celuweb'].includes(vehiculoActual.kilometraje_fuente)) {
      // Mientras sea manual (o venga de la planilla) el admin lo puede corregir
      return NextResponse.json(
        { error: 'El kilometraje ya lo alimentan los mantenimientos y Celuweb: regístralo como mantenimiento.' },
        { status: 400 }
      );
    } else {
      lecturaKm = { kilometraje_anterior: vehiculoActual.kilometraje_actual || 0, kilometraje: nuevoKm };
    }
  }

  // Remolque: debe existir y, si estaba en otro vehículo, se suelta de ese
  let remolqueOtroVehiculo = null;
  if (body.remolque_id && body.remolque_id !== vehiculoActual.remolque_id) {
    const { data: remolque } = await supabaseAdmin.from('remolques').select('id, placa, activo').eq('id', body.remolque_id).maybeSingle();
    if (!remolque || remolque.activo === false) return NextResponse.json({ error: 'El remolque no existe.' }, { status: 400 });
    const { data: otro } = await supabaseAdmin
      .from('vehiculos')
      .select('id, placa')
      .eq('remolque_id', body.remolque_id)
      .neq('id', vehiculoId)
      .maybeSingle();
    if (otro) remolqueOtroVehiculo = { ...otro, remolque };
  }

  // 2) Armamos las entradas de historial ANTES de actualizar, resolviendo
  //    los nombres legibles de los valores viejo y nuevo (si aplica)
  const entradasHistorial = [];
  for (const [campoId, config] of Object.entries(CAMPOS_REASIGNABLES)) {
    if (!(campoId in body)) continue; // este campo no se está tocando en este PATCH
    const valorAnteriorId = vehiculoActual[campoId];
    const valorNuevoId = body[campoId] || null;
    if (valorAnteriorId === valorNuevoId) continue; // no hubo cambio real

    const [textoAnterior, textoNuevo] = await Promise.all([
      resolverNombre(config.tabla, config.etiqueta, valorAnteriorId),
      resolverNombre(config.tabla, config.etiqueta, valorNuevoId),
    ]);

    entradasHistorial.push({
      vehiculo_id: vehiculoId,
      campo: config.campo,
      valor_anterior_id: valorAnteriorId,
      valor_nuevo_id: valorNuevoId,
      valor_anterior_texto: textoAnterior,
      valor_nuevo_texto: textoNuevo,
      motivo: body.motivo_reasignacion || null,
    });
  }

  // 3) Actualizamos el vehículo SOLO con los campos permitidos. Antes se
  //    guardaba el body completo: cualquiera con sesión podía cambiar,
  //    por ejemplo, estado_validacion y saltarse Control de operaciones.
  const camposActualizables = {};
  for (const campo of CAMPOS_EDITABLES) {
    if (campo in body) camposActualizables[campo] = body[campo] === 0 ? 0 : body[campo] || null;
  }
  if (lecturaKm) {
    camposActualizables.kilometraje_actual = lecturaKm.kilometraje;
    camposActualizables.kilometraje_fuente = 'manual';
    camposActualizables.kilometraje_actualizado_en = new Date().toISOString();
  }
  // Código SAP del vehículo: opcional e informativo (no marca el CAM)
  if ('codigo_sap' in camposActualizables) {
    camposActualizables.codigo_sap = String(camposActualizables.codigo_sap ?? '').trim() || null;
  }
  // "Creado en el CAM" sale del código SAP del PROPIETARIO: si cambia de
  // propietario, se recalcula con el código del nuevo (lib/cam.js)
  if ('propietario_id' in body && (body.propietario_id || null) !== (vehiculoActual.propietario_id || null)) {
    const codigo = await codigoSapPropietario(body.propietario_id || null);
    Object.assign(camposActualizables, marcaCamPorCodigoSap(vehiculoActual, codigo, quien));
  }
  if ('ambiente' in camposActualizables && camposActualizables.ambiente) {
    const ambiente = ambienteOficial(camposActualizables.ambiente);
    if (!ambiente) return NextResponse.json({ error: 'Ambiente inválido: Seco, Refrigerado o Congelado.' }, { status: 400 });
    camposActualizables.ambiente = ambiente;
  }
  if (Object.keys(camposActualizables).length === 0) {
    return NextResponse.json({ error: 'No hay campos para actualizar.' }, { status: 400 });
  }
  if (remolqueOtroVehiculo) {
    const { error: errorSoltar } = await supabaseAdmin
      .from('vehiculos')
      .update({ remolque_id: null })
      .eq('id', remolqueOtroVehiculo.id);
    if (errorSoltar) return NextResponse.json({ error: errorSoltar.message }, { status: 500 });
    entradasHistorial.push({
      vehiculo_id: remolqueOtroVehiculo.id,
      campo: 'remolque',
      valor_anterior_id: remolqueOtroVehiculo.remolque.id,
      valor_nuevo_id: null,
      valor_anterior_texto: remolqueOtroVehiculo.remolque.placa,
      valor_nuevo_texto: null,
      motivo: `Pasó al vehículo ${vehiculoActual.placa}`,
    });
  }

  const { data: vehiculoActualizado, error: errorUpdate } = await supabaseAdmin
    .from('vehiculos')
    .update(camposActualizables)
    .eq('id', vehiculoId)
    .select()
    .single();

  if (errorUpdate) return NextResponse.json({ error: errorUpdate.message }, { status: 500 });

  // 4) Guardamos el historial (después de confirmar que el update sí funcionó)
  if (entradasHistorial.length > 0) {
    await supabaseAdmin.from('historial_asignaciones').insert(entradasHistorial);
  }
  if (lecturaKm) {
    await supabaseAdmin.from('lecturas_kilometraje').insert({ vehiculo_id: vehiculoId, ...lecturaKm, fuente: 'manual', registrado_por: quien });
  }

  return NextResponse.json(ocultarAntecedentes({ vehiculo: vehiculoActualizado }, sesion.perfil));
}

async function resolverNombre(tabla, columnaEtiqueta, id) {
  if (!id) return null;
  const { data } = await supabaseAdmin.from(tabla).select(columnaEtiqueta).eq('id', id).maybeSingle();
  return data?.[columnaEtiqueta] || null;
}
