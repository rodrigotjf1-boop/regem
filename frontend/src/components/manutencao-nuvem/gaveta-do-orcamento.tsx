'use client';

import { useEffect, useRef, useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Secao } from '@/components/financeiro/contas/pecas';
import { Alto, Carregando, useFocoNoTopo, type DaGaveta } from '@/components/manutencao/pecas';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { apiManutencaoNuvem as api } from '@/lib/api-manutencao-nuvem';
import { Orcamentos, QuadrosDoOrcamento, type QuadroDoOrcamento } from './orcamentos';
import { SEM_NUVEM, useDaNuvem, type AoAbrir } from './pecas';

// A GAVETA DE UM ORÇAMENTO: a que "O que pede você" e a ficha do aparelho abrem. A do serviço da agenda mostra o mesmo, junto com o prazo.

/** `mandar`: as empresas que acabaram de entrar. A conferência da mensagem abre sozinha, uma vez. */
export function GavetaDoOrcamento({ id, nome, vez, voltarPara, aoMudar, aoFechar, aoAbrir, mandar }: DaGaveta & { aoAbrir: AoAbrir; mandar?: readonly string[] }) {
  const { l, carregar } = useDaNuvem(() => api.orcamento(id), vez, 'Não consegui abrir os orçamentos agora.');
  const [quadro, setQuadro] = useState<QuadroDoOrcamento | null>(null);
  const d = l.tipo === 'ok' ? l.v : null;
  useFocoNoTopo(d);
  const aMandar = useRef(mandar);
  useEffect(() => {
    if (!d || !aMandar.current?.length) return;
    const empresas = d.empresas.filter((e) => e.pode.mandar && aMandar.current!.includes(e.id));
    aMandar.current = undefined;
    if (empresas.length) setQuadro({ que: 'mandar', d, empresas });
  }, [d]);
  return (
    <>
      <Gaveta
        titulo={`Orçamentos: ${d?.de.nome ?? nome}`}
        aoFechar={aoFechar}
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {d && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir({ que: d.de.que, id: d.de.id, nome: d.de.nome })}>
                {d.de.que === 'servico' ? 'Abrir a manutenção' : 'Abrir a ficha'}
              </Button>
            )}
          </>
        }
      >
        {l.tipo === 'lendo' && <Carregando texto="Abrindo os orçamentos…" />}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {l.tipo === 'ok' && (
          <div className="space-y-4">
            <Alto>{[l.v.oQue, l.v.loja].filter(Boolean).join(' · ')}</Alto>
            {l.velha && <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />}
            <Orcamentos d={l.v} abrir={setQuadro} aoAbrir={aoAbrir} aoMudar={aoMudar} />
          </div>
        )}
      </Gaveta>
      <QuadrosDoOrcamento quadro={quadro} aoMudar={aoMudar} aoFechar={() => setQuadro(null)} />
    </>
  );
}

/** Na gaveta do serviço que uma empresa faz: os orçamentos dele, ou o botão de pedir. `ler` falso = em Tarefas, onde só se anota. */
export function useOrcamentoDoServico(id: string, vez: number, ler: boolean) {
  const { l, carregar } = useDaNuvem(ler ? () => api.orcamentoDoServico(id) : SEM_NUVEM, vez, 'Não consegui ler os orçamentos agora.');
  const [quadro, setQuadro] = useState<QuadroDoOrcamento | null>(null);
  const v = l.tipo === 'ok' && l.v?.pode ? l.v : null;
  /** A empresa escolhida: "Já foi feito" já vem com o nome dela. */
  const escolhida = v?.orcamento?.empresas.find((e) => e.situacao === 'escolhida') ?? null;
  return { l, v, carregar, quadro, setQuadro, escolhida };
}
export type OrcamentoNoServico = ReturnType<typeof useOrcamentoDoServico>;

export function ParteDosOrcamentos({ o, de, aoAbrir, aoMudar }: { o: OrcamentoNoServico; de: { id: string; nome: string }; aoAbrir: AoAbrir; aoMudar: () => void }) {
  const { l, v, carregar, setQuadro } = o;
  if (l.tipo === 'lendo') return <Carregando texto="Lendo os orçamentos…" linhas={1} />;
  if (l.tipo === 'erro') return <Falhou msg={l.msg} tentar={carregar} />;
  if (!v || (!v.orcamento && !v.pode.pedir)) return null;
  return (
    <Secao titulo="Os orçamentos">
      {l.velha && <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />}
      {v.orcamento ? (
        <Orcamentos d={v.orcamento} abrir={setQuadro} aoAbrir={aoAbrir} aoMudar={aoMudar} />
      ) : (
        <>
          <p className="break-words text-sm">{v.pode.porque ?? 'Peço a até três empresas e mostro as respostas lado a lado. Quem escolhe e fecha é você.'}</p>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir({ que: 'pedir-orcamento', de: 'servico', id: de.id, nome: de.nome })}>
            {v.pode.porque ? 'Anotar um orçamento que recebi' : 'Pedir orçamento'}
          </Button>
        </>
      )}
    </Secao>
  );
}
