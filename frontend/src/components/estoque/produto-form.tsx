'use client';

import { useId, useRef, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { api } from '@/lib/api';
import { uuid } from '@/lib/uuid';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { textoOpcionalDaEdicao, valorOpcionalDaEdicao } from '@/lib/campo-opcional';
import { toast } from '@/lib/toast';
import { avisoDaGeracao } from '@/lib/etiqueta-gerada';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { MarcarAlergenos } from '@/components/alergenos/marcar-alergenos';
import { PerguntaDoAlcool } from '@/components/alergenos/pergunta-do-alcool';
import { PerguntaDoDestilado } from '@/components/alergenos/pergunta-do-destilado';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { marcacaoDe, type MarcacaoDeAlergenos, type SimNao } from '@/lib/alergenos';
import { alcoolGravado, corpoDoCadastro, destiladoGravado, quemConferiu, trocaNoCadastro } from '@/lib/rotulo-do-insumo';
import { arredondarInformado, unidadesDoProduto } from '@/lib/conversao-unidade';
import { avisosDasConversoes, TOM_DO_AVISO } from '@/lib/aviso-conversao';
import { MARCAS_MAX, MARCA_MAX, chaveDaMarca, juntarMarca, marcasDe } from '@/lib/produto-compra';
import { unidadeDaLista, type ListaDeUnidades } from '@/lib/unidade-da-lista';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Opt = { id: string; nome: string };
type Conversao = { unidadeDe: string; fator: string; unidadePara: string };
/** Ficha técnica como opção de "feito na loja": o que importa é em que unidade ela rende. */
export type FichaDoProduto = { id: string; nome: string; rendimentoUnidade?: string | null };

const num = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });

/** "5 fardo = 60 unidade", quando o produto tem a conversão da unidade principal. */
export function equivalencia(
  quantidade: number,
  unidade: string,
  conversoes: { unidadeDe: string; fator: number | string; unidadePara: string }[],
): string {
  const c = conversoes.find((x) => x.unidadeDe === unidade && Number(x.fator) > 0 && x.unidadePara);
  return c && quantidade > 0 ? `${num(quantidade * Number(c.fator))} ${c.unidadePara}` : '';
}

// Lista de unidades de um campo: a lista fechada do servidor e, se o que está gravado não é
// dela (texto livre de antes), o valor antigo marcado — para a pessoa ver e trocar.
function OpcoesUnidade({ unidades, atual }: { unidades: string[]; atual: string }) {
  return (
    <>
      {atual && !unidades.includes(atual) && <option value={atual}>{atual} (antiga — escolha outra)</option>}
      {unidades.map((u) => (
        <option key={u} value={u}>{u}</option>
      ))}
    </>
  );
}

// Fichas de marcar (fornecedores, setores): a 1ª marcada é a principal.
function Fichas({ opcoes, marcados, alternar }: { opcoes: Opt[]; marcados: string[]; alternar: (id: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {opcoes.map((o) => {
        const on = marcados.includes(o.id);
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => alternar(o.id)}
            className={`min-h-10 rounded-full border px-3 py-1 text-sm font-semibold ${
              on ? 'border-primary bg-primary/15 text-foreground' : 'border-input bg-card text-secondary-foreground hover:border-secondary-foreground'
            }`}
          >
            {on ? '✓ ' : ''}{o.nome}{on && marcados[0] === o.id ? ' · principal' : ''}
          </button>
        );
      })}
    </div>
  );
}

// Cadastro de produto do estoque, numa gaveta lateral (a lista continua à vista): nome (o da
// ficha técnica), nome comercial (o da compra) e marcas, categoria, fornecedores e setores (um ou
// mais), unidade e conversões pela lista fechada, estoque mínimo com a equivalência, validade e
// etiquetas. Serve para criar e para editar.
export function ProdutoForm({
  item,
  categorias,
  fornecedores,
  setores,
  unidades,
  listaDeUnidades = null,
  fichas = null,
  marcasConhecidas = [],
  onSaved,
  onCancel,
  onReload,
  voltarPara,
}: {
  item?: any;
  categorias: Opt[];
  fornecedores: Opt[];
  setores: Opt[];
  unidades: string[];
  /** A lista de unidades com os apelidos ("Kg" → kg): para comparar com a unidade em que a ficha rende. */
  listaDeUnidades?: ListaDeUnidades | null;
  /** Fichas técnicas (campo "feito na loja"); `null` = não carregou. */
  fichas?: FichaDoProduto[] | null;
  /** Marcas já usadas em outros produtos: viram sugestão ao digitar. */
  marcasConhecidas?: string[];
  onSaved: () => void;
  onCancel: () => void;
  onReload: () => void;
  voltarPara?: string;
}) {
  const formId = useId();
  const [nome, setNome] = useState(item?.nome ?? '');
  // Como o produto é COMPRADO (mig 311). O nome acima continua o da ficha técnica.
  const [nomeComercial, setNomeComercial] = useState<string>(item?.nomeComercial ?? '');
  const [marcas, setMarcas] = useState<string[]>(() => marcasDe(item));
  // O que o rótulo diz (migs 454 e 628): os alérgenos, o álcool e a conferência do rótulo novo. Sem resposta = "ninguém conferiu".
  const [alergenos, setAlergenos] = useState<MarcacaoDeAlergenos>(() => marcacaoDe(item?.alergenos));
  const [alcool, setAlcool] = useState<SimNao | null>(() => alcoolGravado(item));
  const [destilado, setDestilado] = useState<SimNao | null>(() => destiladoGravado(item));
  const [conferiu, setConferiu] = useState(false);
  const [novaMarca, setNovaMarca] = useState('');
  // FEITO NA LOJA (mig 314): a ficha técnica que produz este produto ('' = produto comprado).
  const [fichaId, setFichaId] = useState<string>(item?.fichaId ?? '');
  const [categoriaItemId, setCategoriaItemId] = useState(item?.categoriaItemId ?? '');
  // Múltiplos fornecedores (N:N). Prefere a lista; cai no legado quando só há 1.
  const [fornecedorIds, setFornecedorIds] = useState<string[]>(
    Array.isArray(item?.fornecedorIds) && item.fornecedorIds.length
      ? item.fornecedorIds
      : item?.fornecedorId
        ? [item.fornecedorId]
        : [],
  );
  // Setores de estoque onde o produto fica guardado (um ou mais — mig 307).
  const [setorIds, setSetorIds] = useState<string[]>(
    Array.isArray(item?.setorIds) ? item.setorIds : item?.setorId ? [item.setorId] : [],
  );
  // Unidade gravada em texto livre ("L") abre já na da lista ("litro"); salvar corrige.
  const [unidade, setUnidade] = useState<string>(item?.unidadeLista ?? item?.unidadeMedida ?? 'unidade');
  const [estoqueMinimo, setEstoqueMinimo] = useState(
    item?.estoqueMinimo != null ? String(Number(item.estoqueMinimo)) : '',
  );
  // Validade opcional (seletor nativo). A data vem como yyyy-mm-dd do backend.
  const [validade, setValidade] = useState(item?.validade ? String(item.validade).slice(0, 10) : '');
  // "Validade obrigatória no recebimento" (mig 504): nasce desligada; marca-se nos produtos de pouca validade.
  const [validadeObrigatoria, setValidadeObrigatoria] = useState(item?.validadeObrigatoria === true);
  // Validade após aberto (dias) — ao abrir a etiqueta, se encurtar, reimprime (E2).
  const [validadeAbertoDias, setValidadeAbertoDias] = useState(
    item?.validadeAbertoDias != null ? String(item.validadeAbertoDias) : '',
  );
  // Imprimir etiquetas de validade ao salvar (RDC 216). Só faz sentido com validade.
  const [imprimirEtiq, setImprimirEtiq] = useState(false);
  const [qtdEtiq, setQtdEtiq] = useState('1');
  const [conversoes, setConversoes] = useState<Conversao[]>(
    (item?.conversoes ?? []).map((c: any) => ({
      unidadeDe: c.unidadeDeLista ?? c.unidadeDe,
      fator: String(c.fator),
      unidadePara: c.unidadeParaLista ?? c.unidadePara,
    })),
  );
  const [cats, setCats] = useState<Opt[]>(categorias);
  const [forns, setForns] = useState<Opt[]>(fornecedores);
  const [novaCat, setNovaCat] = useState('');
  const [novoForn, setNovoForn] = useState('');
  const [erro, setErro] = useState('');
  const [saving, setSaving] = useState(false);

  const alternar = (set: React.Dispatch<React.SetStateAction<string[]>>) => (id: string) =>
    set((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));

  // EST-R3-12 (auditoria do Estoque, rodada 3): dois cliques em "Criar categoria" criavam duas categorias iguais. O padrão do
  // fornecedor (EST-R2-21): a criação em andamento trava na hora (ref) e o rascunho leva a chave da intenção, presa ao nome.
  const criandoCat = useRef(false);
  const intencaoCat = useRef<{ nome: string; chave: string } | null>(null);
  async function criarCategoria() {
    const nomeCat = novaCat.trim();
    if (!nomeCat || criandoCat.current) return;
    criandoCat.current = true;
    if (intencaoCat.current?.nome !== nomeCat) intencaoCat.current = { nome: nomeCat, chave: uuid() };
    try {
      const c: any = await api.criarEstoqueCategoria({ nome: nomeCat, chave: intencaoCat.current.chave });
      setCats((l) => (l.some((x: any) => x.id === c.id) ? l : [...l, { id: c.id, nome: c.nome }]));
      setCategoriaItemId(c.id);
      setNovaCat('');
      intencaoCat.current = null;
      onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao criar categoria');
    } finally {
      criandoCat.current = false;
    }
  }
  // EST-R2-21 (auditoria do Estoque, 29/11/2026): o duplo clique em "Criar" (ou o Enter repetido) mandava dois POST com o
  // mesmo nome — dois fornecedores, e a ficha ligava os dois. Agora a criação em andamento trava na hora (ref, não estado:
  // o 2º clique chega antes de a tela redesenhar) e o rascunho leva a chave da intenção — o reenvio devolve o mesmo.
  const criandoForn = useRef(false);
  const intencaoForn = useRef<{ nome: string; chave: string } | null>(null);
  async function criarFornecedor() {
    const nomeForn = novoForn.trim();
    if (!nomeForn || criandoForn.current) return;
    criandoForn.current = true;
    if (intencaoForn.current?.nome !== nomeForn) intencaoForn.current = { nome: nomeForn, chave: uuid() };
    try {
      const f: any = await api.post('/fornecedores', { nome: nomeForn, chave: intencaoForn.current.chave });
      setForns((l) => (l.some((x: any) => x.id === f.id) ? l : [...l, { id: f.id, nome: f.nome }]));
      setFornecedorIds((l) => (l.includes(f.id) ? l : [...l, f.id]));
      setNovoForn('');
      intencaoForn.current = null;
      onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao criar fornecedor');
    } finally {
      criandoForn.current = false;
    }
  }

  // A marca ainda em digitação não entra na pergunta: ela mudaria a cada letra.
  const rotuloNovo = trocaNoCadastro(item, { marcas, fornecedorIds });
  const conferidoPor = quemConferiu(item);

  function adicionarMarca() {
    setMarcas((l) => juntarMarca(l, novaMarca));
    setNovaMarca('');
  }

  const setConv = (i: number, patch: Partial<Conversao>) =>
    setConversoes((cs) => cs.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setErro('');
    setSaving(true);
    const body = {
      nome: nome.trim(),
      nomeComercial: nomeComercial.trim(), // vazio limpa: a compra volta a usar o nome do produto
      marcas: juntarMarca(marcas, novaMarca), // a marca digitada e ainda não adicionada entra junto
      ...corpoDoCadastro(item, { alergenos, alcool, destilado, conferiu }, rotuloNovo), // migs 454, 628 e 635: na edição, só o que mudou
      fichaId: fichaId || null, // null desfaz a ligação
      unidadeMedida: unidade || undefined,
      estoqueMinimo: estoqueMinimo ? Number(estoqueMinimo) : undefined,
      // Apagar o valor na edição LIMPA o campo (EST-R3-09, V122): vazio que antes tinha valor vai `null`; vazio que já era vazio,
      // ausente (`lib/campo-opcional.ts`). Antes a tela omitia todo vazio e a validade, o prazo após aberto e a categoria ficavam.
      validade: textoOpcionalDaEdicao(validade, item?.validade ? String(item.validade).slice(0, 10) : null),
      validadeAbertoDias: valorOpcionalDaEdicao(validadeAbertoDias, item?.validadeAbertoDias ?? null),
      validadeObrigatoria,
      categoriaItemId: textoOpcionalDaEdicao(categoriaItemId, item?.categoriaItemId ?? null),
      setorIds, // o 1º é o principal; lista vazia tira o produto de todos os setores
      fornecedorIds, // lista N:N (o backend deriva o principal do 1º)
      conversoes: conversoes
        .filter((c) => c.unidadeDe && c.unidadePara && Number(c.fator) > 0)
        .map((c) => ({
          unidadeDe: c.unidadeDe,
          fator: Number(c.fator),
          unidadePara: c.unidadePara,
        })),
    };
    try {
      const salvo: any = item?.id
        ? await api.atualizarItem(item.id, body)
        : await api.post('/estoque/itens', body);
      toast.success(item?.id ? 'Produto atualizado.' : 'Produto cadastrado.');
      // A conversão mudou e havia ficha usando a unidade convertida: o servidor refez a quantidade
      // gravada para a ficha continuar com o que foi informado ("2 unidade").
      if (Number(salvo?.fichasAjustadas) > 0)
        toast.success(`${salvo.fichasAjustadas} linha(s) de ficha técnica acompanharam a nova conversão.`);
      // Produto de revenda e adicional ligados direto a este produto por uma unidade convertida.
      if (Number(salvo?.vinculosAjustados) > 0)
        toast.success(`${salvo.vinculosAjustados} ligação(ões) do cardápio (produto de revenda ou adicional) acompanharam a nova conversão.`);
      // Imprime as etiquetas de validade do produto, se pedido (best-effort).
      const produtoId = salvo?.id ?? item?.id;
      if (imprimirEtiq && validade && produtoId) {
        try {
          const r: any = await api.criarEtiqueta({
            itemId: produtoId,
            quantidade: Number(qtdEtiq) || 1,
            fabricacao: hojeNaLoja(),
          });
          // O que o servidor disse (EST-R2-18): sem impressora ativa a etiqueta fica só no sistema.
          const aviso = avisoDaGeracao(r);
          if (aviso.tipo === 'sucesso') toast.success(aviso.texto);
          else toast.info(aviso.texto, 8000);
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Produto salvo, mas falhou ao imprimir etiquetas.');
        }
      }
      onSaved();
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao salvar');
    } finally {
      setSaving(false);
    }
  }

  const ajuda = 'text-xs text-secondary-foreground';
  // Em que unidade a ficha rende, na grafia da lista ("Kg" → kg): é contra ela que a unidade do produto é comparada.
  const rendeEm = (f: FichaDoProduto) => unidadeDaLista(f.rendimentoUnidade, listaDeUnidades) ?? f.rendimentoUnidade ?? '';
  const fichaEscolhida = fichas?.find((f) => f.id === fichaId);
  const fichaNaoCombina = !!fichaEscolhida && rendeEm(fichaEscolhida) !== unidade;
  const conta = equivalencia(Number(estoqueMinimo), unidade, conversoes);
  const fatorDaUnidade = conversoes.find((c) => c.unidadeDe === unidade && Number(c.fator) > 0);
  // Custo por unidade convertida (decisão do dono, 08/10/2026): o custo do cadastro é o da
  // unidade principal (o do fardo); com "1 fardo = 12 unidade", a unidade custa o do fardo ÷ 12.
  // Só aparece para quem recebe o custo do servidor (sem "ver valores em R$" ele não vem).
  const custoPrincipal = Number(item?.custoMedio);
  const custosConvertidos =
    custoPrincipal > 0
      ? unidadesDoProduto(unidade, conversoes)
          .filter((u) => u.fator !== 1)
          .map((u) => ({ unidade: u.unidade, custo: arredondarInformado(custoPrincipal * u.fator) }))
      : [];
  const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: v < 1 ? 4 : 2 });
  // O que há de errado (ou sobrando) em cada conversão, dito na própria linha antes de salvar
  // (`lib/aviso-conversao.ts` — a mesma regra do rendimento da ficha técnica).
  const avisos = avisosDasConversoes(unidade, conversoes);

  return (
    // Gaveta MÉDIA (760 px): o cadastro ganhou campos e passa a ter duas colunas (pedido do dono, 10/10/2026).
    <Gaveta
      media
      titulo={item?.id ? 'Editar produto' : 'Novo produto'}
      aoFechar={onCancel}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button>
          <Button type="submit" form={formId} disabled={saving || !nome.trim()}>
            {saving ? 'Salvando…' : item?.id ? 'Salvar alterações' : 'Cadastrar produto'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={salvar} className="space-y-5">
        <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="nome">Nome do produto</Label>
          <Input id="nome" data-foco-inicial value={nome} onChange={(e) => setNome(e.target.value)} required placeholder="Ex.: Pão brioche" autoComplete="off" aria-describedby="nome-ajuda" />
          <p id="nome-ajuda" className={ajuda}>É o nome que entra nas fichas técnicas, na contagem e nos relatórios.</p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="nome-comercial">Nome comercial (opcional)</Label>
          <Input id="nome-comercial" value={nomeComercial} onChange={(e) => setNomeComercial(e.target.value)} maxLength={120} placeholder="Ex.: Caixa de pão brioche com 12" autoComplete="off" aria-describedby="nome-comercial-ajuda" />
          <p id="nome-comercial-ajuda" className={ajuda}>Como o produto é comprado. É o nome que aparece no pedido de compra e no recebimento; em branco, vale o nome do produto.</p>
        </div>

        </div>

        <div className="space-y-1.5">
          <Label htmlFor="marca-nova">Marcas (opcional)</Label>
          <p id="marcas-ajuda" className={ajuda}>Com duas ou mais marcas, quem faz o pedido de compra escolhe qual comprar. O estoque e o custo continuam um só.</p>
          {marcas.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Marcas do produto">
              {marcas.map((m) => (
                <li key={m} className="inline-flex min-h-10 max-w-full items-center gap-0.5 rounded-full border border-primary bg-primary/15 pl-3 pr-0.5 text-sm font-semibold text-foreground">
                  <span className="min-w-0 break-words">{m}</span>
                  <button type="button" aria-label={`Remover a marca ${m}`} title="Remover"
                    className="inline-flex h-9 w-9 flex-none items-center justify-center rounded-full hover:bg-primary/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => setMarcas((l) => l.filter((x) => x !== m))}>
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {marcas.length < MARCAS_MAX ? (
            <div className="flex gap-1.5">
              <Input id="marca-nova" list="marcas-conhecidas" value={novaMarca} onChange={(e) => setNovaMarca(e.target.value)} maxLength={MARCA_MAX} placeholder="＋ nova marca" className="text-sm" autoComplete="off" aria-describedby="marcas-ajuda"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); adicionarMarca(); } }} />
              <Button type="button" variant="outline" size="sm" onClick={adicionarMarca} disabled={!novaMarca.trim()}>Adicionar</Button>
              <datalist id="marcas-conhecidas">
                {marcasConhecidas.filter((m) => !marcas.some((x) => chaveDaMarca(x) === chaveDaMarca(m))).map((m) => <option key={m} value={m} />)}
              </datalist>
            </div>
          ) : (
            <p className={ajuda}>Limite de {MARCAS_MAX} marcas por produto.</p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="cat">Categoria</Label>
            <Select id="cat" value={categoriaItemId} onChange={(e) => setCategoriaItemId(e.target.value)}>
              <option value="">— sem categoria —</option>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>{c.nome}</option>
              ))}
            </Select>
            <div className="flex gap-1.5">
              <Input value={novaCat} onChange={(e) => setNovaCat(e.target.value)} placeholder="＋ nova categoria" aria-label="Nome da nova categoria" className="text-sm"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); criarCategoria(); } }} />
              <Button type="button" variant="outline" size="sm" onClick={criarCategoria}>Criar</Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="un">Unidade principal</Label>
            <Select id="un" value={unidade} onChange={(e) => setUnidade(e.target.value)} aria-describedby="un-ajuda">
              <OpcoesUnidade unidades={unidades} atual={unidade} />
            </Select>
            <p id="un-ajuda" className={ajuda}>
              {unidades.length ? 'É nela que o saldo e o estoque mínimo são contados.' : 'Não consegui carregar a lista de unidades. Recarregue a tela.'}
            </p>
          </div>
        </div>

        {/* FEITO NA LOJA (mig 314): a ficha que produz este produto. O servidor exige que ela renda na
            unidade principal do produto — a opção que não combina fica desligada. */}
        <div className="space-y-1.5">
          <Label htmlFor="ficha-produto">Feito na loja — ficha técnica (opcional)</Label>
          <Select id="ficha-produto" value={fichaId} onChange={(e) => setFichaId(e.target.value)} disabled={!fichas} aria-describedby="ficha-produto-ajuda">
            <option value="">{fichas ? '— não é feito na loja (produto comprado) —' : 'Não consegui carregar as fichas técnicas'}</option>
            {/* a ligação que já existe aparece mesmo quando a lista não veio */}
            {!fichas && fichaId && <option value={fichaId}>{item?.fichaNome ?? 'Ficha ligada'}</option>}
            {fichas?.map((f) => {
              const combina = rendeEm(f) === unidade;
              return (
                <option key={f.id} value={f.id} disabled={!combina && f.id !== fichaId}>
                  {f.nome} · rende em {rendeEm(f) || 'unidade não informada'}{combina ? '' : ' (não combina com a unidade do produto)'}
                </option>
              );
            })}
          </Select>
          <p id="ficha-produto-ajuda" className={ajuda}>
            Para o que é produzido na loja, como um molho ou uma cebola crispy. O custo deste produto dentro das outras fichas passa a vir desta ficha, sempre atualizado. A ficha precisa render na unidade principal do produto ({unidade || 'unidade'}).
          </p>
          {fichaEscolhida && fichaNaoCombina && (
            <p role="alert" className="rounded-md bg-warn/10 px-2.5 py-1.5 text-sm font-semibold">
              Esta ficha rende em {rendeEm(fichaEscolhida) || 'unidade não informada'} e o produto é contado em {unidade}: acerte um dos dois, ou o cadastro não salva.
            </p>
          )}
          {fichaEscolhida && !fichaNaoCombina && item?.fichaId === fichaId && Number(item?.custoFicha) > 0 && (
            <p className={ajuda} role="status">Custo pela ficha: <b>{reais(Number(item.custoFicha))}</b> por {unidade}.</p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-x-4 gap-y-5 md:grid-cols-2">
        <div className="space-y-1.5" role="group" aria-labelledby="item-estoque-fornecedores-rotulo">
          <Label id="item-estoque-fornecedores-rotulo">Fornecedores</Label>
          <p className={ajuda}>Marque um ou mais. O 1º marcado é o principal.</p>
          {forns.length === 0 ? (
            <p className={ajuda}>Nenhum fornecedor cadastrado ainda — crie abaixo.</p>
          ) : (
            <Fichas opcoes={forns} marcados={fornecedorIds} alternar={alternar(setFornecedorIds)} />
          )}
          <div className="flex gap-1.5">
            <Input value={novoForn} onChange={(e) => setNovoForn(e.target.value)} placeholder="＋ novo fornecedor" aria-label="Nome do novo fornecedor" className="text-sm"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); criarFornecedor(); } }} />
            <Button type="button" variant="outline" size="sm" onClick={criarFornecedor}>Criar</Button>
          </div>
        </div>

        <div className="space-y-1.5" role="group" aria-labelledby="item-estoque-setores-rotulo">
          <Label id="item-estoque-setores-rotulo">Setores de estoque</Label>
          <p className={ajuda}>Onde o produto fica guardado. Pode ser mais de um; o 1º marcado é o principal.</p>
          {setores.length === 0 ? (
            <p className={ajuda}>Nenhum setor cadastrado. Os setores são criados em Cadastros.</p>
          ) : (
            <Fichas opcoes={setores} marcados={setorIds} alternar={alternar(setSetorIds)} />
          )}
        </div>

        </div>

        <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2 md:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="min">Estoque mínimo, em {unidade || 'unidade'}</Label>
            <Input id="min" type="number" min={0} step="any" inputMode="decimal" value={estoqueMinimo} onChange={(e) => setEstoqueMinimo(e.target.value)} placeholder="0"
              disabled={!!item?.minimoPorLoja} aria-describedby="min-ajuda" />
            <div id="min-ajuda" className="space-y-1">
              {conta && fatorDaUnidade && (
                <p className="rounded-md bg-info/10 px-2.5 py-1.5 text-sm font-semibold text-foreground">
                  Mínimo de {num(Number(estoqueMinimo))} {unidade} = {conta}
                  <span className="font-normal"> (1 {unidade} = {num(Number(fatorDaUnidade.fator))} {fatorDaUnidade.unidadePara})</span>
                </p>
              )}
              {item?.minimoPorLoja && (
                <p className={ajuda}>Soma das lojas. Cada loja tem o próprio mínimo — escolha a loja para editar.</p>
              )}
              {item?.minimoDaLoja && (
                <p className={ajuda}>
                  Mínimo desta loja.{item?.unidadeId == null ? ' Cadastro compartilhado: nesta loja só são salvos o estoque mínimo e o que o rótulo diz.' : ''}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="valAb">Validade após aberto (dias)</Label>
            <Input id="valAb" type="number" min={0} inputMode="numeric" value={validadeAbertoDias} onChange={(e) => setValidadeAbertoDias(e.target.value)} placeholder="ex.: 3" aria-describedby="valAb-ajuda" />
            <p id="valAb-ajuda" className={ajuda}>Ao <b>abrir</b> a etiqueta, se a validade encurtar, reimprime automático. Vazio = abrir não muda.</p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="val">Data de validade (opcional)</Label>
            <Input id="val" type="date" value={validade} onChange={(e) => setValidade(e.target.value)} />
          </div>
        </div>

        {/* P1 de "Pedidos e recebimento" (mig 504): o recebimento do pedido só exige a validade nos produtos marcados. */}
        <div className="space-y-1">
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={validadeObrigatoria}
              aria-describedby="item-validade-obrigatoria-ajuda" onChange={(e) => setValidadeObrigatoria(e.target.checked)} />
            Validade obrigatória no recebimento
          </label>
          <p id="item-validade-obrigatoria-ajuda" className={ajuda}>
            Quem recebe tem de informar a data, ou marcar “não sei” (a validade fica pendente). Use nos produtos de pouca validade.
            Desligado, a validade é opcional.
          </p>
        </div>

        {/* Impressão de etiquetas de validade (RDC 216) — só com validade cadastrada. */}
        {validade && (
          <div className="space-y-1.5 rounded-lg border border-border bg-secondary p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={imprimirEtiq}
                onChange={(e) => setImprimirEtiq(e.target.checked)}
              />
              Imprimir etiquetas de validade ao salvar
            </label>
            {imprimirEtiq && (
              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <Label htmlFor="qtdEtiq" className="text-xs">Quantidade de etiquetas</Label>
                  <Input id="qtdEtiq" type="number" min={1} max={50} value={qtdEtiq} onChange={(e) => setQtdEtiq(e.target.value)} className="w-28" />
                </div>
                <p className={ajuda}>Saem na impressora de etiquetas com a data de validade cadastrada.</p>
              </div>
            )}
          </div>
        )}

        {/* Conversões: as duas unidades vêm da lista, não são digitadas. */}
        <div className="space-y-2 border-t border-border pt-3" role="group" aria-labelledby="item-estoque-conversoes-rotulo">
          <div className="flex items-center justify-between gap-2">
            <Label id="item-estoque-conversoes-rotulo">Conversões</Label>
            <Button type="button" size="sm" variant="outline"
              onClick={() => setConversoes((cs) => [...cs, { unidadeDe: unidade || 'fardo', fator: '', unidadePara: unidade === 'unidade' ? 'kg' : 'unidade' }])}>
              <Plus className="h-4 w-4" /> Conversão
            </Button>
          </div>
          <p className={ajuda}>
            Quanto cabe em cada embalagem. Ex.: 1 <b>fardo</b> = 12 <b>unidade</b>. As unidades são escolhidas na lista.
            {' '}Quilo e grama, litro e ml o sistema converte sozinho: não precisa cadastrar.
          </p>
          {conversoes.map((c, i) => {
            const aviso = avisos[i];
            return (
            <div key={i} className="space-y-1">
            <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_5rem_minmax(0,1fr)_auto] items-center gap-1.5 text-sm">
              <span>1</span>
              <Select value={c.unidadeDe} onChange={(e) => setConv(i, { unidadeDe: e.target.value })} aria-label={`Conversão ${i + 1}: embalagem`}>
                <OpcoesUnidade unidades={unidades} atual={c.unidadeDe} />
              </Select>
              <span>=</span>
              <Input type="number" min={0} step="any" inputMode="decimal" value={c.fator} onChange={(e) => setConv(i, { fator: e.target.value })} placeholder="12" aria-label={`Conversão ${i + 1}: quanto cabe`} />
              <Select value={c.unidadePara} onChange={(e) => setConv(i, { unidadePara: e.target.value })} aria-label={`Conversão ${i + 1}: unidade de dentro`}>
                <OpcoesUnidade unidades={unidades} atual={c.unidadePara} />
              </Select>
              <Button type="button" variant="ghost" size="icon" aria-label={`Remover a conversão ${i + 1}`}
                onClick={() => setConversoes((cs) => cs.filter((_, idx) => idx !== i))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            {aviso && (
              <p role={aviso.tom === 'erro' ? 'alert' : 'status'} data-aviso-conversao={aviso.tom} className={`rounded-md px-2.5 py-1.5 text-sm ${TOM_DO_AVISO[aviso.tom]}`}>
                {aviso.texto}
              </p>
            )}
            </div>
            );
          })}
          {custosConvertidos.length > 0 && (
            <p className={ajuda} role="status" id="produto-custo-convertido">
              Custo: <b>{reais(custoPrincipal)}</b> por {unidade}
              {custosConvertidos.map((c) => (
                <span key={c.unidade}> · <b>{reais(c.custo)}</b> por {c.unidade}</span>
              ))}
              . Na ficha técnica você escolhe em qual unidade informa a quantidade.
            </p>
          )}
        </div>

        {/* Alérgenos e álcool pelo rótulo (mig 454, A1; mig 628): marca-se aqui uma vez e todos os produtos do cardápio que usam
            este insumo na ficha técnica herdam. O rótulo de outra marca ou de outro fornecedor pede outra conferência. */}
        <section className="space-y-3 border-t border-border pt-4" aria-labelledby="item-estoque-alergenos-titulo">
          <div>
            <h3 id="item-estoque-alergenos-titulo" className="font-display text-sm font-bold">Alérgenos, álcool e restrições</h3>
            <p className={ajuda}>
              Pelo rótulo. Os produtos do cardápio que usam este insumo na ficha técnica herdam o que você marcar aqui — e o
              atendente virtual responde por isso quando o cliente pergunta.
            </p>
          </div>
          {rotuloNovo ? (
            <Faixa tom="aviso" titulo="Olhe o rótulo novo">
              <p>{rotuloNovo} Enquanto ninguém confere, o que o antigo diz que não contém deixa de valer.</p>
              <label className="mt-1 flex min-h-11 items-center gap-2 font-medium">
                <input type="checkbox" className="h-4 w-4 accent-primary" checked={conferiu} onChange={(e) => setConferiu(e.target.checked)} />
                Conferi com o rótulo novo
              </label>
            </Faixa>
          ) : (
            conferidoPor && <p className={ajuda}>{conferidoPor}</p>
          )}
          {item?.pareceAlcool && <Faixa tom="info">O nome lembra bebida alcoólica, e ninguém respondeu. Responda abaixo.</Faixa>}
          <PerguntaDoAlcool valor={alcool} aoMudar={setAlcool} />
          {alcool === 'sim' && <PerguntaDoDestilado valor={destilado} parece={item?.pareceDestilado === true} aoMudar={setDestilado} />}
          <MarcarAlergenos modo="insumo" valor={alergenos} aoMudar={setAlergenos} />
        </section>

        {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{erro}</p>}
      </form>
    </Gaveta>
  );
}
