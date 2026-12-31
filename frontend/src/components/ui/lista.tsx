'use client';

import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { consultaDosDias } from '@/lib/periodo-da-lista';
import { cn } from '@/lib/utils';

// Peças comuns das telas de LISTA (modelo aprovado no Estoque — mockup `mockups/regem-estoque-abas.html` —
// e levado às Configurações — `mockups/regem-configuracoes.html`). Toda lista monta a tela com as mesmas partes:
//   TituloLista  → o título com a CONTAGEM ("3 de 12 fichas") e as ações da aba
//   Situacoes    → as situações com a quantidade de cada uma; clicar filtra
//   Filtros      → busca, período e os filtros próprios
//   ListaDados   → tabela a partir de 1280 px, cartões abaixo, com as ações na linha; a tabela que
//                  não cabe no espaço também vira cartões — a lista nunca rola para o lado
// Criar/editar vai na Gaveta e confirmar/conferir no Dialogo (`ui/sobreposto.tsx`).

/** Texto de apoio legível (o `muted-foreground` é claro demais para ler). */
export const texto2 = 'text-secondary-foreground';

export const brl = (n: unknown) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const num = (n: unknown) => Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
export const semAcento = (s: unknown) =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Hoje no fuso da loja (yyyy-mm-dd). `toISOString()` daria UTC: à noite já seria amanhã. */
export const hojeIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
/** "2026-10-07" → "07/10" (com o ano quando não é o corrente). */
export function dataBr(iso: unknown): string {
  const s = String(iso ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '—';
  return `${s.slice(8, 10)}/${s.slice(5, 7)}${s.slice(0, 4) === hojeIso().slice(0, 4) ? '' : `/${s.slice(0, 4)}`}`;
}
/** Dias de hoje até a data (negativo = já passou). */
export function diasAte(iso: unknown): number {
  const s = String(iso ?? '').slice(0, 10);
  return Math.round((Date.parse(`${s}T12:00:00Z`) - Date.parse(`${hojeIso()}T12:00:00Z`)) / 86400000);
}

// ── período: o corte é feito no SERVIDOR (a lista não cresce para sempre) ───────────────────
export const PERIODOS = [
  { v: '7', rotulo: 'Últimos 7 dias' },
  { v: '30', rotulo: 'Últimos 30 dias' },
  { v: '90', rotulo: 'Últimos 90 dias' },
  { v: '', rotulo: 'Todo o período' },
] as const;
export const PERIODO_PADRAO = '30';
/**
 * `?dias=N` do período escolhido ('' = todo o período → sem consulta). "Últimos 7 dias" = sete datas contando hoje NO DIA DA
 * LOJA (EST-R1-97): quem resolve as datas é o servidor, pelo fuso gravado da loja — a conta no navegador era sempre a de São Paulo
 * e, às 23h30 de 31/12 em Manaus, pedia 26/12–01/01. A regra é a de `lib/periodo-da-lista.ts`.
 */
export function consultaDoPeriodo(v: string): string {
  const q = consultaDosDias(v);
  return q ? `?${q}` : '';
}

/** Tela larga = tabela; estreita = cartões. As abas só são desenhadas no navegador, após a carga. */
export function useTelaLarga(): boolean {
  const consulta = '(min-width: 1280px)';
  const [larga, setLarga] = useState(() => typeof window !== 'undefined' && window.matchMedia(consulta).matches);
  useEffect(() => {
    const mq = window.matchMedia(consulta);
    const ouvir = () => setLarga(mq.matches);
    ouvir();
    mq.addEventListener('change', ouvir);
    return () => mq.removeEventListener('change', ouvir);
  }, []);
  return larga;
}

// ── selo de situação: o fundo dá a cor, o texto fica em tinta (contraste) ───────────────────
const TOM = {
  ok: ['bg-ok/15', 'bg-ok'],
  aviso: ['bg-warn/15', 'bg-warn'],
  critico: ['bg-destructive/15', 'bg-destructive'],
  info: ['bg-info/15', 'bg-info'],
  neutro: ['bg-secondary', ''],
} as const;
export type Tom = keyof typeof TOM;
// `quebrar`: para o selo de frase longa, que não cabe numa linha no celular. Sem ele, o selo é de uma linha só.
export function Selo({ tom = 'neutro', quebrar = false, children }: { tom?: Tom; quebrar?: boolean; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex gap-1.5 px-2.5 py-0.5 text-xs font-bold',
        quebrar ? 'max-w-full items-start whitespace-normal rounded-xl' : 'items-center whitespace-nowrap rounded-full',
        TOM[tom][0],
        tom === 'neutro' ? texto2 : 'text-foreground',
      )}
    >
      {TOM[tom][1] && <span className={cn('h-2 w-2 flex-none rounded-full', quebrar && 'mt-1', TOM[tom][1])} aria-hidden="true" />}
      {children}
    </span>
  );
}

// ── título com a contagem ───────────────────────────────────────────────────────────────────
export function TituloLista({
  id,
  titulo,
  total,
  mostrando,
  um,
  varios,
  extra,
  semLeitura,
  children,
}: {
  id: string;
  titulo: string;
  /** Quantos existem (no período, quando a aba tem período). */
  total: number;
  /** Quantos estão na tela depois dos filtros. */
  mostrando: number;
  um: string;
  varios: string;
  /** Complemento do resumo: "últimos 30 dias · perda de R$ 141,68". */
  extra?: string;
  /** A lista ainda não foi lida (carregando, ou a leitura falhou): "—" no lugar da contagem, nunca "0" (V37). */
  semLeitura?: boolean;
  /** Ações da aba (botão de criar etc.). */
  children?: React.ReactNode;
}) {
  const nome = total === 1 ? um : varios;
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 id={id} tabIndex={-1} className="font-display text-xl font-bold outline-none">{titulo}</h2>
        <p className={`text-sm ${texto2}`} role="status" aria-live="polite">
          {semLeitura ? '—' : mostrando === total ? `${total} ${nome}` : `${mostrando} de ${total} ${nome}`}
          {extra ? ` · ${extra}` : ''}
        </p>
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

// ── situações com quantidade ────────────────────────────────────────────────────────────────
export type Situacao<T> = { rotulo: string; filtro: (r: T) => boolean; tom?: 'aviso' | 'critico' };
const fichaDaSituacao = (ligada: boolean) =>
  cn(
    'inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-md border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
    ligada ? 'border-foreground bg-foreground text-background' : `border-input bg-card ${texto2} hover:border-secondary-foreground hover:text-foreground`,
  );
const contaDaSituacao = (ligada: boolean, tom?: 'aviso' | 'critico') =>
  cn(
    'rounded-full px-2 py-px font-mono text-xs',
    ligada ? 'bg-background/20 text-background' : tom === 'critico' ? 'bg-destructive/15 text-foreground' : tom === 'aviso' ? 'bg-warn/15 text-foreground' : 'bg-secondary text-foreground',
  );

/**
 * As situações quando a CONTAGEM vem do servidor (a lista vem por páginas e a tela não tem todas as linhas para contar — os
 * Pedidos dos Relatórios de entrega, AE-15). O mesmo desenho do `Situacoes`; `valor` = o índice ligado, -1 = todas.
 */
export function SituacoesContadas({
  todas,
  opcoes,
  valor,
  aoMudar,
  nome = 'Situação',
}: {
  /** O nome do grupo para o leitor de tela, quando a tela tem mais de um. */
  nome?: string;
  todas: { rotulo: string; n: number };
  opcoes: { rotulo: string; n: number; tom?: 'aviso' | 'critico' }[];
  valor: number;
  aoMudar: (i: number) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={nome}>
      <button type="button" aria-pressed={valor < 0} className={fichaDaSituacao(valor < 0)} onClick={() => aoMudar(-1)}>
        {todas.rotulo} <span className={contaDaSituacao(valor < 0)}>{todas.n}</span>
      </button>
      {opcoes.map((o, i) => (
        <button key={o.rotulo} type="button" aria-pressed={valor === i} className={fichaDaSituacao(valor === i)} onClick={() => aoMudar(valor === i ? -1 : i)}>
          {o.rotulo} <span className={contaDaSituacao(valor === i, o.tom)}>{o.n}</span>
        </button>
      ))}
    </div>
  );
}

export function Situacoes<T>({
  base,
  opcoes,
  valor,
  aoMudar,
  todas,
  contagens,
}: {
  /** Linhas já passadas pela busca e pelos outros filtros — é sobre elas que cada situação conta. */
  base: T[];
  opcoes: Situacao<T>[];
  /** Índice da situação ligada; -1 = todas. */
  valor: number;
  aoMudar: (i: number) => void;
  /** A 1ª ficha quando ela não é "todas" (ex.: Equipamentos → "Em uso", sem os revogados). */
  todas?: { rotulo: string; filtro: (r: T) => boolean };
  /**
   * As contagens que o SERVIDOR devolveu (a lista em páginas: a tela tem só uma parte, contar as linhas dela daria o número
   * errado) — `todas` e uma por opção, na ordem de `opcoes`. Ausente = conta sobre `base`.
   */
  contagens?: { todas: number; porOpcao: readonly number[] };
}) {
  const ficha = fichaDaSituacao;
  const conta = contaDaSituacao;
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Situação">
      <button type="button" aria-pressed={valor < 0} className={ficha(valor < 0)} onClick={() => aoMudar(-1)}>
        {todas?.rotulo ?? 'Todas'} <span className={conta(valor < 0)}>{contagens ? contagens.todas : todas ? base.filter(todas.filtro).length : base.length}</span>
      </button>
      {opcoes.map((o, i) => (
        <button key={o.rotulo} type="button" aria-pressed={valor === i} className={ficha(valor === i)} onClick={() => aoMudar(valor === i ? -1 : i)}>
          {o.rotulo} <span className={conta(valor === i, o.tom)}>{contagens ? (contagens.porOpcao[i] ?? 0) : base.filter(o.filtro).length}</span>
        </button>
      ))}
    </div>
  );
}

// ── filtros ─────────────────────────────────────────────────────────────────────────────────
// `emLinha` (tela de operação — Atendimento, protótipo da Central v9): os filtros numa linha que quebra, com o rótulo AO
// LADO do campo (a busca com o rótulo só para o leitor de tela) — sem o cartão e sem a linha dos rótulos em cima.
const FiltrosEmLinha = createContext(false);
export function Filtros({ children, emLinha = false }: { children: React.ReactNode; emLinha?: boolean }) {
  if (emLinha)
    return (
      <div role="group" aria-label="Filtros" className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <FiltrosEmLinha.Provider value>{children}</FiltrosEmLinha.Provider>
      </div>
    );
  return <Card className="grid grid-cols-2 gap-3 p-3 md:grid-cols-[repeat(auto-fit,minmax(180px,1fr))]">{children}</Card>;
}
export function FiltroBusca({ id, valor, aoMudar, placeholder = 'Digite parte do nome' }: { id: string; valor: string; aoMudar: (v: string) => void; placeholder?: string }) {
  const emLinha = useContext(FiltrosEmLinha);
  return (
    <div className={emLinha ? 'min-w-0 flex-1 basis-60' : 'col-span-2 space-y-1'}>
      <Label htmlFor={id} className={emLinha ? 'sr-only' : undefined}>
        Buscar
      </Label>
      <Input id={id} type="search" value={valor} onChange={(e) => aoMudar(e.target.value)} placeholder={placeholder} autoComplete="off" />
    </div>
  );
}
export function FiltroSelect({
  id,
  rotulo,
  todos,
  opcoes,
  valor,
  aoMudar,
}: {
  id: string;
  rotulo: string;
  /** Texto da opção "sem filtro" ("Todos os fornecedores"); ausente = não há essa opção. */
  todos?: string;
  opcoes: readonly (string | { v: string; rotulo: string })[];
  valor: string;
  aoMudar: (v: string) => void;
}) {
  const emLinha = useContext(FiltrosEmLinha);
  return (
    <div className={emLinha ? 'flex min-w-0 max-w-full items-center gap-2' : 'min-w-0 space-y-1'}>
      <Label htmlFor={id} className={emLinha ? 'shrink-0 whitespace-nowrap' : undefined}>
        {rotulo}
      </Label>
      <Select id={id} value={valor} onChange={(e) => aoMudar(e.target.value)} className={emLinha ? 'w-auto min-w-0 max-w-full' : undefined}>
        {todos !== undefined && <option value="">{todos}</option>}
        {opcoes.map((o) => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.v} value={o.v}>{o.rotulo}</option>))}
      </Select>
    </div>
  );
}
/** Valores distintos de um campo, em ordem alfabética — as opções de um filtro. */
export function distintos<T>(linhas: T[], campo: (r: T) => string | null | undefined): string[] {
  return [...new Set(linhas.map(campo).filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

// ── a tabela que não cabe vira cartões: a lista nunca rola para o lado ──────────────────────
// Pedido do dono (07/10/2026): "não gostei da barra de rolamento horizontal quando dão zoom".
// Dar zoom estreita o espaço sem tirar a tela de "larga" (`useTelaLarga`); por isso mede-se a
// própria tabela, no espaço que ela tem:
//   0 = tabela como sempre · 1 = tabela com as ações só em ícone · 2 = cartões.
// `forma` identifica as colunas e as ações: mudou, a tabela pede outra largura e mede-se do começo.
const useEfeitoDeLayout = typeof window === 'undefined' ? useEffect : useLayoutEffect;
export function useModoDaLista(forma: string): { caixa: React.RefObject<HTMLDivElement | null>; modo: 0 | 1 | 2 } {
  const caixa = useRef<HTMLDivElement>(null);
  const pede = useRef<[number, number]>([0, 0]); // a largura que a tabela pediu em cada modo
  const borda = useRef(0); // o que o cartão em volta da tabela tira do espaço dela
  const atual = useRef<0 | 1 | 2>(0);
  const [modo, setModo] = useState<0 | 1 | 2>(0);
  const medir = useRef(() => {});
  medir.current = () => {
    const el = caixa.current;
    if (!el) return;
    const tabela = el.querySelector('table');
    const m = atual.current;
    if (tabela && m !== 2) {
      // O espaço dela é o de dentro da caixa em que mora: o cartão tem borda, e a tabela até 3 px maior rolava para o lado em vez de
      // mudar de forma (ERR-2031). Com o zoom, o arredondamento pode dar 1 px a mais à tabela que cabe: ela só não coube se a caixa rola.
      const dela = tabela.parentElement ?? el;
      const naoCoube = tabela.offsetWidth > dela.clientWidth && dela.scrollWidth > dela.clientWidth;
      borda.current = Math.max(0, el.clientWidth - dela.clientWidth);
      pede.current[m] = naoCoube ? tabela.offsetWidth : Math.min(tabela.offsetWidth, dela.clientWidth);
    }
    const cabe = (largura: number) => largura <= el.clientWidth - borda.current;
    const novo: 0 | 1 | 2 = cabe(pede.current[0]) ? 0 : pede.current[1] === 0 || cabe(pede.current[1]) ? 1 : 2;
    if (novo !== atual.current) {
      atual.current = novo;
      setModo(novo);
    }
  };
  useEfeitoDeLayout(() => {
    pede.current = [0, 0];
    atual.current = 0;
    setModo(0);
  }, [forma]);
  // Depois de cada desenho, antes de pintar: quem passou da largura já sai no modo certo.
  useEfeitoDeLayout(() => medir.current());
  useEffect(() => {
    const el = caixa.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => medir.current());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { caixa, modo };
}

// ── a lista: tabela (≥ 1280 px, se couber) ou cartões ───────────────────────────────────────
export type Coluna<T> = {
  titulo: string;
  celula: (r: T) => React.ReactNode;
  classe?: string;
  /** No cartão, o valor ocupa a linha inteira, embaixo do rótulo: para o texto que ao lado dele sairia uma palavra por linha. */
  inteira?: boolean;
};
export type Acao<T> = {
  rotulo: string;
  icone: LucideIcon;
  aoClicar: (r: T) => void;
  /** `primaria` = botão cheio, sempre com o texto; `perigo` = vermelho ao passar. */
  tom?: 'primaria' | 'perigo';
  /** Desligada para esta linha (ex.: outra ação da mesma linha em andamento). */
  ocupada?: (r: T) => boolean;
};
export function ListaDados<T>({
  legenda,
  linhas,
  chave,
  nome,
  colunas,
  acoes,
  grupoDe,
}: {
  /** Descrição da tabela para leitor de tela. */
  legenda: string;
  linhas: T[];
  chave: (r: T) => string;
  /** Nome da linha para o rótulo das ações ("Editar X-burger"). */
  nome: (r: T) => string;
  /** A 1ª coluna é o título do cartão no celular. */
  colunas: Coluna<T>[];
  acoes?: (r: T) => Acao<T>[];
  /** Agrupar (ex.: por categoria): as linhas JÁ vêm na ordem dos grupos; um cabeçalho abre cada grupo. */
  grupoDe?: (r: T) => string;
}) {
  const larga = useTelaLarga();
  const { caixa, modo } = useModoDaLista(`${colunas.map((c) => c.titulo).join('|')}${acoes ? '|ações' : ''}`);
  // Onde começa cada grupo e quantas linhas ele tem.
  const abreGrupo = new Map<number, { nome: string; n: number }>();
  if (grupoDe) {
    let atual: { nome: string; n: number } | null = null;
    linhas.forEach((r, i) => {
      const g = grupoDe(r);
      if (!atual || atual.nome !== g) abreGrupo.set(i, (atual = { nome: g, n: 0 }));
      atual.n++;
    });
  }
  const contaItens = (n: number) => `${n} ${n === 1 ? 'item' : 'itens'}`;
  const botoes = (r: T, noCartao: boolean) => {
    const lista = acoes?.(r) ?? [];
    if (!lista.length) return null;
    return (
      // No cartão, cada botão parte da largura do próprio texto e desce de linha quando não cabe (ERR-1986).
      <div className={cn('flex gap-1', noCartao ? 'flex-wrap' : 'justify-end')}>
        {lista.map((a) => {
          const Icone = a.icone;
          const base = 'inline-flex min-h-10 min-w-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';
          const cor =
            a.tom === 'primaria'
              ? 'border-primary bg-primary text-primary-foreground hover:bg-primary/90'
              : a.tom === 'perigo'
                ? `${noCartao ? 'border-input' : 'border-transparent'} ${texto2} hover:border-destructive hover:bg-destructive/10 hover:text-foreground`
                : `${noCartao ? 'border-input' : 'border-transparent'} ${texto2} hover:border-input hover:bg-secondary hover:text-foreground`;
          return (
            <button key={a.rotulo} type="button" title={a.rotulo} aria-label={`${a.rotulo}: ${nome(r)}`} disabled={a.ocupada?.(r)}
              className={cn(base, cor, noCartao && 'flex-auto whitespace-normal')} onClick={() => a.aoClicar(r)}>
              <Icone className="h-4 w-4 shrink-0" aria-hidden="true" />
              {/* Na tabela, a ação secundária mostra o texto só na tela bem larga — e some antes de a
                  tabela precisar virar cartões (modo 1); a primária mostra sempre. */}
              <span className={noCartao || a.tom === 'primaria' ? '' : modo === 1 ? 'hidden' : 'hidden 2xl:inline'}>{a.rotulo}</span>
            </button>
          );
        })}
      </div>
    );
  };

  if (larga && modo < 2)
    return (
      <div ref={caixa} className="min-w-0">
        {/* `relative`: a legenda e o cabeçalho só para leitor de tela (sr-only, absolutos) ficam presos à
            área com rolagem — sem ele, numa tabela mais larga que o cartão, escapam e a página rola de lado.
            A rolagem é só a rede de segurança do instante antes da medida: a tabela que não cabe vira cartões. */}
        <Card className="relative overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">{legenda}</caption>
            <thead>
              <tr className={`border-b border-border bg-secondary text-left text-xs uppercase tracking-wide ${texto2}`}>
                {colunas.map((c) => <th key={c.titulo} scope="col" className="px-3 py-2.5 font-bold">{c.titulo}</th>)}
                {acoes && <th scope="col" className="px-3 py-2.5"><span className="sr-only">Ações</span></th>}
              </tr>
            </thead>
            <tbody>
              {linhas.map((r, n) => {
                const g = abreGrupo.get(n);
                return (
                  <Fragment key={chave(r)}>
                    {g && (
                      <tr className="border-b border-border bg-secondary/50">
                        <th scope="colgroup" colSpan={colunas.length + (acoes ? 1 : 0)} className="px-3 py-2 text-left font-display text-sm font-bold">
                          {g.nome} <span className={`ml-1 text-xs font-normal ${texto2}`}>{contaItens(g.n)}</span>
                        </th>
                      </tr>
                    )}
                    <tr className="border-b border-border last:border-b-0 hover:bg-secondary/60">
                      {colunas.map((c, i) => <td key={c.titulo} className={cn('px-3 py-2.5 align-middle', i === 0 && 'max-w-80', c.classe)}>{c.celula(r)}</td>)}
                      {acoes && <td className="px-2 py-1.5">{botoes(r, false)}</td>}
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </Card>
      </div>
    );
  return (
    <div ref={caixa} className="min-w-0">
      {/* Tela larga em que a tabela não coube (zoom): quantas colunas de cartões couberem. */}
      <ul className={cn('grid gap-3', larga ? 'grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))]' : 'grid-cols-1 md:grid-cols-2')} aria-label={legenda}>
        {linhas.map((r, n) => {
          const g = abreGrupo.get(n);
          return (
            <Fragment key={chave(r)}>
              {g && (
                <li className="col-span-full pt-2 first:pt-0">
                  <h3 className="font-display text-base font-bold">
                    {g.nome} <span className={`ml-1 text-xs font-normal ${texto2}`}>{contaItens(g.n)}</span>
                  </h3>
                </li>
              )}
              <li>
                <Card className="space-y-2 p-3">
                  <div>{colunas[0].celula(r)}</div>
                  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
                    {colunas.slice(1).map((c) => (
                      <div key={c.titulo} className="contents">
                        <dt className={cn('text-xs font-bold', texto2, c.inteira && 'col-span-2')}>{c.titulo}</dt>
                        <dd className={cn('min-w-0', c.inteira ? 'col-span-2' : 'text-right')}>{c.celula(r)}</dd>
                      </div>
                    ))}
                  </dl>
                  {botoes(r, true)}
                </Card>
              </li>
            </Fragment>
          );
        })}
      </ul>
    </div>
  );
}

/** Nome em destaque com uma linha de apoio embaixo — a 1ª coluna típica. */
export function NomeComApoio({ nome, apoio, children }: { nome: React.ReactNode; apoio?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <>
      <span className="flex flex-wrap items-center gap-1.5 font-bold"><span className="min-w-0 break-words">{nome}</span>{children}</span>
      {apoio && <span className={`block text-xs ${texto2}`}>{apoio}</span>}
    </>
  );
}

/** Lista vazia: sem nada cadastrado (texto próprio) ou sem nada com os filtros (oferece limpar). */
export function Vazio({ aoLimpar, children }: { aoLimpar?: () => void; children?: React.ReactNode }) {
  return (
    <Card className={`flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm ${texto2}`}>
      {aoLimpar ? (
        <>
          Nada com esses filtros.
          <Button type="button" variant="outline" size="sm" onClick={aoLimpar}>Limpar filtros</Button>
        </>
      ) : (
        children
      )}
    </Card>
  );
}
