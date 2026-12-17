// ============================================================
// PÁGINA: /dashboard/hoja-de-vida/[id]  — Hoja de vida desde el dashboard
// (se llega dando clic a la placa en la planilla de control).
// Para el perfil SST la API la entrega en SOLO LECTURA: ve los datos y
// abre los documentos con "Ver" (visor sin descarga), sin modificar nada.
// ============================================================
'use client';

import { useParams } from 'next/navigation';
import HojaDeVida from '@/components/HojaDeVida';

export default function PaginaHojaDeVidaDashboard() {
  const { id } = useParams();
  return <HojaDeVida id={id} />;
}
