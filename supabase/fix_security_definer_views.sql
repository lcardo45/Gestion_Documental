-- ============================================================
-- FIX DE SEGURIDAD: Security Definer Views
-- Corre esto UNA VEZ en el SQL Editor de Supabase.
--
-- Por defecto, una vista en Postgres corre con los permisos de quien
-- la CREÓ (normalmente el superusuario), no de quien la CONSULTA.
-- Eso significa que aunque las tablas tengan RLS sin políticas
-- públicas, alguien con la llave pública (sb_publishable_...) podría
-- leer estas vistas igual, porque la vista "hereda" el acceso total
-- de su creador y se salta el RLS.
--
-- security_invoker = true hace que la vista respete el RLS de quien
-- la está consultando (el comportamiento correcto). Con esto, la
-- llave pública sigue sin poder ver nada (como querías), y solo el
-- backend (con la llave secreta, que bypassa RLS a propósito) puede.
-- ============================================================

alter view vista_cumplimiento_hdv set (security_invoker = true);
alter view vista_resumen_general set (security_invoker = true);
alter view vista_documentos_por_vencer set (security_invoker = true);
alter view vista_composicion_tipo_vehiculo set (security_invoker = true);
alter view vista_composicion_tipo_servicio set (security_invoker = true);
alter view vista_composicion_negocio set (security_invoker = true);
alter view vista_proximos_mantenimiento set (security_invoker = true);
alter view vista_estado_validacion_vehiculos set (security_invoker = true);
alter view vista_vencidos_por_tipo_documento set (security_invoker = true);
