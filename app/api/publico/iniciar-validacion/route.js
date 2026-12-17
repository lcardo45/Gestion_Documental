// ============================================================
// API: /api/publico/iniciar-validacion   (público, último paso de /registro)
// POST { vehiculo_id, pase_carga } -> consulta Validiti (antecedentes)
//
// Ley 1581: los antecedentes son datos sensibles y solo se consultan con
// la autorización del titular. Por eso, en el registro público, Validiti
// corre AL FINAL y solo si ya están:
//   - el consentimiento del propietario (aceptado en el formulario), y
//   - la autorización firmada del conductor, si es otra persona.
// Si falta algo, el vehículo queda en la etapa 1 y el equipo de la
// operación lanza la consulta cuando la autorización esté cargada.
// Solo corre una vez por vehículo.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { paseIncluye } from '@/lib/paseCarga';
import { limitarPorIp } from '@/lib/limiteIntentos';
import { tieneConsentimientoReciente } from '@/lib/consentimientos';
import { validarRegistroInicial } from '@/lib/validiti';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NOMBRE_AUTORIZACION = 'Autorización tratamiento de datos firmada';

async function tieneAutorizacionFirmada(conductorId) {
  const { data: tipo } = await supabaseAdmin
    .from('tipos_documento')
    .select('id')
    .eq('nombre', NOMBRE_AUTORIZACION)
    .eq('aplica_a', 'conductor')
    .maybeSingle();
  if (!tipo) return false;
  const { count } = await supabaseAdmin
    .from('documentos')
    .select('id', { count: 'exact', head: true })
    .eq('conductor_id', conductorId)
    .eq('tipo_documento_id', tipo.id)
    .neq('estado', 'rechazado');
  return (count || 0) > 0;
}

export async function POST(request) {
  const bloqueo = await limitarPorIp(request, 'iniciar-validacion', 10, 15);
  if (bloqueo) return bloqueo;

  try {
    const body = await request.json().catch(() => ({}));
    const vehiculoId = String(body.vehiculo_id || '');
    if (!paseIncluye(body.pase_carga, vehiculoId)) {
      return NextResponse.json({ error: 'No autorizado.' }, { status: 403 });
    }

    const { data: vehiculo } = await supabaseAdmin
      .from('vehiculos')
      .select('*, propietarios(numero_documento), conductores!conductor_id(numero_documento)')
      .eq('id', vehiculoId)
      .maybeSingle();
    if (!vehiculo) return NextResponse.json({ error: 'Vehículo no encontrado.' }, { status: 404 });

    // Una sola vez: si ya se consultó (o el personal ya lo movió), no se repite
    if (vehiculo.validiti_en || vehiculo.estado_validacion !== 'pendiente') {
      return NextResponse.json({ ok: true, iniciada: false, motivo: 'ya_consultado' });
    }

    if (!(await tieneConsentimientoReciente(vehiculo.propietarios?.numero_documento))) {
      return NextResponse.json({ ok: true, iniciada: false, motivo: 'sin_autorizacion_propietario' });
    }
    const mismaPersona = vehiculo.propietarios?.numero_documento === vehiculo.conductores?.numero_documento;
    if (vehiculo.conductor_id && !mismaPersona && !(await tieneAutorizacionFirmada(vehiculo.conductor_id))) {
      return NextResponse.json({ ok: true, iniciada: false, motivo: 'sin_autorizacion_conductor' });
    }

    const { propietarios: _p, conductores: _c, ...fila } = vehiculo;
    void _p;
    void _c;
    const etapa = await validarRegistroInicial(fila, 'Registro público');
    return NextResponse.json({ ok: true, iniciada: true, etapa: etapa || vehiculo.estado_validacion });
  } catch (err) {
    console.error('Error en POST /api/publico/iniciar-validacion:', err);
    // El registro ya quedó guardado: el equipo puede lanzar Validiti después
    return NextResponse.json({ ok: true, iniciada: false, motivo: 'error' });
  }
}
