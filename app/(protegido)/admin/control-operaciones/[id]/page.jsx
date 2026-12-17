// ============================================================
// PÁGINA: /admin/control-operaciones/[id]  — Hoja de vida del registro
// (ver components/HojaDeVida.jsx). El perfil SST usa
// /dashboard/hoja-de-vida/[id], en solo lectura.
// ============================================================
'use client';

import { useParams } from 'next/navigation';
import HojaDeVida from '@/components/HojaDeVida';

export default function PaginaHojaDeVida() {
  const { id } = useParams();
  return <HojaDeVida id={id} />;
}
