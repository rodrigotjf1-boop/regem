'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { api, ApiError, getToken, getCategoria, handleApiError } from '@/lib/api';
import { Shell } from '@/components/app-shell/shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Situacoes, type Situacao } from '@/components/ui/lista';
import { EnderecoNaRede } from '@/components/servidor/endereco-na-rede';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { estadoDoAutenticador, leituraDoCartao, situacaoDaRestauracao, textoDoEnvioDeLogs } from '@/lib/servidor-painel';
import {
  motivoDaRestauracaoBloqueada,
  novaEspera,
  passoDaEspera,
  pedidoSemResposta,
  podeEnviarRestauracao,
  textoDaLeituraDaAtualizacaoFalha,
  textoDaRestauracaoPedida,
  textoDaVerificacaoFalha,
  textoDoPedidoSemResposta,
  type EsperaDaTentativa,
} from '@/lib/servidor-acompanhamento';
import {
  INTERVALO_DA_SAUDE_MS,
  conclusaoDaSaude,
  estadoDaVerificacao,
  leiturasDoResumo,
  resumoDasLeituras,
  seloDoServidor,
  verificacoesDaSaude,
  type ChaveDaLeitura,
  type LeituraDoCartao,
  type LeiturasDoServidor,
} from '@/lib/servidor-local';
import {
  ACOMPANHAR_A_QUE_RODA,
  avisoDoAgendamento,
  desdeNaLoja,
  discoBaixo,
  discoMedido,
  fusoDaTela,
  horaNaLoja,
  nomeDoFuso,
  proximoHorarioNaLoja,
  quandoNaLoja,
  situacaoDaTentativa,
  situacaoDoBackup,
  textoDoResumo,
  textoSemNoticia,
  type Acompanhamento,
  type ResumoDoServidor,
  type Verificacao,
} from '@/lib/servidor-local';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A mensagem de cada cartão (resultado de uma ação): à vista, e não em cinza no rodapé.
const AVISO = 'mt-3 rounded-md bg-secondary px-3 py-2 text-sm font-medium';

/** O cartão manda ao resumo do topo cada leitura que o pintou (EDGE-R1-63); `vez` muda no "Tentar de novo" do topo. */
type PropsDoCartao = { aoLer?: (l: LeituraDoCartao) => void; vez?: number };

// Restauração do estado da nuvem — só no edge e só para o presidente/C&O. Usada
// ao voltar pro modo local depois de ter operado na nuvem (queda do edge/PC): faz
// os 2 tempos (empurra pendente local → puxa a nuvem), aditivo (não apaga local).
function RestaurarServidor({ aoLer, vez = 0 }: PropsDoCartao) {
  const [status, setStatus] = useState<any>(null);
  // EDGE-R1-61: a última leitura do estado FALHOU — não se sabe se há restauração rodando ("não li" ≠ parada): o botão trava.
  const [naoLido, setNaoLido] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState('');
  const [confirmando, setConfirmando] = useState(false);
  // Resolve o perfil no cliente (evita divergência de hidratação SSR/cliente).
  const [presidente, setPresidente] = useState(false);
  const aoLerRef = useRef(aoLer);
  aoLerRef.current = aoLer;

  // EDGE-R1-62: só a leitura mais nova pinta o cartão (V64) — a consulta antiga que volta depois não desfaz a mais nova; a que
  // pintou vai também ao resumo do topo (EDGE-R1-63).
  const ler = useRef(
    leituraDoCartao(
      () => api.edgeRestaurarStatus(),
      (s: any) => {
        setStatus(s);
        setNaoLido(false);
        aoLerRef.current?.({ ok: true, valor: s });
      },
      () => {
        setStatus(null);
        setNaoLido(true);
        aoLerRef.current?.({ ok: false });
      },
    ),
  ).current;
  useEffect(() => {
    const p = getCategoria() === 'presidente';
    setPresidente(p);
    if (!p) return; // restaurar é só do presidente/C&O: nem lê (o resumo também não a conta)
    void ler();
    const t = setInterval(() => void ler({ seLivre: true }), 10000); // acompanha o andamento
    return () => clearInterval(t);
  }, [ler, vez]);

  if (!presidente) return null; // restaurar é só do presidente/C&O

  async function restaurar() {
    setEnviando(true);
    setMsg('');
    // EDGE-R1-129: reconfere ANTES de enviar — o diálogo podia estar aberto desde antes de a consulta falhar (ou de outra pedir a
    // restauração). Sem a leitura de agora dizendo "livre", nada sai: o diálogo fica aberto com o motivo (a leitura já o pintou).
    const releitura = await ler();
    if (!podeEnviarRestauracao(releitura)) {
      setEnviando(false);
      return;
    }
    setConfirmando(false);
    try {
      // A frase pelo que o servidor FEZ: iniciada, já na fila ou já em andamento (os dois últimos não gravam nada).
      const r = await api.edgeRestaurar();
      setMsg(textoDaRestauracaoPedida(r));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Erro ao iniciar restauração');
    } finally {
      ler.invalidar(); // a leitura que saiu antes do pedido não pinta o cartão depois dele (EDGE-R1-62)
      setEnviando(false);
    }
    await ler();
  }

  const sit = situacaoDaRestauracao(status, naoLido, enviando);
  // EDGE-R1-129: o botão do diálogo segue a MESMA liberação do de fora (a leitura atual) e o diálogo diz o porquê do bloqueio.
  const bloqueioNoDialogo = motivoDaRestauracaoBloqueada(status, naoLido, enviando);
  return (
    <Card className="p-6 lg:col-span-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold">Restaurar do estado da nuvem</h2>
          <p className="max-w-prose text-sm text-secondary-foreground">
            Use ao voltar para o modo local depois de ter operado na nuvem (ex.: o servidor
            local caiu). Traz para cá o que foi feito na nuvem, sem apagar o que é local.
          </p>
        </div>
        <Button type="button" onClick={() => setConfirmando(true)} disabled={!sit.liberada}>
          {sit.rotulo}
        </Button>
      </div>
      {naoLido && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm" role="alert">
          <p className="min-w-0">
            <b>Não deu para ler o estado da restauração agora.</b> Sem ele, não dá para saber se uma restauração está rodando — o botão
            volta quando o servidor responder.
          </p>
          <Button type="button" variant="outline" onClick={() => void ler()}>Tentar de novo</Button>
        </div>
      )}
      {/* Andamento AO VIVO — some a caixa-preta: barra + contagem de linhas aplicadas. */}
      {status?.restaurando && (
        <div className="mt-3">
          <div className="mb-1 flex items-center justify-between text-xs text-secondary-foreground">
            <span>Baixando o estado da nuvem…</span>
            <span className="font-mono">{Number(status.progresso || 0).toLocaleString('pt-BR')} linha(s)</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label="Restaurando">
            <div className="h-full w-full animate-pulse rounded-full bg-primary" />
          </div>
        </div>
      )}
      {status?.solicitado && !status?.restaurando && (
        <p className="mt-3 flex items-center gap-2 text-sm text-secondary-foreground">
          <span className="h-2 w-2 animate-pulse rounded-full bg-warn" aria-hidden /> Na fila — começa no próximo ciclo de sync…
        </p>
      )}
      {/* ERRO da última restauração (antes era invisível — parecia que "não fazia nada"). */}
      {status?.erro && !status?.restaurando && !status?.solicitado && (
        <div className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm" role="alert">
          <p className="font-semibold">A última restauração falhou.</p>
          <p className="mt-1 break-words font-mono text-xs">{status.erro}</p>
          <p className="mt-1 text-xs">Clique em “Restaurar agora” para tentar de novo; se persistir, envie o log ao suporte.</p>
        </div>
      )}
      {status?.restauradoEm && !status?.restaurando && (
        <p className="mt-2 text-xs text-secondary-foreground">
          Última restauração: {new Date(status.restauradoEm).toLocaleString('pt-BR')}
          {status?.progresso ? ` · ${Number(status.progresso).toLocaleString('pt-BR')} linha(s)` : ''}
        </p>
      )}
      {msg && <p className={AVISO} role="status">{msg}</p>}
      {confirmando && (
        <Dialogo alerta titulo="Restaurar do estado da nuvem?" aoFechar={() => setConfirmando(false)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setConfirmando(false)}>Cancelar</Button>
              <Button type="button" variant="destructive" onClick={restaurar} disabled={!sit.liberada}>
                {enviando ? 'Conferindo…' : 'Restaurar agora'}
              </Button>
            </>
          }>
          <p className="text-sm">
            Primeiro sobem as vendas locais pendentes, depois o sistema puxa o que foi feito na nuvem. É aditivo (não apaga o que é só local).{' '}
            <b>Faça com a loja parada.</b>
          </p>
          {bloqueioNoDialogo && (
            <p className="mt-3 rounded-md border border-warn/40 bg-warn/10 p-3 text-sm font-medium" role="alert">
              {bloqueioNoDialogo}
            </p>
          )}
        </Dialogo>
      )}
    </Card>
  );
}

// ===== Saúde do servidor (visão do lojista) =====
// Mostra, em linguagem de dono de loja, o que ele precisa saber do computador da loja:
// quando foi o último backup e se ainda cabe espaço. Diagnóstico de infraestrutura
// (checksum, limite de transações do banco) NÃO aparece aqui — vira uma única linha
// "precisa de manutenção", porque essa parte é da distribuição, não do cliente.
function espaco(mb: any) {
  if (mb === null || mb === undefined || mb === '') return null; // sem medição não é "0 MB" (EDGE-R2-14)
  const n = Number(mb);
  if (!Number.isFinite(n)) return null;
  return n >= 1024 ? `${(n / 1024).toFixed(n >= 10240 ? 0 : 1)} GB` : `${Math.round(n)} MB`;
}
// A data da cópia e da medição: `quandoNaLoja` (servidor-local.ts), no fuso da LOJA (EDGE-R1-73) — o do navegador trocava o dia.

// Os motivos da cópia que pede atenção (EDGE-R1-58/59), na voz do dono da loja.
const FRASE_DO_MOTIVO: Record<string, string> = {
  nunca: 'Ainda não recebemos nenhuma cópia de segurança deste computador.',
  falhou: 'A última tentativa de cópia não terminou.',
  ausente: 'A cópia mais recente não está mais no computador (foi apagada).',
  vazio: 'A cópia mais recente ficou vazia.',
  ilegivel: 'A cópia mais recente está danificada (o tamanho não confere).',
  // EDGE-R1-86 e EDGE-R1-85 (auditoria do Edge, PDF 345cb252).
  corrompida: 'A cópia mais recente está danificada (não confere com a soma de integridade gravada com ela).',
  nao_verificada: 'A cópia mais recente não foi conferida (falta a ferramenta de conferência no computador da loja).',
  velha: 'A última cópia tem mais de dois dias.',
};

function SaudeServidor({ aoLer, vez }: PropsDoCartao = {}) {
  const [srv, setSrv] = useState<any>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  // A hora da leitura (fora do primeiro render — V35): quando a medição chegou.
  const [lidoEm, setLidoEm] = useState(0);
  // EDGE-R1-109: o instante ATUAL, renovado a cada volta do relógio da leitura — com o painel aberto, a idade da medição e da cópia
  // conta até agora (antes, até a única leitura: 11 min depois, ainda "servidor online" e "Está tudo em dia").
  const [agora, setAgora] = useState(0);
  const aoLerRef = useRef(aoLer);
  aoLerRef.current = aoLer;

  // EDGE-R1-60: no servidor da loja, a medição da API LOCAL; na nuvem, a última batida (`api.saudeDoServidor`). Só a leitura
  // mais nova pinta (V64), e a que pintou o cartão vai ao resumo do topo — o topo não lê a saúde por conta própria (EDGE-R1-63).
  const ler = useRef(
    leituraDoCartao(
      () => api.saudeDoServidor(),
      (s: any) => {
        const em = Date.now();
        setSrv(s);
        setErro('');
        setLidoEm(em);
        setAgora(em);
        aoLerRef.current?.({ ok: true, valor: s, em });
      },
      (e) => {
        // EDGE-R1-109: a falha NÃO apaga a última leitura conhecida — o cartão a mantém, com o aviso e a hora dela (o topo a conta
        // como "não deu para ler").
        setErro(e instanceof Error ? e.message : 'Erro ao consultar o servidor');
        setAgora(Date.now());
        aoLerRef.current?.({ ok: false });
      },
    ),
  ).current;
  const carregar = useCallback(async () => {
    setCarregando(true);
    await ler();
    setCarregando(false);
  }, [ler]);
  useEffect(() => {
    void carregar();
  }, [carregar, vez]);
  // EDGE-R1-109: relê de minuto em minuto com a aba visível; oculta, para; ao voltar, lê na hora (V102).
  useEffect(
    () =>
      lerComAbaVisivel(() => {
        setAgora(Date.now());
        void ler({ seLivre: true });
      }, INTERVALO_DA_SAUDE_MS),
    [ler],
  );

  if (carregando && !srv) return <Card className="p-6 lg:col-span-3"><SkeletonList rows={2} /></Card>;
  // Falha de leitura não é "sem servidor": antes o cartão sumia nos dois casos.
  if (erro && !srv)
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3 p-6 lg:col-span-3">
        <p className="text-sm" role="alert"><b>Não deu para ver a saúde do servidor agora.</b> {erro}</p>
        <Button type="button" variant="outline" onClick={() => void carregar()}>Tentar de novo</Button>
      </Card>
    );
  if (!srv?.instalado) return null; // sem servidor local não há o que mostrar

  const b = srv.backup ?? null;
  // EDGE-R1-58/59/73: a última cópia CONFIRMADA com a data dela (no fuso da loja), a idade contada AGORA (EDGE-R1-109) e a
  // medição velha.
  const fuso = fusoDaTela(srv.fuso);
  const agoraMs = Math.max(agora, lidoEm);
  const sit = situacaoDoBackup(srv, agoraMs);
  const backupAtrasado = sit.motivo !== null;
  // Sem medição (null) não é "0 MB": antes `Number(null)` acendia "Está acabando o espaço" (EDGE-R2-14).
  const discoMb = discoMedido(srv.discoLivreMb);
  const discoAcabando = discoBaixo(srv.discoLivreMb);
  const quandoTxt = quandoNaLoja(sit.em, fuso, agoraMs);
  const medidoTxt = desdeNaLoja(sit.medidoEm, fuso, agoraMs);
  // EDGE-R1-122: a data da última tentativa, quando ela não é a cópia confirmada (falhou, ou a cópia dela não conferiu);
  // EDGE-R1-86: a data da conferência de integridade, à parte da data da cópia.
  const tentativaTxt = sit.motivo && sit.motivo !== 'velha' && sit.motivo !== 'nunca' ? quandoNaLoja(sit.tentativaEm, fuso, agoraMs) : null;
  const verificadaTxt = desdeNaLoja(sit.verificadaEm, fuso, agoraMs);
  // EDGE-R1-114: as MESMAS verificações do resumo do topo, cada uma em dia, pedindo atenção ou sem medição (V74, V153).
  const verificacoes = verificacoesDaSaude(srv, agoraMs, lidoEm);
  const conclusao = conclusaoDaSaude(verificacoes);
  const selo = seloDoServidor(verificacoes);
  const offline = selo === 'offline';
  const lidaTxt = lidoEm ? horaNaLoja(new Date(lidoEm).toISOString(), fuso) : null;

  return (
    <Card className="p-6 lg:col-span-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold">Saúde do servidor</h2>
          <p className="max-w-prose text-sm text-secondary-foreground">
            O computador da loja guarda uma cópia dos seus dados todo dia. Aqui você confere se está tudo em dia.
          </p>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${selo === 'online' ? 'bg-ok/15' : 'bg-secondary text-secondary-foreground'}`}>
          {selo === 'online' ? '● servidor online' : selo === 'offline' ? '○ servidor offline' : '◌ sem leitura recente'}
        </span>
      </div>

      {/* EDGE-R1-109: a releitura falhou — fica a última leitura conhecida, com a hora dela (não some nem finge que é de agora). */}
      {erro && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm" role="alert">
          <p className="min-w-0">
            <b>Não deu para atualizar a saúde do servidor agora.</b> {erro}
            {lidaTxt ? ` O que aparece é a leitura de ${lidaTxt} (${nomeDoFuso(fuso)}).` : ''}
          </p>
          <Button type="button" variant="outline" onClick={() => void carregar()}>Tentar de novo</Button>
        </div>
      )}

      <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-lg border border-border p-3">
          {/* A data é a da última cópia CONFIRMADA no disco (EDGE-R1-58) — o rótulo fica: o roteiro `como-faco` o procura. */}
          <dt className="text-xs uppercase tracking-wide text-secondary-foreground">Último backup</dt>
          <dd className="mt-1 font-semibold">
            {quandoTxt ?? (!b ? 'Nunca foi feito' : 'Nenhuma cópia no computador')}
          </dd>
          {quandoTxt && sit.mb ? (
            <p className="mt-1 text-xs text-secondary-foreground">Cópia de {espaco(sit.mb)}</p>
          ) : null}
          {quandoTxt && sit.integridade === 'conferida' && verificadaTxt ? (
            <p className="mt-1 text-xs text-secondary-foreground">Integridade conferida {verificadaTxt}</p>
          ) : quandoTxt && sit.integridade === 'sem_soma' ? (
            <p className="mt-1 text-xs text-secondary-foreground">Integridade ainda não conferida (cópia feita antes da conferência).</p>
          ) : null}
          {b && sit.motivo && sit.motivo !== 'velha' && sit.motivo !== 'nunca' && (
            <p className="mt-1 text-xs font-semibold">{FRASE_DO_MOTIVO[sit.motivo]}</p>
          )}
          {tentativaTxt ? <p className="mt-1 text-xs text-secondary-foreground">Última tentativa: {tentativaTxt}.</p> : null}
        </div>

        <div className="rounded-lg border border-border p-3">
          <dt className="text-xs uppercase tracking-wide text-secondary-foreground">Espaço livre no computador</dt>
          <dd className="mt-1 font-semibold">
            {discoMb === null ? 'Medição indisponível' : (espaco(discoMb) ?? '—')}
          </dd>
          {discoAcabando && <p className="mt-1 text-xs font-semibold">Está acabando o espaço.</p>}
        </div>

        <div className="rounded-lg border border-border p-3">
          <dt className="text-xs uppercase tracking-wide text-secondary-foreground">Tamanho dos seus dados</dt>
          <dd className="mt-1 font-semibold">{espaco(srv.bancoMb) ?? '—'}</dd>
        </div>
      </dl>
      {medidoTxt && <p className="mt-2 text-xs text-secondary-foreground">Medição de {medidoTxt} ({nomeDoFuso(fuso)}).</p>}

      {sit.semNoticia && (
        <div className="mt-4 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm" role="alert">
          <p className="font-semibold">{textoSemNoticia(sit, fuso, agoraMs, srv.fonte)}</p>
        </div>
      )}

      {backupAtrasado && (
        <div className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm" role="alert">
          <p className="font-semibold">O backup do seu servidor não está em dia.</p>
          <p className="mt-1 text-secondary-foreground">
            {FRASE_DO_MOTIVO[sit.motivo ?? 'nunca']}
            {sit.motivo !== 'velha' && quandoTxt ? ` A última cópia confirmada é de ${quandoTxt}.` : ''}{' '}
            Se o computador da loja der problema agora, você pode perder o que foi feito desde então — acione o suporte.
          </p>
        </div>
      )}

      {discoAcabando && (
        <div className="mt-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm" role="alert">
          <p className="font-semibold">Falta espaço no computador da loja ({espaco(discoMb)} livres).</p>
          <p className="mt-1 text-secondary-foreground">
            Sem espaço, o servidor para de gravar vendas e de fazer backup. Apague arquivos que não usa
            (fotos, vídeos, downloads) ou acione o suporte.
          </p>
        </div>
      )}

      {srv.precisaManutencao && (
        <p className="mt-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm font-medium" role="alert">
          O servidor precisa de manutenção — acione o suporte.
        </p>
      )}

      {/* EDGE-R1-114: o selo dizia "offline" e o cartão seguia "Está tudo em dia". */}
      {offline && !sit.semNoticia && (
        <p className="mt-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm font-medium" role="alert">
          O servidor da loja está offline agora: confira se o computador da loja está ligado e com internet.
        </p>
      )}

      {conclusao.tudoEmDia ? (
        <p className="mt-4 text-sm font-medium"><span className="text-ok" aria-hidden="true">✓</span> Está tudo em dia com o servidor da sua loja.</p>
      ) : !conclusao.atencao.length && conclusao.semMedicao.length ? (
        <p className="mt-4 text-sm font-medium" role="status">
          Não dá para confirmar que está tudo em dia — sem medição agora: {conclusao.semMedicao.join(', ')}.
        </p>
      ) : null}
    </Card>
  );
}

// Suporte: envia o log recente do servidor local para a distribuição (sob demanda),
// pra o técnico diagnosticar um problema. Só no edge.
function SuporteServidor() {
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState('');
  async function enviar() {
    setEnviando(true);
    setMsg('');
    try {
      const r: any = await api.edgeEnviarLogs();
      // EDGE-R1-67: o tamanho que SAIU, os arquivos só com o trecho mais recente e os que ficaram de fora.
      setMsg(textoDoEnvioDeLogs(r));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Erro ao enviar o log');
    } finally {
      setEnviando(false);
    }
  }
  return (
    <Card className="p-6 lg:col-span-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold">Suporte / diagnóstico</h2>
          <p className="max-w-prose text-sm text-secondary-foreground">
            Se pedirem, envie o <strong>log recente do servidor</strong> para a equipe do Regem
            diagnosticar um problema. Nenhum dado pessoal do cliente é enviado (é redigido).
          </p>
        </div>
        <Button type="button" variant="outline" onClick={enviar} disabled={enviando}>
          {enviando ? 'Enviando…' : 'Enviar logs pro suporte'}
        </Button>
      </div>
      {msg && <p className={AVISO} role="status">{msg}</p>}
    </Card>
  );
}

// Só aparece no app rodando NO edge (build com NEXT_PUBLIC_EDGE=1). Verifica na
// nuvem se há versão nova e, se houver, deixa o gestor INSTALAR (a tarefa SYSTEM
// do Windows faz a troca com backup + rollback). Na nuvem o card fica oculto.
// Estágios do atualizar.ps1 (update-status.json) → rótulo amigável.
const ESTAGIO_LABEL: Record<string, string> = {
  iniciando: 'Iniciando…',
  baixando: 'Baixando a atualização…',
  // O download parou (30 s sem dados): o atualizador reconecta e continua de onde estava (ERR-279).
  retomando: 'Download parado — retomando de onde parou…',
  conferindo: 'Conferindo integridade…',
  preparando: 'Montando a versão nova (a loja segue operando)…',
  backup: 'Fazendo backup…',
  trocando: 'Trocando a versão…',
  migrando: 'Atualizando o banco…',
  subindo: 'Reiniciando os serviços…',
  verificando: 'Conferindo se a versão nova subiu…',
  revertendo: 'Voltando a versão anterior…',
  ok: 'Concluído!',
  erro: 'Falhou',
};

// O campo do agendamento é o horário de parede DA LOJA (sem fuso): o servidor o lê no fuso cadastrado dela e a tela mostra o
// agendado nesse fuso, com o nome dele (EDGE-R3-07 — antes era o fuso do navegador).

type Bloqueio =
  | { tipo: 'operacao'; caixasAbertos: number; pedidosEmProducao: number; mensagem: string }
  // EDGE-R5-02: a consulta do caixa/pedidos falhou — não se sabe se a loja está operando (nunca "livre").
  | { tipo: 'nao_medida'; mensagem: string }
  // EDGE-R5-06: a confirmação leva a VERSÃO revertida; `agendarPara` = veio do "Agendar" (confirma agendando).
  | { tipo: 'revertida'; mensagem: string; versao: string | null; agendarPara?: string };

function AtualizacaoServidor({ aoLer, vez = 0 }: PropsDoCartao) {
  const [status, setStatus] = useState<any>(null);
  const [carregando, setCarregando] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  const [revertendo, setRevertendo] = useState(false);
  const [monitorando, setMonitorando] = useState(false);
  const [reconectando, setReconectando] = useState(false);
  const [msg, setMsg] = useState('');
  const [bloqueio, setBloqueio] = useState<Bloqueio | null>(null);
  const [agendarAberto, setAgendarAberto] = useState(false);
  const [horaAgenda, setHoraAgenda] = useState('');
  const [pedindo, setPedindo] = useState<'instalar' | 'reverter' | null>(null);
  // A tentativa que esta tela acompanha (EDGE-R2-10): o id e a hora do pedido, o progresso que a tela tinha ao pedir e se ela
  // já foi vista andando — só o progresso DELA encerra o acompanhamento. Antes, o `ok` da instalação ANTERIOR, ainda no
  // arquivo de progresso, encerrava a nova e liberava "Instalar agora". O ref leva o valor atual para o laço do acompanhamento.
  const [acomp, setAcompEstado] = useState<Acompanhamento>(ACOMPANHAR_A_QUE_RODA);
  const acompRef = useRef<Acompanhamento>(ACOMPANHAR_A_QUE_RODA);
  const setAcomp = useCallback((a: Acompanhamento) => {
    acompRef.current = a;
    setAcompEstado(a);
  }, []);
  /** O acompanhamento de um pedido feito agora por esta tela (ou do que outro pedido acabou de reservar — 409 com a tentativa). */
  const doPedido = (r: any, antes: any, tipo: 'instalar' | 'reverter'): Acompanhamento => ({
    tentativa: typeof r?.tentativa === 'string' ? r.tentativa : null,
    pedidoEm: r?.pedidoEm ?? null,
    antes: antes ? { fase: antes.fase ?? null, ts: antes.ts ?? null } : null,
    viuEmCurso: false,
    // A versão instalada ao pedir (EDGE-R2-10, rodada 4): se ela mudar, a troca aconteceu — mesmo sem a tela ver a fase do meio.
    versaoAntes: typeof status?.atual === 'string' ? status.atual : null,
    tipo,
  });
  /**
   * A espera da tentativa acompanhada (EDGE-R1-128, `servidor-acompanhamento.ts`): de quando conta a janela sem sinal (o pedido, ou
   * a volta da conexão), se a conexão caiu no meio (o desfecho pode ter passado sem a tela ver) e se a resposta do PRÓPRIO pedido se
   * perdeu.
   */
  const esperaRef = useRef<EsperaDaTentativa>(novaEspera(0));
  /** O pedido desta tela ficou sem resposta (EDGE-R1-128): a espera que começa leva a incerteza. */
  const semRespostaRef = useRef(false);
  /** EDGE-R1-105: a última leitura do estado que deu certo (a tela a conserva quando a seguinte falha) e o motivo da falha. */
  const [lidoEm, setLidoEm] = useState<number | null>(null);
  const [erroDaLeitura, setErroDaLeitura] = useState('');
  /** 409 porque outra instalação/reversão acabou de ser pedida (EDGE-R4-03): acompanha ESSA tentativa, não a anterior. */
  const acompanharAOutra = (d: any, antes: any) => {
    setAcomp(d?.tentativa ? doPedido(d, antes, d?.tipo === 'reverter' ? 'reverter' : 'instalar') : ACOMPANHAR_A_QUE_RODA);
    setMonitorando(true);
  };
  const fuso = fusoDaTela(status?.fuso);
  const aoLerRef = useRef(aoLer);
  aoLerRef.current = aoLer;

  // EDGE-R1-62: só a leitura mais nova pinta o cartão (V64) — a consulta de "em andamento" que volta DEPOIS da de "concluído"
  // não leva a tela de volta; o erro de uma antiga também não. A que pintou vai ao resumo do topo (EDGE-R1-63).
  const carregar = useRef(
    leituraDoCartao(
      () => api.edgeAtualizacaoStatus(),
      (s: any) => {
        setStatus(s);
        setReconectando(false);
        setLidoEm(Date.now());
        setErroDaLeitura('');
        aoLerRef.current?.({ ok: true, valor: s });
      },
      (e) => {
        // API fora do ar (serviços reiniciando durante a instalação) — reconecta. Fora do acompanhamento, a falha aparece com a
        // última leitura conhecida (EDGE-R1-105: o 503 do banco que não leu nunca vira "nada agendado").
        setReconectando(true);
        setErroDaLeitura(e instanceof Error ? e.message : '');
        aoLerRef.current?.({ ok: false });
      },
    ),
  ).current;
  /** Depois de um comando: a leitura que saiu antes dele não pinta mais nada; a próxima é a que vale (EDGE-R1-62). */
  const depoisDoComando = () => carregar.invalidar();
  useEffect(() => {
    void carregar();
  }, [carregar, vez]);

  // Uma instalação/reversão já em curso (outra aba, agendamento): acompanha também.
  useEffect(() => {
    const f = status?.progresso?.fase;
    if ((f === 'baixando' || f === 'instalando') && !monitorando) {
      setAcomp(ACOMPANHAR_A_QUE_RODA);
      setMonitorando(true);
    }
  }, [status?.progresso?.fase, monitorando, setAcomp]);

  // Enquanto instala/reverte: acompanha o progresso DESTA tentativa (e reconecta no reinício).
  useEffect(() => {
    if (!monitorando) return;
    esperaRef.current = novaEspera(Date.now(), semRespostaRef.current);
    semRespostaRef.current = false;
    const id = setInterval(async () => {
      const r = await carregar({ seLivre: true });
      if (r.tipo === 'descartada') return; // outra leitura (mais nova) é a que vale (EDGE-R1-62)
      // O passo (`passoDaEspera`): a falha só anota a queda (reconectando — o desfecho pode passar sem a tela ver); a 1ª leitura
      // depois dela reabre a janela dos 90 s (EDGE-R1-128: a reconsulta depois da reconexão); a versão instalada (mudou = a troca
      // aconteceu — EDGE-R2-10, rodada 4) e o progresso DESTA tentativa decidem. Nenhum sinal conclusivo em 90 s: não fica
      // esperando para sempre com os botões desligados (ERR-322) — com a conexão caída ou a resposta perdida, "não deu para
      // confirmar", nunca "não começou".
      const p = passoDaEspera(r, acompRef.current, esperaRef.current, Date.now());
      if (p.tipo === 'segue') {
        esperaRef.current = p.espera;
        // A transição nova (EDGE-R2-10): vista andando, o desfecho dela passa a valer.
        if (p.viuEmCurso && !acompRef.current.viuEmCurso) setAcomp({ ...acompRef.current, viuEmCurso: true });
        return;
      }
      setMonitorando(false);
      setMsg(p.mensagem);
    }, 2500);
    return () => clearInterval(id);
  }, [monitorando, carregar, setAcomp]);

  /** EDGE-R1-128: a resposta do pedido se perdeu — não se sabe se ele foi aceito: acompanha a tentativa e reconcilia antes de oferecer de novo. */
  const acompanharSemResposta = (antes: any, tipo: 'instalar' | 'reverter') => {
    depoisDoComando();
    setBloqueio(null);
    setAcomp(doPedido(null, antes, tipo)); // sem o id nem a hora: a versão de antes, a leitura de antes e a transição nova decidem
    semRespostaRef.current = true;
    setMsg(textoDoPedidoSemResposta(tipo));
    setMonitorando(true);
  };
  /** EDGE-R1-128: a resposta de agendar/cancelar/verificar se perdeu — relê o estado guardado no servidor (que diz o que valeu). */
  const reconciliarSemResposta = async (oQue: string) => {
    depoisDoComando();
    setMsg(`A resposta do servidor não chegou: confira abaixo se ${oQue} — o que aparece é o estado guardado no servidor agora.`);
    await carregar();
  };

  async function verificar() {
    setMsg('');
    setBloqueio(null);
    setCarregando(true);
    try {
      const r: any = await api.edgeVerificarAtualizacao();
      depoisDoComando();
      const lido = await carregar();
      // EDGE-R1-126: a verificação que falhou não muda a oferta guardada — vale a última completa, com a data dela.
      const st: any = lido.tipo === 'lida' ? lido.valor : status;
      if (r.ok === false) setMsg(textoDaVerificacaoFalha(r.erro, st?.verificadoEm, fusoDaTela(st?.fuso)));
      else if (!r.disponivel) setMsg('Você já está com a versão mais recente liberada para esta loja.');
    } catch (e) {
      if (pedidoSemResposta(e)) await reconciliarSemResposta('a verificação mudou a versão disponível');
      else setMsg(handleApiError(e, 'Erro ao verificar'));
    } finally {
      setCarregando(false);
    }
  }

  // `forcar` = "mesmo assim" (loja em operação ou versão revertida): já veio de um aviso, não pergunta de novo.
  // `versaoConfirmada` = a versão revertida que o gestor confirmou (EDGE-R5-06).
  async function instalar(forcar: boolean, versaoConfirmada?: string | null) {
    setPedindo(null);
    setAplicando(true);
    setMsg('');
    const antes = status?.progresso ?? null; // a leitura que a tela tinha ao pedir (EDGE-R2-10)
    try {
      const r: any = versaoConfirmada
        ? await api.edgeAplicarAtualizacaoConfirmando({ forcar, versaoConfirmada })
        : await api.edgeAplicarAtualizacao({ forcar });
      depoisDoComando();
      setBloqueio(null);
      setAcomp(doPedido(r, antes, 'instalar')); // servidor antigo, sem o id nem a hora: a leitura de antes e a transição nova decidem
      setMonitorando(true); // acompanha a barra de progresso + reconexão
    } catch (e) {
      const d: any = e instanceof ApiError ? e.details : null;
      if (pedidoSemResposta(e)) {
        // EDGE-R1-128: o servidor pode ter aceitado e começado — nunca "Erro ao iniciar" com "Instalar agora" de volta.
        acompanharSemResposta(antes, 'instalar');
      } else if (d?.emOperacao) {
        setBloqueio({ tipo: 'operacao', ...d.emOperacao, mensagem: handleApiError(e) });
      } else if (d?.operacaoNaoMedida) {
        setBloqueio({ tipo: 'nao_medida', mensagem: handleApiError(e) });
      } else if (d?.revertida) {
        setBloqueio({ tipo: 'revertida', mensagem: handleApiError(e), versao: typeof d.versao === 'string' ? d.versao : null });
      } else if (d?.emCurso) {
        setMsg(handleApiError(e));
        acompanharAOutra(d, antes); // a que já está rodando, ou a que acabou de ser pedida (EDGE-R4-03)
      } else {
        setMsg(handleApiError(e, 'Erro ao iniciar'));
      }
    } finally {
      setAplicando(false);
    }
  }

  async function agendar(versaoConfirmada?: string | null) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(horaAgenda)) return setMsg('Escolha data e hora.');
    try {
      // O horário de parede da LOJA (sem fuso): o servidor o lê no fuso cadastrado dela (EDGE-R3-07).
      const r: any = versaoConfirmada
        ? await api.edgeAplicarAtualizacaoConfirmando({ agendarPara: horaAgenda, versaoConfirmada })
        : await api.edgeAplicarAtualizacao({ agendarPara: horaAgenda });
      depoisDoComando();
      setAgendarAberto(false);
      setBloqueio(null);
      const f = fusoDaTela(r?.fuso ?? status?.fuso);
      setMsg(
        `Instalação agendada para ${r?.agendadaPara ? horaNaLoja(r.agendadaPara, f) : horaAgenda.replace('T', ' ')} (${nomeDoFuso(f)}). Ela só começa com a loja parada (sem caixa aberto nem pedido em produção).`,
      );
      await carregar();
    } catch (e) {
      const d: any = e instanceof ApiError ? e.details : null;
      // EDGE-R5-06: a versão revertida pede a confirmação dela também para agendar (a mesma do "Instalar agora").
      if (pedidoSemResposta(e)) {
        await reconciliarSemResposta('o agendamento ficou'); // EDGE-R1-128
      } else if (d?.revertida && !d?.versaoMudou) {
        setBloqueio({ tipo: 'revertida', mensagem: handleApiError(e), versao: typeof d.versao === 'string' ? d.versao : null, agendarPara: horaAgenda });
      } else {
        setMsg(handleApiError(e, 'Não consegui agendar.'));
        if (d?.versaoMudou) await carregar();
      }
    }
  }

  async function cancelarAgenda() {
    try {
      await api.edgeAplicarAtualizacao({ agendarPara: null });
      depoisDoComando();
      setMsg('Agendamento cancelado.');
      await carregar();
    } catch (e) {
      if (pedidoSemResposta(e)) await reconciliarSemResposta('o agendamento saiu'); // EDGE-R1-128
      else setMsg(handleApiError(e, 'Não consegui cancelar o agendamento.'));
    }
  }

  async function reverter() {
    setPedindo(null);
    setRevertendo(true);
    setMsg('');
    const antes = status?.progresso ?? null;
    try {
      const r: any = await api.edgeReverterAtualizacao();
      depoisDoComando();
      setAcomp(doPedido(r, antes, 'reverter'));
      setMonitorando(true); // o reverter grava o mesmo progresso; a tela reconecta sozinha
    } catch (e) {
      if (pedidoSemResposta(e)) return acompanharSemResposta(antes, 'reverter'); // EDGE-R1-128 (o `finally` roda)
      setMsg(handleApiError(e, 'Erro ao reverter'));
      const d: any = e instanceof ApiError ? e.details : null;
      if (d?.emCurso) acompanharAOutra(d, antes); // outra instalação/reversão rodando ou recém-pedida (EDGE-R4-03)
    } finally {
      setRevertendo(false);
    }
  }

  const progresso = status?.progresso;
  // Barra só com o atualizador dando sinal; botões travados também na espera logo depois do clique (o clique
  // duplo encerrava a instalação que acabava de começar — ERR-052). Parada (`interrompida`) não trava (ERR-322).
  // O progresso que conta é o DESTA tentativa: o resultado da anterior não libera os botões nem mostra a barra cheia.
  const sitAtual = monitorando ? situacaoDaTentativa(progresso, acomp, status?.atual) : null;
  const avisoAgenda = avisoDoAgendamento(status); // a versão agendada saiu do canal (EDGE-R4-07)
  const emAndamento = sitAtual === 'em_curso' && (progresso?.fase === 'baixando' || progresso?.fase === 'instalando');
  const ocupado = monitorando && sitAtual !== 'ok' && sitAtual !== 'erro';

  return (
    <Card className="p-6 lg:col-span-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold">Atualização do servidor</h2>
          <p className="text-sm text-secondary-foreground">
            Versão instalada: <strong className="font-mono">{status?.atual ?? '—'}</strong>
            {status?.disponivel && status?.ultima ? (
              <>
                {' '}· nova disponível:{' '}
                <strong className="font-mono">{status.ultima}</strong>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={verificar} disabled={carregando || ocupado}>
            {carregando ? 'Verificando…' : 'Verificar atualização'}
          </Button>
          {status?.disponivel && (
            <>
              <Button type="button" onClick={() => setPedindo('instalar')} disabled={aplicando || ocupado}>
                {aplicando ? 'Iniciando…' : 'Instalar agora'}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  // O valor inicial: hoje às 23h30 NO FUSO DA LOJA (ou amanhã, se já passou lá) — a hora fora do 1º render (V35).
                  if (!agendarAberto && !horaAgenda) setHoraAgenda(proximoHorarioNaLoja(Date.now(), fuso, 23, 30));
                  setAgendarAberto((v) => !v);
                }}
                aria-expanded={agendarAberto}
                disabled={ocupado}
              >
                Agendar
              </Button>
            </>
          )}
          <Button type="button" variant="outline" onClick={() => setPedindo('reverter')} disabled={revertendo || ocupado}>
            {revertendo ? 'Revertendo…' : 'Reverter atualização'}
          </Button>
        </div>
      </div>
      <p className="mt-2 text-xs text-secondary-foreground">
        <strong>Reverter atualização</strong> volta o servidor à versão anterior à última atualização (código, app e dependências; o banco é mantido). Use só se algo passou a dar problema depois de atualizar.
      </p>

      {/* EDGE-R1-105: a leitura do estado falhou (fora do acompanhamento — lá é o "reconectando"): "não li" nunca vira "nada
          agendado, versão não recolhida"; fica a última leitura conhecida, com a hora dela. */}
      {reconectando && !ocupado && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm" role="alert">
          <p className="min-w-0">{textoDaLeituraDaAtualizacaoFalha(erroDaLeitura, lidoEm, fuso)}</p>
          <Button type="button" variant="outline" onClick={() => void carregar()}>Tentar de novo</Button>
        </div>
      )}

      {status?.versaoAtualRecolhida && (
        <div className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <p className="font-semibold">A versão instalada ({status.atual}) foi recolhida pela distribuição.</p>
          <p className="mt-1 text-secondary-foreground">
            {status?.disponivel
              ? 'Instale a versão nova assim que possível.'
              : 'Se algo não estiver funcionando, use "Reverter atualização" e fale com o suporte.'}
          </p>
        </div>
      )}

      {status?.agendadaPara && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/40 p-3 text-sm">
          <span>
            Instalação{status?.agendadaVersao ? <> da versão <strong className="font-mono">{status.agendadaVersao}</strong></> : null} agendada para <strong className="font-mono">{horaNaLoja(status.agendadaPara, fuso)}</strong> ({nomeDoFuso(fuso)}) — começa só com a loja parada.
          </span>
          <Button type="button" variant="outline" onClick={cancelarAgenda}>
            Cancelar agendamento
          </Button>
          {avisoAgenda && (
            <p className="w-full text-sm font-semibold text-destructive" role="alert">
              {avisoAgenda}
            </p>
          )}
        </div>
      )}

      {agendarAberto && status?.disponivel && (
        <div className="mt-3 flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
          <div className="w-full max-w-xs">
            <Label htmlFor="hora-agenda">Instalar em ({nomeDoFuso(fuso)})</Label>
            <Input
              id="hora-agenda"
              type="datetime-local"
              value={horaAgenda}
              onChange={(e) => setHoraAgenda(e.target.value)}
              aria-describedby="hora-agenda-fuso"
            />
          </div>
          <Button type="button" onClick={() => void agendar()}>Confirmar agendamento</Button>
          <p id="hora-agenda-fuso" className="w-full text-xs text-secondary-foreground">
            O horário é o da loja ({fuso}), qualquer que seja o relógio deste computador. No horário, a instalação espera não haver caixa aberto nem pedido em produção (por até 12 h).
          </p>
        </div>
      )}

      {bloqueio && (
        <div className="mt-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm" role="alert">
          <p className="font-semibold">{bloqueio.mensagem}</p>
          {bloqueio.tipo === 'operacao' && (
            <p className="mt-1 text-secondary-foreground">
              Agora: {bloqueio.caixasAbertos} caixa(s) aberto(s) e {bloqueio.pedidosEmProducao} pedido(s) em produção.
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {bloqueio.tipo === 'nao_medida' && (
              <Button type="button" variant="outline" onClick={() => void instalar(false)} disabled={aplicando}>
                Consultar de novo
              </Button>
            )}
            {(bloqueio.tipo === 'operacao' || bloqueio.tipo === 'nao_medida') && (
              <Button type="button" variant="outline" onClick={() => { setBloqueio(null); setAgendarAberto(true); }}>
                Agendar para depois do fechamento
              </Button>
            )}
            {bloqueio.tipo === 'revertida' && bloqueio.agendarPara ? (
              <Button type="button" variant="outline" onClick={() => void agendar(bloqueio.versao)}>
                Agendar mesmo assim
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                onClick={() => instalar(true, bloqueio.tipo === 'revertida' ? bloqueio.versao : null)}
                disabled={aplicando}
              >
                {bloqueio.tipo === 'revertida' ? 'Instalar de novo mesmo assim' : 'Instalar agora mesmo assim'}
              </Button>
            )}
          </div>
        </div>
      )}

      {status?.disponivel && status?.notas && !emAndamento && (
        <div className="mt-3 rounded-lg border border-border bg-secondary/40 p-3 text-sm">
          <p className="mb-1 text-xs font-bold uppercase text-secondary-foreground">O que muda</p>
          <p className="whitespace-pre-line text-secondary-foreground">{status.notas}</p>
        </div>
      )}

      {/* Barra de progresso durante a instalação/reversão (com reconexão no reinício) */}
      {emAndamento && (
        <div className="mt-4" aria-live="polite">
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-medium">
              {ESTAGIO_LABEL[progresso.estagio] ?? progresso.estagio}
              {reconectando && ' · reconectando…'}
            </span>
            <span className="font-mono text-secondary-foreground">{progresso.pct}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-2 rounded-full bg-primary transition-all duration-500 motion-reduce:transition-none"
              style={{ width: `${Math.min(100, Math.max(0, progresso.pct))}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-secondary-foreground">
            Os serviços (KDS, PDV, ponto) reiniciam por 1–2 minutos só na troca. Não feche esta tela — ela reconecta sozinha ao terminar.
          </p>
        </div>
      )}
      {ocupado && !emAndamento && (
        <p className="mt-4 flex items-center gap-2 text-sm text-secondary-foreground" aria-live="polite">
          <span className="h-2 w-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" aria-hidden /> Começando…
        </p>
      )}

      {/* Parou sem terminar (PC desligado, processo encerrado): a API manda `interrompida` e a tela
          libera os botões — antes mostrava "Iniciando… 2%" para sempre (ERR-322). */}
      {progresso?.fase === 'interrompida' && !monitorando && (
        <div className="mt-4 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm" role="status">
          <p className="font-semibold">A última tentativa de atualização parou sem terminar.</p>
          <p className="mt-1 text-secondary-foreground">
            Ela ficou em “{ESTAGIO_LABEL[progresso.estagio] ?? progresso.estagio}”
            {progresso.ts ? ` (${horaNaLoja(progresso.ts, fuso)})` : ''}. Você pode instalar de novo.
          </p>
          {/* EDGE-R5-07: o carimbo está à frente do relógio (o relógio foi acertado depois) e o Agendador diz que parou. */}
          {progresso.relogioAdiantado && (
            <p className="mt-1 text-xs text-secondary-foreground">
              O horário desse registro está à frente do relógio do servidor (o relógio foi acertado depois), e o atualizador não está rodando.
            </p>
          )}
        </div>
      )}

      {/* Falhou: mostra o erro e o que o script fez (voltou sozinho ou não) */}
      {progresso?.fase === 'erro' && !monitorando && (
        <div className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <p className="font-semibold">A última atualização falhou.</p>
          <p className="mt-1 text-secondary-foreground">{progresso.erro || 'Erro desconhecido.'}</p>
          {progresso.acaoFinal && <p className="mt-1 text-xs text-secondary-foreground">{progresso.acaoFinal}</p>}
          <p className="mt-1 text-xs text-secondary-foreground">A distribuição do Regem já foi avisada do erro.</p>
        </div>
      )}

      {msg && <p className={AVISO} role="status">{msg}</p>}
      {pedindo === 'instalar' && (
        <Dialogo alerta titulo="Instalar a atualização agora?" aoFechar={() => setPedindo(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setPedindo(null)}>Cancelar</Button>
              <Button type="button" onClick={() => void instalar(false)}>Instalar agora</Button>
            </>
          }>
          <p className="text-sm">
            Os serviços do servidor reiniciam por 1–2 minutos (KDS, PDV e ponto ficam indisponíveis nesse intervalo). A versão nova é montada
            antes, com a loja operando; se algo falhar, a anterior volta sozinha.
          </p>
        </Dialogo>
      )}
      {pedindo === 'reverter' && (
        <Dialogo alerta titulo="Reverter para a versão anterior?" aoFechar={() => setPedindo(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setPedindo(null)}>Cancelar</Button>
              <Button type="button" variant="destructive" onClick={() => void reverter()}>Reverter</Button>
            </>
          }>
          <div className="space-y-2 text-sm">
            <p>
              Isto desfaz a ÚLTIMA atualização e volta o servidor à versão que estava antes dela (código, app e dependências; o banco é
              mantido). Os serviços reiniciam por 1–2 minutos.
            </p>
            <p><b>Só confirme se algo passou a dar problema DEPOIS da última atualização.</b></p>
          </div>
        </Dialogo>
      )}
    </Card>
  );
}

// Botão do instalador (.exe) — SEMPRE visível. Ao clicar, o backend confere a URL
// padrão (EDGE_INSTALLER_URL) via HEAD (sem CORS): se existe, baixa; senão, avisa
// para contatar o distribuidor.
function BotaoInstalador() {
  const [buscando, setBuscando] = useState(false);
  const [aviso, setAviso] = useState('');
  async function baixar() {
    setBuscando(true);
    setAviso('');
    try {
      const r: any = await api.edgeInstalador();
      if (r?.disponivel && r?.url) {
        window.location.href = r.url; // inicia o download
      } else {
        setAviso('Sem arquivo de instalação disponível no momento. Contate o distribuidor do Regem.');
      }
    } catch {
      setAviso('Não consegui verificar o instalador agora. Tente de novo em instantes.');
    } finally {
      setBuscando(false);
    }
  }
  return (
    <div className="mt-5">
      <Button className="h-11 px-5" onClick={baixar} disabled={buscando}>
        {buscando ? 'Procurando…' : '⬇ Baixar o instalador (Windows)'}
      </Button>
      {aviso && (
        <p className="mt-2 rounded-lg border border-dashed border-border px-4 py-3 text-sm text-secondary-foreground">
          {aviso}
        </p>
      )}
    </div>
  );
}

// F9 (C) — Self-service do C&O: o presidente cadastra o APP AUTENTICADOR (2º fator do
// anti-clone) e vê o estado do próprio servidor. Feito na NUVEM (app.dmsregem): a
// ativação/segredo TOTP moram só na nuvem — por isso este card NÃO aparece no edge.
// O presidente não liga/desliga a trava (isso é da distribuição); só enrola o app.
function AutenticadorAntiClone() {
  const [presidente, setPresidente] = useState(false);
  const [srv, setSrv] = useState<any>(null);
  const [carregando, setCarregando] = useState(true);
  const [qr, setQr] = useState('');
  const [secret, setSecret] = useState('');
  const [codigo, setCodigo] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  // EDGE-R1-68: a consulta FALHOU ("não li") — antes virava "Instale o servidor local primeiro" e escondia os controles.
  const [erro, setErro] = useState('');
  // Lateral da frente J (EDGE-R1-109 neste cartão): a hora da leitura e o instante ATUAL, renovado a cada volta do relógio — o
  // selo seguia `srv.online` da única leitura e, com a página aberta, dizia "● servidor online" horas depois de o servidor cair.
  const [lidoEm, setLidoEm] = useState(0);
  const [agora, setAgora] = useState(0);
  const jaLeu = useRef(false);
  const lerSrv = useRef(soAMaisNova()).current;

  const carregar = useCallback(async () => {
    await lerSrv(
      () => api.meuServidor(),
      (s: any) => {
        const em = Date.now();
        jaLeu.current = true;
        setSrv(s);
        setErro('');
        setLidoEm(em);
        setAgora(em);
      },
      (e) => {
        setAgora(Date.now());
        // A releitura que falha NÃO apaga a última leitura conhecida (o selo passa a "sem leitura recente" quando ela envelhece);
        // a PRIMEIRA que falha continua "não li", com "Tentar de novo" (EDGE-R1-68).
        if (jaLeu.current) return;
        setSrv(null);
        setErro(e instanceof Error ? e.message : 'Erro ao consultar o servidor');
      },
      () => setCarregando(false),
    );
  }, [lerSrv]);
  useEffect(() => {
    setPresidente(getCategoria() === 'presidente');
    carregar();
  }, [carregar]);
  // Relê de minuto em minuto com a aba visível; oculta, para; ao voltar, lê na hora (V102) — o mesmo relógio do cartão da saúde.
  // Só para o presidente (o cartão não aparece para os outros perfis, e a rota é só dele).
  useEffect(() => {
    if (!presidente) return;
    return lerComAbaVisivel(() => {
      setAgora(Date.now());
      void carregar();
    }, INTERVALO_DA_SAUDE_MS);
  }, [presidente, carregar]);
  const tentarDeNovo = () => {
    setCarregando(true);
    void carregar();
  };
  const estado = estadoDoAutenticador(carregando, erro, srv);
  // O selo pela MESMA regra do cartão da saúde (V74): online só com a leitura recente (até `LEITURA_DA_SAUDE_VALE_MS`), offline
  // quando o servidor disse, e "sem leitura recente" quando a última leitura envelheceu ou a releitura falha.
  const selo = seloDoServidor(verificacoesDaSaude(srv, Math.max(agora, lidoEm), lidoEm));

  async function iniciar() {
    setBusy(true); setMsg('');
    try {
      const r: any = await api.meuTotpIniciar();
      setSecret(r.secret ?? '');
      setQr(await QRCode.toDataURL(r.otpauthUri, { width: 200, margin: 1 }));
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Erro ao gerar o QR'); }
    finally { setBusy(false); }
  }
  async function confirmar() {
    if (codigo.trim().length !== 6) { setMsg('Digite o código de 6 dígitos do app.'); return; }
    setBusy(true); setMsg('');
    try {
      await api.meuTotpConfirmar(codigo.trim());
      setQr(''); setSecret(''); setCodigo('');
      setMsg('App autenticador cadastrado ✅ — a partir de agora, mover o servidor pede o código do app.');
      await carregar();
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Código inválido'); }
    finally { setBusy(false); }
  }

  if (!presidente) return null; // só o C&O

  return (
    <Card className="p-6 lg:col-span-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold">App autenticador (anti-clone)</h2>
          <p className="max-w-prose text-sm text-secondary-foreground">
            Cadastre um <strong>app autenticador</strong> (Google Authenticator, Authy…) como 2º fator.
            Assim, se precisar mover o servidor para outro computador, você libera pelo <strong>código do app</strong>,
            sem depender de e-mail nem da distribuição. Ligar/desligar a trava continua com a distribuição.
          </p>
        </div>
        {!carregando && srv?.instalado && (
          <div className="flex flex-none flex-col items-end gap-1 text-xs text-secondary-foreground">
            <span className={`rounded-full px-2 py-0.5 font-medium ${selo === 'online' ? 'bg-ok/15 text-foreground' : 'bg-secondary'}`}>
              {selo === 'online' ? '● servidor online' : selo === 'offline' ? '○ servidor offline' : '◌ sem leitura recente'}
            </span>
            {srv.versao && <span className="font-mono">v{srv.versao}</span>}
            <span>Trava: {srv.travaAtiva ? `ligada (${srv.metodo === 'totp' ? 'app' : 'e-mail'})` : 'desligada'}</span>
            {srv.temTotp && <span><span className="text-ok" aria-hidden="true">✓</span> app já cadastrado</span>}
          </div>
        )}
      </div>

      {estado === 'carregando' ? (
        <p className="mt-3 text-sm text-secondary-foreground">Carregando…</p>
      ) : estado === 'nao_li' ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm" role="alert">
          <p className="min-w-0"><b>Não deu para ver o servidor da loja agora.</b> {erro}</p>
          <Button type="button" variant="outline" onClick={tentarDeNovo}>Tentar de novo</Button>
        </div>
      ) : estado === 'sem_servidor' ? (
        <p className="mt-3 rounded-lg border border-dashed border-border px-4 py-3 text-sm text-secondary-foreground">
          Instale o servidor local primeiro (abaixo). Depois volte aqui para cadastrar o app autenticador.
        </p>
      ) : (
        <div className="mt-4 rounded-lg border border-dashed border-border p-4">
          {srv.temTotp && !qr && (
            <p className="mb-2 text-xs font-medium">App já configurado. Para trocar de aparelho, gere um novo QR.</p>
          )}
          {!qr ? (
            <Button type="button" variant="outline" onClick={iniciar} disabled={busy}>
              {busy ? 'Gerando…' : srv.temTotp ? 'Gerar novo QR' : 'Cadastrar app (gerar QR)'}
            </Button>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-secondary-foreground">Escaneie no app autenticador (ou digite a chave manualmente):</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt="QR do app autenticador" className="rounded border border-border" width={200} height={200} />
              <p className="break-all font-mono text-xs text-secondary-foreground">{secret}</p>
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <Label htmlFor="servidor-codigo" className="text-xs">Código do app</Label>
                  <Input id="servidor-codigo" inputMode="numeric" maxLength={6} value={codigo}
                    onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))}
                    placeholder="000000" className="w-28 font-mono" />
                </div>
                <Button type="button" onClick={confirmar} disabled={busy}>{busy ? 'Confirmando…' : 'Confirmar'}</Button>
              </div>
            </div>
          )}
          {msg && <p className={AVISO} role="status">{msg}</p>}
        </div>
      )}
    </Card>
  );
}

const PASSOS = [
  {
    t: 'Baixe e execute o instalador',
    d: 'Se o Windows avisar "protegeu o computador", clique em Mais informações → Executar assim mesmo.',
  },
  {
    t: 'Aceite o aviso de administrador',
    d: 'É preciso para instalar o servidor e o banco de dados no computador.',
  },
  {
    t: 'Entre com sua conta do Regem',
    d: 'O mesmo e-mail e senha que você usa no app. Pronto — ele configura e ativa tudo sozinho.',
  },
];

const NO_EDGE = process.env.NEXT_PUBLIC_EDGE === '1';
// EDGE-R1-114: três situações — a verificação sem medição não entra em "Em dia" (V153).
const SITUACOES: Situacao<Verificacao>[] = [
  { rotulo: 'Pede atenção', filtro: (v) => estadoDaVerificacao(v) === 'atencao', tom: 'aviso' },
  { rotulo: 'Sem medição', filtro: (v) => estadoDaVerificacao(v) === 'sem_medicao' },
  { rotulo: 'Em dia', filtro: (v) => estadoDaVerificacao(v) === 'em_dia' },
];

// O que o resumo do topo confere: as MESMAS leituras dos cartões (EDGE-R1-63). A atualização e a restauração mandam aqui cada
// leitura que pintou o cartão (`relatar`) — antes o topo lia uma vez ao abrir e o cartão seguia lendo: com a restauração
// falhando no intervalo seguinte, o cartão mostrava a falha, o topo continuava "5 de 5" e "Pede atenção" escondia o cartão.
// A saúde também: o cartão relata a leitura dele (no servidor da loja, a API local — EDGE-R1-60); o topo não lê nada por conta
// própria. A leitura que FALHOU entra em `naoLidas` (V37: "não li" ≠ "não há" — EDGE-R2-15).
function useVerificacoes(): {
  resumo: ResumoDoServidor | null;
  tentarDeNovo: () => void;
  relatar: (chave: ChaveDaLeitura, l: LeituraDoCartao) => void;
  vez: number;
} {
  const [leituras, setLeituras] = useState<LeiturasDoServidor>({});
  const [presidente, setPresidente] = useState<boolean | null>(null);
  const [vez, setVez] = useState(0);
  useEffect(() => {
    setPresidente(getCategoria() === 'presidente');
  }, []);
  const relatar = useCallback((chave: ChaveDaLeitura, l: LeituraDoCartao) => setLeituras((a) => ({ ...a, [chave]: l })), []);
  const resumo = presidente === null ? null : resumoDasLeituras(leituras, leiturasDoResumo(NO_EDGE, presidente));
  return {
    resumo,
    relatar,
    vez,
    tentarDeNovo: () => {
      setLeituras({});
      setVez((n) => n + 1);
    },
  };
}

export default function ServidorPage() {
  const router = useRouter();
  const [sit, setSit] = useState(-1);
  useEffect(() => {
    if (!getToken()) router.replace('/entrar');
  }, [router]);
  const { resumo, tentarDeNovo, relatar, vez } = useVerificacoes();

  // Com uma ficha ligada, ficam à vista só os cartões que têm verificação naquela situação. O cartão
  // é escondido, não desmontado: a atualização em andamento continua sendo acompanhada.
  const base = resumo?.lista ?? [];
  const noFiltro = sit < 0 ? null : new Set(base.filter(SITUACOES[sit].filtro).map((v) => v.cartao));
  const cartao = (id: Verificacao['cartao'] | 'outros') => (noFiltro === null || (id !== 'outros' && noFiltro.has(id)) ? 'contents' : 'hidden');

  return (
    <Shell eyebrow="Configurações" title="Servidor local">
      <section className="mb-4 space-y-3" aria-labelledby="servidor-titulo">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id="servidor-titulo" tabIndex={-1} className="w-full font-display text-xl font-bold outline-none">Servidor da loja</h2>
          <p className="text-sm text-secondary-foreground" role="status" aria-live="polite">
            {textoDoResumo(resumo)}
          </p>
          {resumo && resumo.naoLidas.length > 0 && (
            <Button type="button" variant="outline" onClick={tentarDeNovo}>Tentar de novo</Button>
          )}
        </div>
        {base.length > 0 && <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />}
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Saúde do servidor (backup/disco) — vale na nuvem e no edge; some se não há servidor. */}
        <div className={cartao('saude')}><SaudeServidor aoLer={(l) => relatar('saude', l)} vez={vez} /></div>
        {/* Endereço na rede (conexão PC ↔ servidor): o IP para emergência e o MAC para fixar no roteador. */}
        <div className={cartao('saude')}><EnderecoNaRede /></div>
        {NO_EDGE && <div className={cartao('atualizacao')}><AtualizacaoServidor aoLer={(l) => relatar('atualizacao', l)} vez={vez} /></div>}
        {NO_EDGE && <div className={cartao('restaurar')}><RestaurarServidor aoLer={(l) => relatar('restauracao', l)} vez={vez} /></div>}
        {NO_EDGE && <div className={cartao('outros')}><SuporteServidor /></div>}
        {/* App autenticador (anti-clone) — só na NUVEM (app.dmsregem): ativação/segredo moram lá. */}
        {!NO_EDGE && <div className={cartao('outros')}><AutenticadorAntiClone /></div>}
        <div className={cartao('outros')}>
        <Card className="p-6 lg:col-span-2">
          <h2 className="font-display text-xl font-bold">Instale o Regem na sua loja</h2>
          <p className="mt-2 max-w-prose text-sm text-secondary-foreground">
            O servidor local deixa o <strong>KDS, o PDV e o ponto</strong> funcionando na sua rede
            <strong> mesmo sem internet</strong> — os pedidos sobem para a nuvem quando reconecta. É opcional,
            mas recomendado para o dia a dia da operação.
          </p>

          <BotaoInstalador />

          <ol className="mt-6 flex flex-col gap-4">
            {PASSOS.map((p, i) => (
              <li key={p.t} className="flex gap-3">
                <span className="grid h-7 w-7 flex-none place-items-center rounded-full bg-primary/15 font-mono text-sm font-bold">
                  {i + 1}
                </span>
                <div>
                  <p className="font-semibold">{p.t}</p>
                  <p className="text-sm text-secondary-foreground">{p.d}</p>
                </div>
              </li>
            ))}
          </ol>

          <p className="mt-6 text-xs text-secondary-foreground">
            Ao final, o instalador mostra o <strong>endereço do servidor</strong> (ex.: <code>https://regem.local:3001</code>).
            Aponte os aparelhos da loja para esse endereço.
          </p>
        </Card>

        <Card className="h-fit p-6">
          <h3 className="font-display text-base font-bold">Antes de começar</h3>
          <ul className="mt-3 flex flex-col gap-2 text-sm text-secondary-foreground">
            <li className="flex gap-2"><span className="text-ok" aria-hidden="true">✓</span> Um PC com <strong>Windows</strong> na loja (fica ligado no horário de funcionamento).</li>
            <li className="flex gap-2"><span className="text-ok" aria-hidden="true">✓</span> Na <strong>mesma rede</strong> (WiFi ou cabo) dos aparelhos.</li>
            <li className="flex gap-2"><span className="text-ok" aria-hidden="true">✓</span> Cerca de <strong>2 GB livres</strong>.</li>
            <li className="flex gap-2"><span className="text-ok" aria-hidden="true">✓</span> <strong>Internet só na instalação</strong> (para baixar e ativar). Depois, o servidor funciona <strong>sem internet</strong>.</li>
          </ul>
          <p className="mt-4 text-xs text-secondary-foreground">
            A instalação leva alguns minutos e é automática — você só entra com a conta. Depois de pronta,
            a loja opera offline e sincroniza com a nuvem quando reconecta.
          </p>
        </Card>
        </div>
      </div>
    </Shell>
  );
}
