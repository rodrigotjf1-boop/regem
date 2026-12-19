'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Selo, texto2 } from '@/components/ui/lista';
import { apiPontoOficial } from '@/lib/api-ponto-oficial';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import {
  ROTULO_DA_BATIDA,
  competenciasDaTela,
  diaCurto,
  diaEHora,
  duracao,
  horaCurta,
  nomeDoMes,
  quandoNaFrase,
  seloDeHoje,
  seloDoDia,
  textoDasBatidas,
  type DiaDoCartao,
  type PessoaDeHoje,
  type PessoaDoMes,
  type PessoaNoRegem,
} from '@/lib/ponto-oficial';

// A GAVETA DO PONTO DE UMA PESSOA (protótipo `mockups/regem-ponto-secullum.html`, aba "Ponto do dia", "Ver"): hoje (as
// batidas que o Regem leu e a prévia contra a escala), os últimos 7 dias pelo cartão da Secullum (Entrada, saída para o
// intervalo, volta e saída — PS-12), os totais do mês e do mês passado pelo cálculo da Secullum, como ajustar uma batida (na
// Secullum: o Regem não muda batida) e o cadastro com o CPF mascarado (PS-9). Quem não casou com a Secullum vê o motivo.

const ENDERECO_DA_SECULLUM = 'https://pontoweb.secullum.com.br';
const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export type PessoaAberta = { colaboradorId: string; nome: string; loja: string | null; hoje: PessoaDeHoje | null };

type Lido = { este: PessoaDoMes | null; passado: PessoaDoMes | null; cadastro: PessoaNoRegem | null };

function Bloco({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-b border-border pb-4 last:border-b-0">
      <h3 className="font-display text-base font-bold">{titulo}</h3>
      {children}
    </section>
  );
}
function Pares({ pares }: { pares: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
      {pares.map(([r, v]) => (
        <div key={r} className="contents">
          <dt className={`font-bold ${texto2}`}>{r}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
function Totais({ p }: { p: PessoaDoMes | null }) {
  if (!p || p.situacao === 'sem_ligacao') return <p className="text-sm">Sem o ponto desta pessoa neste mês.</p>;
  return (
    <Pares
      pares={[
        ['Horas normais', p.horas ? duracao(p.horas.normais) : 'Sem o cálculo da Secullum'],
        ['Horas noturnas', p.horas ? duracao(p.horas.noturnas) : '—'],
        ['Horas extras', p.horas ? duracao(p.horas.extras) : '—'],
        ...(p.doCalculo?.trabalhadas != null ? ([['Horas trabalhadas', duracao(p.doCalculo.trabalhadas)]] as [string, string][]) : []),
        ...(typeof p.diasTrabalhados === 'number' ? ([['Dias trabalhados', String(p.diasTrabalhados)]] as [string, string][]) : []),
        ['Faltas', String(p.faltas)],
        ['Atrasos', typeof p.atrasoMin === 'number' && p.atrasoMin > 0 ? `${p.atrasos} (${duracao(p.atrasoMin)})` : String(p.atrasos)],
        ...(p.doCalculo?.atrasos != null ? ([['Atrasos pela Secullum', duracao(p.doCalculo.atrasos)]] as [string, string][]) : []),
      ]}
    />
  );
}
function UmDia({ d }: { d: DiaDoCartao }) {
  const selos = seloDoDia(d);
  return (
    <li className="space-y-1.5 rounded-md border border-border p-2.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <b className="text-sm">{diaCurto(d.data, true)}</b>
        <span className={`text-xs ${texto2}`}>{d.escala ? `escala ${horaCurta(d.escala.inicio)} às ${horaCurta(d.escala.fim)}` : 'sem escala'}</span>
        {selos.map((s) => (
          <Selo key={s.texto} tom={s.tom}>
            {s.texto}
          </Selo>
        ))}
      </div>
      {d.batidas.length ? (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm sm:grid-cols-4">
          {d.batidas.map((b, i) => (
            <div key={`${b.instante}-${i}`} className="min-w-0">
              <dt className={`text-xs ${texto2}`}>{ROTULO_DA_BATIDA[b.tipo]}</dt>
              <dd className="font-mono">{diaEHora(b.instante)?.hora ?? '—'}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className={`text-sm ${texto2}`}>{d.situacao === 'nao_lido' ? 'O cartão deste dia ainda não foi lido.' : 'Nenhuma batida.'}</p>
      )}
    </li>
  );
}

export function GavetaDoPonto({
  pessoa,
  hoje,
  horaDaLeitura,
  aoFechar,
  aoVerPessoas,
}: {
  pessoa: PessoaAberta;
  /** O dia da loja (AAAA-MM-DD). */
  hoje: string;
  /** A hora da última leitura (para "Lido da Secullum às 10:42" e "Sem leitura desde"). */
  horaDaLeitura: string | null;
  aoFechar: () => void;
  aoVerPessoas: () => void;
}) {
  const [lido, setLido] = useState<Lido | null>(null);
  const [erro, setErro] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const comp = competenciasDaTela(hoje);

  const carregar = useCallback(() => {
    setErro('');
    ler(
      () =>
        Promise.all([
          apiPontoOficial.mes(comp.este, pessoa.colaboradorId),
          apiPontoOficial.mes(comp.passado, pessoa.colaboradorId),
          apiPontoOficial.pessoas(),
        ]),
      ([este, passado, pessoas]) =>
        setLido({
          este: este.pessoas[0] ?? null,
          passado: passado.pessoas[0] ?? null,
          cadastro: pessoas.noRegem.find((p) => p.colaboradorId === pessoa.colaboradorId) ?? null,
        }),
      (e) => setErro(e instanceof Error ? e.message : 'Não consegui abrir o ponto desta pessoa agora.'),
    );
  }, [ler, comp.este, comp.passado, pessoa.colaboradorId]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const subtitulo = [pessoa.loja ? `loja ${pessoa.loja}` : null, 'ponto oficial: Secullum'].filter(Boolean).join(' · ');
  const casou = lido?.cadastro?.situacao === 'casado';
  const dias = lido
    ? [...(lido.passado?.dias ?? []), ...(lido.este?.dias ?? [])]
        .filter((d) => d.data <= hoje)
        .sort((a, b) => a.data.localeCompare(b.data))
        .slice(-7)
    : [];
  const calc = lido?.este?.calculadoEm ? quandoNaFrase(lido.este.calculadoEm, hoje, true) : null;
  const calcPassado = lido?.passado?.calculadoEm ? quandoNaFrase(lido.passado.calculadoEm, hoje, true) : null;
  const mesAtual = nomeDoMes(comp.este, hoje);
  const mesPassado = nomeDoMes(comp.passado, hoje);

  return (
    <Gaveta titulo={pessoa.nome} aoFechar={aoFechar} rodape={<Button type="button" variant="outline" onClick={aoFechar}>Fechar</Button>} media fecharNoFundo>
      <div className="space-y-4">
        <p className={`text-sm ${texto2}`}>{subtitulo}</p>

        {!lido && !erro && (
          <div className="space-y-3" aria-busy="true">
            <p className="sr-only" role="status">
              Carregando o ponto…
            </p>
            <Skeleton className="h-20" />
            <Skeleton className="h-40" />
            <Skeleton className="h-24" />
          </div>
        )}
        {erro && !lido && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md bg-destructive/10 px-3 py-2.5 text-sm">
            <span className="min-w-0 flex-1">{erro}</span>
            <Button type="button" variant="outline" size="sm" onClick={carregar}>
              Tentar de novo
            </Button>
          </div>
        )}

        {lido && !casou && (
          <>
            <div role="note" className="space-y-1 rounded-md border border-warn/40 bg-warn/10 px-3 py-2.5 text-sm">
              <b className="block">Sem ligação com a Secullum</b>
              <span>
                {lido.cadastro?.situacao === 'sem_cpf'
                  ? `Falta o CPF no cadastro do Regem, e sem ele o Regem não acha ${pessoa.nome.split(' ')[0]} na Secullum.`
                  : `O CPF do cadastro${lido.cadastro?.cpf ? ` (${lido.cadastro.cpf})` : ''} não está em nenhuma empresa ligada da Secullum.`}{' '}
                O ponto não aparece aqui, mas a pessoa continua batendo normalmente na Secullum.
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                aoFechar();
                aoVerPessoas();
              }}
            >
              Ver em Pessoas na Secullum
            </Button>
            {pessoa.hoje?.escala && (
              <Bloco titulo="Escala de hoje">
                <Pares pares={[['Escala', `${horaCurta(pessoa.hoje.escala.inicio)} às ${horaCurta(pessoa.hoje.escala.fim)}`]]} />
              </Bloco>
            )}
          </>
        )}

        {lido && casou && (
          <>
            {pessoa.hoje && (
              <Bloco titulo={`Hoje · ${diaCurto(hoje, true)}`}>
                <Pares
                  pares={[
                    ['Escala', pessoa.hoje.escala ? `${horaCurta(pessoa.hoje.escala.inicio)} às ${horaCurta(pessoa.hoje.escala.fim)}` : 'Sem escala hoje'],
                    ['Batidas', textoDasBatidas(pessoa.hoje.batidas)],
                    ['Situação', (() => {
                      const s = seloDeHoje(pessoa.hoje!, horaDaLeitura);
                      return <Selo tom={s.tom} quebrar>{s.texto}</Selo>;
                    })()],
                  ]}
                />
                <p className={`text-sm ${texto2}`}>{horaDaLeitura ? `Lido da Secullum às ${horaDaLeitura}.` : 'A Secullum ainda não foi lida.'}</p>
              </Bloco>
            )}
            <Bloco titulo="Os últimos 7 dias · o cartão da Secullum">
              {dias.length ? (
                <ul className="space-y-2">
                  {dias.map((d) => (
                    <UmDia key={d.data} d={d} />
                  ))}
                </ul>
              ) : (
                <p className="text-sm">Nenhum dia lido ainda.</p>
              )}
              <p className={`text-sm ${texto2}`}>
                O cartão é o que a Secullum mostra depois do ajuste do gerente. A prévia compara com a escala do Regem e não conta até 5
                minutos em cada batida.
              </p>
            </Bloco>
            <Bloco titulo={`${maiuscula(mesAtual)} até ontem · da Secullum`}>
              <Totais p={lido.este} />
              <p className={`text-sm ${texto2}`}>
                {calc ? `Calculado pela Secullum ${calc}. ` : 'A Secullum ainda não calculou este mês. '}
                Prévia para a gestão: o ponto oficial é o da Secullum.
              </p>
            </Bloco>
            <Bloco titulo={`${maiuscula(mesPassado)} · da Secullum`}>
              <Totais p={lido.passado} />
              {calcPassado && <p className={`text-sm ${texto2}`}>Calculado pela Secullum {calcPassado}.</p>}
            </Bloco>
            <Bloco titulo="Ajustar uma batida">
              <p className="text-sm">Esquecimento, abono e atestado se lançam na Secullum, que guarda o ponto oficial. O Regem não muda batida.</p>
              <a
                href={ENDERECO_DA_SECULLUM}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Abrir a Secullum
              </a>
            </Bloco>
            <Bloco titulo="Cadastro">
              <Pares
                pares={[
                  ['CPF', lido.cadastro?.cpf ?? '—'],
                  ['Na Secullum', lido.cadastro?.naSecullum?.nome ?? '—'],
                ]}
              />
            </Bloco>
          </>
        )}
      </div>
    </Gaveta>
  );
}
