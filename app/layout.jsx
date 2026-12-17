// ============================================================
// LAYOUT RAÍZ
// Envuelve TODAS las páginas de la plataforma. Aquí se cargan
// una sola vez los estilos globales y el JS de Bootstrap
// (necesario para que funcionen los menús desplegables, etc.)
// ============================================================
import './globals.css';
import BarraNavegacion from '@/components/BarraNavegacion';
import ScriptsBootstrap from '@/components/ScriptsBootstrap';

export const metadata = {
  title: 'Encargo a Terceros',
  description: 'Plataforma de gestión de flota de terceros',
};

export default function LayoutRaiz({ children }) {
  return (
    <html lang="es">
      <body>
        <BarraNavegacion />
        <main>{children}</main>
        <ScriptsBootstrap />
      </body>
    </html>
  );
}
