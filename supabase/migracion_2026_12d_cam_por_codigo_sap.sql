-- ============================================================
-- Migración 2026-12d: "Creado en el CAM" sale del código SAP del vehículo
--
-- Si el vehículo tiene código SAP, ya está creado en el CAM (SAP le
-- asigna el código al crearlo). Desde esta versión la marca ya no se pone
-- a mano: se pone sola al guardar el código SAP en la ficha y se quita si
-- lo borran (marcaCamPorCodigoSap en lib/vehiculos.js).
--
-- Esta migración solo alinea los vehículos que YA tienen código SAP y aún
-- no estaban marcados. Se puede correr varias veces (no repite marcas).
-- No crea columnas: creado_cam* existen desde la migración 2026-11b.
-- ============================================================
update vehiculos
   set creado_cam     = true,
       creado_cam_por = 'Automático (código SAP)',
       creado_cam_en  = now()
 where coalesce(trim(codigo_sap), '') <> ''
   and creado_cam is not true;
