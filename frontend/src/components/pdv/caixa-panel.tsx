'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { aberturaDoTurno, idadeDoTurnoEmTexto } from '@/lib/turno';
import { api, getCategoria, getPermissoes } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';
import { avisarComprovante } from '@/lib/comprovante';
import { lerValorDigitado, valorDigitadoValido } from '@/lib/valor-digitado';
import {
  cartaoComoTotal, cartaoPareceOTotal, camposDaContagem, formasDaMaquininha, guardarJeitoDeContar, lerJeitoDeContar, listaDeRotulos, MAQUININHA,
  rotuloCurto, textoDaTroca, vendasEm, type FormaParaContar, type JeitoDeContar,
} from '@/lib/contagem-da-maquininha';
import { intencaoValeParaOTurno, novaIntencao, rascunhoServeParaOTurno, type IntencaoDoCaixa } from '@/lib/intencao-do-caixa';
import { uuid } from '@/lib/uuid';
import { movimentoPedeSenha, recusaPedeSenha, type TipoDoMovimento } from '@/lib/senha-do-movimento';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PendenciasTurno, type PendenciasDoTurno } from '@/components/pdv/pendencias-turno';
import { AgendadosDoTurno } from '@/components/pdv/agendados-do-turno';
import { AcertoGaveta } from '@/components/delivery/acerto-gaveta';
import { avisoDoFecharTurno } from '@/lib/acerto-entregador';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { Dialogo } from '@/components/ui/sobreposto';

/* eslint-disable @typescript-eslint/no-explicit-any */
const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Painel de caixa/turno: abrir · sangria · suprimento · fechar (cego).
// O turno pertence ao operador que abriu (o backend trava sangria/fecho).
/** "105 recebimentos de pedidos de dias anteriores — R$ 4.765,49" (o valor só quando o servidor o manda). */
function textoRecebidosOutroDia(r: { pedidos?: number; valor?: number | null } | null | undefined): string {
  const n = Number(r?.pedidos) || 0;
  const base = `${n} ${n === 1 ? 'recebimento de pedido de dia anterior' : 'recebimentos de pedidos de dias anteriores'}`;
  return r?.valor != null ? `${base} — ${brl(Number(r.valor))}` : base;
}

/** As formas da contagem quando o servidor (versão antiga, no servidor da loja) não manda `formasParaContar`. */
const FORMAS_PARA_CONTAR = [
  { chave: 'dinheiro', rotulo: 'Dinheiro na gaveta' },
  { chave: 'cartao', rotulo: 'Cartão (terminal)' },
  { chave: 'pix', rotulo: 'Pix' },
];

// `origem` separa a gaveta do PDV ('pdv') da gaveta do delivery ('delivery').
export function CaixaPanel({
  caixa,
  onChange,
  origem = 'pdv',
  avisoVazio = 'Nenhum turno aberto — abra o caixa para vender.',
  embedded = false,
  aoConferirPedido,
}: {
  caixa: any;
  onChange: () => void;
  origem?: string;
  avisoVazio?: string;
  embedded?: boolean;
  /** O caixa de entregas no Painel: o "Conferir esta" do acerto abre a conferência ali mesmo (sem ela, vai ao Painel). */
  aoConferirPedido?: (pedidoId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [mov, setMov] = useState<null | 'sangria' | 'suprimento'>(null);
  const [movValor, setMovValor] = useState('');
  const [movDesc, setMovDesc] = useState('');
  // A senha de quem libera na sangria E no suprimento (pedido do dono, 23/12/2026): o turno diz se o movimento de quem está
  // no caixa pede a senha (`caixa.pedeSenha`, a regra da gravação). Se o servidor pedir e a tela não sabia (perfil mudado
  // depois de a tela abrir), o campo aparece para aquele tipo.
  const [movSenha, setMovSenha] = useState('');
  const campoSenha = useSenhaSemSalvar();
  const [pediuNaRecusa, setPediuNaRecusa] = useState<Partial<Record<TipoDoMovimento, boolean>>>({});
  const pedeSenha = !!mov && movimentoPedeSenha(mov, { doTurno: caixa?.pedeSenha, categoria: getCategoria(), permissoes: getPermissoes(), pediuNaRecusa });
  const [fechar, setFechar] = useState(false);
  // AE-11 (só o caixa de entregas): o que ainda está com os entregadores ao fechar o turno — `false` = não deu para ler (V37).
  const [naRua, setNaRua] = useState<{ titulo: string; texto: string } | null | false>(null);
  const [acertoAberto, setAcertoAberto] = useState(false);
  const lerResumo = useRef(soAMaisNova()).current;
  // Conferência cega POR FORMA — o operador informa o contado sem ver o esperado.
  const [informados, setInformados] = useState<Record<string, string>>({ dinheiro: '', cartao: '', pix: '' });
  const [obs, setObs] = useState('');
  const [resultado, setResultado] = useState<any>(null);
  // EM BRANCO NÃO É ZERO (frente do caixa, 22/12/2026): a forma deixada em branco pede a escolha "Fechar sem contar …" antes de
  // fechar — ela fica NÃO CONFERIDA no fechamento (o servidor não a trata como R$ 0,00). As formas em branco da pergunta aberta.
  const [semContar, setSemContar] = useState<{ chave: string; rotulo: string }[] | null>(null);
  // A MAQUININHA DÁ UM TOTAL SÓ (27/12/2026, `lib/contagem-da-maquininha.ts`): quem fecha digitava esse total em Cartão, com o Pix e
  // o vale em branco, e o turno fechava com uma sobra que não existia. Agora escolhe como contar, e o computador lembra.
  const [jeito, setJeito] = useState<JeitoDeContar>('junto');
  // Contando separado, só o Cartão foi preenchido: as outras da maquininha que ficaram em branco (a pergunta aberta).
  const [ehOTotal, setEhOTotal] = useState<FormaParaContar[] | null>(null);
  // ABRIR O TURNO num diálogo de verdade (frente do caixa, 22/12/2026), no lugar da caixinha de texto do navegador: o troco e, se o turno anterior
  // fechou sem contar alguma forma, o aviso para contar a gaveta e conferir o lote da maquininha e o Pix dele.
  const [abrindo, setAbrindo] = useState(false);
  const [aberturaValor, setAberturaValor] = useState('');
  // O turno anterior: `undefined` = lendo; `null` = nenhum (ou todas contadas); `false` = não deu para ler (V37).
  const [anterior, setAnterior] = useState<
    { turnoNumero: number | null; fechadaEm: string | null; naoConferidas: { chave: string; rotulo: string }[] } | null | false | undefined
  >(undefined);
  const lerAnterior = useRef(soAMaisNova()).current;
  // Antes da contagem: pedidos do turno que ainda não foram baixados (entregas no delivery,
  // retiradas no balcão). `pend` com pedidos = a tela mostra o passo das pendências.
  const router = useRouter();
  const [conferindo, setConferindo] = useState(false);
  const [pend, setPend] = useState<PendenciasDoTurno | null>(null);
  // G8 (mig 455): os pedidos agendados para depois — a pergunta de cada um antes da contagem.
  const [agendados, setAgendados] = useState<any[] | null>(null);
  const [mantidos, setMantidos] = useState<Set<string>>(new Set());
  const [agendadosOk, setAgendadosOk] = useState(false);
  const [justificativa, setJustificativa] = useState('');
  // Turno aberto há mais de 24 horas (pedido do dono, 12/11/2026): ao abrir a tela, pede o fechamento UMA vez por turno
  // nesta tela ("Depois" fecha o pedido; a faixa continua em alerta). Não trava a venda. Quem decide é o servidor.
  const passou = !!caixa?.passouDoLimite;
  const [pedirFechar, setPedirFechar] = useState(false);
  const pedidoParaTurno = useRef<string | null>(null);
  useEffect(() => {
    if (passou && caixa?.id && pedidoParaTurno.current !== caixa.id) {
      pedidoParaTurno.current = caixa.id;
      setPedirFechar(true);
    }
  }, [passou, caixa?.id]);

  // O turno e a chave de QUANDO o diálogo abriu (FIN-R2-01 e 02, `lib/intencao-do-caixa.ts`): a tela de trás recarrega o
  // caixa a cada 15 s, e a confirmação mandava o turno que estivesse na tela NAQUELE momento (o B, se o A fechou no meio).
  const movIntencao = useRef<IntencaoDoCaixa | null>(null);
  const fecharIntencao = useRef<IntencaoDoCaixa | null>(null);
  // O turno em que o rascunho dos campos foi digitado (FIN-R2-01, rodada 3): de outro turno, sai inteiro.
  const turnoDoRascunho = useRef<string | null>(caixa?.id ?? null);
  // A mesma chave voltou com OUTRO valor (FIN-R2-02, rodada 3): o servidor devolve o que ficou gravado e a tela pede a decisão.
  const [divergente, setDivergente] = useState<null | { original: { valor: number; descricao?: string | null } | null; valor: number }>(null);
  function descartarRascunho() {
    setMovValor('');
    setMovDesc('');
    setMovSenha('');
    setInformados({ dinheiro: '', cartao: '', pix: '' });
    setObs('');
    setJustificativa('');
    setMantidos(new Set());
    setAgendadosOk(false);
    setDivergente(null);
  }
  function rascunhoDoTurnoDaTela() {
    if (!rascunhoServeParaOTurno(turnoDoRascunho.current, caixa?.id)) descartarRascunho();
    turnoDoRascunho.current = caixa?.id ?? null;
  }
  function abrirMov(tipo: 'sangria' | 'suprimento') {
    rascunhoDoTurnoDaTela();
    movIntencao.current = novaIntencao(caixa?.id, uuid);
    setDivergente(null);
    setMov(tipo);
  }
  // O turno mudou (ou fechou) com um diálogo aberto: ele fecha, sem levar os valores do turno anterior para o novo.
  useEffect(() => {
    if (mov && !intencaoValeParaOTurno(movIntencao.current, caixa?.id)) {
      setMov(null);
      movIntencao.current = null;
      toast.error('O turno mudou enquanto você preenchia. Confira o turno aberto agora e faça de novo.');
    }
    if (fechar && !resultado && fecharIntencao.current && !intencaoValeParaOTurno(fecharIntencao.current, caixa?.id)) {
      setFechar(false);
      setPend(null);
      fecharIntencao.current = null;
      toast.error('O turno mudou enquanto você contava. Confira o turno aberto agora antes de fechar.');
    }
    // E o que foi digitado para o turno anterior sai inteiro (FIN-R2-01, rodada 3): reaberto, o diálogo começa vazio.
    rascunhoDoTurnoDaTela();
    // Só quando o turno da tela muda: abrir e fechar o diálogo não dispara o aviso.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caixa?.id]);

  /** O que ainda está com os entregadores (AE-11): lido ao abrir o fechamento e de novo depois de receber. */
  function lerNaRua() {
    if (origem !== 'delivery') return;
    void lerResumo(
      () => api.acertoResumo(),
      (r) => setNaRua(avisoDoFecharTurno(r)),
      () => setNaRua(false),
    );
  }

  /** "Conferir esta" na gaveta: sai do fechamento para conferir o pedido no Painel (como o "Resolver" das pendências). */
  function conferirDoFechamento(pedidoId: string) {
    setAcertoAberto(false);
    setFechar(false);
    if (aoConferirPedido) aoConferirPedido(pedidoId);
    else router.push(`/delivery?conferir=${encodeURIComponent(pedidoId)}`);
  }

  async function abrirFechamento() {
    rascunhoDoTurnoDaTela();
    fecharIntencao.current = novaIntencao(caixa?.id, uuid);
    setPend(null);
    setJustificativa('');
    setSemContar(null);
    setEhOTotal(null);
    setJeito(lerJeitoDeContar());
    setFechar(true);
    setConferindo(true);
    setNaRua(null);
    lerNaRua();
    try {
      const p = (await api.caixaPendencias(origem)) as PendenciasDoTurno;
      setPend(p?.total > 0 ? p : null);
      const ags = Array.isArray((p as any)?.agendados) ? (p as any).agendados : [];
      setAgendados(ags.length ? ags : null);
      setAgendadosOk(!ags.length);
    } catch {
      // Sem a lista (servidor antigo ou falha de rede) o fechamento segue como sempre; no
      // delivery o servidor confere as pendências de novo na hora de fechar.
      setPend(null);
    } finally {
      setConferindo(false);
    }
  }

  function sairParaResolver() {
    setFechar(false);
    setPend(null);
    if (origem !== 'delivery') router.push('/pdv/retirada');
  }

  /** Lê o turno anterior para o aviso do diálogo de abrir (só as formas sem contar, nenhum valor). */
  function lerTurnoAnterior() {
    setAnterior(undefined);
    void lerAnterior(
      () => api.caixaAnterior(origem),
      (r) => setAnterior(r && Array.isArray(r.naoConferidas) && r.naoConferidas.length ? r : null),
      () => setAnterior(false),
    );
  }

  function abrir() {
    setAberturaValor('');
    setAbrindo(true);
    lerTurnoAnterior();
  }

  async function confirmarAbertura() {
    // "1.200,00" é R$ 1.200,00 — antes virava R$ 0,00 calado (C-05). Vazio ou texto que não é valor: não abre.
    const valorAbertura = lerValorDigitado(aberturaValor);
    if (!valorDigitadoValido(valorAbertura))
      return toast.error('Informe quanto há na gaveta, como 150 ou 1.200,00 (0 se não houver troco).');
    setBusy(true);
    try {
      await api.abrirCaixa({ valorAbertura, origem });
      toast.success(`Turno aberto com ${brl(valorAbertura)} de troco.`);
      setAbrindo(false);
      onChange();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao abrir o caixa');
    } finally {
      setBusy(false);
    }
  }

  async function confirmarMov() {
    const valor = lerValorDigitado(movValor);
    if (!valorDigitadoValido(valor) || valor <= 0) return toast.error('Informe um valor válido, como 50 ou 1.200,00.');
    const comSenha = pedeSenha;
    if (comSenha && !movSenha) return toast.error('Informe a senha de quem libera.');
    // O turno de quando o diálogo abriu (FIN-R2-01): se ele já não é o da tela, não manda nada.
    const intencao = movIntencao.current;
    if (!intencaoValeParaOTurno(intencao, caixa?.id)) {
      setMov(null);
      return toast.error('O turno mudou enquanto você preenchia. Confira o turno aberto agora e faça de novo.');
    }
    setDivergente(null);
    setBusy(true);
    try {
      const r: any = await api.movimentarCaixa({
        tipo: mov,
        valor,
        descricao: movDesc.trim() || undefined,
        origem,
        ...(comSenha ? { senhaAutorizacao: movSenha } : {}),
        // O turno de quando o diálogo abriu: o movimento não cai noutro turno do mesmo terminal (FIN-R1-07, FIN-R2-01, V112).
        sessaoId: intencao!.sessaoId,
        // A mesma chave no reenvio depois de a resposta se perder: o servidor não lança duas vezes (FIN-R2-02).
        chave: intencao!.chave,
      });
      toast.success(
        r?.repetido
          ? mov === 'sangria' ? 'Esta sangria já estava registrada.' : 'Este suprimento já estava registrado.'
          : mov === 'sangria' ? 'Sangria registrada.' : 'Suprimento registrado.',
      );
      if (!r?.repetido) avisarComprovante(r, mov === 'sangria' ? 'O comprovante da sangria' : 'O comprovante do suprimento');
      movIntencao.current = null;
      setMov(null);
      setMovValor('');
      setMovDesc('');
      setMovSenha('');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Erro ao movimentar o caixa';
      // A mesma janela já lançou OUTRO valor (FIN-R2-02, rodada 3): mostra o que ficou gravado e pede a decisão explícita.
      if ((e as any)?.code === 'CAIXA_MOVIMENTO_DIVERGENTE') {
        setDivergente({ original: ((e as any)?.details as any)?.original ?? null, valor });
        return;
      }
      // O servidor pediu a senha e a tela não sabia (o perfil mudou depois de a tela abrir): mostra o campo em vez de só recusar.
      if (mov && recusaPedeSenha(msg)) setPediuNaRecusa((antes) => ({ ...antes, [mov]: true }));
      toast.error(msg);
      // O turno da tela fechou (e outro pode ter aberto): sai do movimento e atualiza, sem lançar em outro turno.
      if ((e as any)?.code === 'CAIXA_JA_FECHADO') {
        setMov(null);
        onChange();
      }
    } finally {
      setBusy(false);
    }
  }

  // As duas saídas do movimento divergente (FIN-R2-02, rodada 3): ficar com o que já foi gravado, ou lançar OUTRO movimento
  // (outra chave — uma operação nova, de propósito), nunca a correção calada do primeiro.
  function manterRegistrado() {
    movIntencao.current = null;
    setMov(null);
    descartarRascunho();
    onChange();
  }
  function lancarOutro() {
    if (!intencaoValeParaOTurno(movIntencao.current, caixa?.id)) {
      setMov(null);
      return toast.error('O turno mudou enquanto você preenchia. Confira o turno aberto agora e faça de novo.');
    }
    movIntencao.current = novaIntencao(caixa?.id, uuid);
    void confirmarMov();
  }

  /** As formas que a contagem pede: as do servidor (`formasParaContar`) ou as três de sempre (servidor antigo da loja). */
  const formasDoTurno: FormaParaContar[] = caixa?.formasParaContar ?? FORMAS_PARA_CONTAR;
  const naMaquininha = formasDaMaquininha(formasDoTurno);

  function mudarJeito(novo: JeitoDeContar) {
    setJeito(novo);
    guardarJeitoDeContar(novo);
    setSemContar(null);
    setEhOTotal(null);
  }

  /** "Sim, é o total da maquininha" (FT-3): o Cartão vira o total, e o fechamento segue de onde estava. */
  function cartaoEraOTotal() {
    const digitado = cartaoComoTotal(formasDoTurno, informados);
    setInformados(digitado);
    mudarJeito('junto');
    void confirmarFechar([], { jeito: 'junto', digitado });
  }

  /**
   * "Fechar turno": confere os campos; com alguma forma em BRANCO, pergunta antes ("Fechar sem contar …") — em branco não é zero
   * (frente do caixa, 22/12/2026). `escolhidas` = a resposta da pergunta: as formas que a pessoa decidiu não contar.
   */
  async function confirmarFechar(escolhidas: string[] = [], contagem = { jeito, digitado: informados }) {
    const junto = contagem.jeito === 'junto' && naMaquininha.length > 0;
    // O contado que não é valor ("1.200,50" lido como NaN) era DESCARTADO e a forma contava zero no fechamento (C-05):
    // agora a contagem não sai com um campo ilegível — a pessoa corrige antes.
    const valoresInformados: Record<string, number | null> = {};
    const emBranco: { chave: string; rotulo: string }[] = [];
    for (const f of camposDaContagem(formasDoTurno, contagem.jeito)) {
      const n = lerValorDigitado(contagem.digitado[f.chave] ?? '');
      if (n === null) {
        // Em branco: vai como `null` (não conferida), nunca como zero.
        valoresInformados[f.chave] = null;
        emBranco.push(f);
        continue;
      }
      if (!valorDigitadoValido(n)) return toast.error(`O valor contado em "${f.rotulo}" não é um valor válido. Digite como 150 ou 1.200,50.`);
      valoresInformados[f.chave] = n;
    }
    // Forma em branco sem a escolha explícita: a tela pergunta e só fecha com "Fechar sem contar …". Com só o Cartão da maquininha
    // preenchido, a pergunta é outra: ele já é o total?
    if (emBranco.some((f) => !escolhidas.includes(f.chave))) {
      const outras = junto || escolhidas.length ? [] : cartaoPareceOTotal(formasDoTurno, valoresInformados);
      setEhOTotal(outras.length ? outras : null);
      setSemContar(outras.length ? null : emBranco);
      return;
    }
    setSemContar(null);
    setEhOTotal(null);
    // A contagem é do turno de quando ela começou (FIN-R2-01): a do turno A não fecha o B.
    const intencao = fecharIntencao.current;
    if (!intencaoValeParaOTurno(intencao, caixa?.id)) {
      setFechar(false);
      setPend(null);
      return toast.error('O turno mudou enquanto você contava. Confira o turno aberto agora antes de fechar.');
    }
    setBusy(true);
    try {
      const r: any = await api.fecharCaixa({
        valoresInformados,
        // As formas que a pessoa escolheu fechar sem contar: o servidor grava a escolha na auditoria.
        ...(emBranco.length ? { fecharSemContar: emBranco.map((f) => f.chave) } : {}),
        ...(junto ? { maquininhaJunta: true } : {}),
        obs: obs.trim() || undefined,
        origem,
        // O turno de quando a contagem começou: ela não fecha outro (a confirmação atrasada de outra aba — PDV-C-03, FIN-R2-01).
        sessaoId: intencao!.sessaoId,
        ...(justificativa ? { justificativaPendencias: justificativa } : {}),
        agendadosMantidos: [...mantidos],
      });
      setResultado({ ...r, juntas: junto ? listaDeRotulos(naMaquininha) : '' });
      // O comprovante do fechamento que não saiu (pedido do dono, 22/12/2026): o servidor diz, e a tela avisa com o motivo.
      avisarComprovante(r, 'O comprovante do fechamento');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao fechar o caixa');
      // Outro fechamento terminou antes (dois toques, dois aparelhos): este caixa já está fechado — sai e atualiza.
      if ((e as any)?.code === 'CAIXA_JA_FECHADO') {
        setFechar(false);
        setPend(null);
        onChange();
      } else if ((e as any)?.status === 409) {
        // 409 = o servidor achou pendência (pedido que chegou durante a contagem): volta a mostrar.
        void abrirFechamento();
      }
    } finally {
      setBusy(false);
    }
  }

  function encerrarConferencia() {
    setFechar(false);
    setResultado(null);
    setSemContar(null);
    setEhOTotal(null);
    setInformados({ dinheiro: '', cartao: '', pix: '' });
    setObs('');
    setPend(null);
    setJustificativa('');
    onChange(); // caixa fechado → o pai recarrega (volta a "abrir")
  }

  // ----- Caixa fechado: CTA de abrir turno -----
  if (!caixa) {
    const turnoAnterior = anterior ? String(anterior.turnoNumero ?? '').padStart(2, '0') : '';
    return (
      <>
        <div className={embedded
          ? 'flex flex-wrap items-center gap-2'
          : 'mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-warn/40 bg-warn/10 px-4 py-3'}>
          <span className="text-sm font-semibold text-warn">⚠️ {avisoVazio}</span>
          <Button type="button" size="sm" onClick={abrir} disabled={busy} className={`ml-auto ${embedded ? 'h-8 text-sm' : ''}`}>
            {busy ? 'Abrindo…' : 'Abrir turno'}
          </Button>
        </div>

        {/* O diálogo de abrir (frente do caixa, 22/12/2026): o troco conferido e, depois de um fechamento sem contagem, o aviso. */}
        {abrindo && (
          <Dialogo
            titulo="Abrir turno"
            aoFechar={() => { if (!busy) setAbrindo(false); }}
            fecharNoFundo={false}
            largura="sm"
            rodape={
              <>
                <Button type="button" variant="outline" onClick={() => setAbrindo(false)} disabled={busy}>Cancelar</Button>
                <Button type="button" onClick={() => void confirmarAbertura()} disabled={busy}>{busy ? 'Abrindo…' : 'Abrir turno'}</Button>
              </>
            }
          >
            <div className="space-y-3 text-sm">
              {anterior === undefined && (
                <p role="status" className="text-xs text-muted-foreground">Conferindo o fechamento do turno anterior…</p>
              )}
              {anterior && (
                <div role="note" className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2">
                  <p className="font-semibold">
                    O turno {turnoAnterior}
                    {anterior.fechadaEm ? ` (fechado em ${dataHoraNaLoja(anterior.fechadaEm)})` : ''} fechou sem contar:{' '}
                    {anterior.naoConferidas.map((f) => f.rotulo).join(', ')}.
                  </p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
                    <li>Conte o dinheiro que ficou na gaveta e informe abaixo — é o troco deste turno.</li>
                    {anterior.naoConferidas.some((f) => f.chave === MAQUININHA) && (
                      <li>Confira o lote da maquininha do turno anterior.</li>
                    )}
                    {anterior.naoConferidas.some((f) => f.chave === 'cartao') && (
                      <li>Confira o lote da maquininha (o fechamento do cartão) do turno anterior.</li>
                    )}
                    {anterior.naoConferidas.some((f) => f.chave === 'pix') && (
                      <li>Confira o Pix recebido no turno anterior no extrato da conta.</li>
                    )}
                    {anterior.naoConferidas
                      .filter((f) => !['dinheiro', 'cartao', 'pix', MAQUININHA].includes(f.chave))
                      .map((f) => (
                        <li key={f.chave}>Confira o que entrou em {f.rotulo} no turno anterior.</li>
                      ))}
                  </ul>
                </div>
              )}
              {anterior === false && (
                <div role="note" className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
                  <p className="font-semibold">Não deu para conferir agora como o turno anterior fechou.</p>
                  <p className="mt-0.5">Conte a gaveta antes de abrir.</p>
                  <Button type="button" size="sm" variant="ghost" className="mt-1 h-8" onClick={lerTurnoAnterior}>Tentar de novo</Button>
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="caixa-abertura-valor" className="text-xs">Quanto há na gaveta agora (troco inicial)</Label>
                <Input
                  id="caixa-abertura-valor"
                  inputMode="decimal"
                  value={aberturaValor}
                  onChange={(e) => setAberturaValor(e.target.value)}
                  placeholder="0,00"
                  data-foco-inicial
                />
                <p className="text-xs text-muted-foreground">Digite como 150 ou 1.200,00. Sem troco, digite 0.</p>
              </div>
            </div>
          </Dialogo>
        )}
      </>
    );
  }

  // ----- Turno aberto: info + ações -----
  const turno = String(caixa.turnoNumero ?? '—').padStart(2, '0');
  const idade = idadeDoTurnoEmTexto(caixa.horasAberto);
  return (
    <>
      <div
        data-turno-passou={passou ? 'true' : undefined}
        className={embedded
          ? 'flex flex-wrap items-center gap-x-3 gap-y-1.5'
          : `mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-2.5 ${passou ? 'border-warn/40 bg-warn/10' : 'border-ok/40 bg-ok/10'}`}
      >
        <span className={`text-sm font-bold ${passou ? 'text-warn' : 'text-ok'}`}>
          {passou ? '⚠️' : '🟢'} Turno {turno}
          {passou && <span className="font-semibold"> aberto {idade}: feche e abra outro</span>}
        </span>
        {caixa.operadorNome && <span className="text-xs font-semibold">Operador: {caixa.operadorNome}</span>}
        {caixa.abertaEm && (
          <span className="text-xs text-muted-foreground">desde {aberturaDoTurno(caixa.abertaEm)}</span>
        )}
        {/* Os pedidos de dias anteriores recebidos neste turno (frente do caixa, 22/12/2026): o valor só para quem vê valores. */}
        {Number(caixa.recebidosOutroDia?.pedidos) > 0 && (
          <span data-recebidos-outro-dia className="text-xs font-semibold text-warn">
            {textoRecebidosOutroDia(caixa.recebidosOutroDia)}
          </span>
        )}
        <div className="ml-auto flex flex-wrap gap-1.5">
          <Button type="button" size="sm" variant="outline" className={embedded ? 'h-8 text-sm' : ''} onClick={() => abrirMov('suprimento')}>Suprimento</Button>
          <Button type="button" size="sm" variant="outline" className={embedded ? 'h-8 text-sm' : ''} onClick={() => abrirMov('sangria')}>Sangria</Button>
          <Button
            type="button"
            size="sm"
            variant={passou ? 'default' : 'outline'}
            className={embedded ? 'h-8 text-sm' : ''}
            onClick={abrirFechamento}
          >
            Fechar turno
          </Button>
        </div>
      </div>

      {/* Turno aberto há mais de 24 horas: pede o fechamento (pedido do dono, 12/11/2026). */}
      {pedirFechar && !fechar && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/50 p-4" onClick={() => setPedirFechar(false)}>
          <Card
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="turno-24h-titulo"
            aria-describedby="turno-24h-texto"
            className="w-full max-w-sm p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="turno-24h-titulo" className="font-display font-semibold">
              Turno {turno} aberto {idade}
            </h3>
            <p id="turno-24h-texto" className="mt-1 text-sm text-muted-foreground">
              Aberto em {aberturaDoTurno(caixa.abertaEm)}
              {caixa.operadorNome ? ` por ${caixa.operadorNome}` : ''}. O turno não deve passar de {caixa.limiteHoras ?? 24} horas: feche
              este (a contagem de sempre) e abra outro para seguir vendendo.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" variant="ghost" className="flex-1" onClick={() => setPedirFechar(false)}>
                Depois
              </Button>
              <Button
                type="button"
                className="flex-1"
                autoFocus
                onClick={() => {
                  setPedirFechar(false);
                  void abrirFechamento();
                }}
              >
                Fechar turno
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Modal sangria/suprimento */}
      {mov && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/50 p-4" onClick={() => setMov(null)}>
          <Card className="w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-3 font-display font-semibold capitalize">{mov} (dinheiro)</h3>
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="caixa-mov-valor" className="text-xs">Valor</Label>
                <Input id="caixa-mov-valor" type="number" inputMode="decimal" value={movValor} onChange={(e) => { setMovValor(e.target.value); setDivergente(null); }} placeholder="0,00" autoFocus />
              </div>
              <div className="space-y-1">
                <Label htmlFor="caixa-mov-descricao" className="text-xs">{mov === 'sangria' ? 'Motivo (opcional)' : 'Descrição (opcional)'}</Label>
                <Input id="caixa-mov-descricao" value={movDesc} onChange={(e) => setMovDesc(e.target.value)} placeholder={mov === 'sangria' ? 'Ex.: retirada p/ cofre' : 'Ex.: troco extra'} />
              </div>
              {pedeSenha && (
                <div className="space-y-1">
                  <Label className="text-xs" htmlFor="caixa-mov-senha">Senha de quem libera (presidente, gerente ou supervisão)</Label>
                  <Input id="caixa-mov-senha" {...campoSenha} value={movSenha} onChange={(e) => setMovSenha(e.target.value)} />
                </div>
              )}
            </div>
            {divergente ? (
              <div role="alert" className="mt-4 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
                <p className="font-semibold">
                  {mov === 'sangria' ? 'Esta sangria já foi registrada' : 'Este suprimento já foi registrado'}
                  {divergente.original ? ` com ${brl(divergente.original.valor)}` : ''}.
                </p>
                <p className="mt-1 text-xs">
                  Você confirmou agora {brl(divergente.valor)}, e nada novo foi lançado. Fique com o que já está no caixa ou lance{' '}
                  {mov === 'sangria' ? 'outra sangria separada' : 'outro suprimento separado'}.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" className="flex-1" onClick={manterRegistrado}>Manter o registrado</Button>
                  <Button type="button" size="sm" className="flex-1" onClick={lancarOutro} disabled={busy}>
                    {busy ? '…' : `${mov === 'sangria' ? 'Lançar outra' : 'Lançar outro'} de ${brl(divergente.valor)}`}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-4 flex gap-2">
                <Button type="button" variant="ghost" className="flex-1" onClick={() => setMov(null)}>Cancelar</Button>
                <Button type="button" className="flex-1" onClick={confirmarMov} disabled={busy}>{busy ? '…' : 'Confirmar'}</Button>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Modal fechar (cego) + resultado */}
      {fechar && (
        <div className="fixed inset-0 z-40 grid place-items-center overflow-y-auto bg-black/50 p-4" onClick={() => (resultado ? encerrarConferencia() : setFechar(false))}>
          <Card className="w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            {conferindo ? (
              <p className="py-6 text-center text-sm text-muted-foreground" role="status">Conferindo os pedidos do turno…</p>
            ) : pend && !resultado ? (
              <PendenciasTurno
                dados={pend}
                onAtualizar={(d) => {
                  setPend(d.total > 0 ? d : null); // zerou → segue para a contagem
                  onChange(); // a lista de pedidos da tela de trás acompanha a baixa
                }}
                onResolver={sairParaResolver}
                onSeguir={(motivo) => {
                  setJustificativa(motivo ?? '');
                  setPend(null);
                }}
              />
            ) : agendados && !agendadosOk && !resultado ? (
              <AgendadosDoTurno
                agendados={agendados}
                mantidos={mantidos}
                aoMudar={(id, manter) =>
                  setMantidos((s) => {
                    const n = new Set(s);
                    if (manter) n.add(id);
                    else n.delete(id);
                    return n;
                  })
                }
                onResolver={sairParaResolver}
                onSeguir={() => setAgendadosOk(true)}
                onCancelar={() => setFechar(false)}
              />
            ) : !resultado ? (
              <>
                <h3 className="font-display font-semibold">Fechar turno {String(caixa.turnoNumero ?? '').padStart(2, '0')}</h3>
                {/* AE-11: o que ainda está com os entregadores. A contagem continua cega e fechar assim mesmo continua permitido. */}
                {origem === 'delivery' && naRua && (
                  <div role="note" className="mb-1 mt-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
                    <p className="font-semibold">{naRua.titulo}</p>
                    <p className="mt-0.5">{naRua.texto}</p>
                    <Button type="button" size="sm" variant="outline" className="mt-2 h-8" onClick={() => setAcertoAberto(true)}>
                      Receber do entregador
                    </Button>
                  </div>
                )}
                {origem === 'delivery' && naRua === false && (
                  <div role="note" className="mb-1 mt-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
                    <p className="font-semibold">Não deu para conferir agora o que ainda está com os entregadores.</p>
                    <p className="mt-0.5">Abra &quot;Receber do entregador&quot; para ver as comandas antes de fechar, ou tente de novo.</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => setAcertoAberto(true)}>
                        Receber do entregador
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8"
                        onClick={() => {
                          setNaRua(null);
                          lerNaRua();
                        }}
                      >
                        Tentar de novo
                      </Button>
                    </div>
                  </div>
                )}
                <p className="mb-3 mt-0.5 text-xs text-muted-foreground">Conte cada forma e informe o valor. Você não vê o esperado — o sistema mostra a comparação depois de confirmar.</p>
                <div className="space-y-3">
                  {/* As formas que o servidor manda contar: as três de sempre e as ativas do cadastro (vale-refeição, formas da
                      loja) — FIN-R1-08: sem o campo, a forma contava zero no fechamento. Só os nomes, nunca o esperado. */}
                  {camposDaContagem(formasDoTurno, jeito).map(({ chave: k, rotulo: label }, i, campos) => (
                    <div key={k} className="space-y-1">
                      {/* Antes do primeiro campo da maquininha: como ela mostrou os valores. */}
                      {naMaquininha.length > 0 && i === campos.findIndex((c) => c.naMaquininha || c.chave === MAQUININHA) && (
                        <div role="group" aria-labelledby="caixa-jeito-maquininha" className="pb-2">
                          <p id="caixa-jeito-maquininha" className="mb-1 text-xs font-medium">Como a maquininha mostrou os valores?</p>
                          <div className="flex flex-wrap gap-2">
                            {([['junto', 'Um total só'], ['separado', `${listaDeRotulos(naMaquininha)} separados`]] as const).map(([j, texto]) => (
                              <button
                                key={j}
                                type="button"
                                aria-pressed={jeito === j}
                                onClick={() => mudarJeito(j)}
                                className={`min-h-11 rounded-lg border px-3 py-1.5 text-left text-sm ${jeito === j ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
                              >
                                {texto}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      <Label htmlFor={`caixa-fechar-${i}-${k.replace(/\s+/g, '-')}`} className="text-xs">{label}</Label>
                      <Input
                        id={`caixa-fechar-${i}-${k.replace(/\s+/g, '-')}`}
                        type="number"
                        inputMode="decimal"
                        value={informados[k] ?? ''}
                        onChange={(e) => {
                          setInformados((s) => ({ ...s, [k]: e.target.value }));
                          // Mexeu na contagem: a pergunta "fechar sem contar" sai (vale para o que estava em branco antes).
                          setSemContar(null);
                          setEhOTotal(null);
                        }}
                        placeholder="em branco = não conferido"
                        autoFocus={i === 0}
                        aria-describedby={k === MAQUININHA ? 'caixa-total-maquininha' : undefined}
                      />
                      {k === MAQUININHA && <p id="caixa-total-maquininha" className="text-xs text-muted-foreground">{listaDeRotulos(naMaquininha)} juntos.</p>}
                    </div>
                  ))}
                  <div className="space-y-1">
                    <Label htmlFor="caixa-fechar-obs" className="text-xs">Observação (opcional)</Label>
                    <Input id="caixa-fechar-obs" value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: falta de troco no início" />
                  </div>
                </div>
                {/* PX-1: o que foi direto para a conta do dono. Quantas vendas, sem o valor: não é para contar. */}
                {((caixa.foraDoCaixa ?? []) as { chave: string; rotulo: string; vendas: number }[]).map((f) => (
                  <p key={f.chave} data-fora-do-caixa className="mt-3 rounded-md bg-secondary px-3 py-2 text-xs">
                    {rotuloCurto(f.chave, f.rotulo)} neste turno: <b>{vendasEm(f.vendas)}</b>. Foi direto para a conta do dono e não entra na contagem.
                  </p>
                ))}
                {ehOTotal ? (
                  <div role="group" aria-labelledby="caixa-eh-total-titulo" className="mt-4 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
                    <p id="caixa-eh-total-titulo" role="alert" className="font-semibold">
                      O valor de Cartão já tem {ehOTotal.length === 1 ? `o ${listaDeRotulos(ehOTotal)} junto` : `${listaDeRotulos(ehOTotal)} juntos`}?
                    </p>
                    <p className="mt-1 text-xs">{listaDeRotulos(ehOTotal)} {ehOTotal.length === 1 ? 'ficou' : 'ficaram'} em branco.</p>
                    <div className="mt-3 flex flex-col gap-2">
                      <Button type="button" size="sm" className="h-auto min-h-11 whitespace-normal" onClick={cartaoEraOTotal} disabled={busy} autoFocus>
                        Sim, é o total da maquininha
                      </Button>
                      <Button type="button" size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => setEhOTotal(null)}>
                        Não, vou contar
                      </Button>
                      <Button type="button" size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => void confirmarFechar(ehOTotal.map((f) => f.chave))} disabled={busy}>
                        {busy ? '…' : `Fechar sem contar ${listaDeRotulos(ehOTotal)}`}
                      </Button>
                    </div>
                  </div>
                ) : semContar ? (
                  // EM BRANCO NÃO É ZERO (frente do caixa, 22/12/2026): a escolha explícita antes de fechar com forma em branco.
                  <div role="group" aria-labelledby="caixa-sem-contar-titulo" aria-describedby="caixa-sem-contar-texto" className="mt-4 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
                    <p id="caixa-sem-contar-titulo" role="alert" className="font-semibold">
                      {listaDeRotulos(semContar)} {semContar.length === 1 ? 'ficou' : 'ficaram'} em branco.
                    </p>
                    <p id="caixa-sem-contar-texto" className="mt-1 text-xs">
                      Em branco não é zero: {semContar.length === 1 ? 'essa forma fica' : 'essas formas ficam'} como{' '}
                      <b>não {semContar.length === 1 ? 'conferida' : 'conferidas'}</b> no fechamento, fora da diferença do turno, e o registro
                      guarda que você fechou sem contar. Se não houve nada, digite 0.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="outline" className="min-w-0 flex-1" onClick={() => setSemContar(null)} autoFocus>
                        Voltar e contar
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-auto min-h-8 min-w-0 flex-1 whitespace-normal"
                        onClick={() => void confirmarFechar(semContar.map((f) => f.chave))}
                        disabled={busy}
                      >
                        {busy ? '…' : `Fechar sem contar ${listaDeRotulos(semContar)}`}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 flex gap-2">
                    <Button type="button" variant="ghost" className="flex-1" onClick={() => setFechar(false)}>Cancelar</Button>
                    <Button type="button" className="flex-1" onClick={() => void confirmarFechar()} disabled={busy}>{busy ? '…' : 'Fechar turno'}</Button>
                  </div>
                )}
              </>
            ) : (
              <>
                <h3 className="font-display font-semibold text-ok">Turno encerrado ✓</h3>
                {resultado.alertou && (
                  <p role="status" className="mt-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-semibold text-destructive">
                    {/* "Registrada" só quando o servidor confirma que gravou (FIN-R2-16). O servidor antigo da loja não manda o
                        campo: aí vale o texto de antes. */}
                    {resultado.ocorrenciaRegistrada === false
                      ? `Diferença acima do limite (${brl(resultado.limite)}) — a ocorrência para a gestão NÃO foi registrada. Avise o gerente.`
                      : `Diferença acima do limite (${brl(resultado.limite)}) — ocorrência registrada para a gestão.`}
                  </p>
                )}
                {/* O comparativo POR FORMA (frente do caixa, 22/12/2026): em lista, sem tabela — nenhuma barra de rolagem para o lado
                    (V45). A forma em branco sai "não conferido", nunca "contado R$ 0,00". */}
                <ul aria-label="Comparativo do fechamento por forma de pagamento" className="mt-3 divide-y divide-border rounded-md border border-border">
                  {Object.keys({ ...resultado.esperadoPorForma, ...resultado.informadoPorForma }).map((f) => {
                    const contado = resultado.informadoPorForma?.[f];
                    const naoConferida = contado === null;
                    const dif = Number(resultado.diferencaPorForma?.[f] ?? 0);
                    return (
                      <li key={f} data-forma={f} className="px-3 py-1.5">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                          <span className="font-semibold">{rotuloCurto(f)}</span>
                          {naoConferida ? (
                            <span className="text-xs font-bold text-warn">não conferido</span>
                          ) : (
                            <span className={`font-mono font-bold ${Math.abs(dif) < 0.01 ? 'text-ok' : 'text-destructive'}`}>{dif > 0 ? '+' : ''}{brl(dif)}</span>
                          )}
                        </div>
                        {f === MAQUININHA && resultado.juntas && <p className="text-xs text-muted-foreground">{resultado.juntas}</p>}
                        <p className="font-mono text-xs text-muted-foreground">
                          {naoConferida ? '' : `contado ${brl(contado ?? 0)} · `}esperado {brl(resultado.esperadoPorForma?.[f] ?? 0)}
                        </p>
                      </li>
                    );
                  })}
                  <li className="bg-secondary px-3 py-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 font-bold">
                      <span>{Array.isArray(resultado.naoConferidas) && resultado.naoConferidas.length ? 'Formas contadas' : 'Total'}</span>
                      <span className={`font-mono ${Math.abs(resultado.diferenca) < 0.01 ? 'text-ok' : 'text-destructive'}`}>{resultado.diferenca > 0 ? '+' : ''}{brl(resultado.diferenca)}</span>
                    </div>
                    <p className="font-mono text-xs text-muted-foreground">
                      contado {brl(resultado.informado)} · esperado {brl(resultado.esperadoContado ?? resultado.esperado)}
                    </p>
                  </li>
                </ul>
                {/* FT-4: o total fecha e uma forma cobre a outra — a venda entrou numa e foi paga na outra. */}
                {resultado.trocaEntreFormas && (
                  <p role="note" data-troca-entre-formas className="mt-2 rounded-md bg-secondary px-3 py-2 text-sm">
                    {Math.abs(resultado.diferenca) < 0.01 && <b>O turno bateu no total. </b>}
                    {textoDaTroca(resultado.trocaEntreFormas)}
                  </p>
                )}
                {((resultado.foraDoCaixa ?? []) as { chave: string; rotulo: string; vendas: number; valor: number }[]).map((f) => (
                  <p key={f.chave} data-fora-do-caixa className="mt-2 text-xs">
                    Fora do caixa: {rotuloCurto(f.chave, f.rotulo)}, <span className="whitespace-nowrap font-mono">{brl(f.valor)}</span> em {vendasEm(f.vendas)}.
                  </p>
                ))}
                {Array.isArray(resultado.naoConferidas) && resultado.naoConferidas.length > 0 && (
                  <p role="note" className="mt-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
                    <b>Ficou sem contar: {listaDeRotulos(resultado.naoConferidas)}</b> (esperado{' '}
                    {brl(resultado.naoConferidas.reduce((s: number, f: any) => s + Number(f.esperado || 0), 0))}). Não entra na diferença; o fechamento
                    registra que não foi conferido. Confira antes de abrir o próximo turno.
                  </p>
                )}
                {Number(resultado.recebidosOutroDia?.pedidos) > 0 && (
                  <p role="note" className="mt-2 rounded-md border border-border px-3 py-2 text-xs">
                    {textoRecebidosOutroDia(resultado.recebidosOutroDia)}: entraram neste turno.
                  </p>
                )}
                <Button type="button" className="mt-4 w-full" onClick={encerrarConferencia}>Concluir</Button>
              </>
            )}
          </Card>
        </div>
      )}

      {/* AE-11: "Receber do entregador" de dentro do fechamento. Fica FORA do fundo do fechamento (o clique não fecha a
          contagem) e por cima dele (a gaveta é z-50). Depois de receber, a tela de trás e o aviso releem. */}
      {acertoAberto && (
        <AcertoGaveta
          entregadorId={null}
          comSeletor
          aoFechar={() => setAcertoAberto(false)}
          aoConferir={conferirDoFechamento}
          aoMudar={() => {
            onChange();
            lerNaRua();
          }}
        />
      )}
    </>
  );
}
