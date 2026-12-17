-- ============================================================
-- ENCARGO A TERCEROS - Esquema de Base de Datos (Supabase/Postgres)
-- Versión 2: ajustado a las columnas reales de la "hoja de vida"
-- ============================================================
-- DECISIÓN DE DISEÑO IMPORTANTE:
-- La hoja de vida original tiene ~100 columnas, pero la mayoría son
-- en realidad "un documento con fecha de vencimiento" (SOAT, RUT,
-- licencia, póliza, certificado de fumigación, etc.). En vez de
-- crear 40 columnas de fecha_x/dias_para_vencer_x (que además
-- tocaría tocar el código cada vez que agreguen un documento nuevo),
-- esos casos se guardan TODOS en la tabla `documentos`, usando el
-- catálogo `tipos_documento` (ver sección 5). Así, agregar un nuevo
-- tipo de documento es una fila nueva en el catálogo, no una
-- migración de base de datos.
--
-- Las columnas que NO son "documento con vencimiento" (datos
-- bancarios, checks de centrales de riesgo, banderas de GPS/RNDC,
-- etc.) sí quedan como columnas propias en cada tabla.
--
-- Se separan tres roles que la hoja de vida mezclaba:
--   PROPIETARIO -> dueño del vehículo (datos fiscales/bancarios)
--   VEHÍCULO    -> el activo físico
--   CONDUCTOR   -> quien maneja (puede o no ser el mismo propietario)
-- ============================================================

-- ------------------------------------------------------------
-- 1. NEGOCIOS / SEDES (a qué negocio y ciudad está ligado un vehículo)
-- ------------------------------------------------------------
create table if not exists negocios (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  ciudad text not null,
  direccion text,
  activo boolean default true,
  creado_en timestamptz default now()
);

-- ------------------------------------------------------------
-- 2. PROPIETARIOS (dueños del vehículo — datos fiscales y bancarios)
-- ------------------------------------------------------------
create table if not exists propietarios (
  id uuid primary key default gen_random_uuid(),
  numero_documento text not null unique,       -- CC Propietario
  nombre_completo text not null,               -- Nombre Propietario
  contacto text,                                -- teléfono de contacto
  correo text,
  direccion text,
  departamento text,
  municipio text,

  -- Datos bancarios (para el pago del flete)
  banco text,
  tipo_cuenta text check (tipo_cuenta in ('ahorros','corriente')),
  numero_cuenta text,

  -- Pago a un tercero autorizado (caso especial, no siempre aplica)
  tiene_tercero_autorizado boolean default false,
  nombre_tercero_autorizado text,
  documento_tercero_autorizado text,

  -- Comercial / contrato
  oferta_comercial_flete numeric,               -- Oferta Comercial ($ Flete)
  fecha_vigencia_contrato date,
  fecha_vencimiento_contrato date,

  -- Gestión de creación en el ERP (SAP)
  codigo_sap text,
  codigo_categoria_fiscal text,
  fecha_solicitud_creacion date,
  fecha_creacion_erp date,                      -- cuando el ERP terminó de crearlo

  -- Validación (mismo patrón de "botón fácil" que vehículos/conductores)
  estado_validacion text not null default 'pendiente'
    check (estado_validacion in ('pendiente','en_revision','aprobado','rechazado')),
  observaciones_validacion text,

  creado_en timestamptz default now(),
  actualizado_en timestamptz default now()
);

create index if not exists idx_propietarios_documento on propietarios(numero_documento);

-- ------------------------------------------------------------
-- 3. CONDUCTORES (quien maneja el vehículo — puede ser el propietario u otra persona)
-- ------------------------------------------------------------
create table if not exists conductores (
  id uuid primary key default gen_random_uuid(),
  tipo_identificacion text default 'CC',        -- CC, CE, TI, etc.
  numero_documento text not null unique,        -- Identif. Conductor
  fecha_expedicion_documento date,              -- Expedición Cédula
  nombre_completo text not null,
  telefono text not null,                       -- se usa para notificaciones WhatsApp
  correo text,
  ciudad text,
  codigo_sap text,                              -- Código SAP Conductor

  -- Seguridad social
  eps text,
  afp text,
  arl text,
  nivel_riesgo_arl text,                        -- Riesgo (I a V)

  -- Centrales de riesgo / antecedentes — checks manuales o vía API
  -- (algunos ya tienen API propia, otros se marcan a mano; ver Módulo 3)
  revision_infolaf text default 'pendiente' check (revision_infolaf in ('pendiente','aprobado','rechazado')),
  revision_procuraduria text default 'pendiente' check (revision_procuraduria in ('pendiente','aprobado','rechazado')),
  revision_policia text default 'pendiente' check (revision_policia in ('pendiente','aprobado','rechazado')),
  revision_infracciones text default 'pendiente' check (revision_infracciones in ('pendiente','aprobado','rechazado')),
  fecha_ultima_revision_riesgo date,

  -- Inducciones internas
  induccion_pesv_realizada boolean default false,
  induccion_sst_realizada boolean default false,

  -- Estado de validación general / creación en ERP
  estado_validacion text not null default 'pendiente'
    check (estado_validacion in ('pendiente','en_revision','aprobado','rechazado')),
  observaciones_validacion text,
  creado_en_erp boolean default false,

  creado_en timestamptz default now(),
  actualizado_en timestamptz default now()
);

create index if not exists idx_conductores_documento on conductores(numero_documento);

-- ------------------------------------------------------------
-- 4. VEHÍCULOS (la "hoja de vida" del vehículo)
-- ------------------------------------------------------------
create table if not exists vehiculos (
  id uuid primary key default gen_random_uuid(),
  placa text not null unique,
  tractor_sap text,                             -- Tractor SAP (si aplica, transporte de carga)
  codigo_categoria_fiscal text,
  tipo_vehiculo text not null,                  -- ej: moto, camioneta, camión, furgón
  tipo_servicio text not null,                  -- ej: carga, pasajeros, mixto
  ambiente text,                                -- "Ambiente" de operación
  marca text,
  carroceria text,
  modelo text,
  anio integer,                                 -- para calcular "Antigüedad" (se computa, no se guarda aparte)
  peso_runt numeric,

  -- Relaciones
  propietario_id uuid references propietarios(id) on delete set null,
  conductor_id uuid references conductores(id) on delete set null, -- conductor asignado por defecto
  negocio_id uuid references negocios(id) on delete set null,      -- negocio fijo (nullable, puede ser itinerante)
  es_fijo boolean default false,

  -- Tecnología / cumplimiento operativo
  gps boolean default false,
  satelital_autorizado boolean default false,
  integracion_ceci boolean default false,
  inscrito_rndc boolean default false,

  -- Enlace a documentación externa (ej: carpeta de Drive con soportes)
  drive_documentos_url text,

  -- Kilometraje / mantenimiento (Módulo 2)
  kilometraje_actual integer default 0,
  kilometraje_ultimo_mantenimiento integer default 0,
  notificado_mantenimiento boolean default false,

  -- Validación / ERP
  estado_validacion text not null default 'pendiente'
    check (estado_validacion in ('pendiente','en_revision','aprobado','rechazado')),
  observaciones_validacion text,
  fecha_solicitud_creacion date,
  fecha_creacion_erp date,

  activo boolean default true,
  creado_en timestamptz default now(),
  actualizado_en timestamptz default now()
);

create index if not exists idx_vehiculos_placa on vehiculos(placa);
create index if not exists idx_vehiculos_negocio on vehiculos(negocio_id);
create index if not exists idx_vehiculos_propietario on vehiculos(propietario_id);

-- ------------------------------------------------------------
-- 5. TIPOS DE DOCUMENTO (catálogo configurable)
-- ------------------------------------------------------------
-- Aquí vive CADA documento de la hoja de vida que tiene un archivo
-- adjunto (tenga o no fecha de vencimiento). Agregar un documento
-- nuevo a la operación = insertar una fila aquí, sin tocar código.
create table if not exists tipos_documento (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  -- a quién se le pide este documento
  aplica_a text not null check (aplica_a in ('propietario','vehiculo','conductor')),
  dias_alerta_previa integer default 5,   -- notificar X días antes de vencer
  tiene_vencimiento boolean default true, -- false = documento "de una vez" (ej: fotocopia de cédula)
  obligatorio boolean default true,
  -- único por combinación: puede existir "Fotocopia de la cédula" tanto para
  -- propietario como para conductor, son documentos distintos aunque se llamen igual
  unique (nombre, aplica_a)
);

-- ------------------------------------------------------------
-- 6. DOCUMENTOS (archivo real, ligado a propietario, vehículo o conductor)
-- ------------------------------------------------------------
create table if not exists documentos (
  id uuid primary key default gen_random_uuid(),
  tipo_documento_id uuid not null references tipos_documento(id),
  -- Un documento pertenece a EXACTAMENTE uno de los tres roles
  propietario_id uuid references propietarios(id) on delete cascade,
  vehiculo_id uuid references vehiculos(id) on delete cascade,
  conductor_id uuid references conductores(id) on delete cascade,

  url_archivo text not null,
  fecha_emision date,
  fecha_vencimiento date,
  origen_fecha text default 'manual' check (origen_fecha in ('manual','ocr')),
  confianza_ocr numeric,
  validado_por_humano boolean default false,
  notificado boolean default false,
  estado text not null default 'vigente' check (estado in ('vigente','por_vencer','vencido','rechazado')),

  -- Datos específicos de ciertos documentos que no aplican a todos
  -- (ej. Póliza: aseguradora/no_poliza/valor_rc_millones — Acta Sanitaria:
  -- concepto — PILA: entidad_pago — Licencia: categoria). Se guardan aquí
  -- para no crear una tabla nueva por cada tipo de documento especial.
  metadata jsonb default '{}'::jsonb,

  creado_en timestamptz default now(),
  constraint chk_pertenece_a_uno_solo check (
    (propietario_id is not null)::int + (vehiculo_id is not null)::int + (conductor_id is not null)::int = 1
  )
);

create index if not exists idx_documentos_vencimiento on documentos(fecha_vencimiento);
create index if not exists idx_documentos_vehiculo on documentos(vehiculo_id);
create index if not exists idx_documentos_conductor on documentos(conductor_id);
create index if not exists idx_documentos_propietario on documentos(propietario_id);

-- ------------------------------------------------------------
-- 7. PREOPERACIONALES (registro diario que llega por API)
-- ------------------------------------------------------------
create table if not exists preoperacionales (
  id uuid primary key default gen_random_uuid(),
  vehiculo_id uuid not null references vehiculos(id) on delete cascade,
  fecha date not null default current_date,
  kilometraje integer not null,
  estado_general text,
  novedades text,
  datos_crudos jsonb,
  creado_en timestamptz default now()
);

create index if not exists idx_preoperacionales_vehiculo_fecha on preoperacionales(vehiculo_id, fecha);

-- ------------------------------------------------------------
-- 8. MANTENIMIENTOS (historial de mantenimientos preventivos)
-- ------------------------------------------------------------
create table if not exists mantenimientos (
  id uuid primary key default gen_random_uuid(),
  vehiculo_id uuid not null references vehiculos(id) on delete cascade,
  kilometraje_en_mantenimiento integer not null,
  fecha date not null default current_date,
  tipo text default 'preventivo' check (tipo in ('preventivo','correctivo')),
  descripcion text,
  creado_en timestamptz default now()
);

-- ------------------------------------------------------------
-- 9. NOTIFICACIONES (log de todo lo que se envía, para auditoría)
-- ------------------------------------------------------------
create table if not exists notificaciones (
  id uuid primary key default gen_random_uuid(),
  canal text not null check (canal in ('whatsapp','correo')),
  destinatario text not null,
  tipo text not null,
  referencia_id uuid,
  mensaje text,
  estado text default 'enviado' check (estado in ('enviado','fallido','pendiente')),
  enviado_en timestamptz default now()
);

-- ------------------------------------------------------------
-- 10. CONVERSACIONES DE WHATSAPP (máquina de estados del bot)
-- ------------------------------------------------------------
create table if not exists conversaciones_whatsapp (
  telefono text primary key,
  paso text not null default 'inicio',
  datos jsonb not null default '{}'::jsonb,
  tipos_documento_pendientes uuid[] default '{}',
  actualizado_en timestamptz default now()
);

-- ------------------------------------------------------------
-- 11. HISTORIAL DE ASIGNACIONES (auditoría de cambios de conductor/propietario/negocio)
-- ------------------------------------------------------------
-- El conductor de un vehículo cambia seguido (lo más común), el
-- propietario o el negocio cambian menos seguido pero también pasa.
-- Cada vez que se reasigna algo, queda un registro aquí para poder
-- responder "¿quién manejaba este vehículo el mes pasado?".
create table if not exists historial_asignaciones (
  id uuid primary key default gen_random_uuid(),
  vehiculo_id uuid not null references vehiculos(id) on delete cascade,
  campo text not null check (campo in ('conductor','propietario','negocio')),
  valor_anterior_id uuid,   -- id del conductor/propietario/negocio anterior (nullable, pudo no tener)
  valor_nuevo_id uuid,      -- nullable también (ej: se le quitó el conductor asignado)
  valor_anterior_texto text, -- copia legible (nombre/placa) para no depender de joins históricos
  valor_nuevo_texto text,
  motivo text,
  creado_en timestamptz default now()
);

create index if not exists idx_historial_vehiculo on historial_asignaciones(vehiculo_id);

-- ------------------------------------------------------------
-- 12. PERFILES (usuarios internos: admin / auxiliar)
-- ------------------------------------------------------------
-- La tabla auth.users (de Supabase Auth) maneja el correo y la
-- contraseña de forma segura — nosotros nunca tocamos contraseñas
-- directamente. Aquí solo guardamos el ROL y el control de bloqueo
-- por intentos fallidos, ligado 1 a 1 con auth.users por id.
create table if not exists perfiles (
  id uuid primary key references auth.users(id) on delete cascade,
  correo text not null unique,
  nombre_completo text not null,
  rol text not null check (rol in ('admin','auxiliar')),
  activo boolean default true,

  -- Bloqueo por intentos fallidos (máx. 3 intentos por sesión de login)
  intentos_fallidos integer not null default 0,
  bloqueado_hasta timestamptz,

  creado_en timestamptz default now(),
  actualizado_en timestamptz default now()
);

-- ------------------------------------------------------------
-- 13. HISTORIAL DE LOGIN (auditoría de accesos, exitosos y fallidos)
-- ------------------------------------------------------------
create table if not exists historial_login (
  id uuid primary key default gen_random_uuid(),
  correo text not null,
  usuario_id uuid references perfiles(id) on delete set null,
  exitoso boolean not null,
  motivo text, -- ej: 'credenciales_invalidas', 'usuario_bloqueado', 'usuario_inactivo'
  ip text,
  creado_en timestamptz default now()
);

create index if not exists idx_historial_login_correo on historial_login(correo, creado_en desc);

-- ============================================================
-- FUNCIONES / TRIGGERS DE AUTOMATIZACIÓN
-- ============================================================

create or replace function actualizar_estado_documento()
returns trigger as $$
declare
  dias_alerta integer;
  tiene_venc boolean;
begin
  select dias_alerta_previa, tiene_vencimiento into dias_alerta, tiene_venc
  from tipos_documento where id = new.tipo_documento_id;

  if not coalesce(tiene_venc, true) or new.fecha_vencimiento is null then
    new.estado := 'vigente';
  elsif new.fecha_vencimiento < current_date then
    new.estado := 'vencido';
  elsif new.fecha_vencimiento <= current_date + (coalesce(dias_alerta,5) || ' days')::interval then
    new.estado := 'por_vencer';
  else
    new.estado := 'vigente';
  end if;

  if TG_OP = 'UPDATE' and old.fecha_vencimiento is distinct from new.fecha_vencimiento then
    new.notificado := false;
  end if;

  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_actualizar_estado_documento on documentos;
create trigger trg_actualizar_estado_documento
  before insert or update on documentos
  for each row execute function actualizar_estado_documento();

create or replace function registrar_mantenimiento_en_vehiculo()
returns trigger as $$
begin
  update vehiculos
  set kilometraje_ultimo_mantenimiento = new.kilometraje_en_mantenimiento,
      notificado_mantenimiento = false,
      actualizado_en = now()
  where id = new.vehiculo_id;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_registrar_mantenimiento on mantenimientos;
create trigger trg_registrar_mantenimiento
  after insert on mantenimientos
  for each row execute function registrar_mantenimiento_en_vehiculo();

-- ============================================================
-- VISTAS PARA EL DASHBOARD (Módulo 1)
-- ============================================================
-- IMPORTANTE: vista_cumplimiento_hdv se crea ANTES que
-- vista_resumen_general porque esta última la consulta.

-- "Cumplimiento HDV": % de documentos OBLIGATORIOS del vehículo (y de
-- su propietario/conductor asignado) que están vigentes y validados.
-- Replica la columna "Cumplimiento HDV" de la hoja original, pero
-- calculada automáticamente en vez de a mano.
create or replace view vista_cumplimiento_hdv with (security_invoker = true) as
with documentos_esperados as (
  select v.id as vehiculo_id, td.id as tipo_documento_id
  from vehiculos v
  join tipos_documento td on
    (td.aplica_a = 'vehiculo') or
    (td.aplica_a = 'propietario' and v.propietario_id is not null) or
    (td.aplica_a = 'conductor' and v.conductor_id is not null)
  where td.obligatorio = true
),
documentos_cumplidos as (
  select de.vehiculo_id, de.tipo_documento_id
  from documentos_esperados de
  join vehiculos v on v.id = de.vehiculo_id
  join tipos_documento td on td.id = de.tipo_documento_id
  join documentos d on d.tipo_documento_id = de.tipo_documento_id
    and d.estado in ('vigente','por_vencer') -- vencido o rechazado NO cuenta como cumplido
    and (
      (td.aplica_a = 'vehiculo' and d.vehiculo_id = v.id) or
      (td.aplica_a = 'propietario' and d.propietario_id = v.propietario_id) or
      (td.aplica_a = 'conductor' and d.conductor_id = v.conductor_id)
    )
)
select
  v.id as vehiculo_id,
  v.placa,
  count(distinct de.tipo_documento_id) as documentos_esperados,
  count(distinct dc.tipo_documento_id) as documentos_cumplidos,
  case when count(distinct de.tipo_documento_id) = 0 then 100
    else round(100.0 * count(distinct dc.tipo_documento_id) / count(distinct de.tipo_documento_id))
  end as cumplimiento_pct
from vehiculos v
left join documentos_esperados de on de.vehiculo_id = v.id
left join documentos_cumplidos dc on dc.vehiculo_id = v.id and dc.tipo_documento_id = de.tipo_documento_id
where v.activo = true
group by v.id, v.placa
order by cumplimiento_pct asc;

-- Resumen general (tarjetas gerenciales)
create or replace view vista_resumen_general with (security_invoker = true) as
select
  (select count(*) from vehiculos where activo = true and estado_validacion = 'aprobado') as flota_activa,
  (select count(*) from documentos where estado = 'vencido') as documentos_vencidos,
  (select count(*) from documentos where estado = 'por_vencer') as documentos_por_vencer,
  (select count(*) from vehiculos where estado_validacion in ('pendiente','en_revision')) as vehiculos_en_validacion,
  (select count(*) from conductores where estado_validacion = 'aprobado') as conductores_aprobados,
  (select round(avg(cumplimiento_pct)) from vista_cumplimiento_hdv) as cumplimiento_hdv_promedio;

-- Documentos próximos a vencer (tabla principal del dashboard, con filtros)
create or replace view vista_documentos_por_vencer with (security_invoker = true) as
select
  d.id as documento_id,
  d.tipo_documento_id,
  td.nombre as tipo_documento,
  v.id as vehiculo_id,
  v.placa,
  v.tipo_vehiculo,
  v.negocio_id,
  n.nombre as negocio,
  coalesce(c.nombre_completo, p.nombre_completo) as responsable,
  d.fecha_vencimiento,
  (d.fecha_vencimiento - current_date) as dias_restantes,
  d.estado
from documentos d
join tipos_documento td on td.id = d.tipo_documento_id
left join vehiculos v on v.id = d.vehiculo_id
left join negocios n on n.id = v.negocio_id
left join conductores c on c.id = d.conductor_id
left join propietarios p on p.id = d.propietario_id
where d.estado in ('por_vencer','vencido')
order by d.fecha_vencimiento asc;

create or replace view vista_composicion_tipo_vehiculo with (security_invoker = true) as
select tipo_vehiculo, count(*) as total
from vehiculos where activo = true
group by tipo_vehiculo;

create or replace view vista_composicion_tipo_servicio with (security_invoker = true) as
select tipo_servicio, count(*) as total
from vehiculos where activo = true
group by tipo_servicio;

create or replace view vista_composicion_negocio with (security_invoker = true) as
select n.nombre as negocio, n.ciudad, count(v.id) as total_vehiculos
from negocios n
left join vehiculos v on v.negocio_id = n.id and v.activo = true
group by n.nombre, n.ciudad;

create or replace view vista_proximos_mantenimiento with (security_invoker = true) as
select
  v.id as vehiculo_id,
  v.placa,
  v.kilometraje_actual,
  v.kilometraje_ultimo_mantenimiento,
  (v.kilometraje_actual - v.kilometraje_ultimo_mantenimiento) as km_recorridos_desde_ultimo,
  (5000 - (v.kilometraje_actual - v.kilometraje_ultimo_mantenimiento)) as km_restantes
from vehiculos v
where v.activo = true
  and (v.kilometraje_actual - v.kilometraje_ultimo_mantenimiento) >= 4500
order by km_restantes asc;

create or replace view vista_estado_validacion_vehiculos with (security_invoker = true) as
select estado_validacion, count(*) as total
from vehiculos
group by estado_validacion;

create or replace view vista_vencidos_por_tipo_documento with (security_invoker = true) as
select td.nombre as tipo_documento, count(*) as total_vencidos
from documentos d
join tipos_documento td on td.id = d.tipo_documento_id
where d.estado = 'vencido'
group by td.nombre
order by total_vencidos desc;

-- ============================================================
-- ROW LEVEL SECURITY
-- ============================================================
alter table negocios enable row level security;
alter table propietarios enable row level security;
alter table conductores enable row level security;
alter table vehiculos enable row level security;
alter table tipos_documento enable row level security;
alter table documentos enable row level security;
alter table preoperacionales enable row level security;
alter table mantenimientos enable row level security;
alter table notificaciones enable row level security;
alter table conversaciones_whatsapp enable row level security;
alter table historial_asignaciones enable row level security;
alter table perfiles enable row level security;
alter table historial_login enable row level security;
-- No se crean políticas "allow": solo la service_role_key (backend) puede
-- leer o escribir. Ninguna llave pública tiene acceso.

-- ============================================================
-- DATOS SEMILLA: catálogo de tipos de documento
-- (cubre todos los documentos con archivo de la hoja de vida original)
-- ============================================================
insert into tipos_documento (nombre, aplica_a, dias_alerta_previa, tiene_vencimiento, obligatorio) values
  -- Documentos del PROPIETARIO
  ('Fotocopia de la cédula', 'propietario', 5, false, true),
  ('RUT vigente', 'propietario', 15, true, true),
  ('Certificado de cuenta bancaria', 'propietario', 15, true, true),
  ('Encuesta de persona natural firmada', 'propietario', 5, false, true),
  ('Formato de receptor de pago', 'propietario', 5, false, false),
  ('Carta autenticada autorización pago a tercero', 'propietario', 5, false, false),
  ('Fotocopia de la cédula (tercero autorizado)', 'propietario', 5, false, false),
  ('RUT vigente (tercero autorizado)', 'propietario', 15, true, false),
  ('Contrato encargo a terceros firmado', 'propietario', 30, true, true),

  -- Documentos del VEHÍCULO
  ('Licencia de tránsito', 'vehiculo', 5, false, true),
  ('SOAT', 'vehiculo', 5, true, true),
  ('Revisión Tecnicomecánica', 'vehiculo', 5, true, true),
  ('Póliza (RC)', 'vehiculo', 5, true, true),
  ('Acta sanitaria', 'vehiculo', 5, true, false),
  ('Certificado de fumigación', 'vehiculo', 5, true, false),
  ('Constancia satelital', 'vehiculo', 15, true, false),
  ('Carta autorización CECI', 'vehiculo', 15, false, false),
  ('Evidencia inscripción RNDC', 'vehiculo', 15, false, false),

  -- Documentos del CONDUCTOR
  ('Fotocopia de la cédula', 'conductor', 5, false, true),
  ('Licencia de conducción', 'conductor', 15, true, true),
  ('Certificado manipulador de alimentos', 'conductor', 15, true, false),
  ('Soporte pago planilla PILA', 'conductor', 5, true, true),
  ('Certificado de experiencia (mínimo 6 meses)', 'conductor', 5, false, true),
  ('Examen de aptitud de conducción', 'conductor', 15, true, true)
on conflict (nombre, aplica_a) do nothing;

-- ============================================================
-- DATOS SEMILLA: negocios de ejemplo
-- ============================================================
insert into negocios (nombre, ciudad, direccion) values
  ('Sede Norte', 'Bogotá', 'Cra 45 # 100-20'),
  ('Sede Sur', 'Bogotá', 'Cll 12 Sur # 30-15'),
  ('Planta Medellín', 'Medellín', 'Cra 50 # 30-10'),
  ('CEDI Cali', 'Cali', 'Av 3N # 20-40')
on conflict do nothing;
