'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2, Pencil, Copy } from 'lucide-react';
import { api, getCategoria, getToken, podePerm } from '@/lib/api';
import { toast } from '@/lib/toast';
import { valorOpcionalDaEdicao } from '@/lib/campo-opcional';
import { arredondarInformado, chaveUnidade, comoFoiCadastrada, fatorParaEstoque, unidadesDoProduto } from '@/lib/conversao-unidade';
import { custoDaLinhaNoCanal, semZerosFinais, type CanalDaFicha } from '@/lib/embalagem-da-ficha';
import { custoParaSalvar, idDoCampoDaLinha, problemaDaLinha } from '@/lib/linha-da-ficha';
import { avisoDasOpcoesSemIngrediente, corpoDaEdicaoDaFicha, fichaDoConflito } from '@/lib/edicao-da-ficha';
import { Shell } from '@/components/app-shell/shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SeletorDeUnidade } from '@/components/ui/seletor-de-unidade';
import { ConversoesDoRendimento, conversoesParaSalvar, type ConversaoDaFicha } from '@/components/fichas/conversoes-do-rendimento';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { AbasEstoque } from '@/components/estoque/abas-estoque';
import {
  FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio,
  num, semAcento, type Situacao,
} from '@/components/ui/lista';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ing = {
  id?: string; // a linha gravada que a tela abriu: volta ao servidor e a linha fica com o mesmo id (EST-R1-76)
  insumoNome: string;
  quantidade: string;
  unidade: string;
  fatorCorrecao: string;
  custoUnitario: string;
  itemId?: string; // ingrediente = insumo do Estoque (baixa na produção)
  subFichaId?: string; // ingrediente = sub-receita (outra ficha)
  somenteDelivery?: boolean; // linha de custo só contabilizada em pedido externo (delivery)
  somenteBalcao?: boolean; // embalagem do balcão: só na venda de balcão, mesa e totem (mig 317)
};
// A chave da empresa "mesma embalagem no balcão e no delivery" e quantas fichas ela alcança.
type EmbalagemDaLoja = { mesmaEmbalagem: boolean; fichasComEmbalagemDoDelivery: number; fichasComEmbalagemDoBalcao: number };
// O formulário como a pessoa o vê: o de quando a ficha foi aberta fica guardado para mandar só o que mudou (EST-R1-81).
type EstadoDoForm = {
  nome: string;
  categoria: string;
  rendimento: string;
  rendUnidade: string;
  conversoes: ConversaoDaFicha[];
  precoVenda: string;
  precoAntes: string;
  metaCmvInput: string;
  margemPerdaInput: string;
  ings: Ing[];
};

const CATEGORIAS = [
  { value: 'base', label: 'Base / pré-preparo' },
  { value: 'prato', label: 'Prato do cardápio' },
  { value: 'drink', label: 'Drink / coquetel' },
  { value: 'sobremesa', label: 'Sobremesa' },
];

const brl = (v: number) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const META_CMV = 31.5;
const categoriaDe = (f: any) => CATEGORIAS.find((c) => c.value === f.categoria)?.label ?? f.categoria ?? '—';
const usaSub = (f: any) => !!f.ingredientes?.some((i: any) => i.subFichaId);
// Custo do insumo do estoque na ficha: o do produto FEITO NA LOJA vem da ficha que o produz (mig 314);
// o dos demais, do custo médio.
const custoDoInsumo = (it: any): number => (Number(it?.custoFicha) > 0 ? Number(it.custoFicha) : Number(it?.custoMedio ?? 0));
const dentroDaMeta = (f: any) => f.cmv != null && Number(f.cmv) <= Number(f.metaCmv ?? META_CMV);
const SITUACOES: Situacao<any>[] = [
  { rotulo: 'Dentro da meta', filtro: dentroDaMeta },
  { rotulo: 'Acima da meta', filtro: (f) => f.cmv != null && !dentroDaMeta(f), tom: 'critico' },
  { rotulo: 'Sem preço', filtro: (f) => f.cmv == null, tom: 'aviso' },
];
const ID_TITULO = 'fichas-titulo';
const ID_ERRO = 'ficha-erro';

// O formulário de uma ficha gravada, como a gaveta o abre.
function estadoDaFicha(f: any): EstadoDoForm {
  return {
    nome: f.nome ?? '',
    categoria: f.categoria ?? 'base',
    rendimento: semZerosFinais(f.rendimento, '1'),
    rendUnidade: f.rendimentoUnidade ?? 'porção',
    conversoes: (f.conversoes ?? []).map((c: any) => ({ unidadeDe: c.unidadeDe, fator: String(c.fator), unidadePara: c.unidadePara })),
    precoVenda: f.precoVenda != null ? String(f.precoVenda) : '',
    precoAntes: f.precoVenda != null ? String(f.precoVenda) : '',
    metaCmvInput: String(f.metaCmv ?? META_CMV),
    margemPerdaInput: semZerosFinais(f.margemPerda, ''),
    ings: (f.ingredientes ?? []).length
      ? f.ingredientes.map((i: any) => ({
          id: i.id ?? undefined,
          insumoNome: i.insumoNome ?? '',
          quantidade: String(i.quantidade ?? ''),
          unidade: i.unidade ?? '',
          // sem os zeros do banco: "2.000" não cabia no campo e aparecia cortado ("2,0")
          fatorCorrecao: semZerosFinais(i.fatorCorrecao, '1'),
          custoUnitario: String(i.custoUnitario ?? ''),
          itemId: i.itemId ?? undefined,
          subFichaId: i.subFichaId ?? undefined,
          somenteDelivery: !!i.somenteDelivery,
          somenteBalcao: !!i.somenteBalcao,
        }))
      : [linhaVazia()],
  };
}

// O corpo que o formulário manda. Na edição, a linha leva o id que a tela abriu (EST-R1-76); a ficha nova e a duplicada, não.
function corpoDoFormulario(e: EstadoDoForm, editando: boolean): Record<string, unknown> {
  const margemPerda = Math.min(100, Math.max(0, Number(e.margemPerdaInput.replace(',', '.')) || 0));
  return {
    nome: e.nome,
    categoria: e.categoria,
    rendimento: Number(e.rendimento) || 1,
    rendimentoUnidade: e.rendUnidade || undefined,
    conversoes: conversoesParaSalvar(e.conversoes),
    // Limpar o preço de uma ficha que tinha preço manda `null` — o servidor limpa; ausente mantém (EST-R1-40: o PATCH omitia o
    // campo vazio e os R$ 32 ficavam). Ficha nova e duplicada: nada a limpar.
    precoVenda: valorOpcionalDaEdicao(e.precoVenda, editando ? e.precoAntes : null),
    metaCmv: Number(e.metaCmvInput) || META_CMV,
    // vazio ou 0 = sem margem (o servidor grava vazio)
    margemPerda: margemPerda > 0 ? margemPerda : null,
    ingredientes: e.ings
      .filter((i) => i.insumoNome.trim() || i.subFichaId || i.itemId)
      .map((i) => ({
        ...(editando && i.id ? { id: i.id } : {}),
        insumoNome: i.insumoNome,
        quantidade: Number(i.quantidade) || 0,
        unidade: i.unidade || undefined,
        fatorCorrecao: Number(i.fatorCorrecao) || 1,
        custoUnitario: custoParaSalvar(i.custoUnitario),
        itemId: i.itemId || undefined,
        subFichaId: i.subFichaId || undefined,
        somenteDelivery: !!i.somenteDelivery,
        somenteBalcao: i.somenteBalcao || undefined,
      })),
  };
}

function linhaVazia(de: 'ingrediente' | 'balcao' | 'delivery' = 'ingrediente'): Ing {
  return { insumoNome: '', quantidade: '', unidade: '', fatorCorrecao: '1', custoUnitario: '', somenteDelivery: de === 'delivery', somenteBalcao: de === 'balcao' };
}

// Rótulo visível em cima de cada campo da linha: o nome que ficava só no campo vazio sumia ao
// preencher, e quantidade e fator de correção ficavam lado a lado sem dizer quem era quem.
function Campo({ rotulo, children, className }: { rotulo: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <span aria-hidden="true" className="mb-0.5 block truncate text-xs font-semibold text-secondary-foreground">{rotulo}</span>
      {children}
    </div>
  );
}

export default function FichasPage() {
  const router = useRouter();
  const [fichas, setFichas] = useState<any[]>([]);
  const [insumos, setInsumos] = useState<any[]>([]);
  const [erro, setErro] = useState('');
  const [saving, setSaving] = useState(false);

  const [nome, setNome] = useState('');
  const [categoria, setCategoria] = useState('base');
  const [rendimento, setRendimento] = useState('10');
  const [rendUnidade, setRendUnidade] = useState('porção');
  const [conversoes, setConversoes] = useState<ConversaoDaFicha[]>([]); // conversões do rendimento (mig 319)
  const [precoVenda, setPrecoVenda] = useState('');
  // O preço que a ficha aberta trouxe do servidor: limpar o campo só manda `null` (apaga) se antes havia preço (EST-R1-40, V122).
  const [precoAntes, setPrecoAntes] = useState('');
  const [metaCmvInput, setMetaCmvInput] = useState(String(META_CMV));
  const [margemPerdaInput, setMargemPerdaInput] = useState(''); // margem de perda em % (mig 318); vazio = sem
  const [ings, setIngs] = useState<Ing[]>([linhaVazia()]);
  const [editId, setEditId] = useState<string | null>(null);
  // A ficha como a gaveta a abriu e a versão da composição dela (EST-R1-81): o salvar manda só o que mudou desde então.
  const [formAntes, setFormAntes] = useState<EstadoDoForm | null>(null);
  const [versaoAntes, setVersaoAntes] = useState<string | null>(null);
  // Outra pessoa mudou os ingredientes no meio (409): a ficha como está agora, para a pessoa abrir e refazer a alteração.
  const [fichaAtual, setFichaAtual] = useState<any>(null);
  const [carregou, setCarregou] = useState(false);
  const [acAberto, setAcAberto] = useState<number | null>(null); // linha com autocomplete aberto
  // O campo da linha que a conferência do salvar recusou (`id` dele): fica marcado até a pessoa mexer nele (EST-R1-53).
  const [campoInvalido, setCampoInvalido] = useState<string | null>(null);
  // O editor (nova ficha, editar, duplicar) abre numa gaveta; a lista fica à vista atrás.
  const [editor, setEditor] = useState(false);
  const [excluindo, setExcluindo] = useState<any>(null);
  const [apagando, setApagando] = useState(false);
  const [busca, setBusca] = useState('');
  // `?busca=` (Números do atendimento → "Abrir a ficha técnica" do produto reclamado): já chega filtrado.
  useEffect(() => {
    const b = new URLSearchParams(window.location.search).get('busca');
    if (b) setBusca(b.slice(0, 120));
  }, []);
  const [sit, setSit] = useState(-1);
  const [filtroCategoria, setFiltroCategoria] = useState('');
  const [filtroSub, setFiltroSub] = useState('');
  // A chave da empresa (mesma embalagem no balcão e no delivery). `null` = o servidor ainda não tem a
  // rota (versão anterior): a tela fica como era, só com o custo do delivery.
  const [embalagem, setEmbalagem] = useState<EmbalagemDaLoja | null>(null);
  const [mudarEmbalagem, setMudarEmbalagem] = useState<boolean | null>(null); // o que a pessoa pediu, à espera da confirmação
  const [salvandoEmbalagem, setSalvandoEmbalagem] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const [fs, ins, emb] = await Promise.all([api.get('/fichas'), api.estoqueItens(), api.fichasEmbalagem().catch(() => null)]);
      setFichas(fs);
      setInsumos(ins as any[]);
      setEmbalagem(emb && typeof (emb as any).mesmaEmbalagem === 'boolean' ? (emb as EmbalagemDaLoja) : null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao carregar');
    } finally {
      setCarregou(true);
    }
  }, []);

  useEffect(() => {
    if (getToken()) carregar();
  }, [carregar]);
  // O formulário é longo e o botão de salvar fica no rodapé da gaveta: o erro rola até aparecer.
  useEffect(() => {
    if (erro && editor) document.getElementById(ID_ERRO)?.scrollIntoView({ block: 'nearest' });
  }, [erro, editor]);

  function setIng(idx: number, campo: keyof Ing, valor: string) {
    setIngs((arr) => arr.map((i, n) => (n === idx ? { ...i, [campo]: valor } : i)));
    setCampoInvalido(null);
  }

  // Tipo do ingrediente: '' = avulso · 'item:<id>' = insumo do Estoque
  // (baixa na produção, custo automático) · 'sub:<id>' = sub-receita.
  function escolherTipo(idx: number, value: string) {
    setIngs((arr) =>
      arr.map((i, n) => {
        if (n !== idx) return i;
        if (value.startsWith('item:')) {
          const item = insumos.find((x) => x.id === value.slice(5));
          return {
            ...i,
            itemId: item?.id,
            subFichaId: undefined,
            insumoNome: item?.nome ?? '',
            unidade: item?.unidadeMedida ?? i.unidade,
            custoUnitario: String(custoDoInsumo(item)),
          };
        }
        if (value.startsWith('sub:')) {
          const f = fichas.find((x) => x.id === value.slice(4));
          return {
            ...i,
            subFichaId: f?.id,
            itemId: undefined,
            insumoNome: f?.nome ?? 'Sub-receita',
            // A quantidade começa na unidade em que a sub-receita rende; o custo é o de 1 dessa unidade — só os ingredientes, como o
            // servidor devolve a linha (a embalagem de cada venda entra na conta pelo canal — EST-R1-39).
            unidade: f?.rendimentoUnidade || 'porção',
            custoUnitario: String(f?.custoPorcaoInsumos ?? f?.custoPorcao ?? 0),
          };
        }
        return { ...i, itemId: undefined, subFichaId: undefined, insumoNome: '', custoUnitario: '' };
      }),
    );
  }

  // Unidade em que a quantidade da linha é informada: a do estoque ou uma das conversões do
  // produto ("unidade" de um bacon em kg, 1 kg = 72). O custo unitário acompanha a escolha —
  // R$ 36,00 o kg vira R$ 0,50 a unidade. O servidor grava a linha na unidade do estoque.
  // Sub-receita idem, pelas conversões do rendimento dela (mig 319): grava na unidade em que ela rende.
  function escolherUnidade(idx: number, unidade: string) {
    setIngs((arr) =>
      arr.map((i, n) => {
        if (n !== idx) return i;
        const sub = i.subFichaId ? fichas.find((x) => x.id === i.subFichaId) : null;
        if (sub) {
          const fator = fatorParaEstoque(unidade, sub.rendimentoUnidade || 'porção', sub.conversoes ?? []) ?? 1;
          return { ...i, unidade, custoUnitario: String(arredondarInformado(Number(sub.custoPorcaoInsumos ?? sub.custoPorcao ?? 0) * fator)) };
        }
        const item = insumos.find((x) => x.id === i.itemId);
        const fator = item ? fatorParaEstoque(unidade, item.unidadeMedida ?? 'un', item.conversoes ?? []) ?? 1 : 1;
        return { ...i, unidade, custoUnitario: String(arredondarInformado(custoDoInsumo(item) * fator)) };
      }),
    );
  }

  // Custo por venda (`lib/embalagem-da-ficha.ts`, a mesma regra do servidor): os ingredientes entram
  // sempre; a embalagem do balcão, na venda de balcão; a do delivery, no pedido externo — ou nas
  // duas, quando a empresa usa a mesma embalagem. A SUB-RECEITA entra pelo custo dela NESTA venda (EST-R1-39): a embalagem do
  // delivery dela conta no delivery da ficha-mãe — antes a tela somava o custo do balcão nas duas.
  const mesmaEmbalagem = !!embalagem?.mesmaEmbalagem;
  const subDe = (i: Ing) => (i.subFichaId ? fichas.find((x) => x.id === i.subFichaId) ?? null : null);
  const custoDe = (canal: CanalDaFicha) =>
    ings.reduce((s, i) => {
      const sub = subDe(i);
      const fator = sub ? fatorParaEstoque(i.unidade, sub.rendimentoUnidade || 'porção', sub.conversoes ?? []) ?? 1 : 1;
      return s + custoDaLinhaNoCanal(i, canal, mesmaEmbalagem, sub, fator);
    }, 0);
  const custoInsumos = custoDe('nenhum');
  // Margem de perda (mig 318): somada ao custo INTEIRO da ficha, no balcão e no delivery — a mesma conta
  // do servidor (`custoTotalFicha`). Não muda a baixa de estoque.
  const margemPerda = Math.min(100, Math.max(0, Number(margemPerdaInput.replace(',', '.')) || 0));
  const comMargem = (v: number) => v * (1 + margemPerda / 100);
  const baseBalcao = custoDe('balcao');
  const baseDelivery = custoDe('delivery');
  const custoTotal = comMargem(baseBalcao);
  const custoTotalDelivery = comMargem(baseDelivery);
  const valorMargem = custoTotal - baseBalcao;
  const custoBalcaoExtra = baseBalcao - custoInsumos;
  const custoDeliveryExtra = baseDelivery - custoInsumos;
  // FC e margem juntos contam a perda duas vezes no custo: a tela avisa.
  const linhasComFc = ings.filter((i) => (i.insumoNome.trim() || i.itemId || i.subFichaId) && Number(i.fatorCorrecao) > 0 && Number(i.fatorCorrecao) !== 1).length;
  const temDelivery = ings.some((i) => i.somenteDelivery);
  const temBalcao = !mesmaEmbalagem && ings.some((i) => i.somenteBalcao);
  // Com a mesma embalagem nos dois, a do balcão que já estava cadastrada fica guardada, sem contar.
  const guardadasDoBalcao = mesmaEmbalagem ? ings.filter((i) => i.somenteBalcao).length : 0;
  // A embalagem de cada venda que vem de uma sub-receita (EST-R1-39) também aparece na conta, mesmo sem linha própria.
  const extraDelivery = temDelivery || custoDeliveryExtra > 0.0001;
  const extraBalcao = !mesmaEmbalagem && (temBalcao || custoBalcaoExtra > 0.0001);
  // Dois custos na tela quando o balcão e o delivery levam embalagens diferentes — ou quando os dois custos diferem (a sub-receita
  // com embalagem de um canal só; a mesma régua do `temCustoDelivery` do servidor).
  const doisCustos = (!mesmaEmbalagem && (temDelivery || temBalcao)) || Math.abs(custoTotalDelivery - custoTotal) > 0.0001;
  const rend = Number(rendimento) || 1;
  const custoPorcao = custoTotal / rend;
  const custoPorcaoDelivery = custoTotalDelivery / rend;
  const pv = Number(precoVenda) || 0;
  const meta = Number(metaCmvInput) || META_CMV;
  const cmv = pv > 0 ? (custoPorcao / pv) * 100 : null;
  const cmvDelivery = pv > 0 ? (custoPorcaoDelivery / pv) * 100 : null;
  const cmvOk = cmv != null && cmv <= meta;
  const cmvDeliveryOk = cmvDelivery != null && cmvDelivery <= meta;
  // G5: preço sugerido pela meta de CMV + markup vs margem (base balcão).
  const precoSugerido = custoPorcao > 0 ? custoPorcao / (meta / 100) : null;
  const markup = pv > 0 && custoPorcao > 0 ? pv / custoPorcao : null;
  const margem = pv > 0 ? ((pv - custoPorcao) / pv) * 100 : null;

  function resetForm() {
    setEditId(null);
    setNome('');
    setCategoria('base');
    setRendimento('10');
    setRendUnidade('porção');
    setConversoes([]);
    setPrecoVenda('');
    setPrecoAntes('');
    setMetaCmvInput(String(META_CMV));
    setMargemPerdaInput('');
    setIngs([linhaVazia()]);
    setCampoInvalido(null);
    setFormAntes(null);
    setVersaoAntes(null);
    setFichaAtual(null);
  }

  function editar(f: any) {
    const e = estadoDaFicha(f);
    setEditId(f.id);
    setNome(e.nome);
    setCategoria(e.categoria);
    setRendimento(e.rendimento);
    setRendUnidade(e.rendUnidade);
    setConversoes(e.conversoes);
    setPrecoVenda(e.precoVenda);
    setPrecoAntes(e.precoAntes);
    setMetaCmvInput(e.metaCmvInput);
    setMargemPerdaInput(e.margemPerdaInput);
    setIngs(e.ings);
    setFormAntes(e);
    setVersaoAntes(typeof f.versaoComposicao === 'string' ? f.versaoComposicao : null);
    setFichaAtual(null);
    setCampoInvalido(null);
    setErro('');
    setEditor(true);
  }

  // Liga ou desliga a chave da empresa (depois da confirmação) e recarrega: o custo de todas as fichas muda.
  async function confirmarEmbalagem() {
    if (mudarEmbalagem === null) return;
    setSalvandoEmbalagem(true);
    try {
      const r: any = await api.setFichasEmbalagem(mudarEmbalagem);
      setEmbalagem(r as EmbalagemDaLoja);
      toast.success(r?.mesmaEmbalagem ? 'A mesma embalagem passa a valer no balcão e no delivery.' : 'Cada venda volta a usar a sua embalagem.');
      setMudarEmbalagem(null);
      await carregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar');
    } finally {
      setSalvandoEmbalagem(false);
    }
  }

  function nova() {
    resetForm();
    setErro('');
    setEditor(true);
  }
  function fecharEditor() {
    setEditor(false);
    resetForm();
    setErro('');
  }

  async function salvar() {
    if (nome.trim().length < 2) {
      setErro('Informe o nome da ficha.');
      document.getElementById('nome')?.focus();
      return;
    }
    // Quantidade, fator e custo de cada linha que vai, com a regra e a frase do servidor (EST-R1-53): o negativo não sai da tela.
    for (const [idx, i] of ings.entries()) {
      if (!(i.insumoNome.trim() || i.subFichaId || i.itemId)) continue;
      const problema = problemaDaLinha(i, idx + 1);
      if (!problema) continue;
      const campo = idDoCampoDaLinha(problema.campo, idx);
      setErro(problema.mensagem);
      setCampoInvalido(campo);
      document.getElementById(campo)?.focus();
      return;
    }
    setCampoInvalido(null);
    const agora: EstadoDoForm = { nome, categoria, rendimento, rendUnidade, conversoes, precoVenda, precoAntes, metaCmvInput, margemPerdaInput, ings };
    // Na edição vai só o que mudou desde que a gaveta abriu (EST-R1-81): o preço trocado não leva junto a composição velha. A
    // composição, quando muda, vai com o id de cada linha e a versão que a tela abriu — outra pessoa mudou no meio: 409.
    const body =
      editId && formAntes
        ? corpoDaEdicaoDaFicha(corpoDoFormulario(formAntes, true), corpoDoFormulario(agora, true), versaoAntes)
        : corpoDoFormulario(agora, !!editId);
    if (editId && !Object.keys(body).length) {
      toast.info('Nada mudou na ficha.');
      setEditor(false);
      resetForm();
      return;
    }
    setSaving(true);
    setErro('');
    setFichaAtual(null);
    try {
      // Mudou a unidade do rendimento ou uma conversão: o servidor refaz as linhas das fichas que usam esta.
      const salva: any = editId ? await api.patch(`/fichas/${editId}`, body) : await api.post('/fichas', body);
      const refeitas = Number(salva?.subReceitasAjustadas) || 0;
      toast.success(
        !editId ? 'Ficha salva.'
          : refeitas > 0 ? `Ficha atualizada. ${refeitas === 1 ? '1 linha de outra ficha que usa esta foi refeita' : `${refeitas} linhas de outras fichas que usam esta foram refeitas`} na unidade nova.`
          : 'Ficha atualizada.',
      );
      // A opção "Sem …" cujo ingrediente saiu da ficha agora não tira mais nada: a pessoa fica sabendo (EST-R1-76).
      const aviso = avisoDasOpcoesSemIngrediente(salva?.opcoesSemIngrediente);
      if (aviso) toast.info(aviso, 12000);
      setEditor(false);
      resetForm();
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao salvar');
      // Outra pessoa mudou os ingredientes depois que a gaveta abriu (409): nada foi salvo; a pessoa abre a versão atual e refaz.
      const atual = fichaDoConflito(e);
      if (atual) setFichaAtual(atual);
      if (atual !== undefined) void carregar();
    } finally {
      setSaving(false);
    }
  }

  // "Abrir a versão atual" depois do 409: a gaveta passa a mostrar a ficha como está agora (a alteração da pessoa se refaz nela).
  function abrirVersaoAtual() {
    if (!fichaAtual) return;
    editar(fichaAtual);
    document.getElementById('nome')?.focus();
  }

  // Duplicar: carrega a ficha no formulário como NOVA (editId=null) com o sufixo
  // "(cópia)" no nome — o usuário revisa/ajusta e salva. Reaproveita o `editar`.
  function duplicar(f: any) {
    editar(f);
    setEditId(null);
    setNome(`${f.nome ?? 'Ficha'} (cópia)`.trim());
  }

  async function confirmarExclusao() {
    if (!excluindo || apagando) return;
    setApagando(true);
    try {
      await api.del(`/fichas/${excluindo.id}`);
      toast.success('Ficha excluída.');
      setExcluindo(null);
      await carregar();
      document.getElementById(ID_TITULO)?.focus(); // a linha (e o botão que abriu) saiu da tela
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao excluir');
    } finally {
      setApagando(false);
    }
  }

  // Uma linha de insumo (usada tanto na seção balcão quanto na de delivery). O
  // `idx` é o índice REAL em `ings` — os handlers operam sobre o array inteiro.
  const renderLinha = (ing: Ing, idx: number) => {
    // Produto do estoque: a pessoa escolhe em qual unidade informa — a do estoque, as conversões do
    // cadastro e as medidas que o sistema converte sozinho (kg e grama, litro e ml).
    const item = ing.itemId ? insumos.find((x) => x.id === ing.itemId) : null;
    // Sub-receita (mig 319): as unidades vêm do rendimento dela e das conversões dela.
    const sub = ing.subFichaId ? fichas.find((x) => x.id === ing.subFichaId) : null;
    const rendeSub: string = sub?.rendimentoUnidade || 'porção';
    const unEstoque: string = item?.unidadeMedida ?? 'un';
    const unidades = item ? unidadesDoProduto(unEstoque, item.conversoes ?? []) : sub ? unidadesDoProduto(rendeSub, sub.conversoes ?? []) : [];
    const alcancada = unidades.find((u) => chaveUnidade(u.unidade) === chaveUnidade(ing.unidade));
    // Linha antiga de sub-receita numa unidade que ela não alcança ("1 porção" de um molho que rende em
    // saco): a quantidade conta na unidade do rendimento — a tela mostra e avisa, não troca sozinha.
    const semConversao = !!sub && !!String(ing.unidade ?? '').trim() && !alcancada;
    const escolhida = alcancada ?? unidades[0];
    const convertida = !!escolhida && !semConversao && escolhida.fator !== 1;
    // A conversão como foi cadastrada ("1 porção = 30 ml"), não a conta na unidade do estoque (pedido do dono, 16/10/2026).
    const cadastrada = !convertida
      ? null
      : item
        ? comoFoiCadastrada(escolhida.unidade, unEstoque, item.conversoes ?? [])
        : sub
          ? comoFoiCadastrada(escolhida.unidade, rendeSub, sub.conversoes ?? [])
          : null;
    return (
    <div key={idx} className="space-y-2 rounded-lg border border-border p-2">
      <div className="flex items-center gap-2">
        <Select
          aria-label="Tipo de insumo"
          value={ing.itemId ? `item:${ing.itemId}` : ing.subFichaId ? `sub:${ing.subFichaId}` : ''}
          onChange={(e) => escolherTipo(idx, e.target.value)}
          className="flex-1"
        >
          <option value="">Insumo avulso (texto)</option>
          {insumos.length > 0 && (
            <optgroup label="Insumo do estoque">
              {insumos.map((it) => (
                <option key={it.id} value={`item:${it.id}`}>{it.nome}{it.fichaNome ? ' · feito na loja' : ''}</option>
              ))}
            </optgroup>
          )}
          {fichas.length > 0 && (
            <optgroup label="Sub-receita">
              {fichas.map((f) => (
                <option key={f.id} value={`sub:${f.id}`}>{f.nome}</option>
              ))}
            </optgroup>
          )}
        </Select>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Remover o ingrediente ${idx + 1}`}
          onClick={() => setIngs((a) => (a.length > 1 ? a.filter((_, n) => n !== idx) : a))}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
      {/* A coluna da unidade tem largura mínima: "porção" e "unidade" têm de caber inteiros no seletor. */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,.7fr)_minmax(7.5rem,.9fr)_minmax(0,.6fr)_minmax(0,.9fr)]">
        {/* Autocomplete: ao digitar, filtra os insumos do estoque; escolher um
            vincula o item (baixa estoque) e puxa o custo médio automaticamente. */}
        <Campo rotulo="Insumo" className="relative">
          <Input
            placeholder="Insumo (digite p/ buscar)"
            aria-label="Nome do ingrediente"
            value={ing.insumoNome}
            disabled={!!ing.subFichaId || !!ing.itemId}
            autoComplete="off"
            onChange={(e) => { setIng(idx, 'insumoNome', e.target.value); setAcAberto(idx); }}
            onFocus={() => setAcAberto(idx)}
            onBlur={() => setTimeout(() => setAcAberto((v) => (v === idx ? null : v)), 150)}
          />
          {acAberto === idx && !ing.itemId && !ing.subFichaId && ing.insumoNome.trim().length >= 1 && (() => {
            const q = ing.insumoNome.trim().toLowerCase();
            const matches = insumos.filter((it) => (it.nome ?? '').toLowerCase().includes(q)).slice(0, 8);
            if (!matches.length) return null;
            return (
              <ul className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-auto rounded-lg border border-border bg-card shadow-lg">
                {matches.map((it) => (
                  <li key={it.id}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-primary/5"
                      onMouseDown={(e) => { e.preventDefault(); escolherTipo(idx, `item:${it.id}`); setAcAberto(null); }}
                    >
                      <span className="truncate">{it.nome}</span>
                      <span className="flex-none font-mono text-xs text-secondary-foreground">{brl(custoDoInsumo(it))}/{it.unidadeMedida ?? 'un'}{it.fichaNome ? ' · feito na loja' : ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            );
          })()}
        </Campo>
        <Campo rotulo="Quantidade"><Input id={idDoCampoDaLinha('quantidade', idx)} type="number" min={0} step="any" inputMode="decimal" placeholder="Qtd" aria-label="Quantidade" aria-invalid={campoInvalido === idDoCampoDaLinha('quantidade', idx) || undefined} aria-describedby={campoInvalido === idDoCampoDaLinha('quantidade', idx) ? ID_ERRO : undefined} value={ing.quantidade} onChange={(e) => setIng(idx, 'quantidade', e.target.value)} /></Campo>
        <Campo rotulo="Unidade">
        {unidades.length > 1 || semConversao ? (
          <Select aria-label="Unidade em que a quantidade é informada" value={semConversao ? ing.unidade : escolhida.unidade} onChange={(e) => escolherUnidade(idx, e.target.value)}>
            {semConversao && <option value={ing.unidade}>{ing.unidade} ⚠</option>}
            {unidades.map((u) => (
              <option key={u.unidade} value={u.unidade}>{u.unidade}</option>
            ))}
          </Select>
        ) : (
          ing.itemId || ing.subFichaId ? (
            <Input aria-label="Unidade" value={ing.unidade || escolhida?.unidade || rendeSub} disabled readOnly />
          ) : (
            <SeletorDeUnidade ariaLabel="Unidade" value={ing.unidade} onChange={(u) => setIng(idx, 'unidade', u)} />
          )
        )}
        </Campo>
        <Campo rotulo="FC"><Input id={idDoCampoDaLinha('fatorCorrecao', idx)} type="number" min={0} step="any" inputMode="decimal" placeholder="FC" aria-label="Fator de correção" aria-invalid={campoInvalido === idDoCampoDaLinha('fatorCorrecao', idx) || undefined} aria-describedby={campoInvalido === idDoCampoDaLinha('fatorCorrecao', idx) ? ID_ERRO : undefined} value={ing.fatorCorrecao} onChange={(e) => setIng(idx, 'fatorCorrecao', e.target.value)} /></Campo>
        <Campo rotulo="Custo (R$)"><Input id={idDoCampoDaLinha('custoUnitario', idx)} type="number" min={0} step="any" inputMode="decimal" placeholder="R$/un" aria-label="Custo unitário" aria-invalid={campoInvalido === idDoCampoDaLinha('custoUnitario', idx) || undefined} aria-describedby={campoInvalido === idDoCampoDaLinha('custoUnitario', idx) ? ID_ERRO : undefined} value={ing.custoUnitario} disabled={!!ing.subFichaId || !!ing.itemId} onChange={(e) => setIng(idx, 'custoUnitario', e.target.value)} /></Campo>
      </div>
      {ing.itemId && (
        <p className="text-xs text-secondary-foreground">
          📦 Insumo do estoque — {insumos.find((x) => x.id === ing.itemId)?.fichaNome ? '' : 'custo pelo custo médio; '}<b>baixa o estoque</b> ao produzir.
          {convertida && (
            <>
              {' '}Informado em <b>{escolhida.unidade}</b>
              {Number(ing.quantidade) > 0 && (
                <>: {num(Number(ing.quantidade))} {escolhida.unidade} = <b>{num(arredondarInformado(Number(ing.quantidade) * escolhida.fator))} {unEstoque}</b> no estoque</>
              )}
              {' '}({cadastrada?.frase ?? (escolhida.fator < 1
                ? `1 ${unEstoque} = ${num(arredondarInformado(1 / escolhida.fator))} ${escolhida.unidade}`
                : `1 ${escolhida.unidade} = ${num(arredondarInformado(escolhida.fator))} ${unEstoque}`)}).
            </>
          )}
          {!convertida && unidades.length > 1 && <> Escolha a unidade em que vai informar a quantidade: o sistema converte para {unEstoque}.</>}
        </p>
      )}
      {ing.subFichaId && (
        <p className="text-xs text-secondary-foreground">
          🧩 Sub-receita{sub ? <> — rende {num(Number(sub.rendimento) || 1)} {rendeSub}</> : null}: o custo entra automático e é recalculado ao produzir.
          {convertida && Number(ing.quantidade) > 0 && (
            <> {num(Number(ing.quantidade))} {escolhida.unidade} = <b>{num(arredondarInformado(Number(ing.quantidade) * escolhida.fator))} {rendeSub}</b> da sub-receita{cadastrada ? ` (${cadastrada.frase})` : ''}.</>
          )}
          {!convertida && !semConversao && unidades.length > 1 && <> Escolha a unidade em que vai informar a quantidade: o sistema converte para {rendeSub}.</>}
        </p>
      )}
      {semConversao && sub && (
        <p role="status" data-aviso-subreceita="sem-conversao" className="rounded-md border-l-4 border-warn bg-warn/10 px-2.5 py-1.5 text-xs text-foreground">
          &quot;{sub.nome}&quot; rende em {rendeSub} e não tem conversão para {ing.unidade}: esta linha conta {num(Number(ing.quantidade) || 0)} {rendeSub}.
          {' '}Cadastre a conversão na ficha &quot;{sub.nome}&quot; (logo abaixo do rendimento) ou escolha outra unidade.
        </p>
      )}
      {!ing.subFichaId && ing.itemId && insumos.find((x) => x.id === ing.itemId)?.fichaNome && (
        <p className="text-xs text-secondary-foreground">
          🏭 Feito na loja: o custo vem da ficha &quot;{insumos.find((x) => x.id === ing.itemId)?.fichaNome}&quot; e acompanha o preço dos ingredientes dela. A venda baixa o saldo deste produto; o pedido de produção repõe.
        </p>
      )}
    </div>
    );
  };

  // ── a lista, com os filtros ──
  // O servidor é quem autoriza; aqui só não se oferece o que ele recusaria.
  const papel = getCategoria() ?? '';
  const podeEditar = ['presidente', 'gerente', 'supervisao', 'suporte'].includes(papel) && podePerm('fichas');
  const podeExcluir = ['presidente', 'gerente', 'suporte'].includes(papel) && podePerm('fichas');
  // A chave da embalagem muda o custo de balcão e a baixa de estoque de TODAS as fichas: só o gestor.
  const podeMudarEmbalagem = podeExcluir;
  // O custo só vem para quem tem a permissão "Fichas técnicas": o servidor corta e avisa em cada
  // ficha (`custoOculto`). Sem custo não há CMV — a coluna, o selo e as situações saem da tela,
  // em vez de dizerem "R$ 0,00" e "sem preço".
  const semCusto = fichas.some((f) => f.custoOculto);
  const b = semAcento(busca);
  const base = fichas.filter(
    (f) =>
      (!b || semAcento(f.nome).includes(b)) &&
      (!filtroCategoria || categoriaDe(f) === filtroCategoria) &&
      (!filtroSub || (filtroSub === 'sim') === usaSub(f)),
  );
  const linhas = sit < 0 || semCusto ? base : base.filter(SITUACOES[sit].filtro);
  const filtrando = !!(busca.trim() || filtroCategoria || filtroSub || (sit >= 0 && !semCusto));
  const limpar = () => { setBusca(''); setFiltroCategoria(''); setFiltroSub(''); setSit(-1); };

  return (
    <Shell eyebrow="Insumos & produção" title="Estoque">
      <div className="space-y-4">
        {/* A mesma faixa de abas do Estoque: as fichas moram em rota própria, mas são uma aba dele. */}
        <AbasEstoque ativa="fichas" aoEscolher={(a) => { if (a !== 'fichas') router.push(`/operacao?aba=${a}`); }} />
        {erro && !editor && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium">{erro}</p>}

        {/* Chave da empresa: a mesma embalagem no balcão e no delivery? Vale para todas as fichas (custo
            de balcão e baixa de estoque) — por isso pede confirmação. Some para quem não vê custo. */}
        {carregou && embalagem && !semCusto && (
          <Card className="p-3">
            <label className="flex items-center justify-between gap-3">
              <span className="text-sm">
                <span className="font-semibold">Mesma embalagem no balcão e no delivery</span>
                <span id="embalagem-explica" className="block text-xs text-secondary-foreground">
                  {mesmaEmbalagem
                    ? 'Ligado: a embalagem cadastrada em cada ficha vale para as duas vendas — entra no custo e sai do estoque no balcão, na mesa, no totem e no delivery.'
                    : 'Desligado: cada ficha tem a embalagem do balcão e a do delivery, e cada venda usa a sua.'}
                  {!podeMudarEmbalagem && ' Só gerente e presidente mudam.'}
                </span>
              </span>
              <input
                type="checkbox"
                id="embalagem-mesma"
                className="h-5 w-5 flex-none accent-primary"
                aria-describedby="embalagem-explica"
                checked={mesmaEmbalagem}
                disabled={!podeMudarEmbalagem || salvandoEmbalagem}
                onChange={(e) => setMudarEmbalagem(e.target.checked)}
              />
            </label>
          </Card>
        )}

        {!carregou ? (
          <SkeletonList rows={4} />
        ) : (
          <section className="space-y-3" aria-labelledby={ID_TITULO}>
            <TituloLista id={ID_TITULO} titulo="Fichas técnicas" total={fichas.length} mostrando={linhas.length} um="ficha" varios="fichas"
              extra={semCusto ? 'o custo e o CMV aparecem para quem tem a permissão “Fichas técnicas”' : `meta de CMV padrão ${String(META_CMV).replace('.', ',')}%`}>
              {podeEditar && <Button type="button" onClick={nova}><Plus className="h-4 w-4" aria-hidden="true" /> Nova ficha</Button>}
            </TituloLista>
            {!semCusto && <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />}
            <Filtros>
              <FiltroBusca id="fichas-busca" valor={busca} aoMudar={setBusca} placeholder="Nome da ficha" />
              <FiltroSelect id="fichas-categoria" rotulo="Categoria" todos="Todas as categorias" opcoes={CATEGORIAS.map((c) => c.label)} valor={filtroCategoria} aoMudar={setFiltroCategoria} />
              <FiltroSelect id="fichas-sub" rotulo="Sub-receita" todos="Com e sem sub-receita" opcoes={[{ v: 'sim', rotulo: 'Usa sub-receita' }, { v: 'nao', rotulo: 'Não usa' }]} valor={filtroSub} aoMudar={setFiltroSub} />
            </Filtros>

            {fichas.length === 0 ? (
              <Vazio>Nenhuma ficha técnica ainda. Crie a primeira com os ingredientes e o rendimento — o custo por porção e o CMV saem calculados.</Vazio>
            ) : linhas.length === 0 ? (
              <Vazio aoLimpar={limpar} />
            ) : (
              <ListaDados
                legenda="Fichas técnicas"
                linhas={linhas}
                chave={(f) => f.id}
                nome={(f) => f.nome}
                colunas={[
                  { titulo: 'Ficha', celula: (f) => <NomeComApoio nome={f.nome} apoio={`${categoriaDe(f)}${usaSub(f) ? ' · usa sub-receita' : ''}${f.produtosFeitos?.length ? ` · produz ${f.produtosFeitos.map((p: any) => p.nome).join(', ')}` : ''}`} /> },
                  { titulo: 'Rendimento', celula: (f) => <span className="whitespace-nowrap">{num(f.rendimento ?? 1)} {f.rendimentoUnidade ?? 'porções'}</span> },
                  ...(semCusto ? [] : [{ titulo: 'Custo por porção', celula: (f: any) => <span className="whitespace-nowrap font-mono">{brl(Number(f.custoPorcao ?? 0))}</span> }]),
                  { titulo: 'Preço de venda', celula: (f) => (Number(f.precoVenda) > 0 ? <span className="whitespace-nowrap font-mono">{brl(Number(f.precoVenda))}</span> : '—') },
                  ...(semCusto
                    ? []
                    : [{
                        titulo: 'CMV',
                        celula: (f: any) =>
                          f.cmv == null ? <Selo tom="aviso">sem preço</Selo> : <Selo tom={dentroDaMeta(f) ? 'ok' : 'critico'}><span className="font-mono">{String(f.cmv).replace('.', ',')}%</span></Selo>,
                      }]),
                ]}
                acoes={() => [
                  ...(podeEditar
                    ? [
                        { rotulo: 'Duplicar', icone: Copy, aoClicar: duplicar },
                        { rotulo: 'Editar', icone: Pencil, aoClicar: editar },
                      ]
                    : []),
                  ...(podeExcluir ? [{ rotulo: 'Excluir', icone: Trash2, aoClicar: setExcluindo, tom: 'perigo' as const }] : []),
                ]}
              />
            )}
            {filtrando && linhas.length > 0 && (
              <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
            )}
          </section>
        )}
      </div>

      {editor && (
        <Gaveta
          larga
          titulo={editId ? 'Editar ficha técnica' : 'Nova ficha técnica'}
          aoFechar={fecharEditor}
          voltarPara={ID_TITULO}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={fecharEditor} disabled={saving}>Cancelar</Button>
              <Button type="button" disabled={saving} onClick={salvar}>{saving ? 'Salvando…' : editId ? 'Salvar alterações' : 'Salvar ficha'}</Button>
            </>
          }
        >
          {/* Formulário e custo calculado lado a lado na tela larga; um embaixo do outro na estreita. */}
          <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
            <div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="nome">Nome da receita / produção</Label>
                  <Input id="nome" data-foco-inicial value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Molho base de tomate" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cat">Categoria</Label>
                  <Select id="cat" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
                    {CATEGORIAS.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </Select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="rend">Rendimento</Label>
                    <Input id="rend" type="number" min={0} step="any" inputMode="decimal" value={rendimento} onChange={(e) => setRendimento(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ru">Unidade</Label>
                    <SeletorDeUnidade id="ru" value={rendUnidade} onChange={setRendUnidade} />
                  </div>
                </div>
                {/* Conversões do rendimento (mig 319) logo abaixo da unidade — antes dos ingredientes. */}
                <div className="sm:col-span-2">
                  <ConversoesDoRendimento
                    unidade={rendUnidade}
                    rendimento={rend}
                    conversoes={conversoes}
                    onChange={setConversoes}
                    usadaEm={editId ? fichas.filter((f) => f.id !== editId && (f.ingredientes ?? []).some((i: any) => i.subFichaId === editId)).length : 0}
                  />
                </div>
              </div>

              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="font-display text-sm font-bold">Ingredientes e custo</h3>
                  <span className="font-mono text-xs text-secondary-foreground">FC = fator de correção</span>
                </div>
                <div className="space-y-2">
                  {ings.map((ing, idx) => (ing.somenteDelivery || ing.somenteBalcao ? null : renderLinha(ing, idx)))}
                </div>
                <Button type="button" variant="outline" className="mt-2" onClick={() => setIngs((a) => [...a, linhaVazia()])}>
                  <Plus className="h-4 w-4" /> Adicionar insumo
                </Button>
              </div>

              {/* Embalagem do BALCÃO — só na venda de balcão, mesa e totem (mig 317). Some quando a empresa
                  usa a mesma embalagem nos dois; as linhas continuam em `ings` (guardadas, sem contar). */}
              {embalagem && !mesmaEmbalagem && (
                <div className="mt-5 rounded-xl border border-dashed border-primary/50 bg-primary/5 p-3" data-bloco="embalagem-balcao">
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">
                    <h3 className="font-display text-sm font-bold">🛍️ Embalagem do balcão</h3>
                    <span className="font-mono text-xs text-secondary-foreground">só em venda de balcão, mesa e totem</span>
                  </div>
                  <p className="mb-2 text-xs text-secondary-foreground">
                    Papel, saco ou caixa que a loja usa quando vende no balcão. Entra no custo e sai do estoque na venda feita na loja; o pedido de delivery não conta esses. Se o balcão não usa embalagem, deixe em branco.
                  </p>
                  <div className="space-y-2">
                    {ings.map((ing, idx) => (ing.somenteBalcao ? renderLinha(ing, idx) : null))}
                    {!temBalcao && <p className="py-1 text-xs text-secondary-foreground">Nenhuma embalagem do balcão.</p>}
                  </div>
                  <Button type="button" variant="outline" className="mt-2" onClick={() => setIngs((a) => [...a, linhaVazia('balcao')])}>
                    <Plus className="h-4 w-4" /> Adicionar embalagem do balcão
                  </Button>
                </div>
              )}

              {/* Custos delivery — insumos/itens (ex.: embalagens) contabilizados SÓ em pedido externo
                  (cardápio digital próprio/integrado + marketplaces). Com a MESMA embalagem nos dois, é o
                  único cadastro e vale para as duas vendas. */}
              <div className="mt-5 rounded-xl border border-dashed border-info/40 bg-info/5 p-3" data-bloco="embalagem-delivery">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">
                  <h3 className="font-display text-sm font-bold">{mesmaEmbalagem ? '📦 Embalagem (balcão e delivery)' : '🛵 Custos delivery'}</h3>
                  <span className="font-mono text-xs text-secondary-foreground">{mesmaEmbalagem ? 'em toda venda' : 'só em pedido externo'}</span>
                </div>
                <p className="mb-2 text-xs text-secondary-foreground">
                  {mesmaEmbalagem
                    ? 'Esta loja usa a mesma embalagem no balcão e no delivery: o que está aqui entra no custo e sai do estoque nas duas vendas.'
                    : 'Embalagens e itens que só entram no custo de pedidos de delivery/retirada externa (iFood, 99food, cardápio digital). O balcão/mesa não conta esses.'}
                </p>
                {guardadasDoBalcao > 0 && (
                  <p role="status" className="mb-2 rounded-md bg-info/10 px-2.5 py-1.5 text-xs">
                    Esta ficha tem {guardadasDoBalcao} linha(s) de embalagem do balcão guardada(s): não contam enquanto a loja usar a mesma embalagem nos dois, e voltam se a chave for desligada.
                  </p>
                )}
                <div className="space-y-2">
                  {ings.map((ing, idx) => (ing.somenteDelivery ? renderLinha(ing, idx) : null))}
                  {!temDelivery && (
                    <p className="py-1 text-xs text-secondary-foreground">{mesmaEmbalagem ? 'Nenhuma embalagem cadastrada.' : 'Nenhum custo de delivery. Adicione a embalagem, por exemplo.'}</p>
                  )}
                </div>
                <Button type="button" variant="outline" className="mt-2" onClick={() => setIngs((a) => [...a, linhaVazia('delivery')])}>
                  <Plus className="h-4 w-4" /> {mesmaEmbalagem ? 'Adicionar embalagem' : 'Adicionar custo de delivery'}
                </Button>
              </div>
            </div>
            {/* Custo calculado */}
            <Card className="h-fit border-t-4 border-t-primary p-4">
              <h2 className="mb-3 font-display text-lg font-bold">Custo calculado</h2>
              <div className="space-y-2 text-sm">
                <Row label="Custo total dos insumos" value={brl(custoInsumos)} />
                <Row label="Rendimento" value={`${rend} ${rendUnidade}`} />
                {mesmaEmbalagem && extraDelivery && <Row label="+ Embalagem (balcão e delivery)" value={brl(custoDeliveryExtra)} />}
                {extraBalcao && <Row label="+ Embalagem do balcão" value={brl(custoBalcaoExtra)} />}
                {margemPerda > 0 && <Row label={`+ Margem de perda (${String(margemPerda).replace('.', ',')}%)`} value={brl(valorMargem)} />}
                <Row label={doisCustos ? 'Custo por porção (balcão)' : 'Custo por porção'} value={brl(custoPorcao)} strong />
                {doisCustos && (
                  <>
                    {extraDelivery && <Row label="+ Custos delivery" value={brl(custoDeliveryExtra)} />}
                    <Row label={margemPerda > 0 ? 'Custo por porção (delivery, com a margem)' : 'Custo por porção (delivery)'} value={brl(custoPorcaoDelivery)} strong />
                  </>
                )}
              </div>
              <div className="mt-4 space-y-1.5">
                <Label htmlFor="pv">Preço de venda (R$)</Label>
                <Input id="pv" type="number" min={0} step="any" inputMode="decimal" value={precoVenda} onChange={(e) => setPrecoVenda(e.target.value)} placeholder="0,00" />
              </div>
              {/* Fundo claro com moldura: sobre o cinza, o verde do CMV não chegava ao contraste mínimo. */}
              <div className="mt-4 rounded-lg border border-border bg-card p-4 text-center">
                <p className="font-display text-[10px] font-bold uppercase tracking-[.14em] text-secondary-foreground">
                  CMV do item
                </p>
                <p
                  className="font-mono text-3xl font-bold"
                  style={{ color: cmv == null ? undefined : cmvOk ? 'hsl(var(--ok))' : 'hsl(var(--destructive))' }}
                >
                  {cmv == null ? '—' : `${cmv.toFixed(1).replace('.', ',')}%`}
                </p>
                <span className="mt-1 inline-block">
                  <Selo tom={cmv == null ? 'aviso' : cmvOk ? 'ok' : 'critico'}>
                    {cmv == null ? 'Informe o preço' : cmvOk ? 'Dentro da meta' : 'Acima da meta'}
                  </Selo>
                </span>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2">
                <Label htmlFor="meta" className="text-xs text-secondary-foreground">Meta de CMV (%)</Label>
                <Input id="meta" type="number" min={0} step="any" inputMode="decimal" value={metaCmvInput} onChange={(e) => setMetaCmvInput(e.target.value)} className="h-10 w-24" />
              </div>
              {/* Margem de perda (mig 318): opcional, somada ao custo inteiro da ficha. */}
              <div className="mt-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="margem-perda" className="text-xs text-secondary-foreground">Margem de perda (%)</Label>
                  <Input id="margem-perda" type="number" min={0} max={100} step="any" inputMode="decimal" value={margemPerdaInput} onChange={(e) => setMargemPerdaInput(e.target.value)} placeholder="0" className="h-10 w-24" aria-describedby="margem-perda-ajuda" />
                </div>
                <p id="margem-perda-ajuda" className="text-xs text-secondary-foreground">
                  Opcional. Somada ao custo inteiro da ficha (com a embalagem), no balcão e no delivery. Não muda a baixa de estoque.
                </p>
                {margemPerda > 0 && linhasComFc > 0 && (
                  <p role="status" data-aviso="margem-e-fc" className="rounded-md border-l-4 border-warn bg-warn/10 px-2.5 py-1.5 text-xs text-foreground">
                    {linhasComFc === 1 ? '1 linha desta ficha tem' : `${linhasComFc} linhas desta ficha têm`} fator de correção diferente de 1: com a margem, a perda pode estar sendo contada duas vezes no custo.
                  </p>
                )}
              </div>

              {doisCustos && (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-info/30 bg-info/5 px-3 py-2">
                  <span className="text-xs text-secondary-foreground">CMV delivery (com embalagem)</span>
                  <Selo tom={cmvDelivery == null ? 'neutro' : cmvDeliveryOk ? 'ok' : 'critico'}>
                    <span className="font-mono">{cmvDelivery == null ? '—' : `${cmvDelivery.toFixed(1).replace('.', ',')}%`}</span>
                  </Selo>
                </div>
              )}

              {precoSugerido != null && (
                <div className="mt-3 rounded-lg border border-primary/40 bg-primary/5 p-3 text-center">
                  <p className="font-display text-[10px] font-bold uppercase tracking-[.14em] text-secondary-foreground">
                    Preço sugerido (p/ meta {meta.toFixed(1).replace('.', ',')}%)
                  </p>
                  {/* O dourado fica na moldura: como cor de texto sobre o claro ele não se lê. */}
                  <p className="font-mono text-2xl font-bold">
                    {brl(precoSugerido)}
                  </p>
                </div>
              )}

              {(markup != null || margem != null) && (
                <div className="mt-3 space-y-2 text-sm">
                  <Row
                    label="Markup (preço÷custo)"
                    value={markup != null ? `${markup.toFixed(2).replace('.', ',')}×` : '—'}
                  />
                  <Row
                    label="Margem (lucro÷preço)"
                    value={margem != null ? `${margem.toFixed(1).replace('.', ',')}%` : '—'}
                  />
                </div>
              )}
            </Card>
          </div>
          {erro && <p id={ID_ERRO} role="alert" className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium">{erro}</p>}
          {erro && fichaAtual && (
            <div className="mt-2 flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={abrirVersaoAtual}>Abrir a versão atual</Button>
            </div>
          )}
        </Gaveta>
      )}

      {mudarEmbalagem !== null && embalagem && (
        <Dialogo
          titulo={mudarEmbalagem ? 'Usar a mesma embalagem no balcão e no delivery?' : 'Voltar a ter embalagens diferentes?'}
          aoFechar={() => setMudarEmbalagem(null)}
          voltarPara="embalagem-mesma"
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setMudarEmbalagem(null)} disabled={salvandoEmbalagem}>Cancelar</Button>
              <Button type="button" onClick={confirmarEmbalagem} disabled={salvandoEmbalagem}>
                {salvandoEmbalagem ? 'Salvando…' : mudarEmbalagem ? 'Usar a mesma embalagem' : 'Usar embalagens diferentes'}
              </Button>
            </>
          }>
          {/* Cada frase diz o que `linhaEntra` passa a fazer; os números vêm do servidor (`/fichas/embalagem`). */}
          <div className="space-y-2 text-sm">
            <p>Vale para a empresa inteira, em todas as fichas técnicas.</p>
            {mudarEmbalagem ? (
              <>
                <p>
                  Fica um cadastro de embalagem só — o que hoje é o do delivery — e ele passa a entrar no custo e a sair do estoque também na venda de balcão, mesa e totem.
                  {' '}{embalagem.fichasComEmbalagemDoDelivery === 0 ? 'Nenhuma ficha tem embalagem de delivery cadastrada ainda.' : `${embalagem.fichasComEmbalagemDoDelivery} ficha(s) têm embalagem de delivery cadastrada.`}
                </p>
                {embalagem.fichasComEmbalagemDoBalcao > 0 && (
                  <p className="rounded-md border-l-4 border-info bg-info/10 px-3 py-2">
                    {embalagem.fichasComEmbalagemDoBalcao} ficha(s) têm embalagem do balcão cadastrada: ela fica guardada, deixa de contar e volta se você desligar.
                  </p>
                )}
              </>
            ) : (
              <>
                <p>A embalagem do delivery volta a contar só no pedido de delivery, e cada ficha volta a ter o bloco da embalagem do balcão.</p>
                <p className="rounded-md border-l-4 border-info bg-info/10 px-3 py-2">
                  {embalagem.fichasComEmbalagemDoBalcao > 0
                    ? `${embalagem.fichasComEmbalagemDoBalcao} ficha(s) têm embalagem do balcão guardada: ela volta a contar na venda de balcão, mesa e totem.`
                    : 'Nenhuma ficha tem embalagem do balcão cadastrada: a venda de balcão fica sem embalagem até você cadastrar a de cada ficha.'}
                </p>
              </>
            )}
          </div>
        </Dialogo>
      )}

      {excluindo && (
        <Dialogo alerta titulo="Excluir ficha técnica" aoFechar={() => setExcluindo(null)} voltarPara={ID_TITULO}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setExcluindo(null)} disabled={apagando}>Cancelar</Button>
              <Button type="button" variant="destructive" onClick={confirmarExclusao} disabled={apagando}>{apagando ? 'Excluindo…' : 'Excluir ficha'}</Button>
            </>
          }>
          <div className="space-y-3 text-sm">
            <p>Excluir <b>{excluindo.nome}</b>?</p>
            <p className="rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2">
              A ficha sai desta lista e deixa de ser opção de sub-receita e de etiqueta. O produto do cardápio que a usa continua à venda, mas deixa de dar baixa nos ingredientes dela; as fichas que a usam como sub-receita também deixam de consumi-los. O produto do estoque feito por ela volta a ser um insumo comum, sem o custo pela ficha. Não dá para desfazer por aqui.
            </p>
          </div>
        </Dialogo>
      )}
    </Shell>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between border-b border-border pb-2">
      <span className="text-secondary-foreground">{label}</span>
      <span className={`font-mono ${strong ? 'text-base font-bold' : 'font-semibold'}`}>
        {value}
      </span>
    </div>
  );
}
