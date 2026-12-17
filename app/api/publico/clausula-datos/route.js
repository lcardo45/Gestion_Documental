// ============================================================
// API: /api/publico/clausula-datos   (público, lo usa /registro)
// GET -> { texto, version }  texto de la autorización de tratamiento de
//        datos (el mismo de la plantilla que se firma) y su huella, que
//        el formulario devuelve al aceptar. Ver lib/clausulaDatos.js.
// ============================================================
import { leerClausula } from '@/lib/clausulaDatos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const clausula = await leerClausula();
    if (!clausula) {
      return NextResponse.json(
        { error: 'La autorización de tratamiento de datos no está disponible. Comunícate con la operación.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ texto: clausula.texto, version: clausula.version });
  } catch (err) {
    console.error('Error en GET /api/publico/clausula-datos:', err);
    return NextResponse.json({ error: 'No se pudo cargar la autorización de datos. Recarga la página.' }, { status: 500 });
  }
}
