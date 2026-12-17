-- ============================================================
-- Migración 2026-12a: quién y cuándo se rechazó un vehículo
-- (Control de operaciones → "Rechazado por X · fecha", igual que
-- "InfoLAFT solicitado por").
--
-- Se llena al rechazar desde Control de operaciones, al rechazar un
-- documento del registro y cuando Validiti lo rechaza (NO CUMPLE).
-- Se limpia al reabrir el registro.
-- ============================================================

alter table vehiculos add column if not exists rechazado_por text;
alter table vehiculos add column if not exists rechazado_en timestamptz;

-- Los que YA están rechazados: se toma el último correo de rechazo del
-- monitor de correos ("Rechazado por: X" en el texto del mensaje).
update vehiculos v
set rechazado_en = n.enviado_en,
    rechazado_por = nullif(trim(substring(n.mensaje from 'Rechazado por: ([^\n]+)')), '')
from (
  select distinct on (referencia_id) referencia_id, enviado_en, mensaje
  from notificaciones
  where tipo = 'vehiculo_rechazado' and referencia_id is not null
  order by referencia_id, enviado_en desc
) n
where n.referencia_id = v.id
  and v.estado_validacion = 'rechazado'
  and v.rechazado_en is null;
