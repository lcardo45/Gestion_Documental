// ============================================================
// API: /api/costos-ruta — Costo de la ruta (SAP VT12, "Valor neto")
// para el indicador "costo por servir".
//
// GET  -> transportes NUESTROS sin costo (últimos ?dias=7), para pegarlos
//         en la selección múltiple de VT12. ?formato=texto -> uno por línea.
// POST -> carga costos. Acepta:
//   - el Excel que exporta VT12 tal cual (cuerpo binario o multipart
//     "archivo"): columnas "Nº de transporte" y "Valor neto";
//   - JSON { costos: [{ transporte, valor_neto }] }.
//   Solo actualiza viajes que ya están en el historial (placas de nuestra
//   base); los demás transportes del Excel se ignoran. Valor neto 0 = sin
//   costo todavía (no se guarda).
//
// Quién: administradores y coordinadores con sesión, o una automatización
// (Power Automate, script) con Authorization: Bearer COSTOS_RUTA_TOKEN.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { leerPrimeraHoja } from '@/lib/leerExcel';
import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

function tokenAutomatizacion(request) {
  const esperado = process.env.COSTOS_RUTA_TOKEN;
  const recibido = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!esperado || !recibido) return false;
  const a = Buffer.from(recibido);
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function autenticar(request) {
  if (tokenAutomatizacion(request)) return { quien: 'Automatización SAP' };
  const { error, sesion } = await requerirSesion(request, ['admin', 'coordinador']);
  if (error) return { error };
  return { quien: sesion.perfil.nombre_completo || sesion.perfil.correo };
}

function numero(v) {
  if (typeof v === 'number') return v;
  const t = String(v ?? '').trim();
  if (!t) return NaN;
  // "1.459.410,00" / "1459410" / "1,459,410.00"
  const limpio = /,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  return Number(limpio.replace(/[^\d.-]/g, ''));
}

/** Filas del Excel de VT12 -> [{ transporte, costo }] */
function costosDeFilas(filas) {
  const iEncabezado = filas.findIndex((f) => f.some((c) => sinTildes(c).includes('transporte')) && f.some((c) => sinTildes(c).includes('valor neto')));
  if (iEncabezado < 0) throw new Error('No se encontraron las columnas "Nº de transporte" y "Valor neto" (exportación de VT12).');
  const encabezado = filas[iEncabezado].map(sinTildes);
  const colTransporte = encabezado.findIndex((c) => /n.? de transporte|^transporte$/.test(c));
  const colValor = encabezado.findIndex((c) => c.includes('valor neto'));
  return filas
    .slice(iEncabezado + 1)
    .map((f) => ({ transporte: String(f[colTransporte] ?? '').replace(/\D/g, ''), costo: numero(f[colValor]) }))
    .filter((c) => c.transporte);
}

export async function POST(request) {
  const { error, quien } = await autenticar(request);
  if (error) return error;

  try {
    const tipo = request.headers.get('content-type') || '';
    let costos;
    if (tipo.includes('application/json')) {
      const body = await request.json().catch(() => ({}));
      costos = (body.costos || []).map((c) => ({
        transporte: String(c.transporte ?? '').replace(/\D/g, ''),
        costo: numero(c.valor_neto ?? c.costo),
      }));
    } else if (tipo.includes('multipart/form-data')) {
      const archivo = (await request.formData()).get('archivo');
      if (!archivo) return NextResponse.json({ error: 'Adjunta el Excel de VT12 en el campo "archivo".' }, { status: 400 });
      costos = costosDeFilas(await leerPrimeraHoja(await archivo.arrayBuffer()));
    } else {
      costos = costosDeFilas(await leerPrimeraHoja(await request.arrayBuffer()));
    }

    // El mismo transporte puede venir repetido: vale el último
    const porTransporte = new Map(costos.filter((c) => c.transporte).map((c) => [c.transporte, c.costo]));
    const transportes = [...porTransporte.keys()];
    if (transportes.length === 0) return NextResponse.json({ error: 'El archivo no trae transportes.' }, { status: 400 });

    const nuestros = new Set();
    for (let i = 0; i < transportes.length; i += 300) {
      const { data, error: errorDb } = await supabaseAdmin.from('viajes_ruta').select('transporte').in('transporte', transportes.slice(i, i + 300));
      if (errorDb) throw errorDb;
      (data || []).forEach((f) => nuestros.add(f.transporte));
    }

    const ahora = new Date().toISOString();
    let actualizados = 0;
    let enCero = 0;
    for (const t of nuestros) {
      const costo = porTransporte.get(t);
      if (!(costo > 0)) {
        enCero++;
        continue;
      }
      const { error: errorDb } = await supabaseAdmin
        .from('viajes_ruta')
        .update({ costo_ruta: Math.round(costo), costo_cargado_en: ahora, costo_cargado_por: quien })
        .eq('transporte', t);
      if (errorDb) throw errorDb;
      actualizados++;
    }

    return NextResponse.json({
      recibidos: transportes.length,
      actualizados,
      sin_costo_en_sap: enCero,
      no_son_nuestros: transportes.length - nuestros.size,
      mensaje:
        `Se cargó el costo de ${actualizados} viaje(s).` +
        (enCero ? ` ${enCero} viaje(s) nuestros vienen con valor neto 0 (aún sin costo en SAP).` : '') +
        (transportes.length - nuestros.size ? ` ${transportes.length - nuestros.size} transporte(s) del archivo no son de nuestras placas o aún no están en el seguimiento.` : ''),
    });
  } catch (err) {
    console.error('Error en POST /api/costos-ruta:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function GET(request) {
  const { error } = await autenticar(request);
  if (error) return error;

  try {
    const { searchParams } = new URL(request.url);
    const dias = Math.min(Math.max(parseInt(searchParams.get('dias'), 10) || 7, 1), 90);
    const desde = new Date(Date.now() - dias * 86400000 - 5 * 3600 * 1000).toISOString().slice(0, 10);
    const { data, error: errorDb } = await supabaseAdmin
      .from('viajes_ruta')
      .select('transporte, fecha, placa')
      .is('costo_ruta', null)
      .gte('fecha', desde)
      .gt('docs_total', 0) // solo viajes con documentos (los que tienen valor a entregar)
      .order('fecha', { ascending: false })
      .limit(2000);
    if (errorDb) throw errorDb;

    const transportes = (data || []).map((f) => f.transporte);
    if (searchParams.get('formato') === 'texto') {
      return new NextResponse(transportes.join('\r\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    return NextResponse.json({ desde, transportes, viajes: data || [] });
  } catch (err) {
    console.error('Error en GET /api/costos-ruta:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
