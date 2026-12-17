// ============================================================
// COMPONENTE: Gráfica de barras genérica
// Reutilizable para cualquier gráfica de "categoría -> total"
// (composición por tipo de vehículo, por servicio, etc.)
// ============================================================
'use client';

import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';

export default function GraficoBarras({ titulo, datos, claveCategoria, claveValor, color }) {
  return (
    <div className="card p-3 h-100">
      <h6 className="mb-3">{titulo}</h6>
      {!datos || datos.length === 0 ? (
        <p className="text-muted small">Sin datos aún.</p>
      ) : (
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={datos}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey={claveCategoria} tick={{ fontSize: 12 }} />
            <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
            <Tooltip />
            <Bar dataKey={claveValor} fill={color || 'var(--color-primario)'} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}
