// ============================================================
// API: /api/validiti/consultar
// POST { entidad: 'conductor'|'vehiculo', id }
//   Consulta de nuevo en Validiti solo ese conductor o vehículo (sin el
//   propietario). Se permite si nunca se ha consultado, si la última
//   falló, o si pasaron más de N días (configuracion.dias_reconsulta_validiti):
//   pensado para conductores / vehículos que trabajan de vez en cuando.
//   Si el registro está en la etapa 1, se mueve según el resultado.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { leerConfiguracion } from '@/lib/configuracion';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import { consultarEntidad, puedeReconsultar, aplicarEtapaValiditi } from '@/lib/validiti';
import { ocultarAntecedentes } from '@/lib/antecedentes';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;
  const perfil = sesion.perfil;

  try {
    const { entidad, id } = await request.json().catch(() => ({}));
    if (!['conductor', 'vehiculo'].includes(entidad) || !id) {
      return NextResponse.json({ error: 'Solo se puede consultar un conductor o un vehículo.' }, { status: 400 });
    }

    const registro = await traerEnAlcance(perfil, entidad, id);
    if (registro === null) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
    if (registro === false) return NextResponse.json({ error: 'Este registro no pertenece a tu operación.' }, { status: 403 });

    const { dias_reconsulta_validiti: dias } = await leerConfiguracion();
    if (!puedeReconsultar(registro, dias)) {
      const hace = Math.floor((Date.now() - new Date(registro.validiti_en).getTime()) / 86400000);
      return NextResponse.json(
        { error: `La última consulta fue hace ${hace} día(s). Se puede consultar de nuevo después de ${dias} días.` },
        { status: 400 }
      );
    }

    const quien = perfil.nombre_completo || perfil.correo;
    const resultado = await consultarEntidad(entidad, id, { vehiculoId: entidad === 'vehiculo' ? id : null, quien });

    // Registros en la etapa 1 que dependen de esta consulta
    if (entidad === 'vehiculo') {
      await aplicarEtapaValiditi(id);
    } else {
      const { data: vehiculos } = await supabaseAdmin
        .from('vehiculos')
        .select('id')
        .eq('conductor_id', id)
        .eq('estado_validacion', 'pendiente');
      for (const v of vehiculos || []) await aplicarEtapaValiditi(v.id);
    }

    return NextResponse.json(ocultarAntecedentes({ validiti: resultado }, sesion.perfil));
  } catch (err) {
    console.error('Error en POST /api/validiti/consultar:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
