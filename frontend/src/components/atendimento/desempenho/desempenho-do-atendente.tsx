'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { brl } from '@/components/ui/lista';
import { SeloDoNivel } from '@/components/atendimento/selo-do-nivel';
import { ROTULO_DO_TIPO } from '@/lib/atendimento';
import {
  NOME_DO_BLOCO,
  diaCurto,
  lerDesempenho,
  pct,
  tempoDe,
  textoDaChave,
  textoDoPico,
  usd,
  type Desempenho,
} from '@/lib/desempenho-do-atendente';
import { GavetaDoDesempenho, type QualGaveta } from './gaveta-do-desempenho';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PARTE "ATENDENTE VIRTUAL" DOS NÚMEROS (fase D1; protótipo `mockups/regem-desempenho-atendente.html`, versão 2 APROVADA pelo
// dono em 01/12/2026 — "todos os dados para análise do funcionamento do atendente"). O mesmo período e a mesma loja da página
// (o presidente pode somar as lojas). Cada bloco que o servidor não leu vem `null` e aparece "—", nunca zero (V37). Tudo se
// arruma pela LARGURA DA PEÇA (V45): nada rola para o lado.

export type ConsultaDoDesempenho = { periodo: string; de?: string; ate?: string };

const num = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('pt-BR'));
const pctTexto = (p: number | null) => (p == null ? '—' : `${p}%`);

export function DesempenhoDoAtendente({ consulta, texto, todas, largura }: { consulta: ConsultaDoDesempenho; texto: string; todas: boolean; largura: number }) {
  const [dados, setDados] = useState<Desempenho | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [gaveta, setGaveta] = useState<QualGaveta | null>(null);
  // V64: só a resposta da leitura mais nova vale (trocar de período rápido não mistura os números).
  const vez = useRef(0);
  const chave = `${consulta.periodo}|${consulta.de ?? ''}|${consulta.ate ?? ''}|${todas ? 't' : 'l'}`;

  const ler = useCallback(async () => {
    const n = ++vez.current;
    setCarregando(true);
    setErro(null);
    try {
      const r: any = await api.atendimentoDesempenho(consulta, todas);
      if (n !== vez.current) return;
      setDados(lerDesempenho(r));
    } catch (e: any) {
      if (n !== vez.current) return;
      setErro(e?.message || 'Não consegui carregar os números do atendente.');
    } finally {
      if (n === vez.current) setCarregando(false);
    }
    // a chave junta o período e a loja: a leitura muda só quando eles mudam
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);

  useEffect(() => {
    void ler();
  }, [ler]);

  if (erro)
    return (
      <div role="alert" className="rounded-md border border-dashed border-input bg-card px-4 py-6 text-center">
        <p className="text-sm">Não consegui carregar os números do atendente. {erro}</p>
        <Button type="button" className="mt-3" onClick={() => void ler()} disabled={carregando}>
          Tentar de novo
        </Button>
      </div>
    );
  if (!dados)
    return (
      <p aria-busy="true" className="rounded-md border border-dashed border-input bg-card px-4 py-6 text-center text-sm text-secondary-foreground">
        Carregando os números do atendente…
      </p>
    );

  const { negocio: ng, equipe: eq, conversas: cv, respostas: rs, carrinhos: car, custo } = dados;
  const nada =
    !dados.naoMedido.length &&
    !cv?.conversas &&
    !eq?.total &&
    !ng?.pedidos.quantos &&
    !ng?.mudancas.total &&
    !ng?.cancelamentos;
  if (nada)
    return (
      <div className="rounded-md border border-dashed border-input bg-card px-4 py-8 text-center">
        <p className="font-semibold">Nenhuma conversa do atendente virtual {texto}.</p>
        <p className="mt-1 text-sm text-secondary-foreground">
          Se ele está desligado nesta loja, os números aparecem a partir do dia em que ele começar a responder.
        </p>
        <Link
          href="/delivery/configuracoes?aba=robo"
          className="mt-3 inline-flex min-h-10 items-center rounded-md border border-input bg-card px-3 text-sm font-semibold hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Delivery › Configurações › Robô de atendimento
        </Link>
      </div>
    );

  const kpis = largura >= 900 ? 'grid-cols-3' : largura >= 420 ? 'grid-cols-2' : 'grid-cols-1';
  const duas = largura >= 1000;
  const sozinho = cv ? Math.max(0, cv.conversas - cv.passaram) : null;
  const soDuvidas = cv ? Math.max(0, cv.conversas - cv.passaram - cv.comAcao) : null;
  const respostasTotais = rs ? rs.respondidas + rs.falhas : 0;
  const porConversa = custo && cv?.conversas && !dados.conversasSoDe30Dias ? custo.usd / cv.conversas : null;

  const resolveu: { nome: string; n: number | null; abre?: QualGaveta; claro?: boolean }[] = [
    { nome: 'Pedidos registrados no WhatsApp', n: ng?.pedidos.quantos ?? null, abre: 'pedidos' },
    { nome: 'Itens: pôr, tirar ou trocar', n: ng?.mudancas.itens ?? null, abre: 'mudancas' },
    { nome: 'Troco', n: ng?.mudancas.troco ?? null, abre: 'mudancas' },
    { nome: 'Endereço', n: ng?.mudancas.endereco ?? null, abre: 'mudancas' },
    { nome: 'Observação para o entregador', n: ng?.mudancas.observacao ?? null, abre: 'mudancas' },
    { nome: 'Cancelamentos pelo cliente', n: ng?.cancelamentos ?? null, abre: 'mudancas' },
    { nome: 'Retirada ↔ entrega', n: ng?.mudancas.tipo ?? null, abre: 'mudancas' },
    { nome: 'Só dúvidas (cardápio, horário, taxa, "cadê meu pedido?")', n: soDuvidas, claro: true },
  ];
  const maxR = Math.max(1, ...resolveu.map((r) => r.n ?? 0));
  const maxT = Math.max(1, ...(eq?.porTipo ?? []).map((t) => t.casos));
  const maxD = Math.max(1, ...(cv?.porDia ?? []).map((d) => d.conversas));

  return (
    <>
      {dados.conversasSoDe30Dias && (
        <p role="status" className="rounded-md border-l-4 border-info bg-info/10 px-4 py-3 text-sm">
          Os tempos de resposta, as falhas e os clientes atendidos guardam só os últimos 30 dias (até a fase D2). Neste período, eles mostram os 30 dias
          mais recentes; os pedidos, as mudanças e os casos valem o período inteiro.
        </p>
      )}
      {dados.naoMedido.length > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border-l-4 border-warn bg-warn/10 px-4 py-3 text-sm">
          <span className="min-w-0 flex-1">
            Não deu para ler agora: {dados.naoMedido.map((b) => NOME_DO_BLOCO[b] ?? b).join(', ')}. Esses números aparecem como —.
          </span>
          <Button type="button" variant="outline" onClick={() => void ler()} disabled={carregando}>
            Tentar de novo
          </Button>
        </div>
      )}

      <div className={`grid gap-3 ${kpis}`} aria-label="Resumo do atendente virtual">
        <Kpi
          rotulo="Conversas atendidas"
          valor={num(cv?.conversas)}
          ajuda={cv ? `${num(cv.clientes)} ${cv.clientes === 1 ? 'cliente' : 'clientes'}${cv.clientes ? ` · ${(cv.conversas / cv.clientes).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} por cliente` : ''}` : 'não deu para ler'}
          aoAbrir={cv ? () => setGaveta('conversas') : undefined}
        />
        <Kpi
          rotulo="Resolveu sozinho"
          valor={cv ? pctTexto(pct(sozinho!, cv.conversas)) : '—'}
          ok
          ajuda={cv ? `${num(sozinho)} ${sozinho === 1 ? 'conversa' : 'conversas'} sem passar à equipe` : 'não deu para ler'}
          aoAbrir={cv ? () => setGaveta('conversas') : undefined}
        />
        <Kpi
          rotulo="Passou à equipe"
          valor={num(eq?.total)}
          ajuda={
            eq
              ? `${cv ? `${pctTexto(pct(cv.passaram, cv.conversas))} das conversas · ` : ''}${eq.pegouEmSegMediana == null ? 'ninguém pegou ainda' : `a equipe pegou em ${tempoDe(eq.pegouEmSegMediana)} (mediana)`}`
              : 'não deu para ler'
          }
          aoAbrir={eq ? () => setGaveta('equipe') : undefined}
        />
        <Kpi
          rotulo="Pedidos registrados"
          valor={num(ng?.pedidos.quantos)}
          ajuda={ng ? `${brl(ng.pedidos.centavos / 100)}${car?.comecados ? ` · ${pctTexto(pct(car.registrados, car.comecados))} dos carrinhos` : ''}` : 'não deu para ler'}
          aoAbrir={ng ? () => setGaveta('pedidos') : undefined}
        />
        <Kpi
          rotulo="Tempo de resposta"
          valor={respostasTotais ? tempoDe(rs!.segMediana) : '—'}
          ajuda={respostasTotais ? `metade em até ${tempoDe(rs!.segMediana)} · 90% em até ${tempoDe(rs!.seg90)}` : rs ? 'nenhuma resposta medida no período' : 'não deu para ler'}
        />
        <Kpi
          rotulo="Falhas"
          valor={rs ? num(rs.falhas) : '—'}
          critico={!!rs?.falhas}
          ajuda={
            respostasTotais
              ? `${((rs!.falhas / respostasTotais) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% das respostas`
              : rs
                ? 'nenhuma resposta medida no período'
                : 'não deu para ler'
          }
        />
      </div>

      <div className={`grid gap-4 ${duas ? 'grid-cols-2' : 'grid-cols-1'}`}>
        <Cartao titulo="O que resolveu sozinho" id="t-ds-resolveu">
          <ul>
            {resolveu.map((r) => (
              <li key={r.nome}>
                <BarraDoNumero nome={r.nome} n={r.n} max={maxR} claro={r.claro} aoAbrir={r.abre && r.n ? () => setGaveta(r.abre!) : undefined} estreito={largura < 560} />
              </li>
            ))}
            <li className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border px-4 py-3 text-sm text-secondary-foreground">
              <span className="min-w-0">Forma de pagamento e CPF na nota</span>
              <span className="font-mono">—</span>
              <span className="w-full text-xs">entram com a C14 e a E4</span>
            </li>
          </ul>
          <p className="px-4 pb-3 text-xs text-secondary-foreground">
            Cada mudança conta uma vez, quando a loja aplicou. As que ficaram com o servidor da loja (&quot;pedida&quot;) entram quando ele aplica.
          </p>
        </Cartao>

        <Cartao titulo={'As mudanças: da conferência ao "Pronto"'} id="t-ds-funil">
          <Pares
            itens={[
              ['Conferências enviadas ao cliente', ng?.funil.enviadas],
              ['O cliente confirmou ("Pode alterar")', ng?.funil.confirmadas],
              ['Desistiu ("Deixar como estava")', ng?.funil.desistiu],
              ['Venceu sem resposta (10 min)', ng?.funil.venceu],
              ...(ng?.funil.liberadas ? [['A loja liberou o pedido', ng.funil.liberadas] as [string, number]] : []),
            ]}
          />
          <h4 className="px-4 pt-2 font-display text-sm font-bold">Áudio e foto</h4>
          <Pares
            itens={[
              ['Áudios recebidos', rs?.audiosRecebidos],
              ['Respostas em áudio', rs?.emAudio],
              ['Fotos lidas', dados.fotos],
            ]}
          />
          <p className="px-4 text-xs text-secondary-foreground">As fotos lidas ficam guardadas por 3 dias: num período maior, contam só os últimos 3.</p>
          <h4 className="px-4 pt-3 font-display text-sm font-bold">Papo fora do assunto</h4>
          <Pares
            itens={[
              ['Despedidas (o cliente seguiu fora do assunto)', dados.papo?.despedidas],
              ['Mensagens que ficaram sem resposta depois', dados.papo?.caladas],
              ['Conversas', dados.papo?.conversas],
            ]}
          />
          <p className="px-4 text-xs text-secondary-foreground">
            O ajuste fica em Delivery › Configurações › Atendimento › Assuntos que não são pedido. Conta só os últimos 30 dias.
          </p>
          <h4 className="px-4 pt-3 font-display text-sm font-bold">Custo da IA do atendente</h4>
          <p className="px-4 pb-3 text-sm">
            {custo ? (
              <>
                <b className="font-mono">{usd(custo.usd)}</b> no período
                {porConversa != null && (
                  <>
                    {' '}
                    · <b className="font-mono">{usd(porConversa, 3)}</b> por conversa
                  </>
                )}{' '}
                · {textoDaChave(custo.origens)}
              </>
            ) : (
              '— (não deu para ler)'
            )}
          </p>
        </Cartao>
      </div>

      <Cartao titulo={`O que passou à equipe · ${num(eq?.total)}`} id="t-ds-equipe">
        {!eq ? (
          <p className="px-4 py-3 text-sm text-secondary-foreground">— (não deu para ler)</p>
        ) : !eq.total ? (
          <p className="px-4 py-3 text-sm text-secondary-foreground">Nenhum caso passou à equipe {texto}.</p>
        ) : (
          <div className={`grid gap-2 ${duas ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <ul>
              {eq.porTipo.map((t) => (
                <li key={t.tipo}>
                  <BarraDoNumero nome={ROTULO_DO_TIPO[t.tipo] ?? t.tipo} n={t.casos} max={maxT} aoAbrir={() => setGaveta('equipe')} estreito={largura < 560} />
                </li>
              ))}
            </ul>
            <div className="min-w-0 px-4 pb-3">
              <h4 className="pt-2 font-display text-sm font-bold">Pelo nível da triagem</h4>
              <ul className="mt-1 space-y-1">
                {eq.porNivel.map((n) => (
                  <li key={String(n.nivel)} className="flex flex-wrap items-center justify-between gap-2">
                    {n.nivel ? <SeloDoNivel nivel={n.nivel} tamanho="mini" /> : <span className="text-xs text-secondary-foreground">Sem nível (antes da triagem)</span>}
                    <b className="font-mono text-sm">{n.casos}</b>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-secondary-foreground">
                O gerente foi avisado pela triagem: <b className="font-mono">{eq.gerenteAvisado}</b>.
                {eq.pegouEmSegMediana != null && (
                  <>
                    {' '}
                    A equipe pegou em <b className="font-mono">{tempoDe(eq.pegouEmSegMediana)}</b> (mediana).
                  </>
                )}
              </p>
            </div>
          </div>
        )}
      </Cartao>

      <Cartao titulo="Por dia" id="t-ds-dias">
        {!cv ? (
          <p className="px-4 py-3 text-sm text-secondary-foreground">— (não deu para ler)</p>
        ) : !cv.porDia.length ? (
          <p className="px-4 py-3 text-sm text-secondary-foreground">Nenhuma conversa {texto}.</p>
        ) : (
          <>
            <p className="px-4 pt-2 text-xs text-secondary-foreground">
              Cada linha: as conversas que o atendente resolveu sozinho (cheia) e as que passaram à equipe (clara). O número fica escrito.
            </p>
            <ol aria-label="Conversas por dia" className="px-4 py-2">
              {cv.porDia.map((d) => {
                const s = Math.max(0, d.conversas - d.passaram);
                return (
                  <li key={d.dia} className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-2 py-1">
                    <span className="font-mono text-xs">{diaCurto(d.dia)}</span>
                    <span className="flex h-3 min-w-0 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
                      <span className="block h-full bg-primary" style={{ width: `${(s / maxD) * 100}%` }} />
                      <span className="block h-full bg-primary/35" style={{ width: `${(d.passaram / maxD) * 100}%` }} />
                    </span>
                    <span className="whitespace-nowrap font-mono text-xs">
                      {s} · {d.passaram}
                      <span className="sr-only"> resolvidas sozinho e passadas à equipe</span>
                    </span>
                  </li>
                );
              })}
            </ol>
            {cv.pico && (
              <p className="px-4 pb-3 text-xs text-secondary-foreground">
                O pico do período: <b>{textoDoPico(cv.pico)}</b> ({cv.pico.conversas} {cv.pico.conversas === 1 ? 'conversa' : 'conversas'} nessa hora).
              </p>
            )}
          </>
        )}
      </Cartao>

      {gaveta && <GavetaDoDesempenho qual={gaveta} dados={dados} consulta={consulta} todas={todas} aoFechar={() => setGaveta(null)} />}
    </>
  );
}

function Kpi({
  rotulo,
  valor,
  ajuda,
  ok = false,
  critico = false,
  aoAbrir,
}: {
  rotulo: string;
  valor: string;
  ajuda: string;
  ok?: boolean;
  critico?: boolean;
  aoAbrir?: () => void;
}) {
  const corpo = (
    <>
      <span className="block text-xs font-bold text-secondary-foreground">{rotulo}</span>
      <span className={`mt-1 block break-words font-mono text-2xl font-bold ${critico ? 'text-destructive' : ok && valor !== '—' ? 'text-ok' : ''}`}>{valor}</span>
      <span className="block text-xs text-secondary-foreground">{ajuda}</span>
    </>
  );
  const classe = 'min-w-0 rounded-lg border border-border bg-card px-4 py-3 text-left';
  return aoAbrir ? (
    <button type="button" onClick={aoAbrir} className={`${classe} hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>
      {corpo}
    </button>
  ) : (
    <div className={classe}>{corpo}</div>
  );
}

function Cartao({ titulo, id, children }: { titulo: string; id: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-lg border border-border bg-card" aria-labelledby={id}>
      <h3 id={id} className="border-b border-border px-4 py-3 font-display text-base font-bold">
        {titulo}
      </h3>
      {children}
    </section>
  );
}

function Pares({ itens }: { itens: [string, number | null | undefined][] }) {
  return (
    <ul className="px-4 py-1">
      {itens.map(([nome, n]) => (
        <li key={nome} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-border/60 py-1.5 text-sm last:border-b-0">
          <span className="min-w-0">{nome}</span>
          <b className="font-mono">{num(n)}</b>
        </li>
      ))}
    </ul>
  );
}

function BarraDoNumero({
  nome,
  n,
  max,
  claro = false,
  estreito,
  aoAbrir,
}: {
  nome: string;
  n: number | null;
  max: number;
  claro?: boolean;
  estreito: boolean;
  aoAbrir?: () => void;
}) {
  const conteudo = (
    <>
      <span className="min-w-0 text-sm font-semibold">{nome}</span>
      <span className={`h-3 min-w-0 overflow-hidden rounded-full bg-secondary ${estreito ? 'col-span-2 row-start-2' : ''}`} aria-hidden="true">
        <span className={`block h-full rounded-full ${claro ? 'bg-primary/40' : 'bg-primary'}`} style={{ width: `${Math.round(((n ?? 0) / max) * 100)}%` }} />
      </span>
      <span className={`text-right font-mono text-sm ${estreito ? 'col-start-2 row-start-1' : ''}`}>{num(n)}</span>
    </>
  );
  const classe = `grid w-full items-center gap-x-3 gap-y-2 border-t border-border px-4 py-2.5 text-left ${
    estreito ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,1.6fr)_minmax(0,2fr)_auto]'
  }`;
  return aoAbrir ? (
    <button type="button" onClick={aoAbrir} className={`${classe} hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`}>
      {conteudo}
    </button>
  ) : (
    <div className={classe}>{conteudo}</div>
  );
}
