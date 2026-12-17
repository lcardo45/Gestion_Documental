-- ============================================================
-- MIGRACIÓN 2026-11e — Validiti asíncrono.
--
-- La API de Validiti no responde de inmediato: se crea la verificación
-- (verificationId) y el resultado llega minutos después, por callback
-- o consultándolo (polling). Mientras tanto la consulta queda
-- "pendiente". Si Validiti reintenta una fuente caída, el resultado
-- llega otra vez y REEMPLAZA al anterior (mismo verification_id).
--
-- Correr DESPUÉS de 2026_11d. Se puede ejecutar más de una vez.
-- ============================================================

alter table consultas_validiti drop constraint if exists consultas_validiti_resultado_check;
alter table consultas_validiti add constraint consultas_validiti_resultado_check
  check (resultado in ('pendiente','aprobado','aprobado_con_alertas','rechazado','error','no_configurado'));

alter table consultas_validiti add column if not exists verification_id bigint;
alter table consultas_validiti add column if not exists process text;
alter table consultas_validiti add column if not exists veredicto text;            -- APTO / NO_APTO tal cual
alter table consultas_validiti add column if not exists ultimo_sondeo_en timestamptz;
alter table consultas_validiti add column if not exists resuelto_en timestamptz;

-- Un mismo verification_id puede servir a dos registros (conductor que
-- es el mismo propietario), por eso el índice no es único.
create index if not exists idx_consultas_validiti_verificacion on consultas_validiti(verification_id);
create index if not exists idx_consultas_validiti_pendientes
  on consultas_validiti(consultado_en) where resultado = 'pendiente';
