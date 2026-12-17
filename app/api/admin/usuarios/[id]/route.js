// ============================================================
// API: /api/admin/usuarios/[id]
// PATCH  -> Actualiza rol, negocios asignados, estado y Servicios ADM
//           ('principal' | 'respaldo' | null; solo admin, y solo para
//           usuarios con rol admin).
//
// generar_enlace_contrasena -> devuelve el enlace (sin enviar correo) para
//           compartirlo por WhatsApp cuando el correo no llega.
//
// El COORDINADOR puede: agregar negocios (de los suyos) a coordinadores y
// auxiliares, desbloquear y enviar/generar el enlace de contraseña. NO puede
// quitar permisos (cambiar rol, quitar negocios, desactivar, eliminar)
// ni tocar a los administradores. Todo lo demás es solo del admin.
// DELETE -> Elimina al usuario de Auth, perfiles y asignaciones.
// ============================================================
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requerirSesion } from '@/lib/auth';
import { ROLES, usaNegociosAsignados } from '@/lib/roles';
import { obtenerAlcance } from '@/lib/alcance';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';


export async function PATCH(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request, ['admin', 'coordinador']);
  if (errorSesion) return errorSesion;
  const perfilSesion = sesion.perfil;
  const esAdmin = perfilSesion.rol === 'admin';
  const prohibido = (mensaje) => NextResponse.json({ error: mensaje }, { status: 403 });

  try {
    const { id } = params;
    const body = await request.json();
    const { rol, activo, desbloquear, negocios_ids, password, servicios_adm: serviciosAdm } = body;

    const { data: destino } = await supabaseAdmin
      .from('perfiles')
      .select('id, correo, rol, activo, perfil_negocios ( negocio_id )')
      .eq('id', id)
      .maybeSingle();
    if (!destino) return NextResponse.json({ error: 'Usuario no encontrado.' }, { status: 404 });

    if (!esAdmin) {
      if (destino.rol === 'admin') return prohibido('Un coordinador no puede modificar administradores.');
      if (destino.rol === 'sst') return prohibido('Un coordinador no puede modificar usuarios SST.');
      if (destino.id === perfilSesion.id) return prohibido('No puedes modificar tus propios permisos.');
      if (rol !== undefined && rol !== destino.rol) return prohibido('Solo un administrador cambia el rol.');
      if (activo !== undefined || password || serviciosAdm !== undefined) {
        return prohibido('Solo un administrador activa, desactiva o cambia contraseñas.');
      }
      // El enlace que se MUESTRA en pantalla deja entrar como esa persona:
      // solo un administrador lo genera (el que se envía al correo sí puede)
      if (body.generar_enlace_contrasena) {
        return prohibido('Solo un administrador genera el enlace para compartir. Usa "Enviar enlace al correo".');
      }
      // Solo usuarios de sus mismos negocios (no de otras operaciones)
      const actuales = (destino.perfil_negocios || []).map((pn) => pn.negocio_id);
      const { ids: misNegocios } = await obtenerAlcance(perfilSesion);
      if (actuales.some((n) => !misNegocios.includes(n))) {
        return prohibido('Ese usuario tiene negocios que no son tuyos; pídeselo a un administrador.');
      }
      if (Array.isArray(negocios_ids)) {
        if (actuales.some((n) => !negocios_ids.includes(n))) {
          return prohibido('Un coordinador no puede quitar negocios; pídeselo a un administrador.');
        }
        const nuevos = negocios_ids.filter((n) => !actuales.includes(n));
        if (nuevos.some((n) => !misNegocios.includes(n))) {
          return prohibido('Solo puedes asignar negocios que tienes asignados.');
        }
      }
    }
    if (rol !== undefined && !ROLES.includes(rol)) {
      return NextResponse.json({ error: 'Rol inválido.' }, { status: 400 });
    }
    if (esAdmin && destino.id === perfilSesion.id && ((rol !== undefined && rol !== 'admin') || activo === false)) {
      return NextResponse.json({ error: 'No puedes quitarte tus propios permisos.' }, { status: 400 });
    }
    const rolFinal = rol ?? destino.rol;

    // Enviar enlace para (re)definir contraseña: sirve si la invitación
    // venció o si la persona olvidó la contraseña. Lo manda Supabase
    // (con el SMTP configurado allá) y lleva a /definir-contrasena.
    if (body.enviar_enlace_contrasena) {
      if (!destino.correo) return NextResponse.json({ error: 'Usuario no encontrado.' }, { status: 404 });
      if (!destino.activo) return NextResponse.json({ error: 'El usuario está desactivado: actívalo primero.' }, { status: 400 });
      const { error: errorEnlace } = await supabaseAdmin.auth.resetPasswordForEmail(destino.correo, {
        redirectTo: `${new URL(request.url).origin}/definir-contrasena`,
      });
      if (errorEnlace) throw errorEnlace;
      return NextResponse.json({ ok: true, mensaje: `Enlace enviado a ${destino.correo}.` });
    }

    // Plan B cuando el correo no llega (cuarentena de Microsoft, etc.):
    // Supabase genera el mismo enlace de un solo uso pero NO lo envía; se lo
    // mostramos a quien administra para que lo comparta por WhatsApp.
    // Lleva el código (token_hash) en la URL; /definir-contrasena lo
    // verifica solo al guardar la contraseña.
    if (body.generar_enlace_contrasena) {
      if (!destino.correo) return NextResponse.json({ error: 'Usuario no encontrado.' }, { status: 404 });
      if (!destino.activo) return NextResponse.json({ error: 'El usuario está desactivado: actívalo primero.' }, { status: 400 });
      const { data: enlace, error: errorEnlace } = await supabaseAdmin.auth.admin.generateLink({
        type: 'recovery',
        email: destino.correo,
      });
      if (errorEnlace) throw errorEnlace;
      const url = new URL('/definir-contrasena', new URL(request.url).origin);
      url.searchParams.set('token_hash', enlace.properties.hashed_token);
      url.searchParams.set('type', 'recovery');
      return NextResponse.json({ ok: true, correo: destino.correo, enlace: url.toString() });
    }

    // 2. Desbloqueo de cuenta si aplica. El bloqueo por intentos fallidos
    //    vive en perfiles.bloqueado_hasta (ver lib/auth.js), así que hay que
    //    limpiarlo ahí; si no, el usuario seguía apareciendo "Bloqueado".
    if (desbloquear) {
      await supabaseAdmin.auth.admin.updateUserById(id, { ban_duration: 'none' });
      const { error: errorDesbloqueo } = await supabaseAdmin
        .from('perfiles')
        .update({ bloqueado_hasta: null, intentos_fallidos: 0 })
        .eq('id', id);
      if (errorDesbloqueo) throw errorDesbloqueo;
    }

    // 3. Actualización de contraseña si se proporciona
    if (password) {
      const { error: passError } = await supabaseAdmin.auth.admin.updateUserById(id, { password });
      if (passError) throw passError;
    }

    // 4. Actualización del perfil (Rol, Estado). El área (T1/T2) era de
    //    los jefes; los coordinadores trabajan con negocios asignados.
    const datosPerfil = {};
    if (rol !== undefined) datosPerfil.rol = rol;
    if (rol !== undefined) datosPerfil.area = null;
    if (activo !== undefined) datosPerfil.activo = activo;

    // Servicios ADM: persona principal o respaldo (tienen permisos de admin)
    if (serviciosAdm !== undefined) {
      if (!esAdmin) return prohibido('Solo un administrador asigna Servicios ADM.');
      if (![null, 'principal', 'respaldo'].includes(serviciosAdm)) {
        return NextResponse.json({ error: 'Servicios ADM inválido.' }, { status: 400 });
      }
      if (serviciosAdm) {
        if (rolFinal !== 'admin') {
          return NextResponse.json({ error: 'Servicios ADM es solo para usuarios con rol admin.' }, { status: 400 });
        }
      }
      datosPerfil.servicios_adm = serviciosAdm;
    }
    // Si deja de ser admin, deja de ser de Servicios ADM
    if (rol !== undefined && rol !== 'admin') datosPerfil.servicios_adm = null;

    if (Object.keys(datosPerfil).length > 0) {
      const { error: errorPerfil } = await supabaseAdmin
        .from('perfiles')
        .update(datosPerfil)
        .eq('id', id);

      if (errorPerfil) throw errorPerfil;
    }

    // 5. Negocios asignados (coordinadores y auxiliares). Admin y SST ven
    //    todo: si pasan a uno de esos roles, se le limpian.
    if (Array.isArray(negocios_ids) || !usaNegociosAsignados(rolFinal)) {
      const ids = !usaNegociosAsignados(rolFinal) ? [] : [...new Set(negocios_ids || [])];
      await supabaseAdmin.from('perfil_negocios').delete().eq('perfil_id', id);
      if (ids.length > 0) {
        const { error: errorNegocios } = await supabaseAdmin
          .from('perfil_negocios')
          .insert(ids.map((negocio_id) => ({ perfil_id: id, negocio_id })));
        if (errorNegocios) throw errorNegocios;
      }
    }

    return NextResponse.json({ ok: true, mensaje: 'Usuario actualizado correctamente.' });
  } catch (err) {
    console.error('Error en PATCH /api/admin/usuarios/[id]:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(request, props) {
  const params = await props.params; // Next 16: params llega como promesa
  const { error: errorSesion, sesion } = await requerirSesion(request, ['admin']);
  if (errorSesion) return errorSesion;
  const perfilSesion = sesion.perfil;

  try {
    const { id } = params;

    if (id === perfilSesion?.id) {
      return NextResponse.json({ error: 'No puedes eliminar tu propia cuenta.' }, { status: 400 });
    }

    // Limpieza en orden por claves foráneas
    await supabaseAdmin.from('perfil_negocios').delete().eq('perfil_id', id);
    await supabaseAdmin.from('perfiles').delete().eq('id', id);

    const { error: authError } = await supabaseAdmin.auth.admin.deleteUser(id);
    if (authError) throw authError;

    return NextResponse.json({ ok: true, mensaje: 'Usuario eliminado exitosamente.' });
  } catch (err) {
    console.error('Error en DELETE /api/admin/usuarios/[id]:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}