'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ListX, PauseCircle, Search, ShoppingBag, Users, Utensils } from 'lucide-react';
import { api, getColaboradorDaSessao, getToken, getUnidadeAtual } from '@/lib/api';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';
import { dataHoraNaLoja, hojeNaLoja } from '@/lib/hoje-na-loja';
import { rotuloSenha } from '@/lib/senha';
import { textosDasEscolhas } from '@/lib/adicionais';
import { SEM_CATEGORIA, buscarProdutos, categoriasDoBalcao, gruposPorCategoria, centavos, chaveDaCobranca, chaveDoItem, cobrancaSemVenda, conferirCobrancasDaVenda, consumoDoPedido, erroDaCobrancaSemVenda, donoDoRecebimento, formaDaMaquininha, formaDeInicio, guardarRecebimentos, juntarCobrancasDoServidor, notasSugeridas, partesForaQuePedemGestor, partesSemMaquininhaParaConfirmar, planoDaMaquininha, planoDoRecebidoFora, recebimentosGuardados, resumoDaSemVenda, rotuloDoPedidoGuardado, sessaoDaAba, vaiAMaquininha, valorDigitado, type CobrancaDaMaquininha, type RecebidoFora } from '@/lib/balcao';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { centavosDaLinha, totalDaVenda } from '@/lib/total-da-venda';
import { Shell } from '@/components/app-shell/shell';
import { Card } from '@/components/ui/card';
import { ServidorStatus } from '@/components/ui/servidor-status';
import { TotemAPagarIcone } from '@/components/pdv/totem-a-pagar-icone';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Dialogo } from '@/components/ui/sobreposto';
import { CaixaPanel } from '@/components/pdv/caixa-panel';
import { AcertosSalao } from '@/components/pdv/acertos-salao';
import { TerminalGate } from '@/components/pdv/terminal-gate';
import { BuscarCupom } from '@/components/pdv/buscar-cupom';
import { DividirConta, type PagamentoDaVenda } from '@/components/pdv/balcao/dividir-conta';
import { EditorDoItem, type EscolhaDoItem } from '@/components/pdv/balcao/editor-do-item';
import { CartaoDoProduto, CartaoDoProdutoCarregando, gradeDeProdutos as classeDaGrade, tamanhoDoCartao, type TamanhoDoCartao } from '@/components/pdv/balcao/cartao-do-produto';
import { LinhaDoPedido, type ItemDoPedido } from '@/components/pdv/balcao/linha-do-pedido';
import { IconeDaForma } from '@/components/pdv/balcao/icone-da-forma';
import { ReceberPixTransferido } from '@/components/pdv/receber-pix-transferido';
import { useAvisoDaConta } from '@/components/pdv/aviso-da-conta';
import { avisosParaMandar, type AvisoQueSeguiu } from '@/lib/aviso-da-conta';
import { chaveDoDono } from '@/lib/forma-recebida';
import { foraDeVenda, recadoDaVendaPaga, recadoForaDeVenda } from '@/lib/fora-de-venda';
import { ehPixTransferido } from '@/lib/pix-transferido';

/* eslint-disable @typescript-eslint/no-explicit-any */
const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const itensTxt = (n: number) => `${n} ${n === 1 ? 'item' : 'itens'}`;

// Pedido guardado ("em espera"): o atendente atende o próximo e volta a este depois. Vive só na
// tela — recarregar a página perde os pedidos guardados, como já perdia o pedido em andamento.
// As cobranças da maquininha da venda vão JUNTO com o pedido guardado (FIN-R2-09): antes, voltar ao pedido cobrava de novo.
// As partes recebidas POR FORA da maquininha também vão junto (FIN-R5-03, rodada 9): voltar ao pedido não as cobra.
type PedidoGuardado = { id: string; carrinho: ItemDoPedido[]; taxa: boolean; avisoDaTaxa?: AvisoQueSeguiu | null; naMesa: boolean; mesa: string; viagem: boolean; chave: string | null; tef: CobrancaDaMaquininha[]; fora?: RecebidoFora[] };
// Janela de escolhas aberta: produto novo, ou a linha `editando` do pedido.
type Seletor = { produto: any; variacoes: any[]; complementos: any[]; editando?: ItemDoPedido };

// Balcão (modelo novo, 09/10/2026 — mockups/regem-balcao.html): cardápio com busca à esquerda e o
// pedido à direita, numa tela só, sem topbar (Shell `fill`), pensada para ficar aberta o expediente
// todo. A lista de itens ocupa a altura que sobrar; valores e formas de pagamento ficam compactos.
export default function PdvPage() {
  const router = useRouter();
  const [produtos, setProdutos] = useState<any[]>([]);
  const [carregado, setCarregado] = useState(false);
  const [categorias, setCategorias] = useState<any[]>([]);
  const [catAtiva, setCatAtiva] = useState('');
  const [busca, setBusca] = useState('');
  // Ordem PESSOAL das categorias no PDV (por usuário, salva em uiPrefs.pdvOrdemCategorias).
  // NÃO altera o catálogo. `organizando` liga o modo arrastar; `dragCat` = índice arrastado.
  const [ordemPdv, setOrdemPdv] = useState<string[]>([]);
  const [organizando, setOrganizando] = useState(false);
  // O tamanho dos cartões (17/11/2026): da pessoa, gravado nas preferências como a ordem; grande é o padrão.
  const [tamanhoCartao, setTamanhoCartao] = useState<TamanhoDoCartao>('grande');
  const [dragCat, setDragCat] = useState<number | null>(null);
  const [carrinho, setCarrinho] = useState<ItemDoPedido[]>([]);
  const [destaque, setDestaque] = useState<string | null>(null); // linha que acabou de entrar/mudar
  const [taxa, setTaxa] = useState(false);
  // A regra que o lugar da loja não deixa cobrar (regras do salão, ST2): avisa ao lançar, e a venda leva o motivo de quem seguiu.
  const aviso = useAvisoDaConta();
  const [avisoDaTaxa, setAvisoDaTaxa] = useState<AvisoQueSeguiu | null>(null);
  const [formas, setFormas] = useState<any[]>([]); // formas de pagamento (cadastro)
  const [formaId, setFormaId] = useState(''); // forma selecionada (pgto único)
  const [dividindo, setDividindo] = useState(false); // janela "Dividir conta"
  const [conferindoPix, setConferindoPix] = useState(false); // janela "Receber em Pix transferido"
  const [seletor, setSeletor] = useState<Seletor | null>(null);
  const [comprovante, setComprovante] = useState<any>(null);
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  // `null` = não deu para ler a configuração do TEF (FIN-R2-11): antes a falha virava "TEF desligado" e o débito era
  // registrado sem passar pela maquininha.
  const [tefAtivo, setTefAtivo] = useState<boolean | null>(false);
  // A espera da maquininha guarda o valor DA PARCELA enviada a ela, em centavos (FIN-R6-03): na venda dividida a janela mostrava o
  // total da venda (R$ 45,90) enquanto o pinpad cobrava R$ 35,90.
  const [tefStatus, setTefStatus] = useState<{ centavos: number } | null>(null);
  const [caixa, setCaixa] = useState<any>(null); // caixa/turno aberto (ou null)
  const [recebido, setRecebido] = useState(''); // valor recebido (troco em dinheiro)
  const [encomendaAtiva, setEncomendaAtiva] = useState(false); // agendar excedente de atacado
  const [encomendaData, setEncomendaData] = useState(''); // data combinada (YYYY-MM-DD)
  const [previewEnc, setPreviewEnc] = useState<any[] | null>(null); // split por item (preview)
  // Mesa na venda do balcão: só com o módulo "Mesas e comandas" ligado na loja (a trava é do
  // servidor; aqui a opção nem aparece). Enquanto a resposta não chega, fica escondida.
  const [mesasAtivo, setMesasAtivo] = useState(false);
  const [naMesa, setNaMesa] = useState(false);
  const [mesa, setMesa] = useState('');
  // Para viagem: a marca vai na venda e a cozinha a vê no cartão e no alto da via (mig 310).
  const [viagem, setViagem] = useState(false);
  const [espera, setEspera] = useState<PedidoGuardado[]>([]);
  const [descartando, setDescartando] = useState(false);
  // A confirmação de que o restante foi recebido por outro meio (FIN-R5-03, rodada 8): a venda tem parte aprovada na maquininha
  // e o TEF desligado deixou outra parte de cartão/Pix sem ela. Guarda os pagamentos da tentativa e o resumo para o diálogo.
  // Rodada 9, o mesmo diálogo em mais dois momentos: `tef-voltou` — a parte já foi recebida por fora e o TEF voltou a ficar ligado
  // (só segue com a senha do gestor, ou o operador diz que NÃO recebeu e cobra na maquininha); `divergente` — o pagamento mudou
  // depois da marca (receba igual, ou desfaça a marca). `marcas`: as partes que a confirmação grava, ou as já gravadas.
  // Rodada 12 (FIN-R10-01, FIN-R12-01/02): `sem-venda` — há cobrança na maquininha de antes da atualização, sem venda ligada. Ninguém
  // adivinha de qual venda ela é: o aviso lista as cobranças e manda ao painel TEF (o gestor confere); nada vai à maquininha, o pedido
  // fica na tela. (O "é desta venda / é de outra venda" da rodada 11 saiu.)
  const [foraDaMaquininha, setForaDaMaquininha] = useState<{
    modo: 'confirmar' | 'tef-voltou' | 'divergente' | 'sem-venda';
    pagamentos?: PagamentoDaVenda[];
    aprovadas: { forma: string; centavos: number }[];
    semMaquininha: { forma: string; centavos: number }[];
    marcas: RecebidoFora[];
    motivo?: string;
    /** As cobranças sem venda que o servidor listou (`TEF_COBRANCA_SEM_VENDA`): hora, valor, forma e NSU para o gestor conferir. */
    semVenda?: { id: string; valor: number; forma: string; status: string; criadoEm?: string; nsu?: string | null }[];
  } | null>(null);
  const [senhaFora, setSenhaFora] = useState(''); // a senha do gestor no diálogo `tef-voltou` — nunca guardada
  const campoSenhaFora = useSenhaSemSalvar(); // o navegador não oferece guardar a senha do gestor (PC da loja — V54)
  const buscaRef = useRef<HTMLInputElement>(null);
  const mesaRef = useRef<HTMLInputElement>(null);

  const reloadCaixa = useCallback(async () => {
    const cx: any = await api.caixaAberta().catch(() => null);
    setCaixa(cx?.id ? cx : null);
  }, []);
  const chaveRef = useRef<string | null>(null); // chave idempotente da venda atual
  const recebendoRef = useRef(false); // recebimento em curso (FIN-R4-01): sem guardar nem trocar de pedido até terminar
  const jaRepetiuPelaMaquininha = useRef(false); // a nova tentativa depois do TEF_EXIGE_MAQUININHA: uma vez por pedido (FIN-R5-03)
  // As cobranças da maquininha JÁ FEITAS para esta venda, uma por parte eletrônica (FIN-R1-04, FIN-R2-09/10/25; decisão do
  // dono "TEF na venda dividida"): a nova tentativa confere cada uma na API e usa a aprovada — nunca cobra de novo.
  const tefRef = useRef<CobrancaDaMaquininha[]>([]);
  // As partes desta venda RECEBIDAS POR FORA da maquininha (FIN-R5-03, rodada 9): presas à chave, à parte, à forma e ao valor. Enquanto
  // existem, a parte não vai à maquininha — o TEF religado fazia o "Receber" seguinte cobrar de novo o que o cliente já tinha pago.
  const foraRef = useRef<RecebidoFora[]>([]);
  // O pedido em recebimento (cobranças e partes recebidas por fora) vai à sessão desta aba e volta ao recarregar (V149): `versaoRec`
  // muda a cada mexida nas duas listas acima (são refs), e `restaurado` segura a gravação até a leitura do que estava guardado.
  const [versaoRec, setVersaoRec] = useState(0);
  const mexeuNoRecebimento = () => setVersaoRec((v) => v + 1);
  const [restaurado, setRestaurado] = useState(false);
  const donoRec = donoDoRecebimento(getColaboradorDaSessao(), getUnidadeAtual());

  const reload = useCallback(async () => {
    try {
      const [ps, cs, tc, cx, fp, pr, mods] = await Promise.all([
        api.produtos(),
        api.produtoCategorias(),
        api.tefConfigDoPdv().then((c: any) => !!c?.ativo).catch(() => null),
        api.caixaAberta().catch(() => null),
        api.formasPagamento().catch(() => []),
        api.getPrefs().catch(() => ({})),
        api.modulosMeus().catch(() => null),
      ]);
      setOrdemPdv(Array.isArray((pr as any)?.pdvOrdemCategorias) ? (pr as any).pdvOrdemCategorias : []);
      setTamanhoCartao(tamanhoDoCartao((pr as any)?.pdvCartoes));
      // PDV = canal balcão: só produtos ativos e marcados para o balcão.
      setProdutos(
        ps.filter(
          (p: any) => p.ativo !== false && p.disponivelBalcao !== false,
        ),
      );
      setCategorias(cs);
      setTefAtivo(tc as boolean | null);
      setCaixa((cx as any)?.id ? cx : null);
      const ativas = (fp as any[]).filter((f) => f.ativo);
      setFormas(ativas);
      setFormaId((id) => id || formaDeInicio(ativas)?.id || '');
      // Sem resposta dos módulos (rede), a mesa fica escondida. Servidor que ainda não conhece o
      // módulo (loja antes da atualização) não manda a chave — e lá a mesa segue valendo.
      setMesasAtivo(!!mods && (mods as any).mesas !== false);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao carregar');
    } finally {
      setCarregado(true);
    }
  }, []);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    reload();
  }, [reload, router]);

  // Marca a linha por um instante (o item que entrou pode estar fora da vista: rola até ele).
  const marcar = useCallback((key: string) => {
    setDestaque(key);
    setTimeout(() => {
      document.querySelector(`[data-linha="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
    }, 0);
    setTimeout(() => setDestaque((d) => (d === key ? null : d)), 900);
  }, []);

  // Põe o item no pedido, depois do aviso quando a regra não deixa cobrar o que ele é (uma vez por pedido).
  function addItem(item: Omit<ItemDoPedido, 'key' | 'qtd'>, qtd = 1) {
    const jaDisse = carrinho.find((i) => i.produtoId === item.produtoId && i.aviso)?.aviso;
    aviso.doProduto(item.produtoId, (dito) => porItem(dito ? { ...item, aviso: dito } : item, qtd), jaDisse);
  }
  // A linha igual (mesmo produto, tamanho, escolhas e observação) soma.
  function porItem(item: Omit<ItemDoPedido, 'key' | 'qtd'>, qtd: number) {
    const key = chaveDoItem(item);
    setCarrinho((c) => (c.some((i) => i.key === key) ? c.map((i) => (i.key === key ? { ...i, qtd: i.qtd + qtd } : i)) : [...c, { ...item, key, qtd }]));
    marcar(key);
  }

  async function tap(p: any) {
    // Busca variações + complementos; abre o seletor só se houver o que escolher.
    let full: any = p;
    try {
      full = await api.produto(p.id);
    } catch {
      /* usa o resumo */
    }
    // Tirado de venda (mig 637): o detalhe, lido agora, vale mais que a grade, que pode ser de minutos atrás.
    if (foraDeVenda(full)) return void toast.error(recadoForaDeVenda(p.nome), 9000);
    const variacoes = full.variacoes ?? [];
    const complementos = full.complementos ?? [];
    // Produto simples (sem variação/complemento) entra em 1 toque — balcão rápido.
    if (variacoes.length === 0 && complementos.length === 0) {
      addItem({ produtoId: p.id, variacaoId: undefined, complementos: [], observacao: undefined, nome: p.nome, escolhas: [], preco: Number(p.precoVenda) });
      return;
    }
    setSeletor({ produto: p, variacoes, complementos });
  }

  // Abre uma linha do pedido para mudar tamanho, escolhas, observação ou quantidade.
  async function editar(item: ItemDoPedido) {
    const resumo = produtos.find((p) => p.id === item.produtoId) ?? { id: item.produtoId, nome: item.nome, precoVenda: item.preco };
    let full: any = resumo;
    try {
      full = await api.produto(item.produtoId);
    } catch {
      /* sem o detalhe, a janela ainda deixa mudar observação e quantidade */
    }
    setSeletor({ produto: resumo, variacoes: full.variacoes ?? [], complementos: full.complementos ?? [], editando: item });
  }

  // Os 10% desmarcados de fábrica: no balcão, quem liga vê o aviso; na mesa, não.
  function mudarTaxa(liga: boolean) {
    setAvisoDaTaxa(null);
    if (!liga || naMesa) return setTaxa(liga);
    aviso.dosDez((dito) => {
      setAvisoDaTaxa(dito ?? null);
      setTaxa(true);
    });
  }

  function mudarQtd(key: string, d: number) {
    setCarrinho((c) => c.map((i) => (i.key === key ? { ...i, qtd: Math.max(1, i.qtd + d) } : i)));
  }
  function tirar(item: ItemDoPedido) {
    setCarrinho((c) => c.filter((i) => i.key !== item.key));
    toast.success(`${item.nome} saiu do pedido.`);
  }

  // Confirma a janela de escolhas (variação + opcionais/adicionais + observação) → pedido.
  function confirmarSeletor(e: EscolhaDoItem) {
    if (!seletor) return;
    const { produto, variacoes, complementos, editando } = seletor;
    const v = variacoes.find((x: any) => x.id === e.variacaoId);
    let preco = v ? Number(v.precoVenda) : Number(produto.precoVenda);
    const nome = v ? `${produto.nome} · ${v.nome}` : produto.nome;
    const todasOpcoes = (complementos as any[]).flatMap((g) =>
      (g.opcoes ?? []).map((o: any) => ({ ...o, tipo: g.tipo })),
    );
    for (const id of e.complementos) {
      const o = todasOpcoes.find((x) => x.id === id);
      if (o) preco += Number(o.precoDelta) || 0; // opção repetida soma uma vez por escolha
    }
    const item = {
      produtoId: produto.id,
      variacaoId: e.variacaoId,
      complementos: e.complementos,
      observacao: e.observacao,
      nome,
      escolhas: textosDasEscolhas(e.complementos, todasOpcoes), // "+ 2x Bacon"
      preco,
      ...(editando?.aviso ? { aviso: editando.aviso } : {}),
    };
    setSeletor(null);
    if (!editando) return addItem(item, e.qtd);
    // Editar: a linha muda no lugar; se ficou igual a outra, as duas viram uma.
    const key = chaveDoItem(item);
    setCarrinho((c) => {
      const outra = c.find((i) => i.key === key && i.key !== editando.key);
      if (outra) return c.filter((i) => i.key !== editando.key).map((i) => (i.key === key ? { ...i, qtd: i.qtd + e.qtd } : i));
      return c.map((i) => (i.key === editando.key ? { ...item, key, qtd: e.qtd } : i));
    });
    marcar(key);
  }

  // O total pela regra ÚNICA do servidor (FIN-R2-07, `lib/total-da-venda.ts`): antes era float — R$ 10,95 + 10% aparecia
  // R$ 12,04 aqui (troco de R$ 7,96 para R$ 20) e o servidor gravava R$ 12,05.
  const conta = totalDaVenda(carrinho.map((i) => ({ precoUnitario: i.preco, quantidade: i.qtd })), taxa ? 10 : 0);
  const subtotal = conta.subtotalCentavos / 100;
  const total = conta.totalCentavos / 100;
  const pecas = carrinho.reduce((s, i) => s + i.qtd, 0);
  const formaSel = formas.find((f) => f.id === formaId);
  const ehDinheiro = formaSel?.tipo === 'dinheiro';
  const valorRecebido = recebido === '' ? null : valorDigitado(recebido);
  const troco = valorRecebido == null ? 0 : (centavos(valorRecebido) - conta.totalCentavos) / 100;
  const mesaInformada = naMesa && mesasAtivo ? mesa.trim() : '';
  // Onde o cliente come (mig 310): "Mesa" (comer aqui) ou "Viagem". O botão Mesa existe com ou sem o módulo "Mesas e
  // comandas" (pedido do dono, 22/12/2026: "tem um botão de viagem, adicionar outro de mesa"); com o módulo, ele também pede
  // o número. As duas marcas saem no alto da via da cozinha (`marcaDoConsumo` no servidor) e no cartão do KDS.
  const consumo = consumoDoPedido({ naMesa, viagem });

  // O que impede de cobrar — antes de escolher a forma (vale também para "Dividir conta").
  const motivoBase = !caixa
    ? 'Abra o caixa para vender'
    : carrinho.length === 0
      ? 'Adicione itens para receber'
      : naMesa && mesasAtivo && !mesaInformada
        ? 'Informe o número da mesa'
        : '';
  const motivo =
    motivoBase ||
    (!formaSel ? (formas.length ? 'Escolha a forma de pagamento' : 'Cadastre formas de pagamento em Financeiro') : '') ||
    (ehDinheiro && valorRecebido != null && centavos(valorRecebido) < centavos(total) ? 'O recebido é menor que o total' : '');

  // Cobrança TEF na maquininha (pré-venda) de UMA parte: cria a cobrança e aguarda o agente do edge/pinpad.
  //  • `aprovado` → a cobrança aprovada; • `recusado` → negada ou cancelada (nada foi cobrado);
  //  • `desconhecida` → a espera acabou sem dar para saber o que a maquininha fez (FIN-R2-25): antes o PDV marcava
  //    "cancelado" uma cobrança já APROVADA; agora ele só cancela a que a maquininha não pegou e, sem resposta, guarda a
  //    cobrança como "sem resposta conferida" — a venda para até alguém conferir.
  //  • FIN-R3-01: a cobrança entra na lista da venda ANTES da primeira requisição, com a chave (venda + parte + tentativa).
  //    Se a resposta da criação se perde, ela não fica solta: a repetição manda a mesma chave (o servidor devolve a mesma
  //    cobrança) e a nova tentativa de receber confere pela chave antes de cobrar outra vez.
  async function cobrarTef(
    chaveDaVenda: string,
    parte: number,
    centavosDaParte: number,
    formaId: string,
    tipo?: string,
  ): Promise<{ r: 'aprovado'; id: string } | { r: 'recusado' } | { r: 'desconhecida' }> {
    // A chave da venda vem FIXADA do início do recebimento (FIN-R4-01): nada que mude a tela no meio a troca.
    const chave = chaveDaCobranca(chaveDaVenda, parte, uuid().slice(0, 8));
    const mudar = (m: Partial<CobrancaDaMaquininha> | null) => {
      tefRef.current = m === null ? tefRef.current.filter((c) => c.chave !== chave) : tefRef.current.map((c) => (c.chave === chave ? { ...c, ...m } : c));
      mexeuNoRecebimento();
    };
    tefRef.current = [...tefRef.current, { id: '', chave, parte, centavos: centavosDaParte, formaId, situacao: 'desconhecida' }];
    mexeuNoRecebimento(); // a cobrança vai à sessão da aba ANTES da 1ª requisição (rodada 9: recarregar não a perde)
    const corpo = { valor: centavosDaParte / 100, forma: formaDaMaquininha(tipo) /* FIN-R1-05: o débito ia como crédito */, chave };
    let pag: any = null;
    for (let tentativa = 0; ; tentativa++) {
      try {
        pag = await api.tefCriar(corpo);
        break;
      } catch (e) {
        // Só a queda SEM resposta se repete aqui (a mesma chave: o servidor não cria a segunda). O resto sobe; a cobrança fica
        // na lista só com a chave e a próxima tentativa de receber confere por ela.
        if ((e as any)?.status !== 0 || tentativa >= 2) throw e;
        await new Promise((r) => setTimeout(r, 800 * (tentativa + 1)));
      }
    }
    // A COBRANÇA SEM VENDA (rodada 13 — FIN-R13-01): a que volta na criação (a repetição de uma chave antiga), na consulta ou no tempo
    // esgotado (o servidor não a cancela: `cancelado: false`) não é desta venda e só o gestor a confere. O PDV para na hora com o aviso
    // da rodada 12 ("sem venda → painel TEF"), tira a cobrança desta venda e não espera por ela (antes: 4 minutos e "sem resposta").
    const pararSeSemVenda = (x: any) => {
      if (!cobrancaSemVenda(x)) return;
      mudar(null);
      throw erroDaCobrancaSemVenda([resumoDaSemVenda(x)]);
    };
    pararSeSemVenda(pag);
    mudar({ id: pag.id });
    setTefStatus({ centavos: centavosDaParte });
    try {
      for (let i = 0; i < 120; i++) {
        // ~4min: aguarda o cliente inserir/aproximar o cartão
        await new Promise((r) => setTimeout(r, 2000));
        const at: any = await api.tefGet(pag.id).catch(() => null);
        pararSeSemVenda(at);
        if (at && at.status !== 'pendente' && at.status !== 'processando') {
          if (at.status === 'aprovado') {
            mudar({ situacao: 'aprovado' });
            return { r: 'aprovado', id: pag.id };
          }
          mudar(null);
          toast.error(`Pagamento ${at.status}${at.mensagem ? ` · ${at.mensagem}` : ''}`);
          return { r: 'recusado' };
        }
      }
      const c: any = await api.tefCancelar(pag.id, { soPendente: true }).catch(() => null);
      pararSeSemVenda(c && !c.cancelado ? c : null);
      if (c?.cancelado) {
        mudar(null);
        toast.error('Tempo esgotado na maquininha.');
        return { r: 'recusado' };
      }
      if (c?.status === 'aprovado') {
        mudar({ situacao: 'aprovado' }); // aprovou no fim da espera: vale
        return { r: 'aprovado', id: pag.id };
      }
      if (c && (c.status === 'negado' || c.status === 'cancelado')) {
        mudar(null);
        toast.error(`Pagamento ${c.status}${c.mensagem ? ` · ${c.mensagem}` : ''}`);
        return { r: 'recusado' };
      }
      return { r: 'desconhecida' };
    } finally {
      setTefStatus(null);
    }
  }

  // Confere na API as cobranças que já existem para ESTA venda (FIN-R2-09/25, FIN-R3-01 — `conferirCobrancasDaVenda`): a
  // aprovada vale, a negada ou cancelada sai, a que ainda está na maquininha ou que não deu para ler fica "sem resposta
  // conferida" (a venda para até conferir); a que só tem a chave é procurada por ela, sem criar nada.
  async function conferirCobrancas(): Promise<CobrancaDaMaquininha[]> {
    const lista = await conferirCobrancasDaVenda(
      tefRef.current,
      (id) => api.tefGet(id) as Promise<any>,
      (chave) => api.tefPorChave(chave) as Promise<any>,
    );
    // A SESSÃO RESTAURADA (FIN-R14-05, rodada 14): a consulta (por id ou pela chave) devolveu uma cobrança SEM VENDA — ela não é desta
    // venda: sai da lista (e da sessão da aba) e o recebimento para com o aviso do painel TEF, como na criação. Antes ela ficava "sem
    // resposta" e o operador via só o aviso genérico.
    const semVenda = lista.filter((c) => c.semVenda);
    tefRef.current = lista.filter((c) => !c.semVenda);
    mexeuNoRecebimento();
    if (semVenda.length) throw erroDaCobrancaSemVenda(semVenda.map((c) => c.semVenda!));
    return tefRef.current;
  }

  // O aviso "sem venda → painel TEF" (rodadas 12–14) a partir das cobranças que o servidor (ou a consulta da tela) listou.
  function avisarSemVenda(cobrancas: any[], pagamentos?: PagamentoDaVenda[]) {
    const nomeTef: Record<string, string> = { debito: 'Débito', credito: 'Crédito', pix: 'Pix' };
    setForaDaMaquininha({
      modo: 'sem-venda',
      pagamentos,
      aprovadas: [],
      semMaquininha: cobrancas.map((c: any) => ({ forma: nomeTef[c.forma] ?? 'Cartão', centavos: Math.round(Number(c.valor) * 100) })),
      marcas: [],
      semVenda: cobrancas.map((c: any) => ({
        id: String(c.id),
        valor: Number(c.valor),
        forma: nomeTef[c.forma] ?? 'Cartão',
        status: String(c.status ?? ''),
        criadoEm: c.criadoEm ?? undefined,
        nsu: c.nsu ?? null,
      })),
    });
  }

  function limparPedido() {
    setCarrinho([]);
    setFormaId(formaDeInicio(formas)?.id ?? ''); // a forma do cliente anterior não passa para o próximo (ERR-2124)
    setTaxa(false);
    setAvisoDaTaxa(null);
    setRecebido('');
    setNaMesa(false);
    setMesa('');
    setViagem(false);
    setEncomendaAtiva(false);
    setEncomendaData('');
    setPreviewEnc(null);
    chaveRef.current = null;
    jaRepetiuPelaMaquininha.current = false;
    tefRef.current = [];
    foraRef.current = [];
    mexeuNoRecebimento();
    setForaDaMaquininha(null);
    setSenhaFora('');
  }

  // O pedido em recebimento volta do recarregar (FIN-R5-03, rodada 9 — V149): o que estava guardado nesta aba, desta pessoa e desta
  // loja, entra em "Em espera" com as cobranças e as partes recebidas por fora — retomar não cobra de novo o que já foi pago.
  useEffect(() => {
    const guardados = recebimentosGuardados<ItemDoPedido>(sessaoDaAba(), donoRec);
    if (guardados.length) {
      setEspera((e) => [
        ...e,
        ...guardados
          .filter((g) => !e.some((x) => x.chave === g.chave))
          .map((g) => ({ id: uuid(), carrinho: g.carrinho, taxa: g.taxa, avisoDaTaxa: g.avisoDaTaxa, naMesa: g.naMesa, mesa: g.mesa, viagem: g.viagem, chave: g.chave, tef: g.tef, fora: g.fora })),
      ]);
      toast.error(
        `${guardados.length > 1 ? `${guardados.length} pedidos com pagamento em andamento voltaram` : 'Um pedido com pagamento em andamento voltou'} para “Em espera”. Retome antes de receber de novo: o que já foi pago não é cobrado outra vez.`,
        15000,
      );
    }
    setRestaurado(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [donoRec]);
  // E vai à sessão da aba a cada mudança: o pedido de agora e os em espera que têm cobrança ou parte recebida por fora.
  useEffect(() => {
    if (!restaurado) return;
    const atual =
      chaveRef.current && (tefRef.current.length || foraRef.current.length)
        ? [{ chave: chaveRef.current, carrinho, taxa, avisoDaTaxa, naMesa, mesa, viagem, tef: tefRef.current, fora: foraRef.current }]
        : [];
    const emEspera = espera
      .filter((p) => p.chave && (p.tef.length || p.fora?.length))
      .map((p) => ({ chave: p.chave as string, carrinho: p.carrinho, taxa: p.taxa, avisoDaTaxa: p.avisoDaTaxa, naMesa: p.naMesa, mesa: p.mesa, viagem: p.viagem, tef: p.tef, fora: p.fora ?? [] }));
    guardarRecebimentos(sessaoDaAba(), donoRec, [...atual, ...emEspera]);
  }, [restaurado, versaoRec, espera, carrinho, taxa, avisoDaTaxa, naMesa, mesa, viagem, donoRec]);

  // O vínculo do pagamento da maquininha com a venda (FIN-R1-06): antes a falha era descartada e a tela dizia "Venda registrada"
  // com a cobrança solta. Três tentativas; se não ligar, a venda fica (já foi gravada) e a pessoa é avisada para conferir.
  async function vincularTef(tefPagId: string, comandaId: string): Promise<boolean> {
    for (let i = 0; i < 3; i++) {
      try {
        await api.tefVincular(tefPagId, comandaId);
        return true;
      } catch (e) {
        if (i === 2) console.error(`TEF ${tefPagId}: o vínculo com a venda ${comandaId} falhou`, e);
        else await new Promise((r) => setTimeout(r, 800 * (i + 1)));
      }
    }
    return false;
  }

  // Sempre via `pagamentos` (uma forma ou várias) — o servidor já recebia a lista.
  // FIN-R4-01: a chave e os itens chegam FIXADOS do início do recebimento (`finalizar`), e as aprovações da maquininha vão na
  // própria venda (`tefPagamentoIds`) — o servidor as liga na transação dela e recusa a aprovação que já é de outra venda.
  async function enviarVenda(
    pagamentos: PagamentoDaVenda[],
    tefPagIds: string[],
    fixo: { chave: string; itens: ItemDoPedido[]; totalCent: number },
    senhaGestor?: string, // a parte recebida por fora com o TEF ligado (FIN-R5-03, rodada 9): o servidor confere e não guarda
  ) {
    const r: any = await api.vendaBalcao({
      itens: fixo.itens.map((i) => ({
        produtoId: i.produtoId,
        variacaoId: i.variacaoId,
        complementos: i.complementos,
        observacao: i.observacao,
        quantidade: i.qtd,
      })),
      pagamentos,
      taxaServicoPct: taxa ? 10 : 0,
      avisosDaConta: avisosParaMandar([...fixo.itens.map((i) => i.aviso), taxa && !naMesa ? avisoDaTaxa : null]),
      mesa: mesaInformada || undefined,
      consumo,
      idempotencyKey: fixo.chave,
      // O total que a tela mostrou no início do recebimento: separa o arredondamento da tela da mudança de PREÇO (FIN-R5-01).
      totalCentavosDaTela: fixo.totalCent,
      ...(tefPagIds.length ? { tefPagamentoIds: tefPagIds } : {}),
      ...(senhaGestor ? { senhaGestor } : {}),
      // Atacado: agenda o excedente que passar do estoque como encomenda.
      encomendaDataEntrega: encomendaAtiva && encomendaData ? encomendaData : undefined,
    });
    // Cada cobrança da maquininha desta venda fica ligada a ela (uma por parte eletrônica). O servidor novo já ligou na venda
    // (`tefVinculados`); o antigo (servidor da loja ainda sem o pacote) ignora o campo — aí liga depois, como antes.
    let tefSolto = false;
    if (r?.comandaId && r?.tefVinculados == null) for (const id of tefPagIds) if (!(await vincularTef(id, r.comandaId))) tefSolto = true;
    setComprovante({ ...r, mesaInformada, consumo, trocoInformado: ehDinheiro && pagamentos.length === 1 && troco > 0 ? troco : 0 });
    setDividindo(false);
    setConferindoPix(false);
    limparPedido();
    if (tefSolto)
      toast.error('Venda registrada, mas o pagamento da maquininha não ficou ligado a ela. Avise o gerente para conferir o TEF desta venda.', 12000);
    else if (r?.encomendas?.length)
      toast.success(`Venda registrada. ${r.encomendas.length} encomenda(s) agendada(s).`);
    else toast.success(r?.idempotente ? 'Venda já registrada.' : 'Venda registrada.');
    // O prato saiu de venda enquanto a maquininha cobrava: a venda paga vale, e o caixa fica sabendo.
    if (Array.isArray(r?.foraDeVenda) && r.foraDeVenda.length) toast.error(recadoDaVendaPaga(r.foraDeVenda), 15000);
  }

  // Recebe: sem argumento, a forma única escolhida na tela; com `pagamentos`, a conta dividida. `senhaGestor`: a parte recebida por
  // fora com o TEF religado (FIN-R5-03, rodada 9).
  async function finalizar(pagamentos?: PagamentoDaVenda[], opcoes?: { senhaGestor?: string }) {
    const impede = pagamentos ? motivoBase : motivo;
    if (impede) {
      toast.error(impede);
      return;
    }
    if (enviando || recebendoRef.current) return;
    // O Pix direto na conta do dono (PX-2, PX-3): a conferência do comprovante vem antes; a janela chama daqui com ela.
    if (!pagamentos && ehPixTransferido(formaSel?.nome)) {
      setConferindoPix(true);
      return;
    }
    setErro('');
    setEnviando(true);
    // FIN-R4-01: o recebimento em curso trava "guardar" (F8) e "trocar de pedido" até terminar, e a chave e os itens desta venda
    // ficam FIXADOS aqui — antes, guardar durante a espera da maquininha limpava a chave e a aprovação virava duas vendas.
    recebendoRef.current = true;
    if (!chaveRef.current) chaveRef.current = uuid();
    const fixo = { chave: chaveRef.current, itens: carrinho, totalCent: conta.totalCentavos }; // o total que a tela mostrou (FIN-R5-01)
    let marcasNesta: RecebidoFora[] = []; // as partes recebidas por fora que esta tentativa leva (para o tratamento do 409)
    let pagsNesta: PagamentoDaVenda[] = []; // as partes desta tentativa (para ligar as cobranças que o servidor aponta — rodada 11)
    try {
      const pags: PagamentoDaVenda[] = pagamentos ?? [{ forma: formaSel.nome, valor: total, formaPagamentoId: formaSel.id }];
      pagsNesta = pags;
      const tipoDe = (p: PagamentoDaVenda) => formas.find((f) => f.id === p.formaPagamentoId)?.tipo;
      // FIN-R2-11: sem saber se o TEF está ligado (a leitura falhou), o cartão não passa como se estivesse desligado.
      let tef = tefAtivo;
      if (tef === null && pags.some((p) => vaiAMaquininha(tipoDe(p)))) {
        tef = await api.tefConfigDoPdv().then((c: any) => !!c?.ativo).catch(() => null);
        setTefAtivo(tef);
        if (tef === null) {
          toast.error('Não deu para saber se a maquininha (TEF) está ligada. Confira a conexão e tente receber de novo.', 10000);
          return;
        }
      }
      // Cada parte do pagamento (a forma única é a parte 0). Com o TEF ligado, TODO cartão/Pix passa pela maquininha — também
      // na conta dividida, cada um com a sua cobrança (decisão do dono, "TEF na venda dividida").
      // FIN-R5-03, reteste da rodada 9: as partes que o operador já confirmou ter RECEBIDO POR FORA da maquininha (presas à chave,
      // à parte, à forma e ao valor) não vão à maquininha em nenhuma tentativa — nem com o TEF religado. Pagamento arrumado de
      // outro jeito depois da marca para a venda até o operador receber igual ou desfazer a marca.
      const marcas = foraRef.current.filter((m) => m.chave === fixo.chave);
      const montarPartes = (ligado: boolean | null) =>
        pags.map((p) => ({ formaId: p.formaPagamentoId ?? '', centavos: centavos(p.valor), eletronica: !!ligado && vaiAMaquininha(tipoDe(p)) }));
      const planoFora = planoDoRecebidoFora(marcas, montarPartes(tef));
      if (planoFora.tipo === 'bloquear') {
        setForaDaMaquininha({
          modo: 'divergente',
          pagamentos,
          aprovadas: [],
          semMaquininha: planoFora.divergentes.map((m) => ({ forma: formas.find((f) => f.id === m.formaId)?.nome ?? 'Cartão', centavos: m.centavos })),
          marcas: planoFora.divergentes,
          motivo: planoFora.motivo,
        });
        return;
      }
      const fora = planoFora.fora;
      const semAsDeFora = (ps: ReturnType<typeof montarPartes>) => ps.map((p, i) => (fora[i] ? { ...p, eletronica: false } : p));
      let partes = semAsDeFora(montarPartes(tef));
      // FIN-R1-04, FIN-R2-09/10/25: as cobranças que já existem para esta venda são conferidas e nunca ficam soltas — a
      // aprovada é reusada na MESMA parte; trocar a forma, dividir ou mudar o valor para a venda até resolver.
      const plano = planoDaMaquininha(tefRef.current.length ? await conferirCobrancas() : [], partes);
      if (plano.tipo === 'bloquear') {
        toast.error(plano.motivo, 12000);
        return;
      }
      const tipos = pags.map((p) => tipoDe(p));
      const aprovadas = () => partes.flatMap((p, i) => (plano.usar[i] ? [{ forma: pags[i].forma, centavos: p.centavos }] : []));
      // FIN-R5-03, reteste da rodada 8: numa venda com parte JÁ aprovada na maquininha, a parte de cartão/Pix que ficaria sem ela
      // (o TEF desligado no meio) não segue sozinha — o operador confirma que recebeu por outro meio. Antes, relê o TEF: se voltou,
      // a parte é cobrada na maquininha e não há o que confirmar. A mesma regra do servidor (TEF_PARTE_SEM_COBRANCA — V74).
      const semMaquininha = partesSemMaquininhaParaConfirmar(plano.usar, partes, tipos).filter((i) => !fora[i]);
      if (semMaquininha.length) {
        const ativo = await api.tefConfigDoPdv().then((c: any) => !!c?.ativo).catch(() => null);
        if (ativo === true) {
          setTefAtivo(true);
          partes = semAsDeFora(montarPartes(true));
        } else {
          setForaDaMaquininha({
            modo: 'confirmar',
            pagamentos,
            aprovadas: aprovadas(),
            semMaquininha: semMaquininha.map((i) => ({ forma: pags[i].forma, centavos: partes[i].centavos })),
            marcas: semMaquininha.map((i) => ({ chave: fixo.chave, parte: i, formaId: partes[i].formaId, centavos: partes[i].centavos })),
          });
          return;
        }
      }
      // Rodada 9: a parte recebida por fora com o TEF LIGADO (ele voltou antes de a venda fechar) só segue com a senha de um gestor —
      // a tela relê o TEF e pergunta; NUNCA cobra de novo sozinha. A mesma regra do servidor (TEF_FORA_PEDE_GESTOR — V74).
      marcasNesta = marcas.filter((m) => fora[m.parte] && !plano.usar[m.parte]);
      if (marcasNesta.length && !opcoes?.senhaGestor) {
        const ativo = await api.tefConfigDoPdv().then((c: any) => !!c?.ativo).catch(() => null);
        if (ativo !== null) setTefAtivo(ativo);
        if (partesForaQuePedemGestor(fora, tipos, plano.usar, ativo === true).length) {
          setForaDaMaquininha({
            modo: 'tef-voltou',
            pagamentos,
            aprovadas: aprovadas(),
            semMaquininha: marcasNesta.map((m) => ({ forma: pags[m.parte].forma, centavos: m.centavos })),
            marcas: marcasNesta,
          });
          return;
        }
        // Desligado (ou sem leitura): segue sem a senha — o servidor confere de novo e, ligado, responde TEF_FORA_PEDE_GESTOR.
      }
      const tefIds: string[] = [];
      // A aprovação de CADA parte (FIN-R5-01): o servidor confere a parte contra ela e grava o valor aprovado.
      const idsPorParte: (string | null)[] = partes.map(() => null);
      for (const [i, parte] of partes.entries()) {
        const ja = plano.usar[i];
        if (ja) {
          tefIds.push(ja.id);
          idsPorParte[i] = ja.id;
          continue;
        }
        if (!parte.eletronica) continue;
        // A cobrança entra na lista da venda dentro de `cobrarTef` (antes da 1ª requisição — FIN-R3-01).
        const r = await cobrarTef(fixo.chave, i, parte.centavos, parte.formaId, tipoDe(pags[i]));
        if (r.r === 'recusado') return; // nada cobrado nesta parte → não finaliza; as já aprovadas ficam para a nova tentativa
        if (r.r === 'desconhecida') {
          toast.error('Não deu para confirmar o resultado na maquininha. Confira a maquininha: ao receber de novo, o sistema confere esse pagamento antes de cobrar outra vez.', 12000);
          return;
        }
        tefIds.push(r.id);
        idsPorParte[i] = r.id;
      }
      await enviarVenda(
        pags.map((p, i) => ({
          ...p,
          valor: centavos(p.valor) / 100,
          ...(idsPorParte[i] ? { tefPagamentoId: idsPorParte[i] as string } : {}),
          // Só as partes que o operador confirmou no diálogo (recebidas por outro meio — FIN-R5-03, rodadas 8 e 9).
          ...(fora[i] && !idsPorParte[i] ? { recebidoForaDaMaquininha: true } : {}),
        })),
        tefIds,
        fixo,
        opcoes?.senhaGestor,
      );
    } catch (e) {
      const m = e instanceof Error ? e.message : 'Erro ao finalizar';
      setErro(m);
      toast.error(m, 12000);
      const code = (e as any)?.code;
      // FIN-R5-03: a maquininha foi ligada para esta loja depois de a tela abrir — relê a configuração e, ligada, recebe de novo
      // pela maquininha (uma vez), com o mesmo pedido.
      // FIN-R5-03, reteste da rodada 9: a recusa DEPOIS de um recebimento por fora (o TEF voltou: TEF_FORA_PEDE_GESTOR, ou o
      // TEF_EXIGE_MAQUININHA do servidor antigo) não fecha nem perde nada — a marca fica, a parte segue BLOQUEADA para cobrança e o
      // diálogo pergunta: "Já recebi por fora" (com a senha do gestor) ou "Não recebi — cobrar na maquininha".
      if ((code === 'TEF_FORA_PEDE_GESTOR' || code === 'TEF_EXIGE_MAQUININHA') && marcasNesta.length) {
        const ativo = await api.tefConfigDoPdv().then((c: any) => !!c?.ativo).catch(() => null);
        if (ativo !== null) setTefAtivo(ativo);
        const nomeDa = (formaId: string) => formas.find((f) => f.id === formaId)?.nome ?? 'Cartão';
        setForaDaMaquininha({
          modo: 'tef-voltou',
          pagamentos,
          aprovadas: tefRef.current.filter((c) => c.situacao === 'aprovado').map((c) => ({ forma: nomeDa(c.formaId), centavos: c.centavos })),
          semMaquininha: marcasNesta.map((m) => ({ forma: nomeDa(m.formaId), centavos: m.centavos })),
          marcas: marcasNesta,
        });
      }
      // A confirmação de "recebi por outro meio" (rodadas 8 e 9) não vira cobrança sozinha: com o TEF ligado de novo, o operador decide.
      if (code === 'TEF_EXIGE_MAQUININHA' && !jaRepetiuPelaMaquininha.current && !marcasNesta.length) {
        const ativo = await api.tefConfigDoPdv().then((c: any) => !!c?.ativo).catch(() => null);
        setTefAtivo(ativo);
        if (ativo) {
          jaRepetiuPelaMaquininha.current = true;
          setTimeout(() => void acoes.current.finalizar(pagamentos), 150); // depois de a tela redesenhar com o TEF ligado
        }
      }
      // FIN-R5-03, reteste da rodada 6 (o inverso): a maquininha foi DESLIGADA depois de a tela abrir — o servidor recusou a
      // cobrança nova; a tela relê a configuração. Reteste da rodada 8: a finalização NÃO se repete sozinha — a repetição
      // automática gravava a parte que a maquininha não cobrou como paga, sem ninguém ter recebido. O que já foi aprovado fica
      // no pedido; o operador recebe o restante por outro meio e clica Receber de novo (com parte aprovada, a tela pede a
      // confirmação), ou religa a maquininha e ela cobra.
      if (code === 'TEF_DESLIGADO') {
        const ativo = await api.tefConfigDoPdv().then((c: any) => !!c?.ativo).catch(() => null);
        setTefAtivo(ativo);
        if (ativo === false)
          toast.error(
            'A maquininha (TEF) foi desligada nesta loja e não cobrou o restante. O que ela já aprovou continua no pedido. Receba o restante por outro meio e clique Receber de novo, ou religue a maquininha.',
            15000,
          );
      }
      // FIN-R10-01: a venda já foi registrada por OUTRA aba com a mesma chave (a aba duplicada traz o mesmo pedido em espera) — o
      // servidor não abriu cobrança nova; o pedido sai desta tela (e da sessão da aba), para não ser retomado de novo.
      if (code === 'VENDA_JA_REGISTRADA') limparPedido();
      // FIN-R11-01: o servidor diz quais cobranças são DESTA venda (a aprovada que ficou fora do recebimento, ou a ainda na maquininha)
      // — elas entram na lista da venda e o plano da maquininha passa a exigir: receber com a aprovada na MESMA parte (ou estorná-la),
      // ou conferir a que está sem resposta. A troca daquela parte para outro meio fica travada até resolver.
      const detalhes = (e as any)?.details;
      if ((code === 'TEF_APROVACAO_SEM_VINCULO' || code === 'TEF_COBRANCA_EM_CURSO') && Array.isArray(detalhes?.cobrancas)) {
        const tipoDaParte = (p?: PagamentoDaVenda) => formas.find((f) => f.id === p?.formaPagamentoId)?.tipo;
        tefRef.current = juntarCobrancasDoServidor(tefRef.current, detalhes.cobrancas, (parte, forma) => {
          const p = pagsNesta[parte];
          if (p?.formaPagamentoId && vaiAMaquininha(tipoDaParte(p)) && formaDaMaquininha(tipoDaParte(p)) === forma) return p.formaPagamentoId;
          return formas.find((f) => vaiAMaquininha(f.tipo) && formaDaMaquininha(f.tipo) === forma)?.id ?? '';
        });
        mexeuNoRecebimento();
      }
      // A COBRANÇA SEM VENDA (rodada 12 — FIN-R10-01, FIN-R12-01/02): há cobrança na maquininha de antes da atualização do sistema,
      // sem venda ligada; o servidor parou a criação ou o fechamento (TEF_COBRANCA_SEM_VENDA). Ninguém adivinha de qual venda ela é: o
      // aviso lista todas (hora, valor, forma, NSU) e leva ao painel TEF, onde o gestor confere. Nada foi à maquininha; o pedido fica.
      // Rodada 14 (FIN-R14-05): o mesmo aviso quando a TELA acha a sem venda (a consulta da sessão restaurada, por id ou pela chave).
      if (code === 'TEF_COBRANCA_SEM_VENDA' && Array.isArray(detalhes?.cobrancas)) avisarSemVenda(detalhes.cobrancas, pagamentos);
      // FIN-R5-01: o preço mudou durante o pagamento — os itens ficam com o preço de agora (o que o servidor devolveu, na ordem
      // do pedido) e a aprovação continua no pedido, para receber a diferença em outra forma ou ser estornada.
      if (code === 'VENDA_VALOR_MUDOU') {
        const precos: (number | null)[] = Array.isArray((e as any)?.details?.precos) ? (e as any).details.precos : [];
        if (precos.length === fixo.itens.length)
          setCarrinho((c) => c.map((item) => {
            const k = fixo.itens.findIndex((f) => f.key === item.key);
            const novo = k >= 0 ? precos[k] : null;
            return novo != null && Number.isFinite(Number(novo)) ? { ...item, preco: Number(novo) } : item;
          }));
      }
    } finally {
      recebendoRef.current = false;
      setEnviando(false);
      setTefStatus(null);
    }
  }

  /** Recebimento em curso (FIN-R4-01): guardar ou trocar de pedido agora soltaria a venda que a maquininha está cobrando. */
  function recebimentoEmCurso(): boolean {
    if (!recebendoRef.current) return false;
    toast.error('Espere o recebimento terminar: o pedido não pode ser guardado nem trocado enquanto a maquininha cobra.');
    return true;
  }

  // Fecha o comprovante e deixa a tela pronta para o próximo cliente: cursor na busca. (O diálogo
  // devolve o foco a quem o abriu — aqui, o botão de receber —, por isso o foco vai depois dele.)
  function novaVenda() {
    setComprovante(null);
    setTimeout(() => buscaRef.current?.focus(), 0);
  }

  // ── pedidos em espera ──
  const guardado = (): PedidoGuardado => ({ id: uuid(), carrinho, taxa, avisoDaTaxa, naMesa, mesa, viagem, chave: chaveRef.current, tef: tefRef.current, fora: foraRef.current });
  function emEspera() {
    if (recebimentoEmCurso()) return;
    if (carrinho.length === 0) {
      toast.error('Este pedido está vazio: não há o que guardar.');
      return;
    }
    setEspera((e) => [...e, guardado()]);
    limparPedido();
    toast.success('Pedido guardado. Para voltar a ele, toque em “Em espera” no alto do pedido.');
    buscaRef.current?.focus();
  }
  function voltarAo(p: PedidoGuardado) {
    if (recebimentoEmCurso()) return;
    // O pedido em andamento (se tiver itens) troca de lugar com o guardado.
    const atual = carrinho.length ? guardado() : null;
    setEspera((e) => [...e.filter((x) => x.id !== p.id), ...(atual ? [atual] : [])]);
    setCarrinho(p.carrinho);
    setTaxa(p.taxa);
    setAvisoDaTaxa(p.avisoDaTaxa ?? null);
    setNaMesa(p.naMesa);
    setMesa(p.mesa);
    setViagem(!!p.viagem);
    setFormaId(formaDeInicio(formas)?.id ?? ''); // é outro cliente: a forma se escolhe de novo (ERR-2124)
    setRecebido('');
    setEncomendaAtiva(false);
    setEncomendaData('');
    setPreviewEnc(null);
    chaveRef.current = p.chave;
    tefRef.current = p.tef ?? []; // FIN-R2-09: a cobrança já feita volta com o pedido — retomar não cobra de novo
    foraRef.current = p.fora ?? []; // rodada 9: a parte recebida por fora também — retomar não a cobra
    mexeuNoRecebimento();
  }

  // Preview do split de atacado (imediato/encomenda) enquanto a encomenda está
  // ligada: mostra ao operador o que será agendado antes de finalizar.
  useEffect(() => {
    if (!encomendaAtiva || carrinho.length === 0) {
      setPreviewEnc(null);
      return;
    }
    let cancel = false;
    (async () => {
      try {
        const itens = carrinho.map((i) => ({ produtoId: i.produtoId, quantidade: i.qtd, variacaoId: i.variacaoId, complementos: i.complementos })); // a composição da linha (EST-R4-03, rodada 5)
        const r: any = await api.previewAtacado(itens);
        if (!cancel) setPreviewEnc(Array.isArray(r) ? r.filter((x: any) => x.encomenda > 0) : []);
      } catch {
        if (!cancel) setPreviewEnc(null);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [encomendaAtiva, carrinho]);

  // Atalhos: F2 busca · F8 guarda o pedido · F9 recebe. Digitar de qualquer lugar da tela cai na
  // busca. Com uma janela aberta (escolhas, dividir, cupom, caixa) os atalhos ficam com ela.
  const acoes = useRef({ finalizar, emEspera });
  acoes.current = { finalizar, emEspera };
  useEffect(() => {
    const tecla = (ev: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (ev.key === 'F2') {
        ev.preventDefault();
        buscaRef.current?.focus();
        buscaRef.current?.select();
      } else if (ev.key === 'F8') {
        ev.preventDefault();
        acoes.current.emEspera();
      } else if (ev.key === 'F9') {
        ev.preventDefault();
        acoes.current.finalizar();
        // `key` vem vazia quando é o navegador preenchendo um campo sozinho (ERR-1918).
      } else if (!ev.ctrlKey && !ev.altKey && !ev.metaKey && ev.key?.length === 1 && /[\p{L}\p{N}]/u.test(ev.key)) {
        const alvo = ev.target as HTMLElement | null;
        if (alvo && (/^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName) || alvo.isContentEditable)) return;
        buscaRef.current?.focus();
      }
    };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, []);

  // Categorias de topo na ORDEM PESSOAL do usuário (ordemPdv). As que não estão na
  // lista salva vão para o fim, preservando a ordem do catálogo. Não altera o catálogo.
  const catsTop = (() => {
    const top = categorias.filter((c: any) => !c.parentId);
    if (!ordemPdv.length) return top;
    const pos = new Map(ordemPdv.map((id, i) => [id, i]));
    return [...top].sort((a: any, b: any) => (pos.has(a.id) ? (pos.get(a.id) as number) : 1e9) - (pos.has(b.id) ? (pos.get(b.id) as number) : 1e9));
  })();

  // Arrastar-e-soltar: reordena as categorias e SALVA no perfil do usuário (uiPrefs).
  async function soltarCat(destino: number) {
    if (dragCat === null || dragCat === destino) { setDragCat(null); return; }
    const nova = [...catsTop];
    const [item] = nova.splice(dragCat, 1);
    nova.splice(destino, 0, item);
    setDragCat(null);
    const ids = nova.map((c: any) => c.id);
    setOrdemPdv(ids); // aplica na hora
    try {
      await api.patchPrefs({ pdvOrdemCategorias: ids });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar a ordem');
    }
  }

  // O tamanho dos cartões (pedido do dono, 17/11/2026): aplica na hora e grava nas preferências da pessoa.
  async function mudarTamanho(t: TamanhoDoCartao) {
    if (t === tamanhoCartao) return;
    setTamanhoCartao(t);
    try {
      await api.patchPrefs({ pdvCartoes: t });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar o tamanho dos cartões');
    }
  }

  // Sem o "Todos" (pedido do dono, 16/11/2026): abre na 1ª categoria — na ordem pessoal — que tem produto (a regra mora em
  // `lib/balcao.ts`, conferida pelo `check:balcao`).
  const { atual: catEfetiva, semCategoria: temSemCategoria, topoDe } = categoriasDoBalcao(catsTop, categorias, produtos, catAtiva);

  // Com texto na busca, o resultado vale para o cardápio inteiro (a categoria deixa de filtrar).
  const textoBusca = busca.trim();
  const achados = textoBusca ? buscarProdutos(produtos, textoBusca) : null;
  // Agrupa por categoria (com cabeçalho), preservando a ordem dos produtos. O produto com "Também aparece em" (mig 610) entra
  // também na pílula e no grupo de cada categoria extra dele (`lib/balcao.ts`).
  const grupos = (() => {
    if (achados) return [{ nome: `Resultado da busca`, itens: achados }];
    const nomePorId = new Map<string, string>(categorias.map((c: any) => [c.id, c.nome]));
    return gruposPorCategoria(produtos, nomePorId, (c) => !catEfetiva || topoDe(c) === catEfetiva);
  })();
  const noPedido = new Map<string, number>();
  for (const i of carrinho) noPedido.set(i.produtoId, (noPedido.get(i.produtoId) ?? 0) + i.qtd);

  function teclaNaBusca(ev: React.KeyboardEvent<HTMLInputElement>) {
    if (ev.key === 'Escape' && busca) {
      ev.stopPropagation();
      setBusca('');
      return;
    }
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    if (!textoBusca) return;
    const primeiro = achados?.[0];
    if (!primeiro) {
      toast.error(`Nada encontrado para “${textoBusca}”.`);
      return;
    }
    setBusca('');
    tap(primeiro);
  }

  // As pílulas do Balcão (categorias, Mesa, Viagem, tamanho dos cartões): 44 px de altura e letra de 16 px, com o texto
  // desligado no ink-2 (o cinza claro quase não se lia) — pedido do dono (22/12/2026): "os botões estão pequenos fazendo
  // levar tempo no registro dos produtos". `letra` troca o tamanho SEM somar duas classes de tamanho na mesma peça: entre
  // `text-sm` e `text-xs` o Tailwind decide pela ordem do CSS, não pela da classe (a pílula "text-xs" saía com 14 px).
  const pilula = (ligado: boolean, letra: 'text-base' | 'text-sm' = 'text-base') =>
    `min-h-11 rounded-full border px-3.5 ${letra} font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${ligado ? 'border-primary bg-primary/15 text-foreground' : 'border-input bg-card text-secondary-foreground hover:text-foreground'}`;
  const gradeDeProdutos = classeDaGrade(tamanhoCartao);

  return (
    <Shell fill>
      {/* No celular o Shell `fill` põe o botão do menu flutuando no canto: este espaço evita que ele
          cubra a faixa do terminal e o título (o botão some de 860 px para cima). */}
      <div className="h-10 min-[860px]:hidden" aria-hidden="true" />
      <TerminalGate>
      {/* O tom do texto secundário do Balcão (`.app-light .pdv-balcao` em globals.css): o cinza do app (#7E90A2) dava 3,3:1
          no branco; aqui ele fica #5B6B7B, como no painel do delivery. `contents` não muda o layout, e os diálogos (sem
          portal) ficam dentro e herdam o mesmo tom. `npm run check:balcao` mede. */}
      <div className="pdv-balcao contents">
      {/* Abaixo de lg a tela vira uma coluna só e rola inteira; de lg para cima são dois painéis,
          cada um com a sua rolagem (o `main` do Shell fill não rola). */}
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto lg:overflow-hidden">
        {/* Faixa do topo: título, caixa/turno, servidor e busca de cupom */}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-display text-lg font-bold">Balcão</h1>
          {carregado && <CaixaPanel caixa={caixa} onChange={reloadCaixa} embedded />}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {/* O Balcão não tem o topo do Shell: o ícone do totem em dinheiro a pagar vem aqui (sem permissão, some). */}
            <TotemAPagarIcone />
            <ServidorStatus />
            <BuscarCupom />
          </div>
        </div>
        {/* A receber do salão (mig 143): some sozinho quando não há pendência. Sem o módulo
            "Mesas e comandas" não há salão — nem se consulta. */}
        {mesasAtivo && <AcertosSalao />}
        {erro && <p className="text-sm text-destructive">{erro}</p>}

        <div className="grid grid-cols-1 gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_23.5rem] lg:grid-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_27.5rem] 2xl:grid-cols-[minmax(0,1fr)_30rem]">
          {/* Cardápio */}
          <section aria-label="Cardápio" className="flex min-w-0 flex-col gap-2 lg:min-h-0">
            <label className="flex h-12 items-center gap-2 rounded-xl border border-input bg-card px-3 text-muted-foreground focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30">
              <Search className="h-5 w-5 flex-none" aria-hidden="true" />
              <input
                id="busca-balcao"
                ref={buscaRef}
                type="search"
                autoComplete="off"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                onKeyDown={teclaNaBusca}
                placeholder="Buscar por nome ou código"
                aria-label="Buscar produto por nome ou código; Enter adiciona o primeiro resultado"
                className="h-full min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
              />
              <kbd className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-xs font-semibold text-secondary-foreground">F2</kbd>
            </label>
            <div className="flex flex-wrap gap-1.5">
              {catsTop.map((c, i) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={catEfetiva === c.id && !achados}
                  draggable={organizando}
                  onDragStart={organizando ? () => setDragCat(i) : undefined}
                  onDragOver={organizando ? (e) => e.preventDefault() : undefined}
                  onDrop={organizando ? () => soltarCat(i) : undefined}
                  onClick={() => { if (!organizando) { setCatAtiva(c.id); setBusca(''); } }}
                  className={`${pilula(catEfetiva === c.id && !achados)} ${organizando ? 'cursor-grab' : ''} ${dragCat === i ? 'opacity-50' : ''}`}
                >
                  {organizando && <span className="mr-1 text-muted-foreground" aria-hidden>⠿</span>}{c.nome}
                </button>
              ))}
              {temSemCategoria && (
                <button
                  type="button"
                  aria-pressed={catEfetiva === SEM_CATEGORIA && !achados}
                  onClick={() => { if (!organizando) { setCatAtiva(SEM_CATEGORIA); setBusca(''); } }}
                  className={pilula(catEfetiva === SEM_CATEGORIA && !achados)}
                >
                  Sem categoria
                </button>
              )}
              {/* O tamanho dos cartões: grandes (o padrão — a foto e o nome em destaque) ou compactos (cabem mais). */}
              <div role="group" aria-label="Tamanho dos cartões" className="ml-auto flex flex-wrap items-center gap-1">
                {(['grande', 'compacto'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={tamanhoCartao === t}
                    data-tamanho-cartao={t}
                    onClick={() => void mudarTamanho(t)}
                    className={pilula(tamanhoCartao === t, 'text-sm')}
                  >
                    {t === 'grande' ? 'Cartões grandes' : 'Compactos'}
                  </button>
                ))}
              </div>
              {/* Organizar: reordenar as categorias arrastando — a ordem é PESSOAL (por usuário),
                  não altera o catálogo. Salva em uiPrefs.pdvOrdemCategorias. */}
              <button
                type="button"
                onClick={() => setOrganizando((v) => !v)}
                aria-pressed={organizando}
                title="Reordene as categorias arrastando — a ordem é só sua (não muda o catálogo)."
                className={pilula(organizando, 'text-sm')}
              >
                {organizando ? '✓ Concluir' : '↕ Organizar'}
              </button>
            </div>

            <div className="space-y-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-1">
              {!carregado && (
                <div className={gradeDeProdutos}>
                  {Array.from({ length: 10 }).map((_, i) => <CartaoDoProdutoCarregando key={i} tamanho={tamanhoCartao} />)}
                </div>
              )}
              {carregado && produtos.length === 0 && (
                <Card className="p-8 text-center text-sm text-muted-foreground">
                  Nenhum produto. Cadastre em Cadastros → Produtos & Catálogo.
                </Card>
              )}
              {carregado && achados && achados.length === 0 && (
                <Card className="p-8 text-center text-sm text-muted-foreground">
                  <b className="block text-base text-foreground">Nada encontrado para “{textoBusca}”</b>
                  Confira o nome ou o código do produto.
                </Card>
              )}
              {carregado && grupos.map((g) => g.itens.length > 0 && (
                <section key={g.nome} className="space-y-2">
                  <h3 className="font-display text-sm font-bold uppercase tracking-[.1em] text-secondary-foreground">
                    {g.nome} <span className="font-mono font-normal">· {g.itens.length}</span>
                  </h3>
                  <div className={gradeDeProdutos}>
                    {g.itens.map((p) => {
                      const qtd = noPedido.get(p.id) ?? 0;
                      return (
                        <CartaoDoProduto key={p.id} produto={p} qtd={qtd} aoTocar={() => tap(p)} tamanho={tamanhoCartao} />
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          </section>

          {/* Pedido: a lista ocupa a altura que sobrar; valores e pagamento ficam compactos embaixo */}
          <Card id="pedido-balcao" aria-label="Pedido" className="flex min-w-0 flex-col gap-2 p-3 lg:min-h-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="font-display text-lg font-bold">Pedido</h2>
              {/* Onde o cliente come: Mesa (comer na loja) ou Viagem — um ou outro, ou nenhum. Com o módulo "Mesas e comandas",
                  o Mesa também pede o número (ele sai no lugar da senha). */}
              <div role="group" aria-label="Onde o cliente come" className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={naMesa}
                  data-teste="consumo-mesa"
                  onClick={() => { const liga = !naMesa; setNaMesa(liga); if (liga) { setViagem(false); if (mesasAtivo) setTimeout(() => mesaRef.current?.focus(), 0); } }}
                  title={
                    mesasAtivo
                      ? 'Comer na loja: o pedido sai com o número da mesa no lugar da senha, e a cozinha vê MESA no alto da via.'
                      : 'Comer na loja: a cozinha vê MESA no cartão e no alto da via impressa.'
                  }
                  className={`${pilula(naMesa)} inline-flex items-center gap-1.5`}
                >
                  <Utensils className="h-5 w-5 flex-none" aria-hidden="true" />
                  Mesa
                </button>
                {naMesa && mesasAtivo && (
                  <input
                    ref={mesaRef}
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={mesa}
                    onChange={(e) => setMesa(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="nº"
                    aria-label="Número da mesa"
                    className="h-11 w-16 rounded-md border border-input bg-card text-center font-mono text-lg font-bold"
                  />
                )}
                <button
                  type="button"
                  aria-pressed={viagem}
                  data-teste="consumo-viagem"
                  onClick={() => { const liga = !viagem; setViagem(liga); if (liga) setNaMesa(false); }}
                  title="Para viagem: a cozinha vê a marca no cartão e no alto da via impressa."
                  className={`${pilula(viagem)} inline-flex items-center gap-1.5`}
                >
                  <ShoppingBag className="h-5 w-5 flex-none" aria-hidden="true" />
                  Viagem
                </button>
              </div>
              <span className="ml-auto flex items-center gap-1.5">
                <Button type="button" variant="outline" className="h-11 px-3 text-base font-semibold" onClick={emEspera} disabled={carrinho.length === 0 || enviando} title="Guardar este pedido e atender o próximo (F8)">
                  <PauseCircle className="h-5 w-5" aria-hidden="true" />
                  Em espera
                </Button>
                {carrinho.length > 0 && (
                  <Button type="button" variant="ghost" className="h-11 w-11 px-0 text-destructive" onClick={() => setDescartando(true)} aria-label="Descartar o pedido" title="Descartar o pedido">
                    <ListX className="h-6 w-6" aria-hidden="true" />
                  </Button>
                )}
              </span>
            </div>

            {espera.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5" data-teste="em-espera">
                <span className="text-sm font-semibold text-secondary-foreground">Em espera</span>
                {espera.map((p) => {
                  const t = totalDaVenda(p.carrinho.map((i) => ({ precoUnitario: i.preco, quantidade: i.qtd })), p.taxa ? 10 : 0).totalCentavos / 100;
                  const n = p.carrinho.reduce((s, i) => s + i.qtd, 0);
                  return (
                    <button key={p.id} type="button" onClick={() => voltarAo(p)} disabled={enviando} title="Voltar para este pedido" className="min-h-11 rounded-full border border-input bg-card px-3.5 text-sm font-semibold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {rotuloDoPedidoGuardado(p, mesasAtivo)} · {itensTxt(n)} · <span className="font-mono">{brl(t)}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* A lista leva a altura livre do cartão e rola por dentro (de lg para cima). */}
            <ul aria-label="Itens do pedido" className="-mx-1 border-y border-border px-1 lg:min-h-[7rem] lg:flex-1 lg:overflow-y-auto">
              {carrinho.length === 0 && (
                <li className="py-10 text-center text-sm text-muted-foreground">
                  <b className="block text-base text-foreground">Nenhum item ainda</b>
                  Toque num produto, ou digite o nome e aperte Enter.
                </li>
              )}
              {carrinho.map((i) => (
                <LinhaDoPedido key={i.key} item={i} destaque={destaque === i.key} onQtd={(d) => mudarQtd(i.key, d)} onEditar={() => editar(i)} onTirar={() => tirar(i)} />
              ))}
            </ul>

            <div className="shrink-0 space-y-2">
              <div className="flex flex-wrap items-center gap-x-4">
                <label className="flex min-h-11 items-center gap-2 text-base">
                  <input type="checkbox" checked={taxa} onChange={(e) => mudarTaxa(e.target.checked)} className="h-5 w-5 accent-primary" />
                  Taxa de serviço 10% <span className="text-muted-foreground">(opcional)</span>
                </label>
                {carrinho.length > 0 && (
                  <label className="flex min-h-11 items-center gap-2 text-base" title="Atacado: o que passar do estoque vira encomenda para a data combinada.">
                    <input type="checkbox" checked={encomendaAtiva} onChange={(e) => setEncomendaAtiva(e.target.checked)} className="h-5 w-5 accent-primary" />
                    Encomendar o que faltar
                  </label>
                )}
              </div>
              {encomendaAtiva && carrinho.length > 0 && (
                <div className="rounded-md border border-border bg-muted/40 p-2 text-sm">
                  <label className="block">
                    <span className="text-muted-foreground">Data de entrega/retirada</span>
                    <input
                      type="date"
                      value={encomendaData}
                      min={hojeNaLoja()}
                      onChange={(e) => setEncomendaData(e.target.value)}
                      className="mt-1 h-11 w-full rounded-md border border-input bg-card px-2 text-base"
                    />
                  </label>
                  {previewEnc && previewEnc.length > 0 ? (
                    <ul className="mt-2 space-y-1">
                      {previewEnc.map((x: any) => (
                        <li key={x.produtoId} className="flex justify-between gap-2">
                          <span className="truncate">{x.nome}</span>
                          <span className="whitespace-nowrap font-mono">
                            {x.imediato} agora
                            {x.podeEncomendar ? ` · ${x.encomenda} encomenda` : ` · ${x.encomenda} sem ficha`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : previewEnc && previewEnc.length === 0 ? (
                    <p className="mt-2 text-muted-foreground">Estoque cobre tudo — nada a encomendar.</p>
                  ) : null}
                  <p className="mt-2 text-sm text-muted-foreground">
                    O disponível sai no ato; o excedente vira ordem de produção para a data. Só vale para produtos de atacado com ficha técnica.
                  </p>
                </div>
              )}

              {/* As formas de pagamento (pedido do dono, 22/12/2026: "formas de pagamento, está muito pequeno para selecionar…
                  pix dinheiro cartão ficar maior"): 56 px de altura, letra de 16 px em negrito e o ícone do tipo. A grade põe
                  quantas couberem com 7 rem cada (3 na coluna do pedido, 2 no celular) — nada rola para o lado. */}
              <div role="group" aria-label="Forma de pagamento" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,7rem),1fr))] gap-2">
                {formas.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={formaId === f.id}
                    data-forma={f.id}
                    onClick={() => setFormaId(f.id)}
                    className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-lg border-2 px-2 py-1.5 text-center text-base font-bold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${formaId === f.id ? 'border-primary bg-primary/15 text-foreground' : 'border-input bg-card hover:bg-secondary'}`}
                  >
                    <IconeDaForma tipo={f.tipo} />
                    <span className="max-w-full break-words">{f.nome}</span>
                  </button>
                ))}
                {formas.length === 0 && <span className="col-span-full text-sm text-muted-foreground">Cadastre formas em Financeiro.</span>}
                <button
                  type="button"
                  data-forma="dividir"
                  onClick={() => (motivoBase ? toast.error(motivoBase) : setDividindo(true))}
                  className="flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-input bg-card px-2 py-1.5 text-center text-base font-bold leading-tight hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Users className="h-5 w-5 flex-none" aria-hidden="true" />
                  <span className="max-w-full break-words">Dividir conta</span>
                </button>
              </div>

              {ehDinheiro && carrinho.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <InputMoeda ariaLabel="Valor recebido em dinheiro" value={recebido} onChange={setRecebido} placeholder="recebido" className="w-36" />
                  {notasSugeridas(Number(total.toFixed(2))).slice(0, 3).map((nota) => (
                    <button key={nota} type="button" data-nota={nota} onClick={() => setRecebido(nota.toFixed(2))} className="min-h-12 rounded-full border border-input bg-card px-3 font-mono text-base font-bold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {brl(nota)}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-stretch gap-3 border-t border-border pt-2">
                <div className="flex flex-none flex-col justify-center">
                  <span className="text-sm font-semibold text-secondary-foreground">Total{carrinho.length > 0 ? ` · ${itensTxt(pecas)}` : ''}</span>
                  <span className="font-mono text-3xl font-bold leading-none" data-teste="total">{brl(total)}</span>
                  {ehDinheiro && valorRecebido != null && carrinho.length > 0 && (
                    <span className="mt-1 text-base font-semibold" aria-live="polite" data-teste="troco">
                      {troco < 0 ? <>Faltam <b className="font-mono text-destructive">{brl(-troco)}</b></> : <>Troco <b className="font-mono text-ok">{brl(troco)}</b></>}
                    </span>
                  )}
                </div>
                <Button type="button" size="lg" className={`h-auto min-h-14 min-w-0 flex-1 whitespace-normal px-3 text-center font-bold leading-tight ${motivo ? 'text-base opacity-60' : 'text-lg'}`} onClick={() => finalizar()} disabled={enviando} aria-disabled={!!motivo} data-teste="receber">
                  {enviando ? 'Finalizando…' : motivo || 'Receber'}
                  {!motivo && <kbd className="rounded border border-current px-1 font-mono text-xs opacity-70">F9</kbd>}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {seletor && (
        <EditorDoItem
          produto={seletor.produto}
          variacoes={seletor.variacoes}
          complementos={seletor.complementos}
          editando={!!seletor.editando}
          inicial={seletor.editando ? { variacaoId: seletor.editando.variacaoId, complementos: seletor.editando.complementos, observacao: seletor.editando.observacao, qtd: seletor.editando.qtd } : undefined}
          aoConfirmar={confirmarSeletor}
          aoTirar={seletor.editando ? () => { const it = seletor.editando!; setSeletor(null); tirar(it); } : undefined}
          aoFechar={() => setSeletor(null)}
        />
      )}

      {conferindoPix && formaSel && (
        <ReceberPixTransferido
          valor={total}
          chave={chaveDoDono(formas)}
          enviando={enviando}
          voltarPara="busca-balcao"
          aoFechar={() => setConferindoPix(false)}
          aoConfirmar={(conferencia) => void finalizar([{ forma: formaSel.nome, valor: total, formaPagamentoId: formaSel.id, conferencia }])}
        />
      )}

      {dividindo && (
        <DividirConta
          total={total}
          servico={conta.servicoCentavos / 100}
          itens={carrinho.map((i) => ({ key: i.key, rotulo: `${i.qtd}× ${i.nome}`, valor: centavosDaLinha(i.preco, i.qtd) / 100 }))}
          formas={formas}
          enviando={enviando}
          aoReceber={(pags) => finalizar(pags)}
          aoFechar={() => setDividindo(false)}
        />
      )}

      {descartando && (
        <Dialogo
          titulo="Descartar este pedido?"
          aoFechar={() => setDescartando(false)}
          largura="sm"
          alerta
          voltarPara="busca-balcao"
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setDescartando(false)}>Voltar</Button>
              <Button
                type="button"
                variant="destructive"
                onClick={async () => {
                  setDescartando(false);
                  if (recebimentoEmCurso()) return; // FIN-R4-01: nada some no meio do recebimento
                  // O pedido com pagamento na maquininha não some calado: a cobrança ficaria sem venda (FIN-R2-10). Confere
                  // antes — a que o gestor já marcou cancelada no painel TEF sai da conta.
                  let restantes: CobrancaDaMaquininha[] = [];
                  try {
                    restantes = tefRef.current.length ? await conferirCobrancas() : [];
                  } catch (e) {
                    // A consulta achou uma cobrança SEM VENDA (FIN-R14-05): o mesmo aviso do painel TEF; o pedido fica até conferir.
                    if ((e as any)?.code === 'TEF_COBRANCA_SEM_VENDA') {
                      avisarSemVenda((e as any).details.cobrancas);
                      return;
                    }
                    throw e;
                  }
                  if (restantes.length) {
                    toast.error('Este pedido já tem pagamento na maquininha. Conclua a venda, ou estorne o pagamento na maquininha e marque-o cancelado no painel TEF antes de descartar.', 12000);
                    return;
                  }
                  limparPedido();
                }}
              >
                Descartar pedido
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted-foreground">{itensTxt(pecas)} saem da tela. Nada foi cobrado.</p>
        </Dialogo>
      )}

      {/* O restante sem a maquininha (FIN-R5-03, rodada 8): só segue com a confirmação de quem recebeu por outro meio. Rodada 9: o
          mesmo diálogo quando o TEF VOLTA depois do recebimento por fora (a parte fica bloqueada para cobrança: "Já recebi por fora"
          com a senha do gestor, ou "Não recebi — cobrar na maquininha") e quando o pagamento mudou depois da marca. */}
      {foraDaMaquininha && (() => {
        const d = foraDaMaquininha;
        const fechar = () => {
          setForaDaMaquininha(null);
          setSenhaFora('');
        };
        // A marca sai só por decisão explícita do operador ("não recebi") — nunca por uma recusa do servidor.
        const tirarMarcas = () => {
          foraRef.current = foraRef.current.filter((m) => !d.marcas.some((x) => x.chave === m.chave && x.parte === m.parte));
          mexeuNoRecebimento();
        };
        const somaFora = d.semMaquininha.reduce((s, p) => s + p.centavos, 0);
        const titulo =
          d.modo === 'tef-voltou'
            ? `A maquininha voltou. Você já recebeu ${brl(somaFora / 100)} por outro meio?`
            : d.modo === 'divergente'
              ? 'Esta venda tem valor recebido por fora'
              : d.modo === 'sem-venda'
                ? 'Há cobrança na maquininha sem venda ligada'
                : 'Receber o restante sem a maquininha?';
        const rotuloFora = d.modo === 'confirmar' ? 'Sem a maquininha' : 'Recebido por fora';
        return (
          <Dialogo
            titulo={titulo}
            aoFechar={fechar}
            largura="sm"
            alerta
            voltarPara="busca-balcao"
            rodape={
              <>
                <Button type="button" variant="outline" onClick={fechar}>Voltar</Button>
                {d.modo === 'confirmar' && (
                  <Button
                    type="button"
                    onClick={() => {
                      // A confirmação fica presa à chave, à parte, à forma e ao valor — e vai à sessão da aba (V149).
                      foraRef.current = [...foraRef.current.filter((m) => !d.marcas.some((x) => x.chave === m.chave && x.parte === m.parte)), ...d.marcas];
                      mexeuNoRecebimento();
                      fechar();
                      void finalizar(d.pagamentos);
                    }}
                  >
                    Recebi por outro meio
                  </Button>
                )}
                {d.modo === 'tef-voltou' && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={enviando}
                      onClick={() => {
                        tirarMarcas();
                        fechar();
                        void finalizar(d.pagamentos);
                      }}
                    >
                      Não recebi — cobrar na maquininha
                    </Button>
                    <Button
                      type="button"
                      disabled={enviando || !senhaFora}
                      onClick={() => void finalizar(d.pagamentos, { senhaGestor: senhaFora })}
                    >
                      Já recebi por fora
                    </Button>
                  </>
                )}
                {d.modo === 'divergente' && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      tirarMarcas();
                      fechar();
                    }}
                  >
                    Não recebi — desfazer a marca
                  </Button>
                )}
                {/* Em OUTRA aba: o pedido desta tela (mesmo o só em dinheiro, que a sessão da aba não guarda) fica aqui. */}
                {d.modo === 'sem-venda' && (
                  <a href="/tef" target="_blank" rel="noopener noreferrer" className={buttonVariants()}>
                    Abrir o painel TEF
                  </a>
                )}
              </>
            }
          >
            <div className="space-y-2 text-sm">
              {d.modo === 'confirmar' && <p>A maquininha (TEF) está desligada nesta loja e não cobrou o restante desta venda.</p>}
              {d.modo === 'tef-voltou' && <p>A maquininha (TEF) voltou a ficar ligada nesta loja antes de a venda fechar.</p>}
              {d.modo === 'divergente' && d.motivo && <p>{d.motivo}</p>}
              {d.modo === 'sem-venda' && (
                <>
                  <p>
                    Há {d.semVenda && d.semVenda.length > 1 ? `${d.semVenda.length} cobranças` : 'cobrança'} na maquininha de antes da
                    atualização do sistema, sem venda ligada. Nada foi cobrado agora e os itens continuam na tela.
                  </p>
                  <ul className="space-y-1">
                    {(d.semVenda ?? []).map((c) => (
                      <li key={`sem-venda-${c.id}`} className="flex flex-wrap justify-between gap-2 font-semibold">
                        <span>
                          {dataHoraNaLoja(c.criadoEm)} · {c.forma}
                          {c.nsu ? <span className="font-mono font-normal text-muted-foreground"> · NSU {c.nsu}</span> : null}
                        </span>
                        <span className="font-mono">{brl(c.valor)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-muted-foreground">
                    Um gestor confere em Financeiro › TEF / maquininha (abre em outra aba): estorna na maquininha e marca a cobrança
                    como cancelada. Depois, receba de novo.
                  </p>
                </>
              )}
              {d.modo !== 'sem-venda' && (
              <ul className="space-y-1">
                {d.aprovadas.map((p, i) => (
                  <li key={`aprovada-${i}`} className="flex flex-wrap justify-between gap-2">
                    <span>Aprovado na maquininha · {p.forma}</span>
                    <span className="font-mono">{brl(p.centavos / 100)}</span>
                  </li>
                ))}
                {d.semMaquininha.map((p, i) => (
                  <li key={`sem-maquininha-${i}`} className="flex flex-wrap justify-between gap-2 font-semibold">
                    <span>{rotuloFora} · {p.forma}</span>
                    <span className="font-mono">{brl(p.centavos / 100)}</span>
                  </li>
                ))}
              </ul>
              )}
              {d.modo === 'confirmar' && (
                <p className="text-muted-foreground">
                  Confirme só se você já recebeu esse valor por outro meio. Se a maquininha voltar, clique Voltar e receba de novo: ela
                  cobra o restante.
                </p>
              )}
              {d.modo === 'tef-voltou' && (
                <>
                  <p className="text-muted-foreground">
                    Se você já recebeu esse valor, um gestor confirma com a senha: ele entra como recebido fora da maquininha e nada é
                    cobrado de novo. Se NÃO recebeu, cobre na maquininha.
                  </p>
                  <label htmlFor="pdv-fora-senha" className="block font-medium">Senha de quem libera</label>
                  <Input
                    id="pdv-fora-senha"
                    {...campoSenhaFora}
                    value={senhaFora}
                    onChange={(e) => setSenhaFora(e.target.value)}
                    placeholder="presidente, gerente ou supervisão"
                  />
                </>
              )}
            </div>
          </Dialogo>
        );
      })()}

      {/* Aguardando maquininha (TEF) */}
      {tefStatus && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/60 p-4">
          <Card className="w-full max-w-sm p-6 text-center">
            <p className="font-display text-lg font-bold">Aguardando pagamento</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Peça ao cliente para inserir ou aproximar o cartão na maquininha.
            </p>
            <p className="mt-4 font-mono text-2xl font-bold">{brl(tefStatus.centavos / 100)}</p>
            <p className="mt-3 animate-pulse text-xs uppercase tracking-wide text-foreground">
              processando…
            </p>
          </Card>
        </div>
      )}

      {/* Comprovante */}
      {comprovante && (
        <Dialogo
          titulo="Venda concluída"
          aoFechar={novaVenda}
          largura="sm"
          voltarPara="busca-balcao"
          rodape={<Button type="button" className="w-full" data-foco-inicial="" onClick={novaVenda}>Nova venda</Button>}
        >
          <div className="text-center">
            {comprovante.senha != null ? (
              <div className="rounded-xl border border-primary/50 bg-primary/10 py-3">
                <p className="text-sm uppercase tracking-wide text-muted-foreground">Senha</p>
                <p className="font-mono text-4xl font-bold">{rotuloSenha(comprovante.senha, comprovante.senhaPrefixo)}</p>
              </div>
            ) : comprovante.mesaInformada ? (
              <div className="rounded-xl border border-primary/50 bg-primary/10 py-3">
                <p className="text-sm uppercase tracking-wide text-muted-foreground">Mesa</p>
                <p className="font-mono text-4xl font-bold">{comprovante.mesaInformada}</p>
              </div>
            ) : null}
            {comprovante.consumo === 'viagem' && <p className="mt-2 text-base font-bold uppercase tracking-wide">Para viagem</p>}
            {comprovante.consumo === 'local' && !comprovante.mesaInformada && (
              <p className="mt-2 text-base font-bold uppercase tracking-wide">Comer na loja · Mesa</p>
            )}
            <p className="mt-3 font-mono text-3xl font-bold">{brl(comprovante.total)}</p>
            {comprovante.taxaServicoPct > 0 && (
              <p className="mt-1 text-sm text-muted-foreground">inclui {comprovante.taxaServicoPct}% de serviço</p>
            )}
            {comprovante.trocoInformado > 0 && (
              <p className="mt-1 text-lg font-semibold">Troco <span className="font-mono text-ok">{brl(comprovante.trocoInformado)}</span></p>
            )}
            {comprovante.nfce && (
              <p className="mt-2 text-sm text-muted-foreground">
                NFC-e {comprovante.nfce.numero} · {comprovante.nfce.status}
                {comprovante.nfce.chave && (
                  <span className="mt-0.5 block break-all font-mono text-xs">{comprovante.nfce.chave}</span>
                )}
              </p>
            )}
            {comprovante.encomendas?.length > 0 && (
              <div className="mt-3 rounded-lg border border-primary/50 bg-primary/5 p-2 text-left text-xs">
                <p className="font-semibold">📅 Encomendas agendadas</p>
                <ul className="mt-1 space-y-0.5">
                  {comprovante.encomendas.map((e: any, i: number) => (
                    <li key={i} className="flex justify-between gap-2">
                      <span className="truncate">{e.quantidade}× {e.descricao}</span>
                      <span className="whitespace-nowrap font-mono">{e.dataEntrega}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Dialogo>
      )}
      </div>
      </TerminalGate>
      {aviso.dialogo}
    </Shell>
  );
}
