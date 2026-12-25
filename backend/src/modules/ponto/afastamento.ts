import { BadRequestException, ConflictException } from '@nestjs/common';
import { somarDias } from '../../common/data';
import { ehDia } from '../../common/regras-escala';

// O AFASTAMENTO DE UMA PESSOA (LD-9 do leitor de documentos; protótipo `mockups/regem-leitor-de-documentos.html`, aba "Exame e
// atestado"). Para o ponto e para a folha bastam QUEM, O PRIMEIRO DIA E QUANTOS DIAS: o papel, a foto, a doença, o médico e o
// motivo não entram, e nada aqui passa pela IA. As regras e as frases, sem banco.
//
//   • os dias ESCALADOS do período saem abonados de uma vez, pelo ajuste que o ponto já tem (`ponto_ajuste`, tipo `abono`: a
//     palavra não diz que é de saúde); o dia que já está abonado fica como está, e o dia em que a pessoa marcou ponto é abonado
//     só no que faltou;
//   • o Regem soma os dias dos últimos 60. Passou de 15, lembra de avisar a contabilidade: do 16º dia em diante, pelo mesmo
//     motivo, é com a Previdência. É lembrete: o Regem não sabe o motivo e não decide nada.

/** De quantos dias pode ser um afastamento. */
export const MAIOR_AFASTAMENTO = 180;
/** A janela da soma e o que a empresa paga dentro dela. */
export const JANELA_DA_SOMA = 60;
export const DIAS_DA_EMPRESA = 15;
/** Com 30 dias ou mais, a volta pede o exame de retorno. */
export const DIAS_DO_RETORNO = 30;
/** O primeiro dia longe demais de hoje é engano de digitação. */
const LONGE_DE_HOJE = 366;

export const CODIGOS_DO_AFASTAMENTO = {
  invalido: 'AFASTAMENTO_INVALIDO',
  sobreposto: 'AFASTAMENTO_SOBREPOSTO',
  pessoa: 'AFASTAMENTO_SEM_PESSOA',
  foto: 'PONTO_SEM_FOTO_DO_ATESTADO',
} as const;

export const FRASES_DO_AFASTAMENTO = {
  pessoa: 'Não achei essa pessoa nesta loja.',
  foto: 'O ponto não guarda mais a foto do atestado. Anote só o primeiro dia e quantos dias.',
  dias: `Digite de 1 a ${MAIOR_AFASTAMENTO} dias.`,
  dia: 'Escolha o primeiro dia.',
  longe: 'O primeiro dia está a mais de um ano de hoje. Confira a data.',
  secullum: 'O ponto desta loja é na Secullum: o abono se lança lá também.',
  suporte: 'Só o presidente e a gerência da loja veem os afastamentos. O suporte vê com o acesso total, que o presidente libera.',
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invalido = (message: string) => new BadRequestException({ message, code: CODIGOS_DO_AFASTAMENTO.invalido });

export interface Periodo {
  /** AAAA-MM-DD. */
  primeiroDia: string;
  dias: number;
}
export interface PedidoDeAfastamento extends Periodo {
  colaboradorId: string;
}

export const ultimoDia = (p: Periodo): string => somarDias(p.primeiroDia, p.dias - 1);
/** O dia seguinte ao último: quando a pessoa volta. */
export const diaDaVolta = (p: Periodo): string => somarDias(p.primeiroDia, p.dias);

/** Só os campos conhecidos (V158); o de fora é recusado com o nome, antes de qualquer leitura. */
export function soOsCampos(dto: unknown, aceitos: readonly string[]): Record<string, unknown> {
  if (dto === null || typeof dto !== 'object' || Array.isArray(dto)) throw invalido('Informe quem, o primeiro dia e quantos dias.');
  const fora = Object.keys(dto).find((k) => !aceitos.includes(k));
  if (fora !== undefined) throw invalido(`Campo que o afastamento não usa: "${fora}". Vão só quem, o primeiro dia e quantos dias.`);
  return dto as Record<string, unknown>;
}

/**
 * O pedido, conferido: quem, o primeiro dia (uma data que existe, a até um ano de hoje) e quantos dias (inteiro, de 1 a 180).
 * `daConsulta` = veio na URL (a prévia): a quantidade chega como texto.
 */
export function lerPedido(dto: unknown, hoje: string, daConsulta = false): PedidoDeAfastamento {
  const d = soOsCampos(dto, ['colaboradorId', 'primeiroDia', 'dias']);
  if (typeof d.colaboradorId !== 'string' || !UUID.test(d.colaboradorId)) throw invalido('Escolha quem.');
  if (!ehDia(d.primeiroDia)) throw invalido(FRASES_DO_AFASTAMENTO.dia);
  const dias = daConsulta && typeof d.dias === 'string' && /^\d{1,3}$/.test(d.dias) ? Number(d.dias) : d.dias;
  if (typeof dias !== 'number' || !Number.isInteger(dias) || dias < 1 || dias > MAIOR_AFASTAMENTO) throw invalido(FRASES_DO_AFASTAMENTO.dias);
  if (d.primeiroDia < somarDias(hoje, -LONGE_DE_HOJE) || d.primeiroDia > somarDias(hoje, LONGE_DE_HOJE)) throw invalido(FRASES_DO_AFASTAMENTO.longe);
  return { colaboradorId: d.colaboradorId.toLowerCase(), primeiroDia: d.primeiroDia, dias };
}

/** O período da lista: o que foi pedido ou, sem nada, dos últimos 60 dias em diante. */
export function lerPeriodoDaLista(dto: unknown, hoje: string): { de: string; ate: string | null; colaboradorId: string | null } {
  const d = soOsCampos(dto ?? {}, ['de', 'ate', 'colaboradorId']);
  const dia = (v: unknown): string | null => {
    if (v === undefined || v === '') return null;
    if (!ehDia(v)) throw invalido('O período vai como AAAA-MM-DD.');
    return v;
  };
  const de = dia(d.de) ?? somarDias(hoje, -JANELA_DA_SOMA);
  const ate = dia(d.ate);
  if (ate && ate < de) throw invalido('O período termina antes de começar.');
  if (d.colaboradorId !== undefined && d.colaboradorId !== '' && !(typeof d.colaboradorId === 'string' && UUID.test(d.colaboradorId))) throw invalido('Escolha quem.');
  return { de, ate, colaboradorId: d.colaboradorId ? String(d.colaboradorId).toLowerCase() : null };
}

// ── as datas e a soma ──

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
export const diaBr = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export const emDias = (n: number): string => plural(n, 'dia', 'dias');

/** Dois períodos dividem algum dia? */
export const seCruzam = (a: Periodo, b: Periodo): boolean => a.primeiroDia <= ultimoDia(b) && b.primeiroDia <= ultimoDia(a);

/**
 * A soma de um afastamento com os anteriores dos últimos 60 dias: entra INTEIRO cada um que ainda tinha algum dia dentro dos 60
 * antes do primeiro dia deste. `antigos` = um deles começou antes da janela (a frase muda: já não são "dias nos últimos 60").
 */
export function somaDos60(alvo: Periodo, outros: readonly Periodo[]): { dias: number; antigos: boolean } {
  const inicio = somarDias(alvo.primeiroDia, -JANELA_DA_SOMA);
  const antes = outros.filter((o) => ultimoDia(o) < alvo.primeiroDia && ultimoDia(o) >= inicio);
  return { dias: antes.reduce((s, o) => s + o.dias, alvo.dias), antigos: antes.some((o) => o.primeiroDia < inicio) };
}

/** Quanto antes do primeiro dia um afastamento ainda pode entrar na soma (o maior, terminando no começo da janela). */
export const ALCANCE_PARA_TRAS = JANELA_DA_SOMA + MAIOR_AFASTAMENTO;

export interface ContaDoAfastamento {
  ultimoDia: string;
  volta: string;
  soma60: number;
  passaDe15: boolean;
  titulo: string;
  texto: string;
}

/** As duas linhas que a tela mostra, com as contas. `outros` = os que já estão anotados para a mesma pessoa. */
export function contaDoAfastamento(novo: Periodo, outros: readonly Periodo[]): ContaDoAfastamento {
  const fim = ultimoDia(novo);
  const volta = diaDaVolta(novo);
  const soma = somaDos60(novo, outros);
  // Anotado fora de ordem: um afastamento que já estava anotado, depois deste, pode passar dos 15 por causa dele.
  const depois = outros
    .filter((o) => o.primeiroDia > fim && somaDos60(o, [...outros, novo]).dias > DIAS_DA_EMPRESA && somaDos60(o, outros).dias <= DIAS_DA_EMPRESA)
    .sort((a, b) => a.primeiroDia.localeCompare(b.primeiroDia))[0];
  const passa = soma.dias > DIAS_DA_EMPRESA;
  const texto = [
    novo.dias === 1 ? `Fica fora em ${diaBr(novo.primeiroDia)}.` : `Fica fora de ${diaBr(novo.primeiroDia)} a ${diaBr(fim)}.`,
    `Volta ${diaBr(volta)}.`,
    soma.antigos
      ? `Com este, são ${emDias(soma.dias)}, contando os afastamentos dos últimos ${JANELA_DA_SOMA}.`
      : `Com este, ${soma.dias === 1 ? 'é' : 'são'} ${emDias(soma.dias)} nos últimos ${JANELA_DA_SOMA}.`,
    passa || depois
      ? `${depois && !passa ? `O de ${diaBr(depois.primeiroDia)}, já anotado, passa de ${DIAS_DA_EMPRESA} dias com este. ` : ''}Se for pelo mesmo motivo, do ${
          DIAS_DA_EMPRESA + 1
        }º dia em diante é com a Previdência: avise a contabilidade antes disso.`
      : '',
    novo.dias >= DIAS_DO_RETORNO ? 'Na volta, precisa do exame de retorno.' : '',
  ];
  return {
    ultimoDia: fim,
    volta,
    soma60: soma.dias,
    passaDe15: passa || !!depois,
    titulo: passa || depois ? `Passa de ${DIAS_DA_EMPRESA} dias em ${JANELA_DA_SOMA}` : `${emDias(novo.dias)} de afastamento`,
    texto: texto.filter(Boolean).join(' '),
  };
}

// ── os dias da escala que saem abonados ──

/** O que o espelho do ponto diz de um dia. */
export interface DiaDoPonto {
  data: string;
  esperadoMin: number;
  trabalhadoMin: number;
  abonoMin: number;
  marcacoes: ReadonlyArray<{ desconsiderada?: boolean }>;
}
export interface AbonosDoPeriodo {
  /** Os dias com turno na escala. */
  escalados: string[];
  /** O que entra no ponto: `minutos` nulo = a jornada do dia (acompanha a escala); com número, só o que faltou. */
  abonar: Array<{ data: string; minutos: number | null }>;
  jaAbonados: string[];
  /** Escalados em que a pessoa marcou ponto: abona só o que faltou, e quem cuida do ponto confere. */
  comMarcacao: string[];
}

/** Quais dias o afastamento abona: os escalados, e nada mais. */
export function abonosDoPeriodo(p: Periodo, dias: readonly DiaDoPonto[]): AbonosDoPeriodo {
  const r: AbonosDoPeriodo = { escalados: [], abonar: [], jaAbonados: [], comMarcacao: [] };
  const fim = ultimoDia(p);
  for (const d of [...dias].sort((a, b) => a.data.localeCompare(b.data))) {
    if (d.data < p.primeiroDia || d.data > fim || !(d.esperadoMin > 0)) continue;
    r.escalados.push(d.data);
    if (d.abonoMin >= d.esperadoMin) {
      r.jaAbonados.push(d.data);
      continue;
    }
    const marcou = d.marcacoes.some((m) => !m.desconsiderada);
    if (marcou) r.comMarcacao.push(d.data);
    const falta = d.esperadoMin - d.trabalhadoMin - d.abonoMin;
    if (falta <= 0) continue;
    r.abonar.push({ data: d.data, minutos: falta === d.esperadoMin ? null : falta });
  }
  return r;
}

/** Até quantos dias a frase diz um por um. */
const DIAS_NA_FRASE = 5;
const lista = (dias: string[]): string => {
  const ds = dias.map((d) => diaBr(d).slice(0, 5));
  return ds.length < 2 ? ds.join('') : `${ds.slice(0, -1).join(', ')} e ${ds[ds.length - 1]}`;
};
const quais = (dias: string[]): string => (dias.length <= DIAS_NA_FRASE ? `: ${lista(dias)}` : '');

/** O que acontece (ou aconteceu) no ponto, em uma linha para a tela. */
export function fraseDoPonto(a: AbonosDoPeriodo, naSecullum = false): string {
  const partes: string[] = [];
  if (!a.escalados.length) partes.push('Nenhum desses dias está na escala: o ponto não muda.');
  else if (a.abonar.length) partes.push(`O ponto abona ${plural(a.abonar.length, 'dia escalado', 'dias escalados')}${quais(a.abonar.map((x) => x.data))}.`);
  if (a.jaAbonados.length) partes.push(`${plural(a.jaAbonados.length, 'dia já estava abonado', 'dias já estavam abonados')}${quais(a.jaAbonados)}.`);
  if (a.comMarcacao.length)
    partes.push(`Tem marcação em ${a.comMarcacao.length <= DIAS_NA_FRASE ? lista(a.comMarcacao) : emDias(a.comMarcacao.length)}: abona só o que faltou. Confira o ponto.`);
  if (naSecullum) partes.push(FRASES_DO_AFASTAMENTO.secullum);
  return partes.join(' ');
}

/** A justificativa que vai em cada ajuste: o período, nunca o motivo (ninguém escreve texto livre aqui). */
export function justificativaDoAfastamento(p: Periodo): string {
  return p.dias === 1 ? `Afastamento de 1 dia (${diaBr(p.primeiroDia)})` : `Afastamento de ${p.dias} dias (${diaBr(p.primeiroDia)} a ${diaBr(ultimoDia(p))})`;
}

/** O aviso depois de anotar (o texto do protótipo). */
export function avisoDeAnotado(p: Periodo, abonados: number, jaAnotado: boolean): string {
  if (jaAnotado)
    return `Esse afastamento já estava anotado: ${emDias(p.dias)}, a partir de ${diaBr(p.primeiroDia)}.${
      abonados ? ` O ponto abonou mais ${plural(abonados, 'dia escalado', 'dias escalados')}.` : ' Nada mudou.'
    }`;
  return `Anotado: ${emDias(p.dias)}, a partir de ${diaBr(p.primeiroDia)}. ${abonados ? 'O ponto abona os dias escalados.' : 'O ponto não mudou.'}`;
}

/** O período já tem um afastamento anotado: 409 com o que está lá e como continuar. */
export function recusaPorCruzar(nome: string, outro: Periodo): ConflictException {
  const fim = ultimoDia(outro);
  const quando = outro.dias === 1 ? `em ${diaBr(outro.primeiroDia)}` : `de ${diaBr(outro.primeiroDia)} a ${diaBr(fim)}`;
  return new ConflictException({
    message: `${nome} já tem um afastamento anotado ${quando}. Se o papel novo continua esse, anote a partir de ${diaBr(diaDaVolta(outro))}.`,
    code: CODIGOS_DO_AFASTAMENTO.sobreposto,
    details: { primeiroDia: outro.primeiroDia, ultimoDia: fim, dias: outro.dias },
  });
}

/**
 * O campo da foto do atestado saiu do ajuste do ponto (LD-9). O `ValidationPipe` descarta calado o que não está no DTO: aqui o
 * corpo CRU é conferido, e quem mandar a foto recebe o motivo — nada é gravado.
 */
export function recusarFotoDoAtestado(corpo: unknown): void {
  if (corpo !== null && typeof corpo === 'object' && Object.prototype.hasOwnProperty.call(corpo, 'atestadoRef'))
    throw new BadRequestException({ message: FRASES_DO_AFASTAMENTO.foto, code: CODIGOS_DO_AFASTAMENTO.foto });
}
