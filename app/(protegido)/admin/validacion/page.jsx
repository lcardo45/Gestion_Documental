// El módulo de "Validación de flota" se reemplazó por Control de operaciones.
// Se deja esta ruta para que los enlaces o favoritos viejos sigan funcionando.
import { redirect } from 'next/navigation';

export default function PaginaValidacionAntigua() {
  redirect('/admin/control-operaciones');
}
