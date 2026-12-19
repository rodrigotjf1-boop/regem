'use client';

import { useParams } from 'next/navigation';
import { PaginaDoTrabalhador } from '@/components/trabalhador-publico/pagina-do-trabalhador';

// A página que o link do trabalhador abre (frente 3 da contratação; protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "Convocação", seção 6): as convocações para responder e os turnos oferecidos. Sem login, sem o Shell e sem guardar
// nada no aparelho.
export default function PaginaDoTrabalhadorRota() {
  const params = useParams();
  return <PaginaDoTrabalhador codigo={String(params?.codigo ?? '')} />;
}
