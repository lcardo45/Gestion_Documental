// ============================================================
// API: /api/control-operaciones/[id]/hoja-de-vida
// GET -> todo el registro de un vehículo, tipo "hoja de vida":
//   vehiculo, propietario, conductor, auxiliar y remolque, y los
//   documentos POR SECCIÓN (vehículo / propietario / conductor / auxiliar),
//   cada una con su checklist, su resumen y si el usuario puede aprobar.
//   Perfil SST: lo ve en SOLO LECTURA (solo_lectura: true, nadie aprueba).
//   Pago a tercero: tercero_autorizado y la sección "tercero" son los del
//   tercero de ESTE vehículo (vehiculos.tercero_autorizado_id).
//   Si el conductor es el mismo propietario (misma cédula), sus documentos
//   compartidos salen del propietario (cubierto_por_propietario) y no se
//   piden de nuevo.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { ROLES_DASHBOARD, esSoloDashboard } from '@/lib/roles';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import {
  checklistVehiculos, checklistPropietarios, checklistConductores, resumirChecklist,
} from '@/lib/documentos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';


export async function GET(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request, ROLES_DASHBOARD);
  if (errorSesion) return errorSesion;

  try {
    const enAlcance = await traerEnAlcance(sesion.perfil, 'vehiculo', params.id);
    if (enAlcance === null) return NextResponse.json({ error: 'Vehículo no encontrado.' }, { status: 404 });
    if (enAlcance === false) return NextResponse.json({ error: 'Este vehículo no pertenece a tu operación.' }, { status: 403 });

    const { data: vehiculo, error } = await supabaseAdmin
      .from('vehiculos')
      .select(`
        *,
        propietarios(*),
        conductores!conductor_id(*),
        auxiliar:conductores!auxiliar_id(*),
        negocios(id, nombre, ciudad, area),
        remolques(id, placa, tipo, numero_ejes)
      `)
      .eq('id', params.id)
      .single();
    if (error) throw error;

    const { propietarios: propietario, conductores: conductor, auxiliar, ...datosVehiculo } = vehiculo;
    const personas = [conductor, auxiliar].filter(Boolean);
    const esAdmin = sesion.perfil.rol === 'admin';
    const soloLectura = esSoloDashboard(sesion.perfil.rol);

    const [checkVeh, checkProp, checkPersonas] = await Promise.all([
      checklistVehiculos([vehiculo], { roles: ['vehiculo'] }),
      propietario ? checklistPropietarios([propietario]) : new Map(),
      personas.length ? checklistConductores(personas) : new Map(),
    ]);

    const seccion = (checklist, puedeAprobar) => ({
      checklist,
      resumen: resumirChecklist(checklist),
      puede_aprobar: puedeAprobar && !soloLectura,
    });

    let tercero = null;
    const secciones = {
      vehiculo: seccion(checkVeh.get(vehiculo.id) || [], vehiculo.estado_validacion === 'aprobado'),
    };
    if (propietario) {
      // Pago a un tercero (por vehículo): la carta, el formato de receptor y
      // los documentos del tercero de ESTE vehículo van en su propia pestaña
      // (también los aprueba un administrador). Los de otros terceros del
      // mismo propietario (otros vehículos) no se muestran aquí.
      const filasProp = checkProp.get(propietario.id) || [];
      secciones.propietario = seccion(filasProp.filter((f) => !f.tercero_autorizado_id), esAdmin);
      const filasTercero = vehiculo.tercero_autorizado_id
        ? filasProp.filter((f) => f.tercero_autorizado_id === vehiculo.tercero_autorizado_id)
        : [];
      if (filasTercero.length) secciones.tercero = seccion(filasTercero, esAdmin);
      tercero = filasTercero[0]?.tercero || null;
    }
    const mismaPersona = Boolean(conductor && propietario && conductor.numero_documento === propietario.numero_documento);
    if (conductor) {
      secciones.conductor = seccion(checkPersonas.get(conductor.id) || [], esAdmin);
      // Misma persona: los compartidos (ej. la cédula) se cuentan en la pestaña
      // Propietario (resumirChecklist ya los deja por fuera)
    }
    if (auxiliar) secciones.auxiliar = seccion(checkPersonas.get(auxiliar.id) || [], esAdmin);

    return NextResponse.json({
      vehiculo: datosVehiculo,
      propietario: propietario || null,
      conductor: conductor || null,
      auxiliar: auxiliar || null,
      // A quién se le paga este vehículo, si no es al propietario
      tercero_autorizado: tercero,
      conductor_es_propietario: mismaPersona,
      solo_lectura: soloLectura,
      secciones,
    });
  } catch (err) {
    console.error('Error en hoja de vida:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
