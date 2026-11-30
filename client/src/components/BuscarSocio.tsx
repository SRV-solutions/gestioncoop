// Buscar un socio activo del padrón por nombre, DNI o número, y elegirlo.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Page, SocioListado } from '@shared';
import { api, qs } from '../lib/api';
import { Field } from './ui';

interface Props {
  label: string;
  hint?: string;
  /** Socio que no se ofrece (por ejemplo, el titular actual). */
  excepto?: number;
  alElegir: (socio: SocioListado) => void;
}

export function BuscarSocio({ label, hint, excepto, alElegir }: Props) {
  const [texto, setTexto] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(texto.trim()), 250);
    return () => clearTimeout(t);
  }, [texto]);
  const busqueda = useQuery({
    queryKey: ['padron-socios', q, '', 'buscar'],
    queryFn: () => api.get<Page<SocioListado>>(`/padron/socios${qs({ q, limit: 6 })}`),
    enabled: q.length >= 2,
  });
  const candidatos = (busqueda.data?.items ?? []).filter((s) => s.id !== excepto && s.estado === 'activo');

  return (
    <div className="space-y-2">
      <Field label={label} autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} hint={hint ?? 'Nombre, DNI o número de socio.'} />
      {candidatos.length > 0 && (
        <ul className="divide-y divide-linea rounded-xl border border-linea">
          {candidatos.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => alElegir(s)} className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left hover:bg-marca-tenue">
                <span className="tabular-nums text-tinta-suave">{s.numero}</span>
                <span className="min-w-0 flex-1 truncate font-semibold text-tinta">{s.nombre}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.length >= 2 && busqueda.isSuccess && candidatos.length === 0 && <p className="text-sm text-tinta-suave">No encontramos socios activos con eso.</p>}
    </div>
  );
}
