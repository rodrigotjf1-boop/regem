'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio, semAcento, texto2, type Coluna } from '@/components/ui/lista';
import { apiPontoOficial } from '@/lib/api-ponto-oficial';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import {
  SITUACOES_DO_MES,
  calculadoEm,
  competenciasDaTela,
  desdeCurto,
  duracao,
  filtrosDeHoje,
  filtrosDoMes,
  horaCurta,
  linhaDaLeitura,
  nomeDoMes,
  quandoNaFrase,
  seloDeHoje,
  seloDoMes,
  situacoesDeHoje,
  textoDasBatidas,
  totaisDeHoje,
  totaisDoMes,
  type PessoaDeHoje,
  type PessoaDoMes,
  type PontoDeHoje,
  type PontoDoMes,
  type SituacaoDoPonto,
  type Tom,
} from '@/lib/ponto-oficial';
import { GavetaDoPonto, type PessoaAberta } from './gaveta-do-ponto';

// A PARTE "PONTO" de Pessoas › Gerenciamento de ponto com a Secullum ligada (protótipo `mockups/regem-ponto-secullum.html`,
// aba "Ponto do dia"), no modelo das listas do Estoque — tabela no largo, cartões no estreito, nunca barra para o lado (V45):
// o período (hoje, este mês, mês passado), as situações com a quantidade (que filtram), a busca e a loja. "Hoje" vem das
// batidas que o Regem leu da Secullum, comparadas à escala; o mês vem do cálculo da Secullum. "Não li" nunca vira "não bateu"
// (V37): sem leitura depois do horário, a pessoa fica "Sem leitura desde HH:MM". Só a leitura mais nova pinta a tela (V64).

type Periodo = 'hoje' | 'mes' | 'passado';
const PERIODOS: { k: Periodo; rotulo: string }[] = [
  { k: 'hoje', rotulo: 'Hoje' },
  { k: 'mes', rotulo: 'Este mês' },
  { k: 'passado', rotulo: 'Mês passado' },
];

const FAIXA: Record<'aviso' | 'critico' | 'info', string> = {
  aviso: 'border-warn/40 bg-warn/10',
  critico: 'border-destructive/40 bg-destructive/10',
  info: 'border-info/40 bg-info/10',
};
export function Faixa({ tom, titulo, children, papel = 'note' }: { tom: 'aviso' | 'critico' | 'info'; titulo: string; children?: React.ReactNode; papel?: 'note' | 'status' | 'alert' }) {
  return (
    <div role={papel} className={`space-y-1 rounded-md border px-3 py-2.5 text-sm ${FAIXA[tom]}`}>
      <b className="block">{titulo}</b>
      {children}
    </div>
  );
}
const BOLINHA: Record<Tom, string> = { ok: 'bg-ok', aviso: 'bg-warn', critico: 'bg-destructive', info: 'bg-info', neutro: 'bg-secondary-foreground/50' };
export function LinhaDaLeitura({ texto, tom }: { texto: string; tom: Tom }) {
  return (
    <p className="flex items-start gap-2 text-sm" role="status">
      <span className={`mt-1.5 h-2 w-2 flex-none rounded-full ${BOLINHA[tom]}`} aria-hidden="true" />
      <span className="min-w-0">{texto}</span>
    </p>
  );
}
export function ErroDaLista({ texto, aoTentar }: { texto: string; aoTentar: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm">
      <span className="min-w-0 flex-1">{texto}</span>
      <Button type="button" variant="outline" size="sm" onClick={aoTentar}>
        Tentar de novo
      </Button>
    </div>
  );
}
export function Esqueleto({ linhas = 5 }: { linhas?: number }) {
  return (
    <div className="space-y-2" aria-hidden="true">
      {Array.from({ length: linhas }).map((_, i) => (
        <Skeleton key={i} className="h-12" />
      ))}
    </div>
  );
}

type Linha = { tipo: 'hoje'; p: PessoaDeHoje } | { tipo: 'mes'; p: PessoaDoMes };

export function PontoDoDia({
  situacao,
  hoje,
  versao,
  ehPresidente,
  aoReligar,
  aoVerPessoas,
}: {
  situacao: SituacaoDoPonto;
  hoje: string;
  /** Muda a cada leitura de tempo em tempo (o container relê com a aba visível): relê a lista. */
  versao: number;
  ehPresidente: boolean;
  aoReligar: () => void;
  aoVerPessoas: () => void;
}) {
  const [periodo, setPeriodo] = useState<Periodo>('hoje');
  const [dadosHoje, setDadosHoje] = useState<PontoDeHoje | null>(null);
  const [dadosMes, setDadosMes] = useState<{ comp: string; dados: PontoDoMes } | null>(null);
  const [erro, setErro] = useState('');
  const [sit, setSit] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [loja, setLoja] = useState('');
  const [aberta, setAberta] = useState<PessoaAberta | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const comp = competenciasDaTela(hoje);
  const compDoPeriodo = periodo === 'mes' ? comp.este : comp.passado;

  const carregar = useCallback(() => {
    setErro('');
    if (periodo === 'hoje') ler(() => apiPontoOficial.hoje(), setDadosHoje, (e) => setErro(e instanceof Error ? e.message : 'Não consegui abrir o ponto agora.'));
    else
      ler(
        () => apiPontoOficial.mes(compDoPeriodo),
        (dados) => setDadosMes({ comp: compDoPeriodo, dados }),
        (e) => setErro(e instanceof Error ? e.message : 'Não consegui abrir o ponto agora.'),
      );
  }, [ler, periodo, compDoPeriodo]);

  useEffect(() => {
    carregar();
  }, [carregar, versao]);

  const nomeDaLoja = useMemo(() => new Map(situacao.lojas.map((l) => [l.unidadeId, l.nome])), [situacao.lojas]);
  const variasLojas = situacao.lojas.length > 1;
  const estado = dadosHoje?.estado ?? situacao.estado;
  const ultima = dadosHoje?.ultimaLeitura ?? situacao.ultimaLeitura;
  const leitura = linhaDaLeitura(estado, ultima, hoje);
  const desde = desdeCurto(ultima.em, hoje);
  // "08:12" (hoje) → "das 08:12" / "as 08:12"; "ontem às 22:10" → "de ontem às 22:10" / "ontem às 22:10".
  const depoisDe = desde ? (/^\d/.test(desde) ? `das ${desde}` : `de ${desde}`) : 'da última leitura';
  const ateQuando = desde ? (/^\d/.test(desde) ? `as ${desde}` : desde) : null;
  const atrasada = !!ultima.em && !ultima.emDia;
  const religar = estado === 'precisa_religar' || estado === 'suspensa';
  const primeira = !ultima.em && estado === 'ligado';

  const mes = dadosMes && dadosMes.comp === compDoPeriodo ? dadosMes.dados : null;
  const linhas: Linha[] = periodo === 'hoje' ? (dadosHoje?.pessoas ?? []).map((p) => ({ tipo: 'hoje', p })) : (mes?.pessoas ?? []).map((p) => ({ tipo: 'mes', p }));
  const carregado = periodo === 'hoje' ? !!dadosHoje : !!mes;

  // As situações: a chave escolhida vale nos dois períodos que a têm; a que não existe no período volta a "Todos".
  const opcoes = periodo === 'hoje' ? situacoesDeHoje(desde) : SITUACOES_DO_MES;
  const filtrosDe = (l: Linha): string[] => (l.tipo === 'hoje' ? filtrosDeHoje(l.p) : filtrosDoMes(l.p));
  const base = linhas.filter((l) => (!loja || l.p.unidadeId === loja) && (!busca.trim() || semAcento(l.p.nome).includes(semAcento(busca))));
  const comAlguem = opcoes.filter((o) => o.chave === sit || base.some((l) => filtrosDe(l).includes(o.chave)));
  const indice = comAlguem.findIndex((o) => o.chave === sit);
  const visiveis = indice < 0 ? base : base.filter((l) => filtrosDe(l).includes(comAlguem[indice].chave));
  const titulo = periodo === 'hoje' ? 'Ponto de hoje' : periodo === 'mes' ? `Ponto de ${nomeDoMes(comp.este, hoje)}, até ontem` : `Ponto de ${nomeDoMes(comp.passado, hoje)}`;

  const colunas: Coluna<Linha>[] = [
    {
      titulo: 'Pessoa',
      celula: (l) => <NomeComApoio nome={l.p.nome} apoio={variasLojas ? `loja ${nomeDaLoja.get(l.p.unidadeId) ?? '—'}` : undefined} />,
    },
    ...(periodo === 'hoje'
      ? ([
          {
            titulo: 'Escala',
            celula: (l) => {
              const p = (l as Extract<Linha, { tipo: 'hoje' }>).p;
              return p.escala ? <span className="whitespace-nowrap font-mono">{`${horaCurta(p.escala.inicio)} às ${horaCurta(p.escala.fim)}`}</span> : <span className={texto2}>Sem escala</span>;
            },
          },
          { titulo: 'Batidas de hoje', celula: (l) => <span className="font-mono">{textoDasBatidas((l as Extract<Linha, { tipo: 'hoje' }>).p.batidas)}</span> },
          {
            titulo: 'Situação',
            celula: (l) => {
              const s = seloDeHoje((l as Extract<Linha, { tipo: 'hoje' }>).p, desde, dadosHoje?.agora);
              return <Selo tom={s.tom} quebrar>{s.texto}</Selo>;
            },
          },
        ] as Coluna<Linha>[])
      : ([
          {
            titulo: 'Horas normais',
            celula: (l) => {
              const p = (l as Extract<Linha, { tipo: 'mes' }>).p;
              if (p.situacao === 'sem_ligacao' || !p.horas) return '—';
              return (
                <>
                  <span className="font-mono">{duracao(p.horas.normais)}</span>
                  {p.horas.noturnas > 0 && <span className={`block text-xs ${texto2}`}>+ {duracao(p.horas.noturnas)} noturnas</span>}
                </>
              );
            },
          },
          { titulo: 'Atrasos', celula: (l) => ((l as Extract<Linha, { tipo: 'mes' }>).p.situacao === 'sem_ligacao' ? '—' : <span className="font-mono">{(l as Extract<Linha, { tipo: 'mes' }>).p.atrasos}</span>) },
          { titulo: 'Faltas', celula: (l) => ((l as Extract<Linha, { tipo: 'mes' }>).p.situacao === 'sem_ligacao' ? '—' : <span className="font-mono">{(l as Extract<Linha, { tipo: 'mes' }>).p.faltas}</span>) },
          {
            titulo: 'Horas extras',
            celula: (l) => {
              const p = (l as Extract<Linha, { tipo: 'mes' }>).p;
              return p.situacao === 'sem_ligacao' || !p.horas ? '—' : <span className="font-mono">{duracao(p.horas.extras)}</span>;
            },
          },
          {
            titulo: 'Situação',
            celula: (l) => (
              <span className="flex flex-wrap justify-end gap-1 xl:justify-start">
                {seloDoMes((l as Extract<Linha, { tipo: 'mes' }>).p).map((s) => (
                  <Selo key={s.texto} tom={s.tom}>
                    {s.texto}
                  </Selo>
                ))}
              </span>
            ),
          },
        ] as Coluna<Linha>[])),
  ];

  // Os totais embaixo das situações (o protótipo).
  let totais: React.ReactNode = null;
  if (carregado && periodo === 'hoje') {
    const t = totaisDeHoje(dadosHoje?.pessoas ?? []);
    totais = atrasada || religar ? (
      <>
        <span>
          Até a última leitura{desde ? ` (${desde})` : ''}: <b>{t.bateram}</b> {t.bateram === 1 ? 'bateu' : 'bateram'}
        </span>
        <span>Depois disso, ainda não sei.</span>
        {t.semLigacao > 0 && (
          <span>
            Sem ligação: <b>{t.semLigacao}</b>
          </span>
        )}
      </>
    ) : (
      <>
        <span>
          Na escala até agora: <b>{t.escalados}</b>
        </span>
        <span>
          Destes, já bateram: <b>{t.bateram}</b>
        </span>
        <span>
          Ainda não bateram: <b>{t.naoBateram}</b>
        </span>
        <span>
          Atrasos: <b>{t.atrasos}</b>
        </span>
        {t.semLigacao > 0 && (
          <span>
            Sem ligação: <b>{t.semLigacao}</b>
          </span>
        )}
      </>
    );
  } else if (carregado) {
    const t = totaisDoMes(mes?.pessoas ?? []);
    totais = (
      <>
        <span>
          Horas extras: <b>{duracao(t.extras)}</b>
        </span>
        <span>
          Faltas: <b>{t.faltas}</b>
        </span>
        <span>
          Atrasos: <b>{t.atrasos}</b>
        </span>
        {t.semLigacao > 0 && (
          <span>
            Sem ligação: <b>{t.semLigacao}</b>
          </span>
        )}
      </>
    );
  }
  const quandoCalculou = mes ? calculadoEm(mes.pessoas) : null;

  return (
    <div className="space-y-4">
      <LinhaDaLeitura texto={leitura.texto} tom={leitura.tom} />

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Período">
        {PERIODOS.map((p) => (
          <button
            key={p.k}
            type="button"
            aria-pressed={periodo === p.k}
            onClick={() => setPeriodo(p.k)}
            className={`inline-flex min-h-10 items-center rounded-md border px-3.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              periodo === p.k ? 'border-foreground bg-foreground text-background' : `border-input bg-card ${texto2} hover:text-foreground`
            }`}
          >
            {p.rotulo}
          </button>
        ))}
      </div>

      <TituloLista id="ponto-oficial-lista" titulo={titulo} total={linhas.length} mostrando={visiveis.length} um="pessoa" varios="pessoas" />

      {periodo === 'hoje' && carregado && atrasada && !religar && (
        <Faixa tom="aviso" titulo={`Ainda não recebi o ponto de hoje depois ${depoisDe}`} papel="status">
          <span>Assim que chegar, a lista se atualiza sozinha. Quem aparece “Sem leitura” pode ter batido: não quer dizer falta.</span>
        </Faixa>
      )}
      {religar && (
        <Faixa tom="critico" titulo={estado === 'suspensa' ? 'O ponto parou de chegar: a Secullum recusou a senha 3 vezes.' : 'O ponto parou de chegar porque a senha da Secullum mudou.'} papel="alert">
          <span>
            Peça a quem cuida da Secullum para religar.{ateQuando ? ` Até lá, a lista mostra o ponto até ${ateQuando}.` : ''}
          </span>
          {ehPresidente ? (
            <span className="block pt-1">
              <Button type="button" size="sm" onClick={aoReligar}>
                Religar
              </Button>
            </span>
          ) : (
            <span className="block">Só o presidente religa.</span>
          )}
        </Faixa>
      )}
      {periodo === 'mes' && carregado && (
        <Faixa tom="info" titulo="Os totais do mês são da Secullum">
          <span>
            {quandoCalculou ? `Calculados ${quandoNaFrase(quandoCalculou, hoje, true)}, até ontem.` : 'A Secullum ainda não calculou este mês: o cálculo roda toda noite.'} O dia de hoje entra no
            cálculo desta noite.
          </span>
        </Faixa>
      )}
      {periodo === 'passado' && carregado && (
        <Faixa tom="info" titulo={`${nomeDoMes(comp.passado, hoje).replace(/^./, (c) => c.toUpperCase())} pelo cálculo da Secullum`}>
          <span>{quandoCalculou ? `Calculado ${quandoNaFrase(quandoCalculou, hoje, true)}.` : 'Sem o cálculo da Secullum para este mês.'}</span>
        </Faixa>
      )}

      {primeira && periodo === 'hoje' && (
        <Faixa tom="info" titulo="Lendo o ponto da Secullum pela primeira vez" papel="status">
          <span>Pode levar alguns minutos. A lista aparece sozinha.</span>
        </Faixa>
      )}

      {erro && carregado && (
        <ErroDaLista texto={`Não consegui atualizar agora (${erro}). A lista mostra a última leitura.`} aoTentar={carregar} />
      )}

      {!carregado && !erro && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando o ponto…
          </p>
          <Esqueleto />
        </div>
      )}
      {!carregado && erro && <ErroDaLista texto={`Não consegui abrir o ponto agora. ${erro}`} aoTentar={carregar} />}

      {carregado && linhas.length > 0 && (
        <>
          <Situacoes
            base={base}
            opcoes={comAlguem.map((o) => ({ rotulo: o.rotulo, tom: o.tom, filtro: (l: Linha) => filtrosDe(l).includes(o.chave) }))}
            valor={indice}
            aoMudar={(i) => setSit(i < 0 ? null : comAlguem[i].chave)}
            todas={{ rotulo: 'Todos', filtro: () => true }}
          />
          <Filtros emLinha>
            <FiltroBusca id="ponto-oficial-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pessoa" />
            {variasLojas && (
              <FiltroSelect id="ponto-oficial-loja" rotulo="Loja" todos="Todas as lojas" opcoes={situacao.lojas.map((l) => ({ v: l.unidadeId, rotulo: l.nome }))} valor={loja} aoMudar={setLoja} />
            )}
          </Filtros>
          {totais && <p className={`flex flex-wrap gap-x-4 gap-y-1 text-sm ${texto2}`}>{totais}</p>}
          {visiveis.length ? (
            <ListaDados
              legenda={titulo}
              linhas={visiveis}
              chave={(l) => `${l.tipo}-${l.p.colaboradorId}`}
              nome={(l) => l.p.nome}
              colunas={colunas}
              acoes={() => [
                {
                  rotulo: 'Ver',
                  icone: Eye,
                  aoClicar: (l) =>
                    setAberta({ colaboradorId: l.p.colaboradorId, nome: l.p.nome, loja: nomeDaLoja.get(l.p.unidadeId) ?? null, hoje: l.tipo === 'hoje' ? l.p : null }),
                },
              ]}
            />
          ) : (
            <Vazio
              aoLimpar={() => {
                setSit(null);
                setBusca('');
                setLoja('');
              }}
            />
          )}
        </>
      )}
      {carregado && linhas.length === 0 && (
        <Vazio>
          <span className="block">
            <b className="block text-foreground">Nenhum colaborador nas lojas com o ponto oficial</b>
            Cadastre as pessoas em Cadastros › Colaboradores, com o CPF em Dados pessoais.
          </span>
        </Vazio>
      )}

      <p className={`text-sm ${texto2}`}>Prévia para a gestão. O ponto oficial da loja é o da Secullum.</p>

      {aberta && (
        <GavetaDoPonto pessoa={aberta} hoje={hoje} horaDaLeitura={desde} aoFechar={() => setAberta(null)} aoVerPessoas={aoVerPessoas} />
      )}
    </div>
  );
}
