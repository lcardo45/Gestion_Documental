// Opciones del <select> "Tipo de vehículo": tipologías y clases, agrupadas.
// `actual`: si el vehículo tiene un valor que no está en la lista, se muestra igual.
import { GRUPOS_TIPO_VEHICULO, TIPOS_VEHICULO } from '@/lib/vehiculos';

export default function OpcionesTipoVehiculo({ actual }) {
  return (
    <>
      {actual && !TIPOS_VEHICULO.includes(actual) && <option value={actual}>{actual}</option>}
      {GRUPOS_TIPO_VEHICULO.map((g) => (
        <optgroup key={g.grupo} label={g.grupo}>
          {g.opciones.map((t) => <option key={t} value={t}>{t}</option>)}
        </optgroup>
      ))}
    </>
  );
}
