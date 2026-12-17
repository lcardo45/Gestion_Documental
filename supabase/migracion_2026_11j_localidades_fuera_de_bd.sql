-- ============================================================
-- MIGRACIÓN 2026-11j: Localidades fuera de la base de datos
--
-- El seguimiento en ruta ya no lee `localidades_destino`: las ~300 mil
-- localidades de ControlT viven en data/localidades.json.gz (repositorio)
-- y se regeneran con scripts/generar-localidades.mjs. La tabla quedó sin
-- uso. Correr en el SQL Editor de Supabase DESPUÉS de desplegar el código
-- nuevo (antes, la versión vieja aún la consulta).
-- ============================================================

drop table if exists localidades_destino;


-- ============================================================
-- DIAGNÓSTICO DE ESPACIO (solo lectura, correr aparte cuando se quiera)
-- ============================================================

-- 1. Tamaño total de la base
-- select pg_size_pretty(pg_database_size(current_database())) as base_total;

-- 2. Las 20 tablas que más pesan (datos + índices + toast), de todos los
--    esquemas: incluye auth, storage (metadatos de archivos) y los logs
--    internos de Supabase, que suelen ser buena parte de los MB.
-- select n.nspname as esquema,
--        c.relname as tabla,
--        pg_size_pretty(pg_total_relation_size(c.oid)) as total,
--        c.reltuples::bigint as filas_aprox
-- from pg_class c
-- join pg_namespace n on n.oid = c.relnamespace
-- where c.relkind = 'r'
-- order by pg_total_relation_size(c.oid) desc
-- limit 20;
