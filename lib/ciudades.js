// ============================================================
// lib/ciudades.js — Lista cerrada de ciudades de Colombia.
//
// La ciudad se ELIGE de esta lista (nunca se escribe) para que no
// aparezcan "Medellin", "Medellín" y "medellin" como tres ciudades
// distintas en filtros y reportes. Se guarda solo el nombre de la
// ciudad (ej: "Medellín"), que es lo que comparan los filtros de
// regional contra negocios.ciudad.
//
// ¿Falta una ciudad? Agrégala aquí, en su departamento. Los nombres
// no se repiten entre departamentos (se guarda solo el nombre).
// Sirve en el navegador y en las APIs (sin dependencias de servidor).
// ============================================================

export const CIUDADES_POR_DEPARTAMENTO = {
  'Bogotá D.C.': ['Bogotá'],
  Antioquia: [
    'Medellín', 'Andes', 'Apartadó', 'Barbosa', 'Bello', 'Caldas', 'Carepa', 'Caucasia', 'Chigorodó',
    'Copacabana', 'El Carmen de Viboral', 'El Retiro', 'Envigado', 'Girardota', 'Guarne', 'Itagüí',
    'La Ceja', 'La Estrella', 'Marinilla', 'Puerto Berrío', 'Rionegro', 'Sabaneta',
    'Santa Fe de Antioquia', 'Turbo', 'Yarumal',
  ],
  Amazonas: ['Leticia'],
  Arauca: ['Arauca', 'Saravena', 'Tame'],
  Atlántico: ['Barranquilla', 'Galapa', 'Malambo', 'Puerto Colombia', 'Sabanalarga', 'Soledad'],
  Bolívar: ['Cartagena', 'Arjona', 'El Carmen de Bolívar', 'Magangué', 'Turbaco'],
  Boyacá: ['Tunja', 'Chiquinquirá', 'Duitama', 'Paipa', 'Puerto Boyacá', 'Sogamoso'],
  Caldas: ['Manizales', 'Chinchiná', 'La Dorada', 'Riosucio', 'Villamaría'],
  Caquetá: ['Florencia'],
  Casanare: ['Yopal', 'Aguazul', 'Villanueva'],
  Cauca: ['Popayán', 'Puerto Tejada', 'Santander de Quilichao'],
  Cesar: ['Valledupar', 'Agustín Codazzi', 'Aguachica', 'Bosconia', 'Curumaní'],
  Chocó: ['Quibdó'],
  Córdoba: ['Montería', 'Cereté', 'Lorica', 'Montelíbano', 'Planeta Rica', 'Sahagún'],
  Cundinamarca: [
    'Cajicá', 'Chía', 'Cota', 'Facatativá', 'Funza', 'Fusagasugá', 'Gachancipá', 'Girardot', 'La Calera',
    'La Mesa', 'Madrid', 'Mosquera', 'Sibaté', 'Soacha', 'Sopó', 'Tabio', 'Tenjo', 'Tocancipá', 'Ubaté',
    'Villeta', 'Zipaquirá',
  ],
  Guainía: ['Inírida'],
  Guaviare: ['San José del Guaviare'],
  Huila: ['Neiva', 'Garzón', 'La Plata', 'Pitalito'],
  'La Guajira': ['Riohacha', 'Maicao', 'San Juan del Cesar', 'Uribia'],
  Magdalena: ['Santa Marta', 'Ciénaga', 'El Banco', 'Fundación'],
  Meta: ['Villavicencio', 'Acacías', 'Granada', 'Puerto Gaitán', 'Puerto López'],
  Nariño: ['Pasto', 'Ipiales', 'Tumaco', 'Túquerres'],
  'Norte de Santander': ['Cúcuta', 'Los Patios', 'Ocaña', 'Pamplona', 'Villa del Rosario'],
  Putumayo: ['Mocoa', 'Orito', 'Puerto Asís'],
  Quindío: ['Armenia', 'Calarcá', 'La Tebaida', 'Montenegro', 'Quimbaya'],
  Risaralda: ['Pereira', 'Dosquebradas', 'La Virginia', 'Santa Rosa de Cabal'],
  'San Andrés y Providencia': ['San Andrés'],
  Santander: ['Bucaramanga', 'Barrancabermeja', 'Floridablanca', 'Girón', 'Piedecuesta', 'San Gil', 'Socorro'],
  Sucre: ['Sincelejo', 'Corozal', 'Sampués'],
  Tolima: ['Ibagué', 'Chaparral', 'Espinal', 'Honda', 'Líbano', 'Mariquita', 'Melgar'],
  'Valle del Cauca': [
    'Cali', 'Buenaventura', 'Buga', 'Candelaria', 'Cartago', 'Florida', 'Jamundí', 'Palmira', 'Sevilla',
    'Tuluá', 'Yumbo', 'Zarzal',
  ],
  Vaupés: ['Mitú'],
  Vichada: ['Puerto Carreño'],
};

/** Todas las ciudades, en una sola lista */
export const CIUDADES = Object.values(CIUDADES_POR_DEPARTAMENTO).flat();

const sinTildes = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const POR_CLAVE = new Map(CIUDADES.map((c) => [sinTildes(c), c]));

/**
 * Devuelve el nombre oficial de la lista para un texto escrito a mano
 * ("medellin" -> "Medellín"), o null si no está en la lista.
 */
export function ciudadOficial(texto) {
  return POR_CLAVE.get(sinTildes(texto)) || null;
}

/** ¿El valor es exactamente una ciudad de la lista? */
export function esCiudadDeLaLista(valor) {
  return CIUDADES.includes(String(valor ?? '').trim());
}
