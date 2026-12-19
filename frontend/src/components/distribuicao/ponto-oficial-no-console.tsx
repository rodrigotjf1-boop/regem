'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { apiPontoOficial } from '@/lib/api-ponto-oficial';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import {
  ROTULO_DA_ACAO,
  SELO_NO_CONSOLE,
  quandoFoi,
  quandoNaFrase,
  situacaoNoConsole,
  type AcaoDoConsole,
  type DetalheNoConsole,
  type EmpresaNoConsole,
  type PontoNoConsole,
  type SituacaoNoConsole,
} from '@/lib/ponto-oficial';

// Console da distribuição → aba "Ponto oficial" (protótipo `mockups/regem-ponto-secullum.html`, aba "Console da DMS"; PS-10):
// cada empresa que ligou a Secullum, com a situação técnica da ligação — a última leitura boa, o erro técnico (o servidor já
// tira o segredo), o cálculo contra o limite de 100 por hora no banco e a fila — só em CONTAGENS: nem nome, nem CPF, nem o
// e-mail do usuário da Secullum. A credencial nunca aparece. Diretoria e Técnico (o servidor confere o perfil).

const BOTAO = 'inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-lg px-3.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40';
const NEUTRO = `${BOTAO} border border-slate-600 text-slate-100 hover:bg-slate-800`;
const CARTAO = 'rounded-xl border border-slate-800 bg-slate-900/40 p-4';
const COR: Record<'ok' | 'aviso' | 'critico' | 'neutro', string> = {
  ok: 'bg-emerald-500/15 text-emerald-200',
  aviso: 'bg-amber-500/15 text-amber-200',
  critico: 'bg-red-500/15 text-red-200',
  neutro: 'bg-slate-700/60 text-slate-200',
};
const SITUACOES: { k: SituacaoNoConsole | 'falha'; rotulo: string }[] = [
  { k: 'emdia', rotulo: 'Em dia' },
  { k: 'pausada', rotulo: 'Pausadas' },
  { k: 'religar', rotulo: 'Precisa religar' },
  { k: 'suspensa', rotulo: 'Suspensas' },
  { k: 'configurando', rotulo: 'Ligação pela metade' },
  { k: 'desligada', rotulo: 'Desligadas' },
  { k: 'falha', rotulo: 'Com falha em 24 h' },
];
const TIPO_DO_ERRO: Record<string, string> = {
  senha: 'A Secullum recusou a senha',
  banco: 'O usuário não vê o banco',
  limite: 'A Secullum pediu para esperar',
  sem_resposta: 'A Secullum não respondeu',
};

function SeloDaSituacao({ e }: { e: EmpresaNoConsole }) {
  const s = SELO_NO_CONSOLE[situacaoNoConsole(e)];
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${COR[s.cor]}`}>{s.texto}</span>;
}
const naSituacao = (e: EmpresaNoConsole, k: SituacaoNoConsole | 'falha') => (k === 'falha' ? e.falhas24h > 0 : situacaoNoConsole(e) === k);

function Pares({ titulo, pares }: { titulo: string; pares: [string, string][] }) {
  return (
    <section className="space-y-2 border-b border-border pb-4 last:border-b-0">
      <h3 className="font-display text-base font-bold">{titulo}</h3>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
        {pares.map(([r, v]) => (
          <div key={r} className="contents">
            <dt className="font-bold text-secondary-foreground">{r}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function GavetaDaLigacao({ e, hoje, aoFechar, aoMudar }: { e: EmpresaNoConsole; hoje: string; aoFechar: () => void; aoMudar: () => void }) {
  const q = (iso: string | null) => (iso ? quandoFoi(iso, hoje) : '—');
  const desligada = e.estado === 'desligado';
  // A gaveta lê o detalhe da empresa (os blocos, as divergências e a trilha — sem pessoa) e age pela situação que MOSTROU.
  const [det, setDet] = useState<DetalheNoConsole | null>(null);
  const [erroDet, setErroDet] = useState('');
  const [agindo, setAgindo] = useState<AcaoDoConsole | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; erro: boolean } | null>(null);
  const [pausar, setPausar] = useState(false);
  const [motivo, setMotivo] = useState('');
  const pedido = useRef(0);
  const ler = useCallback(async () => {
    const meu = ++pedido.current;
    setErroDet('');
    try {
      const d = await apiPontoOficial.consoleDetalhe(e.tenantId);
      if (meu === pedido.current) setDet(d);
    } catch (x) {
      if (meu === pedido.current) setErroDet(x instanceof Error ? x.message : 'Não deu para ler a ligação.');
    }
  }, [e.tenantId]);
  useEffect(() => {
    void ler();
  }, [ler]);
  async function agir(acao: AcaoDoConsole) {
    if (!det) return;
    setAgindo(acao);
    setAviso(null);
    try {
      const r = await apiPontoOficial.consoleAgir(e.tenantId, acao, { situacaoVista: det.situacao, ...(acao === 'pausar' ? { motivo } : {}) });
      setAviso({ texto: r.jaEstava ? 'Já estava assim. Nada mudou.' : TEXTO_DEPOIS[acao], erro: false });
      setPausar(false);
      setMotivo('');
      aoMudar();
    } catch (x) {
      setAviso({ texto: x instanceof Error ? x.message : 'Não deu para fazer agora.', erro: true });
    } finally {
      setAgindo(null);
      void ler();
    }
  }
  const rodape = (
    <>
      {(det?.acoes ?? []).map((a) => (
        <Button
          key={a}
          type="button"
          variant={a === 'pausar' ? 'outline' : 'default'}
          className={a === 'pausar' ? 'hover:border-destructive hover:bg-destructive/10' : undefined}
          disabled={!!agindo}
          onClick={() => (a === 'pausar' ? setPausar(true) : void agir(a))}
        >
          {agindo === a ? 'Pedindo…' : ROTULO_DA_ACAO[a]}
        </Button>
      ))}
      <Button type="button" variant="outline" onClick={aoFechar}>
        Fechar
      </Button>
    </>
  );
  return (
    <Gaveta titulo={e.empresa} aoFechar={aoFechar} rodape={rodape} media fecharNoFundo>
      <div className="space-y-4">
        <p className="text-sm text-secondary-foreground">
          {SELO_NO_CONSOLE[situacaoNoConsole(e)].texto} · {e.lojas} {e.lojas === 1 ? 'loja' : 'lojas'} · {e.pessoas} {e.pessoas === 1 ? 'pessoa' : 'pessoas'} na Secullum
        </p>
        {aviso && (
          <p role={aviso.erro ? 'alert' : 'status'} className={`text-sm ${aviso.erro ? 'text-destructive' : 'text-ok'}`}>
            {aviso.texto}
          </p>
        )}
        {erroDet && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
            {erroDet}
            <Button type="button" variant="outline" onClick={() => void ler()}>
              Tentar de novo
            </Button>
          </div>
        )}
        {det?.pausadaEm && (
          <Pares titulo="A pausa" pares={[['Pausada', q(det.pausadaEm)], ['Motivo', det.pausaMotivo ?? '—']]} />
        )}
        <Pares
          titulo="A ligação"
          pares={[
            ['Banco da Secullum', det?.bancoNome ?? (e.bancoId ? `nº ${e.bancoId}` : 'Ainda não escolhido')],
            ['Lojas com o ponto oficial', String(e.lojas)],
            ['Pessoas', det ? `${det.pessoasCasadas} de ${det.pessoasNaSecullum} casadas pelo CPF` : String(e.pessoas)],
            ['Ligada', q(e.ligadoEm)],
            ...(desligada ? ([['Desligada', q(e.desligadoEm)]] as [string, string][]) : []),
          ]}
        />
        <Pares
          titulo="A leitura"
          pares={[
            ['Última leitura boa', q(e.ultimaOk)],
            ['As batidas lidas até', q(e.fonteLidaEm)],
            ['Próxima leitura', desligada ? '—' : q(e.proximaLeitura)],
            ['Falhas nas últimas 24 h', String(e.falhas24h)],
          ]}
        />
        <Pares
          titulo="O cálculo da Secullum"
          pares={[
            ['Limite', `${e.tetoPorHora} chamadas por hora, no banco inteiro`],
            ['Última hora', `${e.chamadasNaHora} de ${e.tetoPorHora}`],
            ['Fila agora', String(e.filaPendente)],
            ['Desistências em 7 dias', String(e.desistiu7d)],
          ]}
        />
        <Pares
          titulo="A credencial"
          pares={[
            ['Guardada', desligada ? 'Apagada ao desligar' : 'Cifrada, do lado da DMS'],
            ['Mostrada', 'Nunca'],
            ['Recusas seguidas', String(e.recusas)],
          ]}
        />
        {e.erroTipo && (
          <Pares
            titulo="O último erro técnico"
            pares={[
              ['O que foi', TIPO_DO_ERRO[e.erroTipo] ?? e.erroTipo],
              ['Quando', q(e.erroEm)],
              ['O que a Secullum respondeu', e.erroTecnico ?? '—'],
            ]}
          />
        )}
        {det && (
          <Pares
            titulo="As divergências (só contagens)"
            pares={[
              ['Pessoa do Regem sem CPF', String(det.divergencias.semCpf)],
              ['CPF do Regem não achado na Secullum', String(det.divergencias.cpfNaoAchado)],
              ['Pessoa só na Secullum', String(det.divergencias.soNaSecullum)],
            ]}
          />
        )}
        {det && (
          <section className="space-y-2">
            <h3 className="font-display text-base font-bold">O que aconteceu</h3>
            {det.trilha.length ? (
              <ul className="space-y-1.5">
                {det.trilha.map((t, i) => (
                  <li key={`${t.em}-${i}`} className="break-words border-l-2 border-border pl-2.5 text-sm">
                    <span className="font-mono text-xs text-secondary-foreground">{q(t.em)}</span> · {t.texto}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-secondary-foreground">Nada registrado ainda.</p>
            )}
          </section>
        )}
      </div>
      {pausar && (
        <Dialogo
          titulo={`Pausar a leitura de ${e.empresa}?`}
          aoFechar={() => setPausar(false)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setPausar(false)}>
                Cancelar
              </Button>
              <Button type="button" disabled={!motivo.trim() || !!agindo} onClick={() => void agir('pausar')}>
                {agindo === 'pausar' ? 'Pausando…' : 'Pausar a leitura'}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-sm">
              O Regem para de ler o ponto desta empresa até alguém da DMS retomar. A loja continua vendo o último ponto lido, com a hora
              dele. Nada se apaga.
            </p>
            <label htmlFor="pausar-motivo" className="block text-sm font-bold">
              Motivo (obrigatório)
            </label>
            <textarea
              id="pausar-motivo"
              rows={3}
              maxLength={300}
              value={motivo}
              onChange={(x) => setMotivo(x.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
            <p className="text-xs text-secondary-foreground">Fica na auditoria da DMS.</p>
          </div>
        </Dialogo>
      )}
    </Gaveta>
  );
}

const TEXTO_DEPOIS: Record<AcaoDoConsole, string> = {
  ler_agora: 'Leitura pedida. Ela entra na fila e respeita o limite da Secullum.',
  pausar: 'Leitura pausada. A auditoria guardou o motivo.',
  retomar: 'Leitura retomada. A próxima volta lê.',
  tentar_de_novo: 'Uma tentativa pedida. Se a Secullum recusar de novo, a leitura continua suspensa.',
};

export function PontoOficialNoConsole() {
  const [dados, setDados] = useState<PontoNoConsole | null>(null);
  const [erro, setErro] = useState('');
  const [sit, setSit] = useState<SituacaoNoConsole | 'falha' | null>(null);
  const [busca, setBusca] = useState('');
  const [aberta, setAberta] = useState<EmpresaNoConsole | null>(null);
  const [hoje, setHoje] = useState<string | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setErro('');
    setHoje(hojeNaLoja());
    ler(() => apiPontoOficial.console(), setDados, (e) => setErro(e instanceof Error ? e.message : 'Não consegui carregar as ligações.'));
  }, [ler]);
  useEffect(() => {
    carregar();
  }, [carregar]);

  const empresas = dados?.empresas ?? [];
  const contagem = (k: SituacaoNoConsole | 'falha') => empresas.filter((e) => naSituacao(e, k)).length;
  const q = busca.trim().toLocaleLowerCase('pt-BR');
  const visiveis = empresas.filter((e) => (!sit || naSituacao(e, sit)) && (!q || e.empresa.toLocaleLowerCase('pt-BR').includes(q)));
  const ultimaBoa = empresas
    .map((e) => (e.ultimaOk ? Date.parse(e.ultimaOk) : NaN))
    .filter((t) => !Number.isNaN(t))
    .sort((a, b) => b - a)[0];
  const proxima = empresas
    .filter((e) => e.estado === 'ligado' && e.proximaLeitura)
    .map((e) => Date.parse(e.proximaLeitura as string))
    .sort((a, b) => a - b)[0];

  return (
    <section className="space-y-4" aria-labelledby="console-ponto-titulo">
      <div>
        <h2 id="console-ponto-titulo" className="text-lg font-bold">
          Ponto oficial · Secullum
        </h2>
        <p className="text-sm text-slate-300">Cada empresa que ligou a Secullum. A credencial fica guardada cifrada e nunca aparece aqui.</p>
      </div>

      {erro && (
        <div className={`${CARTAO} flex flex-wrap items-center justify-between gap-3`} role="alert">
          <p className="text-sm text-red-300">
            Não consegui carregar as ligações. {erro} {dados ? 'O que já estava aqui não foi apagado.' : ''}
          </p>
          <button type="button" className={NEUTRO} onClick={carregar}>
            Tentar de novo
          </button>
        </div>
      )}
      {!dados && !erro && (
        <div className="space-y-2" aria-busy="true" aria-label="Carregando as ligações">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-slate-800/60 motion-reduce:animate-none" />
          ))}
        </div>
      )}
      {dados && hoje && dados.totais.empresas === 0 && (
        <p className={`${CARTAO} text-center text-sm text-slate-300`}>
          <b className="block text-slate-100">Nenhuma empresa ligou a Secullum ainda</b>
          Quem liga é o presidente de cada empresa, no Regem.
        </p>
      )}
      {dados && hoje && dados.totais.empresas > 0 && (
        <>
          <div className={CARTAO} role="status">
            <p className="font-semibold text-slate-100">{dados.totais.precisamReligar + dados.totais.suspensas > 0 ? 'Há ligação parada' : 'A leitura está rodando'}</p>
            <p className="mt-1 text-sm text-slate-300">
              {dados.totais.ligadas} em dia, {dados.totais.precisamReligar} {dados.totais.precisamReligar === 1 ? 'precisa' : 'precisam'} religar,{' '}
              {dados.totais.suspensas} {dados.totais.suspensas === 1 ? 'suspensa' : 'suspensas'} e {dados.totais.desligadas}{' '}
              {dados.totais.desligadas === 1 ? 'desligada' : 'desligadas'}.
              {ultimaBoa ? ` A última leitura boa foi ${quandoNaFrase(new Date(ultimaBoa).toISOString(), hoje, true)}` : ' Nenhuma leitura boa ainda'}
              {proxima ? `; a próxima começa ${quandoNaFrase(new Date(proxima).toISOString(), hoje, true)}.` : '.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-2" role="group" aria-label="Situações">
            <button
              type="button"
              aria-pressed={sit === null}
              onClick={() => setSit(null)}
              className={`${BOTAO} border ${sit === null ? 'border-amber-500 bg-amber-500/15 text-amber-200' : 'border-slate-700 text-slate-300 hover:text-slate-100'}`}
            >
              Todas <span className="ml-1.5 font-mono text-xs">{empresas.length}</span>
            </button>
            {SITUACOES.filter((s) => s.k === sit || contagem(s.k) > 0).map((s) => (
              <button
                key={s.k}
                type="button"
                aria-pressed={sit === s.k}
                onClick={() => setSit(sit === s.k ? null : s.k)}
                className={`${BOTAO} border ${sit === s.k ? 'border-amber-500 bg-amber-500/15 text-amber-200' : 'border-slate-700 text-slate-300 hover:text-slate-100'}`}
              >
                {s.rotulo} <span className="ml-1.5 font-mono text-xs">{contagem(s.k)}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="console-ponto-busca" className="text-sm text-slate-300">
              Buscar empresa
            </label>
            <input
              id="console-ponto-busca"
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              autoComplete="off"
              className="h-10 min-w-0 flex-1 basis-56 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm outline-none focus:border-amber-500"
            />
          </div>

          {visiveis.length === 0 ? (
            <p className={`${CARTAO} text-center text-sm text-slate-300`}>Nenhuma ligação nesta situação. Mude a situação ou a busca.</p>
          ) : (
            <>
              <table className="hidden w-full table-fixed text-left text-sm lg:table">
                <caption className="sr-only">As ligações com a Secullum</caption>
                <thead className="text-xs text-slate-400">
                  <tr className="border-b border-slate-800">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Empresa
                    </th>
                    <th scope="col" className="w-44 px-3 py-2 font-medium">
                      Última leitura boa
                    </th>
                    <th scope="col" className="w-32 px-3 py-2 font-medium">
                      Cálculo na última hora
                    </th>
                    <th scope="col" className="w-24 px-3 py-2 font-medium">
                      Fila do cálculo
                    </th>
                    <th scope="col" className="w-24 px-3 py-2 font-medium">
                      Falhas em 24 h
                    </th>
                    <th scope="col" className="w-44 px-3 py-2 font-medium">
                      Situação
                    </th>
                    <th scope="col" className="w-20 py-2 pl-3 font-medium">
                      <span className="sr-only">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map((e) => {
                    const desligada = e.estado === 'desligado';
                    return (
                      <tr key={e.tenantId} className="border-b border-slate-800/70 align-top">
                        <td className="min-w-0 py-2.5 pr-3">
                          <span className="block break-words font-semibold text-slate-100">{e.empresa}</span>
                          <span className="block text-xs text-slate-400">
                            {e.lojas} {e.lojas === 1 ? 'loja' : 'lojas'} · {e.pessoas} {e.pessoas === 1 ? 'pessoa' : 'pessoas'} na Secullum
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-300">{e.ultimaOk ? quandoFoi(e.ultimaOk, hoje) : '—'}</td>
                        <td className="px-3 py-2.5 font-mono text-slate-300">{desligada ? '—' : `${e.chamadasNaHora} de ${e.tetoPorHora}`}</td>
                        <td className="px-3 py-2.5 font-mono text-slate-300">{desligada ? '—' : e.filaPendente}</td>
                        <td className="px-3 py-2.5 font-mono text-slate-300">{e.falhas24h}</td>
                        <td className="px-3 py-2.5">
                          <SeloDaSituacao e={e} />
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <button type="button" className={NEUTRO} onClick={() => setAberta(e)} aria-label={`Ver a ligação de ${e.empresa}`}>
                            Ver
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <ul className="space-y-2 lg:hidden" aria-label="As ligações com a Secullum">
                {visiveis.map((e) => {
                  const desligada = e.estado === 'desligado';
                  return (
                    <li key={e.tenantId} className={`${CARTAO} space-y-2`}>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="min-w-0 flex-1 break-words font-semibold text-slate-100">{e.empresa}</p>
                        <SeloDaSituacao e={e} />
                      </div>
                      <p className="text-xs text-slate-400">
                        {e.lojas} {e.lojas === 1 ? 'loja' : 'lojas'} · {e.pessoas} {e.pessoas === 1 ? 'pessoa' : 'pessoas'} na Secullum
                      </p>
                      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                        <dt className="text-slate-400">Última leitura boa</dt>
                        <dd className="text-right text-slate-200">{e.ultimaOk ? quandoFoi(e.ultimaOk, hoje) : '—'}</dd>
                        <dt className="text-slate-400">Cálculo na última hora</dt>
                        <dd className="text-right font-mono text-slate-200">{desligada ? '—' : `${e.chamadasNaHora} de ${e.tetoPorHora}`}</dd>
                        <dt className="text-slate-400">Fila do cálculo</dt>
                        <dd className="text-right font-mono text-slate-200">{desligada ? '—' : e.filaPendente}</dd>
                        <dt className="text-slate-400">Falhas em 24 h</dt>
                        <dd className="text-right font-mono text-slate-200">{e.falhas24h}</dd>
                      </dl>
                      <button type="button" className={`${NEUTRO} w-full`} onClick={() => setAberta(e)} aria-label={`Ver a ligação de ${e.empresa}`}>
                        Ver
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}

      {aberta && hoje && <GavetaDaLigacao e={aberta} hoje={hoje} aoFechar={() => setAberta(null)} aoMudar={() => carregar()} />}
    </section>
  );
}
