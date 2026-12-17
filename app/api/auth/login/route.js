// ============================================================
// API: /api/auth/login
// POST -> valida correo + contraseña.
//
// Reglas de seguridad aplicadas aquí:
// - Nunca decimos si el correo existe o no (mensaje de error genérico),
//   para no ayudar a un atacante a "adivinar" cuentas válidas.
// - Máximo 3 intentos fallidos seguidos -> bloquea la cuenta 30 min.
// - Máximo 30 intentos por IP cada 15 min (lib/limiteIntentos.js).
// - "Bloqueada" o "desactivada" solo se informa con la contraseña correcta.
// - La sesión dura 4 horas (cookie httpOnly, Secure, SameSite=Lax).
// - httpOnly evita que JavaScript del navegador lea el token (mitiga XSS).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { registrarIntentoLogin, estaBloqueado } from '@/lib/auth';
import { escribirCookiesSesion, DURACION_SESION_SEGUNDOS } from '@/lib/sesionCookies';
import { createClient } from '@supabase/supabase-js';
import { limitarPorIp } from '@/lib/limiteIntentos';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  // Límite por IP: frena a quien prueba muchas contraseñas o muchas cuentas
  // (30 intentos en 15 minutos alcanzan de sobra para una oficina con la misma IP)
  const bloqueoIp = await limitarPorIp(request, 'login', 30, 15);
  if (bloqueoIp) return bloqueoIp;

  const { correo, contrasena } = await request.json().catch(() => ({}));

  if (!correo || !contrasena) {
    return NextResponse.json({ error: 'Correo y contraseña son obligatorios.' }, { status: 400 });
  }

  // 1) Buscamos el perfil (para poder chequear bloqueo ANTES de gastar
  //    un intento de login contra Supabase Auth)
  const { data: perfil } = await supabaseAdmin
    .from('perfiles')
    .select('*')
    .eq('correo', correo.toLowerCase().trim())
    .maybeSingle();

  // Bloqueada o desactivada: solo se le dice a quien demuestra la
  // contraseña correcta (abajo). A los demás, el mismo mensaje genérico:
  // así no se puede averiguar qué cuentas existen.
  const bloqueado = Boolean(perfil && estaBloqueado(perfil));

  // 2) Intentamos la autenticación real contra Supabase Auth.
  //    OJO: con un cliente DESECHABLE. Antes se usaba supabaseAdmin, y
  //    signInWithPassword dejaba la sesión del usuario guardada en ese
  //    cliente compartido: desde ese momento TODAS las consultas del
  //    servidor salían con el token del usuario en vez de la llave de
  //    servicio, y cuando ese token vencía (o se cerraba sesión) todo
  //    fallaba hasta reiniciar el servidor.
  const clienteLogin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await clienteLogin.auth.signInWithPassword({ email: correo.toLowerCase().trim(), password: contrasena });

  if (error || !data?.session) {
    // Si ya está bloqueada no se suma otro intento (el bloqueo no se alarga)
    await registrarIntentoLogin({ correo, perfil, exitoso: false, motivo: bloqueado ? 'usuario_bloqueado' : 'credenciales_invalidas', contar: !bloqueado });
    // Mensaje genérico a propósito: no decimos si el correo existe o no
    return NextResponse.json({ error: 'Correo o contraseña incorrectos.' }, { status: 401 });
  }

  if (bloqueado) {
    const minutosRestantes = Math.ceil((new Date(perfil.bloqueado_hasta) - new Date()) / 60000);
    await registrarIntentoLogin({ correo, perfil, exitoso: false, motivo: 'usuario_bloqueado', contar: false });
    return NextResponse.json(
      { error: `Cuenta bloqueada temporalmente por varios intentos fallidos. Intenta de nuevo en ${minutosRestantes} minuto(s).` },
      { status: 423 }
    );
  }
  if (perfil && !perfil.activo) {
    await registrarIntentoLogin({ correo, perfil, exitoso: false, motivo: 'usuario_inactivo', contar: false });
    return NextResponse.json({ error: 'Esta cuenta está desactivada. Contacta a un administrador.' }, { status: 403 });
  }

  // Usuario válido en Supabase Auth pero sin perfil en la plataforma
  if (!perfil) {
    await registrarIntentoLogin({ correo, perfil, exitoso: false, motivo: 'sin_perfil' });
    return NextResponse.json({ error: 'Tu usuario no tiene un perfil asignado. Contacta a un administrador.' }, { status: 403 });
  }

  await registrarIntentoLogin({ correo, perfil, exitoso: true });

  // 3) Dejamos la sesión en cookies httpOnly (el navegador las manda
  //    solas, JavaScript no puede leerlas ni un ataque XSS robarlas).
  //    proxy.js renueva el token mientras duren las 4 horas.
  const respuesta = NextResponse.json({
    correo: perfil.correo,
    nombre_completo: perfil.nombre_completo,
    rol: perfil.rol,
  });

  escribirCookiesSesion(respuesta, {
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiraMs: Date.now() + DURACION_SESION_SEGUNDOS * 1000,
  });

  return respuesta;
}
