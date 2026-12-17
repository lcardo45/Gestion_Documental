// ============================================================
// PÁGINA: /admin/auxiliares
// Personas que acompañan el vehículo (sin licencia de conducción).
// Mismo módulo que Conductores: documentos, Validiti y Spot.
// Ver components/admin/ModuloPersonas.jsx
// ============================================================
import ModuloPersonas from '@/components/admin/ModuloPersonas';

export default function PaginaAuxiliares() {
  return <ModuloPersonas tipo="auxiliar" />;
}
