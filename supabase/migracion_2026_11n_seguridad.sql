-- ============================================================
-- MIGRACIÓN 2026-11n — Seguridad: límite de intentos por IP.
--
-- Cuenta los intentos recientes de una acción (login, consulta pública
-- de placa, subida pública de documentos...) por IP. La IP llega
-- CIFRADA (huella SHA-256), nunca en claro. Las filas viejas se borran
-- solas en cada llamada: la tabla se mantiene pequeña.
--
-- Se puede ejecutar más de una vez.
-- ============================================================

create table if not exists limite_intentos (
  id        bigint generated always as identity primary key,
  clave     text not null,
  creado_en timestamptz not null default now()
);
create index if not exists idx_limite_intentos_clave on limite_intentos(clave, creado_en desc);
alter table limite_intentos enable row level security;

-- Registra un intento y devuelve cuántos lleva esa clave en la ventana.
create or replace function registrar_intento(p_clave text, p_ventana_min integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total integer;
begin
  -- Limpieza: nada de más de 1 día
  delete from limite_intentos where creado_en < now() - interval '1 day';
  insert into limite_intentos(clave) values (p_clave);
  select count(*) into v_total
    from limite_intentos
   where clave = p_clave
     and creado_en > now() - make_interval(mins => p_ventana_min);
  return v_total;
end;
$$;

-- Solo el servidor (service role) la puede llamar
revoke all on function registrar_intento(text, integer) from public, anon, authenticated;
