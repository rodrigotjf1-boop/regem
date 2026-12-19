'use client';

import { useParams } from 'next/navigation';
import { PaginaDaAdmissao } from '@/components/admissao-publica/pagina-da-admissao';

// A página que o link seguro da admissão abre (frente 2 da contratação; protótipo `mockups/regem-contratacao-
// intermitente.html`, aba "Admissão"): os dados do registro, o documento com foto, a chave Pix (no intermitente) e o termo
// de imagem. Sem login, sem o Shell e sem guardar nada no aparelho.
export default function LinkDaAdmissaoPage() {
  const params = useParams();
  return <PaginaDaAdmissao codigo={String(params?.codigo ?? '')} />;
}
