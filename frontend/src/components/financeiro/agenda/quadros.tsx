'use client';

import { useState } from 'react';
import Link from 'next/link';
import { apiAgenda } from '@/lib/api-agenda-obrigacoes';
import { TOM_DA_FAIXA, valorEscrito, type Caixa, type DecimoTerceiro, type DiaDoCaixa, type Falta, type ListaDaAgenda, type PerguntaDaAgenda } from '@/lib/agenda-obrigacoes';
import { handleApiError } from '@/lib/api';
import { emReais } from '@/lib/contas-a-pagar';
import { nomeQueCabe, type VoltaParaConferir } from '@/lib/pacote-contador';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ListaDados, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Falhou, type Leitura } from '../contas/leitura';
import { Faixa } from '../contas/pecas';

// OS QUADROS ACIMA DA LISTA DE IMPOSTOS E OBRIGAÇÕES (protótipo `mockups/regem-agenda-obrigacoes.html`): "O que pede você", o que a empresa
// responde uma vez só, "Quanto guardar para o 13º" (AO-10) e "O mês em que o caixa não cobre a folha" (AO-11). Os números, as frases e o
// que falta para cada conta vêm prontos do servidor; a conta que não tem todos os dados diz o que falta, e nunca é estimada calada.

const PRIMEIRAS = 5;

function Quadro({ id, titulo, children }: { id: string; titulo: string; children: React.ReactNode }) {
  return (
    <Card className="min-w-0 p-4">
      <section aria-labelledby={id} className="min-w-0 space-y-2">
        <h2 id={id} className="break-words font-display text-base font-bold">
          {titulo}
        </h2>
        {children}
      </section>
    </Card>
  );
}

/** O que falta, com o caminho para resolver: outra tela, a obrigação em que se informa ou os ajustes daqui. */
export function OQueFalta({ faltam, aoAbrir, aoAjustes }: { faltam: readonly Falta[]; aoAbrir: (id: string) => void; aoAjustes: () => void }) {
  if (!faltam.length) return null;
  return (
    <ul className="space-y-2 text-sm">
      {faltam.map((f) => (
        <li key={`${f.oQue}-${f.obrigacaoId ?? ''}-${f.texto}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-secondary px-3 py-2">
          <span className="min-w-0 flex-1 basis-56 break-words">{f.texto}</span>
          {f.onde ? (
            <Link href={f.onde.rota} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-auto min-h-9 whitespace-normal')}>
              Abrir {f.onde.texto}
            </Link>
          ) : (
            <Button type="button" variant="outline" size="sm" className="h-auto min-h-9 whitespace-normal" onClick={() => (f.obrigacaoId ? aoAbrir(f.obrigacaoId) : aoAjustes())}>
              {f.obrigacaoId ? 'Informar' : 'Ir aos ajustes'}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** As guias que chegaram pela página do pacote do contador e esperam a conferência. `naoLi`: a leitura delas falhou, e a da agenda não. */
export interface DoEscritorio {
  guias: readonly VoltaParaConferir[];
  naoLi?: string;
  tentar: () => void;
  aoConferir: (id: string) => void;
}

const LINHA_QUE_ABRE =
  'block min-h-11 w-full min-w-0 rounded-md border border-transparent px-2 py-1.5 text-left text-sm hover:border-input hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function AsQueChegaram({ guias, aoConferir }: Pick<DoEscritorio, 'guias' | 'aoConferir'>) {
  return (
    <>
      <p className="break-words text-sm font-semibold">
        {guias.length === 1 ? 'O escritório mandou uma guia. Confira antes de lançar.' : `O escritório mandou ${guias.length} guias. Confira antes de lançar.`}
      </p>
      <ul className="space-y-1">
        {guias.map((v) => (
          <li key={v.id}>
            <button type="button" onClick={() => aoConferir(v.id)} className={LINHA_QUE_ABRE}>
              <b title={v.nome} className="block font-semibold [overflow-wrap:anywhere]">
                Conferir {nomeQueCabe(v.nome)}
              </b>
              <span className={`block break-words text-xs ${texto2}`}>{v.frase}</span>
              {v.sai?.perto && <span className="block break-words text-xs font-semibold">{v.sai.texto}</span>}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function OQuePedeVoce({ pede, aoAbrir, doEscritorio }: { pede: ListaDaAgenda['pede']; aoAbrir: (id: string) => void; doEscritorio?: DoEscritorio }) {
  const [todas, setTodas] = useState(false);
  const chegaram = doEscritorio?.guias ?? [];
  return (
    <Quadro id="agenda-pede" titulo="O que pede você">
      {doEscritorio?.naoLi && <Falhou msg={doEscritorio.naoLi} tentar={doEscritorio.tentar} />}
      {doEscritorio && chegaram.length > 0 && <AsQueChegaram guias={chegaram} aoConferir={doEscritorio.aoConferir} />}
      <p className={`break-words text-sm ${texto2}`}>{chegaram.length ? `Fora isso, ${pede.frase.charAt(0).toLowerCase()}${pede.frase.slice(1)}` : pede.frase}</p>
      {pede.itens.length > 0 && (
        <ol className="space-y-1">
          {pede.itens.slice(0, todas ? undefined : PRIMEIRAS).map((o) => (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => aoAbrir(o.id)}
                className={LINHA_QUE_ABRE}
              >
                <span className="block break-words">
                  <b className="font-semibold">{o.nome}</b>
                  {o.valorCentavos !== null && <> · {valorEscrito(o)}</>}
                </span>
                <span className={`block break-words text-xs ${texto2}`}>
                  {o.escopo} · {o.porque}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {pede.itens.length > PRIMEIRAS && (
        <Button type="button" size="sm" variant="ghost" aria-expanded={todas} onClick={() => setTodas((t) => !t)}>
          {todas ? 'Mostrar menos' : `Mostrar as ${pede.itens.length}`}
        </Button>
      )}
    </Quadro>
  );
}

/** O que a empresa responde uma vez só (parcelamento, consignado…). A resposta põe ou tira a obrigação da agenda na hora. */
export function UmaPergunta({ p, varias, doContador = false, aoResponder }: {
  p: PerguntaDaAgenda;
  varias: boolean;
  /** Anotado do que o contador respondeu, e não do que a pessoa sabe. */
  doContador?: boolean;
  aoResponder: (perguntas: PerguntaDaAgenda[]) => void;
}) {
  const [enviando, setEnviando] = useState('');
  const responder = async (resposta: string) => {
    if (enviando) return;
    setEnviando(resposta);
    try {
      const r = await apiAgenda.responder({ lugar: p.lugar, pergunta: p.pergunta, resposta, contadorConfirmou: doContador });
      toast.success('Anotado. A agenda já mudou.');
      aoResponder(r.perguntas);
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui anotar agora. Tente de novo.'), 9000);
    } finally {
      setEnviando('');
    }
  };
  const id = `agenda-pergunta-${doContador ? 'contador-' : ''}${p.lugar}-${p.pergunta}`;
  return (
    <div role="group" aria-labelledby={id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
      <p className="min-w-0 flex-1 basis-64 text-sm">
        <b id={id} className="block break-words font-semibold">
          {varias && `${p.escopo}: `}
          {p.texto}
        </b>
        <span className={`block break-words text-xs ${texto2}`}>{p.explica}</span>
      </p>
      <span className="flex flex-wrap gap-2">
        {p.opcoes.map((o) => (
          <Button key={o.valor} type="button" variant="outline" size="sm" aria-pressed={p.resposta === o.valor} disabled={!!enviando} className="min-w-16" onClick={() => void responder(o.valor)}>
            {enviando === o.valor ? 'Um instante…' : o.nome}
          </Button>
        ))}
      </span>
    </div>
  );
}

export function PerguntasDeUmaVez({ perguntas, aoResponder }: { perguntas: readonly PerguntaDaAgenda[]; aoResponder: () => void }) {
  if (!perguntas.length) return null;
  const varias = new Set(perguntas.map((p) => p.lugar)).size > 1;
  return (
    <Quadro id="agenda-perguntas" titulo="Responda uma vez só">
      <p className={`break-words text-sm ${texto2}`}>A agenda precisa saber para mostrar só o que a empresa tem. Se não souber, deixe em branco: a pergunta vai ao contador junto com o mês.</p>
      <div className="space-y-4">
        {perguntas.map((p) => (
          <UmaPergunta key={`${p.lugar}-${p.pergunta}`} p={p} varias={varias} aoResponder={aoResponder} />
        ))}
      </div>
    </Quadro>
  );
}

export function QuantoGuardar({ l, tentar, aoAbrir, aoAjustes, children }: {
  l: Leitura<DecimoTerceiro>;
  tentar: () => void;
  aoAbrir: (id: string) => void;
  aoAjustes: () => void;
  children?: React.ReactNode;
}) {
  return (
    <Quadro id="agenda-decimo" titulo={l.tipo === 'ok' ? `Quanto guardar para o 13º de ${l.v.ano}` : 'Quanto guardar para o 13º'}>
      {l.tipo === 'lendo' && <SkeletonList rows={2} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={tentar} />}
      {l.tipo === 'ok' && (
        <>
          {l.velha && <Falhou msg={`${l.velha} O quadro é o da leitura de antes.`} tentar={tentar} />}
          {l.v.conta && (
            <>
              <p className="break-words text-sm">{l.v.conta.frase}</p>
              <dl className="space-y-1.5 text-sm">
                {l.v.conta.linhas.map((x) => (
                  <div key={x.titulo} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-border pt-1.5">
                    <dt className="min-w-0 break-words font-semibold">{x.titulo}</dt>
                    <dd className="font-mono">{emReais(x.centavos)}</dd>
                    {x.detalhe && <dd className={`basis-full break-words text-xs ${texto2}`}>{x.detalhe}</dd>}
                  </div>
                ))}
              </dl>
            </>
          )}
          <OQueFalta faltam={l.v.faltam} aoAbrir={aoAbrir} aoAjustes={aoAjustes} />
          {children}
        </>
      )}
    </Quadro>
  );
}

/** O lembrete de todo dia 5: o mesmo aviso dos ajustes, ligado daqui. Ele só diz que chega quando há um presidente que o recebe. */
export function LembreteDoDecimo({ lembrete, aoMudar }: { lembrete: DecimoTerceiro['lembrete']; aoMudar: () => void }) {
  const [enviando, setEnviando] = useState(false);
  const ligar = async () => {
    if (enviando) return;
    setEnviando(true);
    try {
      await apiAgenda.mudarAjustes({ versao: lembrete.versao, avisos: { decimo: true } });
      toast.success('Lembrete ligado. Separar o dinheiro é com você, no banco.', 7000);
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui ligar o lembrete agora. Tente de novo.'), 9000);
    } finally {
      setEnviando(false);
      aoMudar();
    }
  };
  if (!lembrete.ligado)
    return (
      <Button type="button" variant="outline" size="sm" className="h-auto min-h-9 whitespace-normal" disabled={enviando} onClick={() => void ligar()}>
        {enviando ? 'Um instante…' : 'Me lembrar todo dia 5'}
      </Button>
    );
  return (
    <p className={`break-words text-sm ${texto2}`}>
      {lembrete.chega
        ? 'Todo dia 5, de janeiro a novembro, o Mister lembra quanto separar. Separar é com você, no banco.'
        : 'O lembrete de todo dia 5 está ligado, mas hoje nenhum presidente recebe este aviso. Veja em Mister › Avisos e relatórios.'}
    </p>
  );
}

const diaMes = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** O caixa da empresa inteira, só com os dias em que sai alguma coisa. Cada número diz de onde vem. */
export function CaixaDiaADia({ l, tentar, aoAbrir, aoAjustes }: { l: Leitura<Caixa>; tentar: () => void; aoAbrir: (id: string) => void; aoAjustes: () => void }) {
  const conta = l.tipo === 'ok' ? l.v.conta : null;
  const titulo = conta?.falta?.folha ? 'O mês em que o caixa não cobre a folha' : l.tipo === 'ok' ? `O caixa dia a dia até ${diaMes(l.v.ate)}/${l.v.ate.slice(0, 4)}` : 'O caixa dia a dia';
  return (
    <Quadro id="agenda-caixa" titulo={titulo}>
      {l.tipo === 'lendo' && <SkeletonList rows={3} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={tentar} />}
      {l.tipo === 'ok' && (
        <div className="space-y-3">
          {l.velha && <Falhou msg={`${l.velha} O quadro é o da leitura de antes.`} tentar={tentar} />}
          {conta && (
            <>
              <Faixa tom={TOM_DA_FAIXA[conta.faixa.tom]} titulo={conta.faixa.titulo}>
                {conta.faixa.texto}
              </Faixa>
              <p className="break-words text-sm">
                {conta.saldo.texto}: <b className="whitespace-nowrap font-mono font-semibold">{emReais(conta.saldo.centavos)}</b>
                {conta.saldo.contas.length > 1 && (
                  <span className={`block text-xs ${texto2}`}>{conta.saldo.contas.map((c) => `${c.loja ?? 'Conta'}: ${emReais(c.centavos)}, em ${diaMes(c.em)}`).join(' · ')}</span>
                )}
              </p>
              <ListaDados<DiaDoCaixa>
                legenda={`O caixa dia a dia até ${diaMes(l.v.ate)}`}
                linhas={conta.dias}
                chave={(d) => d.dia}
                nome={(d) => d.quando}
                colunas={[
                  { titulo: 'Dia', celula: (d) => <b className="font-semibold">{d.quando}</b> },
                  {
                    // Sem este mínimo, o nome da conta sai espremido antes de a tabela virar cartões.
                    titulo: 'O que sai', inteira: true, classe: 'min-w-56',
                    celula: (d) => (
                      <ul className="space-y-1">
                        {d.saem.map((s, i) => (
                          <li key={`${s.nome}-${i}`} className="break-words">
                            {s.nome} <span className="whitespace-nowrap font-mono">{valorEscrito({ valorCentavos: s.centavos, estimado: s.estimado })}</span>
                            {(s.detalhe || s.estimado) && <span className={`block text-xs ${texto2}`}>{[s.detalhe, s.estimado ? 'estimado' : null].filter(Boolean).join(' · ')}</span>}
                          </li>
                        ))}
                      </ul>
                    ),
                  },
                  { titulo: 'Entra', celula: (d) => <span className="font-mono">{emReais(d.entraCentavos)}</span> },
                  { titulo: 'Sai', celula: (d) => <span className="font-mono">{emReais(d.saiCentavos)}</span> },
                  {
                    titulo: 'Saldo depois',
                    celula: (d) => (
                      <span className={cn('whitespace-nowrap font-mono font-semibold', d.saldoCentavos < 0 && 'rounded bg-destructive/15 px-1.5 py-0.5')}>
                        {emReais(d.saldoCentavos)}
                        {d.saldoCentavos < 0 && <span className="sr-only"> (não cobre)</span>}
                      </span>
                    ),
                  },
                ]}
              />
              {conta.semValor.length > 0 && (
                <p className="break-words text-sm">
                  Fora da conta, porque falta o valor: {conta.semValor.map((s) => `${s.nome} (${diaMes(s.vence)})`).join(', ')}.
                </p>
              )}
              {conta.avisos.map((a) => (
                <p key={a} className="break-words text-sm">
                  {a}
                </p>
              ))}
            </>
          )}
          <OQueFalta faltam={l.v.faltam} aoAbrir={aoAbrir} aoAjustes={aoAjustes} />
          <p className={`break-words text-xs ${texto2}`}>{l.v.dica}</p>
        </div>
      )}
    </Quadro>
  );
}
