// ============================================================
// API: /api/plantillas/autorizacion-datos   (público)
// Plantilla de "Autorización de tratamiento de datos" que el propietario
// descarga, firma y sube al registrarse. Ahora vive en la maestra de
// plantillas (/plantillas, clave "autorizacion_datos"); esta ruta se
// conserva porque la usan el registro y las fichas.
//
// GET        -> descarga la plantilla (Supabase: enlace firmado de 5
//               minutos; SharePoint: pasa por el servidor)
// GET ?info=1 -> { configurada, nombre, subido_por, subido_en }
// ============================================================
import { leerPlantillas, descargaPlantilla, CLAVE_AUTORIZACION } from '@/lib/plantillas';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const plantilla = (await leerPlantillas()).find((p) => p.clave === CLAVE_AUTORIZACION) || null;

    if (new URL(request.url).searchParams.get('info') === '1') {
      return NextResponse.json({
        configurada: Boolean(plantilla),
        nombre: plantilla?.archivo || null,
        subido_por: plantilla?.subido_por || null,
        subido_en: plantilla?.subido_en || null,
      });
    }

    if (!plantilla) {
      return new NextResponse(
        'La plantilla de autorización de tratamiento de datos aún no está disponible. Comunícate con la operación.',
        { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
      );
    }
    return await descargaPlantilla(plantilla);
  } catch (err) {
    console.error('Error en GET /api/plantillas/autorizacion-datos:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
