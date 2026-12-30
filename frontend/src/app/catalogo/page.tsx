'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Calculator, ImageOff, Pause, Pencil, Play } from 'lucide-react';
import { api, getCategoria, getToken, podeVerFinanceiro } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Shell } from '@/components/app-shell/shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import {
  FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio, semAcento, texto2, type Situacao,
} from '@/components/ui/lista';
import { PrecoNoLugar } from '@/components/catalogo/preco-no-lugar';
import { ChipPausa } from '@/components/catalogo/chip-pausa';
import { EditarProduto } from '@/components/catalogo/editar-produto';
import { ComplementosGestao } from '@/components/catalogo/complementos-gestao';
import { ConferirApps } from '@/components/catalogo/conferir-apps';
import { TaxasEMargem } from '@/components/catalogo/taxas-e-margem';
import { CalculadoraPreco, type ItemDaCalculadora } from '@/components/catalogo/calculadora-preco';
import type { CanalCalc, RespostaDasTaxas } from '@/lib/calculadora-preco';
import { APP, fotosDoProduto, quandoLido, situacaoDaFoto, type CanalConferido, type FotosDaLoja } from '@/lib/conferencia-apps';
import { UltimoEnvioIfood } from '@/components/produtos/ultimo-envio-ifood';
import { AtalhoOrzuni } from '@/components/integracoes/orzuni-clique';
import {
  agruparPorCategoria, aplicarPausaDoCanal, avisoDaLeituraDoTotemETv, avisoDoTodosSemLeitura, CANAL_DA_TV, CANAL_DO_TOTEM, destinosDoTodos, esgotadoNaTv, esgotado,
  motivoDoEsgotado, pausaNoRegem, pausadoEmAlgumCanal, pausadoNa99, pausadoNoIfood, pausadoNoTotem, naoFechamDaLeitura, precoDoCardapioDigitado, principalSeTambemAqui, semPrecoNa99, semPrecoNoIfood, totemETvDaLeitura, vaiAoTotem,
  type CanalDoPrecoDaGestao, type CanalDoTodos, type CategoriaDaGestao, type EtapaQueTrava, type TotemETv,
} from '@/lib/catalogo-gestao';
import { foraDeVenda } from '@/lib/fora-de-venda';
import { fraseDosInativos, produtosQueVendem } from '@/lib/produto-varias-categorias';
import { avisoDaLeituraDosApps, lerComFalha, ligadoDaLeitura, ligadoDepois, valorDepois, type Leitura, type OsTresApps } from '@/lib/leitura-dos-apps';
import { horaDaPublicacao, publicarNoTotemDaTela } from '@/lib/publicar-no-totem';
import { CelulaTotem, CelulaTv, type EnvioAoTotem } from '@/components/catalogo/celulas-totem-tv';
import { ArrumarNosAplicativos } from '@/components/aplicativos/arrumar-nos-aplicativos';
import { useAplicativosLigado } from '@/components/aplicativos/use-aplicativos-ligado';
import { LucroDosPratos } from '@/components/lucro/lucro-dos-pratos';
import { useLucroLigado } from '@/components/lucro/use-lucro-ligado';
import { irParaALojaDoEndereco } from '@/lib/loja-do-endereco';
import { lerOEndereco } from '@/lib/lucro-do-prato';

/* eslint-disable @typescript-eslint/no-explicit-any */
const ID_TITULO = 'catalogo-titulo';
type Canal = CanalDoTodos;

// DELIVERY › GESTÃO DO CATÁLOGO › "Produtos e preços" (R3 F1/F2; protótipo aprovado pelo dono em 11/11/2026 —
// `mockups/regem-conciliacao-ifood.html`): cada produto com o preço e a pausa de cada canal — o Regem (balcão e cardápio
// digital), o iFood (pelo Orzuni, só com ele ligado) e a 99 (só com o "Preço e pausa na 99" ligado) —, agrupado por
// categoria na ordem do cardápio. O lápis muda o preço ali mesmo; o "No ar / Pausado" pausa só aquele canal; Editar abre
// a gaveta com o resto. Criar produto, ficha, estoque, fiscal e complementos ficam em Cadastros › Cardápio.
export default function CatalogoPage() {
  const router = useRouter();
  const [produtos, setProdutos] = useState<any[] | null>(null);
  const [categorias, setCategorias] = useState<CategoriaDaGestao[]>([]);
  // INT-R1-54: o iFood, a 99 e a conferência pela ÚLTIMA leitura boa (`null` = nunca lido) — a falha da consulta não esconde
  // as colunas nem a aba; a faixa diz o que não foi lido, com "Tentar de novo".
  const [ligIfood, setLigIfood] = useState<boolean | null>(null);
  const [lig99, setLig99] = useState<boolean | null>(null);
  const [ligConferir, setLigConferir] = useState<boolean | null>(null);
  const [naoLido, setNaoLido] = useState<OsTresApps>({ ifood: false, n99: false, conferir: false });
  const comIfood = ligIfood === true;
  const com99 = lig99 === true;
  // O totem (GoGeM) e a TV (RegeMBoard), TT-1: as colunas só com a ligação viva nesta loja, pela última leitura boa (`null` =
  // nunca lida); `lidoTotemTv` = a leitura de agora, para a faixa dizer o que não foi lido.
  const [ligTotem, setLigTotem] = useState<boolean | null>(null);
  const [ligTv, setLigTv] = useState<boolean | null>(null);
  const [lidoTotemTv, setLidoTotemTv] = useState<TotemETv>({ totem: false, tv: false });
  // Os produtos que o totem mostra como esgotado porque uma etapa não tem opções que bastem (TT-11).
  const [naoFecham, setNaoFecham] = useState<Record<string, EtapaQueTrava>>({});
  const comTotem = ligTotem === true;
  const comTv = ligTv === true;
  // O que a publicação no totem fez em cada produto nesta visita (TT-3) e a hora do aviso à TV; `totemFalhou` = a frase da
  // última publicação que não chegou (a faixa do topo), limpa quando uma chega.
  const [envioTotem, setEnvioTotem] = useState<Record<string, EnvioAoTotem>>({});
  const [envioTv, setEnvioTv] = useState<Record<string, string>>({});
  const [totemFalhou, setTotemFalhou] = useState<string | null>(null);
  const publicacoes = useRef(0);
  const [podeMudarPreco, setPodeMudarPreco] = useState(false);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [cat, setCat] = useState('');
  const [sit, setSit] = useState(-1);
  const [editando, setEditando] = useState<any | null>(null);
  const [vista, setVista] = useState<'produtos' | 'complementos'>('produtos');
  // As abas do protótipo: "Produtos e preços" | "Conferir com os apps" (R3 F4a; a 2ª só com o direito ligado na empresa) |
  // "Lucro de cada prato" (LP-1) | "Arrumar nos aplicativos" (AP-1): estas duas, só com o recurso ligado e para quem cuida da loja. Sem
  // nenhuma das três, a tela não tem abas.
  const [aba, setAba] = useState<'produtos' | 'conferir' | 'lucro' | 'aplicativos'>('produtos');
  const conferirLigada = ligConferir === true;
  const lucroLigado = useLucroLigado() === true;
  const aplicativosLigado = useAplicativosLigado() === true;
  const comAbas = conferirLigada || lucroLigado || aplicativosLigado;
  // O prato que veio no endereço (o aviso do Mister), e quantas vezes as taxas mudaram: a conta do lucro se refaz com elas.
  const [pratoDoEndereco, setPratoDoEndereco] = useState<string | null>(null);
  const [versaoDasTaxas, setVersaoDasTaxas] = useState(0);
  // O aviso dos produtos que estão no app pelo código, mas sem a marca "Está no <app>" (MP-10; pela última leitura) e o
  // app que o "Resolver em 'Conferir com os apps'" abre.
  const [semMarca, setSemMarca] = useState<Record<CanalConferido, { semMarca: number; lidoEm: string } | null> | null>(null);
  const [canalConferir, setCanalConferir] = useState<CanalConferido | undefined>(undefined);
  // A calculadora de preço e as taxas da loja (R3 F5).
  const [taxas, setTaxas] = useState<RespostaDasTaxas | null>(null);
  const [abrirTaxasGaveta, setAbrirTaxasGaveta] = useState(false);
  const [calc, setCalc] = useState<{ produtoId: string; canal: CanalCalc } | null>(null);
  const [versaoConf, setVersaoConf] = useState(0);
  // As fotos dos apps pela última leitura (R3 F6).
  const [fotos, setFotos] = useState<FotosDaLoja | null>(null);
  const [ocupado, setOcupado] = useState<Set<string>>(new Set());
  const [enviados, setEnviados] = useState<Set<string>>(new Set()); // produtos com mudança ao iFood nesta visita
  const [enviados99, setEnviados99] = useState<Set<string>>(new Set()); // produtos com mudança à 99 nesta visita
  const leitura = useRef(0);
  // Gravações confirmadas (pausa, preço): a leitura que saiu ANTES de uma delas não pinta por cima — relê (V64).
  const escritas = useRef(0);

  const carregar = useCallback(async () => {
    const minha = ++leitura.current; // só a leitura mais nova vale (V64)
    setErro('');
    try {
      let escritasAntes: number;
      let lido: [unknown, unknown, Leitura<any>, Leitura<any>, Leitura<any>, Leitura<FotosDaLoja>, Leitura<any>, Leitura<any>];
      // Uma gravação confirmada (pausa, preço) no meio da leitura: ela é velha para aquele produto — lê de novo (V64).
      do {
        escritasAntes = escritas.current;
        lido = await Promise.all([
          api.produtos(),
          api.produtoCategorias(),
          // INT-R1-54: a falha não é "desligado" — fica a última leitura boa e a faixa com "Tentar de novo".
          lerComFalha(api.ifoodPeloOrzuni()),
          lerComFalha(api.precosNa99()),
          lerComFalha(api.conferenciaLigada()),
          // As fotos dos apps pela última leitura da conferência (R3 F6): sem a conferência (ou sem acesso), nada.
          lerComFalha(api.conferenciaFotos()),
          // O aviso "sem a marca" (não lê o app): sem a conferência, sem leitura ou sem acesso, o aviso não aparece.
          lerComFalha(api.conferenciaSemMarca()),
          // O totem e a TV ligados nesta loja (TT-1): a falha é "não li", como a do iFood e da 99.
          lerComFalha(api.canaisDoCatalogo()),
        ]);
        if (minha !== leitura.current) return;
      } while (escritas.current !== escritasAntes);
      const [ps, cs, ifood, n99, conferir, fts, sm, canais] = lido;
      setProdutos(Array.isArray(ps) ? (ps as any[]) : []);
      setCategorias(Array.isArray(cs) ? (cs as CategoriaDaGestao[]) : []);
      const li = ligadoDaLeitura(ifood, 'ligado');
      const l9 = ligadoDaLeitura(n99, 'ligado');
      const lc = ligadoDaLeitura(conferir, 'ligada');
      setLigIfood((a) => ligadoDepois(a, li));
      setLig99((a) => ligadoDepois(a, l9));
      setLigConferir((a) => ligadoDepois(a, lc));
      setNaoLido({ ifood: li === null, n99: l9 === null, conferir: lc === null });
      const tt = totemETvDaLeitura(canais);
      setLigTotem((a) => ligadoDepois(a, tt.totem));
      setLigTv((a) => ligadoDepois(a, tt.tv));
      setLidoTotemTv(tt);
      setNaoFecham((a) => naoFechamDaLeitura(canais) ?? a);
      setFotos((a) => valorDepois(a, fts));
      // A falha passageira mantém o aviso da última leitura; a recusa (sem acesso) o tira.
      setSemMarca((a) => (sm.ok ? (sm.valor as any)?.canais ?? null : sm.recusada ? null : a));
    } catch (e) {
      if (minha !== leitura.current) return;
      // Erro não é "nenhum produto": a tela diz que não leu e oferece de novo.
      setProdutos((l) => l ?? []);
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar os produtos.');
    }
  }, []);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    // O aviso do Mister que é de uma loja abre a aba do lucro nela: a página recarrega já com a loja certa.
    if (irParaALojaDoEndereco()) return;
    const doLucro = lerOEndereco(window.location.search);
    if (doLucro.aba) {
      setAba('lucro');
      setPratoDoEndereco(doLucro.prato);
    } else if (new URLSearchParams(window.location.search).get('aba') === 'aplicativos') setAba('aplicativos');
    // A permissão vem do token: lida depois da carga (o primeiro desenho é igual no servidor e no navegador).
    setPodeMudarPreco(getCategoria() === 'presidente' || podeVerFinanceiro());
    // R3 F7: "Preço e pausa" do Cadastros › Cardápio abre aqui com o produto na busca (`?busca=`), lida depois da carga.
    const vinda = new URLSearchParams(window.location.search).get('busca');
    if (vinda) setBusca(vinda.slice(0, 120));
    void carregar();
  }, [carregar, router]);

  const temForaDeVenda = !!produtos?.some(foraDeVenda);
  const situacoes = useMemo<Situacao<any>[]>(
    () => [
      { rotulo: 'Pausados em algum canal', filtro: (p) => pausadoEmAlgumCanal(p, comIfood, com99, comTotem, comTv), tom: 'aviso' },
      { rotulo: 'Esgotados pelo estoque', filtro: (p) => esgotado(p) && !foraDeVenda(p), tom: 'aviso' },
      // Tirado de venda por um caso ou um aviso da Anvisa (mig 637): a situação só existe quando há algum.
      ...(temForaDeVenda ? [{ rotulo: 'Fora de venda', filtro: foraDeVenda, tom: 'critico' as const }] : []),
      // TT-9: o que está pausado em cada um dos dois novos, só com a ligação viva.
      ...(comTotem ? [{ rotulo: 'Pausados no totem', filtro: (p: any) => vaiAoTotem(p) && pausadoNoTotem(p), tom: 'aviso' as const }] : []),
      ...(comTv ? [{ rotulo: 'Esgotados na TV', filtro: (p: any) => esgotadoNaTv(p), tom: 'aviso' as const }] : []),
      ...(comIfood ? [{ rotulo: 'Sem preço no iFood', filtro: semPrecoNoIfood, tom: 'critico' as const }] : []),
      ...(com99 ? [{ rotulo: 'Sem preço na 99', filtro: semPrecoNa99, tom: 'critico' as const }] : []),
      { rotulo: 'Sem código PDV', filtro: (p: any) => !(p.codigo ?? '').trim() },
      // R3 F6: a foto que falta num app (ou só existe lá), pela última leitura da conferência.
      ...(fotos && (fotos.canais.ifood || fotos.canais['99food'])
        ? [{ rotulo: 'Foto faltando num app', filtro: (p: any) => fotoFaltando(p), tom: 'aviso' as const }]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [comIfood, com99, comTotem, comTv, fotos, temForaDeVenda],
  );
  // A lista de situações muda com o iFood e a 99: a escolhida que sumiu volta para "Todos".
  useEffect(() => {
    if (sit >= situacoes.length) setSit(-1);
  }, [sit, situacoes.length]);

  const trocar = (id: string, m: Record<string, unknown>) => setProdutos((l) => (l ?? []).map((p) => (p.id === id ? { ...p, ...m } : p)));
  const marcar = (k: string, sim: boolean) =>
    setOcupado((s) => {
      const n = new Set(s);
      if (sim) n.add(k);
      else n.delete(k);
      return n;
    });
  const marcarEnviado = (id: string) => setEnviados((s) => new Set(s).add(id));
  const marcarEnviado99 = (id: string) => setEnviados99((s) => new Set(s).add(id));
  const ligaAoIfood = (p: any) => comIfood && p.noIfood === true && !!(p.codigo ?? '').trim();
  const ligaA99 = (p: any) => com99 && p.na99 === true && !!(p.codigo ?? '').trim();
  // O nome de cada canal nas frases.
  const NO: Record<Canal, string> = { regem: 'no Regem', ifood: 'no iFood', '99food': 'na 99', gogem: 'no totem', regemboard: 'na TV' };

  // TT-3: publica no totem os produtos que acabaram de mudar no Regem. Só a publicação mais nova de cada produto pinta a
  // célula (V64), e só a mais nova de todas mexe na faixa do topo.
  async function publicarNoTotem(ids: string[]) {
    const n = ++publicacoes.current;
    setEnvioTotem((m) => ({ ...m, ...Object.fromEntries(ids.map((id) => [id, { estado: 'publicando' as const, frase: '', hora: '', n }])) }));
    const r = await publicarNoTotemDaTela(ids);
    const hora = horaDaPublicacao();
    setEnvioTotem((m) => {
      const novo = { ...m };
      for (const id of ids)
        if (novo[id]?.n === n) novo[id] = r.publicado ? { estado: 'publicado', frase: '', hora, n } : { estado: 'guardado', frase: r.frase, hora, n };
      return novo;
    });
    if (n === publicacoes.current) setTotemFalhou(r.publicado ? null : r.frase);
    return r;
  }

  async function salvarPreco(p: any, canal: CanalDoPrecoDaGestao, valor: string | null) {
    const r = await api.precoDoCanal(p.id, canal, valor);
    escritas.current += 1;
    trocar(
      p.id,
      canal === 'regem'
        ? { precoVenda: r.valor }
        : canal === 'cardapio'
          ? { precoCardapio: r.valor }
          : canal === 'ifood'
            ? { precoIfood: r.valor }
            : { preco99: r.valor },
    );
    if (!r.mudou) return void toast.success('O preço já era esse.');
    if (canal === 'ifood' && ligaAoIfood(p)) marcarEnviado(p.id);
    if (canal === '99food' && ligaA99(p)) marcarEnviado99(p.id);
    const semPrecoNoCardapio = p.precoCardapio === null || p.precoCardapio === undefined || String(p.precoCardapio).trim() === '';
    toast.success(
      canal === 'regem'
        ? `Preço no balcão de "${p.nome}" salvo.${semPrecoNoCardapio ? ' O cardápio digital, igual ao balcão, foi junto.' : ''}`
        : canal === 'cardapio'
          ? valor === null
            ? `"${p.nome}": preço no cardápio digital em branco — vale o do balcão.`
            : `Preço no cardápio digital de "${p.nome}" salvo.`
        : canal === 'ifood'
          ? valor === null
            ? `"${p.nome}": preço do iFood em branco — o Regem não mexe mais no preço de lá.`
            : `Preço no iFood de "${p.nome}" salvo: vai em instantes pelo Orzuni.`
          : valor === null
            ? `"${p.nome}": preço da 99 em branco — o Regem não mexe mais no preço de lá.`
            : `Preço na 99 de "${p.nome}" salvo: vai em instantes à 99.`,
    );
  }

  // ── A calculadora de preço e as taxas da loja (R3 F5): carregadas só quando se abre uma das duas gavetas. ──
  async function lerTaxas(): Promise<RespostaDasTaxas | null> {
    if (taxas) return taxas;
    try {
      const r = await api.taxas();
      setTaxas(r);
      return r;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível ler as taxas da loja.');
      return null;
    }
  }
  async function abrirTaxas() {
    if (await lerTaxas()) setAbrirTaxasGaveta(true);
  }
  async function abrirCalculadora(produtoId: string, canal: CanalCalc) {
    const p = (produtos ?? []).find((x) => x.id === produtoId);
    if (!p || p.custoEfetivo == null) return void toast.error('Este produto não tem custo (ficha técnica, item de estoque ou custo manual): a calculadora parte do custo.');
    if (await lerTaxas()) setCalc({ produtoId, canal });
  }
  const itemDaCalculadora = (p: any, canal: CanalCalc): ItemDaCalculadora => {
    const custo = Number(p.custoEfetivo) || 0;
    const delivery = p.custoEfetivoDelivery != null ? Number(p.custoEfetivoDelivery) : custo;
    const hoje = canal === 'ifood' ? p.precoIfood : p.preco99;
    return {
      id: p.id,
      nome: p.nome,
      custo,
      emb: Math.max(0, Math.round((delivery - custo) * 100) / 100),
      precoHoje: hoje != null && hoje !== '' ? Number(hoje) : null,
      fonteDoCusto: p.custoFonte === 'ficha' ? 'da ficha técnica, com a perda' : p.custoFonte === 'estoque' ? 'custo médio do estoque' : p.custoFonte === 'manual' ? 'custo manual' : null,
    };
  };
  // R3 F6: a foto do produto num app (pela última leitura da conferência) — falta lá ou só existe lá.
  function fotoFaltando(p: any) {
    const f = fotosDoProduto(fotos, p.id);
    const tem = !!String(p.imagemRef ?? '').trim();
    return (comIfood && p.noIfood === true && situacaoDaFoto(tem, f.ifood) != null) || (com99 && p.na99 === true && situacaoDaFoto(tem, f['99food']) != null);
  }
  const seloDaFoto = (p: any, canal: CanalCalc) => {
    const s = situacaoDaFoto(!!String(p.imagemRef ?? '').trim(), fotosDoProduto(fotos, p.id)[canal]);
    if (!s) return null;
    const onde = canal === 'ifood' ? 'no iFood' : 'na 99';
    return <span className={`w-full text-xs ${texto2}`}>{s === 'faltaNoApp' ? `sem foto ${onde}` : `foto só ${onde}`}</span>;
  };
  const botaoCalcular = (p: any, canal: CanalCalc) =>
    podeMudarPreco && p.custoEfetivo != null ? (
      <button
        type="button"
        className="inline-flex min-h-8 items-center gap-1 rounded-md border border-input px-2 text-xs font-semibold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Calcular o preço ${canal === 'ifood' ? 'no iFood' : 'na 99'} de ${p.nome}`}
        onClick={() => void abrirCalculadora(p.id, canal)}
      >
        <Calculator className="h-3.5 w-3.5" aria-hidden="true" /> Calcular
      </button>
    ) : null;

  async function pausar(p: any, canal: Canal, pausado: boolean, calado = false) {
    const k = `${p.id}|${canal}`;
    marcar(k, true);
    try {
      const r = await api.pausaDoCanal(p.id, canal, pausado);
      escritas.current += 1;
      // INT-R1-53: só o canal DESTA resposta — no "Pausar em todos" as respostas voltam em qualquer ordem, e a lista inteira
      // da mais velha desfazia na tela a pausa que a mais nova tinha gravado.
      setProdutos((l) => (l ?? []).map((x) => (x.id === p.id ? aplicarPausaDoCanal(x, canal, r) : x)));
      if (canal === 'ifood' && r.mudou && ligaAoIfood(p)) marcarEnviado(p.id);
      if (canal === '99food' && r.mudou && ligaA99(p)) marcarEnviado99(p.id);
      // TT-3: a pausa do totem já está gravada; publicar é o passo seguinte (não segura o botão — a célula diz o resultado).
      if (canal === CANAL_DO_TOTEM && r.mudou) void publicarNoTotem([p.id]);
      // TT-4: a TV recebe o aviso pela nuvem (a 573); a célula guarda a hora.
      if (canal === CANAL_DA_TV && r.mudou) setEnvioTv((m) => ({ ...m, [p.id]: horaDaPublicacao() }));
      if (!calado)
        toast.success(
          canal === 'regem'
            ? `"${p.nome}" ${pausado ? 'pausado no balcão e no cardápio digital' : 'de volta ao balcão e ao cardápio digital'}.`
            : canal === 'ifood'
              ? `"${p.nome}" ${pausado ? 'pausado' : 'reativado'} no iFood: vai em instantes pelo Orzuni.`
              : canal === '99food'
                ? `"${p.nome}" ${pausado ? 'pausado' : 'reativado'} na 99: vai em instantes à 99.`
                : canal === CANAL_DO_TOTEM
                  ? `"${p.nome}" ${pausado ? 'pausado' : 'reativado'} no totem.`
                  : `"${p.nome}" ${pausado ? 'esgotado' : 'de volta à venda'} na TV.`,
        );
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível mudar a pausa.');
      return false;
    } finally {
      marcar(k, false);
    }
  }

  // "Pausar em todos" / "Reativar em todos": o Regem e, com eles ligados e o produto lá, o iFood e a 99. INT-R1-60: o canal
  // do produto que não se sabe se está ligado (a leitura falhou) não fica de fora calado — o "em todos" espera a leitura e
  // só vira "Reativar em todos" com o conjunto inteiro conhecido e pausado.
  // TT-5: o totem (com código PDV) e a TV entram no "em todos" com a ligação viva; com o esgotado do estoque, os dois ficam
  // de fora (TT-6). Sem a ligação lida, faltam — o "em todos" não age (INT-R1-60).
  const destinos = (p: any) => destinosDoTodos(p, { ifood: ligIfood, n99: lig99, totem: ligTotem, tv: ligTv });
  const canaisDe = (p: any): Canal[] => destinos(p).canais;
  const pausadoNo = (p: any, k: Canal) =>
    k === 'regem'
      ? pausaNoRegem(p).pausado
      : k === 'ifood'
        ? pausadoNoIfood(p)
        : k === '99food'
          ? pausadoNa99(p)
          : k === CANAL_DO_TOTEM
            ? pausadoNoTotem(p)
            : esgotadoNaTv(p);
  const tudoPausado = (p: any) => !destinos(p).faltam.length && canaisDe(p).every((k) => pausadoNo(p, k));
  const listaDe = (ks: Canal[]) => {
    const onde = ks.map((k) => NO[k]);
    return onde.length > 1 ? `${onde.slice(0, -1).join(', ')} e ${onde[onde.length - 1]}` : onde[0];
  };
  async function pausarTudo(p: any) {
    const faltam = destinos(p).faltam;
    if (faltam.length) return void toast.error(avisoDoTodosSemLeitura(p.nome, faltam));
    const pausado = !tudoPausado(p);
    const mudar = canaisDe(p).filter((k) => pausadoNo(p, k) !== pausado);
    const oks = await Promise.all(mudar.map((k) => pausar(p, k, pausado, true)));
    if (oks.every(Boolean)) {
      const frase = `"${p.nome}" ${pausado ? 'pausado' : 'reativado'} ${listaDe(canaisDe(p))}.`;
      // TT-5: o "Desfazer" volta só os canais que este clique mudou.
      if (mudar.length) toast.comAcao('success', frase, { rotulo: 'Desfazer', aoClicar: () => void desfazerTudo(p, mudar, !pausado) });
      else toast.success(frase);
    }
  }
  async function desfazerTudo(p: any, canais: Canal[], pausado: boolean) {
    const oks = await Promise.all(canais.map((k) => pausar(p, k, pausado, true)));
    if (oks.every(Boolean)) toast.success(`"${p.nome}": desfeito ${listaDe(canais)}.`);
  }

  if (produtos === null)
    return (
      <Shell eyebrow="Delivery" title="Gestão do catálogo">
        <SkeletonList rows={5} />
      </Shell>
    );

  const existeCat = (id: unknown) => categorias.some((c) => c.id === id);
  const b = semAcento(busca.trim());
  // Só o que vende (mig 610): o produto inativo — a cópia que o "Juntar" inativou — sem a marca de app nenhum não tem preço nem
  // pausa a mudar aqui; ele fica em Cadastros › Cardápio, marcado "inativo", com o "Reativar" (a frase abaixo do título diz
  // quantos ficaram de fora). O inativo ainda marcado no iFood ou na 99 fica: o app pode vendê-lo (revisão 3).
  const { lista: vendaveis, inativos: nInativos } = produtosQueVendem(produtos);
  const base = vendaveis.filter(
    (p) =>
      (!b || semAcento(`${p.nome} ${p.codigo ?? ''} ${p.descricao ?? ''}`).includes(b)) &&
      (!cat ||
        (cat === '-'
          ? !existeCat(p.categoriaId)
          : p.categoriaId === cat || (Array.isArray(p.categoriasExtras) && p.categoriasExtras.includes(cat)))),
  );
  const filtrados = sit < 0 || !situacoes[sit] ? base : base.filter(situacoes[sit].filtro);
  // "Também aparece em" (mig 610): o produto aparece em cada categoria dele — uma linha por categoria, com a chave própria e a
  // marca "também aqui · principal: X"; com uma categoria escolhida no filtro, só o grupo dela.
  const grupos = agruparPorCategoria(filtrados, categorias).filter((g) => !cat || (cat === '-' ? g.id === '' : g.id === cat));
  const linhas = grupos.flatMap((g) =>
    g.produtos.map((p) => ({ ...p, _linha: `${p.id}|${g.id}`, _grupo: g.nome, _tambemAqui: principalSeTambemAqui(p, g.id, categorias) })),
  );
  const nProdutosNaLista = new Set(linhas.map((l) => l.id)).size;
  // As ações abrem o produto como o servidor o mandou (sem os campos da linha).
  const produtoDaLinha = (r: any) => produtos.find((x) => x.id === r.id) ?? r;
  const filtrando = !!(busca.trim() || cat || sit >= 0);
  const limpar = () => {
    setBusca('');
    setCat('');
    setSit(-1);
  };
  const temSemCategoria = vendaveis.some((p) => !existeCat(p.categoriaId));
  const nPausados = vendaveis.filter((p) => pausadoEmAlgumCanal(p, comIfood, com99, comTotem, comTv)).length;
  const jaLido: OsTresApps = { ifood: ligIfood !== null, n99: lig99 !== null, conferir: ligConferir !== null };
  const jaLidoTotemTv = { totem: ligTotem !== null, tv: ligTv !== null };
  // A faixa diz numa frase só o que não foi lido: os apps (INT-R1-54) e o totem e a TV (TT-1).
  const avisoDosApps = [avisoDaLeituraDosApps(naoLido, jaLido), avisoDaLeituraDoTotemETv(lidoTotemTv, jaLidoTotemTv)].filter(Boolean).join(' ') || null;
  const avisoSemAnterior =
    (['ifood', 'n99', 'conferir'] as const).some((k) => naoLido[k] && !jaLido[k]) ||
    (['totem', 'tv'] as const).some((k) => lidoTotemTv[k] === null && !jaLidoTotemTv[k]);
  const onde = ['no Regem', ...(comIfood ? ['no iFood'] : []), ...(com99 ? ['na 99'] : []), ...(comTotem ? ['no totem'] : []), ...(comTv ? ['na TV'] : [])];
  const ondeTexto = onde.length > 1 ? `${onde.slice(0, -1).join(', ')} e ${onde[onde.length - 1]}` : onde[0];

  const colunaRegem = (p: any) => {
    const pz = pausaNoRegem(p);
    // P-7 (mig 609): DOIS preços com rótulo — o do balcão e o do cardápio digital ("igual ao balcão" em branco) —, cada um com
    // o lápis; a pausa do Regem continua UMA, no chip embaixo dos dois.
    return (
      <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-1.5 xl:justify-start">
        <span className="inline-flex w-full flex-wrap items-center justify-end gap-x-1.5 xl:justify-start">
          <span className={`text-xs ${texto2}`}>Balcão</span>
          <PrecoNoLugar valor={p.precoVenda} qual="no balcão" nome={p.nome} podeEditar={podeMudarPreco} aoSalvar={(v) => salvarPreco(p, 'regem', v)} />
        </span>
        <span className="inline-flex w-full flex-wrap items-center justify-end gap-x-1.5 xl:justify-start">
          <span className={`text-xs ${texto2}`}>Cardápio digital</span>
          <PrecoNoLugar
            valor={p.precoCardapio}
            qual="no cardápio digital"
            nome={p.nome}
            permiteVazio
            textoDoVazio="igual ao balcão"
            conferir={precoDoCardapioDigitado}
            podeEditar={podeMudarPreco}
            aoSalvar={(v) => salvarPreco(p, 'cardapio', v)}
          />
        </span>
        <ChipPausa pausado={pz.pausado} onde="no Regem" nome={p.nome} ocupado={ocupado.has(`${p.id}|regem`)} aoMudar={() => void pausar(p, 'regem', !pz.pausado)} />
        {pz.parcial && <span className={`w-full text-xs ${texto2}`}>{pz.parcial}</span>}
      </span>
    );
  };
  const colunaIfood = (p: any) => {
    if (!p.noIfood) return <span className={`text-xs ${texto2}`}>não está no iFood</span>;
    if (!(p.codigo ?? '').trim()) return <span className={`text-xs ${texto2}`}>sem código PDV: não liga ao iFood</span>;
    const pz = pausadoNoIfood(p);
    return (
      <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-1.5 xl:justify-start">
        <PrecoNoLugar valor={p.precoIfood} qual="no iFood" nome={p.nome} permiteVazio podeEditar={podeMudarPreco} aoSalvar={(v) => salvarPreco(p, 'ifood', v)} />
        <ChipPausa pausado={pz} onde="no iFood" nome={p.nome} ocupado={ocupado.has(`${p.id}|ifood`)} aoMudar={() => void pausar(p, 'ifood', !pz)} />
        {botaoCalcular(p, 'ifood')}
        {seloDaFoto(p, 'ifood')}
        {esgotado(p) && !pz && <span className={`w-full text-xs ${texto2}`}>{motivoDoEsgotado(p).noCanal}</span>}
        {enviados.has(p.id) && (
          <span className="block w-full min-w-0 text-left">
            <UltimoEnvioIfood alvo="produto" id={p.id} />
          </span>
        )}
      </span>
    );
  };
  const coluna99 = (p: any) => {
    if (!p.na99) return <span className={`text-xs ${texto2}`}>não está na 99</span>;
    if (!(p.codigo ?? '').trim()) return <span className={`text-xs ${texto2}`}>sem código PDV: não liga à 99</span>;
    const pz = pausadoNa99(p);
    return (
      <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-1.5 xl:justify-start">
        <PrecoNoLugar valor={p.preco99} qual="na 99" nome={p.nome} permiteVazio podeEditar={podeMudarPreco} aoSalvar={(v) => salvarPreco(p, '99food', v)} />
        <ChipPausa pausado={pz} onde="na 99" nome={p.nome} ocupado={ocupado.has(`${p.id}|99food`)} aoMudar={() => void pausar(p, '99food', !pz)} />
        {botaoCalcular(p, '99food')}
        {seloDaFoto(p, '99food')}
        {esgotado(p) && !pz && <span className={`w-full text-xs ${texto2}`}>{motivoDoEsgotado(p).noCanal}</span>}
        {enviados99.has(p.id) && (
          <span className="block w-full min-w-0 text-left">
            <UltimoEnvioIfood alvo="produto" id={p.id} canal="99food" />
          </span>
        )}
      </span>
    );
  };
  const colunaTotem = (p: any) => (
    <CelulaTotem
      p={p}
      envio={envioTotem[p.id]}
      naoFecha={naoFecham[p.id]}
      ocupado={ocupado.has(`${p.id}|${CANAL_DO_TOTEM}`)}
      aoPausar={(pz) => void pausar(p, CANAL_DO_TOTEM, pz)}
      aoTentarDeNovo={() => void publicarNoTotem([p.id])}
    />
  );
  const colunaTv = (p: any) => (
    <CelulaTv p={p} hora={envioTv[p.id]} ocupado={ocupado.has(`${p.id}|${CANAL_DA_TV}`)} aoPausar={(pz) => void pausar(p, CANAL_DA_TV, pz)} />
  );

  // A aba que se desligou (ou que ainda não se sabe se está ligada) mostra "Produtos e preços".
  const abaAberta = (aba === 'conferir' && conferirLigada) || (aba === 'lucro' && lucroLigado) || (aba === 'aplicativos' && aplicativosLigado) ? aba : 'produtos';

  return (
    <Shell eyebrow="Delivery" title="Gestão do catálogo">
      {/* O iFood pelo Orzuni ainda não ligado nesta loja: o atalho para ligar pelo clique (some quando ligar). */}
      <div className="mb-4 empty:hidden">
        <AtalhoOrzuni />
      </div>
      {/* INT-R1-54: a consulta do iFood, da 99 ou da conferência que falhou — a última leitura boa fica, com "Tentar de novo". */}
      {avisoDosApps && (
        <div
          role={avisoSemAnterior ? 'alert' : 'status'}
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm"
        >
          <p className="min-w-0 flex-1 basis-72">{avisoDosApps}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void carregar()}>
            Tentar de novo
          </Button>
        </div>
      )}
      {/* TT-3: a última publicação no totem que não chegou — o Regem guardou, o totem pega na próxima leitura. */}
      {totemFalhou && (
        <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
          <p className="min-w-0 flex-1 basis-72">
            <b>Não deu para publicar no totem agora.</b> {totemFalhou}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => setTotemFalhou(null)}>
            Ciente
          </Button>
        </div>
      )}
      {comAbas && (
        <div role="tablist" aria-label="Gestão do catálogo" className="mb-4 flex flex-wrap gap-x-1 gap-y-2 border-b border-border">
          {(
            [
              ['produtos', 'Produtos e preços', true],
              ['conferir', 'Conferir com os apps', conferirLigada],
              ['aplicativos', 'Arrumar nos aplicativos', aplicativosLigado],
              ['lucro', 'Lucro de cada prato', lucroLigado],
            ] as const
          ).filter(([, , ligada]) => ligada).map(([k, rotulo]) => (
            <button
              key={k}
              type="button"
              role="tab"
              id={`aba-${k}`}
              aria-selected={abaAberta === k}
              aria-controls={`painel-${k}`}
              onClick={() => {
                setAba(k);
                // A aba pelo clique abre a conferência como sempre (o app escolhido pelo aviso vale só pelo aviso).
                if (k === 'conferir') setCanalConferir(undefined);
                // Voltar a "Produtos e preços" relê a lista: o que a conferência mudou (preço, código, fotos lidas) aparece.
                if (k === 'produtos' && aba !== 'produtos') void carregar();
              }}
              className={`-mb-px min-h-10 border-b-2 px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                abaAberta === k ? 'border-primary text-foreground' : `border-transparent ${texto2} hover:text-foreground`
              }`}
            >
              {rotulo}
            </button>
          ))}
        </div>
      )}
      {abaAberta === 'lucro' ? (
        <div role="tabpanel" id="painel-lucro" aria-labelledby="aba-lucro">
          <LucroDosPratos
            prato={pratoDoEndereco}
            versao={versaoDasTaxas}
            comTotem={comTotem}
            comTv={comTv}
            aoVerEmProdutos={(nome) => {
              setSit(-1);
              setCat('');
              setBusca(nome);
              setVista('produtos');
              setAba('produtos');
              void carregar();
            }}
            aoAbrirTaxas={() => void abrirTaxas()}
            aoMudarBalcao={(ids) => {
              if (comTotem) void publicarNoTotem(ids);
            }}
          />
        </div>
      ) : abaAberta === 'aplicativos' ? (
        <div role="tabpanel" id="painel-aplicativos" aria-labelledby="aba-aplicativos">
          <ArrumarNosAplicativos fotoDoRegem={(id) => String(produtos?.find((p) => p.id === id)?.imagemRef ?? '').trim() || null} relerProdutos={() => void carregar()} />
        </div>
      ) : abaAberta === 'conferir' ? (
        <div role="tabpanel" id="painel-conferir" aria-labelledby="aba-conferir">
          <ConferirApps
            podeMudarPreco={podeMudarPreco}
            aoMudarRegem={() => void carregar()}
            produtos={produtos}
            categorias={categorias}
            comIfood={comIfood}
            com99={com99}
            aoNovaCategoria={(c) => setCategorias((l) => [...l, c])}
            aoCalcular={(id, canal) => void abrirCalculadora(id, canal)}
            aoAbrirTaxas={() => void abrirTaxas()}
            versao={versaoConf}
            canalInicial={canalConferir}
          />
        </div>
      ) : (
      <div role={comAbas ? 'tabpanel' : undefined} id="painel-produtos" aria-labelledby={comAbas ? 'aba-produtos' : undefined}>
      {/* "Sem a marca" (protótipo `regem-conferir-marcar-pelo-codigo.html`, MP-10): a contagem da última leitura de cada app
          e o caminho para resolver — a coluna do app diz "não está no …" e o dono lia que a tela só age no Regem. */}
      {conferirLigada &&
        semMarca &&
        (['ifood', '99food'] as const).map((c) => {
          const s = semMarca[c];
          if (!s || s.semMarca <= 0) return null;
          const a = APP[c];
          return (
            <div key={c} role="status" className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1 basis-72 space-y-0.5">
                <p>
                  <b>
                    {s.semMarca} {s.semMarca === 1 ? 'produto está' : 'produtos estão'} {a.no} pelo código PDV, mas sem a marca &quot;{a.marca}&quot;.
                  </b>
                </p>
                <p>
                  Sem a marca, o preço e a pausa que você muda aqui não vão {a.ao}. Leitura {a.do}: {quandoLido(s.lidoEm)}.
                </p>
              </div>
              <Button
                type="button"
                onClick={() => {
                  setCanalConferir(c);
                  setAba('conferir');
                }}
              >
                Resolver em &quot;Conferir com os apps&quot;
              </Button>
            </div>
          );
        })}
      {/* Produtos | Complementos (protótipo: o seletor acima da lista; R3 F3a). */}
      <div role="group" aria-label="O que mostrar" className="mb-3 flex flex-wrap gap-2">
        {(
          [
            ['produtos', `Produtos · ${vendaveis.length}`],
            ['complementos', 'Complementos'],
          ] as const
        ).map(([k, rotulo]) => (
          <Button key={k} type="button" size="sm" variant={vista === k ? 'default' : 'outline'} aria-pressed={vista === k} onClick={() => setVista(k)}>
            {rotulo}
          </Button>
        ))}
      </div>
      {vista === 'complementos' ? (
        <ComplementosGestao comIfood={comIfood} com99={com99} podeMudarPreco={podeMudarPreco} fotos={fotos} />
      ) : (
      <section className="space-y-3" aria-labelledby={ID_TITULO}>
        <TituloLista
          id={ID_TITULO}
          titulo="Produtos e preços"
          total={vendaveis.length}
          mostrando={nProdutosNaLista}
          um="produto"
          varios="produtos"
          extra={`${nPausados} pausado${nPausados === 1 ? '' : 's'} em algum canal${
            comIfood && com99
              ? ' · o que você muda no iFood (pelo Orzuni) e na 99 vai na hora'
              : comIfood
                ? ' · o que você muda no iFood vai na hora pelo Orzuni'
                : com99
                  ? ' · o que você muda na 99 vai na hora'
                  : ''
          }`}
        >
          {podeMudarPreco && (comIfood || com99) && (
            <Button type="button" variant="outline" onClick={() => void abrirTaxas()}>
              ％ Taxas e margem
            </Button>
          )}
        </TituloLista>
        <p className={`text-sm ${texto2}`}>
          Criar produto, ficha técnica, estoque, fiscal e complementos: em{' '}
          <button
            type="button"
            className="font-semibold text-foreground underline decoration-primary decoration-2 underline-offset-2"
            onClick={() => router.push('/produtos')}
          >
            Cadastros › Cardápio
          </button>
          .{nInativos > 0 && ` ${fraseDosInativos(nInativos)}`}
          {/* Só com a leitura CONFIRMANDO desligado (INT-R1-54): sem leitura, a faixa do topo diz que não leu. */}
          {ligIfood === false && ' A coluna do iFood aparece quando o iFood pelo Orzuni está ligado na sua empresa (a ligação é feita pela distribuição Regem: fale com o suporte).'}
          {lig99 === false && ' A coluna da 99 aparece quando o preço e a pausa na 99 estão ligados na sua empresa (quem liga é a distribuição Regem: fale com o suporte).'}
          {ligTotem === false &&
            ligTv === false &&
            ' As colunas do totem (GoGeM) e da TV (RegeMBoard) aparecem quando a ligação de cada um está viva nesta loja (quem liga é a distribuição Regem: fale com o suporte).'}
        </p>

        {erro ? (
          <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
            <span role="alert">{erro}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void carregar()}>Tentar de novo</Button>
          </Card>
        ) : (
          <>
            <Situacoes base={base} opcoes={situacoes} valor={sit} aoMudar={setSit} />
            <Filtros>
              <FiltroBusca id="catalogo-busca" valor={busca} aoMudar={setBusca} placeholder="Nome, código ou descrição" />
              <FiltroSelect
                id="catalogo-categoria"
                rotulo="Categoria"
                todos="Todas"
                opcoes={[...categorias.map((c) => ({ v: c.id, rotulo: c.nome })), ...(temSemCategoria ? [{ v: '-', rotulo: 'Sem categoria' }] : [])]}
                valor={cat}
                aoMudar={setCat}
              />
            </Filtros>
            {produtos.length === 0 ? (
              <Vazio>Nenhum produto ainda. Cadastre o primeiro em Cadastros › Cardápio.</Vazio>
            ) : linhas.length === 0 ? (
              <Vazio aoLimpar={limpar} />
            ) : (
              <ListaDados
                legenda={`Produtos por categoria, com o preço e a pausa ${ondeTexto}`}
                linhas={linhas}
                chave={(p) => p._linha}
                nome={(p) => p.nome}
                grupoDe={(p) => p._grupo}
                colunas={[
                  {
                    titulo: 'Produto',
                    celula: (p) => (
                      <span className="flex min-w-0 items-start gap-2.5">
                        {p.imagemRef ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.imagemRef} alt="" className="h-11 w-11 flex-none rounded-md object-cover" loading="lazy" />
                        ) : (
                          <span className="grid h-11 w-11 flex-none place-items-center rounded-md bg-secondary" title="Sem foto">
                            <ImageOff className={`h-4 w-4 ${texto2}`} aria-hidden="true" />
                            <span className="sr-only">Sem foto</span>
                          </span>
                        )}
                        <span className="min-w-0">
                          <NomeComApoio
                            nome={p.nome}
                            apoio={`${(p.codigo ?? '').trim() ? `código ${p.codigo}` : 'sem código PDV'}${p.descricao ? ` · ${p.descricao}` : ''}`}
                          >
                            {p._tambemAqui && (
                              <Selo tom="info" quebrar>
                                também aqui · principal: {p._tambemAqui}
                              </Selo>
                            )}
                            {esgotado(p) && <Selo tom={motivoDoEsgotado(p).tom}>{motivoDoEsgotado(p).selo}</Selo>}
                          </NomeComApoio>
                        </span>
                      </span>
                    ),
                  },
                  { titulo: 'Regem', celula: colunaRegem },
                  ...(comIfood ? [{ titulo: 'iFood', celula: colunaIfood }] : []),
                  ...(com99 ? [{ titulo: '99', celula: coluna99 }] : []),
                  ...(comTotem ? [{ titulo: 'Totem (GoGeM)', celula: colunaTotem }] : []),
                  ...(comTv ? [{ titulo: 'TV (RegeMBoard)', celula: colunaTv }] : []),
                ]}
                acoes={(p) => [
                  { rotulo: 'Editar', icone: Pencil, aoClicar: (r: any) => setEditando(produtoDaLinha(r)), tom: 'primaria' as const },
                  {
                    rotulo: tudoPausado(p) ? 'Reativar em todos' : 'Pausar em todos',
                    icone: tudoPausado(p) ? Play : Pause,
                    aoClicar: (r: any) => void pausarTudo(produtoDaLinha(r)),
                    ocupada: (r: any) => canaisDe(r).some((k) => ocupado.has(`${r.id}|${k}`)),
                  },
                ]}
              />
            )}
            {filtrando && linhas.length > 0 && (
              <p>
                <Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button>
              </p>
            )}
          </>
        )}
      </section>
      )}
      </div>
      )}

      {editando && (
        <EditarProduto
          produto={editando}
          categorias={categorias}
          outros={produtos}
          comIfood={comIfood}
          com99={com99}
          comTotem={comTotem}
          comTv={comTv}
          podeMudarPreco={podeMudarPreco}
          voltarPara={ID_TITULO}
          aoFechar={() => setEditando(null)}
          aoNovaCategoria={(c) => setCategorias((l) => [...l, c])}
          aoSalvar={(fechar, foiAoIfood, foiA99, totem) => {
            if (foiAoIfood) marcarEnviado(editando.id);
            if (foiA99) marcarEnviado99(editando.id);
            // TT-10: o que o totem segue foi gravado — publica agora; a coluna e a faixa dizem o resultado.
            if (totem) void publicarNoTotem([editando.id]);
            if (fechar) setEditando(null);
            void carregar();
          }}
          fotosDosApps={fotosDoProduto(fotos, editando.id)}
          aoUsarFotoDoApp={async (canal) => {
            try {
              const r = await api.conferenciaUsarFoto(editando.id, canal);
              toast.success(r.frase);
              return r.url;
            } catch (e) {
              toast.error(e instanceof Error ? e.message : 'Não foi possível trazer a foto do app.');
              return null;
            }
          }}
          aoMandarFotoIfood={async (imagem?: string) => {
            try {
              const r = await api.conferenciaFotoIfood(editando.id, imagem);
              toast.success(r.frase);
            } catch (e) {
              toast.error(e instanceof Error ? e.message : 'Não foi possível mandar a foto ao iFood.');
            }
          }}
          aoMandarFoto99={async () => {
            try {
              const r = await api.conferenciaFoto99(editando.id);
              toast.success(r.frase);
              marcarEnviado99(editando.id);
            } catch (e) {
              toast.error(e instanceof Error ? e.message : 'Não foi possível mandar a foto à 99.');
            }
          }}
        />
      )}
      {calc && taxas && (() => {
        const p = produtos.find((x) => x.id === calc.produtoId);
        if (!p) return null;
        return (
          <CalculadoraPreco
            item={itemDaCalculadora(p, calc.canal)}
            canal={calc.canal}
            dados={taxas}
            podeUsar={podeMudarPreco}
            aoFechar={() => setCalc(null)}
            aoAbrirTaxas={() => setAbrirTaxasGaveta(true)}
            aoUsar={async (valor) => {
              try {
                await salvarPreco(p, calc.canal, valor.toFixed(2));
                setCalc(null);
                setVersaoConf((v) => v + 1);
              } catch (e) {
                toast.error(e instanceof Error ? e.message : 'Não foi possível salvar o preço.');
              }
            }}
          />
        );
      })()}
      {abrirTaxasGaveta && taxas && (
        <TaxasEMargem
          dados={taxas}
          canais={[...(comIfood ? (['ifood'] as const) : []), ...(com99 ? (['99food'] as const) : [])]}
          aoFechar={() => setAbrirTaxasGaveta(false)}
          aoSalvar={(r) => {
            setTaxas(r);
            setAbrirTaxasGaveta(false);
            setVersaoDasTaxas((v) => v + 1);
          }}
        />
      )}
    </Shell>
  );
}
