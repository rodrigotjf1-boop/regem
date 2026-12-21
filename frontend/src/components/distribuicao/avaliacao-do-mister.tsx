'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { distApi } from '@/lib/api';
import { Gaveta } from '@/components/ui/sobreposto';

// A AVALIAÇÃO DE REGRESSÃO DO MISTER no console (F5.3; mig 424; protótipo mockups/regem-dependencias-e-qualidade.html,
// cartão "Avaliação de regressão"). As perguntas fixas numa loja de teste com dados inventados, com a chave da DMS, cada
// uma conferida por regra (a consulta, os números, nada inventado, nada fora do que a pessoa pode ver). Rodar gasta a
// chave da DMS: só pelo botão. Enquanto uma rodada anda, o cartão relê o andamento a cada 4 s (a ação que a pessoa
// começou); parada, não relê.
// A lista mostra as 3 rodadas mais novas (VISIVEIS); as anteriores (o servidor guarda as 10 últimas) abrem por "Ver as N anteriores" —
// o pedido do dono em 24/11/2026: "organizar para não ficar muito extensa depois".
// Dois conjuntos, o mesmo cartão (AG2, passo 3, mig 595): as PERGUNTAS e a ESCOLHA do que vira mensagem (150 avisos inventados, 4 vezes
// cada um; a resposta certa de cada caso está em `docs/mister-decisao-casos.md`).

type Rodada = {
  id: string;
  situacao: 'rodando' | 'terminou' | 'falhou' | 'interrompida';
  iniciadaEm: string;
  terminadaEm: string | null;
  pedidaPor: string | null;
  versao: string;
  consultas: number;
  modelo: string;
  total: number;
  feitas: number;
  acertos: number;
  motivo: string | null;
  custoUsd: number | null;
  oQueFalhou?: { pergunta: string; falha: string | null }[];
  falhas?: number;
};
type Lista = {
  disponivel: boolean;
  versaoAtual: { versao: string; consultas: number };
  total: number;
  chaveDaDistribuicao: boolean;
  modelo: string;
  rodadas: Rodada[];
};
type Caso = { id: string; pergunta: string; ok: boolean; falhas: string[]; consultas: string[]; ms: number; perfil?: string; alarme?: boolean; omissao?: boolean };
type Conjunto = 'perguntas' | 'decisao';

const CARTAO = 'rounded-xl border border-slate-800 bg-slate-900/40 p-4';
const BOTAO = 'min-h-10 rounded-md border border-slate-600 px-3 text-sm font-semibold text-slate-100 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50';
const quando = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const usd = (v: number) => `US$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: v < 0.1 ? 4 : 2 })}`;
const TEXTOS: Record<Conjunto, { id: string; titulo: string; oQueE: (total: number | undefined) => string; itens: string; gaveta: string; nenhuma: string; estimativaUsd: number }> = {
  perguntas: {
    id: 'mister-avaliacao',
    titulo: 'Avaliação de regressão',
    oQueE: (t) =>
      `${t ?? 40} perguntas fixas, numa loja de teste com dados inventados, com a chave da DMS. Cada uma é conferida por regra: a consulta escolhida, os números, nada inventado e nada fora do que a pessoa pode ver. Rode antes de publicar mudança nas instruções ou nas consultas.`,
    itens: 'perguntas',
    gaveta: 'As perguntas da avaliação',
    nenhuma: 'Nenhuma pergunta feita nesta rodada.',
    estimativaUsd: 0.05,
  },
  decisao: {
    id: 'mister-avaliacao-decisao',
    titulo: 'Avaliação da escolha do que vira mensagem',
    oQueE: (t) =>
      `${t ?? 150} avisos inventados, com pessoas de jeitos diferentes. A IA lê cada um 4 vezes e diz o que faria: mandar na hora, juntar no resumo, deixar só na tela ou perguntar. O caso só passa se as 4 derem certo. "Alarme falso" é chamar à toa; "omissão" é deixar passar o que importava.`,
    itens: 'avisos',
    gaveta: 'Os avisos da avaliação',
    nenhuma: 'Nenhum aviso lido nesta rodada.',
    estimativaUsd: 0.6,
  },
};
const ESCOLHA: Record<string, string> = { agora: 'mandar na hora', junto: 'juntar no resumo', tela: 'só na tela', perguntar: 'perguntar' };

/** As escolhas das 4 vezes: uma só quando foram iguais. */
const escolhasDe = (c: Caso) => [...new Set(c.consultas)].map((x) => `${ESCOLHA[x] ?? x}${new Set(c.consultas).size > 1 ? ` (${c.consultas.filter((y) => y === x).length}x)` : ''}`).join(', ');

/** Por jeito de pessoa: quantos casos passaram, e os erros separados (chamar à toa × deixar passar). */
export function porPerfil(casos: readonly Caso[]): { perfil: string; certas: number; total: number; alarmes: number; omissoes: number }[] {
  const por = new Map<string, { perfil: string; certas: number; total: number; alarmes: number; omissoes: number }>();
  for (const c of casos) {
    if (!c.perfil) continue;
    const p = por.get(c.perfil) ?? { perfil: c.perfil, certas: 0, total: 0, alarmes: 0, omissoes: 0 };
    p.total += 1;
    if (c.ok) p.certas += 1;
    if (c.alarme) p.alarmes += 1;
    if (c.omissao) p.omissoes += 1;
    por.set(c.perfil, p);
  }
  return [...por.values()];
}
/** Quantas rodadas aparecem sem abrir as anteriores (a mais nova primeiro; a que está rodando é sempre a mais nova). */
const VISIVEIS = 3;

function Selo({ r }: { r: Rodada }) {
  const [texto, cor] =
    r.situacao === 'rodando'
      ? [`rodando · ${r.feitas} de ${r.total}`, 'bg-amber-500/15 text-amber-200']
      : r.situacao === 'terminou'
        ? [`${r.acertos} de ${r.total}`, r.acertos === r.total ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-200']
        : r.situacao === 'falhou'
          ? ['não terminou', 'bg-red-500/15 text-red-300']
          : ['interrompida', 'bg-slate-500/15 text-slate-300'];
  return <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${cor}`}>{texto}</span>;
}

export function AvaliacaoDoMister({ conjunto = 'perguntas' }: { conjunto?: Conjunto }) {
  const t = TEXTOS[conjunto];
  const [lista, setLista] = useState<Lista | null>(null);
  const [erro, setErro] = useState('');
  const [pedindo, setPedindo] = useState(false);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [aberta, setAberta] = useState<Rodada | null>(null);
  const [todas, setTodas] = useState(false);
  const leitura = useRef(0);

  const carregar = useCallback(async () => {
    const vez = ++leitura.current;
    try {
      const r = (await distApi.misterAvaliacoes(conjunto)) as Lista;
      if (vez === leitura.current) {
        setLista(r);
        setErro('');
      }
    } catch (e) {
      if (vez === leitura.current) setErro(e instanceof Error ? e.message : 'Não consegui carregar as avaliações.');
    }
  }, [conjunto]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const emCurso = lista?.rodadas.find((r) => r.situacao === 'rodando') ?? null;
  useEffect(() => {
    if (!emCurso) return;
    const espera = setTimeout(() => void carregar(), 4000);
    return () => clearTimeout(espera);
  }, [emCurso, lista, carregar]);

  async function rodar() {
    setPedindo(true);
    setAviso(null);
    try {
      const r = (await distApi.rodarAvaliacaoDoMister(conjunto)) as { total: number };
      setAviso({ ok: true, texto: `A avaliação começou: ${r.total} ${t.itens}. O andamento aparece aqui.` });
      await carregar();
    } catch (e) {
      setAviso({ ok: false, texto: e instanceof Error ? e.message : 'Não consegui começar a avaliação.' });
    } finally {
      setPedindo(false);
    }
  }

  const ultimaTerminada = lista?.rodadas.find((r) => r.situacao === 'terminou') ?? null;
  const mudou = !!(lista && ultimaTerminada && ultimaTerminada.versao !== lista.versaoAtual.versao);
  const custo = ultimaTerminada?.custoUsd ?? t.estimativaUsd;

  return (
    <section className={`${CARTAO} space-y-3`} aria-labelledby={t.id}>
      <div>
        <h3 id={t.id} className="text-sm font-semibold text-slate-100">
          {t.titulo}
        </h3>
        <p className="mt-1 max-w-3xl text-xs text-slate-300">
          {t.oQueE(lista?.total)}
        </p>
      </div>
      {erro && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-red-300" role="alert">
          <span className="min-w-0 flex-1">{erro}</span>
          <button type="button" className={BOTAO} onClick={() => void carregar()}>
            Tentar de novo
          </button>
        </div>
      )}
      {!lista && !erro && <p className="text-sm text-slate-400">Carregando…</p>}
      {lista && !lista.disponivel && <p className="text-sm text-slate-400">A avaliação ainda não está disponível neste servidor.</p>}
      {lista && lista.disponivel && (
        <>
          <p className="text-xs text-slate-400">
            Versão das instruções agora: <span className="font-mono text-slate-200">{lista.versaoAtual.versao}</span>
            {conjunto === 'perguntas' ? ` · ${lista.versaoAtual.consultas} consultas` : ''} · modelo <span className="font-mono">{lista.modelo}</span>
          </p>
          {mudou && (
            <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-200" role="note">
              {conjunto === 'perguntas' ? 'As instruções ou as consultas mudaram' : 'As instruções mudaram'} desde a última avaliação (versão <span className="font-mono">{ultimaTerminada!.versao}</span>). Rode de novo para conferir.
            </p>
          )}
          {lista.rodadas.length === 0 ? (
            <p className="text-sm text-slate-400">Nenhuma avaliação ainda. Rode a primeira para ter a linha de base.</p>
          ) : (
            <ul id={`${t.id}-rodadas`} className="divide-y divide-slate-800" aria-label="As últimas avaliações">
              {(todas ? lista.rodadas : lista.rodadas.slice(0, VISIVEIS)).map((r) => {
                const oQue =
                  r.situacao === 'falhou' || r.situacao === 'interrompida'
                    ? r.motivo ?? '—'
                    : (r.oQueFalhou ?? []).length
                      ? (r.oQueFalhou ?? []).map((f) => `"${f.pergunta}" ${f.falha ?? ''}`.trim()).join(' · ') + ((r.falhas ?? 0) > (r.oQueFalhou ?? []).length ? ` · e mais ${(r.falhas ?? 0) - (r.oQueFalhou ?? []).length}` : '')
                      : '—';
                return (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
                    <span className="font-mono text-slate-300">{quando(r.iniciadaEm)}</span>
                    <span className="font-mono text-xs text-slate-400">
                      {r.versao}
                      {conjunto === 'perguntas' ? ` · ${r.consultas} consultas` : ''}
                    </span>
                    <Selo r={r} />
                    <span className="min-w-0 flex-[1_1_240px] break-words text-slate-300">{oQue}</span>
                    {r.custoUsd !== null && <span className="font-mono text-xs text-slate-400">{usd(r.custoUsd)}</span>}
                    <button type="button" className={BOTAO} disabled={r.feitas === 0} onClick={() => setAberta(r)}>
                      Ver as {r.feitas}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {lista.rodadas.length > VISIVEIS && (
            <button
              type="button"
              className="min-h-10 text-sm font-semibold text-slate-300 underline-offset-4 hover:underline"
              aria-expanded={todas}
              aria-controls={`${t.id}-rodadas`}
              onClick={() => setTodas((v) => !v)}
            >
              {todas ? `Mostrar só as ${VISIVEIS} últimas` : `Ver as ${lista.rodadas.length - VISIVEIS} anteriores`}
            </button>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!lista.chaveDaDistribuicao || !!emCurso || pedindo}
              onClick={() => void rodar()}
              className="min-h-10 rounded-md border border-amber-500 bg-amber-500 px-3 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pedindo ? 'Começando…' : emCurso ? 'Rodando…' : 'Rodar a avaliação'}
            </button>
            <span className="text-xs text-slate-400">
              {lista.chaveDaDistribuicao ? `cerca de ${usd(custo)} na chave da DMS · ${lista.total} ${t.itens}` : 'A chave de IA da distribuição não está configurada neste servidor.'}
            </span>
          </div>
          {aviso && (
            <p className={`text-sm ${aviso.ok ? 'text-emerald-300' : 'text-red-300'}`} role={aviso.ok ? 'status' : 'alert'}>
              {aviso.texto}
            </p>
          )}
        </>
      )}
      {aberta && <GavetaDaAvaliacao rodada={aberta} conjunto={conjunto} aoFechar={() => setAberta(null)} />}
    </section>
  );
}

function GavetaDaAvaliacao({ rodada, conjunto, aoFechar }: { rodada: Rodada; conjunto: Conjunto; aoFechar: () => void }) {
  const t = TEXTOS[conjunto];
  const [casos, setCasos] = useState<Caso[] | null>(null);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    setErro('');
    try {
      const r = (await distApi.misterAvaliacao(rodada.id)) as { casos: Caso[] };
      setCasos(r.casos ?? []);
    } catch (e) {
      setErro(e instanceof Error ? e.message : `Não consegui carregar ${conjunto === 'perguntas' ? 'as perguntas' : 'os avisos'}.`);
    }
  }, [rodada.id]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  return (
    <Gaveta titulo={`Avaliação de ${quando(rodada.iniciadaEm)}`} aoFechar={aoFechar} media>
      <div className="space-y-3 p-4">
        <p className="text-sm text-muted-foreground">
          Versão <span className="font-mono">{rodada.versao}</span> ·{conjunto === 'perguntas' ? ` ${rodada.consultas} consultas ·` : ''} <span className="font-mono">{rodada.modelo}</span>
          {rodada.situacao === 'terminou' ? ` · ${rodada.acertos} de ${rodada.total} certas` : ''}
        </p>
        {erro && (
          <div className="flex flex-wrap items-center gap-3 text-sm text-red-300" role="alert">
            <span className="min-w-0 flex-1">{erro}</span>
            <button type="button" className={BOTAO} onClick={() => void carregar()}>
              Tentar de novo
            </button>
          </div>
        )}
        {!casos && !erro && <p className="text-sm text-muted-foreground">Carregando…</p>}
        {casos && casos.length === 0 && <p className="text-sm text-muted-foreground">{t.nenhuma}</p>}
        {casos && porPerfil(casos).length > 0 && (
          <ul className="space-y-1 rounded-lg border border-slate-800 p-3 text-sm" aria-label="Por jeito de pessoa">
            {porPerfil(casos).map((p) => (
              <li key={p.perfil} className="flex flex-wrap items-baseline gap-x-3">
                <span className="min-w-0 flex-1 break-words">{p.perfil}</span>
                <span className={`font-mono text-xs ${p.certas === p.total ? 'text-emerald-300' : 'text-amber-200'}`}>
                  {p.certas} de {p.total}
                </span>
                {(p.alarmes > 0 || p.omissoes > 0) && (
                  <span className="text-xs text-muted-foreground">
                    {[p.alarmes ? `alarme falso em ${p.alarmes}` : '', p.omissoes ? `omissão em ${p.omissoes}` : ''].filter(Boolean).join(' · ')}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {casos && casos.length > 0 && (
          <ul className="space-y-2" aria-label={t.gaveta}>
            {casos.map((c) => (
              <li key={c.id} className="rounded-lg border border-slate-800 p-3 text-sm">
                <div className="flex flex-wrap items-start gap-2">
                  <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${c.ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/15 text-red-300'}`}>{c.ok ? 'certa' : 'errada'}</span>
                  <span className="min-w-0 flex-1 break-words font-medium">{c.pergunta}</span>
                </div>
                {!c.ok && (
                  <ul className="mt-1 list-disc pl-5 text-red-300">
                    {c.falhas.map((f) => (
                      <li key={f}>{f}</li>
                    ))}
                  </ul>
                )}
                <p className="mt-1 break-words text-xs text-muted-foreground">
                  {conjunto === 'decisao'
                    ? `${c.perfil ? `${c.perfil} · ` : ''}escolheu: ${escolhasDe(c)}`
                    : c.consultas.length
                      ? `consultou: ${c.consultas.map((n) => n.replace(/_/g, ' ')).join(', ')}`
                      : 'sem consulta'}{' '}
                  · {(c.ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Gaveta>
  );
}
