// ============================================================
// PÁGINA DE INICIO
// - Terceros (propietarios de vehículos, sin usuario): registrarse,
//   actualizar sus documentos y descargar las plantillas.
// - Personal interno: módulos administrativos (piden iniciar sesión).
// ============================================================
import Link from 'next/link';

export default function PaginaInicio() {
  return (
    <div className="container py-5">
      <div className="text-center mb-5">
        <h1 className="fw-bold mb-2">Encargo a Terceros</h1>
        <p className="text-muted fs-5">Plataforma de gestión de flota de terceros</p>
      </div>

      {/* TERCEROS: registro público (no necesitan usuario) */}
      <div className="mb-5">
        <h5 className="text-uppercase text-muted fw-bold mb-3 small" style={{ letterSpacing: '1px' }}>
          🚚 ¿Eres propietario de un vehículo?
        </h5>
        <div className="row g-4">
          <div className="col-md-4">
            <Link href="/registro" className="text-decoration-none">
              <div className="card h-100 p-4 text-center border-primary shadow-sm hover-card">
                <div className="fs-2 mb-2">📝</div>
                <h6 className="fw-bold mb-1 text-dark">Registrar mi vehículo</h6>
                <p className="text-muted mb-0 small">Inscribe tu vehículo, conductor y auxiliar</p>
              </div>
            </Link>
          </div>
          <div className="col-md-4">
            <Link href="/actualizar-documentos" className="text-decoration-none">
              <div className="card h-100 p-4 text-center border-0 shadow-sm hover-card">
                <div className="fs-2 mb-2">📄</div>
                <h6 className="fw-bold mb-1 text-dark">Actualizar documentos</h6>
                <p className="text-muted mb-0 small">Consulta y sube los documentos de tu vehículo</p>
              </div>
            </Link>
          </div>
          <div className="col-md-4">
            <Link href="/plantillas" className="text-decoration-none">
              <div className="card h-100 p-4 text-center border-0 shadow-sm hover-card">
                <div className="fs-2 mb-2">⬇</div>
                <h6 className="fw-bold mb-1 text-dark">Plantillas</h6>
                <p className="text-muted mb-0 small">Autorización de datos, contrato y otros formatos</p>
              </div>
            </Link>
          </div>
        </div>
      </div>

      {/* MÓDULOS DE ADMINISTRACIÓN INTERNA */}
      <div>
        <h5 className="text-uppercase text-muted fw-bold mb-3 small" style={{ letterSpacing: '1px' }}>
          🔒 Módulos Administrativos
        </h5>
        <div className="row g-4">
          <div className="col-md-4">
            <Link href="/dashboard" className="text-decoration-none">
              <div className="card h-100 p-4 text-center border-0 shadow-sm hover-card">
                <div className="fs-2 mb-2">📊</div>
                <h6 className="fw-bold mb-1 text-dark">Dashboard</h6>
                <p className="text-muted mb-0 small">Resumen gerencial e indicadores de flota</p>
              </div>
            </Link>
          </div>

          <div className="col-md-4">
            <Link href="/admin/control-operaciones" className="text-decoration-none">
              <div className="card h-100 p-4 text-center border-0 shadow-sm hover-card">
                <div className="fs-2 mb-2">✅</div>
                <h6 className="fw-bold mb-1 text-dark">Control de Operaciones</h6>
                <p className="text-muted mb-0 small">Antecedentes, documentos y aprobación de registros</p>
              </div>
            </Link>
          </div>

          <div className="col-md-4">
            <Link href="/admin/vehiculos" className="text-decoration-none">
              <div className="card h-100 p-4 text-center border-0 shadow-sm hover-card">
                <div className="fs-2 mb-2">🚚</div>
                <h6 className="fw-bold mb-1 text-dark">Gestión de Vehículos</h6>
                <p className="text-muted mb-0 small">Lista de flota, reasignaciones y checklist interno</p>
              </div>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}