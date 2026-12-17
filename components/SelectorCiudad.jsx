// ============================================================
// COMPONENTE: SelectorCiudad
// Desplegable de ciudades agrupado por departamento (lib/ciudades.js).
// No deja escribir: así no quedan ciudades repetidas con distinta
// ortografía. Si el registro trae una ciudad vieja que no está en la
// lista, se muestra marcada "(revisar)" para no perderla al guardar.
// ============================================================
'use client';

import { CIUDADES_POR_DEPARTAMENTO, ciudadOficial } from '@/lib/ciudades';

export default function SelectorCiudad({ id, value, onChange, className = 'form-select', required = false, disabled = false }) {
  const actual = String(value ?? '').trim();
  // "Medellin" escrito antes a mano se muestra como "Medellín" de la lista
  const seleccionada = ciudadOficial(actual) || actual;
  const fueraDeLista = seleccionada && !ciudadOficial(seleccionada);

  return (
    <select
      id={id}
      className={className}
      value={seleccionada}
      onChange={(e) => onChange(e.target.value)}
      required={required}
      disabled={disabled}
    >
      <option value="">Selecciona la ciudad...</option>
      {fueraDeLista && <option value={seleccionada}>{seleccionada} (revisar)</option>}
      {Object.entries(CIUDADES_POR_DEPARTAMENTO).map(([departamento, ciudades]) => (
        <optgroup key={departamento} label={departamento}>
          {ciudades.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
