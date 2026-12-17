// ============================================================
// test/supabaseFalso.mjs — Reemplazo de lib/supabaseAdmin.js en pruebas.
//
// Cada prueba pone sus filas con fijarTablas({ tabla: [...] }). La
// consulta encadenada (.select().eq().in().order()...) filtra en memoria
// lo básico (eq, in) y se resuelve como { data, error: null }.
// Cualquier escritura (insert/update/upsert/delete/rpc, y Storage salvo la
// URL pública) falla a propósito:
// si una prueba llega ahí, quiere decir que el código escribe sin querer.
// ============================================================
let tablas = {};

export function fijarTablas(nuevas) {
  tablas = nuevas;
}

function consulta(nombre) {
  let filas = [...(tablas[nombre] || [])];
  const q = {
    select: () => q,
    order: () => q,
    limit: () => q,
    range: () => q,
    // Filtros que el falso no interpreta: dejan pasar todo (las pruebas
    // ponen solo las filas que importan)
    or: () => q,
    not: () => q,
    neq: () => q,
    gte: () => q,
    lte: () => q,
    eq: (col, val) => ((filas = filas.filter((f) => f[col] === val)), q),
    in: (col, vals) => ((filas = filas.filter((f) => vals.includes(f[col]))), q),
    maybeSingle: () => Promise.resolve({ data: filas[0] ?? null, error: null }),
    single: () => Promise.resolve({ data: filas[0] ?? null, error: null }),
    then: (ok, mal) => Promise.resolve({ data: filas, error: null }).then(ok, mal),
  };
  for (const escritura of ['insert', 'update', 'upsert', 'delete']) {
    q[escritura] = () => {
      throw new Error(`Prueba: escritura inesperada (${escritura}) en ${nombre}`);
    };
  }
  return q;
}

export const supabaseAdmin = {
  from: consulta,
  rpc: (fn) => {
    throw new Error(`Prueba: llamada inesperada a rpc(${fn})`);
  },
  auth: {},
  // Storage: solo la URL "pública" (no escribe nada). Subir, firmar, listar
  // o borrar fallan a propósito, igual que las escrituras de la base.
  storage: {
    from: (bucket) => {
      const prohibido = (accion) => () => {
        throw new Error(`Prueba: llamada inesperada a storage.${accion} (${bucket})`);
      };
      return {
        getPublicUrl: (ruta) => ({ data: { publicUrl: `https://falso.supabase.co/storage/v1/object/public/${bucket}/${ruta}` } }),
        upload: prohibido('upload'),
        createSignedUploadUrl: prohibido('createSignedUploadUrl'),
        createSignedUrl: prohibido('createSignedUrl'),
        download: prohibido('download'),
        list: prohibido('list'),
        remove: prohibido('remove'),
      };
    },
  },
};
