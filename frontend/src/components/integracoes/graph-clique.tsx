'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { cnpjLimpo, mascaraCnpj } from '@/lib/br';
import { toast } from '@/lib/toast';
import { cartaoDoRecurso, fraseDoAviso } from '@/lib/leitura-guardada';
import { Button } from '@/components/ui/button';
import { haQuanto } from '@/components/integracoes/textos';
import { type FalhaDaSituacao, useSituacaoGuardada } from '@/components/integracoes/situacao-guardada';
import { CartaoNaoLido } from '@/components/integracoes/cartao-nao-lido';
import { RecursosAPedir, RecursosLiberados } from '@/components/integracoes/graph-recursos';
import { type SituacaoDoGraph, FRANQUIA_SEM_USO, NOME_DA_FRANQUIA, diaDaVolta, franquiaAcabou, nomeDoMes, quemLeAgora, resultadoDaLeitura } from './graph-situacao';

// O CLIQUE REGEM → DMS GRAPH (G5b; mig 450; protótipo `mockups/regem-graph-clique.html`, aprovado em 18/11/2026 com as
// recomendadas GR-1 a GR-7): o cartão "DMS Graph" na grade de Delivery › Configurações › Integrações e a janela dele, e a
// linha "Quem lê as fotos agora" em Atendimento › Fotos do cliente. A ligação é da EMPRESA inteira (G-3). Só o presidente
// liga e desliga (GR-2, conferido no servidor); o gerente vê a situação. Sem o DMS Graph liberado para a empresa
// (`GRAPH_LIGADO` e o piloto `GRAPH_EMPRESAS`), nem o cartão nem a linha aparecem.

export type { SituacaoDoGraph } from './graph-situacao';
export { diaDaVolta, franquiaAcabou, nomeDoMes, quemLeAgora, resultadoDaLeitura } from './graph-situacao';

/** As cores da marca do DMS Graph (a do produto, como a do Orzuni no cartão dele). */
const FUNDO_GRAPH = '#101117';
const COR_GRAPH = '#B9A8FF';
const CAMINHO_DO_CARTAO = '/delivery/configuracoes?aba=integracoes';
const CAMINHO_DA_IA = '/mister?parte=ia';

const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });


function LogoGraph({ grande = false }: { grande?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex flex-none items-center justify-center rounded-lg font-display font-extrabold ${grande ? 'h-20 w-20 text-2xl' : 'h-9 w-9 text-sm'}`}
      style={{ background: FUNDO_GRAPH, color: COR_GRAPH }}
    >
      G
    </span>
  );
}

function Selo({ tom, children }: { tom: 'ok' | 'off' | 'atencao'; children: React.ReactNode }) {
  const fundo = tom === 'ok' ? 'bg-ok/15 text-ok' : tom === 'atencao' ? 'bg-warn/15 text-foreground' : 'bg-secondary text-muted-foreground';
  const bolinha = tom === 'ok' ? 'bg-ok' : tom === 'atencao' ? 'bg-warn' : 'bg-muted-foreground/40';
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${fundo}`}>
      <span className={`h-2 w-2 flex-none rounded-full ${bolinha}`} />
      {children}
    </span>
  );
}

function seloDoCartao(s: SituacaoDoGraph): { tom: 'ok' | 'off' | 'atencao'; texto: string } {
  if (!s.ligacao) return { tom: 'off', texto: 'não ligado' };
  if (franquiaAcabou(s)) return { tom: 'atencao', texto: 'franquia acabou' };
  return { tom: 'ok', texto: 'ligado' };
}

function Aviso({ tipo, titulo, children }: { tipo: 'info' | 'erro' | 'atencao'; titulo: string; children?: React.ReactNode }) {
  const cor =
    tipo === 'erro' ? 'border-destructive bg-destructive/10' : tipo === 'atencao' ? 'border-warn bg-warn/10' : 'border-border bg-secondary';
  return (
    <div role={tipo === 'info' ? 'status' : 'alert'} className={`rounded-lg border-l-4 px-3 py-2.5 text-sm text-foreground ${cor}`}>
      <b className="block">{titulo}</b>
      {children}
    </div>
  );
}

/**
 * O medidor da franquia do mês (GR-5): os números escritos, a barra só de apoio. A franquia é UMA e conta fotos, documentos
 * e áudios (o Graph devolve só o total): o nome é o mesmo no cartão e no Mister › IA e uso (`NOME_DA_FRANQUIA`, INT-R1-94 —
 * antes "Fotos lidas", e um áudio aparecia como "1 de 500 fotos").
 */
export function Franquia({ f }: { f: NonNullable<NonNullable<SituacaoDoGraph['ligacao']>['franquia']> | null }) {
  const nome = NOME_DA_FRANQUIA;
  if (!f || !f.doMesAtual) {
    return <p className="m-0 text-sm text-muted-foreground">{FRANQUIA_SEM_USO}</p>;
  }
  const cheia = f.total > 0 && f.usados >= f.total;
  const pct = f.total > 0 ? Math.min(100, Math.round((f.usados / f.total) * 1000) / 10) : 0;
  const rotulo = `${f.usados} de ${f.total} ${nome.toLowerCase()} em ${nomeDoMes(f.mes)}`;
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span>
          {nome} em {nomeDoMes(f.mes)}
        </span>
        <span>
          <b className="font-mono tabular-nums text-foreground">{f.usados}</b> de <b className="font-mono tabular-nums text-foreground">{f.total}</b>
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-secondary" role="img" aria-label={rotulo}>
        <i className={`block h-full rounded-full ${cheia ? 'bg-warn' : 'bg-ok'}`} style={{ width: `${pct}%` }} />
      </div>
      {!cheia && <p className="m-0 text-xs text-muted-foreground">A franquia volta a zero no dia 1º de cada mês.</p>}
    </div>
  );
}

/**
 * A empresa sem CNPJ (GR-8, protótipo aprovado em 19/11/2026): o presidente informa uma vez, aqui. O servidor confere os
 * dígitos, a Receita e se outra empresa já usa o número (`PATCH /empresas/cnpj`); a recusa aparece no próprio bloco.
 */
function CnpjDaEmpresa({ pode, aoSalvar }: { pode: boolean; aoSalvar: () => void }) {
  const [valor, setValor] = useState('');
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  // Sem a pontuação e em maiúscula: o CNPJ com letras (alfanumérico) também tem as 14 posições.
  const cnpj = cnpjLimpo(valor);

  async function salvar() {
    setIndo(true);
    setErro(null);
    try {
      await api.empresaInformarCnpj(cnpj);
      toast.success('CNPJ da empresa salvo.');
      aoSalvar();
    } catch (e: any) {
      setErro(e?.message || 'Não foi possível salvar o CNPJ agora. Tente de novo em instantes.');
    } finally {
      setIndo(false);
    }
  }

  return (
    <div className="grid gap-2 rounded-lg border border-border p-3">
      <h3 className="m-0 font-display text-sm font-semibold">Falta o CNPJ da empresa</h3>
      <p className="m-0 text-xs text-muted-foreground">A conta da empresa no DMS Graph nasce pelo CNPJ. Informe uma vez; para trocar depois, só pelo suporte da DMS.</p>
      {pode ? (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid min-w-0 gap-1">
              <label htmlFor="graph-cnpj-da-empresa" className="text-sm font-semibold">
                CNPJ da empresa
              </label>
              <input
                id="graph-cnpj-da-empresa"
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                maxLength={18}
                placeholder="00.000.000/0000-00"
                value={valor}
                onChange={(e) => {
                  setValor(mascaraCnpj(e.target.value));
                  setErro(null);
                }}
                className="h-11 w-full max-w-[16rem] rounded-lg border border-input bg-card px-3 font-mono text-sm"
              />
            </div>
            <Button variant="outline" onClick={salvar} disabled={indo || cnpj.length !== 14}>
              {indo ? 'Salvando…' : 'Salvar CNPJ'}
            </Button>
          </div>
          <p className="m-0 text-xs text-muted-foreground">O Regem confere os dígitos, se o CNPJ existe na Receita e se outra empresa do Regem já usa esse número. Fica na auditoria.</p>
          {erro && (
            <div role="alert" className="rounded-lg border-l-4 border-destructive bg-destructive/10 px-3 py-2 text-sm text-foreground">
              {erro}
            </div>
          )}
        </>
      ) : (
        <p className="m-0 text-sm">Sem o CNPJ da empresa, é o presidente quem informa.</p>
      )}
    </div>
  );
}

/** A janela do DMS Graph: antes de ligar (GR-3) e ligado (GR-5, GR-6). Esc e o fundo fecham. */
function Janela({
  s,
  onClose,
  onMudou,
  aviso = null,
  aoTentarDeNovo,
}: {
  s: SituacaoDoGraph;
  onClose: () => void;
  onMudou: () => void;
  /** A releitura falhou (INT-R1-92): a janela segue com a última situação e diz isso, com "Tentar de novo". */
  aviso?: 'desatualizado' | 'a_conferir' | null;
  aoTentarDeNovo?: () => void;
}) {
  const [indo, setIndo] = useState(false);
  const [confirmarDesligar, setConfirmarDesligar] = useState(false);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  async function conectar(pedir?: string[]) {
    setIndo(true);
    try {
      const { url } = await api.graphCliqueIniciar(pedir);
      window.location.href = url; // a página do DMS Graph; a volta é /integracoes/graph/volta
    } catch (e: any) {
      toast.error(e?.message || 'Não foi possível abrir o DMS Graph agora.');
      setIndo(false);
    }
  }

  async function desligar() {
    setIndo(true);
    try {
      await api.graphCliqueDesligar();
      toast.success(s.reservaIa ? 'DMS Graph desligado. As fotos voltam a ser lidas pela IA da empresa.' : 'DMS Graph desligado. Sem a chave de IA da empresa, o atendente pede para o cliente escrever.');
      setConfirmarDesligar(false);
      onMudou();
    } catch (e: any) {
      toast.error(e?.message || 'Não foi possível desligar agora.');
    } finally {
      setIndo(false);
    }
  }

  const l = s.ligacao;
  const f = l?.franquia ?? null;
  const acabou = franquiaAcabou(s);
  const selo = seloDoCartao(s);
  const empresa = s.empresaNome || 'a empresa';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="DMS Graph">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-xl sm:rounded-2xl">
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3" style={{ boxShadow: `inset 0 3px 0 ${COR_GRAPH}` }}>
          <LogoGraph />
          <div className="font-display text-base font-bold">DMS Graph</div>
          {aviso === 'a_conferir' ? (
            <Selo tom="atencao">a conferir</Selo>
          ) : (
            <Selo tom={l ? selo.tom : 'off'}>{l ? selo.texto : s.desligadaPeloGraphEm ? 'desligado' : 'não ligado'}</Selo>
          )}
          <button type="button" onClick={onClose} className="ml-auto rounded-md p-1.5 text-muted-foreground hover:bg-secondary" aria-label="Fechar">
            ✕
          </button>
        </div>
        <div className="grid gap-4 overflow-y-auto p-4">
          {aviso && (
            <Aviso tipo="atencao" titulo={aviso === 'a_conferir' ? 'A situação não foi relida' : 'A situação não foi atualizada'}>
              <span className="block">{fraseDoAviso(aviso, 'DMS Graph')}</span>
              {aoTentarDeNovo && (
                <Button type="button" size="sm" variant="outline" className="mt-2" onClick={aoTentarDeNovo}>
                  Tentar de novo
                </Button>
              )}
            </Aviso>
          )}
          {!s.naNuvem ? (
            <Aviso tipo="info" titulo="A ligação com o DMS Graph se faz no Regem na nuvem">
              Abra o Regem em app.dmsregem.com, entre com a sua conta e volte a esta tela.
            </Aviso>
          ) : l ? (
            <>
              {acabou && f && (
                <Aviso tipo="atencao" titulo={`A franquia de ${nomeDoMes(f.mes)} acabou`}>
                  {s.reservaIa
                    ? `Até ${diaDaVolta(f.mes)}, as fotos são lidas pela IA da empresa. Nada muda na conversa com o cliente.`
                    : `A empresa não tem chave de IA: até ${diaDaVolta(f.mes)}, o atendente pede para o cliente escrever, como antes.`}
                </Aviso>
              )}
              <dl className="m-0 grid grid-cols-1 gap-x-3 gap-y-1.5 text-sm sm:grid-cols-[minmax(110px,max-content)_1fr]">
                <dt className="text-muted-foreground">Empresa</dt>
                <dd className="m-0 min-w-0 break-words">{empresa} (todas as lojas)</dd>
                <dt className="text-muted-foreground">Ligado por</dt>
                <dd className="m-0 min-w-0 break-words">
                  {l.por ?? 'presidente'} em {quando(l.desde)}
                </dd>
                <dt className="text-muted-foreground">Última leitura</dt>
                <dd className="m-0 min-w-0 break-words">
                  {l.ultimaLeitura ? `${haQuanto(l.ultimaLeitura.em)} · ${resultadoDaLeitura(l.ultimaLeitura.resultado)}` : 'ainda não leu nenhuma foto'}
                </dd>
                <dt className="text-muted-foreground">Reserva</dt>
                <dd className="m-0 min-w-0 break-words">
                  {s.reservaIa ? (
                    <>
                      IA da empresa (a chave em <a className="font-semibold underline" href={CAMINHO_DA_IA}>Mister › IA e uso</a>)
                    </>
                  ) : (
                    <>
                      Nenhuma: sem a chave de IA da empresa, a foto que o DMS Graph não ler fica sem leitura (
                      <a className="font-semibold underline" href={CAMINHO_DA_IA}>Mister › IA e uso</a>)
                    </>
                  )}
                </dd>
              </dl>
              <RecursosLiberados recursos={s.permissoes} permissoes={l.permissoes} legadoAte={s.legadoAte} podePedir={s.podeLigar && s.pronto} indo={indo} aoPedir={conectar} />
              <Franquia f={f} />
              {!s.podeLigar ? (
                <Aviso tipo="info" titulo="Só quem é presidente pede mais ou desliga">
                  Você vê aqui o que está liberado e o uso do mês.
                </Aviso>
              ) : confirmarDesligar ? (
                <div role="alertdialog" aria-label="Desligar o DMS Graph" className="grid gap-2 rounded-lg border border-border p-3">
                  <b className="font-display">Desligar o DMS Graph da empresa?</b>
                  <p className="m-0 text-sm text-muted-foreground">
                    As fotos voltam a ser lidas pela IA da empresa (ou o atendente pede para o cliente escrever, se a empresa não tiver chave). Para voltar, é só conectar de novo.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={() => setConfirmarDesligar(false)} disabled={indo}>
                      Cancelar
                    </Button>
                    <Button variant="destructive" onClick={desligar} disabled={indo}>
                      {indo ? 'Desligando…' : 'Desligar'}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" className="text-destructive" onClick={() => setConfirmarDesligar(true)} disabled={indo}>
                    Desligar
                  </Button>
                </div>
              )}
            </>
          ) : (
            <>
              {s.desligadaPeloGraphEm && (
                <Aviso tipo="erro" titulo={`A ligação foi desligada no DMS Graph em ${quando(s.desligadaPeloGraphEm)}`}>
                  {s.reservaIa
                    ? 'As fotos voltaram a ser lidas pela IA da empresa. Para usar o DMS Graph de novo, conecte outra vez.'
                    : 'Sem a chave de IA da empresa, o atendente pede para o cliente escrever. Para usar o DMS Graph de novo, conecte outra vez.'}
                </Aviso>
              )}
              <p className="m-0 text-sm">
                Com o DMS Graph ligado, as fotos e os prints que os clientes mandam no WhatsApp são lidos por ele, dentro da franquia do mês. A IA da empresa fica de reserva.
              </p>
              <div className="text-sm text-muted-foreground">
                Vale para: <b className="text-foreground">{empresa}</b> (a empresa inteira, todas as lojas)
              </div>
              {!s.empresaTemCnpj && <CnpjDaEmpresa pode={s.podeLigar} aoSalvar={onMudou} />}
              <RecursosAPedir recursos={s.permissoes} />
              {!s.podeLigar ? (
                <Aviso tipo="info" titulo="Só quem é presidente liga o DMS Graph">
                  Você vê aqui quando a empresa estiver ligada.
                </Aviso>
              ) : !s.pronto ? (
                <Aviso tipo="erro" titulo="A ligação do Regem com o DMS Graph não está pronta nesta nuvem">
                  Avise o suporte. As fotos seguem pela IA da empresa.
                </Aviso>
              ) : (
                <div className="grid gap-2">
                  <Button onClick={() => conectar()} disabled={indo || !s.empresaTemCnpj} className="w-full">
                    {indo ? 'Abrindo o DMS Graph…' : s.desligadaPeloGraphEm ? 'Conectar ao DMS Graph de novo' : 'Conectar ao DMS Graph'}
                  </Button>
                  {!s.empresaTemCnpj && <p className="m-0 text-xs text-muted-foreground">Salve o CNPJ para conectar.</p>}
                  <p className="m-0 text-xs text-muted-foreground">
                    Você vai para a página do DMS Graph, entra com o DMS ID, confere o pedido e autoriza. Ninguém copia chave.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A situação do DMS Graph para esta empresa (null = ainda lendo, recusada ou nunca lida: nada aparece). `ativo` falso não lê
 * (quem não vê a tela, ou o servidor da loja, onde a rota não existe). A releitura que falha de passagem mantém a última
 * situação (`falha` diz que não atualizou); a recusa (403/404) esquece (INT-R1-92 — antes, `.catch(() => setS(null))`).
 */
export function useSituacaoDoGraph(ativo = true): {
  s: SituacaoDoGraph | null;
  falha: FalhaDaSituacao | null;
  aConferir: boolean;
  reler: () => void;
  relerDepoisDeMudar: () => void;
} {
  return useSituacaoGuardada<SituacaoDoGraph>(() => api.graphCliqueSituacao() as Promise<SituacaoDoGraph>, ativo);
}

/**
 * O cartão do DMS Graph na grade das integrações e a janela dele. Some só quando o servidor diz que o Graph não está
 * liberado para a empresa (`ligado` falso) ou recusa a leitura; a falha de passagem mantém o cartão (`cartaoDoRecurso`).
 */
export function GraphIntegracao() {
  const { s, falha, aConferir, reler, relerDepoisDeMudar } = useSituacaoDoGraph();
  const [aberto, setAberto] = useState(false);
  const cartao = cartaoDoRecurso(s ? s.ligado : null, falha, aConferir);
  if (cartao.mostra === 'nao_lido') return <CartaoNaoLido nome="DMS Graph" logo={<LogoGraph grande />} aoTentarDeNovo={reler} />;
  if (cartao.mostra === 'nada' || !s) return null;
  const selo = cartao.aviso === 'a_conferir' ? { tom: 'atencao' as const, texto: 'a conferir' } : cartao.aviso ? { tom: 'atencao' as const, texto: 'não atualizou' } : seloDoCartao(s);
  return (
    <>
      <button
        type="button"
        onClick={() => setAberto(true)}
        aria-label="Configurar DMS Graph"
        className="group flex w-[200px] max-w-full flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-card px-4 py-5 text-center transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0"
      >
        <Selo tom={selo.tom}>{selo.texto}</Selo>
        <LogoGraph grande />
        <span className="text-center text-base font-semibold leading-tight">DMS Graph</span>
        <small className="text-xs text-muted-foreground">Lê fotos, PDFs e áudios; edita e cria imagem</small>
      </button>
      {aberto && <Janela s={s} onClose={() => setAberto(false)} onMudou={relerDepoisDeMudar} aviso={cartao.aviso} aoTentarDeNovo={reler} />}
    </>
  );
}

/** A linha "Quem lê as fotos agora" (Atendimento › Fotos do cliente): o selo e o caminho para o cartão. */
export function QuemLeAsFotos({ s }: { s: SituacaoDoGraph }) {
  const q = quemLeAgora(s);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <Selo tom={q.tom}>{q.selo}</Selo>
      <a className="text-sm font-semibold underline" href={CAMINHO_DO_CARTAO}>
        {s.ligacao ? 'Ver o DMS Graph' : s.podeLigar ? 'Ligar o DMS Graph' : 'Ver o DMS Graph'}
      </a>
    </div>
  );
}
