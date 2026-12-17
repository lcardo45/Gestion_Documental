// ============================================================
// API: /api/plantillas — Maestra de plantillas (ver lib/plantillas.js)
//
// GET  (público)  -> { plantillas: [...] } sin la ruta interna del archivo
//                    (sin sesión no salen las "solo_internos")
// POST (admin)    -> subir una plantilla nueva o reemplazar el archivo:
//   { paso: 'preparar', nombre }                       -> { ruta, url_subida, proveedor }
//     (subida directa al almacenamiento: lib/almacenamiento, lib/subirDocumento.js)
//   { paso: 'confirmar', ruta, archivo, nombre, descripcion?,
//     tipo_documento_id?, id? }                        -> { plantilla }
//   Con `id` reemplaza el archivo de esa plantilla (y borra el anterior).
// ============================================================
import { randomUUID } from 'crypto';
import { requerirSesion, obtenerSesion } from '@/lib/auth';
import { nombreArchivoSeguro } from '@/lib/documentos';
import {
  leerPlantillas, guardarPlantillas, plantillaPublica, archivoExiste, borrarArchivo, rutaDePlantillas, CARPETA_PLANTILLAS,
} from '@/lib/plantillas';
import { prepararSubidaDirecta } from '@/lib/almacenamiento';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const conSesion = Boolean(await obtenerSesion(request).catch(() => null));
    const lista = (await leerPlantillas()).filter((p) => conSesion || !p.solo_internos);
    const ordenadas = [...lista].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
    return NextResponse.json({ plantillas: ordenadas.map(plantillaPublica) });
  } catch (err) {
    console.error('Error en GET /api/plantillas:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { error: errorSesion, sesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;

  try {
    const body = await request.json().catch(() => ({}));

    if (body.paso === 'preparar') {
      const ruta = `${CARPETA_PLANTILLAS}/${Date.now()}_${nombreArchivoSeguro(body.nombre)}`;
      return NextResponse.json(await prepararSubidaDirecta(ruta));
    }

    if (body.paso === 'confirmar') {
      const ruta = String(body.ruta || '');
      if (!rutaDePlantillas(ruta)) {
        return NextResponse.json({ error: 'Ruta inválida.' }, { status: 400 });
      }
      const enStorage = await archivoExiste(ruta);
      if (!enStorage) return NextResponse.json({ error: 'El archivo no terminó de subir. Intenta de nuevo.' }, { status: 400 });

      const quien = sesion.perfil.nombre_completo || sesion.perfil.correo;
      const lista = await leerPlantillas();
      const ahora = new Date().toISOString();
      const archivo = String(body.archivo || ruta.split('/').pop()).slice(0, 200);
      const tamano = enStorage.tamano ?? null;
      let plantilla;

      if (body.id) {
        plantilla = lista.find((p) => p.id === body.id);
        if (!plantilla) return NextResponse.json({ error: 'Plantilla no encontrada.' }, { status: 404 });
        const anterior = plantilla.ruta;
        Object.assign(plantilla, { ruta, archivo, tamano, subido_por: quien, subido_en: ahora });
        await guardarPlantillas(lista, quien);
        if (anterior && anterior !== ruta) await borrarArchivo(anterior);
      } else {
        const nombre = String(body.nombre || '').trim();
        if (!nombre) return NextResponse.json({ error: 'Escribe el nombre de la plantilla.' }, { status: 400 });
        plantilla = {
          id: randomUUID(),
          clave: null,
          nombre: nombre.slice(0, 120),
          descripcion: String(body.descripcion || '').trim().slice(0, 300) || null,
          tipo_documento_id: body.tipo_documento_id || null,
          solo_internos: Boolean(body.solo_internos),
          ruta,
          archivo,
          tamano,
          subido_por: quien,
          subido_en: ahora,
        };
        lista.push(plantilla);
        await guardarPlantillas(lista, quien);
      }
      return NextResponse.json({ plantilla: plantillaPublica(plantilla) });
    }

    return NextResponse.json({ error: 'Paso inválido.' }, { status: 400 });
  } catch (err) {
    console.error('Error en POST /api/plantillas:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
