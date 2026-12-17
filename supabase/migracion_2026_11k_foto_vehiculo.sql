-- ============================================================
-- MIGRACIÓN 2026-11k — Documento "Foto" del vehículo.
--
-- Foto actual del vehículo, para ver cómo está. Es un documento más del
-- vehículo: sale en el registro, en Actualizar documentos y en la ficha
-- del vehículo (Vehículos → Documentos), donde además se muestra la foto.
--
-- Arranca como NO obligatorio y sin vencimiento, para no dejar
-- incompletos de golpe todos los vehículos que ya existen. Se cambia en
-- Configuración → "Tipos de documento y vigencia" (casillas
-- "Obligatorio" y "Vence").
--
-- Se puede ejecutar más de una vez.
-- ============================================================

insert into tipos_documento (nombre, aplica_a, tiene_vencimiento, obligatorio, dias_alerta_previa)
values ('Foto', 'vehiculo', false, false, 5)
on conflict (nombre, aplica_a) do nothing;

-- Verificación
select nombre, aplica_a, tiene_vencimiento, obligatorio, activo
from tipos_documento
where nombre = 'Foto' and aplica_a = 'vehiculo';
