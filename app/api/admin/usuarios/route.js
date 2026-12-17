// ============================================================
// API: /api/admin/usuarios
// Accesible por 'admin' y 'coordinador'.
//
// GET  -> lista los usuarios internos (admin, coordinador, auxiliar).
//         El coordinador los ve, pero no puede modificar a los admin.
// POST -> invita un usuario nuevo por correo. Usamos
//         supabase.auth.admin.inviteUserByEmail: le manda un correo
//         con un link para que la persona ELIJA su propia contraseña
//         (así el admin nunca conoce ni transmite contraseñas de
//         nadie, más seguro que "crear con contraseña temporal").
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { obtenerAlcance } from '@/lib/alcance';
import { ROLES, usaNegociosAsignados } from '@/lib/roles';
import { validarCorreo, validarNombre } from '@/lib/validaciones';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const { error } = await requerirSesion(request, ['admin', 'coordinador']);
  if (error) return error;

  // Traemos también los negocios asignados (coordinadores y auxiliares).
  // Antes no se pedían, por eso al cambiar la operación/negocio de un
  // perfil el cambio sí se guardaba pero la tabla seguía mostrando el
  // valor por defecto ("T1" / "Sin negocios").
  const { data, error: errorDb } = await supabaseAdmin
    .from('perfiles')
    .select(`
      id, correo, nombre_completo, rol, area, servicios_adm, activo, intentos_fallidos, bloqueado_hasta, creado_en,
      perfil_negocios ( negocios ( id, nombre, ciudad, area ) )
    `)
    .order('creado_en', { ascending: false });

  if (errorDb) return NextResponse.json({ error: errorDb.message }, { status: 500 });

  const usuarios = (data || []).map(({ perfil_negocios, ...u }) => ({
    ...u,
    negocios_asignados: (perfil_negocios || []).map((pn) => pn.negocios).filter(Boolean),
  }));

  return NextResponse.json({ usuarios });
}

export async function POST(request) {
  const { error, sesion } = await requerirSesion(request, ['admin', 'coordinador']);
  if (error) return error;
  const miPerfil = sesion.perfil;

  const { correo, nombre_completo, rol, negocios_ids } = await request.json();

  if (!correo || !nombre_completo || !ROLES.includes(rol)) {
    return NextResponse.json(
      { error: "Faltan datos o el rol no es válido (debe ser 'admin', 'coordinador', 'auxiliar' o 'sst')." },
      { status: 400 }
    );
  }
  const errorDatos = validarCorreo(correo, { obligatorio: true }) || validarNombre(nombre_completo);
  if (errorDatos) return NextResponse.json({ error: errorDatos }, { status: 400 });

  // El coordinador crea coordinadores y auxiliares, nunca administradores
  // ni SST (el SST ve todas las operaciones)
  if (miPerfil.rol === 'coordinador' && !usaNegociosAsignados(rol)) {
    return NextResponse.json({ error: 'Un coordinador solo crea coordinadores y auxiliares.' }, { status: 403 });
  }

  // Admin y SST ven todas las operaciones: no llevan negocios asignados
  const idsNegocios = usaNegociosAsignados(rol) && Array.isArray(negocios_ids) ? [...new Set(negocios_ids)] : [];
  if (usaNegociosAsignados(rol) && idsNegocios.length === 0) {
    return NextResponse.json({ error: 'Asigna al menos un negocio u operación.' }, { status: 400 });
  }
  // ...y solo con negocios que él mismo tiene asignados
  if (miPerfil.rol === 'coordinador') {
    const { ids } = await obtenerAlcance(miPerfil);
    if (idsNegocios.some((id) => !ids.includes(id))) {
      return NextResponse.json({ error: 'Solo puedes asignar negocios que tienes asignados.' }, { status: 403 });
    }
  }

  const correoNormalizado = correo.toLowerCase().trim();

  // Si el correo ya tiene usuario, no se invita de nuevo: Supabase devolvería
  // el MISMO usuario (si la invitación sigue pendiente) y el perfil chocaría
  // con el existente. Para reenviar está "Enviar enlace al correo".
  const { data: yaExiste } = await supabaseAdmin
    .from('perfiles')
    .select('id, nombre_completo, activo')
    .eq('correo', correoNormalizado)
    .maybeSingle();
  if (yaExiste) {
    return NextResponse.json(
      {
        error:
          `${correoNormalizado} ya tiene usuario (${yaExiste.nombre_completo}${yaExiste.activo ? '' : ', desactivado'}). ` +
          'Si no le llegó la invitación, búscalo en la lista y usa "Enviar enlace al correo".',
      },
      { status: 409 }
    );
  }

  // 1) Creamos el usuario en Supabase Auth e invitamos por correo.
  //    El correo lo envía Supabase (o tu SMTP configurado, ver README).
  //    El enlace del correo lleva a /definir-contrasena de ESTE mismo
  //    dominio (localhost, Preview o producción). Ese dominio debe estar
  //    en Supabase -> Authentication -> URL Configuration -> Redirect URLs.
  const urlDefinir = `${new URL(request.url).origin}/definir-contrasena`;
  const { data, error: errorInvite } = await supabaseAdmin.auth.admin.inviteUserByEmail(correoNormalizado, {
    redirectTo: urlDefinir,
  });

  if (errorInvite) {
    return NextResponse.json({ error: errorInvite.message }, { status: 500 });
  }

  // 2) Creamos su perfil (rol) ligado al id que generó Supabase Auth
  const { data: perfil, error: errorPerfil } = await supabaseAdmin
    .from('perfiles')
    .insert({
      id: data.user.id,
      correo: correoNormalizado,
      nombre_completo,
      rol,
      area: null,
    })
    .select()
    .single();

  if (errorPerfil) {
    // Ya había un perfil con ese id (dos invitaciones al tiempo): NO se borra
    // nada, ese usuario es válido.
    if (errorPerfil.code === '23505') {
      return NextResponse.json(
        { error: `${correoNormalizado} ya tiene usuario. Búscalo en la lista y usa "Enviar enlace al correo".` },
        { status: 409 }
      );
    }
    // Si falla crear el perfil, deshacemos la invitación para no dejar
    // un usuario de Auth "huérfano" sin perfil
    await supabaseAdmin.auth.admin.deleteUser(data.user.id).catch(() => {});
    return NextResponse.json({ error: 'No se pudo crear el perfil del usuario.' }, { status: 500 });
  }

  // 3) Negocios asignados (coordinadores y auxiliares)
  if (idsNegocios.length > 0) {
    const { error: errorNegocios } = await supabaseAdmin
      .from('perfil_negocios')
      .insert(idsNegocios.map((negocio_id) => ({ perfil_id: perfil.id, negocio_id })));
    if (errorNegocios) {
      return NextResponse.json(
        { error: `Usuario creado, pero no se pudieron asignar los negocios: ${errorNegocios.message}` },
        { status: 500 }
      );
    }
  }

  return NextResponse.json({ perfil }, { status: 201 });
}
