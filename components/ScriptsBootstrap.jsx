// ============================================================
// Carga el bundle de JS de Bootstrap (dropdowns, navbar responsive,
// modales, etc.) solo del lado del cliente, porque depende de
// window/document y rompería el renderizado en el servidor si se
// importara directamente en un componente de servidor.
// ============================================================
'use client';

import { useEffect } from 'react';

export default function ScriptsBootstrap() {
  useEffect(() => {
    import('bootstrap/dist/js/bootstrap.bundle.min.js');
  }, []);

  return null;
}
