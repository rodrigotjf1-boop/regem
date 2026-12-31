'use client';

import { useParams } from 'next/navigation';
import { PaginaDaEntrevista } from '@/components/entrevista-publica/pagina-da-entrevista';

// A página que o convite da entrevista abre (CV4). Sem login, sem o menu do Regem e sem guardar nada no aparelho.
export default function EscolhaDoHorarioPage() {
  const params = useParams();
  return <PaginaDaEntrevista codigo={String(params?.codigo ?? '')} />;
}
