-- ============================================================
-- Migración 2026-12f: "Creado en el CAM" sale del código SAP del PROPIETARIO
--
-- El código SAP solo está ligado al propietario (SAP se lo asigna al
-- crearlo en el CAM). En conductores, auxiliares y vehículos es opcional
-- e informativo: ya no marca el CAM (reemplaza la regla de la 2026-12d).
-- La app lo mantiene sola (lib/cam.js).
--
-- 1) Marca los vehículos cuyo propietario YA tiene código SAP.
--    Se puede correr varias veces (no repite marcas).
-- ============================================================
update vehiculos v
   set creado_cam     = true,
       creado_cam_por = 'Automático (código SAP del propietario)',
       creado_cam_en  = now()
  from propietarios p
 where p.id = v.propietario_id
   and coalesce(trim(p.codigo_sap), '') <> ''
   and v.creado_cam is not true;

-- 2) OPCIONAL — revisar antes de correr. Vehículos marcados por la regla
--    anterior (código SAP del vehículo) cuyo propietario NO tiene código:
--    con la regla nueva quedarían sin marca. Primero mírelos:
--
-- select v.placa, v.codigo_sap as sap_vehiculo, p.nombre_completo, p.numero_documento
--   from vehiculos v left join propietarios p on p.id = v.propietario_id
--  where v.creado_cam is true and coalesce(trim(p.codigo_sap), '') = '';
--
--    Si la operación confirma, se desmarcan con:
--
-- update vehiculos v
--    set creado_cam = false, creado_cam_por = null, creado_cam_en = null
--   from propietarios p
--  where p.id = v.propietario_id
--    and v.creado_cam is true
--    and coalesce(trim(p.codigo_sap), '') = '';
