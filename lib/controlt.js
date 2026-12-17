// ============================================================
// LIB: lib/controlt.js — Cliente de Autenticación ControlT
// ============================================================

let tokenCached = null;
let tokenExpiresAt = null;

export async function obtenerTokenControlT() {
  const ahora = new Date();

  // Reutilizar token si aún es válido
  if (tokenCached && tokenExpiresAt && ahora < tokenExpiresAt) {
    return tokenCached;
  }

  const username = process.env.CONTROLT_USERNAME;
  const password = process.env.CONTROLT_PASSWORD;

  // Si no hay credenciales configuradas en .env.local, devolvemos null para intentar la API pública directamente
  if (!username || !password) {
    console.warn('Advertencia: CONTROLT_USERNAME o CONTROLT_PASSWORD no están definidos en .env.local');
    return null;
  }

  try {
    const res = await fetch(process.env.CONTROLT_AUTH_URL || "https://integrations.controlt.io/Auth/login", {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        Username: username,
        Password: password,
      }),
      cache: 'no-store',
    });

    if (!res.ok) {
      console.error(`ControlT Auth HTTP Error: ${res.status}`);
      return null;
    }

    const data = await res.json();
    const token = data.token || data.access_token || data.data?.token || data.result;

    if (!token) return null;

    tokenCached = token;
    tokenExpiresAt = new Date(ahora.getTime() + 55 * 60 * 1000); // 55 minutos
    return tokenCached;
  } catch (err) {
    console.error('Error durante la autenticación con ControlT:', err);
    return null; // Devuelve null en lugar de romper el backend
  }
}