import { createHash } from 'node:crypto';
import { cnpjComMascara, raizDoCnpj } from '../../common/cnpj';
import { lerBoleto, lerPixCopiaECola, type PixLido } from '../../common/boleto';
import { diaBr, identidadeDaCobranca } from '../contas-a-pagar/contas.regras';
import { documentoLido, lerChavePix } from '../contas-a-pagar/quem-recebe';
import { comMaiuscula, deFora, emReais } from '../fiscal-conferencia/fiscal-conferencia.textos';
import type { Identidade } from './agenda.regras';
import { diaEscrito, mesEscrito } from './datas-das-obrigacoes';
import { OBRIGACOES, type Tipo } from './obrigacoes';

// A GUIA QUE CHEGOU × A AGENDA (AO-5 e a aba "A guia e o pagamento"). O que vem escrito na guia, no PDF ou no e-mail é DADO, nunca ordem:
// ela só vira conta a pagar depois de a empresa, o mês, o vencimento e o valor baterem com o que a agenda esperava, e com o PIN.
//
// Funções puras. O que não confere volta como motivo, em dados; o texto sai na leitura. Uns motivos nunca deixam a guia virar conta (outra
// empresa, outro mês, repetida); os outros o contador pode confirmar.

export type GuiaLida = {
  /** O mês a que ela se refere (AAAA-MM), ou o ano. Nulo em cada campo: a guia não diz, ou não deu para ler. */
  mes: string | null;
  /** O CNPJ de quem paga, como está na guia. */
  documento: string | null;
  quemRecebe: string | null;
  vencimento: string | null;
  valorCentavos: number | null;
  codigoDeBarras: string | null;
  linhaDigitavel: string | null;
  /** 1 a 7 na guia de arrecadação (5 é o governo); `banco` no boleto de banco. */
  segmento: number | 'banco' | null;
  pix: Pick<PixLido, 'copiaECola' | 'nome' | 'chave' | 'url' | 'txid' | 'valorCentavos'> | null;
  /** O valor do código (ou do Pix), quando é outro que não o escrito. */
  valorNoCodigo: number | null;
};

export type GuiaDigitada = {
  mes?: string | null; documento?: string | null; quemRecebe?: string | null; vencimento?: string | null; valorCentavos?: number | null;
  linhaDigitavel?: string | null; pixCopiaECola?: string | null;
};
export type LeituraDaGuia = { ok: true; guia: GuiaLida } | { ok: false; code: string; motivo: string };

/** O dado já lido (da foto, do PDF ou da mão) vira a guia. O código e o Pix fecham pela conta deles, ou nada entra. */
export function lerGuia(d: GuiaDigitada): LeituraDaGuia {
  const boleto = d.linhaDigitavel ? lerBoleto(d.linhaDigitavel) : null;
  if (boleto && !boleto.ok) return { ok: false, code: 'CODIGO_NAO_CONFERE', motivo: `Confira os números do código. ${boleto.explicacao}` };
  const pix = d.pixCopiaECola ? lerPixCopiaECola(d.pixCopiaECola) : null;
  if (d.pixCopiaECola && !pix) return { ok: false, code: 'PIX_NAO_CONFERE', motivo: 'O Pix copia e cola não está inteiro. Copie de novo, do começo ao fim.' };
  const noCodigo = [boleto?.ok ? boleto.valorCentavos : null, pix?.valorCentavos ?? null].filter((v): v is number => v !== null);
  const valor = d.valorCentavos ?? noCodigo[0] ?? null;
  if (valor === null) return { ok: false, code: 'GUIA_SEM_VALOR', motivo: 'Informe o valor da guia.' };
  const texto = (v: string | null | undefined, n: number): string | null => deFora(v, n) || null;
  return {
    ok: true,
    guia: {
      mes: d.mes ?? null,
      documento: texto(d.documento, 20),
      quemRecebe: texto(d.quemRecebe ?? pix?.nome, 80),
      vencimento: d.vencimento ?? (boleto?.ok ? boleto.vencimento : null),
      valorCentavos: valor,
      codigoDeBarras: boleto?.ok ? boleto.codigoDeBarras : null,
      linhaDigitavel: boleto?.ok ? boleto.linhaDigitavel : null,
      segmento: !boleto?.ok ? null : boleto.tipo === 'bancario' ? 'banco' : (boleto.segmento ?? null),
      pix: pix && { copiaECola: pix.copiaECola, nome: texto(pix.nome, 80), chave: pix.chave, url: pix.url, txid: pix.txid, valorCentavos: pix.valorCentavos },
      valorNoCodigo: noCodigo.find((v) => v !== valor) ?? null,
    },
  };
}

/**
 * A mesma guia, por qualquer caminho: o código de barras, o Pix de cobrança ou, sem os dois, o que ela diz. Posta no mês errado por engano,
 * continua a mesma: o mês é o que está escrito nela.
 */
export const identidadeDaGuia = (g: GuiaLida, o: Identidade): string =>
  identidadeDaCobranca({ codigoDeBarras: g.codigoDeBarras, pix: g.pix })
  ?? `guia:${createHash('sha256').update([o.tipo, o.lugar, g.mes ?? o.competencia, g.vencimento, g.valorCentavos].join('|')).digest('hex')}`;

/** A mesma dívida: a foto trouxe o código, e o PDF, o Pix. Pagar as duas seria pagar duas vezes. */
export const ehAMesmaDivida = (a: Pick<GuiaLida, 'valorCentavos' | 'vencimento'>, b: Pick<GuiaLida, 'valorCentavos' | 'vencimento'>): boolean =>
  a.valorCentavos === b.valorCentavos && a.vencimento === b.vencimento;

const temComoPagar = (g: GuiaLida): boolean => g.codigoDeBarras !== null || g.pix !== null;
/**
 * Mandada de novo, a guia completa a que já está: vale o que a de agora diz, e fica o que ela não traz. `aMesma`: é o mesmo código, ou o
 * mesmo Pix; sem isso, é a mesma dívida por outro caminho, e o jeito de pagar (o código, o Pix e quem recebe) não se troca pelo que chega
 * depois: o golpe manda a guia certa com o Pix dele. Só o código de arrecadação toma o lugar de um Pix, porque diz sozinho de quem é.
 */
export function juntarAsGuias(antes: GuiaLida, agora: GuiaLida, aMesma: boolean): GuiaLida {
  const troca = temComoPagar(agora) && (aMesma || !temComoPagar(antes) || (!antes.codigoDeBarras && typeof agora.segmento === 'number'));
  const [paga, outra] = troca ? [agora, antes] : [antes, agora];
  const l = lerGuia({
    mes: agora.mes ?? antes.mes, documento: agora.documento ?? antes.documento, vencimento: agora.vencimento ?? antes.vencimento,
    valorCentavos: agora.valorCentavos ?? antes.valorCentavos, quemRecebe: paga.quemRecebe ?? outra.quemRecebe,
    linhaDigitavel: paga.linhaDigitavel ?? (aMesma ? outra.linhaDigitavel : null), pixCopiaECola: (paga.pix ?? (aMesma ? outra.pix : null))?.copiaECola,
  });
  return l.ok ? l.guia : agora;
}

// ─── A conferência ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Acima ou abaixo disto do esperado, a guia fica segurada e vira pergunta ao contador [proposta]. */
export const TOLERANCIA_POR_CENTO = 15;

/** O que a agenda espera da guia desta obrigação. */
export type Esperado = {
  obrigacao: Identidade;
  /** "DAS de novembro" */
  nome: string;
  /** O CNPJ da empresa (o da loja, na taxa da prefeitura). Vale a raiz: a filial é a mesma empresa. */
  cnpj: string | null;
  vence: string;
  /** O dia escrito na regra, quando ele não tinha banco: a guia pode trazer um ou outro. */
  naRegra: string | null;
  /** Nulo: não há de onde tirar uma ideia do valor. */
  valorCentavos: number | null;
  /** A guia do FGTS também leva o consignado: para cima, não dá para dizer se está longe. */
  podeVirAcima: boolean;
  pagaEm: string | null;
  /** Outra guia viva desta obrigação. */
  outra: { valorCentavos: number | null; vencimento: string | null; lancada: boolean } | null;
};

export const MOTIVOS = [
  'nao_se_le', 'outra_empresa', 'outro_mes', 'ja_paga', 'outra_guia', 'so_pix', 'outro_codigo', 'pix_de_pessoa', 'valor_do_codigo',
  'sem_empresa', 'sem_mes', 'sem_vencimento', 'outro_vencimento', 'valor_longe', 'pix_sem_cobranca',
] as const;
export type CodigoDoMotivo = (typeof MOTIVOS)[number];
/** Estes nunca viram conta: só descartar, ou perguntar ao contador. Os outros, o contador pode confirmar. */
const NUNCA: ReadonlySet<CodigoDoMotivo> = new Set([
  'nao_se_le', 'outra_empresa', 'outro_mes', 'ja_paga', 'outra_guia', 'so_pix', 'outro_codigo', 'pix_de_pessoa', 'valor_do_codigo',
]);
/** `aoContador`: como isto vai na pergunta a ele, quando é outra frase (o valor que a loja esperava não sai daqui). Vazio: não é com ele. */
export type Motivo = { motivo: CodigoDoMotivo; texto: string; aoContador?: string };

export type LinhaDaComparacao = {
  oQue: 'empresa' | 'mes' | 'vencimento' | 'valor' | 'forma' | 'paga';
  titulo: string;
  naGuia: string;
  naAgenda: string;
  confere: 'sim' | 'perto' | 'nao' | 'sem_dado';
  resposta: string;
};
export type ResultadoDaGuia = {
  /** Confere; segurada (o contador pode confirmar); ou nunca vira conta. */
  situacao: 'confere' | 'segurada' | 'nunca';
  titulo: string;
  texto: string;
  motivos: Motivo[];
  comparacao: LinhaDaComparacao[];
};

/** "novembro de 2026", ou "2026" */
export const mesDaGuia = (mes: string): string => (mes.length === 4 ? mes : `${mesEscrito(mes)} de ${mes.slice(0, 4)}`);
const doMesmoMes = (mes: string, competencia: string): boolean => (competencia.length === 4 ? mes.startsWith(competencia) : mes === competencia);
/** "+4,6%" */
function diferenca(valor: number, esperado: number): string {
  const decimos = Math.round(((valor - esperado) * 1000) / esperado);
  return `${decimos < 0 ? '−' : '+'}${(Math.abs(decimos) / 10).toFixed(1).replace('.', ',')}%`;
}

/**
 * Compara a guia com a agenda. `contadorConfirmou`: o presidente disse que o contador confirmou o que não batia — só vale para os motivos
 * que ele pode confirmar. `fechada`: o código ou o Pix guardado não se lê mais, e não há com o que pagar.
 */
export function conferirGuia(g: GuiaLida, e: Esperado, contadorConfirmou = false, fechada = false): ResultadoDaGuia {
  const { tipo, competencia } = e.obrigacao;
  const motivos: Motivo[] = [];
  const comparacao: LinhaDaComparacao[] = [];
  const nao = (motivo: CodigoDoMotivo, texto: string, aoContador?: string): void => void motivos.push({ motivo, texto, ...(aoContador === undefined ? {} : { aoContador }) });
  if (fechada) nao('nao_se_le', 'O código guardado desta guia não abre mais: mande a guia de novo.', '');
  const linha = (oQue: LinhaDaComparacao['oQue'], titulo: string, naGuia: string, naAgenda: string, confere: LinhaDaComparacao['confere'], resposta: string): void =>
    void comparacao.push({ oQue, titulo, naGuia, naAgenda, confere, resposta });
  const semDado = 'Não está na guia';

  // A empresa, pela raiz do CNPJ: a guia sai pelo da matriz.
  const { cnpj } = documentoLido(g.documento);
  const daEmpresa = e.cnpj ? cnpjComMascara(e.cnpj) : 'Sem o CNPJ na configuração fiscal';
  if (!cnpj || !e.cnpj) {
    linha('empresa', 'Empresa', cnpj ? cnpjComMascara(cnpj) : semDado, daEmpresa, 'sem_dado', 'Não dá para comparar');
    if (cnpj) nao('sem_empresa', 'Falta o CNPJ da empresa na configuração fiscal para comparar com o da guia.', '');
    else nao('sem_empresa', 'A guia não traz um CNPJ que dê para conferir.');
  } else {
    const bate = raizDoCnpj(cnpj) === raizDoCnpj(e.cnpj);
    linha('empresa', 'Empresa', cnpjComMascara(cnpj), daEmpresa, bate ? 'sim' : 'nao', bate ? 'Confere' : 'Diferente');
    if (!bate) nao('outra_empresa', `A guia é do CNPJ ${cnpjComMascara(cnpj)}, de outra empresa.`);
  }

  const daVez = mesDaGuia(competencia);
  // Só o ano, numa obrigação de todo mês, não diz qual é.
  if (!g.mes || (g.mes.length === 4 && competencia.startsWith(`${g.mes}-`))) {
    linha('mes', 'Mês', g.mes ? `Só o ano: ${g.mes}` : semDado, comMaiuscula(daVez), 'sem_dado', 'Não dá para comparar');
    nao('sem_mes', 'A guia não diz de que mês é.');
  } else {
    const bate = doMesmoMes(g.mes, competencia);
    linha('mes', 'Mês', comMaiuscula(mesDaGuia(g.mes)), comMaiuscula(daVez), bate ? 'sim' : 'nao', bate ? 'Confere' : 'Diferente');
    if (!bate) nao('outro_mes', `Esta guia é de ${mesDaGuia(g.mes)}, e a que falta é a de ${daVez}.`);
  }

  if (!g.vencimento) {
    linha('vencimento', 'Vencimento', semDado, diaBr(e.vence), 'sem_dado', 'Não dá para comparar');
    nao('sem_vencimento', 'A guia não diz quando vence.');
  } else {
    const pelaRegra = g.vencimento !== e.vence && g.vencimento === e.naRegra;
    const bate = g.vencimento === e.vence || pelaRegra;
    // As duas datas diferentes, e "Confere" ao lado: a linha diz de onde vem a da guia.
    linha('vencimento', 'Vencimento', diaBr(g.vencimento), `${diaBr(e.vence)}${pelaRegra ? ` (na regra, ${diaBr(g.vencimento)})` : ''}`, bate ? 'sim' : 'nao', bate ? 'Confere' : 'Diferente');
    if (!bate) nao('outro_vencimento', `A guia vence ${diaEscrito(g.vencimento)}, e na agenda vence ${diaEscrito(e.vence)}.`);
  }

  const valor = g.valorCentavos as number;
  if (e.valorCentavos === null) linha('valor', 'Valor', emReais(valor), 'Sem um valor para comparar', 'sem_dado', 'Confira com o contador');
  else {
    const passa = Math.abs(valor - e.valorCentavos) * 100 > e.valorCentavos * TOLERANCIA_POR_CENTO;
    const longe = passa && !(e.podeVirAcima && valor > e.valorCentavos);
    const quanto = diferenca(valor, e.valorCentavos);
    const rotulo = longe ? 'Longe' : passa ? 'Acima' : 'Perto';
    linha('valor', 'Valor', emReais(valor), `≈ ${emReais(e.valorCentavos)}`, longe ? 'nao' : valor === e.valorCentavos ? 'sim' : 'perto', valor === e.valorCentavos ? 'Confere' : `${rotulo}: ${quanto}`);
    if (longe) {
      const onde = `O valor está ${quanto.slice(1)} ${valor > e.valorCentavos ? 'acima' : 'abaixo'} do esperado`;
      nao('valor_longe', `${onde}, que é perto de ${emReais(e.valorCentavos)}.`, `${onde}.`);
    }
  }
  if (g.valorNoCodigo !== null) nao('valor_do_codigo', `O valor escrito é ${emReais(valor)}, e o do código é ${emReais(g.valorNoCodigo)}.`);

  conferirAForma(g, tipo, linha, nao);

  const naoDiz = 'A guia não diz';
  if (e.pagaEm) {
    linha('paga', 'Já paga?', naoDiz, `Paga em ${diaBr(e.pagaEm)}`, 'nao', 'Repetida');
    nao('ja_paga', `${e.nome} já consta como pago em ${diaBr(e.pagaEm)}.`);
  } else if (e.outra) {
    const dela = `${e.outra.valorCentavos ? `, de ${emReais(e.outra.valorCentavos)}` : ''}${e.outra.vencimento ? `, com vencimento em ${diaBr(e.outra.vencimento)}` : ''}`;
    linha('paga', 'Já paga?', naoDiz, e.outra.lancada ? 'Já está em Contas a pagar' : 'Já chegou outra', 'nao', 'Repetida');
    nao(
      'outra_guia',
      `Já ${e.outra.lancada ? 'está em Contas a pagar' : 'chegou'} outra guia desta obrigação${dela}. ${e.outra.lancada ? 'Se esta é a certa, desfaça o lançamento da outra antes.' : 'Descarte a que não vale.'}`,
      `Chegaram duas guias desta obrigação${dela ? `, e a outra é a${dela.slice(1)}` : ''}. Qual vale?`,
    );
  } else linha('paga', 'Já paga?', naoDiz, 'Ainda não', 'sim', 'Confere');

  const nunca = motivos.filter((m) => NUNCA.has(m.motivo));
  if (nunca.length)
    return {
      situacao: 'nunca', motivos, comparacao,
      titulo: `Não lancei: ${tituloDoNunca(nunca[0], g)}`,
      texto: `${nunca.map((m) => m.texto).join(' ')} Ela não vira conta a pagar.`,
    };
  if (motivos.length && !contadorConfirmou)
    return {
      situacao: 'segurada', motivos, comparacao, titulo: 'Segurei esta guia',
      texto: `${motivos.map((m) => m.texto).join(' ')} Pergunte ao contador: se ele confirmar, você lança com o PIN.`,
    };
  return { situacao: 'confere', motivos, comparacao, titulo: motivos.length ? 'O contador confirmou esta guia' : 'Bate com a agenda', texto: fraseDoQueBate(comparacao) };
}

function conferirAForma(
  g: GuiaLida, tipo: Tipo, linha: (o: 'forma', t: string, a: string, b: string, c: LinhaDaComparacao['confere'], r: string) => void, nao: (m: CodigoDoMotivo, t: string) => void,
): void {
  const { soPix, area } = OBRIGACOES[tipo];
  if (soPix) {
    const forma = g.codigoDeBarras ? 'Código de barras' : g.pix ? 'Pix' : 'Não está na guia';
    linha('forma', 'Forma', forma, 'Só Pix', g.codigoDeBarras ? 'nao' : g.pix ? 'sim' : 'sem_dado', g.codigoDeBarras ? 'Diferente' : g.pix ? 'Confere' : 'Peça o Pix ao contador');
    if (g.codigoDeBarras) nao('so_pix', 'O FGTS se paga só por Pix, e esta guia tem código de barras.');
  } else if (area === 'imposto' && g.segmento !== null && g.segmento !== 5)
    // A guia de imposto federal é de arrecadação do governo. Boleto de banco com nome de imposto é o golpe mais comum.
    nao('outro_codigo', g.segmento === 'banco' ? 'O código é de boleto de banco. Imposto sai em guia de arrecadação, que começa com 8.' : 'O código é de outro tipo de conta, não de imposto federal.');
  // A guia do governo traz o QR Code de uma cobrança, com o endereço dela. A chave solta segura, também a de CNPJ: o golpe abre uma empresa
  // só para receber.
  if (lerChavePix(g.pix?.chave)?.tipo === 'cpf') nao('pix_de_pessoa', 'O Pix desta guia é o CPF de uma pessoa.');
  else if (g.pix && !g.pix.url) nao('pix_sem_cobranca', 'O Pix desta guia é uma chave solta, e não o QR Code de uma cobrança do governo.');
}

const TITULO_DO_NUNCA: Partial<Record<CodigoDoMotivo, string>> = {
  nao_se_le: 'esta guia não abre mais', outra_empresa: 'esta guia é de outra empresa', ja_paga: 'esta já foi paga', outra_guia: 'já há outra guia desta obrigação', so_pix: 'o FGTS é só por Pix',
  outro_codigo: 'o código não é de guia de imposto', pix_de_pessoa: 'o Pix é de uma pessoa', valor_do_codigo: 'o valor não é o do código',
};
const tituloDoNunca = (m: Motivo, g: GuiaLida): string =>
  m.motivo === 'outro_mes' ? `esta guia é de ${mesDaGuia(g.mes as string)}` : (TITULO_DO_NUNCA[m.motivo] as string);

/** "A empresa, o mês e o vencimento conferem. O valor está 4,6% acima do esperado." */
function fraseDoQueBate(comparacao: readonly LinhaDaComparacao[]): string {
  const NOME: Partial<Record<LinhaDaComparacao['oQue'], string>> = { empresa: 'a empresa', mes: 'o mês', vencimento: 'o vencimento', forma: 'a forma de pagar' };
  const batem = comparacao.filter((l) => l.confere === 'sim' && NOME[l.oQue]).map((l) => NOME[l.oQue] as string);
  const valor = comparacao.find((l) => l.oQue === 'valor');
  const lista = batem.length > 1 ? `${batem.slice(0, -1).join(', ')} e ${batem[batem.length - 1]}` : batem[0];
  const doValor = valor?.confere === 'sim' ? ' O valor é o esperado.'
    : valor?.confere === 'perto' ? ` O valor está ${valor.resposta.replace(/^.*[+−]/, '')} ${valor.resposta.includes('−') ? 'abaixo' : 'acima'} do esperado.`
      : ' Não há um valor esperado para comparar: confira com o contador.';
  return `${lista ? `${comMaiuscula(lista)} ${batem.length > 1 ? 'conferem' : 'confere'}.` : ''}${doValor}`.trim();
}
