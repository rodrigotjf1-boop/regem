'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { semResposta } from '@/lib/api-conferencia-fiscal';
import { apiCompras } from '@/lib/api-compras-prontas';
import { fornecedorDaRecusa, type ContatoMudado, type CorpoDoContato, type FornecedorNaGaveta } from '@/lib/fornecedores-das-compras';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { DialogoDoContato } from './dialogos';

/** O contato mudou: o aviso ao antigo que não saiu fica mais tempo na tela, porque pede uma ligação. */
export function avisarAMudanca({ aviso }: ContatoMudado): void {
  if (!aviso) toast.success('Contato mudado.');
  else if (aviso.saiu) toast.success(aviso.texto, 9_000);
  else toast.info(aviso.texto, 15_000);
}

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string; sumiu: boolean } | { tipo: 'pronto'; f: FornecedorNaGaveta; recado: string };

/**
 * "Mudar o contato" para quem não está na gaveta do fornecedor: "Como ele recebe" abre este, com as compras ligadas. Lê o cadastro antes, para a porta
 * saber qual contato a pessoa viu.
 */
export function ContatoPelasCompras({ id, nome, aoFechar, aoMudar }: { id: string; nome: string; aoFechar: () => void; aoMudar: () => void }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const ler = useRef(soAMaisNova()).current;
  const carregar = useCallback(
    (recado = '') => {
      setEstado({ tipo: 'carregando' });
      void ler(
        () => apiCompras.fornecedor(id),
        (f) => setEstado({ tipo: 'pronto', f, recado }),
        (e) => setEstado({ tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir o contato agora.'), sumiu: e instanceof ApiError && e.status === 404 }),
      );
    },
    [id, ler],
  );
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  async function mudar(corpo: CorpoDoContato) {
    try {
      const r = await apiCompras.mudarContato(id, corpo);
      avisarAMudanca(r);
      aoMudar();
      aoFechar();
    } catch (e) {
      const agora = e instanceof ApiError ? fornecedorDaRecusa(e.details) : null;
      if (agora) return setEstado({ tipo: 'pronto', f: agora, recado: handleApiError(e, 'O cadastro dele mudou. Confira como está agora.') });
      if (!semResposta(e)) throw e;
      aoMudar();
      carregar('A resposta não chegou. Confira se o contato já mudou antes de tentar de novo.');
    }
  }

  if (estado.tipo === 'pronto') return <DialogoDoContato key={`${estado.f.contato.versao} ${estado.recado}`} f={estado.f} recado={estado.recado || undefined} aoFechar={aoFechar} aoMudar={mudar} />;
  return (
    <Dialogo titulo={`Mudar o contato: ${nome}`} aoFechar={aoFechar}
      rodape={<Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={aoFechar}>Voltar</Button>}>
      {estado.tipo === 'carregando' ? (
        <div aria-busy="true">
          <p className="sr-only" role="status">Carregando o contato…</p>
          <SkeletonList rows={3} />
        </div>
      ) : (
        <div role="alert" className="space-y-3 text-sm">
          <p className="break-words">{estado.msg}</p>
          {!estado.sumiu && <Button type="button" variant="outline" onClick={() => carregar()}>Tentar de novo</Button>}
        </div>
      )}
    </Dialogo>
  );
}
