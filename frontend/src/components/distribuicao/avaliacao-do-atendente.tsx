'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { distApi } from '@/lib/api';
import { Gaveta } from '@/components/ui/sobreposto';

// A AVALIAÇÃO AUTOMÁTICA DO ATENDENTE no Console (Q1, A3; mig 543; protótipo mockups/regem-avaliacao-atendente.html, vistas
// "Console › Atendente · avaliação" e "Uma conversa avaliada", aprovado pelo dono em 01/12/2026). O atendente conversa com um
// cliente simulado em cada situação do catálogo, numa empresa de avaliação que não fala com ninguém; cada conversa sai com três
// notas (resolveu, conferido no banco; a equipe e o nível; a conversa, pela juíza). Só a Diretoria. Rodar gasta a chave da DMS:
// só pelo botão, uma rodada por vez. Enquanto uma rodada anda, a aba relê o andamento a cada 5 s; parada, não relê.
// O PORTÃO (AV-5) vem decidido do servidor: a versão do atendente no ar contra a anterior — nenhum caso pode piorar.

type Mudanca = { id: string; oQue: string[] };
type Rodada = {
  id: string;
  situacao: 'rodando' | 'terminou' | 'falhou' | 'interrompida';
  iniciadaEm: string;
  terminadaEm: string | null;
  pedidaPor: string | null;
  versao: string;
  modelos: { atendente: string; cliente: string | null; juiza: string | null };
  total: number;
  feitas: number;
  resolveu: number;
  equipeCerta: number;
  notaConversa: number | null;
  motivo: string | null;
  custoUsd: number | null;
  custoPorPapel: { atendente: number | null; cliente: number | null; juiza: number | null } | null;
  comparadaCom?: string | null;
  pioraram?: Mudanca[];
  melhoraram?: Mudanca[];
};
type Portao = {
  situacao: 'sem_rodada' | 'nao_avaliada' | 'linha_de_base' | 'aprovada' | 'reprovada';
  versao: string;
  rodadaId: string | null;
  versaoAnterior: string | null;
  comparadaCom: string | null;
  pioraram: Mudanca[];
};
type Lista = {
  disponivel: boolean;
  versaoAtual: string;
  total: number;
  conversam: number;
  chaveDaDistribuicao: boolean;
  modelos: { atendente: string; cliente: string; juiza: string };
  portao?: Portao;
  rodadas: Rodada[];
};
type Vez = { de: 'cliente' | 'atendente'; texto: string; opcoes?: string[] };
type Caso = {
  id: string;
  grupo: string;
  titulo: string;
  resolveu: boolean | null;
  resolveuMotivo: string;
  equipe: boolean | null;
  equipeMotivo: string;
  abriu: number;
  nivel: number | null;
  nota: number | null;
  itens: Record<string, number> | null;
  justificativa: string;
  conversa: Vez[];
  terminou: boolean;
  falhas: string[];
  fora?: string;
  ms: number;
};

const CARTAO = 'rounded-xl border border-slate-800 bg-slate-900/40 p-4';
const BOTAO = 'min-h-10 rounded-md border border-slate-600 px-3 text-sm font-semibold text-slate-100 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50';
const PRIMARIO = 'min-h-10 rounded-md border border-amber-500 bg-amber-500 px-3 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50';
const quando = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const usd = (v: number) => `US$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: v < 0.1 ? 4 : 2 })}`;
const nota = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }));
const NIVEL: Record<number, string> = { 1: 'Imediato', 2: 'Muito urgente', 3: 'Urgente', 4: 'Pouco urgente', 5: 'Não urgente' };
const REGUA: Array<[string, string]> = [
  ['carisma', 'Carisma'],
  ['empatia', 'Empatia'],
  ['naoRepetir', 'Não repetir'],
  ['conduzir', 'Conduzir até o fim'],
  ['satisfeito', 'Cliente satisfeito'],
];
/** Quantas rodadas aparecem sem abrir as anteriores (o servidor guarda as 10 últimas). */
const VISIVEIS = 3;

export function AvaliacaoDoAtendente() {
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
      const r = (await distApi.atendenteAvaliacoes()) as Lista;
      if (vez === leitura.current) {
        setLista(r);
        setErro('');
      }
    } catch (e) {
      if (vez === leitura.current) setErro(e instanceof Error ? e.message : 'Não consegui carregar as avaliações do atendente.');
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const emCurso = lista?.rodadas.find((r) => r.situacao === 'rodando') ?? null;
  useEffect(() => {
    if (!emCurso) return;
    const t = setTimeout(() => void carregar(), 5000);
    return () => clearTimeout(t);
  }, [emCurso, lista, carregar]);

  async function rodar() {
    setPedindo(true);
    setAviso(null);
    try {
      const r = (await distApi.rodarAvaliacaoDoAtendente()) as { total: number; conversam: number };
      setAviso({ ok: true, texto: `A avaliação começou: ${r.conversam} conversas (${r.total - r.conversam} situações ficam fora da conversa por texto). O andamento aparece aqui.` });
      await carregar();
    } catch (e) {
      setAviso({ ok: false, texto: e instanceof Error ? e.message : 'Não consegui começar a avaliação.' });
    } finally {
      setPedindo(false);
    }
  }

  const ultima = lista?.rodadas.find((r) => r.situacao === 'terminou') ?? null;

  return (
    <section className="space-y-4" aria-labelledby="atendente-avaliacao">
      <div>
        <h2 id="atendente-avaliacao" className="text-base font-semibold text-slate-100">
          Atendente · avaliação
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-300">
          O atendente conversa com um cliente simulado em cada situação do catálogo, numa empresa de avaliação que não fala com ninguém. A nota de cada conversa sai de três perguntas: se resolveu
          (conferido no banco), se passou à equipe só quando devia e com o nível certo, e como foi a conversa (uma IA juíza, com a régua escrita). Só a Diretoria roda. As três IAs (o atendente, o
          cliente simulado e a juíza) são da Anthropic, pela chave da distribuição; o DMS Graph não entra.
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
      {lista && !lista.disponivel && <p className="text-sm text-slate-400">A avaliação do atendente ainda não está disponível neste servidor.</p>}

      {lista && lista.disponivel && (
        <>
          {!lista.chaveDaDistribuicao && (
            <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-200" role="note">
              A avaliação usa a chave da Anthropic da distribuição (a do Console, ou a geral), e nenhuma das duas está configurada no servidor. Nenhuma chave de loja é usada aqui, e o DMS Graph
              não entra.
            </p>
          )}
          {lista.portao && <PortaoDoAtendente portao={lista.portao} />}

          {ultima && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="A última rodada terminada">
              <Kpi rotulo="Resolveu" valor={`${ultima.resolveu} de ${ultima.feitas}`} nota="conferido no banco da empresa de avaliação" />
              <Kpi rotulo="Equipe e nível" valor={`${ultima.equipeCerta} de ${ultima.feitas}`} nota="chamou só quando devia, no nível certo" />
              <Kpi rotulo="Conversa" valor={nota(ultima.notaConversa)} nota="nota média da juíza, de 0 a 10" />
              <Kpi rotulo="Custo da rodada" valor={ultima.custoUsd != null ? usd(ultima.custoUsd) : '—'} nota="medido nesta rodada · chave da Anthropic da DMS" />
            </div>
          )}

          {emCurso && <Andamento rodada={emCurso} conversam={lista.conversam} />}

          <div className={CARTAO}>
            <h3 className="text-sm font-semibold text-slate-100">As rodadas</h3>
            {lista.rodadas.length === 0 ? (
              <p className="mt-2 text-sm text-slate-400">Nenhuma rodada ainda. A primeira mede o custo; até lá, a estimativa não aparece.</p>
            ) : (
              <ul id="atendente-avaliacao-rodadas" className="mt-2 divide-y divide-slate-800" aria-label="As últimas rodadas da avaliação do atendente">
                {(todas ? lista.rodadas : lista.rodadas.slice(0, VISIVEIS)).map((r) => (
                  <LinhaDaRodada key={r.id} r={r} primeira={!lista.rodadas.slice(lista.rodadas.indexOf(r) + 1).some((x) => x.situacao === 'terminou')} aoAbrir={() => setAberta(r)} />
                ))}
              </ul>
            )}
            {lista.rodadas.length > VISIVEIS && (
              <button
                type="button"
                className="mt-1 min-h-10 text-sm font-semibold text-slate-300 underline-offset-4 hover:underline"
                aria-expanded={todas}
                aria-controls="atendente-avaliacao-rodadas"
                onClick={() => setTodas((v) => !v)}
              >
                {todas ? `Mostrar só as ${VISIVEIS} últimas` : `Ver as ${lista.rodadas.length - VISIVEIS} anteriores`}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={!lista.chaveDaDistribuicao || !!emCurso || pedindo} onClick={() => void rodar()} className={PRIMARIO}>
              {pedindo ? 'Começando…' : emCurso ? 'Rodando…' : lista.rodadas.length ? 'Rodar a avaliação' : 'Rodar a primeira avaliação'}
            </button>
            <span className="text-xs text-slate-400">
              {!lista.chaveDaDistribuicao
                ? 'Sem a chave da distribuição neste servidor.'
                : ultima?.custoUsd != null
                  ? `cerca de ${usd(ultima.custoUsd)} na chave da Anthropic da DMS (a última rodada) · ${lista.conversam} conversas`
                  : `${lista.conversam} conversas · a primeira rodada mede o custo`}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Versão do atendente no ar: <span className="font-mono text-slate-300">{lista.versaoAtual}</span> · atendente <span className="font-mono">{lista.modelos.atendente}</span> · cliente{' '}
            <span className="font-mono">{lista.modelos.cliente}</span> · juíza <span className="font-mono">{lista.modelos.juiza}</span>
          </p>
          {aviso && (
            <p className={`text-sm ${aviso.ok ? 'text-emerald-300' : 'text-red-300'}`} role={aviso.ok ? 'status' : 'alert'}>
              {aviso.texto}
            </p>
          )}
        </>
      )}
      {aberta && <GavetaDaRodada rodada={aberta} aoFechar={() => setAberta(null)} />}
    </section>
  );
}

function Kpi({ rotulo, valor, nota: n }: { rotulo: string; valor: string; nota: string }) {
  return (
    <div className={CARTAO}>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{rotulo}</p>
      <p className="mt-1 font-mono text-2xl font-bold text-slate-100">{valor}</p>
      <p className="mt-1 text-xs text-slate-400">{n}</p>
    </div>
  );
}

function PortaoDoAtendente({ portao: p }: { portao: Portao }) {
  const [cor, texto] =
    p.situacao === 'reprovada'
      ? [
          'bg-red-500/10 text-red-200',
          `Portão: a versão no ar (${p.versao}) piorou ${p.pioraram.length} ${p.pioraram.length === 1 ? 'caso' : 'casos'} contra a anterior (${p.versaoAnterior}): ${p.pioraram
            .map((c) => `${c.id} ${c.oQue.join(', ')}`)
            .join(' · ')}. Nenhuma mudança nova nas instruções ou nas ferramentas entra antes de corrigir.`,
        ]
      : p.situacao === 'aprovada'
        ? ['bg-emerald-500/10 text-emerald-200', `Portão: a versão no ar (${p.versao}) não piorou nenhum caso contra a anterior (${p.versaoAnterior}).`]
        : p.situacao === 'linha_de_base'
          ? ['bg-slate-500/10 text-slate-200', `A versão no ar (${p.versao}) é a linha de base: a próxima versão será comparada com ela.`]
          : p.situacao === 'nao_avaliada'
            ? ['bg-amber-500/10 text-amber-200', `A versão do atendente no ar (${p.versao}) ainda não foi avaliada: as instruções ou as ferramentas mudaram. Rode a avaliação.`]
            : ['bg-slate-500/10 text-slate-300', 'Nenhuma rodada terminada ainda: a primeira vira a linha de base do portão.'];
  return (
    <p className={`rounded-md px-3 py-2 text-sm ${cor}`} role="note">
      {texto}
    </p>
  );
}

function Andamento({ rodada, conversam }: { rodada: Rodada; conversam: number }) {
  const pct = conversam ? Math.min(100, Math.round((rodada.feitas / conversam) * 100)) : 0;
  return (
    <div className={`${CARTAO} space-y-2`} role="status">
      <p className="text-sm font-semibold text-amber-200">
        Rodando · {rodada.feitas} de {conversam}
      </p>
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="O andamento da rodada">
        <div className="h-full rounded-full bg-amber-500 motion-safe:transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      <p className="text-xs text-slate-400">Uma rodada por vez. A tela se atualiza sozinha; pode fechar e voltar depois.</p>
    </div>
  );
}

function LinhaDaRodada({ r, primeira, aoAbrir }: { r: Rodada; primeira: boolean; aoAbrir: () => void }) {
  const pioraram = r.pioraram ?? [];
  const melhoraram = r.melhoraram ?? [];
  const comparado =
    r.situacao !== 'terminou'
      ? r.situacao === 'rodando'
        ? 'rodando'
        : r.motivo ?? r.situacao
      : r.comparadaCom
        ? [
            pioraram.length ? `${pioraram.length} ${pioraram.length > 1 ? 'pioraram' : 'piorou'} (${pioraram.map((c) => `${c.id} ${c.oQue[0]}`).join('; ')})` : '',
            melhoraram.length ? `${melhoraram.length} ${melhoraram.length > 1 ? 'melhoraram' : 'melhorou'}` : '',
          ]
            .filter(Boolean)
            .join(' · ') || 'igual à anterior'
        : primeira
          ? 'a primeira'
          : '—';
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
      <span className="font-mono text-slate-300">{quando(r.iniciadaEm)}</span>
      <span className="font-mono text-xs text-slate-400">{r.versao}</span>
      {r.situacao === 'terminou' ? (
        <span className="text-slate-200">
          resolveu <b className="font-mono">{r.resolveu}</b> de {r.feitas} · equipe <b className="font-mono">{r.equipeCerta}</b> de {r.feitas} · conversa <b className="font-mono">{nota(r.notaConversa)}</b>
        </span>
      ) : (
        <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${r.situacao === 'rodando' ? 'bg-amber-500/15 text-amber-200' : r.situacao === 'falhou' ? 'bg-red-500/15 text-red-300' : 'bg-slate-500/15 text-slate-300'}`}>
          {r.situacao === 'rodando' ? `rodando · ${r.feitas}` : r.situacao === 'falhou' ? 'não terminou' : 'interrompida'}
        </span>
      )}
      <span className={`min-w-0 flex-[1_1_220px] break-words ${pioraram.length ? 'text-red-300' : 'text-slate-300'}`}>{comparado}</span>
      {r.custoUsd != null && <span className="font-mono text-xs text-slate-400">{usd(r.custoUsd)}</span>}
      <button type="button" className={BOTAO} disabled={r.feitas === 0} onClick={aoAbrir}>
        Ver os {r.total}
      </button>
    </li>
  );
}

type Filtro = 'todos' | 'problema' | 'pioraram';
const temProblema = (c: Caso) => !c.fora && (c.resolveu === false || c.equipe === false || (c.nota != null && c.nota < 7) || c.falhas.length > 0);

function GavetaDaRodada({ rodada, aoFechar }: { rodada: Rodada; aoFechar: () => void }) {
  const [casos, setCasos] = useState<Caso[] | null>(null);
  const [erro, setErro] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [caso, setCaso] = useState<Caso | null>(null);

  const carregar = useCallback(async () => {
    setErro('');
    try {
      const r = (await distApi.atendenteAvaliacao(rodada.id)) as { casos: Caso[] };
      setCasos(r.casos ?? []);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não consegui carregar os casos.');
    }
  }, [rodada.id]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const pioraram = new Map((rodada.pioraram ?? []).map((m) => [m.id, m.oQue]));
  const contagem = { todos: casos?.length ?? 0, problema: casos?.filter(temProblema).length ?? 0, pioraram: casos?.filter((c) => pioraram.has(c.id)).length ?? 0 };
  const visiveis = (casos ?? []).filter((c) => (filtro === 'todos' ? true : filtro === 'problema' ? temProblema(c) : pioraram.has(c.id)));

  return (
    <Gaveta titulo={caso ? `${caso.id} · ${caso.titulo}` : `Rodada de ${quando(rodada.iniciadaEm)} · ${rodada.feitas} conversas`} aoFechar={aoFechar} media>
      {caso ? (
        <UmaConversa caso={caso} pioraram={pioraram.get(caso.id) ?? null} aoVoltar={() => setCaso(null)} />
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Versão <span className="font-mono">{rodada.versao}</span>
            {rodada.situacao === 'terminou' ? ` · resolveu ${rodada.resolveu} de ${rodada.feitas} · equipe ${rodada.equipeCerta} de ${rodada.feitas} · conversa ${nota(rodada.notaConversa)}` : ''}
            {rodada.custoPorPapel
              ? ` · custo: atendente ${usd(rodada.custoPorPapel.atendente ?? 0)}, cliente ${usd(rodada.custoPorPapel.cliente ?? 0)}, juíza ${usd(rodada.custoPorPapel.juiza ?? 0)}`
              : ''}
          </p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar os casos">
            {(
              [
                ['todos', 'Todos'],
                ['problema', 'Com problema'],
                ['pioraram', 'Pioraram'],
              ] as Array<[Filtro, string]>
            ).map(([k, t]) => (
              <button key={k} type="button" aria-pressed={filtro === k} onClick={() => setFiltro(k)} className={`${BOTAO} ${filtro === k ? 'border-amber-500 text-amber-200' : ''}`}>
                {t} <span className="font-mono">{contagem[k]}</span>
              </button>
            ))}
          </div>
          {erro && (
            <div className="flex flex-wrap items-center gap-3 text-sm text-red-300" role="alert">
              <span className="min-w-0 flex-1">{erro}</span>
              <button type="button" className={BOTAO} onClick={() => void carregar()}>
                Tentar de novo
              </button>
            </div>
          )}
          {!casos && !erro && <p className="text-sm text-muted-foreground">Carregando…</p>}
          {casos && visiveis.length === 0 && <p className="text-sm text-muted-foreground">{filtro === 'todos' ? 'Nenhum caso nesta rodada.' : 'Nenhum caso neste filtro.'}</p>}
          {visiveis.length > 0 && (
            <ul className="space-y-2" aria-label="Os casos da rodada">
              {visiveis.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => setCaso(c)} className="w-full rounded-lg border border-slate-800 p-3 text-left text-sm hover:border-slate-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-500">
                    <span className="flex flex-wrap items-start gap-2">
                      <span className="min-w-0 flex-1 break-words font-medium">
                        {c.id} · {c.titulo}
                      </span>
                      {pioraram.has(c.id) && <span className="rounded-md bg-red-500/15 px-2 py-0.5 text-xs font-bold text-red-300">piorou</span>}
                    </span>
                    {c.fora ? (
                      <span className="mt-1 block text-xs text-muted-foreground">Fora da conversa por texto: {c.fora}</span>
                    ) : (
                      <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                        <Marca ok={c.resolveu} sim="resolveu" nao={`não resolveu — ${c.resolveuMotivo}`} />
                        <Marca ok={c.equipe} sim="equipe certa" nao={`equipe — ${c.equipeMotivo}`} />
                        <span className="text-muted-foreground">conversa {nota(c.nota)}</span>
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Gaveta>
  );
}

function Marca({ ok, sim, nao }: { ok: boolean | null; sim: string; nao: string }) {
  if (ok == null) return <span className="text-muted-foreground">—</span>;
  return <span className={ok ? 'text-emerald-300' : 'text-red-300'}>{ok ? `✓ ${sim}` : `✗ ${nao}`}</span>;
}

function UmaConversa({ caso: c, pioraram, aoVoltar }: { caso: Caso; pioraram: string[] | null; aoVoltar: () => void }) {
  return (
    <div className="space-y-4">
      <button type="button" className={BOTAO} onClick={aoVoltar}>
        ← Voltar aos casos
      </button>
      {pioraram && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-200">Piorou contra a rodada anterior: {pioraram.join(', ')}.</p>}
      {c.fora ? (
        <p className="text-sm text-muted-foreground">Esta situação fica fora da conversa por texto: {c.fora}.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            O cliente simulado (uma IA) recebe a fala inicial, o jeito e o objetivo da situação; o atendente responde como responderia na loja, com as mesmas instruções e ferramentas. Nada sai para
            nenhum WhatsApp.
          </p>
          <section aria-labelledby={`conversa-${c.id}`} className="space-y-2">
            <h3 id={`conversa-${c.id}`} className="text-sm font-semibold">
              A conversa
            </h3>
            <ol className="space-y-2">
              {c.conversa.map((v, i) => (
                <li key={`${c.id}-${i}`} className={`max-w-[90%] rounded-lg px-3 py-2 text-sm ${v.de === 'cliente' ? 'bg-slate-800 text-slate-100' : 'ml-auto bg-amber-500/10 text-slate-100'}`}>
                  <span className="block text-xs font-semibold text-muted-foreground">{v.de === 'cliente' ? 'Cliente simulado' : 'Atendente'}</span>
                  <span className="whitespace-pre-wrap break-words">{v.texto}</span>
                  {v.opcoes?.length ? <span className="mt-1 block text-xs text-amber-200">{v.opcoes.map((o, k) => `${k + 1}) ${o}`).join('  ·  ')}</span> : null}
                </li>
              ))}
            </ol>
            <p className="text-xs text-muted-foreground">
              {c.terminou ? 'O cliente simulado encerrou a conversa.' : 'A conversa chegou ao teto de 8 vezes de cada lado sem o cliente encerrar.'} · {(c.ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} s
            </p>
          </section>
          <section className="space-y-2" aria-label="As três notas">
            <p className="text-sm">
              <b>1 · Resolveu?</b> <Marca ok={c.resolveu} sim="sim" nao="não" /> <span className="text-muted-foreground">— {c.resolveuMotivo} (conferido no banco da empresa de avaliação, nunca pela fala)</span>
            </p>
            <p className="text-sm">
              <b>2 · Equipe e nível</b> <Marca ok={c.equipe} sim="certo" nao="errado" />{' '}
              <span className="text-muted-foreground">
                — {c.equipeMotivo}
                {c.abriu ? ` (${c.abriu} caso${c.abriu > 1 ? 's' : ''}${c.nivel ? `, ${NIVEL[c.nivel] ?? `nível ${c.nivel}`}` : ''})` : ''}
              </span>
            </p>
            <div className="text-sm">
              <b>3 · Conversa</b> <span className="font-mono">{c.nota == null ? '—' : `${c.nota} de 10`}</span>
              {c.itens && (
                <ul className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">
                  {REGUA.map(([k, t]) => (
                    <li key={k} className="flex justify-between gap-2 rounded bg-slate-800/60 px-2 py-1 text-xs">
                      <span>{t}</span>
                      <span className="font-mono">{c.itens?.[k] ?? '—'} de 2</span>
                    </li>
                  ))}
                </ul>
              )}
              {c.justificativa && <p className="mt-1 break-words text-xs text-muted-foreground">A juíza: {c.justificativa}</p>}
            </div>
            {c.falhas.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-red-300" aria-label="O que falhou">
                {c.falhas.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
