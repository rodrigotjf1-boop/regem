'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { getCategoria, podePerm } from '@/lib/api';
import { apiConferenciaFiscal, lerConferenciaDisponivel } from '@/lib/api-conferencia-fiscal';
import { enderecoDaAba, fraseDoCadastro, type ProdutoAberto } from '@/lib/conferencia-fiscal';

/**
 * A frase da conferência fiscal no cadastro (FR-2): só quando um código não confere, com o atalho para a Conferência. É um aviso: o
 * cadastro grava como sempre. Sem a conferência neste ambiente, ou sem conseguir ler, não aparece nada.
 */
export function AvisoFiscalDoProduto({ produtoId }: { produtoId: string }) {
  const [p, setP] = useState<ProdutoAberto | null>(null);
  useEffect(() => {
    setP(null);
    // Lido depois do primeiro desenho: o servidor não tem o token (ERR-547).
    const categoria = getCategoria();
    if (categoria !== 'presidente' && !(categoria === 'gerente' && podePerm('fiscal'))) return;
    let vale = true;
    void (async () => {
      if (!(await lerConferenciaDisponivel()) || !vale) return;
      const lido = await apiConferenciaFiscal.produto(produtoId);
      if (vale) setP(lido);
    })().catch(() => {});
    return () => {
      vale = false;
    };
  }, [produtoId]);

  const frase = p && fraseDoCadastro(p);
  if (!p || !frase) return null;
  return (
    <div role="note" data-aviso-fiscal>
      <Faixa tom={p.trava ? 'critico' : 'aviso'} titulo={frase.titulo} texto={frase.texto}>
        <Link href={enderecoDaAba('conferencia', p.id)} className="mt-1 inline-block font-semibold text-foreground underline underline-offset-2">
          Ver na Conferência fiscal
        </Link>
      </Faixa>
    </div>
  );
}
