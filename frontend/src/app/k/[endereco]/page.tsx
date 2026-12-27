'use client';

import { useParams } from 'next/navigation';
import { PaginaDoEscritorioPublica } from '@/components/pacote-do-escritorio/pagina';

// A página que o link do e-mail abre (protótipo `mockups/regem-pacote-do-contador.html`, "A página do contador"): o código do WhatsApp e, depois dele, os arquivos da pessoa.
// Sem login, sem o Shell e sem guardar nada no aparelho.
export default function PaginaDoEscritorioRota() {
  const params = useParams();
  return <PaginaDoEscritorioPublica endereco={String(params?.endereco ?? '')} />;
}
