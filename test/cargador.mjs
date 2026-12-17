// ============================================================
// test/cargador.mjs — Prepara Node para correr las pruebas sobre lib/
// sin Next ni dependencias extra (node --import ./test/cargador.mjs).
//
//   - Resuelve el alias '@/' (jsconfig.json) y las importaciones sin
//     extensión ('./roles' -> './roles.js'), como hace Next.
//   - Trata los .js del proyecto como módulos ES.
//   - Cambia lib/supabaseAdmin.js por test/supabaseFalso.mjs: las
//     pruebas NUNCA tocan la base real ni necesitan .env.local.
// ============================================================
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FALSO_SUPABASE = pathToFileURL(path.join(RAIZ, 'test', 'supabaseFalso.mjs')).href;

function conExtension(ruta) {
  if (existsSync(ruta) && path.extname(ruta)) return ruta;
  for (const ext of ['.js', '.mjs', '.jsx']) if (existsSync(ruta + ext)) return ruta + ext;
  if (existsSync(path.join(ruta, 'index.js'))) return path.join(ruta, 'index.js');
  return null;
}

registerHooks({
  resolve(especificador, contexto, siguiente) {
    let ruta = null;
    if (especificador.startsWith('@/')) {
      ruta = conExtension(path.join(RAIZ, especificador.slice(2)));
    } else if (especificador.startsWith('.') && contexto.parentURL?.startsWith('file:')) {
      ruta = conExtension(path.resolve(path.dirname(fileURLToPath(contexto.parentURL)), especificador));
    }
    if (!ruta) return siguiente(especificador, contexto);

    if (path.basename(ruta) === 'supabaseAdmin.js') {
      return { url: FALSO_SUPABASE, format: 'module', shortCircuit: true };
    }
    const delProyecto = ruta.startsWith(RAIZ) && !ruta.includes(`${path.sep}node_modules${path.sep}`);
    return {
      url: pathToFileURL(ruta).href,
      format: delProyecto && ruta.endsWith('.js') ? 'module' : undefined,
      shortCircuit: true,
    };
  },
});
