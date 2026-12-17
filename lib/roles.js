// ============================================================
// lib/roles.js — Roles internos (sin dependencias: se usa tanto en el
// servidor como en el navegador).
//
//   admin        -> todo
//   coordinador  -> sus negocios asignados, más operaciones que el auxiliar
//   auxiliar     -> sus negocios asignados
//   sst          -> SOLO el dashboard (lectura), todas las operaciones.
//                   Revisa documentos: puede abrirlos, no modificarlos.
// ============================================================

export const ROLES = ['admin', 'coordinador', 'auxiliar', 'sst'];

/** Roles que trabajan en los módulos (maestras, control de operaciones...). */
export const ROLES_GESTION = ['admin', 'coordinador', 'auxiliar'];

/** Roles que pueden ver el dashboard. */
export const ROLES_DASHBOARD = [...ROLES_GESTION, 'sst'];

/** Roles que ven todas las operaciones (no usan negocios asignados). */
export const ROLES_VEN_TODO = ['admin', 'sst'];

export const ETIQUETA_ROL = {
  admin: 'Administrador',
  coordinador: 'Coordinador',
  auxiliar: 'Auxiliar',
  sst: 'SST',
};

export const veTodasLasOperaciones = (rol) => ROLES_VEN_TODO.includes(rol);
export const usaNegociosAsignados = (rol) => !veTodasLasOperaciones(rol);
export const esSoloDashboard = (rol) => rol === 'sst';
