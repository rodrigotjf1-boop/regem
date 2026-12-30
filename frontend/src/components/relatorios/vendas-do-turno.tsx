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

// VENDAS DO TURNO — só o presidente (pedido do dono, 29/12/2026): o faturamento do turno, o que passou pelo caixa, o pagamento online
// (aplicativo, Pix do cardápio) e o do totem, com as vendas uma a uma. O servidor só manda o resumo ao presidente; sem ele, nada aparece.
// O papel do fechamento não traz nenhum destes números: quem conta o caixa continua sem ver o que a loja vendeu.

export type Parte = { vendas: number; valor: number };
export type ResumoDoTurno = {
  total: Parte; noCaixa: Parte; online: Parte; onlineDasDoCaixa: number; noTotem: Parte; pixTransferido: Parte; aReceber: Parte; gorjeta: number;
  /** Tinha valor a receber e foi concluído sem ninguém registrar o pagamento. A API de antes de 30/12/2026 não manda. */
  semRegistro?: Parte;
};
type Paga = 'caixa' | 'online' | 'totem' | 'pix_transferido' | 'a_receber' | 'sem_registro';
type Onde = 'balcao' | 'mesa' | 'totem' | 'retirada' | 'entrega';
type Venda = {
  chave: string; onde: Onde; plataforma: string | null; numero: string | null; quando: string; valor: number;
  formas: string[]; paga: Paga; online: number;
};

const ONDE: Record<Onde, string> = { balcao: 'Balcão', mesa: 'Mesa', totem: 'Totem', retirada: 'Retirada', entrega: 'Entrega' };
const SITUACOES: (Situacao<Venda> & { chave: string })[] = [
  ...(Object.keys(ONDE) as Onde[]).map((o) => ({ chave: o as string, rotulo: ONDE[o], filtro: (v: Venda) => v.onde === o })),
  { chave: 'online', rotulo: 'Pagamento online', filtro: (v) => v.online > 0 },
  { chave: 'direto', rotulo: 'Pix transferido', filtro: (v) => v.paga === 'pix_transferido' },
  { chave: 'receber', rotulo: 'A receber', filtro: (v) => v.paga === 'a_receber', tom: 'aviso' },
  { chave: 'sem-registro', rotulo: 'Sem pagamento registrado', filtro: (v) => v.paga === 'sem_registro', tom: 'aviso' },
];
// A venda recebida no caixa não leva selo: é o comum.
const SELO: Partial<Record<Paga, string>> = { online: 'pagamento online', totem: 'pago no totem', pix_transferido: 'Pix transferido' };
// Estas pedem alguém: falta receber, ou falta saber quem recebeu.
const PEDE_ALGUEM: Partial<Record<Paga, string>> = { a_receber: 'a receber', sem_registro: 'sem pagamento registrado' };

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
              {PEDE_ALGUEM[v.paga] ? <Selo tom="aviso">{PEDE_ALGUEM[v.paga]}</Selo> : SELO[v.paga] && <Selo>{SELO[v.paga]}</Selo>}
              {v.paga !== 'online' && v.online > 0 && <Selo>{brl(v.online)} online</Selo>}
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
  if (!resumo.online) return null; // a API de antes de 29/12/2026, nos minutos em que a tela nova já subiu e ela não
  const parte = (rotulo: string, p: Parte) => ({ rotulo, valor: brl(p.valor), apoio: vendasEm(p.vendas) });
  const semRegistro = resumo.semRegistro?.vendas ? resumo.semRegistro : null;
  return (
    <section className="space-y-2" aria-labelledby="vendas-do-turno" data-vendas-do-turno>
      <h3 id="vendas-do-turno" className={`text-xs font-bold ${texto2}`}>Vendas do turno</h3>
      <Indicadores
        itens={[
          { ...parte('Faturamento do turno', resumo.total), largo: true },
          parte('Recebido neste caixa', resumo.noCaixa),
          parte('Pagamento online', resumo.online),
          resumo.noTotem.vendas > 0 && parte('Pago no totem', resumo.noTotem),
          resumo.pixTransferido.valor > 0 && parte('Pix transferido', resumo.pixTransferido),
          resumo.aReceber.vendas > 0 && parte('Ainda a receber', resumo.aReceber),
          semRegistro && parte('Sem pagamento registrado', semRegistro),
        ]}
      />
      {semRegistro && (
        <p className="text-sm" data-sem-registro>
          “Sem pagamento registrado”: tinha valor a receber na entrega e foi concluído sem ninguém registrar como o cliente pagou. Costuma ser o aplicativo
          que deu a entrega por terminada antes de a loja finalizar. O que o entregador trouxe {semRegistro.vendas === 1 ? 'desta venda' : 'destas vendas'}{' '}
          aparece como sobra na contagem do caixa. Confira com ele.
        </p>
      )}
      <p className={`text-xs ${texto2}`}>
        A mesma conta dos Relatórios de vendas{resumo.gorjeta > 0 ? `, sem os ${brl(resumo.gorjeta)} de taxa de serviço` : ''}. “Pagamento online” é o que
        foi pago no iFood, na 99, no Anota AI ou no Pix do cardápio, sem passar por este caixa.
        {resumo.onlineDasDoCaixa > 0 && ` Dele, ${brl(resumo.onlineDasDoCaixa)} são de vendas recebidas aqui: o cupom que o aplicativo paga ou a parte paga antes.`} Só
        a presidência vê, e não sai na impressão do fechamento.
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
