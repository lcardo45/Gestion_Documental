// ============================================================
// scripts/migrar-almacenamiento-sharepoint.mjs
// Copia los archivos del bucket "documentos" de Supabase a la biblioteca
// de SharePoint (misma ruta de carpetas) y actualiza las referencias en la
// base. Ver docs/almacenamiento-sharepoint.md.
//
// Uso (desde la raíz del proyecto; lee .env.local sin imprimir secretos):
//   node scripts/migrar-almacenamiento-sharepoint.mjs --simular
//       Solo cuenta: qué falta copiar, qué ya está, cuánto pesa. No escribe
//       nada (ni en SharePoint ni en la base ni en Supabase).
//   node scripts/migrar-almacenamiento-sharepoint.mjs
//       Copia, verifica el tamaño en SharePoint y SOLO entonces cambia la
//       referencia en la base a 'sharepoint:<ruta>'. No borra el origen.
//   node scripts/migrar-almacenamiento-sharepoint.mjs --borrar-origen
//       Igual, y además borra de Supabase cada archivo ya verificado (y los
//       que migró una corrida anterior, si el tamaño coincide).
// Opciones: --limite=N (máximo N archivos en esta corrida),
//           --solo=documentos,mantenimientos,validiti,plantillas
//           --paralelo=N (archivos a la vez, por defecto 4)
//
// Es reanudable e idempotente: lo ya migrado se salta, y si un archivo ya
// está en SharePoint con el mismo tamaño no se vuelve a subir. Si se corta,
// se corre otra vez.
//
// Qué migra (todas las columnas que guardan rutas del bucket):
//   documentos.url_archivo (URL "pública" de Supabase)
//   mantenimientos.soporte_ruta
//   vehiculos / propietarios / conductores .validiti_pdf_ruta  (PDF V1)
//   consultas_validiti.pdf_ruta                                 (PDF V1)
//   configuracion 'plantillas' (lista JSON, campo ruta) y la clave antigua
//   'plantilla_autorizacion_datos'
// No toca 'importado:', 'validiti-v2:' ni URL externas.
// Por privacidad, los errores se muestran con tabla e id, no con la ruta
// (los nombres de archivo pueden tener datos personales).
// ============================================================
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import * as sp from '../lib/almacenamiento/sharepoint.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUCKET = 'documentos';
const MARCA_PUBLICA = '/object/public/documentos/';
const PREFIJO_SP = 'sharepoint:';

// ---------- Opciones ----------
const args = process.argv.slice(2);
const opcion = (nombre) => args.find((a) => a === `--${nombre}` || a.startsWith(`--${nombre}=`));
const valor = (nombre, def) => (opcion(nombre)?.split('=')[1] ?? def);
const SIMULAR = Boolean(opcion('simular'));
const BORRAR_ORIGEN = Boolean(opcion('borrar-origen'));
const LIMITE = Number(valor('limite', 0)) || Infinity;
const PARALELO = Math.max(1, Math.min(Number(valor('paralelo', 4)) || 4, 8));
const SOLO = new Set(String(valor('solo', 'documentos,mantenimientos,validiti,plantillas')).split(',').map((s) => s.trim()));

if (SIMULAR && BORRAR_ORIGEN) {
  console.error('--simular y --borrar-origen no van juntos.');
  process.exit(1);
}

// ---------- Variables (sin imprimir valores) ----------
const archivoEnv = path.join(RAIZ, '.env.local');
if (existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);
for (const v of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
  if (!process.env[v]) {
    console.error(`Falta la variable ${v} (.env.local).`);
    process.exit(1);
  }
}
const hayDestino = sp.sharepointConfigurado();
if (!hayDestino && !SIMULAR) {
  console.error('SharePoint no está configurado (SHAREPOINT_SITE_ID / SHAREPOINT_DRIVE_ID y MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET).');
  process.exit(1);
}

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const bucket = () => supabase.storage.from(BUCKET);

// ---------- Utilidades ----------
/** Ruta en el bucket si el valor apunta a Supabase (misma regla que lib/almacenamiento -> ubicar). */
function rutaSupabase(v) {
  const t = String(v ?? '').trim();
  if (!t || t.startsWith(PREFIJO_SP)) return null;
  if (/^https?:\/\//i.test(t)) {
    const i = t.indexOf(MARCA_PUBLICA);
    return i === -1 ? null : decodeURIComponent(t.slice(i + MARCA_PUBLICA.length).split('?')[0]) || null;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) || t.split('/').includes('..')) return null;
  return t.replace(/^\/+/, '');
}

async function todas(tabla, columnas, filtro = (q) => q) {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await filtro(supabase.from(tabla).select(columnas)).order('id').range(desde, desde + 999);
    if (error) throw new Error(`No se pudo leer ${tabla}: ${error.message}`);
    filas.push(...(data || []));
    if (!data || data.length < 1000) return filas;
  }
}

async function infoSupabase(ruta) {
  const i = ruta.lastIndexOf('/');
  const { data, error } = await bucket().list(i === -1 ? '' : ruta.slice(0, i), { search: ruta.slice(i + 1), limit: 5 });
  if (error) throw new Error(`Supabase: ${error.message}`);
  const f = (data || []).find((x) => x.name === ruta.slice(i + 1));
  return f ? { tamano: Number(f.metadata?.size ?? 0), tipo: f.metadata?.mimetype || null } : null;
}

const mb = (b) => `${(b / 1024 / 1024).toFixed(1)} MB`;

// ---------- 1. Referencias en la base ----------
// Cada referencia: { tabla, id, columna, viejo, ruta, aplicar(nuevo) }
const referencias = [];
const yaMigradas = []; // valores 'sharepoint:' (para --borrar-origen)
const configuracion = {}; // clave -> valor (JSON) a guardar al final
const configuracionCambiada = new Set();

function agregar(tabla, id, columna, viejo, aplicar) {
  if (String(viejo || '').startsWith(PREFIJO_SP)) return yaMigradas.push(String(viejo).slice(PREFIJO_SP.length));
  const ruta = rutaSupabase(viejo);
  if (ruta) referencias.push({ tabla, id, columna, viejo, ruta, aplicar });
}

const actualizarColumna = (tabla, id, columna, viejo) => async (nuevo) => {
  // Solo si nadie la cambió mientras tanto
  const { error } = await supabase.from(tabla).update({ [columna]: nuevo }).eq('id', id).eq(columna, viejo);
  if (error) throw new Error(error.message);
};

async function leerReferencias() {
  if (SOLO.has('documentos')) {
    // Pocos miles de filas: se leen todas y se filtra aquí (agregar descarta lo que no es del bucket)
    const docs = await todas('documentos', 'id, url_archivo');
    for (const d of docs) agregar('documentos', d.id, 'url_archivo', d.url_archivo, actualizarColumna('documentos', d.id, 'url_archivo', d.url_archivo));
  }
  if (SOLO.has('mantenimientos')) {
    const filas = await todas('mantenimientos', 'id, soporte_ruta', (q) => q.not('soporte_ruta', 'is', null));
    for (const f of filas) agregar('mantenimientos', f.id, 'soporte_ruta', f.soporte_ruta, actualizarColumna('mantenimientos', f.id, 'soporte_ruta', f.soporte_ruta));
  }
  if (SOLO.has('validiti')) {
    for (const tabla of ['vehiculos', 'propietarios', 'conductores']) {
      const filas = await todas(tabla, 'id, validiti_pdf_ruta', (q) => q.not('validiti_pdf_ruta', 'is', null));
      for (const f of filas) agregar(tabla, f.id, 'validiti_pdf_ruta', f.validiti_pdf_ruta, actualizarColumna(tabla, f.id, 'validiti_pdf_ruta', f.validiti_pdf_ruta));
    }
    const consultas = await todas('consultas_validiti', 'id, pdf_ruta', (q) => q.not('pdf_ruta', 'is', null));
    for (const c of consultas) agregar('consultas_validiti', c.id, 'pdf_ruta', c.pdf_ruta, actualizarColumna('consultas_validiti', c.id, 'pdf_ruta', c.pdf_ruta));
  }
  if (SOLO.has('plantillas')) {
    const { data, error } = await supabase.from('configuracion').select('clave, valor').in('clave', ['plantillas', 'plantilla_autorizacion_datos']);
    if (error) throw new Error(`No se pudo leer configuracion: ${error.message}`);
    for (const fila of data || []) {
      configuracion[fila.clave] = fila.valor;
      const items = fila.clave === 'plantillas' ? (Array.isArray(fila.valor) ? fila.valor : []) : fila.valor ? [fila.valor] : [];
      for (const item of items) {
        agregar(`configuracion:${fila.clave}`, item.id || fila.clave, 'ruta', item.ruta, async (nuevo) => {
          item.ruta = nuevo; // se guarda todo el JSON al final
          configuracionCambiada.add(fila.clave);
        });
      }
    }
  }
}

async function guardarConfiguracion() {
  for (const clave of configuracionCambiada) {
    const { error } = await supabase
      .from('configuracion')
      .update({ valor: configuracion[clave], actualizado_por: 'migración SharePoint', actualizado_en: new Date().toISOString() })
      .eq('clave', clave);
    if (error) throw new Error(`No se pudo guardar configuracion (${clave}): ${error.message}`);
  }
}

// ---------- 2. Copia ----------
const resumen = { archivos: 0, copiados: 0, yaEstaban: 0, porCopiar: 0, faltanEnOrigen: 0, errores: 0, referencias: 0, borradosOrigen: 0, bytes: 0 };

async function migrarArchivo(ruta, refs) {
  const destino = sp.rutaCompatible(ruta);
  const origen = await infoSupabase(ruta);
  const enDestino = hayDestino ? await sp.informacion(destino) : null;

  if (!origen && !enDestino) {
    resumen.faltanEnOrigen++;
    for (const r of refs) console.warn(`  · Falta el archivo en Supabase: ${r.tabla} ${r.id}`);
    return;
  }
  let verificado = Boolean(enDestino && (!origen || enDestino.tamano === origen.tamano));

  if (!verificado) {
    resumen.bytes += origen.tamano;
    if (SIMULAR) {
      resumen.porCopiar++;
      return;
    }
    const { data: blob, error } = await bucket().download(ruta);
    if (error || !blob) throw new Error(`no se pudo descargar de Supabase (${error?.message || 'vacío'})`);
    const buffer = Buffer.from(await blob.arrayBuffer());
    await sp.subir(destino, buffer, { tipo: blob.type || origen.tipo || undefined, conflicto: 'replace' });
    const comprobado = await sp.informacion(destino);
    if (!comprobado || comprobado.tamano !== buffer.length) throw new Error('el tamaño en SharePoint no coincide');
    verificado = true;
    resumen.copiados++;
  } else {
    resumen.yaEstaban++;
  }
  if (SIMULAR) return;

  // 3. Referencias -> 'sharepoint:<ruta>' (solo con el archivo verificado)
  for (const r of refs) {
    await r.aplicar(`${PREFIJO_SP}${destino}`);
    resumen.referencias++;
  }
  // 4. Origen
  if (BORRAR_ORIGEN && origen) {
    const { error } = await bucket().remove([ruta]);
    if (error) throw new Error(`copiado, pero no se pudo borrar de Supabase (${error.message})`);
    resumen.borradosOrigen++;
  }
}

/** --borrar-origen: archivos que una corrida anterior ya migró y siguen en Supabase. */
async function borrarOrigenYaMigrados() {
  for (const destino of [...new Set(yaMigradas)]) {
    try {
      const origen = await infoSupabase(destino);
      if (!origen) continue;
      const enDestino = await sp.informacion(destino);
      if (!enDestino || enDestino.tamano !== origen.tamano) {
        console.warn('  · Ya migrado pero el tamaño no coincide: no se borra el origen.');
        resumen.errores++;
        continue;
      }
      const { error } = await bucket().remove([destino]);
      if (error) throw new Error(error.message);
      resumen.borradosOrigen++;
    } catch (err) {
      resumen.errores++;
      console.error(`  · No se pudo borrar un origen ya migrado: ${err.message}`);
    }
  }
}

async function principal() {
  console.log(`Migración de archivos Supabase -> SharePoint ${SIMULAR ? '(SIMULACIÓN: no se escribe nada)' : ''}`);
  if (!hayDestino) console.log('SharePoint no está configurado: solo se cuenta lo que hay en Supabase.');
  await leerReferencias();

  const porRuta = new Map();
  for (const r of referencias) porRuta.set(r.ruta, [...(porRuta.get(r.ruta) || []), r]);
  const rutas = [...porRuta.keys()].slice(0, LIMITE);
  resumen.archivos = rutas.length;
  console.log(`Referencias pendientes: ${referencias.length} (${porRuta.size} archivos). En esta corrida: ${rutas.length}.`);
  console.log(`Ya migradas antes: ${yaMigradas.length}.`);

  let hechos = 0;
  const cola = [...rutas];
  async function trabajador() {
    while (cola.length) {
      const ruta = cola.shift();
      const refs = porRuta.get(ruta);
      try {
        await migrarArchivo(ruta, refs);
      } catch (err) {
        resumen.errores++;
        console.error(`  · Error (${refs.map((r) => `${r.tabla} ${r.id}`).join(', ')}): ${err.message}`);
      }
      if (++hechos % 50 === 0) console.log(`  ${hechos}/${rutas.length}...`);
    }
  }
  await Promise.all(Array.from({ length: PARALELO }, trabajador));
  if (!SIMULAR) await guardarConfiguracion();
  if (BORRAR_ORIGEN && hayDestino) await borrarOrigenYaMigrados();

  console.log('\nResumen:');
  console.log(`  Archivos revisados:        ${resumen.archivos}`);
  if (SIMULAR) console.log(`  Por copiar:                ${resumen.porCopiar} (${mb(resumen.bytes)})`);
  else console.log(`  Copiados y verificados:    ${resumen.copiados} (${mb(resumen.bytes)})`);
  console.log(`  Ya estaban en SharePoint:  ${resumen.yaEstaban}`);
  console.log(`  Faltan en Supabase:        ${resumen.faltanEnOrigen}`);
  console.log(`  Referencias actualizadas:  ${resumen.referencias}`);
  console.log(`  Borrados de Supabase:      ${resumen.borradosOrigen}`);
  console.log(`  Errores:                   ${resumen.errores}`);
  if (resumen.errores) process.exitCode = 1;
}

principal().catch((err) => {
  console.error('La migración se detuvo:', err.message);
  process.exit(1);
});
