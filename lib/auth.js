// ============================================================
// lib/auth.js — Núcleo de autenticación y autorización
//
// DISEÑO: usamos Supabase Auth (auth.users) para contraseñas y
// sesiones — nunca guardamos ni comparamos contraseñas nosotros
// mismos, eso lo hace Supabase de forma segura. Nuestra tabla
// `perfiles` guarda el ROL (admin/coordinador/auxiliar), el ÁREA (T1/T2,
// null para admin = todas) y el control de bloqueo por intentos
// fallidos.
//
// La sesión viaja en una cookie httpOnly llamada "sesion_token"
// (el access_token de Supabase). httpOnly = JavaScript del navegador
// NO puede leerla (protege contra robo de token vía XSS).
// ============================================================

import { supabaseAdmin } from './supabaseAdmin';
import { COOKIE_TOKEN, DURACION_SESION_SEGUNDOS } from './sesionCookies';
import { ROLES_GESTION, veTodasLasOperaciones } from './roles';

export const NOMBRE_COOKIE_SESION = COOKIE_TOKEN;
export { DURACION_SESION_SEGUNDOS }; // 4 horas (proxy.js renueva el token mientras tanto)
const MAX_INTENTOS_FALLIDOS = 3;
const MINUTOS_BLOQUEO = 30;

/**
 * Núcleo compartido: valida un token de acceso contra Supabase Auth
 * y trae el perfil (rol, estado activo) asociado.
 */
async function obtenerSesionPorToken(token) {
  if (!token) return null;

  const { data: userData, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !userData?.user) return null;

  const { data: perfil } = await supabaseAdmin
    .from('perfiles')
    .select('*')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (!perfil || !perfil.activo) return null;

  return { usuario: userData.user, perfil };
}

/**
 * Variante para usar en API Routes (recibe el NextRequest, que trae
 * sus propias cookies con .cookies.get()).
 */
export async function obtenerSesion(request) {
  const token = request.cookies.get(NOMBRE_COOKIE_SESION)?.value;
  return obtenerSesionPorToken(token);
}

/**
 * Variante para usar en Server Components / layouts (donde las
 * cookies se leen con next/headers cookies(), no desde un request).
 */
export async function obtenerSesionServerComponent(cookieStore) {
  const token = cookieStore.get(NOMBRE_COOKIE_SESION)?.value;
  return obtenerSesionPorToken(token);
}

/**
 * Helper de una línea para usar al inicio de cualquier ruta API
 * protegida:
 *
 *   const { error, sesion } = await requerirSesion(request);
 *   if (error) return error;
 *
 * `rolesPermitidos` restringe además por rol (ej: ['admin','coordinador'] para
 * gestión de usuarios). Por defecto acepta los 3 roles de gestión: el
 * perfil SST (solo dashboard) entra únicamente donde se pase
 * ROLES_DASHBOARD (lib/roles.js).
 */
export async function requerirSesion(request, rolesPermitidos = ROLES_GESTION) {
  const sesion = await obtenerSesion(request);

  if (!sesion) {
    return { error: Response.json({ error: 'No autenticado. Inicia sesión de nuevo.' }, { status: 401 }) };
  }
  if (!rolesPermitidos.includes(sesion.perfil.rol)) {
    return { error: Response.json({ error: 'No tienes permisos para esta acción.' }, { status: 403 }) };
  }
  return { sesion };
}

/**
 * ¿Este perfil ve TODAS las áreas, o solo la suya?
 * Solo 'admin' ve todo; 'coordinador' y 'auxiliar' quedan limitados.
 */
export function veTodasLasAreas(perfil) {
  return veTodasLasOperaciones(perfil.rol);
}

/**
 * Aplica el filtro de área a una consulta de Supabase cuando corresponde.
 * Úsalo así, sobre cualquier query que tenga (directa o indirectamente)
 * una columna de área accesible:
 *
 *   let query = supabaseAdmin.from('vista_documentos_por_vencer').select('*');
 *   query = aplicarFiltroArea(query, sesion.perfil, 'negocio_area');
 *
 * Si el perfil es admin, no filtra nada (ve todas las áreas).
 * Si es coordinador/auxiliar, solo deja pasar filas de SU área.
 */
export function aplicarFiltroArea(query, perfil, columnaArea = 'area') {
  if (veTodasLasAreas(perfil)) return query;
  return query.eq(columnaArea, perfil.area);
}

/**
 * Registra un intento de login (exitoso o no) en el historial, y
 * aplica la regla de bloqueo: 3 intentos fallidos seguidos bloquean
 * la cuenta por 30 minutos.
 */
export async function registrarIntentoLogin({ correo, perfil, exitoso, motivo, contar = true }) {
  await supabaseAdmin.from('historial_login').insert({
    correo,
    usuario_id: perfil?.id || null,
    exitoso,
    motivo: motivo || null,
  });

  if (!perfil || !contar) return; // sin perfil (correo no existe) o intento que no suma al bloqueo

  if (exitoso) {
    // Login correcto: reiniciamos el contador de intentos fallidos
    await supabaseAdmin
      .from('perfiles')
      .update({ intentos_fallidos: 0, bloqueado_hasta: null })
      .eq('id', perfil.id);
    return;
  }

  const nuevosIntentos = (perfil.intentos_fallidos || 0) + 1;
  const cambios = { intentos_fallidos: nuevosIntentos };

  if (nuevosIntentos >= MAX_INTENTOS_FALLIDOS) {
    // Se alcanzó el máximo: bloqueamos la cuenta por un tiempo, y
    // reiniciamos el contador para que al desbloquearse empiece limpio
    cambios.bloqueado_hasta = new Date(Date.now() + MINUTOS_BLOQUEO * 60 * 1000).toISOString();
    cambios.intentos_fallidos = 0;
  }

  await supabaseAdmin.from('perfiles').update(cambios).eq('id', perfil.id);
}

/**
 * Verifica si un perfil está actualmente bloqueado por intentos
 * fallidos (y si el bloqueo ya venció, lo considera libre otra vez).
 */
export function estaBloqueado(perfil) {
  if (!perfil?.bloqueado_hasta) return false;
  return new Date(perfil.bloqueado_hasta) > new Date();
}

