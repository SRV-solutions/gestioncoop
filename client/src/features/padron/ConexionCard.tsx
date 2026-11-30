import { ArrowLeftRight, CalendarClock, Gauge, MapPin, Pencil, Plus, Route } from 'lucide-react';
import { CATEGORIA_ETIQUETA, formatDate, formatMoney, SERVICIO_ETIQUETA, type ConexionDetalle, type ServicioDetalle } from '@shared';
import { EstadoServicioBadge, SERVICIO_ICON } from '../../components/servicios';
import { Badge, Button } from '../../components/ui';

function Servicio({ s, alGestionar }: { s: ServicioDetalle; alGestionar?: () => void }) {
  const Icon = SERVICIO_ICON[s.servicio];
  const [colocado, ...anteriores] = s.medidores;
  const detalle = [s.categoria ? CATEGORIA_ETIQUETA[s.categoria] : null, s.plan].filter(Boolean).join(' · ');
  return (
    <li className="flex items-start gap-3 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-marca-tenue text-marca-texto">
        <Icon className="size-[1.1rem]" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="font-semibold text-tinta">{SERVICIO_ETIQUETA[s.servicio]}</p>
          <EstadoServicioBadge estado={s.estado} />
          {s.tieneSubsidio && <Badge tone="marca">Con subsidio</Badge>}
          {alGestionar && s.estado !== 'baja' && (
            <button type="button" onClick={alGestionar} className="ml-auto min-h-11 px-2 text-sm font-semibold text-marca-texto underline">
              Gestionar
            </button>
          )}
        </div>
        <p className="text-sm text-tinta-suave">
          {detalle && <>{detalle} · </>}Desde el {formatDate(s.fechaAlta)}
          {s.fechaBaja && <> · Baja el {formatDate(s.fechaBaja)}</>}
        </p>
        {colocado && (
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-tinta">
            <Gauge className="size-4 shrink-0 text-tinta-suave" aria-hidden />
            Medidor <span className="font-semibold tabular-nums">{colocado.numero}</span>
            <span className="text-tinta-suave">
              · {colocado.tipo}
              {Number(colocado.factorMult) !== 1 && <> · multiplica por {Number(colocado.factorMult)}</>}
            </span>
          </p>
        )}
        {s.cuotas
          .filter((c) => c.canceladoEl === null)
          .map((c) => (
            <p key={`cuota-${c.id}`} className="flex flex-wrap items-center gap-x-1.5 text-sm text-tinta">
              <CalendarClock className="size-4 shrink-0 text-tinta-suave" aria-hidden />
              {c.descripcion}
              <span className="text-tinta-suave">
                · {c.cuotaDelMes ? `cuota ${c.cuotaDelMes.numero} de ${c.cuotas}: ${formatMoney(c.cuotaDelMes.importe)}` : `${c.cuotas} cuotas desde ${c.primerMes.slice(5)}/${c.primerMes.slice(0, 4)}`}
              </span>
            </p>
          ))}
        {anteriores.map((m) => (
          <p key={m.id} className="pl-[1.375rem] text-xs text-tinta-suave">
            Antes: <span className="tabular-nums">{m.numero}</span>, retirado el {m.retiradoEl ? formatDate(m.retiradoEl) : '—'}
          </p>
        ))}
      </div>
    </li>
  );
}

interface ConexionCardProps {
  conexion: ConexionDetalle;
  compact?: boolean;
  /** Si vienen, la tarjeta ofrece sumar un servicio y editar el domicilio. */
  alSumarServicio?: () => void;
  alEditar?: () => void;
  alCambiarTitular?: () => void;
  /** Si viene, cada servicio ofrece cambiarlo, cortarlo o darlo de baja. */
  alGestionar?: (servicioId: number) => void;
}

/** Una conexión con sus servicios y medidores. Se usa en la ficha del socio y en el panel del mapa. */
export function ConexionCard({ conexion, compact, alSumarServicio, alEditar, alCambiarTitular, alGestionar }: ConexionCardProps) {
  return (
    <section className={compact ? '' : 'rounded-2xl border border-linea bg-superficie'}>
      <header className={compact ? 'pb-1' : 'border-b border-linea px-4 py-3'}>
        <p className="flex items-start gap-2 font-semibold text-tinta">
          <MapPin className="mt-0.5 size-4 shrink-0 text-marca-texto" aria-hidden />
          {conexion.direccion}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-sm text-tinta-suave">
          <span>
            Conexión <span className="tabular-nums">{conexion.numero}</span>
          </span>
          {conexion.zona && <span>{conexion.zona}</span>}
          {conexion.ruta && (
            <span className="flex items-center gap-1">
              <Route className="size-3.5" aria-hidden />
              Parada {conexion.ordenRuta}
            </span>
          )}
        </p>
      </header>
      <ul className={compact ? 'divide-y divide-linea' : 'divide-y divide-linea px-4'}>
        {conexion.servicios.map((s) => (
          <Servicio key={s.id} s={s} alGestionar={alGestionar ? () => alGestionar(s.id) : undefined} />
        ))}
      </ul>
      {(alSumarServicio || alEditar) && (
        <div className={compact ? 'flex flex-wrap gap-2 pt-2' : 'flex flex-wrap gap-2 border-t border-linea px-4 py-3'}>
          {alSumarServicio && (
            <Button variant="secondary" icon={Plus} onClick={alSumarServicio}>
              Sumar un servicio
            </Button>
          )}
          {alEditar && (
            <Button variant="secondary" icon={Pencil} onClick={alEditar}>
              Editar domicilio
            </Button>
          )}
          {alCambiarTitular && (
            <Button variant="ghost" icon={ArrowLeftRight} onClick={alCambiarTitular}>
              Cambiar titular
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
