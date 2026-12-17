// ============================================================
// API: /api/validiti/pdf?entidad=vehiculo|conductor|propietario&id=
// GET -> descarga el PDF de la última consulta de Validiti (botón
//        "Hoja de vida"). Redirige a un enlace firmado de 5 minutos:
//        el de Validiti (V2, el PDF no se guarda en Supabase) o el del
//        bucket (consultas viejas de la V1). Si ese PDF viejo ya está en
//        SharePoint, pasa por el servidor (lib/almacenamiento).
//
// &grupo=1 (con entidad=vehiculo): hoja de vida del GRUPO. Validiti
// entrega un único PDF por grupo (vehículo + propietario + conductor) y
// lo devuelve en cada una de las tres consultas: se toma el más reciente
// de los tres. Es la "Hoja de vida" de la planilla del dashboard.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { traerEnAlcance } from '@/lib/alcanceEntidad';
import { enlacePdfValiditi } from '@/lib/validiti';
import { puedeVerAntecedentes } from '@/lib/antecedentes';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const NOMBRE = { vehiculo: (r) => r.placa, conductor: (r) => r.numero_documento, propietario: (r) => r.numero_documento };

/** El PDF más reciente entre el vehículo, su propietario y su conductor. */
async function pdfDelGrupo(vehiculo) {
  const candidatos = [{ ruta: vehiculo.validiti_pdf_ruta, en: vehiculo.validiti_en }];
  const [prop, cond] = await Promise.all([
    vehiculo.propietario_id
      ? supabaseAdmin.from('propietarios').select('validiti_pdf_ruta, validiti_en').eq('id', vehiculo.propietario_id).maybeSingle()
      : { data: null },
    vehiculo.conductor_id
      ? supabaseAdmin.from('conductores').select('validiti_pdf_ruta, validiti_en').eq('id', vehiculo.conductor_id).maybeSingle()
      : { data: null },
  ]);
  for (const r of [prop.data, cond.data]) if (r) candidatos.push({ ruta: r.validiti_pdf_ruta, en: r.validiti_en });
  return (
    candidatos.filter((c) => c.ruta).sort((a, b) => new Date(b.en || 0) - new Date(a.en || 0))[0]?.ruta || null
  );
}

export async function GET(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request);
  if (errorSesion) return errorSesion;
  // Antecedentes = datos sensibles: solo admin y Servicios ADM (lib/antecedentes.js)
  if (!puedeVerAntecedentes(sesion.perfil)) {
    return NextResponse.json({ error: 'La hoja de vida de antecedentes solo la ven administradores y Servicios ADM.' }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const entidad = searchParams.get('entidad');
    const id = searchParams.get('id');
    const grupo = searchParams.get('grupo') === '1' && entidad === 'vehiculo';
    if (!NOMBRE[entidad] || !id) return NextResponse.json({ error: 'Parámetros inválidos.' }, { status: 400 });

    const registro = await traerEnAlcance(sesion.perfil, entidad, id);
    if (registro === null) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
    if (registro === false) return NextResponse.json({ error: 'Este registro no pertenece a tu operación.' }, { status: 403 });

    const ruta = grupo ? await pdfDelGrupo(registro) : registro.validiti_pdf_ruta;
    if (!ruta) {
      return NextResponse.json({ error: 'Este registro aún no tiene hoja de vida de Validiti.' }, { status: 404 });
    }

    const { url, enGeneracion, respuesta } = await enlacePdfValiditi(ruta, `HV-Validiti-${grupo ? 'grupo' : entidad}-${NOMBRE[entidad](registro)}.pdf`);
    if (enGeneracion) {
      return NextResponse.json({ error: 'Validiti todavía está generando el PDF. Intenta de nuevo en un minuto.' }, { status: 409 });
    }
    if (respuesta) return respuesta;
    return NextResponse.redirect(url);
  } catch (err) {
    console.error('Error en GET /api/validiti/pdf:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
