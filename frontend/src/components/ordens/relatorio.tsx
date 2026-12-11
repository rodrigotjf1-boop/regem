'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { FiltroSelect, Filtros, ListaDados, Vazio, dataBr, num, texto2 } from '@/components/ui/lista';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { consultaDosDias } from '@/lib/periodo-da-lista';
import { quantidadeLegivel, totaisDoResumo, totalParaMostrar } from '@/lib/totais-do-relatorio';

/* eslint-disable @typescript-eslint/no-explicit-any */
const PERIODOS = [
  { v: '7', rotulo: 'Últimos 7 dias' },
  { v: '30', rotulo: 'Últimos 30 dias' },
  { v: '90', rotulo: 'Últimos 90 dias' },
];

// Planejado × produzido das ordens concluídas no período — é onde a quebra aparece. Os totais vêm
// do servidor, somados sobre o período inteiro; a tabela mostra as ordens mais recentes.
export function RelatorioOrdens() {
  const [periodo, setPeriodo] = useState('30');
  // A resposta guarda o período que a PEDIU (EST-R3-14): o rótulo sai dele, nunca do seletor de agora.
  const [dados, setDados] = useState<{ dias: string; resposta: any } | null>(null);
  const [erro, setErro] = useState('');
  // SÓ A LEITURA MAIS NOVA PINTA A TELA (EST-R3-14 da auditoria do Estoque, rodada 3; V64): com 90 dias e logo 7, a resposta de 90
  // que chegava por último trocava os totais — oito ordens sob "últimos 7 dias" — e o erro dela apagava a leitura boa de 7. Agora a
  // resposta, o erro e o "terminou" de uma leitura superada são descartados.
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(
    (dias: string) => {
      setErro('');
      setDados(null);
      // "Últimos 7 dias" = sete datas contando hoje NO DIA DA LOJA (EST-R1-97): a tela manda só `dias=N` e o servidor resolve
      // pelo fuso gravado da loja — a conta no navegador era sempre a de São Paulo.
      return ler(
        () => api.ordensRelatorio(consultaDosDias(dias)),
        (resposta) => setDados({ dias, resposta }),
        (e) => setErro(e instanceof Error ? e.message : 'Erro ao carregar o relatório'),
      );
    },
    [ler],
  );
  useEffect(() => {
    void carregar(periodo);
  }, [carregar, periodo]);
  // Saiu da tela: nenhuma leitura em curso mexe mais no estado.
  useEffect(() => () => ler.invalidar(), [ler]);

  const resumo = dados?.resposta?.resumo;
  const itens: any[] = dados?.resposta?.itens ?? [];
  const rotuloPeriodo = PERIODOS.find((p) => p.v === dados?.dias)?.rotulo.toLowerCase();
  // Os totais POR UNIDADE (EST-R2-24): grama já somada em kg e ml em litro pelo servidor; o que não se soma (kg × porção) vem em
  // linhas separadas — cada valor do cartão é uma linha, nunca um número que mistura grandezas. A massa ou o volume abaixo de 1 kg
  // (1 litro) aparece em grama (ml), e nenhum valor diferente de zero vira "0" (EST-R3-15).
  const totais = totaisDoResumo(resumo).map(totalParaMostrar);
  const kpi = (rotulo: string, valores: string[]) => (
    <div className="min-w-0 rounded-md border border-border bg-card p-3">
      <dt className={`text-xs font-bold ${texto2}`}>{rotulo}</dt>
      <dd className={`font-mono font-semibold [overflow-wrap:anywhere] ${valores.length > 1 ? 'text-base' : 'text-xl'}`}>
        {valores.map((v, i) => (
          <span key={`${rotulo}-${i}`} className="block">{v}</span>
        ))}
      </dd>
    </div>
  );
  const comUnidade = (n: unknown, unidade: string) => (unidade ? `${quantidadeLegivel(n)} ${unidade}` : quantidadeLegivel(n));
  const aderencia = (t: { aderencia: number | null; unidade: string }) =>
    t.aderencia == null ? '—' : totais.length > 1 ? `${num(t.aderencia)}% · ${t.unidade}` : `${num(t.aderencia)}%`;

  return (
    <section className="space-y-3" aria-labelledby="relatorio-titulo">
      <div>
        <h2 id="relatorio-titulo" tabIndex={-1} className="font-display text-xl font-bold outline-none">Planejado × produzido</h2>
        <p className={`text-sm ${texto2}`} role="status" aria-live="polite">
          {erro ? 'não carregou' : !resumo ? 'carregando…' : `${resumo.ordens} ${resumo.ordens === 1 ? 'ordem concluída' : 'ordens concluídas'} · ${rotuloPeriodo}`}
        </p>
      </div>
      <Filtros>
        <FiltroSelect id="relatorio-periodo" rotulo="Período" opcoes={PERIODOS} valor={periodo} aoMudar={setPeriodo} />
      </Filtros>
      {erro ? (
        <Card className="space-y-3 p-5 text-sm">
          <p role="alert">{erro}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void carregar(periodo)}>Tentar de novo</Button>
        </Card>
      ) : !resumo ? (
        <SkeletonList rows={4} />
      ) : (
        <>
          <dl aria-label="Totais do período" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {kpi('Ordens', [String(resumo.ordens)])}
            {kpi('Planejado', totais.length ? totais.map((t) => comUnidade(t.planejado, t.unidade)) : ['0'])}
            {kpi('Produzido', totais.length ? totais.map((t) => comUnidade(t.produzido, t.unidade)) : ['0'])}
            {kpi('Aderência', totais.length ? totais.map(aderencia) : ['—'])}
          </dl>
          {itens.length === 0 ? (
            <Vazio>Nenhuma ordem concluída neste período.</Vazio>
          ) : (
            // A lista do modelo do Estoque: tabela na tela larga, cartões quando não cabe — nunca rola para o lado
            // (a tabela de 520 px rolava abaixo de ~560 px; ERR-476).
            <ListaDados
              legenda="Planejado e produzido por ordem"
              linhas={itens}
              chave={(r) => String(r.id)}
              nome={(r) => r.fichaNome ?? 'Ficha'}
              colunas={[
                { titulo: 'Ficha', celula: (r) => <span className="font-bold">{r.fichaNome ?? 'Ficha'}</span> },
                { titulo: 'Data', celula: (r) => <span className="whitespace-nowrap font-mono">{dataBr(r.dataProducao)}</span> },
                { titulo: 'Planejado', celula: (r) => <span className="whitespace-nowrap font-mono">{quantidadeLegivel(r.planejada)} {r.unidade}</span>, classe: 'text-right' },
                { titulo: 'Produzido', celula: (r) => <span className="whitespace-nowrap font-mono">{quantidadeLegivel(r.produzida)} {r.unidade}</span>, classe: 'text-right' },
                {
                  titulo: 'Quebra',
                  celula: (r) => <span className={`whitespace-nowrap font-mono ${r.quebra > 0 ? 'font-bold' : ''}`}>{r.quebra > 0 ? `−${quantidadeLegivel(r.quebra)}` : '0'}</span>,
                  classe: 'text-right',
                },
              ]}
            />
          )}
          {itens.length < resumo.ordens && (
            <p className={`text-sm ${texto2}`}>A tabela mostra as {itens.length} ordens mais recentes; os totais acima são de todas as {resumo.ordens} do período.</p>
          )}
        </>
      )}
    </section>
  );
}
