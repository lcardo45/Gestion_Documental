// ============================================================
// scripts/generar-localidades.mjs
//
// Convierte la exportación de localidades de ControlT (CSV de ~50 MB,
// separado por ";") en data/localidades.json.gz, el archivo que usa el
// seguimiento a ruta para ubicar el destino de cada viaje.
//
// Así las 300 mil localidades NO ocupan espacio en Supabase: viven en el
// repositorio y el servidor las lee una vez y las deja en memoria.
//
// Uso (cuando ControlT tenga localidades nuevas, exportar y correr):
//   node scripts/generar-localidades.mjs "C:\ruta\Locality_xxx.csv"
//
// Formato de salida (JSON comprimido con gzip):
//   { generado, fuente, total, ciudades: [..], empresas: [..],
//     localidades: { "NOMBRE NORMALIZADO": [[lat, lon, iCiudad, iEmpresa], ...] } }
// Un mismo nombre puede tener varias coordenadas (una por compañía o
// ciudad); se guardan todas sin repetir y la API elige la que corresponde.
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { normalizarLocalidad } from '../lib/normalizarLocalidad.js';

const entrada = process.argv[2];
if (!entrada) {
  console.error('Uso: node scripts/generar-localidades.mjs <archivo.csv>');
  process.exit(1);
}
const salida = path.join(process.cwd(), 'data', 'localidades.json.gz');

const lineas = fs.readFileSync(entrada, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
const cabecera = lineas[0].split(';').map((c) => normalizarLocalidad(c));
const col = (nombre) => cabecera.indexOf(nombre);
const C = {
  nombre: col('DESCRIPCION'),
  ciudad: col('CIUDAD'),
  empresa: col('RAZON_SOCIAL_COMPANIA'),
  lat: col('LATITUD'),
  lon: col('LONGITUD'),
};
if (Object.values(C).some((i) => i < 0)) {
  console.error('El CSV no tiene las columnas esperadas:', lineas[0]);
  process.exit(1);
}

const ciudades = [];
const empresas = [];
const indice = (lista, mapa, valor) => {
  if (!mapa.has(valor)) { mapa.set(valor, lista.length); lista.push(valor); }
  return mapa.get(valor);
};
const mapaCiudades = new Map();
const mapaEmpresas = new Map();
const localidades = {};
const vistos = new Set();
let descartadas = 0;

for (const linea of lineas.slice(1)) {
  if (!linea.trim()) continue;
  const c = linea.split(';');
  const nombre = normalizarLocalidad(c[C.nombre]);
  const lat = Number(c[C.lat]);
  const lon = Number(c[C.lon]);
  // Colombia está aprox. entre lat -5..14 y lon -82..-66: fuera de eso es un dato malo
  if (!nombre || !Number.isFinite(lat) || !Number.isFinite(lon) || lat < -5 || lat > 14 || lon < -82 || lon > -66) {
    descartadas++;
    continue;
  }
  const la = Math.round(lat * 1e5) / 1e5; // ~1 m de precisión
  const lo = Math.round(lon * 1e5) / 1e5;
  const iCiudad = indice(ciudades, mapaCiudades, normalizarLocalidad(c[C.ciudad]));
  const iEmpresa = indice(empresas, mapaEmpresas, normalizarLocalidad(c[C.empresa]));
  // Misma localidad, mismo punto (~11 m) y misma ciudad: es un duplicado
  const clave = `${nombre}|${la.toFixed(4)}|${lo.toFixed(4)}|${iCiudad}`;
  if (vistos.has(clave)) continue;
  vistos.add(clave);
  (localidades[nombre] ||= []).push([la, lo, iCiudad, iEmpresa]);
}

const datos = {
  generado: new Date().toISOString(),
  fuente: path.basename(entrada),
  total: Object.keys(localidades).length,
  ciudades,
  empresas,
  localidades,
};
const gz = zlib.gzipSync(JSON.stringify(datos), { level: 9 });
fs.mkdirSync(path.dirname(salida), { recursive: true });
fs.writeFileSync(salida, gz);
console.log(`${datos.total} nombres de localidad, ${vistos.size} puntos, ${descartadas} filas descartadas.`);
console.log(`Escrito ${salida} (${(gz.length / 1024 / 1024).toFixed(1)} MB comprimido).`);
