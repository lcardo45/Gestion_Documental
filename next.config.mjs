// ============================================================
// Configuración de Next.js
// Paquetes que se cargan tal cual desde node_modules en el servidor (no
// se empaquetan): tesseract.js arranca workers con rutas propias y
// pdf-parse se importa por su archivo interno (ver lib/ocr.js).
//
// outputFileTracingIncludes: el archivo de localidades se lee con fs en
// tiempo de ejecución (lib/localidades.js); se declara aquí para que
// Vercel lo incluya en la función del seguimiento en ruta.
//
// Cabeceras de seguridad (todas las páginas):
//   - CSP: el navegador solo carga código, estilos e imágenes de la
//     propia app, de Supabase (documentos con enlace firmado), de unpkg
//     (Leaflet del mapa) y de OpenStreetMap (mapa). Solo en producción:
//     en desarrollo Next necesita 'unsafe-eval'.
//   - HSTS: siempre HTTPS.  - nosniff: no adivinar tipos de archivo.
//   - frame-ancestors / X-Frame-Options: nadie puede meter la app en un
//     iframe (evita "clickjacking").
//   - Referrer-Policy y Permissions-Policy: no se filtran URLs a otros
//     sitios ni se piden cámara, micrófono o ubicación.
//   - Las APIs nunca se guardan en caché (datos personales).
//
// Archivos en SharePoint (lib/almacenamiento, ALMACENAMIENTO=sharepoint):
//   - connect-src suma SharePoint: el navegador sube los archivos directo
//     a la sesión de carga de Graph. Se usa SHAREPOINT_HOST si está (ej.
//     opperar.sharepoint.com) o *.sharepoint.com. Estas cabeceras se arman
//     al compilar: si se cambia ALMACENAMIENTO hay que volver a desplegar.
//   - Las rutas que entregan el archivo (ver ARCHIVOS) llevan su propia
//     CSP de "solo archivo" (sin scripts) y se dejan enmarcar SOLO por la
//     propia app (frame-ancestors 'self'): el visor /ver-documento/[id]
//     del perfil SST muestra el PDF en un iframe.
// ============================================================
const esProduccion = process.env.NODE_ENV === 'production';

// Solo el proyecto de Supabase de esta app (no cualquier *.supabase.co)
let supabase = 'https://*.supabase.co';
try {
  if (process.env.SUPABASE_URL) supabase = new URL(process.env.SUPABASE_URL).origin;
} catch {
  /* se queda el comodín */
}

const conSharepoint = String(process.env.ALMACENAMIENTO || '').trim().toLowerCase() === 'sharepoint';
const hostSharepoint = /^[a-z0-9-]+\.sharepoint\.com$/i.test(process.env.SHAREPOINT_HOST || '')
  ? `https://${process.env.SHAREPOINT_HOST}`
  : 'https://*.sharepoint.com';
const conectar = conSharepoint ? `${supabase} ${hostSharepoint}` : supabase;

const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://unpkg.com",
  "style-src 'self' 'unsafe-inline' https://unpkg.com",
  `img-src 'self' data: blob: ${supabase} https://*.tile.openstreetmap.org https://unpkg.com`,
  "font-src 'self' data:",
  `connect-src 'self' ${conectar}`,
  `frame-src 'self' blob: ${supabase}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  'upgrade-insecure-requests',
].join('; ');

const cabecerasSeguridad = [
  ...(esProduccion ? [{ key: 'Content-Security-Policy', value: csp }] : []),
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

// Rutas que entregan archivos (Supabase: redirigen a un enlace firmado;
// SharePoint: el archivo pasa por el servidor, lib/almacenamiento).
const ARCHIVOS = [
  '/api/documentos/:id/contenido',
  '/api/documentos/:id/archivo',
  '/api/mantenimientos/:id/soporte',
  '/api/plantillas/:id',
  '/api/validiti/pdf',
];
const cabecerasArchivo = [
  ...(esProduccion
    ? [
        {
          key: 'Content-Security-Policy',
          value: "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'",
        },
      ]
    : []),
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['tesseract.js', 'pdf-parse'],
  outputFileTracingIncludes: {
    '/api/dashboard/controlt': ['./data/localidades.json.gz'],
  },
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/:path*', headers: cabecerasSeguridad },
      { source: '/api/:path*', headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }] },
      // Al final: si dos reglas ponen la misma cabecera, gana la última
      ...ARCHIVOS.map((source) => ({ source, headers: cabecerasArchivo })),
    ];
  },
};

export default nextConfig;
