import { ADICIONAL_NOTURNO_PCT, arred, brutoSemReducao, custoPorHora, vezesAHora } from '../../common/conta-do-turno';
import { dataNoFusoDaLoja } from '../../common/data';
import { ehDiaUtil } from '../../common/dia-util';
import { duracaoPaga, limitesDoTurno, type Falta, type TurnoConvocado } from '../../common/horas-das-batidas';
import { faixasUsadas, tabelaDoAcumulado, tabelaPorExtenso, type TabelaDoInss } from '../../common/inss-do-mes';
import {
  APessoa,
  aPessoa,
  daPessoa,
  diaComAno,
  diaCurto,
  diaEHoraNaLoja,
  horaNoFusoDaLoja,
  horarioCurto,
  primeiroNomeDe,
  quemComPerfil,
  variavel,
  type PorQueSemModelo,
} from '../convocacao/textos';
import { salarioMinimoNaData } from '../../common/salario-minimo';
import { listaComE } from '../contrato/textos/comum';
import { horaCurta, horasPorExtenso, reais } from '../vaga-clt/conferencia-da-vaga';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS TEXTOS DA CONTA DO DIA (frente 3 da contratação, fase 8; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Conta do dia"). Funções PURAS: a lista, a gaveta, o histórico, o recibo, o WhatsApp e a página da pessoa mostram as frases que
// saem daqui (a tela não monta frase — V74). Os literais são os do protótipo (C:nn = a linha do recorte da aba); o que não está
// nele vai marcado [proposta].

export const SITUACOES_DA_CONTA = ['esperando_ponto', 'marcacao_faltando', 'para_conferir', 'conferida', 'paga', 'recibo_confirmado'] as const;
export type SituacaoDaConta = (typeof SITUACOES_DA_CONTA)[number];
export type TipoDaConta = 'turno' | 'multa';
export type MotivoDaEspera =
  | 'turno_por_vir'
  | 'nao_lido'
  | 'fora_da_secullum'
  | 'servidor_sem_contato'
  | 'ponto_desligado'
  | 'sem_valor_da_hora';
export type FonteDaConta = 'regem' | 'secullum';

/** As situações da lista e o selo da gaveta (C:32–38, C:72–78). */
export const ROTULOS_DAS_SITUACOES_DA_CONTA: Record<SituacaoDaConta, string> = {
  esperando_ponto: 'Esperando o ponto',
  marcacao_faltando: 'Marcação faltando',
  para_conferir: 'Para conferir',
  conferida: 'Conferida',
  paga: 'Paga',
  recibo_confirmado: 'Recibo confirmado',
};

/** O vazio da lista (C:43). */
export const VAZIO_DAS_CONTAS = {
  titulo: 'Nenhuma conta neste período',
  texto: 'A conta nasce de cada convocação aceita e sai das marcações do ponto.',
};

const funcaoDe = (f: unknown): string => String(f ?? '').trim() || 'Colaborador';
/** "à Ana" / "ao Igor" / "para Igor". */
export function aA(nome: unknown, sexo: unknown): string {
  return `${sexo === 'F' ? 'à' : sexo === 'M' ? 'ao' : 'para'} ${primeiroNomeDe(nome)}`;
}
/** "ela" / "ele" / o primeiro nome. */
function ela(nome: unknown, sexo: unknown): string {
  return sexo === 'F' ? 'ela' : sexo === 'M' ? 'ele' : primeiroNomeDe(nome);
}
/** "pela Ana" / "pelo Igor" / "por Igor". */
export function pelaPessoa(nome: unknown, sexo: unknown): string {
  return `${sexo === 'F' ? 'pela' : sexo === 'M' ? 'pelo' : 'por'} ${primeiroNomeDe(nome)}`;
}

// ── A lista (C:31–68) ──

/** O rótulo da linha (C:47–51, C:56, C:61, C:66). Sem o recibo no WhatsApp, e a dúvida com o recibo confirmado: [proposta]. */
export function rotuloDaConta(p: { situacao: SituacaoDaConta; duvidaAberta: boolean; reciboEnvio: string | null; nome: unknown; sexo: unknown }): string {
  const duvida = `${aPessoa(p.nome, p.sexo)} tem uma dúvida`;
  switch (p.situacao) {
    case 'conferida':
      return 'Conferida · falta pagar';
    case 'paga':
      if (p.duvidaAberta) return `Paga · ${duvida}`;
      if (p.reciboEnvio === 'incerto') return 'Paga · recibo sem confirmação';
      return p.reciboEnvio === null || p.reciboEnvio === 'enviado' || p.reciboEnvio === 'reservado' ? 'Paga · recibo mandado' : 'Paga · recibo não saiu';
    case 'recibo_confirmado':
      return p.duvidaAberta ? `Recibo confirmado · ${duvida}` : 'Recibo confirmado';
    default:
      return ROTULOS_DAS_SITUACOES_DA_CONTA[p.situacao];
  }
}

/** O selo da gaveta (C:72–78): a situação ou, com a dúvida aberta, "Dúvida da Ana". */
export function seloDaConta(p: { situacao: SituacaoDaConta; duvidaAberta: boolean; nome: unknown; sexo: unknown }): string {
  return p.duvidaAberta ? `Dúvida ${daPessoa(p.nome, p.sexo)}` : ROTULOS_DAS_SITUACOES_DA_CONTA[p.situacao];
}

/** "Ana Lima · ter., 19/01/2027 · 10h às 19h" (C:45). */
export function tituloDaConta(nome: unknown, data: string, inicio: string, fim: string): string {
  return `${String(nome ?? '').trim()} · ${diaComAno(data)} · ${horarioCurto(inicio, fim)}`;
}

const NOME_DA_BATIDA: Record<'entrada' | 'saida', string> = { entrada: 'entrada', saida: 'saída' };

/** O que falta no meio da frase da lista (C:60): "falta a saída de dom., 17/01: a conta espera a marcação". */
export function faltaNaFrase(f: Falta): string {
  if (f.tipo === 'nenhuma') return 'nenhuma marcação do turno: a conta espera o ponto';
  if (f.tipo === 'fora_de_ordem') return `as marcações de ${diaCurto(f.dia)} não fecham: a conta espera a correção`;
  return `falta a ${NOME_DA_BATIDA[f.tipo]} de ${diaCurto(f.dia)}: a conta espera a marcação`;
}

export interface DetalheDaConta {
  tipo: TipoDaConta;
  situacao: SituacaoDaConta;
  funcao: unknown;
  nome: unknown;
  sexo: unknown;
  motivoEspera: MotivoDaEspera | null;
  falta: Falta | null;
  minDia: number | null;
  minNoite: number | null;
  brutoCentavos: number | null;
  liquidoCentavos: number | null;
  multaCentavos: number | null;
  pagarAte: string | null;
  aceitaEm: Date | null;
  pagoEm: Date | null;
  semContatoDesde: Date | null;
  fuso: string | null;
}

/** A 2ª linha da lista (C:46, C:55, C:60, C:65); os motivos da espera e a multa são [proposta]. */
export function detalheDaConta(p: DetalheDaConta): string {
  const f = funcaoDe(p.funcao);
  if (p.tipo === 'multa')
    return (
      `${f} · turno desmarcado sem justo motivo · multa de ${reais(p.multaCentavos ?? 0)}` +
      (p.pagoEm ? ` · paga ${diaCurto(dataNoFusoDaLoja(p.pagoEm, p.fuso))}` : p.pagarAte ? ` · pagar até ${diaCurto(p.pagarAte)}` : '')
    );
  if (p.situacao === 'esperando_ponto') return `${f} · ${esperandoNaFrase(p)}`;
  if (p.situacao === 'marcacao_faltando') return `${f} · ${faltaNaFrase(p.falta ?? { tipo: 'nenhuma' })}`;
  const turno = p.minNoite ? 'noite' : `dia de ${horasPorExtenso((p.minDia ?? 0) / 60)}`;
  const partes = [f, turno, `bruto ${reais(p.brutoCentavos ?? 0)}`];
  if (p.liquidoCentavos !== null) partes.push(`líquido ${reais(p.liquidoCentavos)}`);
  if (p.pagoEm) partes.push(`paga ${diaCurto(dataNoFusoDaLoja(p.pagoEm, p.fuso))}`);
  return partes.join(' · ');
}

/** Por que a conta ainda espera o ponto (C:65 é o turno por vir; os outros são [proposta]). "Não li" nunca vira "sem batida". */
export function esperandoNaFrase(p: Pick<DetalheDaConta, 'motivoEspera' | 'nome' | 'sexo' | 'aceitaEm' | 'semContatoDesde' | 'fuso'>): string {
  switch (p.motivoEspera) {
    case 'nao_lido':
      return 'o turno acabou; a Secullum ainda não leu o dia';
    case 'fora_da_secullum':
      return `${aPessoa(p.nome, p.sexo)} não está na Secullum: cadastre o CPF e o PIS ${p.sexo === 'F' ? 'dela' : p.sexo === 'M' ? 'dele' : 'da pessoa'} e a digital no relógio`;
    case 'servidor_sem_contato':
      return `o servidor da loja não manda o ponto${p.semContatoDesde ? ` desde ${diaEHoraNaLoja(p.semContatoDesde, p.fuso)}` : ''}`;
    case 'ponto_desligado':
      return 'o ponto do Regem está desligado nesta loja';
    case 'sem_valor_da_hora':
      return 'a convocação não tem o valor da hora';
    default:
      return `convocação aceita${p.aceitaEm ? ` em ${diaCurto(dataNoFusoDaLoja(p.aceitaEm, p.fuso))}` : ''} · a conta sai das marcações do ponto`;
  }
}

// ── A gaveta: o turno e as marcações (C:80–104) ──

/** "10h às 19h, intervalo das 14h às 15h" (C:82, e o "Turno" do recibo). */
export function horarioDaConta(t: { inicio: string; fim: string; pausaInicio?: string | null; pausaFim?: string | null }): string {
  const base = horarioCurto(t.inicio, t.fim);
  return t.pausaInicio && t.pausaFim ? `${base}, intervalo das ${horarioCurto(t.pausaInicio, t.pausaFim)}` : base;
}

export const ROTULO_DA_MARCACAO: Record<string, string> = {
  entrada: 'entrada',
  saida_intervalo: 'saída para o intervalo',
  volta: 'volta do intervalo',
  saida: 'saída',
};

const CAMINHO_DO_PONTO = 'Pessoas › Gerenciamento de ponto';

/** O bloco da marcação que falta (C:102–104): o título, onde incluir e o que acontece depois. O da Secullum é [proposta]. */
export function textosDaFalta(f: Falta, fonte: FonteDaConta): { titulo: string; texto: string; depois: string } {
  const depois =
    'Com a marcação, a conta volta para "Para conferir". O pagamento espera até lá; quantas horas cabem no "imediato" fica a ' +
    'confirmar com a contabilidade.';
  const naSecullum = 'O ponto desta loja é batido no relógio da Secullum:';
  const releitura = 'O Regem lê de novo em alguns minutos.';
  if (f.tipo === 'nenhuma')
    return {
      titulo: 'Nenhuma marcação do turno',
      texto:
        fonte === 'secullum'
          ? `Sem elas, o Regem não faz a conta. ${naSecullum} inclua as marcações na Secullum, com o motivo. ${releitura}`
          : `Sem elas, o Regem não faz a conta. Inclua as marcações em ${CAMINHO_DO_PONTO} › "Incluir marcação", com a justificativa.`,
      depois,
    };
  if (f.tipo === 'fora_de_ordem')
    return {
      titulo: `As marcações de ${diaCurto(f.dia)} não fecham`,
      texto:
        fonte === 'secullum'
          ? `Há duas marcações seguidas do mesmo lado, e o Regem não faz a conta. ${naSecullum} corrija na Secullum, com o motivo. ${releitura}`
          : 'Há duas marcações seguidas do mesmo lado, e o Regem não faz a conta. Inclua a que falta, ou desconsidere a repetida, em ' +
            `${CAMINHO_DO_PONTO}, com a justificativa.`,
      depois,
    };
  const qual = NOME_DA_BATIDA[f.tipo];
  return {
    titulo: `Falta a ${qual} de ${diaCurto(f.dia)}`,
    texto:
      fonte === 'secullum'
        ? `Sem ela, o Regem não faz a conta. ${naSecullum} inclua a ${qual} na Secullum, com o motivo. ${releitura}`
        : `Sem ela, o Regem não faz a conta. Inclua a ${qual} em ${CAMINHO_DO_PONTO} › "Incluir marcação", com a justificativa.`,
    depois,
  };
}

/** O aviso do Mister que já saiu (C:103) — só com a entrega que deu certo (V39). Com outro destino, a frase [proposta]. */
export function avisoDoMister(destino: 'gerente' | 'outro' | null): string | null {
  if (destino === 'gerente') return 'O aviso "Ponto esquecido" do Mister já foi ao gerente.';
  return destino === 'outro' ? 'O aviso "Ponto esquecido" do Mister já saiu.' : null;
}

/** Os avisos que não travam a conta [proposta]. */
export function textoDoAviso(
  a: { codigo: string; minutos?: number },
  d: { turno: TurnoConvocado; fonte: FonteDaConta; primeiraEntrada?: string; ultimaSaida?: string },
): string {
  const n = a.minutos ?? 0;
  const tempo = n < 60 ? `${n} min` : horasPorExtenso(n / 60);
  switch (a.codigo) {
    case 'sem_intervalo': {
      const l = limitesDoTurno(d.turno);
      const de = horaCurta((d.primeiraEntrada ?? l.inicio).slice(11, 16));
      const ate = horaCurta((d.ultimaSaida ?? l.fim).slice(11, 16));
      const onde = d.fonte === 'secullum' ? 'na Secullum' : `em ${CAMINHO_DO_PONTO}`;
      return `Sem a marcação do intervalo: a conta paga o turno inteiro, das ${de} às ${ate}. Se houve intervalo, inclua as duas marcações ${onde}.`;
    }
    case 'alem_do_convocado':
      return `Trabalhou ${tempo} além do horário convocado.`;
    case 'aquem_do_convocado':
      return `${tempo} a menos que o horário convocado.`;
    case 'hora_extra':
      return `Passou de 8 h no dia: ${tempo} com 50% a mais (CLT, art. 59 §1º). A base da hora extra fica a confirmar com a contabilidade.`;
    default:
      return '';
  }
}

/** As horas da noite da Secullum não batem com as batidas: só para conferir, nunca trava [proposta]. */
export function textoDasNoturnas(daSecullumMin: number, minNoite: number, pagosMin: number): string {
  const h = (m: number) => horasPorExtenso(m / 60);
  return (
    `As horas da noite da Secullum (${h(daSecullumMin)}) não batem com as batidas (${h(minNoite)} de relógio, ${h(pagosMin)} ` +
    'pagas). Confira o cartão na Secullum.'
  );
}

// ── As parcelas (C:105–128) ──

export type CodigoDaParcela =
  | 'horas'
  | 'periculosidade'
  | 'adicional'
  | 'extra'
  | 'dsr'
  | 'ferias'
  | 'terco'
  | 'decimo'
  | 'bruto'
  | 'inss'
  | 'vale'
  | 'liquido'
  | 'fgts'
  | 'multa';

/** O desconto do vale que a gaveta, a nota e o recibo mostram (o `ValeDaConta` de `vale-da-conta.ts`). */
export interface DescontoDoValeNaConta {
  valeCentavos: number | null;
  percentual: number;
  baseCentavos: number;
  descontoCentavos: number;
  congelado: boolean;
}

/** A conta curta da linha do vale: "6% de R$ 400,00 (as horas), até o vale de R$ 10,00". */
export function contaDoDesconto(v: DescontoDoValeNaConta): string {
  if (!v.valeCentavos) return v.congelado ? 'nenhum vale creditado até o pagamento' : 'nenhum vale creditado para este turno';
  if (!v.percentual) return 'a loja não desconta o vale (0% nos ajustes da contratação)';
  return `${v.percentual}% de ${reais(v.baseCentavos)} (as horas, sem os adicionais), até o vale de ${reais(v.valeCentavos)}`;
}
export interface ParcelaDaConta {
  codigo: CodigoDaParcela;
  rotulo: string;
  conta: string;
  valorCentavos: number | null;
  sinal: '+' | '-';
}

/** Os números da conta calculada que os textos leem. */
export interface NumerosDaConta {
  minDia: number;
  minNoite: number;
  minExtraDia: number;
  minExtraNoite: number;
  horaDiaCentavos: number;
  horaNoiteCentavos: number | null;
  horas: number;
  /** 30 para o entregador de moto; 0 para os outros. */
  periculosidadePct: number;
  periculosidade: number;
  adicional: number;
  extra: number;
  dsr: number;
  ferias: number;
  terco: number;
  decimo: number;
  bruto: number;
  fgts: number;
}

/** O valor das horas pagas da noite, já com a periculosidade de quem tem (a base dos 20%: TST, SDI-1, OJ 259). */
const horasDaNoite = (n: NumerosDaConta): number => arred(n.horaDiaCentavos * (100 + n.periculosidadePct) * 8 * n.minNoite, 420 * 100);
/** Os 20% da noite do turno, na mesma conta do `brutoDoTurno` (o recibo usa a mesma). */
export const vintePorCentoDaNoite = (n: NumerosDaConta): number =>
  arred(n.horaDiaCentavos * (100 + n.periculosidadePct) * 8 * n.minNoite * ADICIONAL_NOTURNO_PCT, 420 * 100 * 100);
/** O adicional veio da hora da noite do contrato (maior que os 20%). */
const noiteDoContrato = (n: NumerosDaConta): boolean =>
  n.minNoite > 0 && n.adicional > vintePorCentoDaNoite(n);

/** As linhas das parcelas com a conta de cada uma, o bruto, o INSS, o líquido e o FGTS. */
export function parcelasDaGaveta(n: NumerosDaConta, inss: number, liquido: number, vale?: DescontoDoValeNaConta | null): ParcelaDaConta[] {
  const p = (codigo: CodigoDaParcela, rotulo: string, conta: string, valorCentavos: number | null, sinal: '+' | '-' = '+'): ParcelaDaConta => ({
    codigo, rotulo, conta, valorCentavos, sinal,
  });
  const hora = reais(n.horaDiaCentavos);
  const pelaNoite = `${duracaoPaga(0, n.minNoite)} pagos pelas ${horasPorExtenso(n.minNoite / 60)} de relógio da noite`;
  const asHoras = !n.minNoite
    ? `${horasPorExtenso(n.minDia / 60)} × ${hora}`
    : `(${n.minDia ? `${horasPorExtenso(n.minDia / 60)} de dia + ` : ''}${pelaNoite}) × ${hora}`;
  const base = n.horas + n.periculosidade + n.adicional + n.extra;
  const oQue = n.extra > 0 || n.periculosidade > 0 ? 'horas + adicionais' : 'horas + adicional';
  const extras = n.minExtraDia + n.minExtraNoite;
  const out = [p('horas', 'Horas', asHoras, n.horas)];
  if (n.periculosidade > 0)
    out.push(p('periculosidade', `Periculosidade (${n.periculosidadePct}%)`, `${n.periculosidadePct}% de ${reais(n.horas)}, pelo trabalho em moto`, n.periculosidade));
  if (!n.minNoite) out.push(p('adicional', 'Adicional noturno', 'nenhuma hora entre 22h e 5h', null));
  else if (noiteDoContrato(n))
    out.push(p('adicional', 'Adicional noturno', `a hora da noite do contrato, ${reais(n.horaNoiteCentavos ?? 0)}, maior que os ${ADICIONAL_NOTURNO_PCT}%`, n.adicional));
  else out.push(p('adicional', 'Adicional noturno', `${ADICIONAL_NOTURNO_PCT}% de ${reais(horasDaNoite(n))} (as horas pagas da noite${n.periculosidade > 0 ? ', com a periculosidade' : ''})`, n.adicional));
  if (n.extra > 0) out.push(p('extra', 'Hora extra (50%)', `${extras < 60 ? `${extras} min` : horasPorExtenso(extras / 60)} além de 8 h no dia`, n.extra));
  out.push(
    p('dsr', 'DSR', `1/6 de ${reais(base)} (${oQue})`, n.dsr),
    p('ferias', 'Férias', `1/12 de ${reais(base + n.dsr)} (${oQue} + DSR)`, n.ferias),
    p('terco', '1/3 de férias', `1/3 de ${reais(n.ferias)}`, n.terco),
    p('decimo', '13º', `1/12 de ${reais(base + n.dsr)}`, n.decimo),
    p('bruto', 'Bruto', 'a soma das parcelas', n.bruto),
    p('inss', 'INSS', 'pelo acumulado do mês (abaixo)', inss, '-'),
    ...(vale ? [p('vale', 'Vale-transporte', contaDoDesconto(vale), vale.descontoCentavos > 0 ? vale.descontoCentavos : null, '-')] : []),
    p('liquido', 'Líquido', 'o que vai no Pix', liquido),
    p('fgts', 'FGTS', '8% do bruto, pago pela loja na guia do mês; fora do Pix', n.fgts),
  );
  return out;
}

/** As parcelas da multa do desmarcar [proposta]: a metade da conta do turno, sem INSS nem FGTS. */
export function parcelasDaMulta(multaCentavos: number, baseCentavos: number | null): ParcelaDaConta[] {
  return [
    {
      codigo: 'multa',
      rotulo: 'Multa de 50%',
      conta: `${baseCentavos ? `50% de ${reais(baseCentavos)}, a conta do turno` : 'a metade da conta do turno'} (CLT, art. 452-A §4º)`,
      valorCentavos: multaCentavos,
      sinal: '+',
    },
    { codigo: 'liquido', rotulo: 'Líquido', conta: 'o que vai no Pix', valorCentavos: multaCentavos, sinal: '+' },
  ];
}

/** O bloco da multa na gaveta [proposta]: de onde ela vem e até quando se paga (A:251). */
export function textoDaMulta(p: { multaCentavos: number; data: string; pagarAte: string | null; paga: boolean }): string {
  return (
    `A loja desmarcou o turno de ${diaCurto(p.data)} sem justo motivo: multa de ${reais(p.multaCentavos)}` +
    `${p.pagarAte && !p.paga ? `, para pagar até ${diaCurto(p.pagarAte)}` : ''} (CLT, art. 452-A §4º). Se a multa tem INSS, FGTS ou imposto de ` +
    'renda fica a confirmar com a contabilidade: aqui ela vai inteira.'
  );
}

/** C:128. */
export const NOTA_DAS_PARCELAS =
  'O adicional entra na base antes do DSR, das férias e do 13º, pelo método da contabilidade da loja (orientação escrita de 15/12/2026).';

/** A caixa da noite (C:106–107). A frase do ponto de hoje só na loja do ponto do Regem, e só quando há diferença. */
export function horaNoturna(n: NumerosDaConta, fonte: FonteDaConta): { titulo: string; texto: string } | null {
  if (!n.minNoite) return null;
  const semReducao = brutoSemReducao({
    horaDiaCentavos: n.horaDiaCentavos,
    minDia: n.minDia,
    minNoite: n.minNoite,
    periculosidadePct: n.periculosidadePct,
  });
  const semExtra = n.extra === 0 && n.bruto > semReducao;
  const doPonto =
    fonte === 'regem' && semExtra
      ? ` O ponto de hoje não aplica a hora reduzida e pagaria ${reais(semReducao)} de bruto neste turno: ${reais(n.bruto - semReducao)} a menos.`
      : '';
  return {
    titulo: 'A hora da noite tem 52 min 30 s',
    texto:
      'Das 22h às 5h, com pelo menos 20% a mais (CLT, art. 73). Cada hora de relógio vale 1,1429 hora paga; com os 20%, custa ' +
      `1,37 vez a hora do dia.${doPonto}`,
  };
}

// ── O INSS (C:129–138, C:250–258) ──

export interface ContaAntes {
  /** O dia do turno (AAAA-MM-DD). */
  data: string;
  brutoCentavos: number;
  inssCentavos: number;
}
export interface InssDaGaveta {
  linhas: Array<{ rotulo: string; valorCentavos: number }>;
  nota: string;
  porQue: { texto: string; tabela: ReturnType<typeof tabelaDoAcumulado>; frase: string };
  abaixoDoMinimo: string | null;
  ir: { aConfirmar: boolean; texto: string };
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** "janeiro" da competência "2027-01-01". */
export function nomeDoMes(competencia: string): string {
  return MESES[Number(String(competencia).slice(5, 7)) - 1] ?? '';
}
const diaMes = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** Quantas contas do mês a linha do bruto escreve uma a uma. */
const CONTAS_ESCRITAS = 4;

/** O bruto do mês abaixo do salário mínimo da competência (a fonte única do valor: `common/salario-minimo.ts`). */
export function abaixoDoMinimo(brutoDoMes: number, competencia: string): boolean {
  return brutoDoMes < salarioMinimoNaData(competencia).centavos;
}

/** A frase do imposto de renda (C:137): o zero até R$ 5.000,00 ou, acima dele, o aviso [proposta] — nunca um valor. */
export function textoDoIr(aConfirmar: boolean, competencia: string, brutoDoMes: number): string {
  return aConfirmar
    ? `Imposto de renda: a contabilidade confirma. O bruto de ${nomeDoMes(competencia)}, contando o 13º, as férias e o 1/3, passa de ` +
        `R$ 5.000,00 (${reais(brutoDoMes)}).`
    : 'O imposto de renda na fonte é zero até R$ 5.000,00 no mês.';
}

export function inssDaGaveta(p: {
  competencia: string;
  antes: ContaAntes[];
  data: string;
  bruto: number;
  brutoDoMes: number;
  inssDoMes: number;
  retidoAntes: number;
  inss: number;
  tabela: TabelaDoInss;
  daCompetencia: boolean;
  irAConfirmar: boolean;
  nome: unknown;
  sexo: unknown;
}): InssDaGaveta {
  const mes = nomeDoMes(p.competencia);
  const todas = [...p.antes.map((c) => ({ dia: diaMes(c.data), bruto: c.brutoCentavos })), { dia: diaMes(p.data), bruto: p.bruto }];
  const escritas = todas.slice(0, CONTAS_ESCRITAS);
  const resto = todas.length - escritas.length;
  const doBruto = !p.antes.length
    ? `Bruto de ${mes}: a 1ª convocação do mês`
    : `Bruto de ${mes}: ${escritas.map((c) => c.dia).join(' + ')}${resto ? ` e mais ${resto}` : ''} ` +
      `(${escritas.map((c) => reais(c.bruto)).join(' + ')}${resto ? ` e mais ${reais(todas.slice(CONTAS_ESCRITAS).reduce((s, c) => s + c.bruto, 0))}` : ''})`;
  const diasAntes = p.antes.map((c) => diaMes(c.data));
  const retido = !p.antes.length || p.antes.length > CONTAS_ESCRITAS ? 'Já retido no mês' : `Já retido em ${listaComE(diasAntes)}`;
  const n = todas.length;
  const acumulado = tabelaDoAcumulado(p.bruto, p.tabela);
  const [dois, tres] = acumulado;
  // A partir de qual convocação igual a esta os 7,5% de cada dia deixam de bater com a tabela (a que passa da 1ª faixa).
  const erraNa = Math.max(1, Math.floor(p.tabela.faixas[0].ateCentavos / Math.max(1, p.bruto)) + 1);
  return {
    linhas: [
      { rotulo: doBruto, valorCentavos: p.brutoDoMes },
      { rotulo: `INSS do mês pela tabela (${faixasUsadas(p.brutoDoMes, p.tabela)})`, valorCentavos: p.inssDoMes },
      { rotulo: retido, valorCentavos: p.retidoAntes ? -p.retidoAntes : 0 },
      { rotulo: 'INSS desta conta', valorCentavos: p.inss },
    ],
    nota:
      'Cada conta retém o INSS do mês menos o que já foi retido: o último Pix do mês já sai certo. ' +
      (p.irAConfirmar ? '' : `${textoDoIr(false, p.competencia, p.brutoDoMes)} `) +
      `A tabela é a de ${p.tabela.ano}${p.daCompetencia ? '' : `; a de ${p.competencia.slice(0, 4)} fica a confirmar`}. ` +
      'Se o INSS do 13º, das férias e do 1/3 entra na conta do mês fica a confirmar com a contabilidade.',
    porQue: {
      texto:
        `A tabela do INSS é progressiva e fecha no mês (CLT, art. 452-A §8º). A de ${p.tabela.ano}: ${tabelaPorExtenso(p.tabela)}. ` +
        `Com 7,5% em cada dia, o mês sai errado a partir da ${erraNa}ª convocação. O exemplo usa esta conta (${reais(p.bruto)}):`,
      tabela: acumulado,
      frase:
        `Pelo acumulado, o 3º turno do mês desconta ${reais(tres.inssDoMes)} − ${reais(dois.inssDoMes)} = ` +
        `${reais(tres.inssDoMes - dois.inssDoMes)}, e o último Pix do mês já sai certo.`,
    },
    abaixoDoMinimo: abaixoDoMinimo(p.brutoDoMes, p.competencia)
      ? `Com ${n} ${n === 1 ? 'convocação' : 'convocações'}, o mês fica abaixo de ${reais(salarioMinimoNaData(p.competencia).centavos)} e só conta como tempo de ` +
        `contribuição se ${aPessoa(p.nome, p.sexo)} complementar (Emenda Constitucional 103/2019, art. 29); a guia e a alíquota ficam a confirmar.`
      : null,
    ir: { aConfirmar: p.irAConfirmar, texto: textoDoIr(p.irAConfirmar, p.competencia, p.brutoDoMes) },
  };
}

// ── O vale-transporte (C:26–30, C:139–142) ──

/** O turno acaba entre 0h e 5h: a volta sem ônibus [confirmar com a contabilidade — CI-5]. */
export function voltaDeMadrugada(fim: string): boolean {
  return Number(String(fim).slice(0, 2)) < 5 || String(fim).slice(0, 5) === '05:00';
}

/**
 * O vale estimado do turno (pura): o que a pessoa informou na ficha (a ida e a volta, ou o gasto do dia dividido ao meio). A
 * volta de madrugada fica de fora. Sem valor na ficha, a estimativa é nula (a loja informa o valor).
 */
export function estimativaDoVale(p: {
  valorIda: number | null;
  valorVolta: number | null;
  gastoDia: number | null;
  meios: string[];
  fim: string;
  /** A ida e a volta de um dia, informada pela loja na admissão (mig 600): vence a ficha do candidato. */
  valorDiaCentavos?: number | null;
}): { valorCentavos: number | null; descricao: string } {
  const soIda = voltaDeMadrugada(p.fim);
  const meios = listaComE(p.meios);
  const descricao = `${soIda ? 'a ida' : 'ida e volta'}${meios ? ` de ${meios}` : ''}`;
  const centavos = (v: number | null) => (v !== null && Number.isFinite(v) && v > 0 ? Math.round(v * 100) : 0);
  const daLoja = p.valorDiaCentavos && p.valorDiaCentavos > 0 ? Math.trunc(p.valorDiaCentavos) : 0;
  let ida = daLoja ? arred(daLoja, 2) : centavos(p.valorIda);
  let volta = daLoja ? daLoja - ida : centavos(p.valorVolta);
  if (!ida && !volta) {
    const dia = centavos(p.gastoDia);
    ida = arred(dia, 2);
    volta = dia - ida;
  }
  const valor = soIda ? ida : ida + volta;
  return { valorCentavos: valor > 0 ? valor : null, descricao };
}

/** A faixa "Creditar o vale-transporte antes do turno" (C:27); sem a estimativa, a frase [proposta]. */
export function textoDoValeACreditar(p: { nome: unknown; data: string; inicio: string; fim: string; valorCentavos: number | null; descricao: string; ate: string }): string {
  const quem = `${String(p.nome ?? '').trim()} · ${diaCurto(p.data)}, ${horarioCurto(p.inicio, p.fim)}`;
  const quanto =
    p.valorCentavos === null
      ? 'sem o valor da condução na ficha'
      : `${reais(p.valorCentavos)} estimado (${p.descricao}, pela declaração de vale da admissão)`;
  return `${quem} · ${quanto}. Crédito no cartão de transporte até ${diaCurto(p.ate)}, nunca no Pix.`;
}

/** C:30: "Igor Campos · dom., 24/01 · R$ 10,00 no cartão de transporte, marcado por Paula Nunes em qua., 20/01, 10h50." */
export function textoDoValeCreditado(p: { nome: unknown; data: string; valorCentavos: number; porNome: string | null; em: Date; fuso: string | null }): string {
  const por = String(p.porNome ?? '').trim();
  return (
    `${String(p.nome ?? '').trim()} · ${diaCurto(p.data)} · ${reais(p.valorCentavos)} no cartão de transporte, marcado` +
    `${por ? ` por ${por}` : ''} em ${diaEHoraNaLoja(p.em, p.fuso)}.`
  );
}

/**
 * A frase do desconto do vale (mig 600): quanto sai do salário e por quê, pela regra do Decreto 10.854/2021 (arts. 114 a 117).
 * Sem desconto, o motivo.
 */
export function textoDoDesconto(v: DescontoDoValeNaConta): string {
  if (!v.valeCentavos) return 'Sem vale creditado, sem desconto.';
  if (!v.percentual) return 'Sem desconto: o percentual do vale está em 0% nos ajustes da contratação (pela convenção da loja).';
  const doPct = Math.floor((v.baseCentavos * v.percentual) / 100);
  return doPct >= v.valeCentavos
    ? `Desconto de ${reais(v.descontoCentavos)}, o vale inteiro: ${v.percentual}% das horas (${reais(v.baseCentavos)}, sem os adicionais) dão ` +
        `${reais(doPct)}, mais que o vale, e o desconto nunca passa do vale (Decreto 10.854/2021, arts. 114 e 116).`
    : `Desconto de ${reais(v.descontoCentavos)}: ${v.percentual}% das horas (${reais(v.baseCentavos)}, sem os adicionais). A loja paga o resto ` +
        `do vale, ${reais(v.valeCentavos - v.descontoCentavos)} (Decreto 10.854/2021, arts. 114 e 117).`;
}

/** O bloco do vale na conta (C:139–142). Sem vale marcado e sem pedido de vale: [proposta]. */
export function valeNaConta(p: {
  vtQuer: boolean;
  vale: { valorCentavos: number; descricao: string | null; creditadoEm: Date } | null;
  nome: unknown;
  sexo: unknown;
  inicioDoTurno: Date | null;
  fim: string;
  fuso: string | null;
  /** O desconto do vale (o vivo antes do pagamento, o congelado depois). */
  desconto: DescontoDoValeNaConta;
}): { texto: string; nota: string } {
  const v = p.vale;
  let texto: string;
  if (v) {
    const madrugada = voltaDeMadrugada(p.fim);
    const antes = !madrugada && p.inicioDoTurno && v.creditadoEm.getTime() < p.inicioDoTurno.getTime() ? ', antes do turno' : '';
    texto =
      `${reais(v.valorCentavos)} no cartão de transporte ${daPessoa(p.nome, p.sexo)}${v.descricao ? ` (${v.descricao})` : ''}, creditado em ` +
      `${diaCurto(dataNoFusoDaLoja(v.creditadoEm, p.fuso))}${antes}.` +
      (madrugada
        ? ` A volta às ${horaCurta(p.fim.slice(0, 5))}, onde não há ônibus: a van da loja dispensa o vale, e o aplicativo reembolsado não tem ` +
          'regra própria. Fica a confirmar com a contabilidade.'
        : '');
  } else texto = p.vtQuer ? 'O vale do turno não foi marcado como creditado.' : `${APessoa(p.nome, p.sexo)} não pediu o vale-transporte na admissão.`;
  return {
    texto,
    nota:
      'Nunca no Pix: o decreto do vale proíbe trocá-lo por dinheiro, e o vale pago em dinheiro entra no FGTS (STJ, Tema 1.334). ' +
      // O desconto vai por turno: o intermitente recebe no fim de cada período de trabalho (CLT, art. 452-A §6º).
      `${textoDoDesconto(p.desconto)} O desconto é por turno, porque o intermitente recebe no fim de cada convocação (CLT, art. 452-A §6º).`,
  };
}

// ── O custo (C:143–152) ──

export function custoDaConta(n: NumerosDaConta): { brutoMaisFgts: string; rotuloPorHora: string; porHora: string } {
  const custo = n.bruto + n.fgts;
  const minutos = n.minDia + n.minNoite;
  const hora = custoPorHora(custo, minutos);
  const vezes = vezesAHora(hora, n.horaDiaCentavos);
  return {
    brutoMaisFgts: reais(custo),
    rotuloPorHora: n.minNoite ? `Por hora de relógio (${horasPorExtenso(minutos / 60)})` : 'Por hora contratada',
    porHora: `${reais(hora)}, ${vezes} ${/^1(,|$)/.test(vezes) || vezes.startsWith('0') ? 'vez' : 'vezes'} a hora de ${reais(n.horaDiaCentavos)}`,
  };
}

// ── Conferir e pagar (C:153–171) ──

/** C:155–156; depois do pagamento, sem o "Falta pagar". */
export function textoDaConferida(p: { porNome: string | null; em: Date; fuso: string | null; liquidoCentavos: number; paga: boolean }): { titulo: string; texto: string } {
  const por = String(p.porNome ?? '').trim();
  const em = diaEHoraNaLoja(p.em, p.fuso);
  return {
    titulo: 'Conta conferida',
    texto: `${por ? `Por ${por}, em ${em}` : `Em ${em}`}.${p.paga ? '' : ` Falta pagar o líquido de ${reais(p.liquidoCentavos)}.`}`,
  };
}

/** "às 10h30" no mesmo dia do lançamento; "em 19/01, às 22h10" quando a loja pagou em outro dia. */
export function quandoPagou(pagoEm: Date, lancadoEm: Date, fuso: string | null): string {
  const dia = dataNoFusoDaLoja(pagoEm, fuso);
  const hora = horaNoFusoDaLoja(pagoEm, fuso);
  return dia === dataNoFusoDaLoja(lancadoEm, fuso) ? `às ${hora}` : `em ${diaMes(dia)}, às ${hora}`;
}

/** Por que o recibo não saiu pelo WhatsApp da loja, no meio da frase. Nulo = saiu (ou está saindo). */
function porqueNaoSaiu(envio: string, nome: unknown, porque?: PorQueSemModelo | null): string | null {
  const quem = primeiroNomeDe(nome);
  switch (envio) {
    case 'enviado':
    case 'reservado':
      return null;
    case 'sem_telefone':
      return 'a ficha não tem um celular que sirva';
    case 'equipe_na_conversa':
      return `a equipe está na conversa com ${quem}`;
    case 'fora_da_janela':
      return `o modelo da mensagem ainda espera a aprovação da Meta, e ${quem} não falou com a loja nas últimas 24 horas`;
    case 'sem_modelo':
      if (porque === 'qr') return 'a loja usa a conexão por QR Code';
      if (porque === 'sem_whatsapp') return 'a loja não tem o WhatsApp ligado ao Regem';
      return 'a loja usa a conexão por QR Code ou não tem o WhatsApp oficial ligado';
    default:
      return 'o WhatsApp da loja não respondeu';
  }
}

/** O motivo do recibo que não saiu, com o que fazer (a resposta da rota e o aviso da gaveta) [proposta]. */
export function motivoDoRecibo(envio: string, nome: unknown, porque?: PorQueSemModelo | null): string | null {
  const m = porqueNaoSaiu(envio, nome, porque);
  return m ? `O recibo não saiu pelo WhatsApp da loja: ${m}. Mande pelo seu WhatsApp.` : null;
}
/** O motivo da resposta à dúvida que não saiu [proposta]. */
export function motivoDaResposta(envio: string, nome: unknown, porque?: PorQueSemModelo | null): string | null {
  const m = porqueNaoSaiu(envio, nome, porque);
  return m ? `A resposta não saiu pelo WhatsApp da loja: ${m}. Mande pelo seu WhatsApp.` : null;
}

/** O bloco do pagamento lançado (C:168–169); sem o recibo sair, [proposta]. */
export function textoDoPagamento(p: {
  valorCentavos: number;
  pagoEm: Date;
  lancadoEm: Date;
  envio: string;
  enviadoEm: Date | null;
  nome: unknown;
  sexo: unknown;
  fuso: string | null;
}): { titulo: string; texto: string } {
  const pago = `${reais(p.valorCentavos)} no Pix, pago ${quandoPagou(p.pagoEm, p.lancadoEm, p.fuso)}.`;
  if (p.envio === 'enviado')
    return {
      titulo: 'Pagamento lançado e recibo mandado',
      texto:
        `${pago} O recibo foi ao WhatsApp ${daPessoa(p.nome, p.sexo)}${p.enviadoEm ? ` às ${horaNoFusoDaLoja(p.enviadoEm, p.fuso)}` : ''}, ` +
        `com o link para ${ela(p.nome, p.sexo)} confirmar.`,
    };
  if (p.envio === 'reservado') return { titulo: 'Pagamento lançado', texto: `${pago} O recibo está saindo pelo WhatsApp da loja.` };
  if (p.envio === 'incerto')
    return {
      titulo: 'Pagamento lançado',
      texto: `${pago} O envio do recibo ficou sem confirmação: pergunte ${aA(p.nome, p.sexo)} se chegou, ou mande de novo.`,
    };
  return { titulo: 'Pagamento lançado', texto: `${pago} O recibo não saiu pelo WhatsApp da loja: ${porqueNaoSaiu(p.envio, p.nome)}.` };
}

/** C:170–171. */
export function textoDaConfirmacao(nome: unknown, sexo: unknown, em: Date, fuso: string | null): { titulo: string; texto: string } {
  return { titulo: `${APessoa(nome, sexo)} confirmou o recibo`, texto: `Em ${diaEHoraNaLoja(em, fuso)}, pelo link. A conta está fechada.` };
}

/** O campo "Chave Pix" do formulário (C:162): a máscara e de quem é. */
export function chaveNoFormulario(mascara: string, nome: unknown, sexo: unknown): string {
  return `${mascara}, a chave ${sexo === 'M' ? 'do próprio' : sexo === 'F' ? 'da própria' : 'de'} ${primeiroNomeDe(nome)}, da admissão`;
}

/** As recusas e o aviso da chave Pix [proposta o texto da que não abre e o da não conferida]. */
export const CHAVE_NAO_CONFERIDA = 'A chave ainda não foi conferida na admissão.';
export const CHAVE_NAO_ABRE = 'Não deu para abrir a chave Pix guardada. Avise o suporte da DMS.';
export function semChavePix(nome: unknown, sexo: unknown): string {
  return `${APessoa(nome, sexo)} não tem chave Pix na admissão. Peça a chave pelo link da admissão antes de lançar.`;
}
export function chaveRecusada(nome: unknown, sexo: unknown): string {
  return `A chave Pix da admissão foi recusada na conferência: peça uma chave do CPF ${daPessoa(nome, sexo)}.`;
}
export function inssMudou(nome: unknown, sexo: unknown, competencia: string): string {
  return `Outra conta ${daPessoa(nome, sexo)} em ${nomeDoMes(competencia)} foi lançada agora há pouco, e o INSS desta mudou. Confira o líquido de novo.`;
}
export function correcaoDeOutroMes(competencia: string): string {
  return `A correção não muda o mês do pagamento: o INSS de ${nomeDoMes(competencia)} já foi retido por ele. Fale com a contabilidade.`;
}

// ── O histórico (C:176–188) ──

export const EVENTO_REFEITA = 'A conta foi refeita: as marcações mudaram.';
export const EVENTO_MUDOU_DEPOIS_DE_PAGA = 'As marcações mudaram depois do pagamento: a diferença entra no fechamento do mês.';

export function eventoConferida(nome: unknown, perfil: unknown): string {
  return `Conta conferida por ${quemComPerfil(nome, perfil)}`;
}
/** C:178: "Pagamento lançado: R$ 515,60 no Pix, pago às 10h30, com o comprovante". */
export function eventoPagamento(valorCentavos: number, quando: string): string {
  return `Pagamento lançado: ${reais(valorCentavos)} no Pix, pago ${quando}, com o comprovante`;
}
export function eventoReciboMandado(nome: unknown, sexo: unknown): string {
  return `Recibo em PDF mandado no WhatsApp ${daPessoa(nome, sexo)}`;
}
export function eventoReciboNaoSaiu(envio: string, nome: unknown, porque?: PorQueSemModelo | null): string {
  return `O recibo não saiu pelo WhatsApp da loja: ${porqueNaoSaiu(envio, nome, porque) ?? 'o WhatsApp da loja não respondeu'}`;
}
export function eventoConfirmou(nome: unknown, sexo: unknown): string {
  return `${APessoa(nome, sexo)} confirmou o recibo, pelo link`;
}
export function eventoDuvida(nome: unknown, sexo: unknown): string {
  return `${APessoa(nome, sexo)} mandou uma dúvida, pelo link`;
}
/** A resposta à dúvida no histórico. O texto inteiro fica no `detalhe`; a frase se monta na leitura. */
export function eventoResposta(porNome: unknown, texto: string): string {
  return `Resposta à dúvida, por ${String(porNome ?? '').trim() || 'alguém da loja'}: ${texto}`;
}
export function eventoRespostaMandada(nome: unknown, sexo: unknown): string {
  return `A resposta foi ao WhatsApp ${daPessoa(nome, sexo)}`;
}
export function eventoRespostaNaoSaiu(envio: string, nome: unknown, porque?: PorQueSemModelo | null): string {
  return `A resposta não saiu pelo WhatsApp da loja: ${porqueNaoSaiu(envio, nome, porque) ?? 'o WhatsApp da loja não respondeu'}`;
}
/** "Lançamento corrigido por Paula Nunes: a hora do pagamento passou de 10h30 para 10h40. Motivo: …" [proposta]. */
export function eventoCorrecao(p: { porNome: unknown; de: Date | null; para: Date | null; comprovante: boolean; motivo: string; fuso: string | null }): string {
  const mudou: string[] = [];
  if (p.de && p.para) {
    const mesmoDia = dataNoFusoDaLoja(p.de, p.fuso) === dataNoFusoDaLoja(p.para, p.fuso);
    const t = (d: Date) => (mesmoDia ? horaNoFusoDaLoja(d, p.fuso) : diaEHoraNaLoja(d, p.fuso));
    mudou.push(`a hora do pagamento passou de ${t(p.de)} para ${t(p.para)}`);
  }
  if (p.comprovante) mudou.push('o comprovante foi trocado');
  const motivo = p.motivo.trim().replace(/[.\s]+$/, '');
  return `Lançamento corrigido por ${String(p.porNome ?? '').trim() || 'alguém da loja'}: ${listaComE(mudou)}. Motivo: ${motivo}.`.slice(0, 500);
}
/** A multa que vira conta a pagar (A:251) [proposta o texto]. */
export function eventoMulta(porNome: unknown, multaCentavos: number, pagarAte: string): string {
  return (
    `Multa de 50% registrada por ${String(porNome ?? '').trim() || 'alguém da loja'} ao desmarcar o turno: ${reais(multaCentavos)}, a pagar até ` +
    `${diaCurto(pagarAte)}.`
  );
}

/** Pago no domingo ou no feriado (C:188); o feriado é [proposta]. */
export function notaDoDiaDoPagamento(dia: string, feriados: ReadonlySet<string> | readonly string[]): string | null {
  if (ehDiaUtil(dia, feriados)) return null;
  const domingo = new Date(`${dia}T12:00:00Z`).getUTCDay() === 0;
  return (
    `Pago num ${domingo ? 'domingo' : 'feriado'}: a lei manda pagar em dia útil, salvo por depósito em conta (CLT, art. 465). Se o Pix conta como ` +
    'esse depósito fica a confirmar com a contabilidade.'
  );
}
/** C:182. */
export const NOTA_DA_DUVIDA = 'A resposta vai pelo WhatsApp da loja e fica no histórico da conta. O recibo continua pago.';

// ── O rodapé da gaveta, pela situação (C:190–204) ──

export interface RodapeDaConta {
  dica: string;
  botoes: Array<{ id: 'abrir_ponto' | 'conferir' | 'lancar' | 'reenviar' | 'baixar' | 'corrigir'; rotulo: string }>;
}
export function rodapeDaConta(p: {
  situacao: SituacaoDaConta;
  falta: Falta | null;
  podeAbrirPonto: boolean;
  data: string;
  confirmadaEm: Date | null;
  fuso: string | null;
}): RodapeDaConta {
  const baixar = { id: 'baixar' as const, rotulo: 'Baixar o recibo (PDF)' };
  const corrigir = { id: 'corrigir' as const, rotulo: 'Corrigir o lançamento' };
  switch (p.situacao) {
    case 'marcacao_faltando': {
      const f = p.falta ?? { tipo: 'nenhuma' as const };
      const dica =
        f.tipo === 'nenhuma'
          ? 'A conta espera as marcações do turno.'
          : f.tipo === 'fora_de_ordem'
            ? `A conta espera a correção das marcações de ${diaCurto(f.dia)}.`
            : `A conta espera a ${NOME_DA_BATIDA[f.tipo]} de ${diaCurto(f.dia)}.`;
      return { dica, botoes: p.podeAbrirPonto ? [{ id: 'abrir_ponto', rotulo: 'Abrir o Gerenciamento de ponto' }] : [] };
    }
    case 'para_conferir':
      return { dica: 'Conferir não paga: libera o lançamento.', botoes: [{ id: 'conferir', rotulo: 'Conferir a conta' }] };
    case 'conferida':
      return { dica: 'Falta lançar o pagamento.', botoes: [{ id: 'lancar', rotulo: 'Lançar o pagamento' }] };
    case 'paga':
      return { dica: `O recibo de ${diaCurto(p.data)}, em PDF.`, botoes: [{ id: 'reenviar', rotulo: 'Mandar de novo' }, baixar, corrigir] };
    case 'recibo_confirmado':
      return {
        dica: p.confirmadaEm ? `Paga e confirmada em ${diaCurto(dataNoFusoDaLoja(p.confirmadaEm, p.fuso))}.` : 'Paga e confirmada.',
        botoes: [baixar, corrigir],
      };
    default:
      return { dica: 'A conta sai das marcações do ponto.', botoes: [] };
  }
}

// ── O WhatsApp (seção 4; C:262) ──

/**
 * O corpo do modelo `recibo_do_dia` (fora das 24 h), com 4 variáveis: a loja, o dia do turno, o líquido e quando a loja pagou.
 * Começa e termina com texto, e nunca duas variáveis coladas (as regras da Meta).
 */
export const CORPO_DO_MODELO_RECIBO =
  '🧾 Recibo · {{1}}\nRecibo do turno de {{2}}: líquido de R$ {{3}}, pago no Pix {{4}}. Confira as parcelas e confirme pelo link.';
/** O botão do modelo (24 letras: a Meta aceita até 25 no botão de link) e o da mensagem livre (até 20). */
export const BOTAO_DO_MODELO_RECIBO = 'Ver e confirmar o recibo';
export const BOTAO_DO_RECIBO = 'Confirmar o recibo';

export interface TextoDoRecibo {
  loja: string;
  tipo: TipoDaConta;
  data: string;
  liquidoCentavos: number;
  pagoEm: Date;
  lancadoEm: Date;
  fuso: string | null;
}
const oTurno = (p: Pick<TextoDoRecibo, 'tipo' | 'data'>) => `${diaCurto(p.data)}${p.tipo === 'multa' ? ' (a multa do turno desmarcado)' : ''}`;
const semMoeda = (centavos: number) => reais(centavos).replace(/^R\$\s/, '');

/** As 4 variáveis do modelo `recibo_do_dia`. */
export function variaveisDoRecibo(p: TextoDoRecibo): string[] {
  return [variavel(p.loja), variavel(oTurno(p)), semMoeda(p.liquidoCentavos), variavel(quandoPagou(p.pagoEm, p.lancadoEm, p.fuso))];
}
/** A mensagem dentro das 24 h (C:262): "Recibo do turno de ter., 19/01: líquido de R$ 515,60, pago no Pix às 10h30. …" */
export function mensagemDoRecibo(p: TextoDoRecibo): string {
  return (
    `Recibo do turno de ${oTurno(p)}: líquido de ${reais(p.liquidoCentavos)}, pago no Pix ${quandoPagou(p.pagoEm, p.lancadoEm, p.fuso)}. ` +
    'Confira as parcelas e confirme pelo link.'
  );
}
/** "Sobre o recibo de ter., 19/01: {resposta}". */
export function mensagemDaResposta(data: string, texto: string): string {
  return `Sobre o recibo de ${diaCurto(data)}: ${String(texto).trim()}`;
}

// ── A página da pessoa (A:282–285, C:266–290) ──

/** Um item de "Suas contas". */
export function itemNaPagina(p: {
  tipo: TipoDaConta;
  situacao: SituacaoDaConta;
  data: string;
  liquidoCentavos: number | null;
  multaCentavos: number | null;
  pagoEm: Date | null;
  fuso: string | null;
}): string {
  const partes = [diaCurto(p.data)];
  const valor = p.tipo === 'multa' ? p.multaCentavos : p.liquidoCentavos;
  if (p.tipo === 'multa') partes.push('multa do turno desmarcado');
  if (p.situacao === 'paga' || p.situacao === 'recibo_confirmado') {
    partes.push(reais(valor ?? 0));
    partes.push(p.situacao === 'recibo_confirmado' ? 'recibo confirmado' : `pago${p.pagoEm ? ` em ${diaMes(dataNoFusoDaLoja(p.pagoEm, p.fuso))}` : ''}`);
  } else if (p.tipo === 'multa') partes.push(reais(valor ?? 0), 'a loja ainda vai pagar');
  else partes.push('a loja está conferindo');
  return partes.join(' · ');
}

/** C:270. */
export const RECIBO_VEM_DEPOIS = 'O recibo aparece aqui quando a loja pagar.';
export const RECIBO_AINDA_NAO = 'O recibo ainda não saiu.';
/** Quantas dúvidas a pessoa pode mandar sobre uma conta [proposta]. */
export const MAX_DUVIDAS_POR_CONTA = 3;
export const JA_MANDOU_AS_DUVIDAS = `Você já mandou ${MAX_DUVIDAS_POR_CONTA} dúvidas sobre esta conta. A loja responde pelo WhatsApp.`;
