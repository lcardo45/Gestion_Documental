// ============================================================
// COMPONENTE: Gráfica de pastel genérica
// Usada para "composición" (ej: qué % de la flota es cada tipo
// de servicio, cómo está repartida la validación de estados)
// ============================================================
'use client';

import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend } from 'recharts';

// Paleta consistente con las variables de marca (--color-*)
const PALETA = ['#0d6efd', '#198754', '#ffc107', '#dc3545', '#6c757d', '#0aa2c0'];

export default function GraficoPastel({ titulo, datos, claveCategoria, claveValor }) {
  return (
    <div className="card p-3 h-100">
      <h6 className="mb-3">{titulo}</h6>
      {!datos || datos.length === 0 ? (
        <p className="text-muted small">Sin datos aún.</p>
      ) : (
        <ResponsiveContainer width="100%" height={220}>
          <PieChart>
            <Pie
              data={datos}
              dataKey={claveValor}
              nameKey={claveCategoria}
              cx="50%"
              cy="50%"
              outerRadius={75}
              label={(entrada) => entrada[claveCategoria]}
            >
              {datos.map((_, indice) => (
                <Cell key={indice} fill={PALETA[indice % PALETA.length]} />
              ))}
            </Pie>
            <Tooltip />
            <Legend wrapperStyle={{ fontSize: 12 }} />
          </PieChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}
