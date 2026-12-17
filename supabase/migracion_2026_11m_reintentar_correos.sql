-- ============================================================
-- MIGRACIÓN 2026-11m — Reintentar correos que fallaron.
--
-- Guarda el HTML del correo SOLO cuando el envío falla, para poder
-- reenviarlo igual desde el monitor de correos (/admin/correos).
-- Cuando el reintento sale bien, el HTML se borra: los correos
-- enviados no guardan HTML, así la tabla no crece.
--
-- `reintentos` cuenta cuántas veces se reintentó a mano.
--
-- Se puede ejecutar más de una vez.
-- ============================================================

alter table notificaciones add column if not exists html text;
alter table notificaciones add column if not exists reintentos integer not null default 0;

create index if not exists idx_notificaciones_fallidas
  on notificaciones(enviado_en desc)
  where estado <> 'enviado';
