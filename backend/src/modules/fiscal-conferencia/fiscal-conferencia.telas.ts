// O QUE A TELA (E O MISTER) MOSTRAM da conferência fiscal — funções puras, por cima do que a leitura trouxe. O servidor manda pronto:
// as mudanças de cada produto, o que pede alguém, o produto aberto com as ações que valem agora. Ninguém refaz a conta do outro lado.
import { CHAVES_DOS_CAMPOS, type CampoFiscal, type Codigos } from '../../common/codigos-fiscais';
import { diaCurto } from '../../common/horario-da-data';
import { normalizarBusca } from '../estoque/movimentacoes-busca';
import { cClassTribDoProduto } from '../fiscal/ibscbs-classificacao';
import { codigosNaNota } from '../fiscal/regras-uf';
import type { ProdutoConferido, UltimoEvento } from './fiscal-conferencia.leitura';
import {
  CAMPOS, comAsPropostas, entraNoFiltro, FILTROS_DE_SITUACAO, fontesPorId, fraseDoImposto, mudancasEntre, ORDEM_DA_SITUACAO,
  podeIrAoContador, REGRAS_LIDAS_EM, regraNoEstado, SITUACOES,
  type Contexto, type FiltroDeSituacao, type Situacao,
} from './fiscal-conferencia.regras';
import { codigoEscrito, comMaiuscula, diaBr, diaComSemana, ncmComPontos, noDia, nomes, plural } from './fiscal-conferencia.textos';

// ─── De → para ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export type MudancaNaTela = {
  campo: CampoFiscal;
  curto: string;
  de: string | null;
  deTexto: string;
  /** `null` = alguém precisa escolher o código. */
  para: string | null;
  paraTexto: string;
};

const CURTO = Object.fromEntries(CAMPOS.map((c) => [c.chave, c.curto])) as Record<CampoFiscal, string>;

const naTela = (campo: CampoFiscal, de: string | null, para: string | null): MudancaNaTela => ({
  campo, curto: CURTO[campo], de, deTexto: codigoEscrito(campo, de), para, paraTexto: para ? codigoEscrito(campo, para) : 'escolher',
});

/** O que uma correção gravada mudou. */
export const mudancasDaCorrecao = (e: { de: Partial<Codigos> | null; para: Partial<Codigos> | null }): MudancaNaTela[] =>
  CHAVES_DOS_CAMPOS.flatMap((c) => (e.para?.[c] ? [naTela(c, e.de?.[c] ?? null, e.para[c]!)] : []));

/** O de → para do produto: o que foi corrigido, o que o contador confirmou, ou o que se propõe. */
export function mudancasDoProduto(p: ProdutoConferido): MudancaNaTela[] {
  const e = p.ultimo;
  if (p.situacao === 'corrigido' && e) return mudancasDaCorrecao(e);
  if (p.andamento === 'confirmou' && e?.confirmado) return mudancasEntre(p.codigos, e.confirmado).map((m) => naTela(m.campo, m.de, m.para));
  return p.achados.map((a) => naTela(a.campo, a.de, a.para));
}

// ─── A lista ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const rotuloDaSituacao = (s: Situacao): string => (s === 'certo' ? 'Nada a conferir' : SITUACOES[s].naLinha);

/** O texto em que a busca procura: o nome, a categoria, o código PDV e os códigos fiscais — o NCM com e sem os pontos. */
const textoDaBusca = (p: ProdutoConferido): string =>
  normalizarBusca(
    [p.nome, p.categoria, p.codigo, p.codigos.ncm && ncmComPontos(p.codigos.ncm), ...CHAVES_DOS_CAMPOS.map((c) => p.codigos[c])]
      .filter(Boolean).join(' | '),
  );

/** Os produtos de um filtro de situação. O que está certo não entra em nenhum. */
export const doFiltro = (produtos: ProdutoConferido[], filtro: FiltroDeSituacao): ProdutoConferido[] =>
  produtos.filter((p) => p.situacao !== 'certo' && entraNoFiltro(p, filtro));

/** O que o "Corrigir os N que o contador confirmou" leva: é a lista da tela, a contagem do `enviar N` e o que a gravação corrige. */
export const confirmadosParaCorrigir = (produtos: ProdutoConferido[]): ProdutoConferido[] =>
  doFiltro(produtos.filter((p) => p.aVenda), 'confirmou');

export type Filtros = { situacao: FiltroDeSituacao; campo: CampoFiscal | null; busca: string };

/**
 * A lista inteira do filtro, na ordem da tela, com a contagem de cada situação (com a busca e o código, sem a situação) e de cada
 * código (com a busca e a situação, sem o código). Com a venda, a que mais vende vem antes; sem ela, a ordem é a do nome.
 */
export function filtrarLista(produtos: ProdutoConferido[], f: Filtros, vendas: ReadonlyMap<string, number> | null) {
  const termo = normalizarBusca(f.busca).trim();
  const naBusca = doFiltro(produtos, 'todos')
    .filter((p) => !termo || textoDaBusca(p).includes(termo))
    .map((p) => ({ p, mudancas: mudancasDoProduto(p) }));
  type Linha = (typeof naBusca)[number];
  const muda = (x: Linha, campo: CampoFiscal | null) => !campo || x.mudancas.some((m) => m.campo === campo);

  const doCampo = naBusca.filter((x) => muda(x, f.campo));
  const daSituacao = naBusca.filter((x) => entraNoFiltro(x.p, f.situacao));
  const nome = new Map(naBusca.map((x) => [x.p.id, normalizarBusca(x.p.nome)]));
  const itens = daSituacao.filter((x) => muda(x, f.campo)).sort((a, b) => {
    const [na, nb] = [nome.get(a.p.id)!, nome.get(b.p.id)!];
    return (
      ORDEM_DA_SITUACAO[a.p.situacao] - ORDEM_DA_SITUACAO[b.p.situacao] ||
      (vendas ? (vendas.get(b.p.id) ?? 0) - (vendas.get(a.p.id) ?? 0) : 0) ||
      (na < nb ? -1 : na > nb ? 1 : a.p.id < b.p.id ? -1 : 1)
    );
  });
  return {
    situacoes: FILTROS_DE_SITUACAO.map((chave) => ({
      chave, rotulo: SITUACOES[chave].rotulo, dica: SITUACOES[chave].dica, total: doCampo.filter((x) => entraNoFiltro(x.p, chave)).length,
    })),
    campos: CAMPOS.map((c) => ({ ...c, total: daSituacao.filter((x) => muda(x, c.chave)).length })),
    itens,
  };
}

/** Uma linha da lista. A venda só vai a quem vê valores: sem ela, o campo nem existe na resposta. */
export const linhaDaLista = (p: ProdutoConferido, mudancas: MudancaNaTela[], vendas: ReadonlyMap<string, number> | null) => ({
  id: p.id, codigo: p.codigo, nome: p.nome, categoria: p.categoria,
  situacao: p.situacao, rotulo: rotuloDaSituacao(p.situacao), andamento: p.andamento, trava: p.trava,
  mudancas,
  motivo: p.situacao === 'naplica' ? porQueFica(p.ultimo) : null,
  versao: p.versao,
  ...(vendas ? { vendeuNoMes: vendas.get(p.id) ?? 0 } : {}),
});

/**
 * De que produto a pessoa fala, pelo nome ou pelo código: o que é igual vem sozinho; senão, os que têm todas as palavras, com o que está
 * à venda e o que faz a nota ser recusada na frente. O produto certo entra: a resposta é que os códigos dele não são o motivo.
 */
export function acharProdutos(produtos: ProdutoConferido[], termo: string): ProdutoConferido[] {
  const procurado = normalizarBusca(termo).replace(/\s+/g, ' ').trim();
  if (!procurado) return [];
  const comNome = produtos.map((p) => ({ p, nome: normalizarBusca(p.nome).replace(/\s+/g, ' ').trim() }));
  const iguais = comNome.filter((x) => x.nome === procurado || normalizarBusca(x.p.codigo ?? '').trim() === procurado);
  const palavras = procurado.split(' ');
  const achados = iguais.length ? iguais : comNome.filter((x) => palavras.every((w) => x.nome.includes(w)));
  return achados
    .sort(
      (a, b) =>
        Number(b.p.aVenda) - Number(a.p.aVenda) || ORDEM_DA_SITUACAO[a.p.situacao] - ORDEM_DA_SITUACAO[b.p.situacao] ||
        (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : a.p.id < b.p.id ? -1 : 1),
    )
    .map((x) => x.p);
}

// ─── "O que pede você" ───────────────────────────────────────────────────────────────────────────────────────────────────

export type ItemDoResumo = {
  tipo: 'trava' | 'confirmou' | 'combina' | 'contador';
  total: number;
  titulo: string;
  texto: string;
  botao: string;
  /** O filtro da lista que mostra exatamente estes produtos. */
  situacao: FiltroDeSituacao;
};

const nomesDe = (l: ProdutoConferido[]) => nomes(l.map((p) => p.nome));

/** O que está em aberto, com o que faz a nota ser recusada primeiro. Os mesmos produtos do filtro de mesmo nome. */
export function resumoDaConferencia(produtos: ProdutoConferido[], quem: { presidente: boolean }, hoje: string) {
  const [trava, confirmou, combina, contador] = (['trava', 'confirmou', 'combina', 'contador'] as const).map((s) => doFiltro(produtos, s));
  const itens: ItemDoResumo[] = [];
  const por = (tipo: ItemDoResumo['tipo'], l: ProdutoConferido[], titulo: string, texto: string) => {
    if (l.length) itens.push({ tipo, total: l.length, titulo, texto, botao: l.length === 1 ? 'Ver o produto' : `Ver os ${l.length}`, situacao: tipo });
  };
  por('trava', trava, plural(trava.length, 'produto trava a nota', 'produtos travam a nota'), `${nomesDe(trava)}.`);
  if (confirmou.length) {
    const ultimoDia = confirmou.map((p) => p.ultimo?.respondidoEm ?? p.ultimo!.dia).sort().at(-1)!;
    por('confirmou', confirmou, `O contador confirmou ${confirmou.length}`,
      `${comMaiuscula(diaComSemana(ultimoDia, hoje))}. ${confirmou.length === 1 ? 'Pronto para corrigir.' : 'Prontos para corrigir de uma vez.'}`);
  }
  por('combina', combina, plural(combina.length, 'produto não combina', 'produtos não combinam'),
    `${nomesDe(combina)}. Ainda não ${combina.length === 1 ? 'foi' : 'foram'} ao contador.`);
  if (contador.length) {
    const dias = [...new Set(contador.map((p) => p.ultimo!.dia))].sort();
    por('contador', contador, plural(contador.length, 'espera o contador', 'esperam o contador'),
      dias.length === 1 ? `Na lista de ${diaComSemana(dias[0], hoje)}.` : `O mais antigo, desde ${diaComSemana(dias[0], hoje)}.`);
  }
  const { presidente } = quem;
  return {
    titulo: presidente ? 'O que pede você' : 'O que está em aberto',
    texto: !itens.length ? 'Nada pede você agora.' : presidente ? 'Primeiro, o que faz a nota ser recusada.' : 'Quem corrige é o presidente.',
    itens,
  };
}

// ─── A mensagem ao contador ──────────────────────────────────────────────────────────────────────────────────────────────

/** O que o Mister manda ao contador: a lista a conferir, a pergunta da bebida, a conta por dentro × por fora e o lembrete da lista. */
export const ASSUNTOS_AO_CONTADOR = ['lista', 'bebida', 'conta', 'lembrete'] as const;
export type AssuntoAoContador = (typeof ASSUNTOS_AO_CONTADOR)[number];
/** Até quantas letras a mensagem dele tem: ela aparece inteira na pergunta com botões, que cabe em 1.024. */
export const LETRAS_AO_CONTADOR = 700;

const PARECE_ESCRITORIO = /cont[aá]b|contador(es|ia)|assessoria|escrit[oó]rio|consultoria|associados|\bltda\b|\beireli\b|\bs\.?\/?a\.?$/i;

/** Como a mensagem chama quem recebe: o primeiro nome da pessoa, ou o nome inteiro do escritório. */
export function comoChamar(nome: string | null | undefined): string | null {
  const limpo = String(nome ?? '').replace(/\s+/g, ' ').trim();
  if (!limpo) return null;
  const pessoa = limpo.split(/\s*[,(|/]\s*|\s+[-–—]\s+/)[0];
  if (!pessoa || PARECE_ESCRITORIO.test(pessoa)) return pessoa || limpo;
  return pessoa.replace(/^(sra?|dra?)\.?\s+/i, '').split(' ')[0];
}

export type ParaQuem = { empresa: string; contador: { nome: string } | null };
const FIM_DA_MENSAGEM = 'Pode responder na própria planilha: certo, ou qual é o código.';

export function saudacao(para: ParaQuem): string {
  const quem = comoChamar(para.contador?.nome);
  return quem ? `Olá, ${quem}.` : 'Olá.';
}

/** `ate`: quantos nomes a mensagem diz antes do "mais N". A planilha leva todos. */
export function mensagemAoContador(para: ParaQuem, produtos: string[], ate = 10): string {
  const oi = saudacao(para);
  if (produtos.length === 1)
    return `${oi} Segue um produto da empresa ${para.empresa} para conferir os códigos fiscais: ${produtos[0]}. Na planilha vão o código de hoje, o proposto e a regra. ${FIM_DA_MENSAGEM}`;
  return `${oi} Segue a lista de códigos fiscais da empresa ${para.empresa} para conferir: ${nomes(produtos, ate)}. Em cada um, o código de hoje, o proposto e a regra. ${FIM_DA_MENSAGEM}`;
}

/** O lembrete de uma lista: de quando ela é, e só o que ainda falta responder. */
export function mensagemDeLembrete(para: ParaQuem, lista: { dia: string; faltam: string[] }, hoje: string, ate = 10): string {
  const { dia, faltam } = lista;
  return (
    `${saudacao(para)} Passando para lembrar da lista de códigos fiscais da empresa ${para.empresa}, que foi ${noDia(dia, hoje)}. ` +
    `Falta a resposta de ${plural(faltam.length, 'produto', 'produtos')}: ${nomes(faltam, ate)}. ${FIM_DA_MENSAGEM}`
  );
}

/** O que vai ao contador: a mensagem e, em palavras, o arquivo que vai junto. */
export type MensagemPronta = { texto: string; vaiJunto: string };

/** Com quantos nomes couberem: ela aparece inteira na conversa antes de sair. */
function comOsNomesQueCabem(montar: (ate: number) => string): string {
  for (let ate = 10; ate > 2; ate--) if (montar(ate).length <= LETRAS_AO_CONTADOR) return montar(ate);
  return montar(2);
}

export const envioDaLista = (para: ParaQuem, produtos: string[]): MensagemPronta => ({
  texto: comOsNomesQueCabem((ate) => mensagemAoContador(para, produtos, ate)),
  vaiJunto: `a planilha com ${plural(produtos.length, 'produto', 'produtos')}: o código de hoje, o proposto e a regra, sem os valores de venda`,
});
export const envioDoLembrete = (para: ParaQuem, lista: { dia: string; faltam: string[] }, hoje: string): MensagemPronta => ({
  texto: comOsNomesQueCabem((ate) => mensagemDeLembrete(para, lista, hoje, ate)), vaiJunto: 'a mesma planilha da lista',
});
export const envioDaBebida = (para: ParaQuem, b: { pergunta: string; periodo: { texto: string } }): MensagemPronta => ({
  texto: `${saudacao(para)} Aqui é da empresa ${para.empresa}. ${b.pergunta}`,
  vaiJunto: `a planilha com a venda de cada bebida, ${b.periodo.texto}`,
});
export const envioDaConta = (c: { mensagem: string }): MensagemPronta => ({
  texto: c.mensagem, vaiJunto: 'a planilha com os números da loja, as duas contas e as fontes',
});

/** O que vai na lista ao contador, na ordem da tela: o que ainda não foi perguntado. O produto escolhido que já está com ele pode ir de novo. */
export const aPerguntar = (produtos: ProdutoConferido[], escolhidos: boolean): ProdutoConferido[] =>
  filtrarLista(escolhidos ? produtos : produtos.filter((p) => p.aVenda), { situacao: 'todos', campo: null, busca: '' }, null)
    .itens.map((x) => x.p)
    .filter((p) => podeIrAoContador(p) || (escolhidos && p.andamento === 'contador'));
export const nadaAPerguntar = (escolhidos: boolean): string =>
  `${escolhidos ? 'Este produto não' : 'Nenhum produto'} tem o que perguntar ao contador agora.`;

export type ListaEsperando = { id: string; dia: string; faltam: ProdutoConferido[] };

/** As listas que o contador ainda não respondeu inteiras, da mais antiga à mais nova, com o que falta em cada uma. */
export function listasEsperando(produtos: ProdutoConferido[]): ListaEsperando[] {
  const listas = new Map<string, ListaEsperando>();
  for (const p of doFiltro(produtos.filter((x) => x.aVenda), 'contador')) {
    const { loteId, dia } = p.ultimo!;
    if (!loteId) continue;
    const lista = listas.get(loteId) ?? { id: loteId, dia, faltam: [] };
    lista.faltam.push(p);
    listas.set(loteId, lista);
  }
  return [...listas.values()].sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : a.id < b.id ? -1 : 1));
}

// ─── O produto aberto ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Uma linha de "O que aconteceu", como está no banco. */
export type EventoGravado = Pick<UltimoEvento, 'acao' | 'versao' | 'resposta' | 'dia' | 'motivo' | 'contador' | 'respondidoEm' | 'de' | 'para'> & {
  quemId: string | null;
  quemNome: string | null;
  /** De quantos produtos era a lista, e por onde ela foi. */
  quantos: number | null;
  por: string | null;
};

/** Por que o produto fica como está. */
function porQueFica(e: UltimoEvento | null): string | null {
  if (e?.motivo) return e.motivo;
  if (e?.acao === 'respondeu') return 'O contador pediu para deixar como está.';
  return e?.acao === 'corrigido' ? 'Corrigido com o código que o contador deu.' : null;
}

function topoDoProduto(p: ProdutoConferido, presidente: boolean, hoje: string): { titulo: string; texto: string } {
  const e = p.ultimo;
  const respondeu = () => `O contador ${e?.resposta === 'outro' ? 'deu o código' : 'confirmou'} ${noDia(e?.respondidoEm ?? e!.dia, hoje)}`;
  switch (p.situacao) {
    case 'trava':
      return {
        titulo: 'A nota com este produto não sai',
        texto:
          'O Regem recusa antes de mandar, para não gastar número.' +
          (p.andamento === 'confirmou' ? ` ${respondeu()}: falta só corrigir.` : '') +
          (p.andamento === 'contador' ? ` Está com o contador desde ${diaComSemana(e!.dia, hoje)}.` : ''),
      };
    case 'combina':
      return {
        titulo: 'A nota sai, mas declara errado',
        texto: presidente ? 'Mande ao contador ou corrija, se já souber a resposta.' : 'Quem corrige é o presidente.',
      };
    case 'confirmou':
      return { titulo: respondeu(), texto: 'Falta só corrigir.' };
    case 'contador':
      return { titulo: `Com o contador desde ${diaComSemana(e!.dia, hoje)}`, texto: 'Sem resposta ainda. A nota continua saindo.' };
    case 'naplica':
      return { titulo: 'Fica como está', texto: porQueFica(e) ?? '' };
    case 'corrigido':
      return { titulo: `Corrigido em ${diaCurto(e!.dia)}`, texto: 'Vale para as notas emitidas depois.' };
    default:
      return { titulo: 'Nada a conferir', texto: 'Os códigos combinam com o cadastro.' };
  }
}

/** O que a nota leva quando o código está em branco no cadastro. O NCM em branco não tem padrão: a nota não sai. */
function quandoEmBranco(p: ProdutoConferido, campo: CampoFiscal): string | null {
  const { ncm, csosn, fichaId, itemId } = p.cadastro;
  if (campo === 'cfop') return codigosNaNota({ csosn, cfop: null }).cfop;
  if (campo === 'csosn') return codigosNaNota({ csosn: null, cfop: p.cadastro.cfop }).csosn;
  return campo === 'cClassTrib' ? cClassTribDoProduto({ ncm, csosn, fichaId, itemId, ibscbsCClassTrib: null }) : null;
}

export type AcaoDoProduto = {
  chave: 'corrigir' | 'mandar' | 'responder' | 'nao_se_aplica' | 'voltar' | 'pedir';
  rotulo: string;
  dica: string | null;
};

/** À venda e ainda sem ir a ninguém: é só isto que o gerente pede ao presidente, e só isto que o aviso dele mostra. */
export const podeSerPedido = (p: Pick<ProdutoConferido, 'situacao' | 'aVenda'>): boolean => p.aVenda && (p.situacao === 'trava' || p.situacao === 'combina');

/**
 * O que dá para fazer agora. Só o presidente age (FR-3, FR-12). O gerente pede a ele, e só quando o recado chega (`podePedir`): sem isso, a
 * lista dele vai vazia.
 */
export function acoesDoProduto(p: ProdutoConferido, presidente: boolean, podePedir = false): AcaoDoProduto[] {
  const acao = (chave: AcaoDoProduto['chave'], rotulo: string, dica: string | null = null): AcaoDoProduto => ({ chave, rotulo, dica });
  if (!presidente) return podePedir && podeSerPedido(p) ? [acao('pedir', 'Pedir ao presidente')] : [];
  if (p.situacao === 'certo' || p.situacao === 'corrigido') return [];
  if (p.situacao === 'naplica') return [acao('voltar', 'Voltar a conferir', 'O produto volta à lista, com o que não combina.')];
  return [
    acao('corrigir', 'Corrigir com o PIN',
      p.andamento === 'contador' ? 'O contador ainda não respondeu. Você pode corrigir um produto sem esperar: fica escrito no histórico.' : null),
    ...(podeIrAoContador(p) ? [acao('mandar', 'Mandar ao contador')] : []),
    ...(p.andamento === 'contador' ? [acao('responder', 'Ele respondeu')] : []),
    ...(p.andamento === 'confirmou' ? [acao('responder', 'Mudar a resposta dele')] : []),
    // O que faz a nota ser recusada não pode ficar como está.
    ...(p.trava ? [] : [acao('nao_se_aplica', 'Não se aplica', 'O produto sai da lista e volta se alguém mudar o código dele.')]),
  ];
}

function oQueAconteceu(p: ProdutoConferido, historico: EventoGravado[], eu: string, hoje: string) {
  const passos = historico.map((e) => {
    const quem = e.quemId === eu ? 'você' : e.quemNome ?? 'outra pessoa';
    const dia = comMaiuscula(diaComSemana(e.dia, hoje));
    const obs = e.motivo ? ` ${/[.!?]$/.test(e.motivo) ? e.motivo : `${e.motivo}.`}` : '';
    const passo = (titulo: string, texto: string, mudancas: MudancaNaTela[] = []) => ({ em: e.dia, titulo, texto, mudancas });
    if (e.acao === 'enviado')
      return passo(
        (e.quantos ?? 1) > 1 ? `Foi ao contador na lista de ${e.quantos} produtos` : 'Foi ao contador',
        `${dia}, por ${quem}${e.por === 'whatsapp' ? ', pelo WhatsApp' : e.por === 'planilha' ? ', pela planilha' : ''}.`,
      );
    if (e.acao === 'respondeu')
      return passo(
        { certo: 'O contador confirmou', outro: 'O contador deu outro código', fica: 'O contador pediu para deixar como está' }[e.resposta ?? 'certo'],
        `${comMaiuscula(diaComSemana(e.respondidoEm ?? e.dia, hoje))}${e.contador ? `, por ${e.contador}` : ''}. Quem marcou: ${quem}.${obs}`,
      );
    if (e.acao === 'nao_se_aplica') return passo('Marcado como "não se aplica"', `${dia}, por ${quem}.${obs}`);
    if (e.acao === 'voltou') return passo('Voltou a conferir', `${dia}, por ${quem}.`);
    return passo('Corrigido com o PIN', `${dia}, por ${quem}.`, mudancasDaCorrecao(e));
  });
  const ultimo = historico.at(-1);
  if (!ultimo) return p.achados.length ? [{ em: hoje, titulo: 'Achado na conferência de hoje', texto: '', mudancas: [] as MudancaNaTela[] }] : [];
  // A decisão guardada é a do produto que a pessoa viu: mudou depois, ela não vale mais, e a tela diz por que ele voltou.
  if (ultimo.versao !== p.versao && ultimo.acao !== 'voltou')
    passos.push({ em: hoje, titulo: 'O produto ou a proposta mudou depois', texto: 'O que está acima não vale mais. Confira de novo.', mudancas: [] });
  return passos;
}

const nasLojas = (n: number) => (n <= 1 ? '' : n === 2 ? ', nas duas lojas' : `, nas ${n} lojas`);

/**
 * O produto aberto: hoje × proposto, por quê, a norma, o que muda e o que aconteceu. `historico` vem do mais antigo ao mais novo;
 * `quem.lojas`, em quantas lojas a correção vale.
 */
export function produtoAberto(
  p: ProdutoConferido,
  historico: EventoGravado[],
  quem: { id: string; presidente: boolean; lojas: number; podePedir?: boolean },
  contextos: Contexto[],
  hoje: string,
) {
  const corrigido = p.situacao === 'corrigido';
  const mudancas = mudancasDoProduto(p);
  const doCampo = new Map(mudancas.map((m) => [m.campo, m]));
  // Do corrigido, o que não conferia antes; dos outros, o que não confere agora.
  const achados = corrigido ? p.ultimo?.proposta ?? [] : p.achados;
  const regras = achados.map((a) => ({ a, r: regraNoEstado(a.regra, a.ufs[0]) }));
  const destino = p.andamento === 'confirmou' && p.ultimo?.confirmado ? p.ultimo.confirmado : comAsPropostas(p.codigos, p.achados);
  const acoes = acoesDoProduto(p, quem.presidente, quem.podePedir);

  return {
    id: p.id, codigo: p.codigo, nome: p.nome, categoria: p.categoria, aVenda: p.aVenda,
    situacao: p.situacao, rotulo: rotuloDaSituacao(p.situacao), andamento: p.andamento, trava: p.trava,
    versao: p.versao,
    /** O que não confere agora: é sobre isto que o contador responde, também quando a tabela mostra o que ele já confirmou. */
    proposta: p.achados.map((a) => naTela(a.campo, a.de, a.para)),
    topo: topoDoProduto(p, quem.presidente, hoje),
    cabecalhos: corrigido ? { antes: 'Antes', depois: 'Depois' } : { antes: 'Hoje', depois: 'Proposto' },
    codigos: CAMPOS.map((c) => {
      const m = doCampo.get(c.chave);
      const antes = m ? m.de : p.codigos[c.chave];
      return {
        campo: c.chave, rotulo: c.rotulo, oQueE: c.oQueE,
        antes, antesTexto: comMaiuscula(codigoEscrito(c.chave, antes)),
        depois: m?.para ?? null, depoisTexto: m?.paraTexto ?? 'fica igual',
        muda: !!m, escolher: !!m && !m.para,
        /** O que a nota leva com o código em branco. */
        naNota: antes ? null : quandoEmBranco(p, c.chave),
      };
    }),
    porque: regras.map(({ a, r }) => ({
      regra: a.regra, campo: a.campo, titulo: r.titulo, texto: r.porque, norma: r.norma, fontes: fontesPorId(r.fontes), estados: a.ufs,
    })),
    normasLidasEm: REGRAS_LIDAS_EM,
    normasLidasTexto: `Normas lidas em ${diaBr(REGRAS_LIDAS_EM)}.`,
    oQueMuda: [...new Set(regras.map(({ r }) => r.muda ?? fraseDoImposto(contextos)))],
    valePara: regras.length ? `Vale para as próximas notas${nasLojas(quem.lojas)}. A nota já emitida não muda.` : null,
    aconteceu: oQueAconteceu(p, historico, quem.id, hoje),
    acoes,
    /** Só com a ação "corrigir": o que a tela devolve em `de`, o `para` já preenchido e os códigos que alguém precisa escolher. */
    correcao: acoes.some((x) => x.chave === 'corrigir')
      ? {
          de: p.codigos,
          para: Object.fromEntries(mudancasEntre(p.codigos, destino).map((m) => [m.campo, m.para])) as Partial<Record<CampoFiscal, string>>,
          escolher: mudancas.filter((m) => !m.para).map((m) => m.campo),
        }
      : null,
  };
}
