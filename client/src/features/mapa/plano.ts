import { useQuery } from '@tanstack/react-query';
import type { PlanoPropio } from '@shared';
import { api } from '../../lib/api';

/**
 * El plano propio de la cooperativa (sus calles y plazas), o `null` si usa las del mapa base.
 * Cambia muy de vez en cuando: se pide una sola vez mientras la app está abierta.
 */
export const usePlano = () => useQuery({ queryKey: ['plano'], queryFn: () => api.get<PlanoPropio | null>('/plano'), staleTime: Infinity, retry: 1 });
