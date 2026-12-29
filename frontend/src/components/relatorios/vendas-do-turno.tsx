'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { vendasEm } from '@/lib/contagem-da-maquininha';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { ROTULO_DO_CANAL } from '@/lib/atendimento';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Selo, Situacoes, brl, texto2, type Situacao } from '@/components/ui/lista';
import { ErroDeLeitura, Indicadores } from '@/components/relatorios/pecas';
import { useLeitura } from '@/components/relatorios/leitura';

// VENDAS DO TURNO — só o presidente (pedido do dono, 29/12/2026): o faturamento do turno, o que passou pelo caixa e o que foi pago fora
// dele (aplicativo, Pix do cardápio, totem), com as vendas uma a uma. O servidor só manda o resumo ao presidente; sem ele, nada aparece.
// O papel do fechamento não traz nenhum destes números: quem conta o caixa continua sem ver o que a loja vendeu.

export type Parte = { vendas: number; valor: number };
export type ResumoDoTurno = { total: Parte; noCaixa: Parte; foraDoCaixa: Parte; aReceber: Parte; gorjeta: number };
type Onde = 'balcao' | 'mesa' | 'totem' | 'retirada' | 'entrega';
type Venda = {
  chave: string; onde: Onde; plataforma: string | null; numero: string | null; quando: string; valor: number;
  formas: string[]; noCaixa: boolean; aReceber: boolean;
};

const ONDE: Record<Onde, string> = { balcao: 'Balcão', mesa: 'Mesa', totem: 'Totem', retirada: 'Retirada', entrega: 'Entrega' };
const SITUACOES: (Situacao<Venda> & { chave: string })[] = [
  ...(Object.keys(ONDE) as Onde[]).map((o) => ({ chave: o as string, rotulo: ONDE[o], filtro: (v: Venda) => v.onde === o })),
  { chave: 'fora', rotulo: 'Pagas fora do caixa', filtro: (v) => !v.noCaixa && !v.aReceber },
  { chave: 'receber', rotulo: 'A receber', filtro: (v) => v.aReceber, tom: 'aviso' },
];

function ListaDasVendas({ turnoId }: { turnoId: string }) {
  const [sit, setSit] = useState(-1);
  const lida = useLeitura<{ vendas: Venda[] }>(() => api.vendasDoTurno(turnoId), turnoId);
  if (lida.erro) return <ErroDeLeitura oQue="as vendas deste turno" motivo={lida.erro} aoTentar={lida.recarregar} ocupado={lida.carregando} />;
  if (!lida.dados) return <SkeletonList rows={3} />;
  const todas = lida.dados.vendas;
  const opcoes = SITUACOES.filter((s) => todas.some(s.filtro));
  const linhas = sit < 0 ? todas : todas.filter(opcoes[sit].filtro);
  return (
    <div className="space-y-2">
      <Situacoes base={todas} opcoes={opcoes} valor={sit} aoMudar={setSit} />
      <ul className="divide-y divide-border rounded-md border border-border">
        {linhas.map((v) => (
          <li key={v.chave} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2">
            <span className="min-w-0 flex-1 basis-48">
              <span className="font-semibold">
                {ONDE[v.onde]}{v.numero ? ` ${v.numero}` : ''}
              </span>
              {v.plataforma && <span className={texto2}> · {v.plataforma === 'manual' ? 'lançado pela loja' : (ROTULO_DO_CANAL[v.plataforma] ?? v.plataforma)}</span>}
              <span className={`block text-xs ${texto2}`}>
                {dataHoraNaLoja(v.quando)}{v.formas.length > 0 && ` · ${v.formas.join(' e ')}`}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              {v.aReceber ? <Selo tom="aviso">a receber</Selo> : !v.noCaixa && <Selo>fora do caixa</Selo>}
              <span className="whitespace-nowrap font-mono">{brl(v.valor)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function VendasDoTurno({ turnoId, resumo }: { turnoId: string; resumo: ResumoDoTurno }) {
  const [aberta, setAberta] = useState(false);
  const parte = (rotulo: string, p: Parte) => ({ rotulo, valor: brl(p.valor), apoio: vendasEm(p.vendas) });
  return (
    <section className="space-y-2" aria-labelledby="vendas-do-turno" data-vendas-do-turno>
      <h3 id="vendas-do-turno" className={`text-xs font-bold ${texto2}`}>Vendas do turno</h3>
      <Indicadores
        itens={[
          { ...parte('Faturamento do turno', resumo.total), largo: true },
          parte('Recebido neste caixa', resumo.noCaixa),
          parte('Pago fora do caixa', resumo.foraDoCaixa),
          resumo.aReceber.vendas > 0 && parte('Ainda a receber', resumo.aReceber),
        ]}
      />
      <p className={`text-xs ${texto2}`}>
        A mesma conta dos Relatórios de vendas{resumo.gorjeta > 0 ? `, sem os ${brl(resumo.gorjeta)} de taxa de serviço` : ''}. “Fora do caixa” é o que o
        cliente pagou no aplicativo, no Pix do cardápio ou no totem. Só a presidência vê, e não sai na impressão do fechamento.
      </p>
      {resumo.total.vendas > 0 && (
        <Button type="button" variant="outline" size="sm" aria-expanded={aberta} onClick={() => setAberta((a) => !a)}>
          {aberta ? 'Esconder as vendas' : resumo.total.vendas === 1 ? 'Ver a venda' : `Ver as ${resumo.total.vendas} vendas`}
        </Button>
      )}
      {aberta && <ListaDasVendas turnoId={turnoId} />}
    </section>
  );
}
