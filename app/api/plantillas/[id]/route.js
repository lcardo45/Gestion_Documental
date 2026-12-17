// ============================================================
// API: /api/plantillas/[id]
// GET    (público) -> descarga (Supabase: enlace firmado de 5 minutos;
//                     SharePoint: el archivo pasa por el servidor)
// PATCH  (admin)   -> { nombre?, descripcion?, tipo_documento_id?, solo_internos? }
// DELETE (admin)   -> elimina la plantilla y su archivo. La de la
//                     autorización de datos (la usa el registro) no se
//                     elimina: solo se reemplaza.
// ============================================================
import { requerirSesion, obtenerSesion } from '@/lib/auth';
import { leerPlantillas, guardarPlantillas, plantillaPublica, descargaPlantilla, borrarArchivo, CLAVE_AUTORIZACION } from '@/lib/plantillas';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request, props) {
  const { id } = await props.params;
  try {
    const plantilla = (await leerPlantillas()).find((p) => p.id === id);
    if (!plantilla) {
      return new NextResponse('Esta plantilla ya no está disponible.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    if (plantilla.solo_internos && !(await obtenerSesion(request).catch(() => null))) {
      return new NextResponse('Esta plantilla es solo para el personal interno: inicia sesión para descargarla.', {
        status: 401,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    return await descargaPlantilla(plantilla);
  } catch (err) {
    console.error('Error descargando la plantilla:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(request, props) {
  const { id } = await props.params;
  const { error: errorSesion, sesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;

  try {
    const body = await request.json().catch(() => ({}));
    const lista = await leerPlantillas();
    const plantilla = lista.find((p) => p.id === id);
    if (!plantilla) return NextResponse.json({ error: 'Plantilla no encontrada.' }, { status: 404 });

    if ('nombre' in body) {
      const nombre = String(body.nombre || '').trim();
      if (!nombre) return NextResponse.json({ error: 'El nombre no puede quedar vacío.' }, { status: 400 });
      plantilla.nombre = nombre.slice(0, 120);
    }
    if ('descripcion' in body) plantilla.descripcion = String(body.descripcion || '').trim().slice(0, 300) || null;
    if ('tipo_documento_id' in body) plantilla.tipo_documento_id = body.tipo_documento_id || null;
    if ('solo_internos' in body) plantilla.solo_internos = Boolean(body.solo_internos);

    await guardarPlantillas(lista, sesion.perfil.nombre_completo || sesion.perfil.correo);
    return NextResponse.json({ plantilla: plantillaPublica(plantilla) });
  } catch (err) {
    console.error('Error en PATCH /api/plantillas/[id]:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(request, props) {
  const { id } = await props.params;
  const { error: errorSesion, sesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;

  try {
    const lista = await leerPlantillas();
    const plantilla = lista.find((p) => p.id === id);
    if (!plantilla) return NextResponse.json({ error: 'Plantilla no encontrada.' }, { status: 404 });
    if (plantilla.clave === CLAVE_AUTORIZACION) {
      return NextResponse.json(
        { error: 'La autorización de tratamiento de datos la usa el registro de propietarios: se puede reemplazar, no eliminar.' },
        { status: 400 }
      );
    }
    await guardarPlantillas(lista.filter((p) => p.id !== id), sesion.perfil.nombre_completo || sesion.perfil.correo);
    await borrarArchivo(plantilla.ruta);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Error en DELETE /api/plantillas/[id]:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
