// ============================================================
// API: /api/auth/definir-contrasena
// POST { access_token, contrasena } -> la persona invitada elige su
// contraseña.
//
// El correo de invitación de Supabase lleva a /definir-contrasena con
// un access_token en la URL. Ese token SOLO lo tiene quien recibió el
// correo y dura ~1 hora: aquí comprobamos con Supabase a quién
// pertenece y le ponemos la contraseña a ESE usuario (nunca a otro).
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { validarContrasena } from '@/lib/validaciones';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const TIPOS_ENLACE = ['invite', 'recovery'];

export async function POST(request) {
  const { access_token: token, token_hash: tokenHash, tipo, contrasena } = await request.json().catch(() => ({}));

  const conHash = typeof tokenHash === 'string' && tokenHash && TIPOS_ENLACE.includes(tipo);
  if (!conHash && (!token || typeof token !== 'string')) {
    return NextResponse.json({ error: 'El enlace no es válido. Pide una invitación nueva.' }, { status: 400 });
  }
  const errorContrasena = validarContrasena(contrasena);
  if (errorContrasena) return NextResponse.json({ error: errorContrasena }, { status: 400 });

  // ¿De quién es el enlace? (Supabase verifica firma y vencimiento)
  // - token_hash: el código de un solo uso se gasta AQUÍ, cuando la
  //   persona pulsa "Guardar". Los escáneres de correo (Microsoft
  //   Defender / Safe Links) abren el enlace antes que la persona; con
  //   este método solo abren la página y no gastan el código.
  // - access_token: enlace clásico de Supabase (ya verificado al abrirlo).
  let data;
  let error;
  if (conHash) {
    const clienteVerificacion = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    ({ data, error } = await clienteVerificacion.auth.verifyOtp({ token_hash: tokenHash, type: tipo }));
  } else {
    ({ data, error } = await supabaseAdmin.auth.getUser(token));
  }
  if (error || !data?.user) {
    return NextResponse.json(
      { error: 'El enlace venció o ya se usó. Pide al administrador que te envíe una invitación nueva.' },
      { status: 401 }
    );
  }

  const { data: perfil } = await supabaseAdmin
    .from('perfiles')
    .select('id, activo')
    .eq('id', data.user.id)
    .maybeSingle();
  if (!perfil) return NextResponse.json({ error: 'Tu usuario no tiene un perfil asignado. Contacta a un administrador.' }, { status: 403 });
  if (!perfil.activo) return NextResponse.json({ error: 'Esta cuenta está desactivada. Contacta a un administrador.' }, { status: 403 });

  const { error: errorClave } = await supabaseAdmin.auth.admin.updateUserById(data.user.id, { password: contrasena });
  if (errorClave) {
    console.error('Error definiendo contraseña:', errorClave.message);
    return NextResponse.json({ error: 'No se pudo guardar la contraseña. Intenta de nuevo.' }, { status: 500 });
  }

  // Contraseña nueva = cuenta desbloqueada y sin intentos fallidos
  await supabaseAdmin.from('perfiles').update({ intentos_fallidos: 0, bloqueado_hasta: null }).eq('id', perfil.id);

  return NextResponse.json({ ok: true, correo: data.user.email });
}
