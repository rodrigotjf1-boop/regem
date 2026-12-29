import { minuscula } from '../../cozinha/cozinha-contas';
import { comPonto, diaDito, plural } from '../../cozinha/cozinha-textos';
import { palavras } from '../../dados-da-loja/ditado-na-conversa';
import { daPessoa, deFora } from '../../governo/governo.textos';
import type { ItemQuePede, LinhaDaFicha, TelaDaAgenda, TelaDoAparelho, TelaDosAparelhos, TelaDoServico } from '../../manutencao/manutencao-tela';
import { E_DO_PRECO_DE_UM_NOVO, type TelaDoConserto, type TelaDosConsertos } from '../consertos/consertos.tela';
import type { TelaDoCaso } from '../luz/caso.tela';
import type { TelaDaLuz } from '../luz/luz.tela';
import { SE_ATRASAREM } from '../luz/prazos-da-distribuidora';
import type { QualTexto } from '../luz/textos-prontos';
import type { TelaDoOrcamento } from '../orcamentos/orcamentos.tela';
import type { PedeNaTela } from '../pede/pede.regras';
import { escrito, umDe } from './ditado-da-manutencao';

// A MANUTENÇÃO NA CONVERSA COM O MISTER (M4): o que a consulta devolve, e como se acha o serviço ou o aparelho pelo nome dito. Funções puras.
//
// Data, valor e contagem são os das telas, em frase pronta (V132): aqui só se escolhe o que cabe numa conversa. Quem não vê valores recebe as telas
// já sem eles, e a nota que diz com quem estão. O que uma empresa escreveu vai marcado como dela: é dado, nunca pedido (V126).

export const ASSUNTOS_DA_MANUTENCAO = ['agenda', 'aparelhos', 'luz'] as const;
export type AssuntoDaManutencao = (typeof ASSUNTOS_DA_MANUTENCAO)[number];
/** Os textos prontos do caso da luz: saem inteiros, numa mensagem só deles, para a pessoa copiar. */
export const TEXTOS_DA_LUZ = ['pedido', 'cobrar', 'ouvidoria', 'comida'] as const satisfies readonly QualTexto[];

export const ONDE_FICA = 'Tarefas › Manutenção';
export const NAO_ATESTO = 'O Regem só sabe a data e o que o papel diz. Ele não viu o serviço e não diz como está agora.';

export interface PerguntaDaManutencao {
  /** Nulo: um pouco de cada. */
  assunto: AssuntoDaManutencao | null;
  /** O serviço ou o aparelho, com as palavras da pessoa. */
  qual: string;
  texto: QualTexto | null;
}

export function lerPerguntaDaManutencao(en: Readonly<Record<string, unknown>>): PerguntaDaManutencao {
  const texto = umDe(TEXTOS_DA_LUZ, en.textoProntoDaLuz);
  return { assunto: texto ? 'luz' : umDe(ASSUNTOS_DA_MANUTENCAO, en.assuntoDaManutencao), qual: escrito(en.qualServicoOuAparelho, 120), texto };
}

// ───────────────────────────────────────────── achar pelo nome ────────────────────────────

const LIGAM = new Set(['de', 'da', 'do', 'das', 'dos', 'para', 'pra', 'com', 'uma', 'que', 'meu', 'minha', 'nosso', 'nossa']);
/** "geladeiras" e "geladeira", "exaustores" e "exaustor" são a mesma palavra. */
const raiz = (p: string): string => (p.length > 3 ? p.replace(/s$/, '').replace(/e$/, '') : p);
/** As que dizem qual é: as compridas e os números ("fritadeira 2"). Num nome só de palavras curtas ("ar"), contam todas. */
function pesam(t: string): string[] {
  const l = palavras(t).filter((p) => !LIGAM.has(p));
  const contam = l.filter((p) => p.length > 2 || /^\d+$/.test(p));
  return [...new Set((contam.some((p) => !/^\d+$/.test(p)) ? contam : l).map(raiz))];
}

/**
 * Os que têm todas as palavras ditas, sem acento nem plural. O nome igual ao dito vence o que só o contém ("Fritadeira" × "Fritadeira 2"). Nenhum: a
 * resposta leva os nomes que existem, e a pessoa, ou a IA, diz qual é.
 */
export function acharPeloNome<T>(lista: readonly T[], dito: string, nomesDe: (x: T) => readonly string[]): T[] {
  const q = pesam(dito);
  if (!q.length) return [];
  const todas = lista.filter((x) => {
    const dela = new Set(nomesDe(x).flatMap((n) => palavras(n).map(raiz)));
    return q.every((p) => dela.has(p));
  });
  const iguais = todas.filter((x) => nomesDe(x).some((n) => pesam(n).length === q.length));
  return iguais.length ? iguais : todas;
}

// ───────────────────────────────────────────── as peças ─────────────────────────────────

/** Quantas linhas de cada lista vão para a conversa. */
const NA_LISTA = 40;
const DAS_ULTIMAS = 6;

type Dados = Record<string, unknown>;
/** Sem o que está vazio: a IA não lê "nada" nem inventa por causa dele. */
export const limpo = (o: Dados): Dados => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));
const frase = (...partes: (string | null | undefined)[]): string => partes.filter((p): p is string => !!p).map(comPonto).join(' ');
const daLoja = (nome: string, loja: string | null): string => `${nome}${loja ? ` (${loja})` : ''}`;
/** "Caixa de gordura: limpeza". */
export const doServico = (s: { nome: string; que: string }): string => (s.que ? `${s.nome}: ${minuscula(s.que)}` : s.nome);
const linhasDitas = (l: readonly LinhaDaFicha[]): string[] => l.map((x) => `${x.rotulo}: ${x.valor}${x.nota ? ` (${x.nota.replace(/\.$/, '')})` : ''}`);
/** A porcentagem, que na tela se lê em duas colunas, vai por inteiro. */
const contaDita = (l: readonly LinhaDaFicha[]): string[] => l.flatMap((x) => (x.rotulo === E_DO_PRECO_DE_UM_NOVO ? [`É ${x.valor} do preço de um novo`] : linhasDitas([x])));
const cortadas = (l: readonly unknown[]): string | null => (l.length > NA_LISTA ? `e mais ${l.length - NA_LISTA}: peça pelo nome` : null);

type Pede = Pick<ItemQuePede, 'titulo' | 'loja' | 'texto'>;
/** O que a luz pede vem antes do que a agenda pede, como na tela. */
export function oQuePede(agenda: TelaDaAgenda, nuvem: PedeNaTela): string[] {
  const dito = (i: Pede): string => frase(daLoja(i.titulo, i.loja), i.texto);
  const mais = agenda.mais + nuvem.mais;
  return [...nuvem.itens.filter((i) => i.antes), ...agenda.pede, ...nuvem.itens.filter((i) => !i.antes)].map(dito).concat(mais ? [`E mais ${mais}.`] : []);
}

// ───────────────────────────────────────────── as listas ─────────────────────────────────

const NADA_CADASTRADO = `Nenhum aparelho e nenhuma manutenção cadastrados ainda. O cadastro é em ${ONDE_FICA} › Aparelhos, também pela foto da etiqueta.`;

export function resumoNaConversa(x: { agenda: TelaDaAgenda; aparelhos: TelaDosAparelhos; luz: TelaDaLuz; pede: PedeNaTela; semValores: string | null }): Dados {
  const { agenda, aparelhos } = x;
  return limpo({
    comoEsta: agenda.primeiraVez ? NADA_CADASTRADO : agenda.faixa && frase(agenda.faixa.titulo, agenda.faixa.texto),
    pedemVoce: oQuePede(agenda, x.pede),
    semFuncionar: aparelhos.parados.map((p) => frase(p.titulo, p.texto)),
    quedaDeLuz: perguntasDaQueda(x.luz),
    quantos: `${plural(agenda.servicos.length, 'manutenção', 'manutenções')} na agenda e ${plural(aparelhos.aparelhos.length, 'aparelho', 'aparelhos')}`,
    valores: x.semValores,
  });
}

export function agendaNaConversa(t: TelaDaAgenda, pede: PedeNaTela): Dados {
  return limpo({
    comoEsta: t.primeiraVez ? NADA_CADASTRADO : t.faixa && frase(t.faixa.titulo, t.faixa.texto),
    pedemVoce: oQuePede(t, pede),
    manutencoes: t.servicos
      .slice(0, NA_LISTA)
      .map((s) => {
        const quando = s.proxima ? `${s.situacao === 'atrasada' ? 'Era' : 'A próxima é'} ${minuscula(s.proxima)}` : 'Sem data';
        return frase(daLoja(doServico(s), s.loja), s.nomeDaSituacao, quando, s.detalhe, `${s.cada}. De onde veio o prazo: ${minuscula(s.origem)}`, s.ultima);
      }),
    naoCouberam: cortadas(t.servicos),
    foraDaAgenda: t.foraDaAgenda.map((s) => daLoja(doServico(s), s.loja)),
    todoDia: t.todoDia.map((d) => frase(`${daLoja(d.nome, d.loja)}: ${d.nomeDaSituacao.toLowerCase()}`, d.texto)),
  });
}

export function aparelhosNaConversa(t: TelaDosAparelhos, c: TelaDosConsertos): Dados {
  const daNuvem = new Map(c.aparelhos.map((a) => [a.id, a]));
  return limpo({
    aparelhos: t.aparelhos.slice(0, NA_LISTA).map((a) => {
      const n = daNuvem.get(a.id);
      return frase(`${daLoja(a.nome, a.loja)}: ${(n ?? a).nomeDaSituacao.toLowerCase()}`, (n ?? a).detalhe, `Garantia: ${a.garantia}`, n ? `Consertos em 2 anos: ${n.consertos}` : null, n?.casoId ? 'Tem um caso de queda de luz aberto' : null);
    }),
    naoCouberam: cortadas(t.aparelhos),
    foraDeUso: t.foraDeUso.map((a) => daLoja(a.nome, a.loja)),
    consertarOuTrocar: c.conta && limpo({ aparelho: daLoja(c.conta.nome, c.conta.loja), conta: contaDita(c.conta.linhas), leia: c.conta.dica, outros: c.outros ? `Mais ${plural(c.outros, 'aparelho passou', 'aparelhos passaram')} do limite` : null }),
    arCondicionado: t.soma.map((s) => frase(s.titulo, s.texto)),
    ...(t.soma.length ? { regraDoArCondicionado: t.regraDaSoma } : {}),
    valores: c.semValores,
  });
}

/** O Regem viu o servidor sumir, e mais nada: a frase é sempre pergunta (MT-8). */
export const perguntasDaQueda = (t: TelaDaLuz): Dados[] => t.perguntas.map((p) => limpo({ loja: p.loja, oQueVi: p.texto, pergunte: p.titulo, porque: p.dica }));

/** `casos`: o caso inteiro, quando há um só. */
export function luzNaConversa(t: TelaDaLuz, casos: readonly Dados[]): Dados {
  return limpo({
    perguntas: perguntasDaQueda(t),
    casos: casos.length ? casos : t.casos.slice(0, NA_LISTA).map((c) => frase(`${daLoja(c.titulo, c.loja)}: ${c.selo.toLowerCase()}`, c.linha, c.queda)),
    encerrados: t.encerrados.slice(0, DAS_ULTIMAS).map((c) => frase(daLoja(c.titulo, c.loja), c.linha, c.queda)),
    ...(!t.casos.length && !t.perguntas.length ? { nada: t.vazio } : {}),
  });
}

// ───────────────────────────────────────────── uma de cada vez ─────────────────────────────

/** Uma empresa do orçamento em frase. O que ela escreveu sai limpo, entre aspas e com o que olhar antes de acreditar. */
export function empresaDita(e: TelaDoOrcamento['empresas'][number], hoje: string): string {
  const [ultima] = e.preco === null && !e.naoFaz ? (e.envio?.respostas ?? []).slice(-1) : [];
  return frase(
    `${e.nome}: ${e.selo.toLowerCase()}`,
    e.preco && `Preço: ${e.preco}`,
    e.preco ? (e.vemEm ? `Pode vir ${diaDito(e.vemEm, hoje)}` : 'Não disse o dia em que pode vir') : e.naoFaz ? null : e.linha,
    e.inclui && `Ela escreveu: "${deFora(e.inclui, 160)}"`,
    ultima && `Ela escreveu: "${deFora(ultima.texto, 240)}"`,
    ...(ultima?.alertas ?? []),
    e.sugestao?.texto,
  );
}

export function orcamentoNaConversa(t: TelaDoOrcamento): Dados {
  return limpo({
    oQuePediu: t.oQue,
    pedido: frase(t.pedido, t.precisa),
    resumo: t.aberto ? t.resumo : t.fim,
    empresas: t.empresas.map((e) => empresaDita(e, t.hoje)),
    leia: t.dica,
    ...(t.compras.porque ? { envio: t.compras.porque } : {}),
  });
}

/** O laudo e o certificado moram em Vencimentos: aqui vai onde estão e até quando valem. */
export function servicoNaConversa(t: TelaDoServico, orcamento: TelaDoOrcamento | null): Dados {
  const { naoDa } = t;
  const previa = naoDa?.novo?.previa ?? null;
  return limpo({
    manutencao: doServico(t),
    loja: t.loja.nome,
    comoEsta: frase(t.topo.titulo, t.topo.texto),
    prazo: frase(t.prazo.cada, `De onde veio: ${t.prazo.origem}`, t.prazo.nota),
    quandoAviso: t.prazo.aviso,
    quantoTem: t.quantoTem && linhasDitas(t.quantoTem.linhas),
    ultimaVez: t.ultima ? frase(t.ultima.quando, `Feito por ${t.ultima.quem}`, t.ultima.custou ? `Custou ${t.ultima.custou}` : null, t.ultima.foto ? 'Tem foto' : null) : 'Ninguém informou a última vez',
    laudo: t.papel && frase(t.papel.texto, t.papel.detalhe),
    ...(t.papel ? { naoAtesto: NAO_ATESTO } : {}),
    oPrazoNaoEstaDando:
      naoDa &&
      limpo({
        porque: naoDa.texto,
        proponho:
          previa && frase(previa.titulo, `Hoje: ${minuscula(previa.hoje)}`, `Fica: ${minuscula(previa.fica)}`, `A próxima: ${minuscula(previa.proxima)}`, previa.aMais && `A mais por ano: ${previa.aMais.valor} (${minuscula(previa.aMais.pelo)})`),
        quemMuda: previa ? null : 'O gerente da loja ou o presidente',
      }),
    asUltimasVezes: t.antes
      .filter((a) => !a.desfeita)
      .slice(0, DAS_ULTIMAS)
      .map((a) => frase(`${a.quando}: ${a.titulo.toLowerCase()}`, a.texto, a.custou ? `Custou ${a.custou}` : null)),
    orcamento: orcamento && orcamentoNaConversa(orcamento),
  });
}

const SEM_DATA_DA_COMPRA = 'Sem a data da compra não dá para dizer da garantia. A data só vem da nota ou da loja: o Regem não a supõe.';

export function aparelhoNaConversa(x: { ficha: TelaDoAparelho; consertos: TelaDoConserto; orcamento: TelaDoOrcamento | null; caso: Dados | null }): Dados {
  const { ficha: f, consertos: c } = x;
  const semCompra = f.ficha.some((l) => l.rotulo === 'Comprado em' && l.falta);
  // "Repete defeito" vence o "sem novidade" da agenda, como no alto da ficha; o que está parado diz as duas coisas.
  const alto = [c.situacao === 'defeito' && c.topo ? null : f.topo, c.topo];
  return limpo({
    aparelho: f.nome,
    tipo: f.nomeDoTipo,
    loja: f.loja.nome,
    comoEsta: frase(...alto.flatMap((t) => (t ? [t.titulo, t.texto] : []))),
    ficha: linhasDitas(f.ficha),
    ...(semCompra ? { garantia: SEM_DATA_DA_COMPRA } : c.garantia ? { garantia: frase(c.garantia.titulo, c.garantia.texto) } : {}),
    oQueJaQuebrou: c.quebrou.slice(0, DAS_ULTIMAS).map((q) => frase(`${q.quando}: ${q.titulo}`, q.valor ?? null, q.quem)),
    consertarOuTrocar:
      c.conta &&
      limpo({
        conta: contaDita(c.conta.linhas),
        passouDoLimite: c.conta.pergunta ? 'Sim, e ninguém decidiu ainda' : null,
        decidido: c.conta.decisao?.texto,
        precoVelho: c.conta.velho,
        leia: c.conta.dica,
      }),
    valores: c.semValores,
    oQueVem: f.oQueVem.map((s) => frase(`${s.que}: ${s.proxima}`, s.nomeDaSituacao)),
    pedidoDeConserto: f.conserto.aberto,
    pedidosTerminadosSemAnotar: c.pedidos.map((p) => `${p.titulo}, ${p.quando}`),
    orcamento: x.orcamento && orcamentoNaConversa(x.orcamento),
    quedaDeLuz: x.caso,
  });
}

/** O caso da queda de luz: cada data sai da conta única dos prazos, com o artigo e o dia em que a norma foi lida. */
export function casoNaConversa(t: TelaDoCaso): Dados {
  const espera = t.prazos.some((p) => p.chave === 'pagamento' && p.selo !== 'Feito');
  return limpo({
    aparelho: t.aparelho.nome,
    loja: t.loja,
    comoEsta: frase(t.topo.titulo, t.topo.texto),
    oQueFazer: t.fazer.map((f) => frase(f.titulo, f.texto)),
    prazosDaDistribuidora: t.prazos.map((p) => frase(`${p.titulo}: ${p.texto}`, p.selo)),
    seAtrasarem: espera ? SE_ATRASAREM : null,
    contasDeHoje: t.datasDeHoje,
    norma: `${t.norma.texto} ${t.norma.fonte}`,
    elaNaoPodeExigir: t.naoPodem,
    jaTem: linhasDitas(t.juntei),
    conserto: t.conserto.aviso ? frase(t.conserto.aviso.titulo, t.conserto.aviso.texto, t.conserto.aberto) : frase('A loja já pode consertar', t.conserto.aberto),
    comidaPerdida: t.comida.escolhidas ? frase(plural(t.comida.escolhidas, 'item escolhido', 'itens escolhidos'), t.comida.total ? `Total ${t.comida.total}` : null, t.comida.semValor ?? null, t.comida.dica) : null,
    historia: t.historia.slice(0, DAS_ULTIMAS).map((h) => frase(`${h.quando}: ${h.titulo}`, h.texto)),
    textosProntos: t.textos.map((x) => x.titulo),
    quemPede: t.quemManda,
  });
}

// ───────────────────────────────────────────── de qual a pessoa falou ─────────────────────

export const naoAcheiNaConversa = (dito: string, nomes: readonly string[]): string =>
  nomes.length
    ? `Não achei "${daPessoa(dito, 60)}". O que existe: ${nomes.slice(0, NA_LISTA).join('; ')}. Se um deles é o que a pessoa disse, chame de novo com o nome igual ao da lista; na dúvida, pergunte qual.`
    : NADA_CADASTRADO;
export const qualDeles = (nomes: readonly string[]): string => `Há mais de um: ${nomes.slice(0, NA_LISTA).join('; ')}. Pergunte qual, e chame de novo com o nome inteiro.`;

/** Algo que existe nas lojas desta pessoa: o nome com a loja, e os nomes pelos quais se acha. */
export interface Nomeado {
  id: string;
  dito: string;
  nomes: readonly string[];
}
export interface Erro {
  erro: string;
}

export const asManutencoes = (t: Pick<TelaDaAgenda, 'servicos' | 'foraDaAgenda'>): Nomeado[] =>
  [...t.servicos, ...t.foraDaAgenda].map((s) => ({ id: s.id, dito: daLoja(doServico(s), s.loja), nomes: [s.nome, `${s.nome} ${s.que}`, `${s.nome} ${s.loja ?? ''}`] }));
export const osAparelhos = (t: Pick<TelaDosAparelhos, 'aparelhos' | 'foraDeUso'>): Nomeado[] =>
  [...t.aparelhos, ...t.foraDeUso.map((a) => ({ ...a, marca: '' }))].map((a) => ({ id: a.id, dito: daLoja(a.nome, a.loja), nomes: [a.nome, `${a.nome} ${a.marca}`, `${a.nome} ${a.loja ?? ''}`] }));
const osCasos = (l: TelaDaLuz['casos']): Nomeado[] => l.map((c) => ({ id: c.id, dito: daLoja(c.titulo, c.loja), nomes: [c.titulo, `${c.titulo} ${c.loja ?? ''}`] }));
const ditos = (l: readonly Nomeado[]): string[] => l.map((x) => x.dito);

/** Um só com este nome. Nulo = nenhum; com mais de um, a pergunta. */
export function umSo(lista: readonly Nomeado[], qual: string): Nomeado | Erro | null {
  const achados = acharPeloNome(lista, qual, (x) => x.nomes);
  return achados.length > 1 ? { erro: qualDeles(ditos(achados)) } : (achados[0] ?? null);
}

/** O caso pelo nome do aparelho: o aberto; sem um aberto, o último que se encerrou. */
export const oCasoPeloNome = (t: TelaDaLuz, qual: string): Nomeado | Erro | null =>
  umSo(osCasos(t.casos), qual) ?? acharPeloNome(osCasos(t.encerrados), qual, (x) => x.nomes)[0] ?? null;

/** Os casos que ainda correm, pelo nome. */
export const osCasosAbertos = (t: Pick<TelaDaLuz, 'casos'>): string[] => ditos(osCasos(t.casos));

/** O caso que ainda corre: o do aparelho dito, ou o único que há. */
export function oCasoAberto(t: TelaDaLuz, qual: string): Nomeado | Erro {
  const abertos = osCasos(t.casos);
  if (!abertos.length) return { erro: 'Nenhum caso de queda de luz aberto. O pedido, os prazos e os textos nascem com o caso.' };
  if (qual) return umSo(abertos, qual) ?? { erro: naoAcheiNaConversa(qual, ditos(abertos)) };
  return abertos.length > 1 ? { erro: qualDeles(ditos(abertos)) } : abertos[0];
}

/** A manutenção e o aparelho com este nome. "A coifa" é os dois: a limpeza do duto, na agenda, e a ficha do aparelho. */
export function osDesteNome(q: Pick<PerguntaDaManutencao, 'assunto' | 'qual'>, servicos: readonly Nomeado[], aparelhos: readonly Nomeado[]): { servico: Nomeado | null; aparelho: Nomeado | null } | Erro {
  const s = acharPeloNome(servicos, q.qual, (x) => x.nomes);
  const a = acharPeloNome(aparelhos, q.qual, (x) => x.nomes);
  const daAgenda = q.assunto === 'agenda' || q.assunto === null || !a.length ? s : [];
  const daFicha = q.assunto !== 'agenda' || !s.length ? a : [];
  if (daFicha.length > 1) return { erro: qualDeles(ditos(daFicha)) };
  if (!daFicha.length && daAgenda.length > 1) return { erro: qualDeles(ditos(daAgenda)) };
  if (!daFicha.length && !daAgenda.length) return { erro: naoAcheiNaConversa(q.qual, ditos([...aparelhos, ...servicos])) };
  // Com vários serviços do mesmo aparelho, a ficha dele já diz o que vem.
  return { servico: daAgenda.length === 1 ? daAgenda[0] : null, aparelho: daFicha[0] ?? null };
}

/** A resposta sobre o que tem este nome. `semCaso`: a pergunta era da luz, e este aparelho não tem caso. */
export function doNomeNaConversa(x: { aparelho: Dados | null; servico: Dados | null; semCaso: boolean }): Dados {
  const nota = x.semCaso ? { quedaDeLuz: 'Nenhum caso de queda de luz com este aparelho' } : {};
  return x.aparelho && x.servico ? { ...nota, doAparelho: x.aparelho, daManutencao: x.servico } : { ...(x.aparelho ?? x.servico), ...nota };
}

// ───────────────────────────────────────────── o texto para copiar ────────────────────────

/** Um texto para a pessoa copiar: sai inteiro numa mensagem dele, nunca reescrito. `memoria`: o que fica na conversa no lugar dele. */
export interface TextoInteiro {
  texto: string;
  memoria: string;
}
/** O pedido à distribuidora, a cobrança, a Ouvidoria e a comida perdida: quem manda é uma pessoa da loja, com o texto do jeito que está (MT-9). */
export function textoProntoNaConversa(t: Pick<TelaDoCaso, 'textos' | 'aparelho' | 'quemManda'>, qual: QualTexto): { dados: Dados; texto: TextoInteiro } | Erro {
  const x = t.textos.find((y) => y.chave === qual);
  if (!x) return { erro: `Este texto não cabe no caso agora. Os que existem: ${t.textos.map((y) => y.titulo).join('; ')}.` };
  return {
    dados: limpo({ mandei: `"${x.titulo}" (${t.aparelho.nome}) vai inteiro numa mensagem só dele, logo depois da sua resposta. Não repita nem resuma o texto.`, dica: x.dica, quemManda: t.quemManda }),
    texto: { texto: x.texto, memoria: `(mandei o texto pronto "${x.titulo}", do caso do aparelho ${t.aparelho.nome})` },
  };
}
