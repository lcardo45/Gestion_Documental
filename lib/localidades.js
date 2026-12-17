// ============================================================
// lib/localidades.js — Ubica el destino de un viaje de ControlT
// (destiny_location_name, ej. "CEDI CARNICOS BOGOTA") en el archivo de
// localidades data/localidades.json.gz.
//
// El archivo (~4.5 MB) se genera con scripts/generar-localidades.mjs a
// partir de la exportación de ControlT y NO se guarda en Supabase, para
// no gastar el espacio de la base. Se lee una sola vez por instancia
// del servidor y queda en memoria.
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { normalizarLocalidad } from './normalizarLocalidad.js';

const ARCHIVO = path.join(process.cwd(), 'data', 'localidades.json.gz');

let cache = null;

function cargar() {
  if (!cache) {
    cache = JSON.parse(zlib.gunzipSync(fs.readFileSync(ARCHIVO)).toString('utf8'));
  }
  return cache;
}

/**
 * Busca la localidad de destino de un viaje.
 * Un mismo nombre puede tener varios puntos (uno por compañía o ciudad).
 * Se elige así: primero los de la ciudad de destino del viaje; entre
 * esos, el de la compañía cliente si aparece; si no, el punto que más se
 * repite (el más confiable).
 * @returns {{ nombre, lat, lon, ciudad } | null}
 */
export function buscarLocalidad(nombre, { ciudad = '', cliente = '' } = {}) {
  const datos = cargar();
  const clave = normalizarLocalidad(nombre);
  const puntos = datos.localidades[clave];
  if (!puntos || puntos.length === 0) return null;

  let candidatos = puntos;
  const ciudadN = normalizarLocalidad(ciudad);
  if (ciudadN && puntos.length > 1) {
    const enCiudad = puntos.filter((p) => mismaCiudad(datos.ciudades[p[2]], ciudadN));
    if (enCiudad.length) candidatos = enCiudad;
  }

  const clienteN = normalizarLocalidad(cliente);
  if (clienteN && candidatos.length > 1) {
    const delCliente = candidatos.filter((p) => {
      const empresa = datos.empresas[p[3]];
      return empresa && (clienteN.includes(empresa) || empresa.includes(clienteN));
    });
    if (delCliente.length) candidatos = delCliente;
  }

  const elegido = candidatos.length > 1 ? masRepetido(candidatos) : candidatos[0];
  return { nombre: clave, lat: elegido[0], lon: elegido[1], ciudad: datos.ciudades[elegido[2]] };
}

// "BOGOTA, D.C." vs "BOGOTA"; "CARTAGENA DE INDIAS" vs "CARTAGENA"
function mismaCiudad(a, b) {
  if (!a) return false;
  const limpia = (t) => t.split(',')[0].trim();
  const x = limpia(a);
  const y = limpia(b);
  return x === y || x.startsWith(y + ' ') || y.startsWith(x + ' ');
}

// Agrupa por cercanía (~1 km) y devuelve un punto del grupo más grande
function masRepetido(puntos) {
  let mejor = puntos[0];
  let mejorCuenta = 0;
  for (const p of puntos) {
    const cuenta = puntos.filter((q) => Math.abs(q[0] - p[0]) < 0.01 && Math.abs(q[1] - p[1]) < 0.01).length;
    if (cuenta > mejorCuenta) {
      mejor = p;
      mejorCuenta = cuenta;
    }
  }
  return mejor;
}
