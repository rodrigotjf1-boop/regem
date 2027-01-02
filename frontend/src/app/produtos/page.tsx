'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, getCategoria, getToken, podeVerFinanceiro } from '@/lib/api';
import { textoOpcionalDaEdicao, valorOpcionalDaEdicao } from '@/lib/campo-opcional';
import { numeroDoPreco, precoNoCardapioDigital, precoQueMudou, recusaDoPrecoNoCardapio } from '@/lib/preco-do-canal';
import { toast } from '@/lib/toast';
import { destinosDepoisDaFalha } from '@/lib/kds-fila';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Shell } from '@/components/app-shell/shell';
import { vazio, type Variacao, type Combo } from '@/components/produtos/types';
import { useProdutosData } from '@/components/produtos/use-produtos-data';
import { CategoriasCard } from '@/components/produtos/categorias-card';
import { OpcoesCard } from '@/components/produtos/opcoes-card';
import { ComplementosCatalogoCard } from '@/components/produtos/complementos-catalogo-card';
import { ProdutoEtapasCard } from '@/components/produtos/produto-etapas-card';
import { ProdutoForm } from '@/components/produtos/produto-form';
import { DestinosCard } from '@/components/produtos/destinos-card';
import { FaixasCard } from '@/components/produtos/faixas-card';
import { ComplementosCard } from '@/components/produtos/complementos-card';
import { ProdutosLista } from '@/components/produtos/produtos-lista';
import { CardapioDePapel } from '@/components/produtos/cardapio-de-papel';
import { PapelComPrecoAntigo } from '@/components/produtos/papel-com-preco-antigo';
import { JuntarCopias } from '@/components/produtos/juntar-copias';
import { ForaDeVendaNoCardapio } from '@/components/seguranca-alimentos/fora-de-venda';
import { foraDeVenda } from '@/lib/fora-de-venda';
import { PublicarIntegracoes } from '@/components/produtos/publicar-integracoes';
import { AvisosAoCliente } from '@/components/produtos/avisos-ao-cliente';
import { BebidaAlcoolica, veABebida } from '@/components/produtos/bebida/bebida-alcoolica';
import { AvisosDoProdutoCard } from '@/components/produtos/avisos-do-produto-card';
import { BarraCodigosPdv } from '@/components/produtos/barra-codigos-pdv';
import { useCodigosPdv } from '@/components/produtos/use-codigos-pdv';
import { setorDoProdutoNovo } from '@/lib/setor-do-produto-novo';
import Link from 'next/link';
import {
  ONDE_VENDE_NOVO,
  camposDoOndeVende,
  estadoDeVenda,
  linkDaGestao,
  mudancasAoEditar,
  type EstadoDeVenda,
  type OndeVende,
} from '@/lib/cadastro-onde-vende';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Canais de delivery cujo catálogo pode ser pausado por produto ("Ativo no iFood").
// Só marketplaces de cardápio — n8n/mercadopago não entram.
const CANAL_LABEL: Record<string, string> = {
  ifood: 'iFood',
  '99food': '99food',
  anotaai: 'Anota Aí',
  cardapio_web: 'Cardápio Web',
  rappi: 'Rappi',
  keeta: 'Keeta',
};

/** Os pratos que saem no cardápio sem descrição: os mesmos que o cartão "Assistentes de IA" conta. */
const semDescricao = (lista: any[]): any[] => lista.filter((p) => p.ativo !== false && !String(p.descricao ?? '').trim());

export default function ProdutosPage() {
  const router = useRouter();
  const { produtos, categorias, fichas, setores, equipamentos, erro, setErro, reload } =
    useProdutosData();
  // "Mostrar código PDV": editar o código direto nas listas de Produtos, Complementos e Opções.
  const codigos = useCodigosPdv(reload);

  const [f, setF] = useState<any>(vazio());
  const [editId, setEditId] = useState<string | null>(null);
  const [aba, setAba] = useState<'produtos' | 'complementos' | 'opcoes' | 'avisos' | 'bebida'>('produtos');
  // Do cartão "Assistentes de IA" (mig 655): só os pratos sem descrição, `/produtos?falta=descricao`.
  const [soSemDescricao, setSoSemDescricao] = useState(false);
  // "Bebida alcoólica" (mig 661 e 666): só do presidente e do gerente, e só pela internet. Lida depois do 1º desenho (V35).
  const [comBebida, setComBebida] = useState(false);
  // Quem vem de outra tela completar os avisos chega neles: `/produtos?aba=avisos`. Do Mister, `?aba=bebida`.
  useEffect(() => {
    const pedida = new URLSearchParams(window.location.search).get('aba');
    const podeVer = veABebida();
    setComBebida(podeVer);
    if (pedida === 'avisos') setAba('avisos');
    setSoSemDescricao(new URLSearchParams(window.location.search).get('falta') === 'descricao');
    if (pedida === 'bebida' && podeVer) setAba('bebida');
  }, []);
  // O "prato do dia" de Estoque › Desperdício abre o produto: `/produtos?produto=<id>`, uma vez, quando a lista chega.
  const pedido = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (pedido.current === undefined) pedido.current = new URLSearchParams(window.location.search).get('produto');
    const id = pedido.current;
    if (!id || !(produtos as any[] | null)?.some((p) => p.id === id)) return;
    pedido.current = null;
    window.history.replaceState(null, '', '/produtos');
    void editar(id);
    // Só quando a lista chega: `editar` é desta mesma tela.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [produtos]);
  const [formAberto, setFormAberto] = useState(false); // cadastro/edição em modal
  const [modalAba, setModalAba] = useState<'info' | 'complementos' | 'disponibilidade'>('info');
  const [catSel, setCatSel] = useState<string>(''); // categoria selecionada (filtra a grade)
  const [salvando, setSalvando] = useState(false);
  // Lido em estado (não no render) p/ não descasar o SSR — hydration mismatch.
  const [verFin, setVerFin] = useState(false);
  const [cardapio, setCardapio] = useState<any>(null); // token/base p/ "copiar link"
  const [integracoes, setIntegracoes] = useState<any[]>([]); // canais de delivery (ativos)
  // iFood pelo Orzuni (mig 369): o direito é ligado pela distribuição; desligado, a tela não mostra
  // nem manda os campos do iFood (o servidor também não os grava).
  const [ifoodLigado, setIfoodLigado] = useState(false);
  // R3 F7: "Preço e pausa na 99" ligado (o "Onde vende" ao criar ganha a 99); o "Onde vende" do produto novo; e o estado de
  // venda que o formulário de editar leu (ao salvar, só o que mudou vai — a Gestão do catálogo pode ter mudado no meio).
  const [com99, setCom99] = useState(false);
  const [ondeVende, setOndeVende] = useState<OndeVende>(ONDE_VENDE_NOVO);
  const [antesDeVenda, setAntesDeVenda] = useState<EstadoDeVenda | null>(null);
  // O custo manual e o preço promocional como vieram do servidor: esvaziar o campo LIMPA (manda null); vazio que já era
  // vazio não manda nada (ERR-636, `lib/campo-opcional.ts`).
  // Os dois preços (mig 609, P-6) também: ao editar, só o que a pessoa mudou vai ao servidor — a Gestão do catálogo pode ter
  // mudado o outro no meio.
  const valoresAntes = useRef<{
    precoCusto: string;
    precoPromocional: string;
    ibscbsCClassTrib: string;
    precoVenda: string;
    precoCardapio: string;
  }>({
    precoCusto: '',
    precoPromocional: '',
    ibscbsCClassTrib: '',
    precoVenda: '',
    precoCardapio: '',
  });
  // A versão (o `updatedAt`) do produto que o formulário leu: o combo salvo confere com ela e, se outra pessoa salvou no meio,
  // o servidor recusa (409) em vez de gravar por cima (EST-R2-05).
  const versaoLida = useRef<string | null>(null);
  // "Também aparece em" (mig 610): a lista que o formulário LEU vai junto no salvar (`categoriasExtrasAntes`) — se outra pessoa
  // mudou no meio, o servidor recusa (409) e a tela mostra o que está salvo. A dica do "Duplicar" (VC-7) aparece no 1º toque.
  const extrasLidas = useRef<string[]>([]);
  // A principal SALVA do produto aberto (null = novo): o aviso da troca da principal é sobre ela (2ª revisão).
  const [principalLida, setPrincipalLida] = useState<string | null>(null);
  const [conflitoExtras, setConflitoExtras] = useState<string[] | null>(null);
  const [dicaDuplicar, setDicaDuplicar] = useState(false);
  // "Juntar cópias" (VC-8) relê os pares quando a lista de produtos muda.
  const [versaoLista, setVersaoLista] = useState(0);
  useEffect(() => setVersaoLista((v) => v + 1), [produtos]);
  // O cardápio de papel (mig 616): quem muda o produto imprime a folha (PA-9; a régua de verdade é a do servidor).
  const [imprime, setImprime] = useState(false);
  const [folhasBaixadas, setFolhasBaixadas] = useState(0);

  // categoria rápida
  const [catNome, setCatNome] = useState('');

  // complementos (opcionais/adicionais) — só ao editar um produto salvo
  const [comps, setComps] = useState<any[]>([]);
  const [fichaIngs, setFichaIngs] = useState<any[]>([]);
  const [insumos, setInsumos] = useState<any[]>([]);
  const [novoGrupo, setNovoGrupo] = useState({ nome: '', tipo: 'remover' });

  // destinos de produção (KDS/impressora) — só ao editar
  const [destinosSel, setDestinosSel] = useState<string[]>([]);
  // A última seleção que o servidor TEM (lida ou salva): é para ela que a tela volta se a troca falhar (KDS-R2-06).
  const destinosSalvosRef = useRef<string[]>([]);
  const [salvandoDest, setSalvandoDest] = useState(false);
  const [faixas, setFaixas] = useState<{ qtdMin: string; descontoPct: string }[]>([]);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    setVerFin(podeVerFinanceiro());
    setImprime(['presidente', 'gerente', 'supervisao'].includes(getCategoria() ?? ''));
    api.cardapioConfig().then(setCardapio).catch(() => {});
    api.integracoesDelivery().then((r: any) => setIntegracoes(Array.isArray(r) ? r : [])).catch(() => {});
    api.ifoodPeloOrzuni().then((r: any) => setIfoodLigado(r?.ligado === true)).catch(() => setIfoodLigado(false));
    api.precosNa99().then((r: any) => setCom99(r?.ligado === true)).catch(() => setCom99(false));
    reload();
  }, [reload, router]);

  // O produto NOVO abre com o setor dos outros (pedido do dono, 24/12/2026 — `lib/setor-do-produto-novo.ts`); trocar a categoria
  // leva o setor dos outros DELA, enquanto a pessoa não escolheu outro setor.
  const setorAutomatico = useRef<string>('');
  const set = (patch: any) =>
    setF((s: any) => {
      const prox = { ...s, ...patch };
      if (!editId && 'categoriaId' in patch && !('setorProducaoId' in patch) && s.setorProducaoId === setorAutomatico.current) {
        const auto = setorDoProdutoNovo(produtos ?? [], setores, prox.categoriaId || null);
        setorAutomatico.current = auto;
        prox.setorProducaoId = auto;
      }
      return prox;
    });
  // Categorias são planas (sem subcategoria) — o rótulo é só o nome.
  const catLabel = (c: any) => c.nome;
  // Só os canais de delivery ATIVOS e em uso viram toggle no cadastro.
  const canaisAtivos = integracoes
    .filter((i) => i.ativo && CANAL_LABEL[i.canal])
    .map((i) => ({ canal: i.canal, label: CANAL_LABEL[i.canal] }));

  function novo() {
    setEditId(null);
    valoresAntes.current = { precoCusto: '', precoPromocional: '', ibscbsCClassTrib: '', precoVenda: '', precoCardapio: '' };
    versaoLida.current = null;
    extrasLidas.current = [];
    setPrincipalLida(null);
    setConflitoExtras(null);
    setDicaDuplicar(false);
    setorAutomatico.current = setorDoProdutoNovo(produtos ?? [], setores);
    setF({ ...vazio(), setorProducaoId: setorAutomatico.current });
    setOndeVende(ONDE_VENDE_NOVO);
    setAntesDeVenda(null);
    setComps([]);
    setFichaIngs([]);
    setDestinosSel([]);
    destinosSalvosRef.current = [];
    setFaixas([]);
  }
  function abrirNovo() {
    novo();
    setModalAba('info');
    setFormAberto(true);
    // Os itens de estoque só eram carregados ao EDITAR (junto dos complementos): no produto novo
    // a lista "Item de estoque (revenda)" vinha vazia e não dava para ligar na criação.
    api.estoqueItens().then((its) => setInsumos(its as any[])).catch(() => {});
  }
  function fecharForm() {
    setFormAberto(false);
    novo();
  }
  // A categoria escolhida mostra também quem "também aparece" nela (mig 610), com a marca na linha.
  const produtosFiltrados = catSel
    ? (produtos ?? []).filter(
        (p: any) => p.categoriaId === catSel || (Array.isArray(p.categoriasExtras) && p.categoriasExtras.includes(catSel)),
      )
    : (produtos ?? []);

  function toggleDestino(id: string) {
    setDestinosSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  async function salvarDestinos() {
    if (!editId) return;
    setSalvandoDest(true);
    try {
      await api.setDestinosProduto(editId, destinosSel);
      destinosSalvosRef.current = [...destinosSel];
      toast.success('Destinos de produção salvos.');
    } catch (e) {
      // KDS-R2-06: nada mudou no servidor (a troca é uma transação) — a seleção volta à que ficou valendo, relida; a tela
      // não mostra mais "Montagem" marcada com o servidor seguindo a "Chapa".
      const relidos = await api.destinosProduto(editId).catch(() => null);
      const r = destinosDepoisDaFalha(relidos, destinosSalvosRef.current, e instanceof Error ? e.message : 'Erro ao salvar destinos');
      setDestinosSel(r.selecao);
      setErro(r.mensagem);
    } finally {
      setSalvandoDest(false);
    }
  }

  async function salvarFaixas() {
    if (!editId) return;
    try {
      await api.setProdutoFaixas(
        editId,
        faixas
          .filter((f) => f.qtdMin !== '')
          .map((f) => ({
            qtdMin: Number(f.qtdMin),
            descontoPct: Number(String(f.descontoPct).replace(',', '.')) || 0,
          })),
      );
      toast.success('Faixas de atacado salvas.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar faixas');
    }
  }

  async function carregarComplementos(produtoId: string, fichaId?: string) {
    try {
      const [cs, its, dest, fx] = await Promise.all([
        api.produtoComplementos(produtoId),
        api.estoqueItens().catch(() => []),
        api.destinosProduto(produtoId).catch(() => []),
        api.produtoFaixas(produtoId).catch(() => []),
      ]);
      setComps(cs as any[]);
      setInsumos(its as any[]);
      setDestinosSel((dest as any[]).map((d) => d.equipamentoId));
      destinosSalvosRef.current = (dest as any[]).map((d) => d.equipamentoId);
      setFaixas((fx as any[]).map((f) => ({
        qtdMin: String(f.qtdMin),
        descontoPct: f.descontoPct != null ? String(f.descontoPct) : '',
      })));
      if (fichaId) {
        const fi: any = await api.ficha(fichaId).catch(() => null);
        setFichaIngs(fi?.ingredientes ?? []);
      } else {
        setFichaIngs([]);
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao carregar opcionais');
    }
  }

  async function editar(id: string) {
    try {
      const p: any = await api.produto(id);
      // O custo calculado só vem na LISTA (a rota de um produto não o calcula): sem isto o campo
      // "Custo (calculado)" ficava sempre em "Calculado ao salvar" ao editar.
      const daLista: any = (produtos as any[]).find((x) => x.id === id);
      setAntesDeVenda(estadoDeVenda(p));
      valoresAntes.current = {
        precoCusto: String(p.precoCusto ?? ''),
        precoPromocional: String(p.precoPromocional ?? ''),
        ibscbsCClassTrib: String(p.ibscbsCClassTrib ?? ''),
        precoVenda: String(p.precoVenda ?? ''),
        precoCardapio: String(p.precoCardapio ?? ''),
      };
      versaoLida.current = p.updatedAt ? String(p.updatedAt) : null;
      extrasLidas.current = Array.isArray(p.categoriasExtras) ? [...p.categoriasExtras] : [];
      setPrincipalLida(p.categoriaId ?? null);
      setConflitoExtras(null);
      setDicaDuplicar(false);
      setEditId(id);
      setModalAba('info');
      setFormAberto(true);
      await carregarComplementos(id, p.fichaId || undefined);
      setF({
        codigo: p.codigo ?? '',
        nome: p.nome ?? '',
        // Só para a faixa "Este produto está inativo" e o "Reativar" — o salvar não manda o ativo.
        ativo: p.ativo !== false,
        descricao: p.descricao ?? '',
        categoriaId: p.categoriaId ?? '',
        categoriasExtras: Array.isArray(p.categoriasExtras) ? [...p.categoriasExtras] : [],
        fichaId: p.fichaId ?? '',
        itemId: p.itemId ?? '',
        itemUnidade: p.itemUnidade ?? '',
        tipo: p.tipo ?? 'simples',
        unidadeMedida: p.unidadeMedida ?? 'unidade',
        precoVenda: p.precoVenda ?? '',
        precoCardapio: p.precoCardapio ?? '', // vazio = igual ao balcão (mig 609)
        precoCusto: p.precoCusto ?? '',
        // Custo derivado (read-only, gateado no servidor por ver_financeiro).
        custoEfetivo: p.custoEfetivo ?? daLista?.custoEfetivo ?? null,
        custoEfetivoDelivery: p.custoEfetivoDelivery ?? daLista?.custoEfetivoDelivery ?? null,
        custoFonte: p.custoFonte ?? daLista?.custoFonte ?? null,
        itemNome: p.itemNome ?? null,
        controlaEstoque: p.controlaEstoque ?? true,
        validadeDias: p.validadeDias ?? '',
        controlaValidade: p.controlaValidade ?? false,
        validadeFechadoDias: p.validadeFechadoDias ?? '',
        validadeAbertoDias: p.validadeAbertoDias ?? '',
        vaiParaProducao: p.vaiParaProducao ?? true,
        setorProducaoId: p.setorProducaoId ?? '',
        tempoPreparoMin: p.tempoPreparoMin ?? '',
        imagemRef: p.imagemRef ?? '',
        precoPromocional: p.precoPromocional ?? '',
        disponivelCardapio: p.disponivelCardapio ?? true,
        disponivelBalcao: p.disponivelBalcao ?? true,
        destaque: p.destaque ?? false,
        atacadoAtivo: p.atacadoAtivo ?? false,
        selos: p.selos ?? [],
        canaisPausados: p.canaisPausados ?? [],
        // O banco devolve "34.90"; no campo, com vírgula (o servidor aceita as duas).
        precoIfood: p.precoIfood != null ? String(p.precoIfood).replace('.', ',') : '',
        noIfood: p.noIfood === true,
        // A seção "99" do editar (MP-11): o preço só para ler (muda na Gestão do catálogo); a marca vai se mudou.
        preco99: p.preco99 != null ? String(p.preco99).replace('.', ',') : '',
        na99: p.na99 === true,
        sugestoes: p.sugestoes ?? [],
        duracaoMin: p.duracaoMin ?? '',
        vendaMultiplo: p.vendaMultiplo ?? '',
        ncm: p.ncm ?? '',
        cfop: p.cfop ?? '',
        origem: p.origem ?? '0',
        csosn: p.csosn ?? '102',
        cstIcms: p.cstIcms ?? '',
        gtin: p.gtin ?? '',
        cstPis: p.cstPis ?? '',
        aliqPis: p.aliqPis ?? '',
        cstCofins: p.cstCofins ?? '',
        aliqCofins: p.aliqCofins ?? '',
        ibscbsCClassTrib: p.ibscbsCClassTrib ?? '', // vazio = a sugestão pela família (mig 601)
        variacoes: (p.variacoes ?? []).map((v: any) => ({
          id: v.id ? String(v.id) : undefined,
          nome: v.nome,
          codigo: v.codigo ?? '',
          precoVenda: v.precoVenda,
          precoCardapio: v.precoCardapio ?? '',
          fatorFicha: v.fatorFicha ?? '1',
          tamanho: v.atributos?.tamanho ?? '',
          cor: v.atributos?.cor ?? '',
        })),
        combo: (p.combo ?? []).map((c: any) => ({
          componenteProdutoId: c.componenteProdutoId,
          quantidade: c.quantidade ?? '1',
        })),
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return true;
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao abrir');
      return false;
    }
  }

  async function salvar(e?: React.FormEvent) {
    e?.preventDefault();
    setErro('');
    // Os dois preços (mig 609, P-11): o do balcão é obrigatório (zero vale) e não negativo; o do cardápio digital, em branco
    // = o do balcão, senão maior que zero. O servidor confere de novo (DTO, serviço e a restrição do banco).
    const balcao = numeroDoPreco(f.precoVenda);
    if (balcao === null || Number.isNaN(balcao)) {
      setErro('Informe o preço no balcão (ex.: 19,90).');
      return;
    }
    if (balcao < 0) {
      setErro('O preço no balcão não pode ser negativo.');
      return;
    }
    const recusaDoCardapio = recusaDoPrecoNoCardapio(f.precoCardapio);
    if (recusaDoCardapio) {
      setErro(recusaDoCardapio);
      return;
    }
    for (const v of f.variacoes as Variacao[]) {
      const nomeDaVariacao = v.nome?.trim() || 'sem nome';
      const balcaoDaVariacao = numeroDoPreco(v.precoVenda);
      if (balcaoDaVariacao !== null && (Number.isNaN(balcaoDaVariacao) || balcaoDaVariacao < 0)) {
        setErro(`O preço no balcão da variação "${nomeDaVariacao}" não pode ser negativo nem inválido.`);
        return;
      }
      const recusa = recusaDoPrecoNoCardapio(v.precoCardapio, `O preço no cardápio digital da variação "${nomeDaVariacao}"`);
      if (recusa) {
        setErro(recusa);
        return;
      }
    }
    // Preço promocional ("por") tem de ser menor que o preço do cardápio digital ("de") — a promoção só vale lá (P-5);
    // em branco, o do balcão. Senão o cardápio mostraria "de R$20 por R$30" (promoção mais cara).
    const pv = precoNoCardapioDigital(f.precoVenda, f.precoCardapio);
    const pp = f.precoPromocional !== '' ? Number(String(f.precoPromocional).replace(',', '.')) : null;
    // Zero ou negativo não é promoção (PROMO-R1-03): o −5 virava crédito no cardápio. O servidor confere de novo.
    if (pp !== null && Number.isFinite(pp) && pp <= 0) {
      setErro('O preço promocional tem de ser maior que zero. Para tirar a promoção, deixe o campo vazio.');
      return;
    }
    if (pp !== null && pp > 0 && pv > 0 && pp >= pv) {
      setErro(
        numeroDoPreco(f.precoCardapio) !== null
          ? 'O preço promocional deve ser menor que o preço no cardápio digital.'
          : 'O preço promocional deve ser menor que o preço no cardápio digital (em branco, o do balcão).',
      );
      return;
    }
    setSalvando(true);
    try {
      const body: any = {
        codigo: f.codigo || undefined,
        nome: f.nome,
        descricao: f.descricao || undefined,
        categoriaId: f.categoriaId || undefined,
        // null (e não "ausente"): tirar a ficha ou o item precisa CHEGAR ao servidor — ausente
        // mantém o que estava, e o produto trocado de ficha para revenda seguia baixando a ficha.
        fichaId: f.fichaId || null,
        itemId: f.itemId || null,
        itemUnidade: f.itemId ? f.itemUnidade || null : null,
        tipo: f.tipo,
        unidadeMedida: f.unidadeMedida || 'unidade',
        precoVenda: balcao,
        // O preço no cardápio digital (mig 609): em branco = null (vale o do balcão).
        precoCardapio: numeroDoPreco(f.precoCardapio),
        // Esvaziar o custo manual volta ao custo calculado (null limpa no servidor; ausente mantinha o 0 — ERR-636).
        precoCusto: valorOpcionalDaEdicao(f.precoCusto, valoresAntes.current.precoCusto),
        controlaEstoque: f.controlaEstoque,
        validadeDias: f.validadeDias !== '' ? Number(f.validadeDias) : undefined,
        controlaValidade: f.controlaValidade,
        validadeFechadoDias: f.validadeFechadoDias !== '' ? Number(f.validadeFechadoDias) : undefined,
        validadeAbertoDias: f.validadeAbertoDias !== '' ? Number(f.validadeAbertoDias) : undefined,
        vaiParaProducao: f.vaiParaProducao,
        // No produto novo, "— nenhum —" vai como null (escolhido): ausente, o servidor põe o setor dos outros (24/12/2026).
        setorProducaoId: f.setorProducaoId || (editId ? undefined : null),
        tempoPreparoMin: f.tempoPreparoMin !== '' ? Number(f.tempoPreparoMin) : undefined,
        imagemRef: f.imagemRef || undefined,
        precoPromocional: valorOpcionalDaEdicao(f.precoPromocional, valoresAntes.current.precoPromocional),
        disponivelCardapio: f.disponivelCardapio,
        disponivelBalcao: f.disponivelBalcao,
        destaque: f.destaque,
        atacadoAtivo: f.atacadoAtivo,
        selos: f.selos,
        canaisPausados: f.canaisPausados ?? [],
        // iFood pelo Orzuni (mig 369): só com o direito ligado. O preço vai como DIGITADO (o servidor
        // aceita vírgula e recusa o que não entende com o motivo); vazio = null, o Regem deixa de mexer
        // no preço do iFood. Nada de Number() aqui: "abc" viraria NaN → null e apagaria o preço.
        ...(ifoodLigado
          ? {
              precoIfood: String(f.precoIfood ?? '').trim() === '' ? null : String(f.precoIfood).trim(),
              noIfood: f.noIfood === true,
            }
          : {}),
        sugestoes: f.sugestoes ?? [],
        duracaoMin: f.duracaoMin !== '' ? Number(f.duracaoMin) : undefined,
        vendaMultiplo: f.vendaMultiplo !== '' ? Number(f.vendaMultiplo) : undefined,
        ncm: f.ncm || undefined,
        cfop: f.cfop || undefined,
        origem: f.origem || undefined,
        csosn: f.csosn || undefined,
        cstIcms: f.cstIcms || undefined,
        gtin: f.gtin || undefined,
        cstPis: f.cstPis || undefined,
        aliqPis: f.aliqPis !== '' ? Number(String(f.aliqPis).replace(',', '.')) : undefined,
        cstCofins: f.cstCofins || undefined,
        aliqCofins: f.aliqCofins !== '' ? Number(String(f.aliqCofins).replace(',', '.')) : undefined,
        // IBS/CBS (mig 601): escolhida → o código; voltou a "Automático" agora → null (a sugestão pela família); já era → ausente.
        ibscbsCClassTrib: textoOpcionalDaEdicao(f.ibscbsCClassTrib, valoresAntes.current.ibscbsCClassTrib),
        variacoes: f.variacoes.map((v: Variacao) => {
          const atributos: Record<string, string> = {};
          if (v.tamanho?.trim()) atributos.tamanho = v.tamanho.trim();
          if (v.cor?.trim()) atributos.cor = v.cor.trim();
          return {
            // A variação de hoje vai com o id: o servidor muda ela NO LUGAR (mig 609, V171).
            ...(v.id ? { id: v.id } : {}),
            nome: v.nome,
            codigo: v.codigo || undefined,
            precoVenda: Number(String(v.precoVenda).replace(',', '.')) || 0,
            // Em branco = null: a variação no cardápio digital cobra o balcão dela (mig 609).
            precoCardapio: numeroDoPreco(v.precoCardapio),
            fatorFicha: Number(String(v.fatorFicha).replace(',', '.')) || 1,
            atributos,
          };
        }),
        combo:
          f.tipo === 'combo'
            ? f.combo
                .filter((c: Combo) => c.componenteProdutoId)
                .map((c: Combo) => ({
                  componenteProdutoId: c.componenteProdutoId,
                  quantidade: Number(String(c.quantidade).replace(',', '.')) || 1,
                }))
            : [],
      };
      // "Também aparece em" (mig 610): ao criar, vai se tiver alguma; ao editar, só se a pessoa MUDOU, com a lista que leu
      // (regravar a lida desfaria a mudança de outra pessoa no meio — V16/V171).
      const extras: string[] = Array.isArray(f.categoriasExtras) ? f.categoriasExtras : [];
      if (editId) {
        const mesmaLista =
          extras.length === extrasLidas.current.length && extras.every((c) => extrasLidas.current.includes(c));
        if (!mesmaLista) {
          body.categoriasExtras = extras;
          body.categoriasExtrasAntes = extrasLidas.current;
        }
      } else if (extras.length) body.categoriasExtras = extras;
      const canaisQueFalharam: string[] = [];
      if (editId) {
        // Ao editar (P-6 do `regem-preco-balcao-cardapio.html`, que muda a decisão 14 do `regem-conciliacao-ifood.html`): o
        // preço no balcão e o do cardápio digital vão SÓ se a pessoa mudou — e só com "Ver valores em R$" (o servidor exige
        // e audita de → para, como na Gestão); o do iFood e o da 99 seguem só na Gestão. A pausa e o "onde vende" vão só se
        // a pessoa MUDOU (regravar o lido desfaria o que a Gestão ou o totem mudaram no meio), e os canais da lista um por
        // vez, pela pausa por canal (a lista nunca é regravada inteira).
        for (const k of ['precoVenda', 'precoCardapio', 'precoIfood', 'disponivelBalcao', 'disponivelCardapio', 'noIfood', 'canaisPausados']) delete body[k];
        if (verFin) {
          const balcaoMudou = precoQueMudou(f.precoVenda, valoresAntes.current.precoVenda);
          if (balcaoMudou != null) body.precoVenda = balcaoMudou;
          const cardapioMudou = precoQueMudou(f.precoCardapio, valoresAntes.current.precoCardapio);
          if (cardapioMudou !== undefined) body.precoCardapio = cardapioMudou;
        }
        const { patch, canais } = mudancasAoEditar(antesDeVenda ?? estadoDeVenda(f), estadoDeVenda(f), ifoodLigado, com99);
        Object.assign(body, patch);
        if (f.tipo === 'combo' && versaoLida.current) body.versao = versaoLida.current;
        await api.atualizarProduto(editId, body);
        for (const c of canais) {
          try {
            await api.pausaDoCanal(editId, c.canal, c.pausado);
          } catch (err) {
            canaisQueFalharam.push(`${CANAL_LABEL[c.canal] ?? c.canal}: ${err instanceof Error ? err.message : 'não foi possível'}`);
          }
        }
      } else {
        // R3 F7: o "Onde vende" decide o balcão e o cardápio digital (Regem), o "Está no iFood" e o "Está na 99".
        Object.assign(body, camposDoOndeVende(ondeVende, ifoodLigado, com99));
        await api.criarProduto(body);
      }
      if (canaisQueFalharam.length) toast.error(`Produto salvo, mas a pausa não mudou — ${canaisQueFalharam.join('; ')}`);
      else toast.success(editId ? 'Produto salvo.' : 'Produto cadastrado.');
      novo();
      setFormAberto(false);
      await reload();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CATEGORIAS_EXTRAS_ALTERADAS') {
        // Nada foi gravado: a tela mostra a lista salva agora e o "Usar o que está salvo".
        const atual = (err.details as { atual?: unknown } | undefined)?.atual;
        setConflitoExtras(Array.isArray(atual) ? atual.filter((x): x is string => typeof x === 'string') : []);
        setModalAba('info');
        toast.error(err.message);
      } else setErro(err instanceof Error ? err.message : 'Erro ao salvar');
    } finally {
      setSalvando(false);
    }
  }

  // "Usar o que está salvo" do 409: a lista do formulário e a lida passam a ser a do servidor.
  function usarExtrasSalvas() {
    const atual = conflitoExtras ?? [];
    extrasLidas.current = [...atual];
    set({ categoriasExtras: atual.filter((c) => c !== f.categoriaId) });
    setConflitoExtras(null);
  }

  // "Reativar" do produto inativo (a cópia que o "Juntar ao original" inativou, mig 610): volta a ser ativo; o balcão e o
  // cardápio continuam como estão (o "Onde vende" decide), e a versão lida passa a ser a de agora.
  const [reativando, setReativando] = useState(false);
  async function reativarProdutoInativo() {
    if (!editId) return;
    setReativando(true);
    try {
      await api.reativarProduto(editId);
      const p: any = await api.produto(editId).catch(() => null);
      if (p?.updatedAt) versaoLida.current = String(p.updatedAt);
      set({ ativo: true });
      toast.success('Produto reativado. Marque no "Onde vende" onde ele volta a vender.');
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível reativar o produto.');
    } finally {
      setReativando(false);
    }
  }

  // "＋ cadastrar nova" do "Também aparece em": cria a categoria, relê a lista e devolve o id para já marcar.
  async function criarCategoriaDoForm(nome: string): Promise<string | null> {
    try {
      const c: any = await api.criarCategoriaProduto({ nome });
      await reload();
      toast.success(`Categoria "${nome}" criada.`);
      return typeof c?.id === 'string' ? c.id : null;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao criar categoria');
      return null;
    }
  }

  async function remover(id: string, nome: string) {
    if (!confirm(`Remover "${nome}"?`)) return;
    try {
      await api.removerProduto(id);
      if (editId === id) novo();
      await reload();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao remover');
    }
  }

  // Reativar um esgotado SEM dar entrada (ativo=true) ou voltar a controlar (false).
  async function reativar(p: any, ativo: boolean) {
    if (
      ativo &&
      !confirm(
        `Reativar "${p.nome}" sem dar entrada no estoque?\n\n` +
          'O controle de estoque (bloqueio por falta) será DESATIVADO para este produto: ' +
          'ele fica disponível no cardápio e o estoque do insumo pode ficar em CONTAGEM NEGATIVA ' +
          '(só informativo). Volte a controlar quando repor.',
      )
    )
      return;
    try {
      await api.produtoPermiteNegativo(p.id, ativo);
      toast.success(ativo ? 'Produto reativado (contagem negativa).' : 'Controle de estoque religado.');
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao reativar');
    }
  }

  async function duplicar(p: any) {
    try {
      await api.duplicarProduto(p.id);
      // VC-7: a cópia é OUTRO produto, sem código PDV. Para o mesmo produto em outra categoria, "Também aparece em".
      toast.success(`"${p.nome}" duplicado, sem código PDV. Para o mesmo produto em outra categoria, use "Também aparece em".`);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao duplicar');
    }
  }

  // Duplicar o produto que está aberto no editor (botão do cabeçalho): a cópia já abre no editor (P-6), com os dois preços
  // copiados e editáveis — antes ela fechava o formulário e o preço da cópia só mudava na Gestão do catálogo.
  async function duplicarAtual() {
    if (!editId) return;
    try {
      const copia: any = await api.duplicarProduto(editId);
      await reload();
      if (copia?.id) {
        // Só diz "esta é a cópia" se a cópia abriu: na falha, o formulário continua o do ORIGINAL (achado 4 da revisão).
        if (await editar(String(copia.id))) toast.success('Produto duplicado: esta é a cópia. Mude o nome, os preços e o código PDV e salve.');
        else
          toast.error(
            `A cópia foi criada, mas não abriu. Abra "${f.nome} (cópia)" na lista para mudar o nome e os preços — este formulário continua sendo o do original.`,
          );
      } else {
        toast.success('Produto duplicado.');
        setFormAberto(false);
        novo();
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao duplicar');
    }
  }

  function copiarLink(p: any) {
    const base = cardapio?.cardapioBaseUrl || (typeof window !== 'undefined' ? window.location.origin : '');
    if (!cardapio?.token) {
      toast.error('Configure o cardápio digital primeiro (Delivery → Configurações).');
      return;
    }
    const link = `${base}/c/${cardapio.token}?p=${p.id}`;
    navigator.clipboard?.writeText(link).then(
      () => toast.success('Link do produto copiado.'),
      () => toast.error('Não foi possível copiar.'),
    );
  }

  async function addCategoria() {
    if (!catNome.trim()) return;
    try {
      await api.criarCategoriaProduto({ nome: catNome.trim() });
      setCatNome('');
      await reload();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao criar categoria');
    }
  }

  async function addGrupo() {
    if (!editId || !novoGrupo.nome.trim()) return;
    try {
      await api.criarGrupoComplemento(editId, {
        nome: novoGrupo.nome.trim(),
        tipo: novoGrupo.tipo,
      });
      setNovoGrupo({ nome: '', tipo: novoGrupo.tipo });
      await carregarComplementos(editId, f.fichaId || undefined);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao criar grupo');
    }
  }

  // Devolve se salvou: o formulário da opção só se limpa quando ela entrou (recusada, o que foi digitado fica).
  async function addOpcao(grupo: any, dados: any): Promise<boolean> {
    try {
      await api.criarOpcaoComplemento(grupo.id, dados);
      toast.success(`Opção “${dados.nome || 'nova'}” adicionada.`);
      await carregarComplementos(editId!, f.fichaId || undefined);
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Erro ao criar opção';
      setErro(msg);
      toast.error(msg);
      return false;
    }
  }

  async function delGrupo(id: string) {
    try {
      await api.removerGrupoComplemento(id);
      toast.success('Grupo removido.');
      await carregarComplementos(editId!, f.fichaId || undefined);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Erro ao remover grupo';
      setErro(msg);
      toast.error(msg);
    }
  }

  async function delOpcao(id: string) {
    try {
      await api.removerOpcaoComplemento(id);
      toast.success('Opção removida.');
      await carregarComplementos(editId!, f.fichaId || undefined);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Erro ao remover opção';
      setErro(msg);
      toast.error(msg);
    }
  }

  return (
    <Shell eyebrow="Cadastros" title="Cardápio">
      <div className="flex h-full min-h-0 w-full flex-col gap-4">
        {erro && <p className="text-destructive">{erro}</p>}

        {formAberto ? (
          /* ---------- Editor em página cheia (substitui a lista, sem modal) ---------- */
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Cabeçalho do editor: voltar · título · duplicar · salvar */}
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={fecharForm}
                aria-label="Voltar para a lista"
                className="grid h-9 w-9 flex-none place-items-center rounded-lg border border-border bg-card text-lg transition-colors hover:border-primary hover:text-primary"
              >
                ←
              </button>
              <div className="min-w-0">
                <p className="font-display text-[10px] font-bold uppercase tracking-wide text-primary/80">
                  Cardápio · {editId ? 'editar' : 'novo'}
                </p>
                <h2 className="truncate font-display text-lg font-bold">
                  {editId ? f.nome || 'Editar produto' : 'Novo produto'}
                </h2>
              </div>
              <div className="ml-auto flex gap-2">
                {editId && (
                  // VC-7: o 1º toque mostra a dica ("Também aparece em" para o MESMO produto); o 2º duplica.
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (dicaDuplicar) void duplicarAtual();
                      else {
                        setDicaDuplicar(true);
                        setModalAba('info');
                      }
                    }}
                  >
                    {dicaDuplicar ? 'Duplicar mesmo assim' : 'Duplicar'}
                  </Button>
                )}
                <Button type="button" size="sm" onClick={() => salvar()} disabled={salvando}>
                  {salvando ? 'Salvando…' : 'Salvar'}
                </Button>
              </div>
            </div>

            {/* Sub-abas: Informações · Complementos · Disponibilidade
                (as duas últimas só ao editar um produto já salvo). */}
            <div className="flex flex-wrap gap-1 border-b border-border">
              {([['info', 'Informações'], ['complementos', 'Complementos'], ['disponibilidade', 'Disponibilidade']] as const).map(([k, label]) => {
                const bloqueado = k !== 'info' && !editId;
                return (
                  <button
                    key={k}
                    type="button"
                    disabled={bloqueado}
                    onClick={() => setModalAba(k)}
                    title={bloqueado ? 'Salve o produto primeiro' : undefined}
                    className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold transition-colors ${
                      modalAba === k ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
                    } ${bloqueado ? 'cursor-not-allowed opacity-40' : ''}`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="scroll-fino min-h-0 flex-1 overflow-y-auto pr-1 pt-4">
              {modalAba === 'info' && (
                <ProdutoForm
                  f={f}
                  set={set}
                  editId={editId}
                  salvando={salvando}
                  categorias={categorias}
                  fichas={fichas}
                  insumos={insumos}
                  setores={setores}
                  produtos={produtos}
                  verFin={verFin}
                  catLabel={catLabel}
                  canaisAtivos={canaisAtivos}
                  ifoodLigado={ifoodLigado}
                  com99={com99}
                  ondeVende={ondeVende}
                  setOndeVende={setOndeVende}
                  onSubmit={salvar}
                  onCancel={fecharForm}
                  conflitoExtras={conflitoExtras}
                  aoUsarExtrasSalvas={usarExtrasSalvas}
                  aoCriarCategoria={criarCategoriaDoForm}
                  dicaDuplicar={dicaDuplicar}
                  aoReativar={reativarProdutoInativo}
                  reativando={reativando}
                  principalSalva={editId ? principalLida : null}
                />
              )}
              {/* Avisos ao cliente (mig 454 e 628): a situação e a gaveta de marcar, só no produto já salvo. */}
              {modalAba === 'info' && editId && <AvisosDoProdutoCard key={editId} produtoId={editId} />}

              {modalAba === 'complementos' && editId && (
                <div className="space-y-4">
                  <ProdutoEtapasCard produtoId={editId} aoMudar={() => void carregarComplementos(editId, f.fichaId || undefined)} />
                  <ComplementosCard
                    comps={comps}
                    fichaIngs={fichaIngs}
                    insumos={insumos}
                    produtos={produtos ?? []}
                    novoGrupo={novoGrupo}
                    setNovoGrupo={setNovoGrupo}
                    onAddOpcao={addOpcao}
                    onDelGrupo={delGrupo}
                    onDelOpcao={delOpcao}
                    onAddGrupo={addGrupo}
                  />
                  <FaixasCard faixas={faixas} setFaixas={setFaixas} onSalvar={salvarFaixas} />
                </div>
              )}

              {modalAba === 'disponibilidade' && (
                <div className="space-y-4">
                  {/* Controle de validade — fonte das etiquetas (RDC 216).
                      Os canais de venda ficam na aba Informações (coluna Status). */}
                  <Card className="p-4">
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <input type="checkbox" checked={!!f.controlaValidade} onChange={(e) => set({ controlaValidade: e.target.checked })} className="h-4 w-4 accent-primary" />
                      Controla validade (gera etiqueta)
                    </label>
                    {f.controlaValidade && (
                      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor="produtos-validade-fechado-dias" className="text-xs">Validade fechado (dias)</Label>
                          <Input id="produtos-validade-fechado-dias" type="number" value={f.validadeFechadoDias ?? ''} onChange={(e) => set({ validadeFechadoDias: e.target.value })} placeholder="ex.: 90" />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="produtos-validade-aberto-dias" className="text-xs">Validade após aberto (dias)</Label>
                          <Input id="produtos-validade-aberto-dias" type="number" value={f.validadeAbertoDias ?? ''} onChange={(e) => set({ validadeAbertoDias: e.target.value })} placeholder="RDC 216: até 30" />
                        </div>
                      </div>
                    )}
                  </Card>

                  {editId && (
                    <DestinosCard
                      equipamentos={equipamentos}
                      destinosSel={destinosSel}
                      toggleDestino={toggleDestino}
                      salvandoDest={salvandoDest}
                      onSalvar={salvarDestinos}
                    />
                  )}

                  <Button type="button" onClick={() => salvar()} disabled={salvando}>
                    {salvando ? 'Salvando…' : 'Salvar disponibilidade'}
                  </Button>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* ---------- Lista / abas do catálogo ---------- */
          <>
            <div className="flex flex-wrap items-center gap-1 border-b border-border">
              {([['produtos', 'Produtos'], ['complementos', 'Complementos'], ['opcoes', 'Opções'], ['avisos', 'Avisos ao cliente'], ...(comBebida ? ([['bebida', 'Bebida alcoólica']] as const) : [])] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setAba(k)}
                  className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${aba === k ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                >
                  {label}
                </button>
              ))}
              <div className="mb-1 ml-auto flex flex-wrap items-center justify-end gap-2">
                {aba !== 'avisos' && aba !== 'bebida' && (
                  <label
                    title={codigos.ligado && codigos.pendentes.length ? 'Salve ou descarte os códigos antes de esconder.' : undefined}
                    className="inline-flex min-h-8 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold transition-colors hover:border-primary"
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-primary"
                      checked={codigos.ligado}
                      disabled={codigos.ligado && codigos.pendentes.length > 0}
                      onChange={(e) => codigos.setLigado(e.target.checked)}
                    />
                    Mostrar código PDV
                  </label>
                )}
                {aba === 'produtos' && (
                  <button
                    type="button"
                    onClick={abrirNovo}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold transition-colors hover:border-primary hover:text-primary"
                  >
                    ＋ Novo produto
                  </button>
                )}
                {aba === 'produtos' && imprime && <CardapioDePapel aoBaixar={() => setFolhasBaixadas((n) => n + 1)} />}
                {/* Pedido do dono (06/11/2026): o "Publicar no GoGeM" saiu de Equipamentos e virou este botão. */}
                <PublicarIntegracoes />
              </div>
            </div>

            {aba === 'opcoes' && <div className="scroll-fino min-h-0 flex-1 overflow-y-auto pr-1"><OpcoesCard ifoodLigado={ifoodLigado} codigos={codigos} /></div>}
            {aba === 'complementos' && <div className="scroll-fino min-h-0 flex-1 overflow-y-auto pr-1"><ComplementosCatalogoCard codigos={codigos} /></div>}
            {/* Avisos ao cliente (mig 454 e 628): o que o cardápio diz de cada prato, o prazo da etiqueta e o pacote da entrega. */}
            {aba === 'avisos' && <div className="scroll-fino min-h-0 flex-1 overflow-y-auto pr-1"><AvisosAoCliente /></div>}
            {/* Bebida alcoólica pela internet (mig 661 e 666): que produto é bebida com álcool, e o que o cardápio digital faz com ela. */}
            {aba === 'bebida' && <div className="scroll-fino min-h-0 flex-1 overflow-y-auto pr-1"><BebidaAlcoolica /></div>}

            {aba === 'produtos' && (
              <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(240px,320px)_minmax(0,1fr)]">
                {/* Sidebar de categorias — rola sozinha (separada do corpo) */}
                <div className="scroll-fino rounded-xl border border-border bg-card/40 p-1 lg:min-h-0 lg:overflow-y-auto">
                  <CategoriasCard
                    categorias={categorias}
                    catNome={catNome}
                    setCatNome={setCatNome}
                    onAdd={addCategoria}
                    catLabel={catLabel}
                    reload={reload}
                    selected={catSel}
                    onSelect={setCatSel}
                  />
                </div>
                {/* Lista de produtos agrupada por categoria — rola sozinha */}
                <div className="scroll-fino min-w-0 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
                  {/* R3 F7: o preço depois de criado e a pausa de cada canal ficam na Gestão do catálogo. */}
                  <p className="mb-3 text-xs text-muted-foreground">
                    O preço e a pausa de cada canal mudam em{' '}
                    <Link href="/catalogo" className="font-semibold text-foreground underline underline-offset-2">
                      Delivery › Gestão do catálogo
                    </Link>{' '}
                    (&quot;Preço e pausa&quot; no menu ⋮ de cada produto).
                  </p>
                  {imprime && <PapelComPrecoAntigo versao={`${versaoLista}.${folhasBaixadas}`} />}
                  {/* Tirado de venda (mig 637): só aparece quando a lista traz algum, e volta com o PIN. */}
                  <ForaDeVendaNoCardapio nomes={(produtos ?? []).filter(foraDeVenda).map((p) => String(p.nome))} aoVoltar={() => void reload()} />
                  {/* VC-8: as cópias sem código com o nome de outro produto, com o "Juntar ao original". */}
                  <JuntarCopias versao={versaoLista} aoJuntar={() => void reload()} />
                  {soSemDescricao && produtos && (
                    <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-md border-l-4 border-info bg-info/10 p-3 text-sm">
                      <p className="min-w-0 flex-1 basis-56 break-words">
                        Só os pratos sem descrição: {semDescricao(produtosFiltrados).length}. É o que o cardápio e os assistentes de IA dizem de cada um.
                      </p>
                      <Button type="button" size="sm" variant="outline" onClick={() => setSoSemDescricao(false)}>
                        Ver todos
                      </Button>
                    </div>
                  )}
                  <ProdutosLista
                    produtos={soSemDescricao ? semDescricao(produtosFiltrados) : produtosFiltrados}
                    soNaCategoria={catSel || undefined}
                    categorias={categorias}
                    onEditar={editar}
                    onRemover={remover}
                    onReativar={reativar}
                    onDuplicar={duplicar}
                    onPrecoEPausa={(p) => router.push(linkDaGestao(p.nome))}
                    onCopiarLink={copiarLink}
                    codigos={codigos}
                  />
                </div>
              </div>
            )}
            <BarraCodigosPdv codigos={codigos} />
          </>
        )}
      </div>
    </Shell>
  );
}
