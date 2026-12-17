// ============================================================
// lib/microsoftGraph.js — Token de aplicación de Microsoft Graph
// (client credentials) con caché en memoria.
//
// Lo usan el correo por Graph (lib/notificaciones.js) y el almacenamiento
// de archivos en SharePoint (lib/almacenamiento/sharepoint.js). Por
// defecto ambos usan el mismo registro de app de Entra ID:
//   MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET
// Si TI prefiere un registro aparte para SharePoint, se dan
// SHAREPOINT_CLIENT_ID / SHAREPOINT_CLIENT_SECRET (y opcionalmente
// SHAREPOINT_TENANT_ID); si faltan, se usan los MS_*.
//
// Importante: este archivo no importa nada del proyecto (ni usa
// importaciones sin extensión) para que el script de migración
// (scripts/migrar-almacenamiento-sharepoint.mjs) lo pueda cargar con
// node directamente.
// ============================================================

export const GRAPH_URL = 'https://graph.microsoft.com/v1.0';

// Un token por (tenant, cliente): { valor, expira }
const cache = new Map();

/** Credenciales del correo (MS_*). */
export function credencialesCorreo() {
  return {
    tenant: process.env.MS_TENANT_ID || '',
    cliente: process.env.MS_CLIENT_ID || '',
    secreto: process.env.MS_CLIENT_SECRET || '',
  };
}

/** Credenciales de SharePoint: las propias si están, si no las del correo. */
export function credencialesSharepoint() {
  const correo = credencialesCorreo();
  const propias = process.env.SHAREPOINT_CLIENT_ID && process.env.SHAREPOINT_CLIENT_SECRET;
  return {
    tenant: process.env.SHAREPOINT_TENANT_ID || correo.tenant,
    cliente: propias ? process.env.SHAREPOINT_CLIENT_ID : correo.cliente,
    secreto: propias ? process.env.SHAREPOINT_CLIENT_SECRET : correo.secreto,
  };
}

export const credencialesCompletas = (c) => Boolean(c?.tenant && c?.cliente && c?.secreto);

/**
 * Token de aplicación para https://graph.microsoft.com (.default: trae
 * todos los permisos de aplicación que TI consintió para ese registro).
 * @param {{tenant: string, cliente: string, secreto: string}} credenciales
 */
export async function obtenerTokenGraph(credenciales = credencialesCorreo()) {
  const { tenant, cliente, secreto } = credenciales;
  if (!credencialesCompletas(credenciales)) throw new Error('Microsoft Graph no está configurado (tenant, cliente y secreto).');
  const clave = `${tenant}|${cliente}`;
  const guardado = cache.get(clave);
  if (guardado && guardado.expira > Date.now() + 60_000) return guardado.valor;

  const resp = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cliente,
      client_secret: secreto,
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    }),
  });
  const data = await resp.json().catch(() => ({}));
  // Solo el código y la descripción del error: nunca el secreto ni el token
  if (!resp.ok) throw new Error(`Token de Microsoft falló (${resp.status}): ${data.error_description || data.error || ''}`);

  cache.set(clave, { valor: data.access_token, expira: Date.now() + Number(data.expires_in || 3600) * 1000 });
  return data.access_token;
}

/** Solo pruebas: olvida los tokens guardados. */
export function olvidarTokensGraph() {
  cache.clear();
}
