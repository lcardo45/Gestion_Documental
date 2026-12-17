-- ============================================================
-- MIGRACIÓN 2026-11i — Documento del propietario:
-- "Declaración de cumplimiento".
--
-- Queda obligatorio y sin vencimiento. Ambas cosas (y los días de
-- alerta) se ajustan después en Configuración -> Tipos de documento.
-- Como todo documento del propietario, lo aprueba un administrador.
--
-- Correr en Supabase -> SQL Editor. Se puede ejecutar más de una vez.
-- ============================================================
insert into tipos_documento (nombre, aplica_a, tiene_vencimiento, obligatorio, dias_alerta_previa)
values ('Declaración de cumplimiento', 'propietario', false, true, 5)
on conflict (nombre, aplica_a) do nothing;

-- Verificación
select nombre, aplica_a, tiene_vencimiento, obligatorio, activo
from tipos_documento
where nombre = 'Declaración de cumplimiento';
