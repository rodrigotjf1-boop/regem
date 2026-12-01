// LEITOR DE OFX do extrato do banco (R1 da versão 8 do Mister; decisão V8-1). Puro e sem dependência: recebe os bytes e
// devolve os lançamentos. Lê os dois formatos: SGML (OFX 1.x, com as tags de valor sem fechar) e XML (OFX 2.x).
//
// O arquivo vem de fora: tem limite de tamanho e de linhas, e a leitura é um percurso único pelo texto (`indexOf`), sem
// expressão regular sobre o arquivo inteiro. Nada daqui escreve em log: o conteúdo tem nome e documento de terceiros.

import { createHmac } from 'node:crypto';

export const LIMITE_DE_BYTES = 5 * 1024 * 1024;
export const LIMITE_DE_LINHAS = 20_000;
/** Maior valor aceito numa linha (o mesmo teto de um numeric(14,2)). */
const TETO_DE_CENTAVOS = 999_999_999_999_99;
/** Um campo do extrato não passa disto; o resto é cortado antes de qualquer tratamento. */
const TETO_DO_CAMPO = 512;
const TETO_DA_TAG = 64;

export type MotivoDaRecusa =
  | 'vazio'
  | 'pdf'
  | 'planilha'
  | 'nao_ofx'
  | 'grande'
  | 'muitas_linhas'
  | 'sem_conta'
  | 'varias_contas'
  | 'cartao'
  | 'moeda'
  | 'retificacao';

/**
 * A moeda que o Regem lê no extrato: só o REAL (FIN-R2-12, auditoria do Financeiro, 29/11/2026). O OFX diz a moeda do extrato
 * no `<CURDEF>` (e a de uma linha no `<CURRENCY><CURSYM>`); antes isso era ignorado e US$ 24,99 entrava nos totais como
 * R$ 24,99. Moeda explícita diferente = arquivo recusado. Sem `<CURDEF>` (os bancos daqui às vezes omitem), vale o real.
 */
export const MOEDA_DO_EXTRATO = 'BRL';

/** O arquivo não pôde ser lido como extrato. `motivo` escolhe a frase da tela; a mensagem nunca traz conteúdo do arquivo. */
export class ArquivoRecusado extends Error {
  constructor(readonly motivo: MotivoDaRecusa) {
    super(`arquivo recusado: ${motivo}`);
    this.name = 'ArquivoRecusado';
  }
}

export interface LinhaOfx {
  tipo: string;
  data: string;
  valorCentavos: number;
  fitid: string;
  memo: string;
  nome: string;
  numeroDoCheque: string;
  /**
   * A RETIFICAÇÃO do banco (FIN-R3-08, rodada 4): o FITID da linha original (`<CORRECTFITID>`) e o que fazer com ela
   * (`<CORRECTACTION>`): REPLACE (esta linha a substitui) ou DELETE (a original deixa de existir; esta linha não é lançamento).
   */
  correcao?: { de: string; acao: 'REPLACE' | 'DELETE' };
  /**
   * O INSTANTE do lançamento (ms, UTC) quando o DTPOSTED traz a HORA (FIN-R6-04, rodada 7): a conta entre dois saldos compara por ele
   * no dia de um saldo com hora. Meia-noite em ponto (`000000`) ou sem hora = só o dia (`null`): muitos bancos põem 00:00 em todo
   * lançamento, e isso não diz quando ele aconteceu.
   */
  instante?: number | null;
}

/** O instante de um DTPOSTED com HORA (não meia-noite em ponto); sem hora ou 00:00:00 = `null` (só o dia). */
export function instanteDoLancamento(bruto: string): number | null {
  const t = (bruto ?? '').trim();
  const hora = t.slice(8, 14);
  if (hora.length < 4 || ![...hora.slice(0, 4)].every(ehDigito)) return null;
  const hhmmss = hora.length === 6 && [...hora].every(ehDigito) ? hora : `${hora.slice(0, 4)}00`;
  if (hhmmss === '000000') return null;
  return instanteDoOfx(t);
}

export interface ExtratoOfx {
  /** Código do banco (BANKID), sem zeros à esquerda. */
  banco: string;
  /** Só os 4 últimos dígitos: o número inteiro não sai daqui. */
  finalDaConta: string;
  /**
   * A IDENTIDADE da conta (decisão do dono na auditoria do Financeiro, rodada 2): o resumo (HMAC com o sal da empresa) do banco +
   * o número INTEIRO da conta. Duas contas do mesmo banco com o mesmo final são diferentes por ela. É uma função: o número
   * continua sem sair do leitor (nem no JSON do extrato).
   */
  /**
   * Com a AGÊNCIA declarada (FIN-R3-09, rodada 4), a identidade é `base:agência` — a base é a de sempre (banco + número) e a
   * agência entra como um 2º resumo. Sem `<BRANCHID>`, só a base. A conferência (`contaConfere`) compara a base e, quando os
   * DOIS lados declaram a agência, ela também.
   */
  identidade: (sal: string) => string;
  periodoDe: string | null;
  periodoAte: string | null;
  saldoCentavos: number | null;
  saldoEm: string | null;
  /**
   * O INSTANTE do saldo (ISO) quando o DTASOF traz a HORA (FIN-R4-07, rodada 5: gravado para ordenar os saldos entre
   * importações); `null` = só o dia (vale o fim do dia). `saldoComHora` = a hora é do meio do dia (antes de 23h59) — aí o
   * movimento do mesmo dia pode ser antes ou depois do saldo (FIN-R5-06).
   */
  saldoInstante: string | null;
  saldoComHora: boolean;
  linhas: LinhaOfx[];
  /** Linhas com valor ou data ilegível: ficaram de fora, e a tela diz quantas. */
  recusadas: number;
}

// ── valor e data ────────────────────────────────────────────────────────────────────────────────────────────────────

const ehDigito = (c: string) => c >= '0' && c <= '9';
const soDigitos = (s: string) => [...s].every(ehDigito);

/**
 * O valor em CENTAVOS, sem passar por ponto flutuante. Aceita `-1234.56`, `1234,56`, `1.234,56` e `1,234.56`. Um separador só
 * é o decimal, como manda o OFX. Com 3 dígitos depois (`12.500`) pode ser R$ 12,50 ou R$ 12.500: a linha é recusada e a tela
 * diz quantas, porque adivinhar erraria o valor em mil vezes. Ilegível = `null`.
 */
export function centavosDe(bruto: string): number | null {
  let t = (bruto ?? '').trim();
  if (!t || t.length > 24) return null;
  let negativo = false;
  if (t[0] === '-' || t[0] === '+') {
    negativo = t[0] === '-';
    t = t.slice(1).trim();
  }
  if (!t || !ehDigito(t[0])) return null;
  for (const c of t) if (!ehDigito(c) && c !== '.' && c !== ',') return null;

  const ultimoPonto = t.lastIndexOf('.');
  const ultimaVirgula = t.lastIndexOf(',');
  const temDois = ultimoPonto >= 0 && ultimaVirgula >= 0;
  let inteira = t;
  let decimal = '';
  if (temDois) {
    const corte = Math.max(ultimoPonto, ultimaVirgula);
    inteira = t.slice(0, corte);
    decimal = t.slice(corte + 1);
    const milhar = corte === ultimoPonto ? ',' : '.';
    if (inteira.includes(corte === ultimoPonto ? '.' : ',')) return null;
    if (!gruposDeMilhar(inteira.split(milhar))) return null;
    inteira = inteira.split(milhar).join('');
  } else if (ultimoPonto >= 0 || ultimaVirgula >= 0) {
    const sep = ultimoPonto >= 0 ? '.' : ',';
    const partes = t.split(sep);
    if (partes.length > 2) {
      if (!gruposDeMilhar(partes)) return null;
      inteira = partes.join('');
    } else {
      inteira = partes[0];
      decimal = partes[1];
    }
  }
  if (!inteira || !soDigitos(inteira) || decimal.length > 2 || (decimal && !soDigitos(decimal))) return null;
  const centavos = Number(inteira) * 100 + Number(decimal.padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(centavos) || centavos > TETO_DE_CENTAVOS) return null;
  return negativo && centavos !== 0 ? -centavos : centavos;
}

function gruposDeMilhar(g: string[]): boolean {
  if (!g[0] || g[0].length > 3 || !soDigitos(g[0])) return false;
  return g.slice(1).every((x) => x.length === 3 && soDigitos(x));
}

/**
 * O DIA escrito no arquivo: `AAAAMMDD[HHMMSS[.xxx]][-3:BRT]`. Vale o dia no fuso que o próprio arquivo informa, então ele NÃO
 * é convertido: passar por `Date` faria a linha das 22h de Brasília cair no dia seguinte. Dia que não existe = `null`.
 */
export function diaDe(bruto: string): string | null {
  const t = (bruto ?? '').trim();
  if (t.length < 8) return null;
  const d = t.slice(0, 8);
  if (!soDigitos(d)) return null;
  // Depois do dia só pode vir a hora, os milésimos e o fuso.
  const resto = t.slice(8);
  for (const c of resto) if (!ehDigito(c) && !'.[]:+-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz '.includes(c)) return null;
  const ano = Number(d.slice(0, 4));
  const mes = Number(d.slice(4, 6));
  const dia = Number(d.slice(6, 8));
  if (ano < 1990 || ano > 2100 || mes < 1 || mes > 12 || dia < 1) return null;
  const noMes = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  if (dia > noMes) return null;
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
}

/**
 * O INSTANTE (ms desde 1970, UTC) de um campo de data-hora do OFX: `AAAAMMDD[HHMMSS[.xxx]][[±H[.MM]][:NOME]]` (FIN-R4-07). O
 * deslocamento entre colchetes é o do próprio arquivo (`[-3:BRT]`); sem ele, a norma do OFX manda ler em GMT. Só para COMPARAR
 * instantes — o dia que vai à tela continua o de `diaDe`. Ilegível = `null`.
 */
export function instanteDoOfx(bruto: string): number | null {
  const t = (bruto ?? '').trim();
  const dia = diaDe(t);
  if (!dia) return null;
  const hora = t.slice(8, 14);
  const h = soDigitos(hora) && hora.length === 6 ? hora : soDigitos(hora.slice(0, 4)) && hora.length >= 4 ? `${hora.slice(0, 4)}00` : '000000';
  const [hh, mm, ss] = [Number(h.slice(0, 2)), Number(h.slice(2, 4)), Number(h.slice(4, 6))];
  if (hh > 23 || mm > 59 || ss > 60) return null;
  let deslocamentoMin = 0;
  const abre = t.indexOf('[');
  if (abre >= 0) {
    const fecha = t.indexOf(']', abre);
    const dentro = t.slice(abre + 1, fecha > abre ? fecha : undefined).split(':')[0].trim();
    if (dentro) {
      const n = Number(dentro);
      if (!Number.isFinite(n) || Math.abs(n) > 14) return null;
      deslocamentoMin = Math.round(n * 60);
    }
  }
  const [a, m, d] = dia.split('-').map(Number);
  return Date.UTC(a, m - 1, d, hh, mm, ss) - deslocamentoMin * 60_000;
}

// ── os bytes em texto ───────────────────────────────────────────────────────────────────────────────────────────────

function decodificar(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return new TextDecoder('utf-8').decode(buf.subarray(3));
  const cabecalho = buf.subarray(0, 1024).toString('latin1').toUpperCase();
  const declarado = (chave: string): string => {
    const i = cabecalho.indexOf(chave);
    if (i < 0) return '';
    let j = i + chave.length;
    while (j < cabecalho.length && ' :="\''.includes(cabecalho[j])) j++;
    let k = j;
    while (k < cabecalho.length && !' \r\n"\'?>'.includes(cabecalho[k])) k++;
    return cabecalho.slice(j, k);
  };
  const encoding = declarado('ENCODING');
  const charset = declarado('CHARSET');
  if (encoding === 'UTF-8' || encoding === 'UTF8' || charset === 'UTF-8' || charset === 'UTF8') {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      return new TextDecoder('windows-1252').decode(buf); // diz UTF-8 e não é: banco que grava em 1252
    }
  }
  if (charset === '1252' || charset === 'WINDOWS-1252') return new TextDecoder('windows-1252').decode(buf);
  if (charset === 'ISO-8859-1' || charset === 'LATIN1' || charset === '8859-1') return buf.toString('latin1');
  // Sem charset útil (USASCII / NONE): UTF-8 se for válido; senão, o 1252 que os bancos daqui usam.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Troca `&amp;`, `&#231;` e afins. Um percurso só; entidade desconhecida fica como está. */
function semEntidades(s: string): string {
  if (!s.includes('&')) return s;
  let saida = '';
  let i = 0;
  while (i < s.length) {
    const a = s.indexOf('&', i);
    if (a < 0) {
      saida += s.slice(i);
      break;
    }
    saida += s.slice(i, a);
    const f = s.indexOf(';', a);
    if (f < 0 || f - a > 9) {
      saida += '&';
      i = a + 1;
      continue;
    }
    const nome = s.slice(a + 1, f);
    let troca: string | undefined = ENTIDADES[nome.toLowerCase()];
    if (troca === undefined && nome[0] === '#') {
      const hexa = nome[1] === 'x' || nome[1] === 'X';
      const cod = hexa ? parseInt(nome.slice(2), 16) : parseInt(nome.slice(1), 10);
      if (Number.isInteger(cod) && cod > 0 && cod <= 0x10ffff) troca = String.fromCodePoint(cod);
    }
    if (troca === undefined) {
      saida += '&';
      i = a + 1;
    } else {
      saida += troca;
      i = f + 1;
    }
  }
  return saida;
}

const limparCampo = (s: string) => semEntidades(s.slice(0, TETO_DO_CAMPO)).trim();

// ── a leitura ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Reconhece pelo começo do arquivo o que claramente não é OFX, para a tela dizer "ele veio em PDF". */
function motivoPeloComeco(buf: Buffer): MotivoDaRecusa | null {
  if (buf.length === 0) return 'vazio';
  const a = buf.subarray(0, 8).toString('latin1');
  if (a.startsWith('%PDF')) return 'pdf';
  if (a.startsWith('PK\u0003\u0004') || (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0)) return 'planilha';
  return null;
}

type Campos = Record<string, string>;

/** Lê o extrato. Recusa com `ArquivoRecusado` o que não for um OFX de conta corrente de uma conta só. */
export function lerOfx(buf: Buffer): ExtratoOfx {
  if (buf.length > LIMITE_DE_BYTES) throw new ArquivoRecusado('grande');
  const pelocomeco = motivoPeloComeco(buf);
  if (pelocomeco) throw new ArquivoRecusado(pelocomeco);

  const texto = decodificar(buf);
  // A tag <OFX> tem de existir: é ela que separa o extrato de um texto qualquer.
  const inicio = acharTag(texto, 'OFX');
  if (inicio < 0) throw new ArquivoRecusado('nao_ofx');

  const pilhaDeBlocos: string[] = [];
  // As contas do arquivo pela DUPLA banco + número (FIN-R3-09, rodada 3 do Financeiro, 29/11/2026): duas instituições com o mesmo
  // número de conta eram "uma conta" e as duas entravam na conta da última.
  const contas = new Set<string>();
  let banco = '';
  let contaBruta = '';
  let temCartao = false;
  let temConta = false;
  // O arquivo pode trazer mais de uma resposta da mesma conta (dois meses): o período vai do início mais antigo ao fim mais recente
  // e o saldo é o do INSTANTE mais recente (FIN-R3-14 — antes valia o da 1ª resposta, e "Último extrato" abria o mês anterior).
  // O período de CADA resposta se completa pelas datas dos lançamentos DELA antes de juntar o arquivo (FIN-R3-14, rodada 4: a
  // resposta de dezembro sem DTSTART/DTEND, junto da de novembro, ficava fora do período).
  let periodoDe: string | null = null;
  let periodoAte: string | null = null;
  type Resposta = { de: string | null; ate: string | null; dias: string[] };
  let resposta: Resposta = { de: null, ate: null, dias: [] };
  const fecharResposta = () => {
    const r = resposta;
    resposta = { de: null, ate: null, dias: [] };
    const dias = [...r.dias].sort();
    const de = r.de ?? dias[0] ?? null;
    const ate = r.ate ?? dias[dias.length - 1] ?? null;
    if (de && (periodoDe === null || de < periodoDe)) periodoDe = de;
    if (ate && (periodoAte === null || ate > periodoAte)) periodoAte = ate;
  };
  // Cada saldo com o próprio instante (`DTASOF` com hora e fuso — FIN-R4-07, rodada 4: duas posições no mesmo dia, a das 18h
  // primeiro no arquivo, e valia a das 08h).
  type Saldo = { centavos: number | null; em: string | null; instante: number | null; hora: string | null };
  const saldos: Saldo[] = [];
  let saldoAtual: Saldo | null = null;
  // As contas do arquivo com a agência declarada (FIN-R3-09, rodada 4: a mesma instituição e o mesmo número com agências
  // diferentes eram uma conta só). Sem agência num dos lados, vale o banco + número.
  const contasDoArquivo: { banco: string; agencia: string; digitos: string }[] = [];
  let agencia = '';
  const linhas: LinhaOfx[] = [];
  let recusadas = 0;
  let atual: Campos | null = null;
  let contaAtual: Campos | null = null;
  // Toda moeda declarada vale, não só a 1ª (FIN-R2-12: a 2ª resposta em dólar entrava somada).
  let moedaDiferente = false;
  let linhaEmOutraMoeda = false;
  // A retificação do banco (`<CORRECTFITID>` + `<CORRECTACTION>`, FIN-R3-08): REPLACE e DELETE com o FITID original seguem na
  // linha (`correcao`) e o serviço aplica; a correção incompleta ou com outra ação recusa o arquivo.
  let temRetificacao = false;

  const fecharConta = () => {
    if (!contaAtual) return;
    const id = (contaAtual.ACCTID ?? '').trim();
    if (id) {
      const bancoDaConta = (contaAtual.BANKID ?? '').trim().replace(/^0+(?=\d)/, '');
      const digitos = [...id].filter(ehDigito).join('') || id;
      const agenciaDaConta = [...(contaAtual.BRANCHID ?? '')].filter(ehDigito).join('').replace(/^0+(?=\d)/, '');
      contas.add(`${bancoDaConta}|${digitos}`);
      contasDoArquivo.push({ banco: bancoDaConta, agencia: agenciaDaConta, digitos });
      contaBruta = id;
      banco = bancoDaConta;
      if (agenciaDaConta) agencia = agenciaDaConta;
    }
    contaAtual = null;
  };
  const fecharSaldo = () => {
    if (saldoAtual) saldos.push(saldoAtual);
    saldoAtual = null;
  };
  const fecharLinha = () => {
    if (!atual) return;
    const campos = atual;
    atual = null;
    let correcao: LinhaOfx['correcao'];
    if (campos.CORRECTFITID !== undefined || campos.CORRECTACTION !== undefined) {
      const de = (campos.CORRECTFITID ?? '').trim().slice(0, 255);
      const acao = (campos.CORRECTACTION ?? '').trim().toUpperCase();
      if (de && (acao === 'REPLACE' || acao === 'DELETE')) correcao = { de, acao };
      else temRetificacao = true; // sem o FITID original ou com outra ação: não dá para aplicar
    }
    // A linha em OUTRA moeda (`<CURRENCY><CURSYM>USD`): o valor dela não é em real. (`<ORIGCURRENCY>` só informa a moeda de
    // origem — o valor já vem convertido para a do extrato.)
    if (campos.CURRENCY !== undefined && (campos.CURSYM ?? '').trim() && (campos.CURSYM ?? '').trim().toUpperCase() !== MOEDA_DO_EXTRATO)
      linhaEmOutraMoeda = true;
    const data = diaDe(campos.DTPOSTED ?? '');
    const valor = centavosDe(campos.TRNAMT ?? '');
    if (data === null || valor === null) {
      recusadas++;
      return;
    }
    if (linhas.length >= LIMITE_DE_LINHAS) throw new ArquivoRecusado('muitas_linhas');
    resposta.dias.push(data);
    linhas.push({
      tipo: (campos.TRNTYPE ?? '').trim().toUpperCase().slice(0, 16),
      data,
      valorCentavos: valor,
      fitid: (campos.FITID ?? '').trim().slice(0, 255),
      memo: campos.MEMO ?? '',
      nome: campos.NAME ?? '',
      numeroDoCheque: (campos.CHECKNUM ?? '').trim().slice(0, 32),
      instante: instanteDoLancamento(campos.DTPOSTED ?? ''),
      ...(correcao ? { correcao } : {}),
    });
  };

  let i = inicio;
  const n = texto.length;
  while (i < n) {
    const a = texto.indexOf('<', i);
    if (a < 0) break;
    // Comentário e CDATA do XML: pulam inteiros.
    if (texto.startsWith('<!--', a)) {
      const f = texto.indexOf('-->', a + 4);
      if (f < 0) break;
      i = f + 3;
      continue;
    }
    if (texto.startsWith('<?', a) || texto.startsWith('<!', a)) {
      const f = texto.indexOf('>', a + 2);
      if (f < 0) break;
      i = f + 1;
      continue;
    }
    const f = texto.indexOf('>', a + 1);
    if (f < 0) break;
    if (f - a > TETO_DA_TAG) {
      i = a + 1;
      continue;
    }
    const fecha = texto[a + 1] === '/';
    const nomeCru = texto.slice(a + (fecha ? 2 : 1), f);
    const autoFechada = nomeCru.endsWith('/');
    const nome = (autoFechada ? nomeCru.slice(0, -1) : nomeCru).trim().split(' ')[0].toUpperCase();
    i = f + 1;
    if (!nome) continue;

    if (fecha) {
      if (nome === 'STMTTRN') fecharLinha();
      else if (nome === 'STMTRS') {
        fecharLinha(); // o SGML que não fechou a última linha da resposta
        fecharResposta();
      }
      else if (nome === 'BANKACCTFROM' || nome === 'CCACCTFROM') fecharConta();
      else if (nome === 'LEDGERBAL') fecharSaldo();
      const p = pilhaDeBlocos.lastIndexOf(nome);
      if (p >= 0) pilhaDeBlocos.length = p;
      continue;
    }

    // Abertura de bloco.
    if (nome === 'STMTTRN') {
      fecharLinha(); // o SGML que não fechou a linha anterior
      atual = {};
      continue;
    }
    if (nome === 'BANKACCTFROM') {
      temConta = true;
      contaAtual = {};
      pilhaDeBlocos.push(nome);
      continue;
    }
    if (nome === 'CCACCTFROM' || nome === 'CCSTMTRS' || nome === 'CCSTMTTRNRS') {
      temCartao = true;
      if (nome === 'CCACCTFROM') contaAtual = {};
      pilhaDeBlocos.push(nome);
      continue;
    }
    if (nome === 'LEDGERBAL') {
      fecharSaldo(); // o SGML que não fechou o saldo anterior
      saldoAtual = { centavos: null, em: null, instante: null, hora: null };
    }
    if (nome === 'STMTRS') {
      fecharLinha();
      fecharResposta(); // a resposta anterior que o SGML não fechou
    }
    if (nome === 'LEDGERBAL' || nome === 'BANKTRANLIST' || nome === 'AVAILBAL' || nome === 'STMTRS' || nome === 'OFX') {
      pilhaDeBlocos.push(nome);
      continue;
    }

    // Campo de valor: o texto até a próxima tag (no XML e no SGML).
    let proxima = texto.indexOf('<', i);
    if (proxima < 0) proxima = n;
    let valor = texto.slice(i, Math.min(proxima, i + TETO_DO_CAMPO * 2));
    // CDATA no meio do valor: o conteúdo vale como texto.
    if (texto.startsWith('<![CDATA[', proxima) && valor.trim() === '') {
      const fimCdata = texto.indexOf(']]>', proxima);
      if (fimCdata > 0) {
        valor = texto.slice(proxima + 9, Math.min(fimCdata, proxima + 9 + TETO_DO_CAMPO));
        i = fimCdata + 3;
      }
    }
    const limpo = limparCampo(valor);

    if (atual) {
      if (atual[nome] === undefined) atual[nome] = limpo;
    } else if (contaAtual) {
      if (contaAtual[nome] === undefined) contaAtual[nome] = limpo;
    } else if (nome === 'CURDEF') {
      if (limpo.trim() && limpo.trim().toUpperCase() !== MOEDA_DO_EXTRATO) moedaDiferente = true;
    } else if (saldoAtual && pilhaDeBlocos.includes('LEDGERBAL')) {
      if (nome === 'BALAMT' && saldoAtual.centavos === null) saldoAtual.centavos = centavosDe(limpo);
      if (nome === 'DTASOF' && saldoAtual.em === null) {
        saldoAtual.em = diaDe(limpo);
        saldoAtual.instante = instanteDoOfx(limpo);
        const hhmm = limpo.trim().slice(8, 12);
        saldoAtual.hora = hhmm.length === 4 && [...hhmm].every(ehDigito) ? hhmm : null;
      }
    } else if (pilhaDeBlocos.includes('BANKTRANLIST')) {
      const dia = nome === 'DTSTART' || nome === 'DTEND' ? diaDe(limpo) : null;
      if (dia && nome === 'DTSTART' && resposta.de === null) resposta.de = dia;
      if (dia && nome === 'DTEND' && resposta.ate === null) resposta.ate = dia;
    }
  }
  fecharLinha();
  fecharConta();
  fecharSaldo();
  fecharResposta();

  if (temCartao && !temConta) throw new ArquivoRecusado('cartao');
  if (contas.size > 1) throw new ArquivoRecusado('varias_contas');
  // A mesma instituição e o mesmo número, mas agências DECLARADAS diferentes: são duas contas (FIN-R3-09, rodada 4).
  const agencias = new Set(contasDoArquivo.map((c) => c.agencia).filter(Boolean));
  if (agencias.size > 1) throw new ArquivoRecusado('varias_contas');
  if (moedaDiferente || linhaEmOutraMoeda) throw new ArquivoRecusado('moeda');
  if (temRetificacao) throw new ArquivoRecusado('retificacao');
  // O saldo do INSTANTE mais recente (data, hora e fuso do DTASOF); empate ou sem instante: vale o último do arquivo.
  let saldoCentavos: number | null = null;
  let saldoEm: string | null = null;
  let saldoInstante = -Infinity;
  let saldoHora: string | null = null;
  let saldoInstanteComHora: number | null = null;
  for (const s of saldos) {
    if (s.centavos === null) continue;
    // Só o dia (sem hora) vale o FIM do dia — a mesma regra dos saldos já gravados sem a hora (FIN-R4-07, rodada 5).
    const instante = s.instante == null ? -Infinity : s.hora ? s.instante : s.instante + 86_399_999;
    if (saldoCentavos === null || instante >= saldoInstante) {
      saldoCentavos = s.centavos;
      saldoEm = s.em;
      saldoInstante = instante;
      saldoHora = s.hora;
      saldoInstanteComHora = s.hora ? s.instante : null;
    }
  }
  const digitosDaConta = [...contaBruta].filter(ehDigito).join('');
  if (!digitosDaConta) throw new ArquivoRecusado('sem_conta');
  if (linhas.length === 0 && recusadas === 0 && saldoCentavos === null) throw new ArquivoRecusado('nao_ofx');

  // Banco que não informa o período: vale o primeiro e o último dia com lançamento (resolvido por resposta, acima).
  const resumo = (sal: string, texto: string) => createHmac('sha256', sal).update(texto).digest('hex');
  return {
    banco,
    finalDaConta: digitosDaConta.slice(-4),
    identidade: (sal: string) =>
      agencia ? `${resumo(sal, `conta|${banco}|${digitosDaConta}`)}:${resumo(sal, `agencia|${banco}|${agencia}`)}` : resumo(sal, `conta|${banco}|${digitosDaConta}`),
    periodoDe,
    periodoAte,
    saldoCentavos,
    saldoEm,
    saldoInstante: saldoInstanteComHora != null ? new Date(saldoInstanteComHora).toISOString() : null,
    saldoComHora: saldoHora != null && saldoHora < '2359',
    linhas,
    recusadas,
  };
}

/** A posição da tag `<NOME>` (sem diferenciar maiúscula) ou -1. Um percurso só. */
function acharTag(texto: string, nome: string): number {
  const alvo = `<${nome}`;
  let i = 0;
  while (i < texto.length) {
    const a = texto.indexOf('<', i);
    if (a < 0) return -1;
    if (texto.slice(a, a + alvo.length).toUpperCase() === alvo) {
      const c = texto[a + alvo.length];
      if (c === '>' || c === ' ' || c === '\r' || c === '\n' || c === '\t') return a;
    }
    i = a + 1;
  }
  return -1;
}
