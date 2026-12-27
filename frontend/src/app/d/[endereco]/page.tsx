'use client';

import { useParams } from 'next/navigation';
import { PaginaDaCopia } from '@/components/copia-publica/pagina-da-copia';

// A página que o link da cópia dos dados abre (fase CD1; protótipo `mockups/regem-dados-da-loja.html`, CD-7). Sem login e sem o Shell.
export default function LinkDaCopiaPage() {
  const params = useParams();
  return <PaginaDaCopia endereco={String(params?.endereco ?? '')} />;
}
