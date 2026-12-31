'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { avisarEstornoGogem } from '@/lib/estorno-gogem';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SeletorProduto, type SelecaoProduto } from '@/components/pdv/seletor-produto';
import { DetalheEntregadorDoCanal } from '@/components/delivery/logistica-canal';
import { LinhaDoTempoPedido } from '@/components/delivery/linha-do-tempo-pedido';
import { ondeSaiu } from '@/lib/reimpressao';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';
import { avisarComprovante } from '@/lib/comprovante';
import { ItensDoPedido } from './itens-do-pedido';
import { horaCurta, textoDoOutroPedido } from '@/lib/pedido-repetido';
import { ItensDaPerda, type MarcaDaPerda } from './itens-da-perda';
import { MotivoDoCancelamento, useMotivoDoCancelamento } from './motivo-do-cancelamento';
import { AlteracaoDoPedido } from './alteracao-do-pedido';
import { MudarHorarioGaveta } from './mudar-horario-gaveta';
import { ehPausaDeCancelar } from '@/lib/pausa-de-cancelar';
import { ehPausaDoEndereco } from '@/lib/pausa-do-endereco';
import { ehPausaDoPagamento } from '@/lib/pausa-do-pagamento';
import { textoDoTelefone } from '@/lib/telefone-do-pedido';
import { canalDoPedidoDoDelivery } from '@/lib/preco-do-canal';
import { numerosDoCartao } from '@/lib/numero-do-pedido';
import { descontoEmLinhas } from '@/lib/descontos-do-pedido';
import { nadaAReceberNaPorta, pedidoSemCusto } from '@/lib/valor-na-porta';

// Os canais em que quem manda no pedido é a plataforma: o Regem não altera (a mesma lista do servidor,
// `CANAIS_SEM_ALTERACAO` em `backend/src/modules/pedido-alterado/pedido-alterado.ts`).
const CANAIS_SEM_ALTERACAO = ['ifood', '99food', 'keeta', 'rappi'];
// O nome do banco do Pix no diálogo "Tirar e devolver" (EP-9) — os mesmos três gateways do estorno (`GATEWAYS_DO_PIX`).
const NOME_DO_GATEWAY: Record<string, string> = { mercadopago: 'Mercado Pago', pagseguro: 'PagBank', rede: 'Rede' };
// O id de cada "Salvar alteração": a mesma alteração mandada duas vezes (clique duplo, rede que caiu) entra uma vez.
const novoIdAlteracao = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

/* eslint-disable @typescript-eslint/no-explicit-any */
const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const hora = (d: any) =>
  d ? new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
// Data + hora (encomenda pode ser p/ dias à frente → mostrar a data junto).
const dataHora = (d: any) =>
  d
    ? new Date(d).toLocaleString('pt-BR', {
        day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
      })
    : '';
const STATUS_LABEL: Record<string, string> = {
  novo: 'Novo', confirmado: 'Em produção', pronto: 'Pronto',
  despachado: 'Em rota', concluido: 'Concluído', cancelado: 'Cancelado',
};

// Painel flutuante com o pedido completo + ações: reimprimir, alterar, cancelar.
export function PedidoDetalhe({
  pedido: p,
  onClose,
  onChanged,
  modoInicial,
}: {
  pedido: any;
  onClose: () => void;
  onChanged: () => void;
  modoInicial?: 'view' | 'alterar' | 'liberar';
}) {
  // Abre já em "alterar" quando o botão "Editar pedido" pede — mas só se o pedido for
  // realmente editável (status + canal); senão cai em 'view' (não abre edição indevida).
  const editavel =
    ['confirmado', 'pronto'].includes(p.status) && !CANAIS_SEM_ALTERACAO.includes(String(p.canal ?? '').toLowerCase());
  // A trava do pedido enquanto o cliente altera (mig 517): o servidor manda até quando ela vale; passou, o pedido segue.
  // A gaveta abre por um clique (sem desenho no servidor), então ler o relógio aqui não muda o primeiro render (V35).
  const travado =
    !!p.travadoAte && ['confirmado', 'pronto'].includes(p.status) && new Date(p.travadoAte).getTime() > Date.now();
  // C12: a pausa do cancelamento pedido pelo cliente (`mockups/regem-cancelamento-pelo-cliente.html`): a equipe cancela ou
  // segue com o pedido — o "Liberar" vira "Seguir com o pedido" e o motivo é a mensagem que o cliente recebe.
  const pausaDeCancelar = travado && ehPausaDeCancelar(p.travaQuer);
  // O pedido do Anota AI que parece fora da área (mig 652): a equipe confere e libera, ou cancela. O cliente não recebe nada sozinho.
  const pausaDoEndereco = travado && ehPausaDoEndereco(p.travaQuer);
  // TR-9: o cliente está pagando no Pix — só a saída espera; liberar cancela o Pix e ele paga como estava.
  const pausaDoPagamento = travado && ehPausaDoPagamento(p.travaQuer);
  const [modo, setModo] = useState<'view' | 'cancelar' | 'alterar' | 'perda' | 'liberar' | 'devolver'>(
    modoInicial === 'alterar' && editavel ? 'alterar' : modoInicial === 'liberar' && travado ? 'liberar' : 'view',
  );
  const [busy, setBusy] = useState(false);
  // "Mudar o horário" do pedido agendado (mig 455): a gaveta.
  const [mudarHorario, setMudarHorario] = useState(false);
  // cancelar
  const aoCancelar = useMotivoDoCancelamento(p, modo === 'cancelar'); // "Por quê?", com a conta de quem não busca (mig 629)
  const [motivo, setMotivo] = useState('');
  const [senha, setSenha] = useState('');
  const campoSenha = useSenhaSemSalvar(); // o navegador não oferece guardar a senha do gestor (PC da loja)
  // mig 128 — destino do insumo já baixado ao cancelar: reutilizado x perda.
  const [reaproveitado, setReaproveitado] = useState(true);
  // Perda parcial (28/10/2026): os itens marcados como perdidos (null = a lista ainda não carregou).
  const [perda, setPerda] = useState<MarcaDaPerda[] | null>(null);
  // alterar — itens
  const [itens, setItens] = useState<any[] | null>(null);
  const [remover, setRemover] = useState<Set<string>>(new Set());
  const [adicionar, setAdicionar] = useState<{ produtoId: string; label: string; observacao?: string; variacaoId?: string; complementos?: string[] }[]>([]);
  // alterar — endereço
  const [bairros, setBairros] = useState<any[]>([]);
  // Endereço no editar: canais integrados (Anota Aí / Cardápio Web) guardam só o
  // endereço COMBINADO em `p.endereco` (os campos estruturados vêm vazios) — por isso o
  // "Alterar" não puxava o endereço deles (só puxava do Regem, que preenche os campos).
  // Fallback: se não há nenhum campo estruturado, usa o combinado na linha da rua.
  const semEstruturado = !(p.enderecoRua || p.enderecoNumero || p.enderecoBairro);
  const [endRua, setEndRua] = useState(p.enderecoRua ?? (semEstruturado ? (p.endereco ?? '') : ''));
  const [endNum, setEndNum] = useState(p.enderecoNumero ?? '');
  const [endBairro, setEndBairro] = useState(p.enderecoBairro ?? '');
  const [endBairroId, setEndBairroId] = useState('');
  const [endRef, setEndRef] = useState(p.enderecoReferencia ?? '');
  const [endEditado, setEndEditado] = useState(false);
  // alterar — troco (pedido pago em dinheiro na entrega) e o id do "Salvar" (mig 362)
  const pagaEmDinheiro =
    !p.pago &&
    (/dinheiro/i.test(String(p.formaPagamento ?? '')) ||
      (Array.isArray(p.pagamentos) && p.pagamentos.some((x: any) => !x?.prepago && /dinheiro/i.test(String(x?.rotulo ?? '')))));
  const [troco, setTroco] = useState(p.trocoPara != null && Number(p.trocoPara) > 0 ? String(Number(p.trocoPara)) : '');
  const [trocoEditado, setTrocoEditado] = useState(false);
  const [idAlteracao, setIdAlteracao] = useState(novoIdAlteracao);
  // EP-9 (mig 557 — `mockups/regem-estorno-parcial-pix.html`, "A equipe também tira e devolve"): a prévia do servidor (o
  // valor que volta no Pix pelos itens marcados) e, quando a devolução automática não vale, o porquê (salvar sem devolver).
  const [devolucao, setDevolucao] = useState<{ valor: number; desconto: number; provedor: string | null; totalDepois: number } | null>(null);
  const [semDevolucao, setSemDevolucao] = useState<{ motivo: string; mensagem: string } | null>(null);

  // 99food/iFood NÃO podem ser alterados: o marketplace controla o pedido e alterar
  // localmente dessincroniza. Os demais (Regem / Anota Aí / Cardápio Web) podem. (= editavel)
  const podeAlterar = editavel;
  const finalizado = ['concluido', 'cancelado'].includes(p.status);
  // O canal, o cliente ou o sistema cancelou e ninguém disse o que se perdeu: o "Registrar perda" (28/10/2026).
  const perdaPendente = p.status === 'cancelado' && !!p.comandaId && p.estoqueReaproveitado == null;

  const carregarItens = useCallback(async () => {
    try {
      setItens((await api.itensDelivery(p.id)) as any[]);
    } catch {
      setItens([]);
    }
  }, [p.id]);

  useEffect(() => {
    if (modo === 'alterar') {
      if (itens === null) carregarItens();
      if (bairros.length === 0) api.bairrosDelivery().then((b: any) => setBairros(b as any[])).catch(() => {});
    }
  }, [modo, itens, bairros.length, carregarItens]);

  // Taxa prevista ao escolher um bairro cadastrado.
  const taxaPrevista = endBairroId ? Number(bairros.find((b) => b.id === endBairroId)?.taxa ?? 0) : null;

  // "Liberar o pedido" (mig 517, TR-4): o pedido segue como estava; a nuvem descarta a mudança e avisa o cliente.
  async function liberar() {
    setBusy(true);
    try {
      const r = await api.liberarAlteracaoDelivery(p.id, { senha, motivo: motivo.trim() });
      if (r.liberadas > 0)
        toast.success(
          pausaDeCancelar
            ? 'O pedido segue: o cliente recebe a sua mensagem pelo WhatsApp.'
            : pausaDoEndereco
              ? `Endereço conferido${r.liberadoPor ? ` por ${r.liberadoPor}` : ''}: a cozinha segue com o pedido.`
              : `Pedido liberado${r.liberadoPor ? ` por ${r.liberadoPor}` : ''}: segue como estava.`,
        );
      else toast.info(r.mensagem || 'O pedido já não estava travado.');
      setSenha('');
      setMotivo('');
      setModo('view');
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível liberar o pedido.');
    } finally {
      setBusy(false);
    }
  }

  async function reimprimir() {
    setBusy(true);
    try {
      const res: any = await api.reimprimirDelivery(p.id);
      if (res && typeof res === 'object' && res.enfileirados === 0) {
        toast.error(res.aviso || 'Nenhuma impressora disponível.');
      } else if (res?.aviso) {
        toast.info(res.aviso);
      } else {
        toast.success(`Via reenviada à impressão.${ondeSaiu(res)}`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao reimprimir');
    } finally {
      setBusy(false);
    }
  }

  // Bloco 3: o entregador ligou dizendo que não consegue falar com o cliente — o cliente recebe pelo WhatsApp que o
  // entregador está com o pedido, com o link de onde ele está (o contato do entregador só se ele autorizou no app).
  // Só no pedido de entrega a caminho, do canal do Regem: iFood, 99 e os integrados falam pelo app deles.
  const canalDoRegem = !['ifood', '99food', 'keeta', 'anotaai', 'cardapio_web', 'rappi', 'totem', 'gogem'].includes(
    String(p.canal ?? '').toLowerCase(),
  );
  const podeSemContato = p.tipo === 'entrega' && p.status === 'despachado' && canalDoRegem && !!p.clienteTelefone;

  // PEDIDO IGUAL em até 30 min (mig 360): o pedido de fora que chegou igual a outro do mesmo cliente. A equipe confirma
  // com o cliente e toca em "São dois pedidos" (o aviso sai do painel e do KDS); se foi engano, "Cancelar este".
  const [repetidoOk, setRepetidoOk] = useState<{ porNome: string | null; em: string } | null>(null);
  const marcaRepetido = p.repetido ?? null;
  const okRepetido = repetidoOk ?? marcaRepetido?.ok ?? null;
  async function confirmarRepetido() {
    setBusy(true);
    try {
      const r: any = await api.confirmarPedidoRepetido(p.id);
      setRepetidoOk(r?.repetido?.ok ?? { porNome: null, em: new Date().toISOString() });
      toast.success('Confirmado: são dois pedidos. O aviso saiu do KDS.');
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível confirmar.');
    } finally {
      setBusy(false);
    }
  }

  async function semContato() {
    setBusy(true);
    try {
      const r: any = await api.semContatoDelivery(p.id);
      if (r?.pelaNuvem) toast.success('Pedido à nuvem: o cliente recebe o aviso pelo WhatsApp em instantes.');
      else if (r?.saiu) toast.success('Cliente avisado pelo WhatsApp: o entregador está tentando falar com ele.');
      else toast.error(`O aviso não saiu: ${r?.motivo ?? 'tente de novo'}.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível avisar o cliente.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmarCancelamento() {
    if (!senha.trim()) return toast.error('Informe a senha do gestor.');
    setBusy(true);
    try {
      const r: any = await api.cancelarDelivery(p.id, aoCancelar.escolha.motivo || undefined, senha, reaproveitado, reaproveitado ? null : perda, aoCancelar.escolha.naoRetirou);
      toast.success(r?.estoqueAviso ? `Pedido cancelado. ${r.estoqueAviso}` : 'Pedido cancelado.');
      avisarEstornoGogem(r);
      avisarComprovante(r);
      onChanged();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao cancelar');
    } finally {
      setBusy(false);
    }
  }

  async function registrarPerda() {
    if (!senha.trim()) return toast.error('Informe a senha do gestor.');
    if (!perda) return toast.error('Espere a lista dos itens carregar.');
    setBusy(true);
    try {
      const r: any = await api.registrarPerdaDelivery(p.id, perda, senha);
      toast.success(r?.aviso ?? 'Perda registrada.');
      onChanged();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao registrar a perda');
    } finally {
      setBusy(false);
    }
  }

  function toggleRemover(id: string) {
    setSemDevolucao(null);
    setRemover((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  function addProduto(s: SelecaoProduto) {
    setAdicionar((a) => [...a, { produtoId: s.produtoId, label: s.label, observacao: s.observacao, variacaoId: s.variacaoId, complementos: s.complementos }]);
  }

  // EP-9: só tirar itens de pedido pago no Pix do cardápio → o servidor diz se a devolução automática vale e quanto volta.
  const soTiraDoPagoNoPix = () =>
    remover.size > 0 && adicionar.length === 0 && !endEditado && !trocoEditado && !!p.pago && String(p.canal ?? '').toLowerCase() === 'cardapio';

  async function salvarAlteracao() {
    if (remover.size === 0 && adicionar.length === 0 && !endEditado && !trocoEditado)
      return toast.error('Nenhuma mudança para salvar.');
    const trocoNum = troco.trim() ? Number(troco.replace(',', '.')) : null;
    if (trocoEditado && trocoNum != null && !(trocoNum >= 0)) return toast.error('Informe o troco em reais (ex.: 50), ou deixe vazio para "sem troco".');
    // ERR-1473: nada de "salvar sem devolver" — o servidor recusa o pedido pago que mudaria de valor (PAGO_ONLINE). Quando a
    // devolução não vale para estes itens, a tela para no aviso com o caminho que ele aceita (cancelar e refazer).
    if (soTiraDoPagoNoPix()) {
      setBusy(true);
      try {
        const r = await api.previaDevolucaoPixDelivery(p.id, [...remover]);
        if (r.aplica && r.ok) {
          setSemDevolucao(null);
          setDevolucao({ valor: r.valor, desconto: r.desconto, provedor: r.provedor, totalDepois: r.totalDepois });
          setSenha('');
          setModo('devolver');
          return;
        }
        if (r.aplica && !r.ok) {
          setSemDevolucao({ motivo: r.motivo, mensagem: r.mensagem });
          return;
        }
      } catch (e) {
        // Sem a prévia, não se salva calado: a equipe não saberia que o Pix ficou sem devolver.
        toast.error(e instanceof Error ? `Não deu para conferir a devolução no Pix: ${e.message}` : 'Não deu para conferir a devolução no Pix. Tente de novo.');
        return;
      } finally {
        setBusy(false);
      }
    }
    setBusy(true);
    try {
      const r: any = await api.alterarDelivery(p.id, {
        idAlteracao,
        remover: [...remover],
        adicionar: adicionar.map((a) => ({ produtoId: a.produtoId, quantidade: 1, observacao: a.observacao, variacaoId: a.variacaoId, complementos: a.complementos })),
        endereco: endEditado
          ? { rua: endRua.trim(), numero: endNum.trim(), bairro: endBairro.trim(), bairroId: endBairroId || undefined, referencia: endRef.trim() }
          : undefined,
        ...(trocoEditado ? { trocoPara: trocoNum } : {}),
      });
      if (r?.pedida) {
        // Tela da nuvem de loja com servidor ligado (mig 362): quem aplica é o servidor da loja.
        toast.info('Alteração enviada ao servidor da loja: ela aparece aqui quando a loja aplicar (em até 2 minutos).');
      } else {
        const vias = Array.isArray(r?.alteracao?.vias) ? r.alteracao.vias.length : 0;
        const cozinha = remover.size > 0 || adicionar.length > 0;
        toast.success(
          `Pedido alterado.${vias ? ` Saiu a via "PEDIDO ALTERADO" em ${vias === 1 ? '1 impressora' : `${vias} impressoras`}.` : ' Nenhuma via saiu: confira as impressoras.'}${cozinha ? ' A cozinha recebeu o aviso.' : ''}`,
        );
      }
      setIdAlteracao(novoIdAlteracao());
      onChanged();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao alterar');
    } finally {
      setBusy(false);
    }
  }

  // EP-9: "Tirar e devolver R$ X" — a senha do gerente e o valor que o diálogo mostrou; a gravação confere centavo a centavo.
  async function tirarEDevolver() {
    if (!devolucao) return;
    if (!senha.trim()) return toast.error('Informe a senha do gerente.');
    setBusy(true);
    try {
      const r: any = await api.alterarDelivery(p.id, { idAlteracao, remover: [...remover], devolverNoPix: devolucao.valor, senha });
      toast.success(
        r?.pedida
          ? `Mudança enviada ao servidor da loja: quando ela aplicar, a devolução de ${brl(devolucao.valor)} sai pelo Regem.`
          : `Item tirado. A devolução de ${brl(devolucao.valor)} no Pix está a caminho: a situação aparece no pedido.`,
      );
      setIdAlteracao(novoIdAlteracao());
      setSenha('');
      setDevolucao(null);
      onChanged();
      onClose();
    } catch (e) {
      // 409 VALOR_DA_DEVOLUCAO (o valor mudou) ou DEVOLUCAO_PIX (não vale mais): nada foi alterado — volta para conferir.
      toast.error(e instanceof Error ? e.message : 'Não foi possível tirar o item.');
      setModo('alterar');
    } finally {
      setBusy(false);
    }
  }

  function escolherBairro(id: string) {
    setEndBairroId(id);
    setEndEditado(true);
    const b = bairros.find((x) => x.id === id);
    if (b) setEndBairro(b.nome);
  }

  const enderecoFmt = p.enderecoRua
    ? `${p.enderecoRua}${p.enderecoNumero ? `, ${p.enderecoNumero}` : ''}${p.enderecoBairro ? ` · ${p.enderecoBairro}` : ''}`
    : p.endereco;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/50 p-4" onClick={onClose}>
      <Card className="my-6 max-h-[90vh] w-full max-w-2xl overflow-y-auto p-5 sm:p-6" onClick={(e) => e.stopPropagation()}>
        {/* Cabeçalho */}
        <div className="flex items-center gap-2">
          <h3 className="font-display text-base font-bold">
            {p.grupoCanal === 'totem' ? `Senha ${numerosDoCartao(p).principal}` : (p.displayId ?? 'Pedido')}
          </h3>
          {p.alterado && <span className="rounded bg-warn/15 px-1.5 py-0.5 text-[11px] font-bold text-warn">ALTERADO</span>}
          <span className="ml-auto font-mono text-sm font-bold">{brl(Number(p.total))}</span>
        </div>

        {/* ===== VIEW ===== */}
        {modo === 'view' && (
          <>
            {/* CLIENTE ALTERANDO (mig 517, TR-2/TR-4): a cozinha segura o pedido até o cliente responder; quem precisa
                seguir (o entregador chegou, o cliente sumiu) libera com a senha e o motivo. */}
            {pausaDeCancelar && (
              <div role="status" className="mt-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm" data-pedido-travado data-pausa-de-cancelar>
                <p className="font-bold text-warn">⏸ O cliente pediu para cancelar este pedido pelo WhatsApp</p>
                <p className="text-foreground">
                  A cozinha está segurando o pedido. Decida: cancelar (o Pix pago volta sozinho) ou seguir com o pedido (o cliente recebe a sua mensagem).
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      aoCancelar.setDetalhe('pedido do cliente');
                      setModo('cancelar');
                    }}
                    disabled={busy}
                  >
                    Cancelar o pedido
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setModo('liberar')} disabled={busy}>
                    Seguir com o pedido
                  </Button>
                </div>
              </div>
            )}
            {pausaDoEndereco && (
              <div role="status" className="mt-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm" data-pedido-travado data-pausa-do-endereco>
                <p className="font-bold text-warn">⏸ Confira o endereço: parece fora da área de entrega</p>
                <p className="text-foreground">
                  A cozinha espera até {hora(p.travadoAte)}; depois, o pedido segue. Se a loja entrega nesse endereço, libere. Se não entrega, fale com
                  o cliente antes de cancelar.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setModo('liberar')} disabled={busy}>
                    Liberar o pedido
                  </Button>
                  <Button type="button" size="sm" variant="destructive" onClick={() => setModo('cancelar')} disabled={busy}>
                    Cancelar o pedido
                  </Button>
                </div>
              </div>
            )}
            {pausaDoPagamento && (
              <div role="status" className="mt-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm" data-pedido-travado data-pausa-do-pagamento>
                <p className="font-bold text-warn">⏸ O cliente está pagando este pedido no Pix</p>
                <p className="text-foreground">
                  Não despache até o pagamento cair (até {hora(p.travadoAte)}). A cozinha pode terminar o preparo. Quando cair, o pedido sai com
                  &quot;não cobrar&quot;; sem o pagamento, segue como estava.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setModo('liberar')} disabled={busy}>
                    Liberar o pedido
                  </Button>
                </div>
              </div>
            )}
            {travado && !pausaDeCancelar && !pausaDoEndereco && !pausaDoPagamento && (
              <div role="status" className="mt-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm" data-pedido-travado>
                <p className="font-bold text-warn">⏸ O cliente está alterando este pedido pelo WhatsApp</p>
                <p className="text-foreground">
                  {p.travaQuer ? <>Quer: {p.travaQuer}. </> : null}A cozinha está segurando o pedido até ele confirmar, desistir ou às{' '}
                  {hora(p.travadoAte)}.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setModo('liberar')} disabled={busy}>
                    Liberar o pedido
                  </Button>
                </div>
              </div>
            )}
            {/* Pedido igual (mig 360): aberto → o aviso com as duas saídas; confirmado → quem confirmou e quando. */}
            {marcaRepetido && !okRepetido && !finalizado && (
              <div role="status" className="mt-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm" data-repetido>
                <p className="font-bold text-warn">
                  ⚠ Possível repetido do {textoDoOutroPedido(marcaRepetido)}
                </p>
                <p className="text-foreground">Mesmo cliente, mesmos itens. Confirme com o cliente antes de produzir.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" size="sm" onClick={confirmarRepetido} disabled={busy}>
                    São dois pedidos
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setModo('cancelar')} disabled={busy}>
                    Cancelar este
                  </Button>
                </div>
              </div>
            )}
            {marcaRepetido && okRepetido && (
              <p className="mt-3 rounded-lg bg-ok/10 px-3 py-2 text-xs font-semibold text-ok" data-repetido-ok>
                ✓ Confirmado com o cliente: são dois pedidos ({okRepetido.porNome || 'equipe'}, {horaCurta(okRepetido.em)}).
              </p>
            )}
            {/* Pedido alterado (mig 362): o que mudou, antes → agora, as vias e se a cozinha viu. */}
            {(p.alterado || editavel) && <AlteracaoDoPedido pedidoId={p.id} versao={p.alteradoEm ?? null} silencioso={!p.alterado} />}
            <div className="mt-2 space-y-1 text-sm">
              <p className="flex flex-wrap items-center gap-1.5">
                <span>{p.tipo === 'retirada' ? '🏪' : '🛵'}</span>
                <span className="font-medium capitalize">{p.tipo}</span>
                {STATUS_LABEL[p.status] && (
                  <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground">{STATUS_LABEL[p.status]}</span>
                )}
                {p.numero != null && <span className="text-xs text-muted-foreground">#{p.numero}</span>}
                {p.canal === '99food' && p.tipo === 'retirada' && (p.codigoRetirada ?? p.raw?.takeaway_code) && (
                  <span
                    className="rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-primary"
                    title="Código de retirada da 99Food — confira com o cliente antes de entregar"
                  >
                    Código de retirada {p.codigoRetirada ?? p.raw?.takeaway_code}
                  </span>
                )}
                <span className="ml-auto font-mono text-[11px] text-muted-foreground">{dataHora(p.criadoEm)}</span>
              </p>
              <p className="font-medium">
                {p.clienteNome ?? 'Cliente'}
                {textoDoTelefone(p) ? <span className="font-normal text-muted-foreground"> · 📞 {textoDoTelefone(p)}</span> : null}
              </p>
              {enderecoFmt && <p className="text-muted-foreground">📍 {enderecoFmt}{p.enderecoReferencia ? ` (${p.enderecoReferencia})` : ''}</p>}
              {/* A observação GERAL do pedido (mig 346): o recado do cliente ("interfone ruim, ligar ao chegar"). */}
              {p.observacao && (
                <p className="break-words rounded-md border border-warn/40 bg-warn/10 px-2 py-1 text-sm">
                  <span className="font-semibold">📝 Observação do pedido:</span> {p.observacao}
                </p>
              )}
              {/* O pedido que o prêmio, o cupom ou o cashback cobriu inteiro não tem forma de pagamento (25/12/2026). */}
              {pedidoSemCusto(p) ? (
                <p className="text-xs font-bold text-ok">Sem custo: nada a cobrar</p>
              ) : (
                <p className="text-xs">
                  {nadaAReceberNaPorta(p) ? <span className="font-bold text-ok">Pago</span> : <span className="font-bold text-warn">Paga na entrega</span>}
                  {p.formaPagamento ? ` · ${p.formaPagamento}` : ''}
                  {p.trocoPara != null && Number(p.trocoPara) > 0 ? ` · troco p/ ${brl(Number(p.trocoPara))}` : ''}
                </p>
              )}
              {p.entregadorNome && p.logistica?.modo !== 'logistica_canal' && (
                <p className="text-xs font-medium">🛵 {p.entregadorNome}{p.entregadorTelefone ? ` · 📞 ${p.entregadorTelefone}` : ''}</p>
              )}
              <DetalheEntregadorDoCanal
                l={p.logistica}
                codigoColeta={p.canal === '99food' && p.logistica?.modo === 'logistica_canal' ? p.raw?.handover_code ?? null : null}
              />
              {p.agendamento && <p className="text-xs text-info">🗓 agendado p/ {dataHora(p.agendamento)}</p>}
              {/* Pedido agendado (mig 455, G6): a loja muda o horário a qualquer momento antes de sair. */}
              {p.retiradaTipo === 'agendado' && ['novo', 'confirmado'].includes(p.status) && (
                <button type="button" className="text-xs font-semibold text-primary underline underline-offset-2" onClick={() => setMudarHorario(true)}>
                  Mudar o horário
                </button>
              )}
              {mudarHorario && (
                <MudarHorarioGaveta
                  pedido={p}
                  aoFechar={() => setMudarHorario(false)}
                  aoMudar={() => {
                    setMudarHorario(false);
                    onChanged();
                  }}
                />
              )}
              {p.cupom && <p className="text-xs text-muted-foreground">🎟 cupom {p.cupom}</p>}
            </div>

            {/* Itens — como no Anota AI (dono, 28/10/2026): o produto em negrito e, embaixo, recuadas, as escolhas (uma
                por linha) e a observação; o valor por linha. */}
            <div className="mt-3 border-t border-border pt-2">
              <ItensDoPedido
                itens={Array.isArray(p.itens) ? p.itens : []}
                valor={(it) => (it.precoUnitario != null ? Number(it.precoUnitario) * Number(it.quantidade ?? 1) : null)}
              />
            </div>

            {/* Totais */}
            <div className="mt-2 space-y-0.5 border-t border-border pt-2 text-xs text-muted-foreground">
              {descontoEmLinhas(p).map((d) => (
                <div key={d.rotulo} className="flex justify-between gap-2"><span>{d.rotulo}</span><span className="whitespace-nowrap">- {brl(d.valor)}</span></div>
              ))}
              {Number(p.taxaEntrega) > 0 && (
                <div className="flex justify-between"><span>Taxa de entrega</span><span>{brl(Number(p.taxaEntrega))}</span></div>
              )}
              <div className="flex justify-between text-sm font-bold text-foreground"><span>Total</span><span>{brl(Number(p.total))}</span></div>
            </div>

            {/* O que aconteceu com o pedido e o que foi enviado ao canal e ao cliente */}
            <LinhaDoTempoPedido pedidoId={p.id} />

            {/* Ações (ícones) */}
            <div className="mt-4 flex flex-wrap gap-2">
              <IconBtn icon="🖨" label="Reimprimir" onClick={reimprimir} disabled={busy || !p.comandaId} />
              {podeAlterar && <IconBtn icon="✏️" label="Alterar" onClick={() => setModo('alterar')} disabled={busy} />}
              {podeSemContato && <IconBtn icon="📵" label="Sem contato" onClick={semContato} disabled={busy} />}
              {!finalizado && <IconBtn icon="✕" label="Cancelar" tone="destructive" onClick={() => setModo('cancelar')} disabled={busy} />}
              {perdaPendente && <IconBtn icon="🗑️" label="Registrar perda" tone="destructive" onClick={() => setModo('perda')} disabled={busy} />}
            </div>
            {perdaPendente && (
              <p className="mt-2 text-xs text-muted-foreground">
                Este pedido foi cancelado fora da loja (canal, cliente ou sistema): se algo já tinha sido feito, use
                <strong className="text-foreground"> Registrar perda</strong> para tirar do estoque o que se perdeu.
              </p>
            )}
            <Button type="button" variant="ghost" className="mt-2 w-full" onClick={onClose}>Fechar</Button>
          </>
        )}

        {/* ===== LIBERAR O PEDIDO (mig 517, TR-4) ===== */}
        {modo === 'liberar' && (
          <div className="mt-3" data-liberar-pedido>
            {pausaDeCancelar ? (
              <p className="rounded-lg bg-warn/10 px-3 py-2 text-sm font-medium text-foreground">
                A pausa acaba e o pedido segue <strong>como estava</strong>. O cliente recebe pelo WhatsApp a mensagem que você escrever — diga
                por que o pedido não foi cancelado.
              </p>
            ) : pausaDoEndereco ? (
              <p className="rounded-lg bg-warn/10 px-3 py-2 text-sm font-medium text-foreground">
                O endereço foi conferido e a cozinha segue com o pedido. O cliente não recebe nenhuma mensagem.
              </p>
            ) : pausaDoPagamento ? (
              <p className="rounded-lg bg-warn/10 px-3 py-2 text-sm font-medium text-foreground">
                O Pix é cancelado e o pedido sai <strong>como estava</strong>: o entregador cobra na entrega. O cliente recebe o aviso. Se ele já
                tiver pago, o valor volta sozinho para a conta dele.
              </p>
            ) : (
              <p className="rounded-lg bg-warn/10 px-3 py-2 text-sm font-medium text-foreground">
                O pedido segue <strong>como estava</strong>, sem a mudança. A mudança é descartada, o Pix do item é cancelado se houver um aberto
                (nada é cobrado) e o cliente recebe o aviso de que a loja seguiu com o pedido como estava.
              </p>
            )}
            <div className="mt-3 space-y-3">
              <div className="space-y-1">
                <Label htmlFor="pedido-liberar-motivo" className="text-xs">
                  {pausaDeCancelar ? 'Mensagem ao cliente (vai também para o histórico)' : 'Motivo (vai para o histórico)'}
                </Label>
                <Input
                  id="pedido-liberar-motivo"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  maxLength={200}
                  placeholder={pausaDeCancelar ? 'Ex.: o seu pedido já estava saindo e não conseguimos cancelar' : pausaDoEndereco ? 'Ex.: a loja entrega nessa rua' : 'Ex.: o entregador já está aqui'}
                  autoFocus
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pedido-liberar-senha" className="text-xs">Senha de quem libera (presidente, gerente ou supervisão)</Label>
                <Input {...campoSenha} id="pedido-liberar-senha" aria-label="Senha de quem libera (presidente, gerente ou supervisão)" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="senha de quem libera" />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="flex-1" onClick={() => setModo('view')} disabled={busy}>
                Voltar
              </Button>
              <Button type="button" variant="destructive" className="flex-1" onClick={liberar} disabled={busy || !motivo.trim() || !senha}>
                {pausaDeCancelar ? 'Seguir com o pedido' : 'Liberar o pedido'}
              </Button>
            </div>
          </div>
        )}

        {/* ===== CANCELAR ===== */}
        {modo === 'cancelar' && (
          <div className="mt-3">
            <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
              Confirmar cancelamento? Esta ação não pode ser desfeita: a venda é estornada, a cozinha é avisada e o pedido não pode ser reaberto.
            </p>
            <div className="mt-3 space-y-3">
              <MotivoDoCancelamento id="pedido-cancelar-motivo" m={aoCancelar} exemplo="Ex.: cliente desistiu" />
              <div className="space-y-1">
                <Label htmlFor="pedido-cancelar-senha" className="text-xs">Senha de quem libera (presidente, gerente ou supervisão)</Label>
                <Input {...campoSenha} id="pedido-cancelar-senha" aria-label="Senha de quem libera (presidente, gerente ou supervisão)" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="senha de quem libera" />
              </div>
            </div>
            {/* Só o pedido já aceito tem cozinha: perda baixa o insumo do estoque (se a produção
                começou); reutilizado deixa no estoque. O servidor responde o que aconteceu. */}
            {['confirmado', 'pronto', 'despachado', 'entregue'].includes(p.status) && (
              <div className="mt-3 space-y-1.5">
                <p className="text-xs font-medium">O que aconteceu com os insumos deste pedido?</p>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    aria-pressed={reaproveitado}
                    onClick={() => setReaproveitado(true)}
                    className={`flex-1 rounded-md border px-2 py-1.5 text-xs font-medium ${reaproveitado ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground'}`}
                  >
                    ♻️ Reutilizados (ficam no estoque)
                  </button>
                  <button
                    type="button"
                    aria-pressed={!reaproveitado}
                    onClick={() => setReaproveitado(false)}
                    className={`flex-1 rounded-md border px-2 py-1.5 text-xs font-medium ${!reaproveitado ? 'border-destructive bg-destructive/10 text-destructive' : 'border-border text-muted-foreground'}`}
                  >
                    🗑️ Perda (saem do estoque)
                  </button>
                </div>
                {/* Perda parcial (dono, 28/10/2026): o que não se perdeu, desmarca-se. */}
                {!reaproveitado && <ItensDaPerda pedidoId={p.id} onChange={setPerda} />}
              </div>
            )}
            <div className="mt-4 flex gap-2">
              <Button type="button" variant="ghost" className="flex-1" onClick={() => setModo('view')}>Voltar</Button>
              <Button type="button" className="flex-1 bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={confirmarCancelamento} disabled={busy}>
                {busy ? '…' : 'Confirmar cancelamento'}
              </Button>
            </div>
          </div>
        )}

        {/* ===== REGISTRAR PERDA (pedido cancelado fora da loja) ===== */}
        {modo === 'perda' && (
          <div className="mt-3 space-y-3">
            <p className="rounded-lg bg-warn/10 px-3 py-2 text-sm font-medium text-foreground">
              O pedido foi cancelado sem ninguém da loja dizer o que se perdeu. Marque o que já tinha sido feito: sai do
              estoque e vai para Estoque › Desperdício. Dá para registrar uma vez só.
            </p>
            <ItensDaPerda pedidoId={p.id} onChange={setPerda} />
            <div className="space-y-1">
              <Label htmlFor="pedido-perda-senha" className="text-xs">Senha de quem libera (presidente, gerente ou supervisão)</Label>
              <Input {...campoSenha} id="pedido-perda-senha" aria-label="Senha de quem libera (presidente, gerente ou supervisão)" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="senha de quem libera" />
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" className="flex-1" onClick={() => setModo('view')}>Voltar</Button>
              <Button type="button" className="flex-1 bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={registrarPerda} disabled={busy || !perda}>
                {busy ? '…' : 'Registrar perda'}
              </Button>
            </div>
          </div>
        )}

        {/* ===== ALTERAR ===== */}
        {modo === 'alterar' && (
          <div className="mt-3">
            <p className="mb-2 text-xs text-muted-foreground">
              Marque itens para tirar e/ou ponha novos. Ao salvar, sai a via &quot;PEDIDO ALTERADO&quot; nas impressoras que já
              imprimiram o pedido, e a cozinha recebe o aviso no KDS quando os itens mudam.
            </p>
            <div className="space-y-1">
              {itens === null && <p className="text-sm text-muted-foreground">Carregando itens…</p>}
              {itens?.length === 0 && <p className="text-sm text-muted-foreground">Sem itens.</p>}
              {itens?.map((it) => {
                const marcado = remover.has(it.id);
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => toggleRemover(it.id)}
                    className={`flex w-full items-center justify-between rounded-lg border p-2 text-left text-sm ${marcado ? 'border-destructive bg-destructive/5 line-through opacity-70' : 'border-border'}`}
                  >
                    <span>{Number(it.quantidade)}× {it.descricao}</span>
                    <span className="text-xs">{marcado ? 'remover ✕' : brl(Number(it.precoUnitario))}</span>
                  </button>
                );
              })}
            </div>

            {adicionar.length > 0 && (
              <div className="mt-2 space-y-1">
                <p className="text-xs font-semibold text-ok">A adicionar</p>
                {adicionar.map((a, i) => (
                  <div key={i} className="flex items-center justify-between rounded-lg border border-ok/40 bg-ok/5 p-2 text-sm">
                    <span>+ {a.label}</span>
                    <button type="button" className="text-xs text-destructive" onClick={() => setAdicionar((s) => s.filter((_, j) => j !== i))}>tirar</button>
                  </div>
                ))}
              </div>
            )}

            {/* Endereço da entrega (recalcula a taxa pelo bairro) */}
            {p.tipo !== 'retirada' && (
              <div className="mt-3 rounded-lg border border-border p-2.5">
                <p className="mb-2 text-xs font-semibold">Endereço da entrega</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="sm:col-span-2"><Input value={endRua} onChange={(e) => { setEndRua(e.target.value); setEndEditado(true); }} placeholder="Rua" /></div>
                  <Input value={endNum} onChange={(e) => { setEndNum(e.target.value); setEndEditado(true); }} placeholder="Número" />
                  {bairros.length > 0 ? (
                    <select value={endBairroId} onChange={(e) => escolherBairro(e.target.value)} aria-label="Bairro" className="rounded-md border border-border bg-background px-2 py-1.5 text-sm">
                      <option value="">{endBairro || 'Bairro…'}</option>
                      {bairros.map((b) => <option key={b.id} value={b.id}>{b.nome} — {brl(Number(b.taxa))}</option>)}
                    </select>
                  ) : (
                    <Input value={endBairro} onChange={(e) => { setEndBairro(e.target.value); setEndEditado(true); }} placeholder="Bairro" />
                  )}
                  <div className="sm:col-span-2"><Input value={endRef} onChange={(e) => { setEndRef(e.target.value); setEndEditado(true); }} placeholder="Referência" /></div>
                </div>
                {taxaPrevista != null && (
                  <p className="mt-1.5 text-[11px] text-muted-foreground">Taxa do bairro: <span className="font-mono font-bold text-foreground">{brl(taxaPrevista)}</span></p>
                )}
                {bairros.length === 0 && (
                  <p className="mt-1.5 text-[11px] text-muted-foreground">Cadastre bairros com taxa em Cardápio → Área de atendimento para recalcular a taxa automaticamente.</p>
                )}
              </div>
            )}

            {/* Troco (pedido pago em dinheiro na entrega): o entregador leva o troco certo do valor novo. */}
            {pagaEmDinheiro && (
              <div className="mt-3 rounded-lg border border-border p-2.5">
                <Label htmlFor="troco-alterar" className="text-xs font-semibold">Troco para (R$)</Label>
                <Input
                  id="troco-alterar"
                  inputMode="decimal"
                  value={troco}
                  onChange={(e) => { setTroco(e.target.value); setTrocoEditado(true); }}
                  placeholder="sem troco"
                  className="mt-1 max-w-[12rem]"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Pergunte ao cliente com quanto vai pagar se o valor mudou. Vazio = sem troco.
                </p>
              </div>
            )}

            <div className="mt-3" role="group" aria-labelledby="pedido-adicionar-item-rotulo">
              <Label id="pedido-adicionar-item-rotulo" className="text-xs">Adicionar item</Label>
              <div className="mt-1 max-h-64 overflow-y-auto rounded-lg border border-border p-2">
                {/* Mig 609: o item acrescentado a um pedido do cardápio digital (ou de entrega lançada à mão) cobra o preço do
                    cardápio digital; o resto, o do balcão — a grade mostra o do canal deste pedido. */}
                <SeletorProduto onAdd={addProduto} enviando={busy} canalDoPreco={canalDoPedidoDoDelivery(p.canal, p.tipo)} />
              </div>
            </div>

            <div className="mt-4 flex gap-2">
              <Button type="button" variant="ghost" className="flex-1" onClick={() => setModo('view')}>Voltar</Button>
              <Button type="button" className="flex-1" onClick={() => salvarAlteracao()} disabled={busy}>{busy ? '…' : 'Salvar alteração'}</Button>
            </div>
            {/* EP-9: pago no Pix, mas a devolução automática não vale para esta mudança — o porquê e o caminho que o servidor
                aceita (ERR-1473): cancelar (o Pix volta inteiro) e refazer; com nota, cancelar a nota antes. */}
            {semDevolucao && (
              <div role="status" className="mt-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm" data-devolucao-sem={semDevolucao.motivo}>
                <p className="font-bold text-warn">Este pedido está pago no Pix</p>
                <p className="text-foreground">{semDevolucao.mensagem}</p>
                {semDevolucao.motivo !== 'nota' && !finalizado && (
                  <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setModo('cancelar')} disabled={busy}>
                    Cancelar o pedido
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {/* ===== TIRAR E DEVOLVER (EP-9) ===== */}
        {modo === 'devolver' && devolucao && (
          <div className="mt-3" role="group" aria-labelledby="pedido-devolver-titulo" data-devolver-pix>
            <p id="pedido-devolver-titulo" className="font-display text-base font-bold">
              Tirar {(itens ?? []).filter((it) => remover.has(it.id)).map((it) => `${Number(it.quantidade)} ${it.descricao}`).join(', ') || 'os itens marcados'} do pedido {p.displayId ?? ''}?
            </p>
            <p className="mt-2 text-sm">
              Este pedido está <strong>pago no Pix</strong>. Ao confirmar, o item sai do pedido e <strong className="font-mono">{brl(devolucao.valor)}</strong> voltam para
              a conta que pagou{devolucao.provedor ? ` (${NOME_DO_GATEWAY[devolucao.provedor] ?? devolucao.provedor})` : ''}. O total fica{' '}
              <span className="font-mono">{brl(devolucao.totalDepois)}</span>.
              {devolucao.desconto > 0 ? <> É o valor dos itens menos <span className="font-mono">{brl(devolucao.desconto)}</span> do cupom.</> : null}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              É o mesmo serviço do atendente: o mesmo valor, a mesma conferência no banco e o mesmo caso se a devolução não sair.
            </p>
            <div className="mt-3 space-y-1">
              <Label htmlFor="pedido-devolver-senha" className="text-xs">Senha do gerente</Label>
              <Input {...campoSenha} id="pedido-devolver-senha" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="senha de quem libera" />
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" variant="ghost" className="flex-1" onClick={() => setModo('alterar')} disabled={busy}>Voltar</Button>
              <Button type="button" className="flex-1" onClick={tirarEDevolver} disabled={busy}>
                {busy ? '…' : `Tirar e devolver ${brl(devolucao.valor)}`}
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

function IconBtn({
  icon,
  label,
  onClick,
  disabled,
  tone,
}: {
  icon: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'destructive';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex flex-1 flex-col items-center gap-1 rounded-lg border p-2.5 text-xs font-medium disabled:opacity-40 ${
        tone === 'destructive' ? 'border-destructive/40 text-destructive hover:bg-destructive/5' : 'border-border hover:border-primary/50'
      }`}
    >
      <span className="text-lg">{icon}</span>
      {label}
    </button>
  );
}
