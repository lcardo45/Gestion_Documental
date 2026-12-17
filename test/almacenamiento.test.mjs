// Pruebas de la capa de almacenamiento (lib/almacenamiento) y de la subida
// directa del navegador (lib/subirDocumento.js). Microsoft Graph se simula
// con un fetch falso: ninguna prueba sale a internet ni toca Supabase (el
// Supabase falso lanza error si se intenta subir, firmar o borrar).
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  ubicar, almacenamientoActivo, valorUrlArchivo, referencia, subir, prepararSubidaDirecta,
  informacion, borrar, borrarDefinitivo, responderArchivo, descargar,
} from '../lib/almacenamiento/index.js';
import { rutaCompatible, TAMANO_FRAGMENTO, olvidarBiblioteca } from '../lib/almacenamiento/sharepoint.js';
import { olvidarTokensGraph } from '../lib/microsoftGraph.js';
import { subirArchivoDirecto, BLOQUE_SHAREPOINT } from '../lib/subirDocumento.js';

const VARIABLES = [
  'ALMACENAMIENTO', 'MS_TENANT_ID', 'MS_CLIENT_ID', 'MS_CLIENT_SECRET', 'SHAREPOINT_SITE_ID', 'SHAREPOINT_DRIVE_ID',
  'SHAREPOINT_BIBLIOTECA', 'SHAREPOINT_TENANT_ID', 'SHAREPOINT_CLIENT_ID', 'SHAREPOINT_CLIENT_SECRET',
];
const originales = Object.fromEntries(VARIABLES.map((v) => [v, process.env[v]]));
const fetchOriginal = globalThis.fetch;

const DRIVE = 'b!drive-de-prueba';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const URL_DESCARGA = 'https://opperar.sharepoint.com/_layouts/15/download.aspx?UniqueId=x&tempauth=SECRETO';
const URL_SUBIDA = 'https://opperar.sharepoint.com/_api/v2.0/drives/x/items/y/uploadSession?guid=z&tempauth=SUBIDA';

function encenderSharepoint() {
  Object.assign(process.env, {
    ALMACENAMIENTO: 'sharepoint',
    MS_TENANT_ID: 'tenant-prueba',
    MS_CLIENT_ID: 'cliente-prueba',
    MS_CLIENT_SECRET: 'secreto-prueba',
    SHAREPOINT_SITE_ID: 'opperar.sharepoint.com,1,2',
    SHAREPOINT_DRIVE_ID: DRIVE,
  });
}

/** fetch falso: registra cada llamada y responde según la función dada. */
let llamadas = [];
function simularFetch(responder) {
  llamadas = [];
  globalThis.fetch = async (url, opciones = {}) => {
    const headers = new Headers(opciones.headers || {});
    let cuerpo = opciones.body;
    if (cuerpo instanceof Blob) cuerpo = Buffer.from(await cuerpo.arrayBuffer());
    const llamada = { url: String(url), metodo: opciones.method || 'GET', headers, cuerpo };
    llamadas.push(llamada);
    if (llamada.url.startsWith('https://login.microsoftonline.com/')) {
      return Response.json({ access_token: 'token-prueba', expires_in: 3600 });
    }
    return responder(llamada);
  };
}

beforeEach(() => {
  for (const v of VARIABLES) delete process.env[v];
  olvidarTokensGraph();
  olvidarBiblioteca();
  simularFetch(() => {
    throw new Error('Prueba: fetch inesperado');
  });
});

afterEach(() => {
  // Nunca se crean enlaces de compartir ni se tocan permisos del sitio
  for (const l of llamadas) assert.doesNotMatch(l.url, /createLink|\/invite|\/permissions/);
  globalThis.fetch = fetchOriginal;
  for (const v of VARIABLES) {
    if (originales[v] === undefined) delete process.env[v];
    else process.env[v] = originales[v];
  }
});

describe('ubicar: dónde está cada archivo', () => {
  test('URL "pública" de Supabase (url_archivo de siempre)', () => {
    assert.deepEqual(
      ubicar('https://abc.supabase.co/storage/v1/object/public/documentos/veh-1/1700_SOAT%20vigente.pdf'),
      { proveedor: 'supabase', ruta: 'veh-1/1700_SOAT vigente.pdf' }
    );
  });
  test('ruta suelta (soportes, plantillas, Validiti V1) -> Supabase', () => {
    assert.deepEqual(ubicar('plantillas/1_autorizacion.pdf'), { proveedor: 'supabase', ruta: 'plantillas/1_autorizacion.pdf' });
  });
  test("'sharepoint:<ruta>' -> SharePoint", () => {
    assert.deepEqual(ubicar('sharepoint:veh-1/1700_soat.pdf'), { proveedor: 'sharepoint', ruta: 'veh-1/1700_soat.pdf' });
  });
  test('no son archivos nuestros', () => {
    for (const v of ['', null, 'importado:2024-01-01', 'validiti-v2:123', 'https://drive.google.com/x', 'https://ejemplo-storage.local/soat.pdf', 'sharepoint:', 'sharepoint:../x', 'a/../b']) {
      assert.equal(ubicar(v), null, String(v));
    }
  });
  test('valor guardado -> ubicar devuelve lo mismo (ida y vuelta)', () => {
    const sp = { proveedor: 'sharepoint', ruta: 'veh-1/1_a.pdf' };
    assert.deepEqual(ubicar(valorUrlArchivo(sp)), sp);
    assert.deepEqual(ubicar(referencia(sp)), sp);
    const sb = { proveedor: 'supabase', ruta: 'veh-1/1_a.pdf' };
    assert.deepEqual(ubicar(valorUrlArchivo(sb)), sb);
    assert.deepEqual(ubicar(referencia(sb)), sb);
  });
});

describe('interruptor (apagado por defecto)', () => {
  test('sin variables -> Supabase', () => {
    assert.equal(almacenamientoActivo(), 'supabase');
  });
  test('ALMACENAMIENTO=sharepoint pero sin sitio/credenciales -> Supabase', () => {
    process.env.ALMACENAMIENTO = 'sharepoint';
    process.env.MS_TENANT_ID = 't';
    assert.equal(almacenamientoActivo(), 'supabase');
  });
  test('variables completas pero sin ALMACENAMIENTO -> Supabase', () => {
    encenderSharepoint();
    delete process.env.ALMACENAMIENTO;
    assert.equal(almacenamientoActivo(), 'supabase');
  });
  test('todo configurado -> SharePoint', () => {
    encenderSharepoint();
    assert.equal(almacenamientoActivo(), 'sharepoint');
  });
  test('apagado: preparar una subida va a Supabase y nunca llama a Microsoft', async () => {
    // El Supabase falso lanza error al pedir el permiso firmado: prueba que fue allá
    await assert.rejects(prepararSubidaDirecta('veh-1/1_a.pdf'), /storage\.createSignedUploadUrl/);
    assert.equal(llamadas.length, 0);
  });
  test('un archivo en SharePoint sin SharePoint configurado da un error claro', async () => {
    await assert.rejects(informacion('sharepoint:veh-1/1_a.pdf'), /SharePoint no está configurado/);
  });
});

describe('SharePoint vía Graph (fetch falso)', () => {
  test('subida pequeña: un PUT a la ruta, sin pisar archivos, con token en caché', async () => {
    encenderSharepoint();
    simularFetch((l) => Response.json({ id: 'item-1', size: l.cuerpo.length }, { status: 201 }));
    const r1 = await subir('veh-1/1700_soat.pdf', Buffer.from('%PDF-1.4 prueba'), { tipo: 'application/pdf' });
    const r2 = await subir('veh-1/1701_otro.pdf', Buffer.from('%PDF-1.4 otro'), { tipo: 'application/pdf' });
    assert.deepEqual(r1, { proveedor: 'sharepoint', ruta: 'veh-1/1700_soat.pdf', tamano: 15 });
    assert.equal(r2.proveedor, 'sharepoint');

    const tokens = llamadas.filter((l) => l.url.includes('login.microsoftonline.com'));
    assert.equal(tokens.length, 1, 'el token se reutiliza');
    const put = llamadas.find((l) => l.metodo === 'PUT');
    assert.equal(put.url, `${GRAPH}/drives/${encodeURIComponent(DRIVE)}/root:/veh-1/1700_soat.pdf:/content?@microsoft.graph.conflictBehavior=fail`);
    assert.equal(put.headers.get('authorization'), 'Bearer token-prueba');
    assert.equal(put.headers.get('content-type'), 'application/pdf');
  });

  test('subida grande desde el servidor: sesión de carga, fragmentos de 320 KiB, sin Authorization en los PUT', async () => {
    encenderSharepoint();
    const total = 5 * 1024 * 1024 + 123; // > 4 MiB
    simularFetch((l) => {
      if (l.url.endsWith('/createUploadSession')) return Response.json({ uploadUrl: URL_SUBIDA, expirationDateTime: '2030-01-01T00:00:00Z' });
      const [, ini, fin, tot] = l.headers.get('content-range').match(/bytes (\d+)-(\d+)\/(\d+)/).map(Number);
      return fin + 1 < tot ? Response.json({ nextExpectedRanges: [`${fin + 1}-`] }, { status: 202 }) : Response.json({ id: 'i', size: tot, ini }, { status: 201 });
    });
    await subir('veh-1/1_grande.pdf', Buffer.alloc(total, 1));
    const sesion = llamadas.find((l) => l.url.endsWith('/createUploadSession'));
    assert.equal(JSON.parse(sesion.cuerpo).item['@microsoft.graph.conflictBehavior'], 'fail');
    const puts = llamadas.filter((l) => l.url === URL_SUBIDA);
    assert.ok(puts.length >= 1);
    let esperado = 0;
    puts.forEach((p, i) => {
      assert.equal(p.headers.get('authorization'), null, 'la uploadUrl no lleva Authorization');
      const tam = p.cuerpo.length;
      if (i < puts.length - 1) assert.equal(tam % (320 * 1024), 0, 'fragmento múltiplo de 320 KiB');
      assert.ok(tam < 60 * 1024 * 1024);
      assert.equal(p.headers.get('content-range'), `bytes ${esperado}-${esperado + tam - 1}/${total}`);
      esperado += tam;
    });
    assert.equal(esperado, total);
  });

  test('preparar subida directa: sesión de carga con conflictBehavior=fail y referencia sharepoint:', async () => {
    encenderSharepoint();
    simularFetch(() => Response.json({ uploadUrl: URL_SUBIDA, expirationDateTime: '2030-01-01T00:00:00Z' }));
    const p = await prepararSubidaDirecta('veh-1/1700_soat.pdf');
    assert.equal(p.proveedor, 'sharepoint');
    assert.equal(p.ruta, 'sharepoint:veh-1/1700_soat.pdf');
    assert.equal(p.url_subida, URL_SUBIDA);
    assert.equal(p.fragmento % (320 * 1024), 0);
    assert.equal(p.fragmento, TAMANO_FRAGMENTO);
    const post = llamadas.find((l) => l.metodo === 'POST' && l.url.startsWith(GRAPH));
    assert.match(post.url, /\/root:\/veh-1\/1700_soat\.pdf:\/createUploadSession$/);
    assert.equal(JSON.parse(post.cuerpo).item['@microsoft.graph.conflictBehavior'], 'fail');
  });

  test('informacion: 404 -> null; si existe -> tamaño', async () => {
    encenderSharepoint();
    simularFetch((l) =>
      l.url.includes('no-existe') ? Response.json({ error: { code: 'itemNotFound' } }, { status: 404 }) : Response.json({ id: 'i', name: 'a.pdf', size: 42 })
    );
    assert.equal(await informacion('sharepoint:veh-1/no-existe.pdf'), null);
    assert.equal((await informacion('sharepoint:veh-1/a.pdf')).tamano, 42);
  });

  test('borrar definitivo usa permanentDelete (sin papelera); borrar normal usa DELETE', async () => {
    encenderSharepoint();
    simularFetch((l) => (l.metodo === 'GET' ? Response.json({ id: 'item-9', name: 'a.pdf', size: 1 }) : new Response(null, { status: 204 })));
    const r = await borrarDefinitivo(['sharepoint:veh-1/a.pdf', 'importado:2024', 'validiti-v2:5']);
    assert.deepEqual(r, { total: 1, errores: [] });
    const acciones = llamadas.filter((l) => l.metodo !== 'GET' && !l.url.includes('login.'));
    assert.deepEqual(acciones.map((l) => [l.metodo, l.url]), [['POST', `${GRAPH}/drives/${encodeURIComponent(DRIVE)}/items/item-9/permanentDelete`]]);

    simularFetch((l) => (l.metodo === 'GET' ? Response.json({ id: 'item-9', name: 'a.pdf', size: 1 }) : new Response(null, { status: 204 })));
    await borrar(['sharepoint:plantillas/a.pdf']);
    const normal = llamadas.filter((l) => l.metodo !== 'GET' && !l.url.includes('login.'));
    assert.deepEqual(normal.map((l) => l.metodo), ['DELETE']);
  });

  test('borrar un archivo que ya no existe no es error', async () => {
    encenderSharepoint();
    simularFetch(() => Response.json({ error: { code: 'itemNotFound' } }, { status: 404 }));
    assert.deepEqual(await borrarDefinitivo(['sharepoint:veh-1/a.pdf']), { total: 1, errores: [] });
  });

  test('ver: el archivo pasa por el servidor y el navegador nunca recibe la URL de SharePoint', async () => {
    encenderSharepoint();
    simularFetch((l) => {
      if (l.url === URL_DESCARGA) {
        assert.equal(l.headers.get('authorization'), null);
        return new Response('%PDF-1.4 contenido', { headers: { 'Content-Type': 'application/octet-stream' } });
      }
      return Response.json({ id: 'i', name: '1700_soat.pdf', size: 18, file: { mimeType: 'application/pdf' }, '@microsoft.graph.downloadUrl': URL_DESCARGA });
    });
    const resp = await responderArchivo('sharepoint:veh-1/1700_soat.pdf', { nombre: 'SOAT.pdf' });
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get('content-type'), 'application/pdf');
    assert.match(resp.headers.get('content-disposition'), /^inline; filename="SOAT\.pdf"/);
    assert.equal(resp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(resp.headers.get('location'), null);
    for (const [, v] of resp.headers) assert.ok(!v.includes('tempauth'), 'ninguna cabecera lleva la URL pre-autenticada');
    assert.equal(await resp.text(), '%PDF-1.4 contenido');
  });

  test('descargar (?descargar=1) -> attachment; tipos no seguros nunca en línea', async () => {
    encenderSharepoint();
    simularFetch((l) => (l.url === URL_DESCARGA ? new Response('x') : Response.json({ id: 'i', name: 'a', size: 1, '@microsoft.graph.downloadUrl': URL_DESCARGA })));
    const d = await responderArchivo('sharepoint:veh-1/a.pdf', { nombre: 'Licencia de tránsito.pdf', descargar: true });
    assert.match(d.headers.get('content-disposition'), /^attachment; filename="Licencia de transito\.pdf"; filename\*=UTF-8''Licencia%20de%20tr%C3%A1nsito\.pdf$/);
    const html = await responderArchivo('sharepoint:veh-1/raro.html');
    assert.equal(html.headers.get('content-type'), 'application/octet-stream');
    assert.match(html.headers.get('content-disposition'), /^attachment/);
  });

  test('descargar a buffer (OCR, cláusula de datos)', async () => {
    encenderSharepoint();
    simularFetch((l) => (l.url === URL_DESCARGA ? new Response('hola') : Response.json({ id: 'i', name: 'a.pdf', size: 4, '@microsoft.graph.downloadUrl': URL_DESCARGA })));
    const r = await descargar('sharepoint:plantillas/a.pdf');
    assert.equal(r.buffer.toString(), 'hola');
    assert.equal(r.tamano, 4);
  });

  test('sin SHAREPOINT_DRIVE_ID se busca la biblioteca por nombre en el sitio', async () => {
    encenderSharepoint();
    delete process.env.SHAREPOINT_DRIVE_ID;
    process.env.SHAREPOINT_BIBLIOTECA = 'Archivos plataforma';
    simularFetch((l) => {
      if (l.url.includes('/drives?')) return Response.json({ value: [{ id: 'otra', name: 'Documentos' }, { id: 'buena', name: 'Archivos plataforma' }] });
      return Response.json({ id: 'i', name: 'a.pdf', size: 1 });
    });
    await informacion('sharepoint:veh-1/a.pdf');
    assert.ok(llamadas.some((l) => l.url.startsWith(`${GRAPH}/drives/buena/root:/veh-1/a.pdf:`)));
  });

  test('registro de app propio para SharePoint (SHAREPOINT_CLIENT_ID/SECRET)', async () => {
    encenderSharepoint();
    process.env.SHAREPOINT_CLIENT_ID = 'cliente-sharepoint';
    process.env.SHAREPOINT_CLIENT_SECRET = 'secreto-sharepoint';
    simularFetch(() => Response.json({ id: 'i', name: 'a.pdf', size: 1 }));
    await informacion('sharepoint:veh-1/a.pdf');
    const token = llamadas.find((l) => l.url.includes('login.microsoftonline.com'));
    assert.equal(new URLSearchParams(token.cuerpo.toString()).get('client_id'), 'cliente-sharepoint');
  });
});

test('rutaCompatible: caracteres que SharePoint no acepta', () => {
  assert.equal(rutaCompatible('veh-1/1700_soat.pdf'), 'veh-1/1700_soat.pdf');
  assert.equal(rutaCompatible('veh-1/a:b*c?.pdf'), 'veh-1/a_b_c_.pdf');
  assert.equal(rutaCompatible('/veh-1//archivo. '), 'veh-1/archivo');
  assert.equal(rutaCompatible('x/_vti_cnf.pdf'), 'x/_vticnf.pdf');
});

describe('navegador: subirArchivoDirecto (lib/subirDocumento.js)', () => {
  test('SharePoint: fragmentos en orden, múltiplos de 320 KiB, Content-Range y sin Authorization', async () => {
    const total = 2 * BLOQUE_SHAREPOINT + 1000;
    simularFetch((l) => {
      const fin = Number(l.headers.get('content-range').match(/-(\d+)\//)[1]);
      return fin + 1 < total ? Response.json({}, { status: 202 }) : Response.json({ id: 'i', size: total }, { status: 201 });
    });
    const archivo = new Blob([Buffer.alloc(total, 7)], { type: 'application/pdf' });
    await subirArchivoDirecto({ proveedor: 'sharepoint', url_subida: URL_SUBIDA, fragmento: BLOQUE_SHAREPOINT }, archivo);
    assert.deepEqual(
      llamadas.map((l) => [l.metodo, l.headers.get('content-range'), l.cuerpo.length, l.headers.get('authorization')]),
      [
        ['PUT', `bytes 0-${BLOQUE_SHAREPOINT - 1}/${total}`, BLOQUE_SHAREPOINT, null],
        ['PUT', `bytes ${BLOQUE_SHAREPOINT}-${2 * BLOQUE_SHAREPOINT - 1}/${total}`, BLOQUE_SHAREPOINT, null],
        ['PUT', `bytes ${2 * BLOQUE_SHAREPOINT}-${total - 1}/${total}`, 1000, null],
      ]
    );
  });

  test('SharePoint: un fragmento pedido que no es múltiplo de 320 KiB se ajusta', async () => {
    const total = 1024 * 1024;
    simularFetch((l) => {
      const fin = Number(l.headers.get('content-range').match(/-(\d+)\//)[1]);
      return fin + 1 < total ? new Response(null, { status: 202 }) : Response.json({ id: 'i' }, { status: 200 });
    });
    await subirArchivoDirecto({ proveedor: 'sharepoint', url_subida: URL_SUBIDA, fragmento: 500 * 1024 }, new Blob([Buffer.alloc(total)]));
    for (const l of llamadas.slice(0, -1)) assert.equal(l.cuerpo.length % BLOQUE_SHAREPOINT, 0);
  });

  test('SharePoint: un error de Graph se muestra legible', async () => {
    simularFetch(() => Response.json({ error: 'nameAlreadyExists', message: 'Ya existe' }, { status: 409 }));
    await assert.rejects(
      subirArchivoDirecto({ proveedor: 'sharepoint', url_subida: URL_SUBIDA }, new Blob(['abc'])),
      /error 409|Ya existe|nameAlreadyExists/
    );
  });

  test('archivo vacío no se sube', async () => {
    await assert.rejects(subirArchivoDirecto({ proveedor: 'sharepoint', url_subida: URL_SUBIDA }, new Blob([])), /vacío/);
    assert.equal(llamadas.length, 0);
  });

  test('Supabase (o sin proveedor): un PUT con el formulario, como siempre', async () => {
    simularFetch(() => Response.json({ Key: 'documentos/x' }));
    await subirArchivoDirecto({ url_subida: 'https://abc.supabase.co/storage/v1/object/upload/sign/documentos/x?token=t' }, new Blob(['abc']));
    assert.equal(llamadas.length, 1);
    assert.equal(llamadas[0].metodo, 'PUT');
    assert.equal(llamadas[0].headers.get('x-upsert'), 'false');
    assert.equal(llamadas[0].headers.get('content-range'), null);
  });
});
