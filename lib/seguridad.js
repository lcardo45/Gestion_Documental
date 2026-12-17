// ============================================================
// lib/seguridad.js
//
// Nota sobre inyección SQL: como TODA la app pasa por el cliente
// de Supabase (@supabase/supabase-js) y nunca concatenamos SQL a
// mano, las consultas ya van parametrizadas por debajo — eso cierra
// la puerta a la inyección SQL clásica.
//
// Pero los filtros tipo .or("campo.ilike.%texto%") SÍ son un string
// que Supabase interpreta con su propia sintaxis (comas separan
// condiciones, paréntesis anidan lógica). Si "texto" viene tal cual
// de un usuario, alguien podría escribir algo como
// "x%,nombre.eq.admin" y alterar la condición de búsqueda. Esta
// función quita esos caracteres especiales antes de armar el filtro.
// ============================================================
export function sanearTextoBusqueda(texto) {
  if (!texto) return '';
  return texto.replace(/[,()."'\\]/g, '').trim().slice(0, 100);
}
