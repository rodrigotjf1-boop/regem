'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ResultadoDoControle } from '@/components/marketing/resultado-do-controle';
import { juntarPaginas, paginaDaResposta, type PaginaDaLista } from '@/components/marketing/campanha-regras';

/* eslint-disable @typescript-eslint/no-explicit-any */
// O HISTÓRICO DE CAMPANHAS (Delivery › Marketing › Campanhas) — auditoria de Promoções R1b (06/12/2026):
//  • PROMO-R1-55: em PÁGINAS, com as situações contadas no servidor ("Em envio" acha a campanha ainda em envio atrás de 51
//    concluídas — antes a lista parava nas 50 mais novas e ela sumia, com o "pausar"), o total real e "Carregar mais";
//  • PROMO-R1-40: carregando e erro PRÓPRIOS — a falha não vira "Nenhuma campanha ainda": diz que não leu, com "Tentar de
//    novo", e a última lista boa fica na tela.

const brl = (n: any) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const PAGINA = 20;

/** As situações do histórico (o `status` gravado): "Em envio" = ativa ou aguardando a janela. */
const SITUACOES: { k: 'enviando' | 'pausada' | 'concluida'; t: string }[] = [
  { k: 'enviando', t: 'Em envio' },
  { k: 'pausada', t: 'Pausadas' },
  { k: 'concluida', t: 'Concluídas' },
];

type Estado = {
  /** A última leitura boa (as páginas já carregadas) e a situação dela; null = nunca leu. */
  pagina: (PaginaDaLista<any> & { situacao: string | null }) | null;
  estado: 'carregando' | 'ok' | 'erro';
  motivo: string;
};

const motivoDe = (e: unknown) => (e instanceof Error && e.message ? e.message : 'sem resposta do servidor');

export function HistoricoDeCampanhas({
  pode,
  podeExcluir,
  tplAnalytics,
  versao,
}: {
  pode: boolean;
  podeExcluir: boolean;
  tplAnalytics: Record<string, any>;
  /** Muda quando a página cria uma campanha: a lista lê de novo. */
  versao: number;
}) {
  const [situacao, setSituacao] = useState<string | null>(null);
  const [lista, setLista] = useState<Estado>({ pagina: null, estado: 'carregando', motivo: '' });
  const [mais, setMais] = useState<{ carregando: boolean; erro: string | null }>({ carregando: false, erro: null });
  const [metricas, setMetricas] = useState<Record<string, any>>({});
  // Só a leitura mais nova pinta a tela (V64): trocar de situação antes de a anterior voltar não mistura as duas.
  const geracao = useRef(0);

  const ler = useCallback(async (sit: string | null) => {
    const minha = ++geracao.current;
    setLista((l) => ({ ...l, estado: 'carregando', motivo: '' }));
    setMais({ carregando: false, erro: null });
    try {
      const p = paginaDaResposta<any>(await api.crmCampanhas({ situacao: sit, limite: PAGINA }));
      if (minha !== geracao.current) return;
      if (!p) throw new Error('resposta fora do formato esperado');
      setLista({ pagina: { ...p, situacao: sit }, estado: 'ok', motivo: '' });
    } catch (e) {
      if (minha !== geracao.current) return;
      // A última lista boa fica — se for da MESMA situação (a de outra situação na tela mentiria sobre o filtro).
      setLista((l) => ({ pagina: l.pagina && l.pagina.situacao === sit ? l.pagina : null, estado: 'erro', motivo: motivoDe(e) }));
    }
  }, []);

  useEffect(() => {
    void ler(situacao);
  }, [ler, situacao, versao]);

  async function carregarMais() {
    const atual = lista.pagina;
    if (!atual?.proxima) return;
    const minha = geracao.current;
    setMais({ carregando: true, erro: null });
    try {
      const p = paginaDaResposta<any>(await api.crmCampanhas({ situacao: atual.situacao, apos: atual.proxima, limite: PAGINA }));
      if (minha !== geracao.current) return; // a lista foi lida de novo no meio: a página não emenda na nova
      if (!p) throw new Error('resposta fora do formato esperado');
      setLista((l) =>
        l.pagina
          ? { ...l, pagina: { ...p, situacao: l.pagina.situacao, itens: juntarPaginas(l.pagina.itens, p.itens, (c) => String(c.id)) } }
          : l,
      );
      setMais({ carregando: false, erro: null });
    } catch (e) {
      if (minha !== geracao.current) return;
      setMais({ carregando: false, erro: motivoDe(e) });
    }
  }

  // Métricas/ROI sob demanda (abre e fecha por campanha).
  async function verMetricas(id: string) {
    if (metricas[id]) {
      setMetricas((m) => {
        const n = { ...m };
        delete n[id];
        return n;
      });
      return;
    }
    try {
      const d: any = await api.crmCampanhaMetricas(id);
      setMetricas((m) => ({ ...m, [id]: d }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não consegui carregar as métricas.');
    }
  }

  async function pausarCampanha(id: string, pausar: boolean) {
    try {
      await api.crmCampanhaPausar(id, pausar);
      toast.success(pausar ? 'Campanha pausada.' : 'Campanha retomada.');
      void ler(situacao);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível alterar a campanha.');
    }
  }

  async function excluirCampanha(id: string) {
    if (!confirm(
      'Excluir esta campanha PERMANENTEMENTE?\n\n' +
      '• A campanha e o histórico de envios dela serão apagados e NÃO há como desfazer.\n' +
      '• Mensagens já enviadas aos clientes não são removidas.',
    )) return;
    try {
      await api.crmCampanhaExcluir(id);
      toast.success('Campanha excluída.');
      void ler(situacao);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível excluir (sem permissão?).');
    }
  }

  // A lista na tela é só a da situação escolhida (trocando de situação, "Carregando…" até a nova chegar); as contagens são do
  // conjunto inteiro e valem de qualquer leitura.
  const pagina = lista.pagina && lista.pagina.situacao === situacao ? lista.pagina : null;
  const itens = pagina?.itens ?? [];
  const contas = lista.pagina?.situacoes ?? null;
  const ficha = (ligada: boolean) =>
    cn(
      'inline-flex min-h-9 items-center gap-2 whitespace-nowrap rounded-md border px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
      ligada ? 'border-foreground bg-foreground text-background' : 'border-input bg-card text-secondary-foreground hover:text-foreground',
    );
  const conta = (ligada: boolean) => cn('rounded-full px-2 py-px font-mono text-[11px]', ligada ? 'bg-background/20 text-background' : 'bg-secondary text-foreground');
  const fichas = [{ k: null as string | null, t: 'Todas', n: contas?.todas }, ...SITUACOES.map((s) => ({ k: s.k as string | null, t: s.t, n: contas?.[s.k] }))];

  return (
    <Card className="p-0" data-historico-campanhas>
      <div className="space-y-2 border-b border-border px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="titulo-historico-campanhas" className="font-display font-bold">Campanhas</h2>
          {pagina && (
            <p className="text-xs text-secondary-foreground" role="status" aria-live="polite">
              {itens.length === pagina.total ? `${pagina.total} campanha(s)` : `Mostrando ${itens.length} de ${pagina.total} campanha(s)`}
            </p>
          )}
        </div>
        {/* As situações com a contagem do SERVIDOR (o conjunto inteiro, não só a página na tela). */}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Situação das campanhas">
          {fichas.map((f) => (
            <button key={f.t} type="button" aria-pressed={situacao === f.k} className={ficha(situacao === f.k)} onClick={() => setSituacao(f.k)}>
              {f.t}
              {f.n != null && <span className={conta(situacao === f.k)}>{f.n}</span>}
            </button>
          ))}
        </div>
      </div>

      {lista.estado === 'erro' && (
        <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-warn/40 bg-warn/10 px-4 py-2 text-xs">
          <span className="min-w-0 flex-1 basis-48">
            Não consegui ler as campanhas agora ({lista.motivo}).{pagina ? ' A lista abaixo é a última leitura.' : ''}
          </span>
          <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => void ler(situacao)}>
            Tentar de novo
          </Button>
        </div>
      )}

      {!pagina ? (
        lista.estado === 'carregando' ? (
          <p className="px-4 py-6 text-sm text-foreground/70" role="status">Carregando as campanhas…</p>
        ) : null
      ) : itens.length === 0 ? (
        <p className="px-4 py-6 text-sm text-foreground/70">
          {pagina.situacao ? 'Nenhuma campanha nesta situação.' : 'Nenhuma campanha ainda.'}
        </p>
      ) : (
        <div className="divide-y divide-border">
          {itens.map((c) => (
            <div key={c.id} className="px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase text-foreground/70">{c.tipo ?? 'avulsa'}</span>
                <span className="min-w-0 flex-1 truncate text-foreground">{c.mensagem}</span>
                <span className="text-xs text-foreground/70">{c.enviados}/{c.total} enviados{c.falhas ? ` · ${c.falhas} falhas` : ''}</span>
                {(() => {
                  const est = c.estado ?? c.status;
                  const cls =
                    est === 'concluida' ? 'bg-emerald-500/10 text-emerald-600'
                    : est === 'pausada' ? 'bg-slate-400/15 text-slate-500'
                    : est === 'aguardando' ? 'bg-amber-500/10 text-amber-600'
                    : 'bg-blue-500/10 text-blue-600'; // ativa
                  const rot =
                    est === 'concluida' ? 'concluída'
                    : est === 'pausada' ? 'pausada'
                    : est === 'aguardando' ? 'aguardando'
                    : 'ativa';
                  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${cls}`}>{rot}</span>;
                })()}
                {c.envio_habitual && (
                  <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-foreground/70">na hora de cada cliente</span>
                )}
                <button type="button" className="text-[11px] font-semibold text-primary underline" aria-expanded={!!metricas[c.id]} onClick={() => verMetricas(c.id)}>
                  {metricas[c.id] ? 'ocultar' : 'métricas'}
                </button>
                {pode && (c.estado ?? c.status) !== 'concluida' && (
                  <button type="button" className="text-[11px] font-semibold text-foreground/70 underline"
                    onClick={() => pausarCampanha(c.id, (c.estado ?? c.status) !== 'pausada')}>
                    {(c.estado ?? c.status) === 'pausada' ? 'retomar' : 'pausar'}
                  </button>
                )}
                {podeExcluir && (
                  <button type="button" className="text-[11px] font-semibold text-destructive underline"
                    onClick={() => excluirCampanha(c.id)}>
                    excluir
                  </button>
                )}
              </div>
              {metricas[c.id] && (
                <div className="mt-2 space-y-2">
                  <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/40 p-2 text-xs sm:grid-cols-5">
                    <div><span className="block text-foreground/60">Enviados</span><strong className="text-foreground">{metricas[c.id].enviados}/{metricas[c.id].total}</strong></div>
                    <div><span className="block text-foreground/60">Cliques no link</span><strong className="text-foreground">{metricas[c.id].cliques}</strong></div>
                    <div><span className="block text-foreground/60">Pedidos atribuídos (7d)</span><strong className="text-foreground">{metricas[c.id].pedidos}</strong></div>
                    <div><span className="block text-foreground/60">Receita atribuída</span><strong className="text-foreground">{brl(metricas[c.id].valor)}</strong></div>
                    <div><span className="block text-foreground/60">Cupons resgatados</span><strong className="text-foreground">{metricas[c.id].cupomCodigo ? metricas[c.id].cupomResgates : '—'}</strong></div>
                  </div>
                  {tplAnalytics[c.templateNome ?? c.template_nome]?.enviados > 0 && (
                    <div className="rounded-lg border border-border p-2 text-xs">
                      <p className="mb-1 font-semibold text-foreground">Desempenho na Meta (modelo · últimos 30 dias)</p>
                      <div className="grid grid-cols-2 gap-2 text-foreground/70 sm:grid-cols-5">
                        <div><span className="block text-foreground/60">Enviados</span><strong className="text-foreground">{tplAnalytics[c.templateNome ?? c.template_nome].enviados}</strong></div>
                        <div><span className="block text-foreground/60">Entregues</span><strong className="text-foreground">{tplAnalytics[c.templateNome ?? c.template_nome].entregues}</strong></div>
                        <div><span className="block text-foreground/60">Lidos</span><strong className="text-foreground">{tplAnalytics[c.templateNome ?? c.template_nome].lidos}</strong></div>
                        <div><span className="block text-foreground/60">Cliques (botão)</span><strong className="text-foreground">{tplAnalytics[c.templateNome ?? c.template_nome].cliques}</strong></div>
                        <div><span className="block text-foreground/60">Custo (Meta)</span><strong className="text-foreground">{tplAnalytics[c.templateNome ?? c.template_nome].custo > 0 ? brl(tplAnalytics[c.templateNome ?? c.template_nome].custo) : '—'}</strong></div>
                      </div>
                    </div>
                  )}
                  <ResultadoDoControle controle={metricas[c.id].controle} />
                  {Array.isArray(metricas[c.id].ab) && metricas[c.id].ab.length > 0 && (
                    <div className="rounded-lg border border-border p-2 text-xs">
                      <p className="mb-1 font-semibold text-foreground">Teste A/B</p>
                      {/* PROMO-R1-19: o mesmo critério do total — cada envio conta uma vez; o pedido só conta para envio que saiu. */}
                      <p className="mb-1 text-[11px] text-foreground/60">
                        Enviados = mensagens que saíram. Pedidos = de quem recebeu e pediu em até 7 dias depois (o envio que falhou não conta).
                      </p>
                      <div className="grid grid-cols-4 gap-1 text-foreground/70">
                        <span className="font-semibold">Variante</span><span className="font-semibold">Enviados</span><span className="font-semibold">Cliques</span><span className="font-semibold">Pedidos</span>
                        {metricas[c.id].ab.map((v: any) => (
                          <div key={v.variante} className="contents">
                            <span className="text-foreground">{v.variante}</span>
                            <span>{v.enviados}</span>
                            <span>{v.cliques}</span>
                            <span>{v.pedidos}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {pagina?.proxima && (
        <div className="flex flex-wrap items-center justify-center gap-2 border-t border-border px-4 py-3">
          {mais.erro && (
            <span role="alert" className="text-xs text-destructive">
              Não consegui ler as próximas ({mais.erro}).
            </span>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => void carregarMais()} disabled={mais.carregando}>
            {mais.carregando ? 'Carregando…' : mais.erro ? 'Tentar de novo' : `Carregar mais (mostrando ${itens.length} de ${pagina.total})`}
          </Button>
        </div>
      )}
    </Card>
  );
}
