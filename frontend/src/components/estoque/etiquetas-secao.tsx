'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, PackageOpen, Plus, Recycle } from 'lucide-react';
import { api, getCategoria, getColaboradorDaSessao, getUnidadeAtual, podePerm } from '@/lib/api';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { avisoDaGeracao } from '@/lib/etiqueta-gerada';
import {
  FILTROS_DAS_ETIQUETAS, TIPO_DA_LEITURA, avisoDaLeitura, estadoDaLista, estadoDasFontes, fabricacaoInicial, guardarTentativa, juntarPagina,
  paginaDasEtiquetas, sessaoDoNavegador, tentativaGuardada, type ContagensDasEtiquetas, type PaginaDeEtiquetas,
} from '@/lib/leitura-da-etiqueta';
import { dataParaEnviar } from '@/lib/dia-da-gaveta';
import { chaveDaIntencao, donoDaIntencao, liberarIntencao, respostaDecidiu } from '@/lib/intencao-pendente';
import { diasDesdeAFabricacao } from '@/lib/prazo-da-etiqueta';
import { ErroDeLeitura } from '@/components/relatorios/pecas';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SkeletonList } from '@/components/ui/skeleton';
import { AvisoDoPrazo, FaixaDoPrazo, podeVerPrazos, usePrazosDaEtiqueta, type LeituraDosPrazos } from './prazo-da-etiqueta';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import {
  FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio,
  dataBr, semAcento, texto2, type Situacao,
} from '@/components/ui/lista';

/* eslint-disable @typescript-eslint/no-explicit-any */
const selectCls = 'flex h-11 w-full rounded-md border border-input bg-card px-3 text-sm';
const CAMPO_LABEL: Record<string, string> = {
  loja: 'Nome da loja', produto: 'Produto', unidade: 'Unidade', fabricacao: 'Fabricação',
  compra: 'Data da compra', status: 'Status (fechado/uso)', validade: 'Validade', responsavel: 'Responsável',
};
// `fuso` e `hoje` (EST-R1-09, rodada 4): o fuso cadastrado da loja e o dia de hoje nela — a gaveta abre com a data da LOJA.
type Fontes = { produtos: any[]; fichas: any[]; itens: any[]; lotes: any[]; fuso?: string | null; hoje?: string };
const SEM_FONTES: Fontes = { produtos: [], fichas: [], itens: [], lotes: [] };
// Quantas etiquetas cada leitura traz (EST-R4-06): a busca, a situação e a página são do SERVIDOR; "Mostrar mais" traz as seguintes.
const POR_VEZ = 200;
type PaginaVista = Omit<PaginaDeEtiquetas, 'etiquetas'>;

// Só a etiqueta VIVA (fechada ou em uso) entra na lista e oferece "usei"/"perda". As já
// baixadas e as que viraram perda saem — antes a vencida aparecia de novo e o botão estava lá
// para gerar a segunda perda. O servidor já manda só as vivas, na ordem da validade; o filtro
// e a ordem daqui valem para o servidor de loja de versão anterior, que ignora o pedido.
const viva = (e: any) => e.status === 'fechado' || e.status === 'em_uso';
/** A gaveta "Gerar etiqueta" no helper da intenção pendente (EST-R2-11, rodada 5). */
const TIPO_DA_GERACAO = 'etiquetas-gerar';
const SITUACOES: Situacao<any>[] = [
  { rotulo: 'Vencidas', filtro: (e) => !!e.vencida, tom: 'critico' },
  { rotulo: 'Vencem até amanhã', filtro: (e) => !e.vencida && Number(e.diasRestantes) <= 1, tom: 'aviso' },
  { rotulo: 'Em uso', filtro: (e) => e.status === 'em_uso' },
  { rotulo: 'Fechadas', filtro: (e) => e.status === 'fechado' },
];
const ID_TITULO = 'etiquetas-titulo';
function prazo(e: any): string {
  const d = Number(e.diasRestantes);
  if (e.vencida || d < 0) return d < 0 ? `venceu há ${-d} dia(s)` : 'vencida';
  return d === 0 ? 'vence hoje' : `${d} dia(s)`;
}

// Aba Etiquetas de validade: as etiquetas vivas numa lista só (vencidas, as que vencem até
// amanhã, em uso e fechadas), o campo do leitor, e as ações na linha — abrir, baixar e perda.
// Gerar etiqueta abre na gaveta. O desenho da etiqueta fica em "Modelo".
// `gerarPara` = fonte já escolhida por outra aba ("lote:<id>", vinda de Validades).
export function EtiquetasSecao({
  gerarPara,
  aoAbrirGerar,
  aoMudarEstoque,
}: {
  gerarPara?: string | null;
  /** Avisa que a fonte pedida já foi usada (a aba que pediu pode esquecer). */
  aoAbrirGerar?: () => void;
  aoMudarEstoque?: () => void;
}) {
  const [aba, setAba] = useState<'lista' | 'modelo'>('lista');
  const [fontes, setFontes] = useState<Fontes>(SEM_FONTES);
  const [lista, setLista] = useState<any[] | null>(null);
  const [template, setTemplate] = useState<any>(null);
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const [codigo, setCodigo] = useState('');
  const [gerar, setGerar] = useState<{ fonte: string } | null>(null);
  const [perda, setPerda] = useState<any>(null);
  // A LISTA INTEIRA (EST-R4-06 da auditoria do Estoque, rodada 4): a lista parava nas 1.000 que vencem primeiro, o total era o
  // tamanho dela e a busca (no navegador) não achava a 1.001ª. Agora a busca, a situação e a página vão ao SERVIDOR, que devolve o
  // total, as contagens de cada situação e onde a próxima página começa. `pagina` null = servidor antigo (a lista de sempre).
  const [pagina, setPagina] = useState<PaginaVista | null>(null);
  const [buscaFirme, setBuscaFirme] = useState('');
  const [lendoMais, setLendoMais] = useState(false);
  const leitura = useRef(0); // só a leitura mais nova vale (V64)
  const carregadas = useRef(0);
  useEffect(() => {
    const t = setTimeout(() => setBuscaFirme(busca.trim()), 300);
    return () => clearTimeout(t);
  }, [busca]);
  const filtroDaSituacao = sit >= 0 ? FILTROS_DAS_ETIQUETAS[sit] : undefined;

  // A FALHA AO LER A LISTA (EST-R5-05 da auditoria do Estoque, rodada 5): o `catch` virava lista vazia e a tela dizia "Nenhuma
  // etiqueta viva" com 37 no banco. O erro agora fica à parte: sem lista confirmada, a tela diz que não leu; com ela, conserva o
  // que tinha e oferece "Tentar de novo" (`estadoDaLista`).
  const [erroLista, setErroLista] = useState<string | null>(null);
  // As FONTES da gaveta (EST-R1-47): `fontesLidas` = alguma leitura deu certo; `erroFontes` = a última falhou (`estadoDasFontes`).
  const [fontesLidas, setFontesLidas] = useState(false);
  const [erroFontes, setErroFontes] = useState<string | null>(null);

  // `manter` = depois de uma ação (abrir, baixar, perda): relê o que já estava na tela; mudar a busca ou a situação recomeça.
  const reload = useCallback(async (manter = true) => {
    const n = ++leitura.current;
    const limite = manter ? Math.min(500, Math.max(POR_VEZ, carregadas.current)) : POR_VEZ;
    const [f, lida, t] = await Promise.all([
      // A FALHA AO LER AS FONTES (EST-R1-47): o `catch` virava "nenhuma fonte" e a gaveta tirava o "Gerar". O erro fica à parte.
      api.etiquetaFontes().then(
        (r) => ({ ok: true as const, r }),
        (err: any) => ({ ok: false as const, erro: String(err?.message || 'sem resposta do servidor') }),
      ),
      api.etiquetasValidade(true, { busca: buscaFirme || undefined, filtro: filtroDaSituacao, limite }).then(
        (r) => ({ ok: true as const, r }),
        (err: any) => ({ ok: false as const, erro: String(err?.message || 'sem resposta do servidor') }),
      ),
      api.etiquetaTemplate().catch(() => null),
    ]);
    if (n !== leitura.current) return; // outra busca ou situação já pediu uma leitura mais nova
    if (f.ok) {
      setFontes(((f.r as any) ?? SEM_FONTES) as Fontes);
      setFontesLidas(true);
      setErroFontes(null);
    } else {
      setErroFontes(f.erro); // as fontes da última leitura boa ficam: "não li" ≠ "nenhuma fonte"
    }
    setTemplate((atual: any) => t ?? atual);
    if (!lida.ok) {
      setErroLista(lida.erro); // a lista que estava na tela fica (ou nenhuma, na 1ª leitura): "não li" ≠ "vazio"
      return;
    }
    setErroLista(null);
    const l = lida.r;
    const p = paginaDasEtiquetas(l);
    if (p) {
      setLista(p.etiquetas as any[]);
      setPagina({ total: p.total, filtrados: p.filtrados, contagens: p.contagens, proximo: p.proximo });
      carregadas.current = p.etiquetas.length;
    } else {
      setLista(Array.isArray(l) ? l : []);
      setPagina(null);
    }
  }, [buscaFirme, filtroDaSituacao]);
  const [tentando, setTentando] = useState(false);
  async function tentarDeNovo() {
    if (tentando) return;
    setTentando(true);
    try {
      await reload();
    } finally {
      setTentando(false);
    }
  }
  useEffect(() => { reload(false); }, [reload]);
  async function verMais() {
    if (!pagina?.proximo || lendoMais) return;
    const n = leitura.current;
    setLendoMais(true);
    try {
      const r = paginaDasEtiquetas(await api.etiquetasValidade(true, { busca: buscaFirme || undefined, filtro: filtroDaSituacao, limite: POR_VEZ, apos: pagina.proximo }));
      if (!r || n !== leitura.current) return; // a lista foi relida no meio: esta página não emenda na nova
      const juntas = juntarPagina((lista ?? []) as { id: string }[], r.etiquetas as { id: string }[]);
      carregadas.current = juntas.length;
      setLista(juntas);
      setPagina({ total: r.total, filtrados: r.filtrados, contagens: r.contagens, proximo: r.proximo });
    } catch (err: any) {
      toast.error(err?.message || 'Não consegui ler mais etiquetas. Tente de novo.');
    } finally {
      setLendoMais(false);
    }
  }
  // Outra aba pediu "gerar etiqueta deste lote": abre a gaveta já com ele escolhido.
  useEffect(() => {
    if (!gerarPara || lista === null) return;
    setAba('lista');
    setGerar({ fonte: gerarPara });
    aoAbrirGerar?.();
  }, [gerarPara, lista, aoAbrirGerar]);

  // A validade encurtou e a etiqueta foi trocada, mas não há impressora cadastrada para a via nova (IMP-R1-16).
  const avisarSemVia = () =>
    toast.error('Aberta — a validade encurtou, mas não há impressora de etiqueta cadastrada: a nova via não saiu. Cadastre uma em Configurações › Equipamentos.');

  // A tentativa de leitura (EST-R3-04): o reenvio do mesmo código depois de a resposta se perder leva a mesma chave e o servidor
  // devolve o que a 1ª leitura fez — antes o 2º envio baixava o pote que o 1º tinha aberto. A tentativa SEM RESPOSTA fica na
  // sessão desta aba, presa a quem lê e à loja, e sobrevive ao recarregar (rodada 4). UMA POR CÓDIGO (rodada 5): com duas leituras
  // em voo, a resposta de A apagava a tentativa de B — agora só a resposta DE CADA leitura libera a dela.
  const dono = donoDaIntencao(getColaboradorDaSessao(), getUnidadeAtual());
  useEffect(() => {
    // A tentativa que a versão anterior desta tela guardou (uma só): passa para a lista por código, com a MESMA chave.
    const armazem = sessaoDoNavegador();
    const antiga = tentativaGuardada(armazem, dono);
    if (!antiga) return;
    chaveDaIntencao(armazem, TIPO_DA_LEITURA, dono, { codigo: antiga.codigo }, () => antiga.chave);
    guardarTentativa(armazem, dono, null);
  }, [dono]);
  async function ler(e: React.FormEvent) {
    e.preventDefault();
    const lido = codigo.trim();
    if (!lido) return;
    const armazem = sessaoDoNavegador();
    // A chave da tentativa DESTE código, guardada ANTES do envio (a resposta pode não voltar).
    const chave = chaveDaIntencao(armazem, TIPO_DA_LEITURA, dono, { codigo: lido }, uuid);
    try {
      const r: any = await api.lerEtiqueta(lido, chave);
      liberarIntencao(armazem, TIPO_DA_LEITURA, chave); // a resposta DESTA leitura chegou: a próxima deste código é outra
      // O aviso pelo que o servidor FEZ (EST-R5-04): "baixada" só com a baixa; a via substituída diz qual vale.
      const aviso = avisoDaLeitura(r);
      if (aviso.tipo === 'erro') toast.error(aviso.texto);
      else if (aviso.tipo === 'info') toast.info(aviso.texto, 10000);
      else toast.success(aviso.texto);
      setCodigo((atual) => (atual.trim() === lido ? '' : atual));
      reload();
    } catch (err: any) {
      if (respostaDecidiu(err)) liberarIntencao(armazem, TIPO_DA_LEITURA, chave); // recusada: nada mudou
      toast.error(err?.message || 'Código não encontrado.');
    }
  }
  async function abrir(e: any) {
    try {
      const r: any = await api.abrirEtiqueta(e.id);
      // A mensagem segue o que o servidor fez (IMP-R1-16): a via nova entra junto com a troca da etiqueta, ou a troca não
      // acontece (o erro vem com o motivo); sem impressora cadastrada, a via não sai e a tela diz isso.
      if (r?.reimpresso && r?.impressa === false) avisarSemVia();
      else toast.success(r?.reimpresso ? 'Aberta — nova via impressa (validade encurtou).' : 'Aberta (em uso).');
      reload();
    } catch (err: any) {
      toast.error(err?.message || 'Falha ao abrir.');
    }
  }
  async function baixar(e: any) {
    try {
      await api.finalizarEtiqueta(e.id);
      toast.success('Baixada (usada).');
      await reload();
      document.getElementById(ID_TITULO)?.focus(); // a linha (e o botão clicado) saiu da lista
    } catch (err: any) {
      toast.error(err?.message || 'Falha na operação.');
    }
  }

  // Com o servidor novo a lista já vem buscada, filtrada e na ordem (validade e id); o servidor antigo manda a lista de sempre e a
  // tela busca, filtra e conta aqui, como antes.
  const doServidor = pagina !== null;
  const vivas = doServidor ? (lista ?? []) : (lista ?? []).filter(viva).sort((a, b) => String(a.validade).localeCompare(String(b.validade)));
  const b = semAcento(busca);
  const base = doServidor ? vivas : vivas.filter((e) => !b || semAcento(`${e.descricao} ${e.codigo}`).includes(b));
  const linhas = doServidor || sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const totalVivas = pagina ? pagina.total : vivas.length;
  const situacaoDaLista = estadoDaLista(lista, totalVivas, erroLista); // EST-R5-05: "não li" ≠ "vazio"
  const filtrando = !!(busca.trim() || sit >= 0);
  const limpar = () => { setBusca(''); setSit(-1); };
  // O servidor é quem autoriza; aqui só não se oferece o que ele recusaria. Gerar é da gestão
  // com "editar estoque"; ler, abrir, baixar e perda são do ponto de baixa (permissão "desperdício").
  const podeGerar = ['presidente', 'gerente', 'supervisao', 'suporte'].includes(getCategoria() ?? '') && podePerm('estoque', 'editar');
  const podeBaixar = podePerm('desperdicio');
  // O prazo do cadastro contra o máximo do estado da loja (SA-7): lê à parte, e a falha dele não atrapalha a lista nem o "Gerar".
  const prazos = usePrazosDaEtiqueta(podeVerPrazos());
  const ficha = (ligada: boolean) =>
    `min-h-10 whitespace-nowrap rounded-md border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
      ligada ? 'border-foreground bg-foreground text-background' : `border-input bg-card ${texto2} hover:text-foreground`
    }`;

  return (
    <section className="space-y-3" aria-labelledby={ID_TITULO}>
      <TituloLista id={ID_TITULO} titulo="Etiquetas de validade" total={totalVivas} mostrando={aba === 'lista' ? (pagina ? pagina.filtrados : linhas.length) : totalVivas}
        um="etiqueta viva" varios="etiquetas vivas" extra="as baixadas saem da lista">
        <div className="flex gap-1" role="group" aria-label="O que ver">
          <button type="button" aria-pressed={aba === 'lista'} className={ficha(aba === 'lista')} onClick={() => setAba('lista')}>Etiquetas</button>
          <button type="button" aria-pressed={aba === 'modelo'} className={ficha(aba === 'modelo')} onClick={() => setAba('modelo')}>Modelo</button>
        </div>
        {aba === 'lista' && podeGerar && (
          <Button type="button" onClick={() => setGerar({ fonte: '' })}><Plus className="h-4 w-4" aria-hidden="true" /> Gerar etiqueta</Button>
        )}
      </TituloLista>

      {aba === 'modelo' && (template ? <TemplateEditor template={template} onSaved={reload} /> : <SkeletonList rows={3} />)}

      {aba === 'lista' && situacaoDaLista.estado === 'carregando' && <SkeletonList rows={4} />}
      {aba === 'lista' && situacaoDaLista.estado === 'nao_li' && (
        <ErroDeLeitura oQue="as etiquetas" motivo={`${erroLista} Nada foi apagado — confira a conexão e tente de novo.`} aoTentar={tentarDeNovo} ocupado={tentando} />
      )}
      {aba === 'lista' && lista !== null && (
        <>
          {situacaoDaLista.desatualizada && (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">Não consegui atualizar a lista ({erroLista}) — mostrando a última leitura.</span>
              <Button type="button" variant="outline" size="sm" onClick={tentarDeNovo} disabled={tentando}>{tentando ? 'Tentando…' : 'Tentar de novo'}</Button>
            </div>
          )}
          <FaixaDoPrazo leitura={prazos} voltarPara={ID_TITULO} />
          {podeBaixar && (
            <Card className="p-3">
              <form onSubmit={ler} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
                <div className="space-y-1">
                  <Label htmlFor="etiquetas-leitor">Ler o código da etiqueta (abre ou baixa)</Label>
                  <Input id="etiquetas-leitor" value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="Aponte o leitor ou digite o código" inputMode="numeric" autoComplete="off" />
                </div>
                <Button type="submit" variant="outline">Ler</Button>
              </form>
            </Card>
          )}
          {pagina ? (
            <SituacoesDoServidor contagens={pagina.contagens} valor={sit} aoMudar={setSit} />
          ) : (
            <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />
          )}
          <Filtros>
            <FiltroBusca id="etiquetas-busca" valor={busca} aoMudar={setBusca} placeholder="Produto ou código da etiqueta" />
          </Filtros>

          {totalVivas === 0 ? (
            situacaoDaLista.orientarGerar ? (
              <Vazio>Nenhuma etiqueta viva. Gere a etiqueta de um produto, de uma ficha ou de um lote recebido.</Vazio>
            ) : (
              <Vazio>Nenhuma etiqueta viva na última leitura que deu certo.</Vazio>
            )
          ) : linhas.length === 0 ? (
            <Vazio aoLimpar={limpar} />
          ) : (
            <ListaDados
              legenda="Etiquetas de validade vivas"
              linhas={linhas}
              chave={(e) => e.id}
              nome={(e) => e.descricao}
              colunas={[
                { titulo: 'Produto', celula: (e) => <NomeComApoio nome={e.descricao} apoio={<span className="font-mono">#{e.codigo}</span>} /> },
                { titulo: 'Validade', celula: (e) => <><span className="font-mono">{dataBr(e.validade)}</span><span className={`block text-xs ${texto2}`}>{prazo(e)}</span></> },
                { titulo: 'Situação', celula: (e) => (e.vencida ? <Selo tom="critico">vencida</Selo> : e.status === 'em_uso' ? <Selo tom="aviso">em uso</Selo> : <Selo tom="info">fechada</Selo>) },
              ]}
              acoes={(e) =>
                !podeBaixar
                  ? []
                  : [
                      // E2 — escolher: Abrir (depois baixar) ou Baixar direto (usou já).
                      ...(e.status === 'fechado' ? [{ rotulo: 'Abrir', icone: PackageOpen, aoClicar: abrir }] : []),
                      { rotulo: 'Baixar (usei)', icone: Check, aoClicar: baixar },
                      ...(e.vencida ? [{ rotulo: 'Perda', icone: Recycle, aoClicar: setPerda, tom: 'perigo' as const }] : []),
                    ]
              }
            />
          )}
          {pagina?.proximo && linhas.length > 0 && (
            <div className={`flex flex-wrap items-center gap-3 text-sm ${texto2}`}>
              <span>Mostrando {linhas.length} de {pagina.filtrados}</span>
              <Button type="button" variant="outline" onClick={verMais} disabled={lendoMais}>
                {lendoMais ? 'Lendo…' : `Mostrar mais ${Math.min(POR_VEZ, Math.max(1, pagina.filtrados - linhas.length))}`}
              </Button>
            </div>
          )}
          {filtrando && linhas.length > 0 && (
            <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
          )}
        </>
      )}

      {gerar && (
        <GerarEtiqueta fontes={fontes} fontesLidas={fontesLidas} erroFontes={erroFontes} aoTentarFontes={tentarDeNovo} tentando={tentando}
          prazos={prazos} fonteInicial={gerar.fonte} aoFechar={() => setGerar(null)} aoGerar={() => { setGerar(null); reload(); }} />
      )}
      {perda && (
        <PerdaDialogo etiqueta={perda} aoFechar={() => setPerda(null)}
          aoRegistrar={async () => {
            setPerda(null);
            await reload();
            document.getElementById(ID_TITULO)?.focus(); // a etiqueta vencida saiu da lista
            aoMudarEstoque?.();
          }} />
      )}
    </section>
  );
}

// ── situações contadas pelo SERVIDOR (EST-R4-06) ────────────────────────────────────────────
// As mesmas fichas de `Situacoes` (o mesmo desenho), com a contagem da lista inteira que o servidor devolve — a tela tem só uma
// página, então contar as linhas dela daria o número errado.
function SituacoesDoServidor({ contagens, valor, aoMudar }: { contagens: ContagensDasEtiquetas; valor: number; aoMudar: (i: number) => void }) {
  const ficha = (ligada: boolean) =>
    `inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-md border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
      ligada ? 'border-foreground bg-foreground text-background' : `border-input bg-card ${texto2} hover:border-secondary-foreground hover:text-foreground`
    }`;
  const conta = (ligada: boolean, tom?: 'aviso' | 'critico') =>
    `rounded-full px-2 py-px font-mono text-xs ${
      ligada ? 'bg-background/20 text-background' : tom === 'critico' ? 'bg-destructive/15 text-foreground' : tom === 'aviso' ? 'bg-warn/15 text-foreground' : 'bg-secondary text-foreground'
    }`;
  const n = [contagens.vencidas, contagens.vencemAteAmanha, contagens.emUso, contagens.fechadas];
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Situação">
      <button type="button" aria-pressed={valor < 0} className={ficha(valor < 0)} onClick={() => aoMudar(-1)}>
        Todas <span className={conta(valor < 0)}>{contagens.todas}</span>
      </button>
      {SITUACOES.map((o, i) => (
        <button key={o.rotulo} type="button" aria-pressed={valor === i} className={ficha(valor === i)} onClick={() => aoMudar(valor === i ? -1 : i)}>
          {o.rotulo} <span className={conta(valor === i, o.tom)}>{Number(n[i]) || 0}</span>
        </button>
      ))}
    </div>
  );
}

// ── gerar etiqueta (gaveta) ─────────────────────────────────────────────────────────────────
function GerarEtiqueta({
  fontes, fontesLidas, erroFontes, aoTentarFontes, tentando, prazos, fonteInicial, aoFechar, aoGerar,
}: {
  fontes: Fontes;
  fontesLidas: boolean;
  erroFontes: string | null;
  aoTentarFontes: () => void;
  tentando: boolean;
  /** O prazo de cada cadastro ao lado do máximo do estado (SA-7). Avisa; quem decide imprimir é a pessoa. */
  prazos: LeituraDosPrazos;
  fonteInicial: string;
  aoFechar: () => void;
  aoGerar: () => void;
}) {
  const formId = useId();
  const chaves = useMemo(
    () => [
      ...(fontes.produtos ?? []).map((x: any) => `produto:${x.id}`),
      ...(fontes.fichas ?? []).map((x: any) => `ficha:${x.id}`),
      ...(fontes.itens ?? []).map((x: any) => `item:${x.id}`),
      ...(fontes.lotes ?? []).map((x: any) => `lote:${x.id}`),
    ],
    [fontes],
  );
  // A fonte pedida por outra aba só vale se existir aqui (lote sem validade não é fonte).
  const [fonteKey, setFonteKey] = useState(() => (chaves.includes(fonteInicial) ? fonteInicial : ''));
  const [tipoUso, setTipoUso] = useState<'novo' | 'usado'>('novo');
  const [quantidade, setQuantidade] = useState('1');
  // A data inicial é o dia DA LOJA que o servidor devolveu com as fontes (EST-R1-55, 2º PDF da rodada 1): o relógio do aparelho
  // adiantado 20 s às 23h59min50s abria com o dia seguinte e o MANDAVA — a etiqueta vencia um dia depois. Sem o `hoje` (servidor
  // antigo), o dia no fuso da loja (EST-R1-09, rodada 4). A gaveta só MANDA a data que a pessoa escolheu (`dataParaEnviar`).
  const [fabricacao, setFabricacao] = useState(() => fabricacaoInicial(fontes));
  // As fontes que chegam DEPOIS de a gaveta abrir (a 1ª leitura ainda em voo, ou o "Tentar de novo" depois da falha — EST-R1-47):
  // a fonte pedida pela aba Validades e a data da loja passam a valer, sem desfazer o que a pessoa já escolheu ou digitou.
  const inicialAplicada = useRef(chaves.includes(fonteInicial));
  const fabricacaoTocada = useRef(false);
  useEffect(() => {
    if (!inicialAplicada.current && chaves.includes(fonteInicial)) {
      inicialAplicada.current = true;
      setFonteKey((atual) => atual || fonteInicial);
    }
  }, [chaves, fonteInicial]);
  useEffect(() => {
    if (!fabricacaoTocada.current) setFabricacao(fabricacaoInicial({ hoje: fontes.hoje, fuso: fontes.fuso }));
  }, [fontes.hoje, fontes.fuso]);
  // As fontes da página podem ter horas (a aba aberta desde a véspera): a gaveta relê ao abrir — o dia do servidor e as fontes
  // vivas de agora (EST-R1-55 e EST-R1-56). Até a resposta, fica a última leitura boa.
  useEffect(() => {
    aoTentarFontes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const situacaoDasFontes = estadoDasFontes(fontesLidas, chaves.length, erroFontes); // EST-R1-47: "não li" ≠ "nenhuma fonte"
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState('');
  // A fonte escolhida que SAIU da lista relida (EST-R1-56 — excluída, desativada ou esgotada noutro terminal): o seletor volta a
  // "— escolha —" com o aviso, em vez de manter um id que a lista já não mostra e o servidor recusa.
  useEffect(() => {
    if (!fontesLidas || !fonteKey || chaves.includes(fonteKey)) return;
    setFonteKey('');
    setErro((atual) => atual || 'A fonte escolhida saiu da lista (excluída, desativada ou esgotada). Escolha de novo.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaves, fontesLidas]);
  // A intenção desta gaveta (EST-R2-11): o "Gerar" repetido depois de um erro leva a MESMA chave — se a 1ª vez chegou a
  // gravar, o servidor devolve o conjunto já gerado em vez de criar e imprimir outro. A gaveta fecha ao gerar.
  // A intenção SEM RESPOSTA sobrevive ao RECARREGAR (EST-R2-11, rodada 5): fica na sessão da aba (`intencao-pendente.ts`), presa à
  // pessoa e à loja — antes, recarregar e gerar de novo mandava outra chave e saía um 2º lote de etiquetas. O servidor compara o
  // conteúdo (409 `ETIQUETAS_JA_GERADAS` com o gravado), então a pendente vale para qualquer conteúdo. Só a resposta a libera.
  const dono = donoDaIntencao(getColaboradorDaSessao(), getUnidadeAtual());

  async function gerar(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!fonteKey) { setErro('Escolha o produto, a ficha, o insumo ou o lote.'); return; }
    const [tipo, id] = fonteKey.split(':');
    setErro('');
    setBusy(true);
    const corpo = {
      produtoId: tipo === 'produto' ? id : undefined,
      fichaId: tipo === 'ficha' ? id : undefined,
      itemId: tipo === 'item' ? id : undefined,
      loteId: tipo === 'lote' ? id : undefined,
      tipoUso,
      quantidade: Number(quantidade) || 1,
      // Só a data que a pessoa ESCOLHEU (EST-R1-55); sem escolha, o servidor grava o dia da loja na hora de gravar.
      fabricacao: dataParaEnviar(fabricacao, fabricacaoTocada.current),
    };
    const armazem = sessaoDoNavegador();
    const chave = chaveDaIntencao(armazem, TIPO_DA_GERACAO, dono, corpo, uuid, { qualquerConteudo: true }); // ANTES do envio
    try {
      const r: any = await api.criarEtiqueta({ ...corpo, chave });
      liberarIntencao(armazem, TIPO_DA_GERACAO, chave);
      const aviso = avisoDaGeracao(r);
      if (aviso.tipo === 'sucesso') toast.success(aviso.texto);
      else toast.info(aviso.texto, 8000);
      aoGerar();
    } catch (err: any) {
      if (respostaDecidiu(err)) liberarIntencao(armazem, TIPO_DA_GERACAO, chave); // recusada ou 409 com o gravado
      setErro(err?.message || 'Falha ao gerar etiqueta.');
      setBusy(false);
      // A fonte saiu depois que a lista foi lida (EST-R1-56: excluída, desativada, esgotada): relê as fontes — a escolhida some.
      if (err?.code === 'FONTE_INDISPONIVEL') aoTentarFontes();
    }
  }
  // O formulário só com fontes de uma leitura que deu certo; sem elas, "Fechar" (e o erro com "Tentar de novo", ou "nenhuma fonte").
  const semFontes = situacaoDasFontes.estado !== 'com_fontes';
  const opcao = (ligada: boolean) =>
    `min-h-11 border-r border-input text-sm font-semibold last:border-r-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
      ligada ? 'bg-foreground text-background' : 'bg-card text-foreground hover:bg-secondary'
    }`;

  return (
    <Gaveta
      titulo="Gerar etiqueta de validade"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>{semFontes ? 'Fechar' : 'Cancelar'}</Button>
          {/* Com a troca do prazo a caminho, espera a resposta: a etiqueta sai com o prazo que a pessoa acabou de escolher. */}
          {!semFontes && <Button type="submit" form={formId} disabled={busy || prazos.mudando}>{busy ? 'Gerando…' : prazos.mudando ? 'Mudando o prazo…' : 'Gerar e imprimir'}</Button>}
        </>
      }
    >
      {situacaoDasFontes.desatualizada && (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-2 rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm">
          <span className="min-w-0 flex-1">Não consegui atualizar as fontes ({erroFontes}) — mostrando a última leitura.</span>
          <Button type="button" variant="outline" size="sm" onClick={aoTentarFontes} disabled={tentando}>{tentando ? 'Tentando…' : 'Tentar de novo'}</Button>
        </div>
      )}
      {situacaoDasFontes.estado === 'carregando' ? (
        <SkeletonList rows={3} />
      ) : situacaoDasFontes.estado === 'nao_li' ? (
        <ErroDeLeitura oQue="as fontes de validade" motivo={`${erroFontes} Nada mudou — confira a conexão e tente de novo.`} aoTentar={aoTentarFontes} ocupado={tentando} />
      ) : semFontes ? (
        situacaoDasFontes.orientarCadastro ? (
          <p className={`text-sm ${texto2}`}>
            Nenhuma fonte com validade. Ative “Controla validade” num produto, informe a validade numa ficha, cadastre a validade num insumo — ou confira uma compra, que cada lote recebido vira uma fonte aqui.
          </p>
        ) : (
          <p className={`text-sm ${texto2}`}>Nenhuma fonte com validade na última leitura que deu certo.</p>
        )
      ) : (
        <form id={formId} onSubmit={gerar} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="etq-fonte">Produto / ficha / lote</Label>
            <select id="etq-fonte" data-foco-inicial className={selectCls} value={fonteKey} onChange={(e) => setFonteKey(e.target.value)} required>
              <option value="">— escolha —</option>
              <optgroup label="Produtos">
                {(fontes.produtos ?? []).map((p: any) => <option key={p.id} value={`produto:${p.id}`}>{p.nome}</option>)}
              </optgroup>
              <optgroup label="Fichas técnicas">
                {(fontes.fichas ?? []).map((f: any) => <option key={f.id} value={`ficha:${f.id}`}>{f.nome}</option>)}
              </optgroup>
              <optgroup label="Insumos">
                {(fontes.itens ?? []).map((i: any) => <option key={i.id} value={`item:${i.id}`}>{i.nome}</option>)}
              </optgroup>
              {/* Lote da compra conferida: a validade é a DAQUELA entrega, não uma data fixa do
                  cadastro — e a etiqueta guarda o vínculo, então um recall alcança até o que já
                  foi aberto. */}
              <optgroup label="Lotes recebidos">
                {(fontes.lotes ?? []).map((l: any) => (
                  <option key={l.id} value={`lote:${l.id}`}>
                    {l.nome}{l.codigo ? ` · lote ${l.codigo}` : ''} · vence {String(l.validade).slice(0, 10).split('-').reverse().join('/')}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          <div>
            <span className="mb-1 block text-sm font-medium">Produto novo ou usado?</span>
            <div className="grid grid-cols-2 overflow-hidden rounded-md border border-input" role="group" aria-label="Produto novo ou usado">
              <button type="button" aria-pressed={tipoUso === 'novo'} className={opcao(tipoUso === 'novo')} onClick={() => setTipoUso('novo')}>Novo (fechado)</button>
              <button type="button" aria-pressed={tipoUso === 'usado'} className={opcao(tipoUso === 'usado')} onClick={() => setTipoUso('usado')}>Usado (aberto)</button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="etq-qtd">Quantidade de etiquetas</Label>
              <Input id="etq-qtd" type="number" min={1} max={50} inputMode="numeric" value={quantidade} onChange={(e) => setQuantidade(e.target.value)} />
            </div>
            {/* A fabricação nos DOIS modos (EST-R1-54, auditoria do Estoque, 2º PDF da rodada 1 — o "Manipulado em" do mockup): no
                "Usado" o campo saía da tela e a data continuava no envio; agora ela aparece, sai impressa e limita a validade aberta. */}
            <div className="space-y-1.5">
              <Label htmlFor="etq-fab">Data de fabricação</Label>
              <Input id="etq-fab" type="date" value={fabricacao} aria-describedby={tipoUso === 'usado' ? 'etq-fab-ajuda' : undefined}
                onChange={(e) => { fabricacaoTocada.current = true; setFabricacao(e.target.value); }} />
            </div>
          </div>
          {tipoUso === 'usado' && (
            <p id="etq-fab-ajuda" className={`text-xs ${texto2}`}>
              Aberto: vale a data que vencer primeiro — hoje mais os dias depois de aberto ou a validade de fechado (no produto e na ficha, contada da fabricação).
            </p>
          )}
          <AvisoDoPrazo leitura={prazos} fonteKey={fonteKey} tipoUso={tipoUso} desdeAFabricacao={diasDesdeAFabricacao(fabricacao, fontes.hoje)}
            aoMudar={() => document.getElementById('etq-fonte')?.focus()} />
          <p className={`text-xs ${texto2}`}>A validade sai da fonte escolhida e o desenho, do modelo salvo em “Modelo”.</p>
          {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium">{erro}</p>}
        </form>
      )}
    </Gaveta>
  );
}

// ── perda da etiqueta vencida (diálogo) ─────────────────────────────────────────────────────
// A etiqueta não sabe quanto representa (um pote de 500 g ou de 2 kg): quem registra a perda
// informa. Com quantidade, a perda baixa o estoque pelo mesmo caminho do desperdício manual;
// sem ela, fica só o registro — e a pessoa é avisada disso.
function PerdaDialogo({ etiqueta: e, aoFechar, aoRegistrar }: { etiqueta: any; aoFechar: () => void; aoRegistrar: () => void }) {
  const [qtd, setQtd] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);

  async function confirmar() {
    if (salvando) return;
    const q = qtd.trim() ? Number(qtd.replace(',', '.')) : undefined;
    if (q !== undefined && !(q > 0)) { setErro('Informe uma quantidade maior que zero, ou deixe em branco.'); return; }
    setErro('');
    setSalvando(true);
    try {
      const r: any = await api.perdaEtiqueta(e.id, q);
      toast.success(
        r?.baixouEstoque
          ? `Perda registrada e ${q} ${e.unidadeMedida ?? ''} baixado(s) do estoque.`
          : 'Perda registrada sem baixa de estoque (sem quantidade informada).',
      );
      aoRegistrar();
    } catch (err: any) {
      setErro(err?.message || 'Falha ao registrar a perda.');
      setSalvando(false);
    }
  }

  return (
    <Dialogo alerta titulo={`Perda: ${e.descricao}`} aoFechar={aoFechar} fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={salvando}>Cancelar</Button>
          <Button type="button" variant="destructive" onClick={confirmar} disabled={salvando}>{salvando ? 'Registrando…' : 'Registrar perda'}</Button>
        </>
      }>
      <div className="space-y-3 text-sm">
        <p>A etiqueta <span className="font-mono">#{e.codigo}</span> venceu em {dataBr(e.validade)}.</p>
        {e.itemId ? (
          <div className="space-y-1.5">
            <Label htmlFor="perda-qtd">Quanto foi perdido{e.unidadeMedida ? `, em ${e.unidadeMedida}` : ''}? (opcional)</Label>
            <Input id="perda-qtd" data-foco-inicial type="number" min={0} step="any" inputMode="decimal" value={qtd} onChange={(ev) => setQtd(ev.target.value)} placeholder="ex.: 0,5" aria-describedby="perda-qtd-ajuda" />
            <p id="perda-qtd-ajuda" className={`text-xs ${texto2}`}>Com a quantidade, a perda baixa o estoque. Sem ela, fica só o registro.</p>
          </div>
        ) : (
          <p className="rounded-md border-l-4 border-info bg-info/10 px-3 py-2">Etiqueta sem insumo vinculado: a perda fica registrada, sem baixa de estoque.</p>
        )}
        {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 font-medium">{erro}</p>}
      </div>
    </Dialogo>
  );
}

// Tamanhos comuns de etiqueta térmica (mm) — desktop Argox/Elgin/Zebra, food/RDC 216.
const TAMANHOS = ['33x22', '40x25', '50x30', '60x30', '60x40', '40x40', '80x40', '100x50'];
// Valores de exemplo p/ a prévia (espelham renderEtiqueta do backend).
const CAMPO_EXEMPLO: Record<string, string> = {
  loja: 'Minha Loja', produto: 'Tomate', unidade: 'Unid.: kg',
  fabricacao: 'Fabricacao: 11/08/2026', compra: 'Compra: 09/08/2026',
  status: 'Status: FECHADO', validade: 'VALIDADE: 13/08/2026', responsavel: 'Resp.: Rodrigo',
};

// Modelo MODERNO (mig 306): o desenho é fixo — produto, manipulação e validade sempre saem;
// a data da compra não tem lugar nele; os demais campos só ligam e desligam (sem negrito).
const MODERNO_SEMPRE = ['produto', 'fabricacao', 'validade'];
const MODERNO_FORA = ['compra'];
// Menor que isso o QR não cabe ao lado do texto: o servidor da loja imprime o clássico.
const MODERNO_MIN = { largura: 40, altura: 25 };

function TemplateEditor({ template, onSaved }: { template: any; onSaved: () => void }) {
  const [campos, setCampos] = useState<any[]>(template.campos ?? []);
  const [tamanho, setTamanho] = useState<string>(template.tamanho ?? '40x40');
  const [codigoTipo, setCodigoTipo] = useState(template.codigoTipo ?? 'code128');
  const [modelo, setModelo] = useState<'classico' | 'moderno'>(template.modelo === 'moderno' ? 'moderno' : 'classico');
  const [busy, setBusy] = useState(false);
  const moderno = modelo === 'moderno';
  // IMP-R3-08 (auditoria da Impressão, rodada 3, 30/11/2026): a etiquetadora EPL (Zebra EPL2, Argox PPLB) recebe o código em
  // barras Code128 — o QR (e o modelo moderno) sai lá como o clássico com barras. A pessoa fica sabendo AO ESCOLHER o código.
  // `null` = não deu para ler as impressoras (sem a permissão): o aviso vale para "se a loja tiver EPL".
  const [temEpl, setTemEpl] = useState<boolean | null>(false);
  useEffect(() => {
    let vivo = true;
    api
      .impressoras()
      .then((l: any) => {
        if (vivo) setTemEpl(((l as any[]) ?? []).some((e) => e?.ativo !== false && e?.linguagemEtiqueta === 'epl'));
      })
      .catch(() => {
        if (vivo) setTemEpl(null);
      });
    return () => {
      vivo = false;
    };
  }, []);
  const qrEscolhido = moderno ? codigoTipo !== 'nenhum' : codigoTipo === 'qr';

  function trocarModelo(novo: 'classico' | 'moderno') {
    setModelo(novo);
    // O moderno foi desenhado com o responsável: ao escolher o modelo ele já vem ligado
    // (dá para desligar em seguida).
    if (novo === 'moderno') {
      setCampos((prev) =>
        prev.some((c) => c.campo === 'responsavel')
          ? prev.map((c) => (c.campo === 'responsavel' ? { ...c, visivel: true } : c))
          : [...prev, { campo: 'responsavel', visivel: true, negrito: false }],
      );
    }
  }

  const isCustom = !TAMANHOS.includes(tamanho);
  const [cw, ch] = (/^\d+x\d+$/.test(tamanho) ? tamanho.split('x') : ['40', '40']).map(Number);
  const setDim = (l: number, a: number) => {
    const L = Math.max(10, Math.min(200, Math.round(l) || 40));
    const A = Math.max(10, Math.min(200, Math.round(a) || 40));
    setTamanho(`${L}x${A}`);
  };

  function toggle(i: number, key: 'visivel' | 'negrito') {
    setCampos((prev) => prev.map((c, idx) => (idx === i ? { ...c, [key]: !c[key] } : c)));
  }

  async function salvar() {
    setBusy(true);
    try {
      await api.salvarEtiquetaTemplate({ campos, tamanho, codigoTipo, modelo });
      toast.success('Modelo salvo.');
      onSaved();
    } catch (err: any) {
      toast.error(err?.message || 'Falha ao salvar.');
    } finally {
      setBusy(false);
    }
  }

  // Prévia: caixa proporcional ao tamanho (mm). s = px por mm (limita p/ caber).
  // O moderno tem letra miúda nos rótulos: a prévia dele pode ser um pouco maior (ainda cabe em 375 px).
  const s = moderno ? Math.min(4.4, 260 / Math.max(cw, ch)) : Math.min(3.4, 250 / Math.max(cw, ch));
  const visiveis = campos.filter((c) => c.visivel !== false);
  const pequenaDemais = cw < MODERNO_MIN.largura || ch < MODERNO_MIN.altura;
  const ligado = (campo: string) => campos.find((c) => c.campo === campo)?.visivel !== false && campos.some((c) => c.campo === campo);

  return (
    <Card className="p-4">
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Editor */}
        <div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="etq-modelo">Modelo</Label>
              <select
                id="etq-modelo"
                className={selectCls}
                value={modelo}
                onChange={(e) => trocarModelo(e.target.value === 'moderno' ? 'moderno' : 'classico')}
              >
                <option value="classico">Clássico — uma linha por campo</option>
                <option value="moderno">Moderno — faixa do produto e dia da validade</option>
              </select>
              {moderno && (
                <p className="text-xs text-muted-foreground" role="status">
                  {pequenaDemais
                    ? `Papel menor que ${MODERNO_MIN.largura} × ${MODERNO_MIN.altura} mm não comporta o Moderno: a etiqueta sai no Clássico.`
                    : 'O Moderno sai em etiquetadora ZPL e em bobina. Etiquetadora EPL imprime o Clássico.'}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="etiquetas-is-custom">Tamanho (mm)</Label>
              <select id="etiquetas-is-custom"
                className={selectCls}
                value={isCustom ? 'custom' : tamanho}
                onChange={(e) => { if (e.target.value !== 'custom') setTamanho(e.target.value); else if (!isCustom) setTamanho(`${cw}x${ch}`); }}
              >
                {TAMANHOS.map((t) => (<option key={t} value={t}>{t.replace('x', ' × ')}</option>))}
                <option value="custom">Personalizado…</option>
              </select>
              {isCustom && (
                <div className="flex items-center gap-1.5 pt-1">
                  <Input type="number" min={10} max={200} value={cw} onChange={(e) => setDim(Number(e.target.value), ch)} className="h-9 w-20" aria-label="Largura em mm" />
                  <span className="text-sm text-muted-foreground">×</span>
                  <Input type="number" min={10} max={200} value={ch} onChange={(e) => setDim(cw, Number(e.target.value))} className="h-9 w-20" aria-label="Altura em mm" />
                  <span className="text-xs text-muted-foreground">mm</span>
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="etq-codigo">Código</Label>
              {moderno ? (
                // No moderno as barras não cabem ao lado do texto: é QR ou nada. O tipo de
                // barras escolhido antes fica guardado para quando voltar ao clássico.
                <select
                  id="etq-codigo"
                  className={selectCls}
                  value={codigoTipo === 'nenhum' ? 'nenhum' : 'qr'}
                  onChange={(e) => setCodigoTipo(e.target.value)}
                >
                  <option value="qr">QR</option>
                  <option value="nenhum">Sem código</option>
                </select>
              ) : (
                <select id="etq-codigo" className={selectCls} value={codigoTipo} onChange={(e) => setCodigoTipo(e.target.value)}>
                  <option value="code128">Barras (Code128)</option>
                  <option value="ean13">Barras (EAN-13)</option>
                  <option value="qr">Mini-QR</option>
                  <option value="nenhum">Sem código</option>
                </select>
              )}
              {moderno && <p className="text-xs text-muted-foreground">Leitor só de barras? Use o Clássico.</p>}
              {qrEscolhido && temEpl !== false && (
                <p className="text-xs text-muted-foreground" role="note">
                  {temEpl ? 'Na etiquetadora EPL desta loja' : 'Numa etiquetadora EPL'} o QR sai como código de barras (Code128), com o
                  mesmo código{moderno ? ', e a etiqueta sai no modelo clássico' : ''}.
                </p>
              )}
            </div>
          </div>
          <p className="mt-4 mb-2 text-sm font-medium">Campos da etiqueta</p>
          <div className="space-y-1.5">
            {campos.map((c, i) => (
              <div key={c.campo} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border px-3 py-2 text-sm">
                <span>{CAMPO_LABEL[c.campo] ?? c.campo}</span>
                {moderno && MODERNO_SEMPRE.includes(c.campo) ? (
                  <span className="text-xs text-muted-foreground">sempre sai</span>
                ) : moderno && MODERNO_FORA.includes(c.campo) ? (
                  <span className="text-xs text-muted-foreground">não sai neste modelo</span>
                ) : (
                  <span className="flex gap-3 text-xs">
                    <label className="flex items-center gap-1.5">
                      <input type="checkbox" checked={c.visivel !== false} onChange={() => toggle(i, 'visivel')} className="h-4 w-4 accent-primary" />
                      visível
                    </label>
                    {!moderno && (
                      <label className="flex items-center gap-1.5">
                        <input type="checkbox" checked={!!c.negrito} onChange={() => toggle(i, 'negrito')} className="h-4 w-4 accent-primary" />
                        negrito
                      </label>
                    )}
                  </span>
                )}
              </div>
            ))}
          </div>
          <Button className="mt-4" onClick={salvar} disabled={busy}>{busy ? 'Salvando…' : 'Salvar modelo'}</Button>
        </div>

        {/* Prévia (E5) */}
        <div className="space-y-1.5" role="group" aria-labelledby="etiquetas-previa-rotulo">
          <Label id="etiquetas-previa-rotulo">Prévia — {cw} × {ch} mm</Label>
          <div className="flex justify-center rounded-lg border border-dashed border-border bg-secondary/30 p-4">
            {moderno && !pequenaDemais ? (
              <PreviaModerna
                largura={cw}
                altura={ch}
                s={s}
                comCodigo={codigoTipo !== 'nenhum'}
                loja={ligado('loja')}
                unidade={ligado('unidade')}
                status={ligado('status')}
                responsavel={ligado('responsavel')}
              />
            ) : (
            <div
              className="flex flex-col overflow-hidden bg-white text-black shadow-sm"
              style={{ width: cw * s, height: ch * s, padding: Math.max(3, 4 * (s / 3)), fontSize: Math.max(7, 3.2 * s), lineHeight: 1.15 }}
            >
              {visiveis.length === 0 && <span className="text-[10px] text-gray-400">nenhum campo visível</span>}
              {visiveis.map((c, i) => (
                <div key={i} style={{ fontWeight: c.negrito ? 700 : 400, fontSize: c.campo === 'validade' ? '1.2em' : undefined }}>
                  {CAMPO_EXEMPLO[c.campo] ?? c.campo}
                </div>
              ))}
              {codigoTipo !== 'nenhum' && (
                <div className="mt-auto pt-1">
                  {codigoTipo === 'qr' ? (
                    <div style={{ width: 13 * s, height: 13 * s, background: 'conic-gradient(#000 25%, #fff 0 50%, #000 0 75%, #fff 0)', backgroundSize: '3px 3px' }} aria-label="QR (exemplo)" />
                  ) : (
                    <div style={{ height: 8 * s, width: '75%', background: 'repeating-linear-gradient(90deg,#000 0 2px,#fff 2px 5px)' }} aria-label="código de barras (exemplo)" />
                  )}
                </div>
              )}
            </div>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">Prévia aproximada. O <b>nome da loja</b> real vem de Configurações → Loja (“Nome do estabelecimento”).</p>
        </div>
      </div>
    </Card>
  );
}

// Prévia do modelo MODERNO: mesma ordem e mesmas regras de altura do servidor da loja
// (`backend/edge/escpos.mjs` → `zplModerno`): rodapé só na etiqueta alta (≥ 37,5 mm), rótulo
// VALIDADE só a partir de 29 mm. Valores fixos de exemplo (13/08/2026 é uma quinta) — nada
// de relógio no desenho, a página é pré-renderizada.
function PreviaModerna(p: {
  largura: number; altura: number; s: number; comCodigo: boolean;
  loja: boolean; unidade: boolean; status: boolean; responsavel: boolean;
}) {
  const alta = p.altura >= 37.5;
  const media = p.altura >= 29;
  // A etiqueta maior que 60 × 40 é o mesmo desenho ampliado: a letra acompanha.
  const fonte = Math.max(5, p.s * 2.6 * Math.min(2, Math.max(1, Math.min(p.largura / 60, p.altura / 40))));
  const preto = { background: '#000', color: '#fff' } as const;
  const pad = `${0.25}em ${0.55}em`;
  return (
    <div
      className="flex flex-col overflow-hidden bg-white text-black shadow-sm"
      style={{ width: p.largura * p.s, height: p.altura * p.s, padding: p.s, fontSize: fonte, lineHeight: 1.12, fontWeight: 700 }}
      role="img"
      aria-label="Prévia do modelo moderno: produto numa faixa preta, manipulação e responsável à esquerda, QR à direita e a validade com o dia da semana"
    >
      <div style={{ ...preto, padding: pad, fontSize: alta ? '1.75em' : media ? '1.4em' : '1.15em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>TOMATE</div>
      <div className="flex min-h-0 flex-1 justify-between gap-1" style={{ padding: '0.35em 0.2em 0' }}>
        <div className="min-w-0">
          {alta && <div style={{ fontSize: '0.72em' }}>MANIPULADO</div>}
          <div style={{ fontSize: alta ? '1.12em' : '0.9em', whiteSpace: 'nowrap' }}>11/08/2026 09:30</div>
          {p.responsavel && <div style={{ fontSize: alta ? '1.02em' : '0.9em', whiteSpace: 'nowrap' }}><span style={{ fontSize: '0.72em' }}>RESP.</span> Rodrigo O.</div>}
          {!media && p.status && <div style={{ fontSize: '0.9em' }}>FECHADO</div>}
          {p.unidade && <div style={{ fontSize: '0.88em', whiteSpace: 'nowrap' }}>UNID. kg</div>}
        </div>
        {p.comCodigo && (
          <div className="shrink-0 text-center">
            <div style={{ width: (alta ? 10.5 : 8) * p.s, height: (alta ? 10.5 : 8) * p.s, background: 'conic-gradient(#000 25%, #fff 0 50%, #000 0 75%, #fff 0)', backgroundSize: '3px 3px' }} />
            {alta && <div style={{ fontSize: '0.6em' }}>123456789012</div>}
          </div>
        )}
      </div>
      <div style={{ borderTop: '1px solid #000', margin: '0 0.2em', paddingTop: '0.15em' }}>
        {media && (
          <div className="flex justify-between" style={{ fontSize: '0.72em' }}>
            <span>VALIDADE</span>
            {!alta && p.status && <span>FECHADO</span>}
          </div>
        )}
        <div className="flex items-center" style={{ gap: '0.45em' }}>
          <span style={{ ...preto, padding: '0.05em 0.4em', fontSize: alta ? '1.85em' : '1.5em' }}>QUI</span>
          <span style={{ fontSize: alta ? '2.5em' : '2em', whiteSpace: 'nowrap' }}>13/08/2026</span>
        </div>
      </div>
      {alta && (p.status || p.loja) && (
        <div className="flex items-center" style={{ gap: '0.45em', margin: '0.2em 0.2em 0', fontSize: '0.8em' }}>
          {p.status && <span style={{ ...preto, padding: '0.1em 0.55em' }}>FECHADO</span>}
          {p.loja && <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Minha Loja</span>}
        </div>
      )}
    </div>
  );
}
