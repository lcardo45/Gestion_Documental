-- ============================================================
-- Migración 2026-12e — Chatbot de WhatsApp
--   * conversaciones_whatsapp: turno (ocupado_hasta) para que dos
--     mensajes seguidos no se pisen, y sin_alertas (la persona escribió
--     BAJA: no se le mandan alertas por WhatsApp).
--   * whatsapp_mensajes: ids de mensajes ya recibidos (Meta reintenta
--     el mismo mensaje si no respondemos rápido). Se limpian a los 30 días.
-- Se puede correr más de una vez.
-- ============================================================
alter table conversaciones_whatsapp add column if not exists ocupado_hasta timestamptz;
alter table conversaciones_whatsapp add column if not exists sin_alertas boolean not null default false;
alter table conversaciones_whatsapp alter column paso set default 'inicio';

create table if not exists whatsapp_mensajes (
  id text primary key,
  recibido_en timestamptz not null default now()
);
alter table whatsapp_mensajes enable row level security;
create index if not exists idx_whatsapp_mensajes_fecha on whatsapp_mensajes(recibido_en);

-- Verificación
select column_name from information_schema.columns
where table_name = 'conversaciones_whatsapp' and column_name in ('ocupado_hasta', 'sin_alertas');
