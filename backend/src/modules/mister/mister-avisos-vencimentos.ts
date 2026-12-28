import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { dataQueVale } from '../vencimentos/leitor/contas';
import { AVISO_PERTO_DIAS, LEMBRETES_DO_ALUGUEL, familiaDoTipo, semPapelNovo, type Familia } from '../vencimentos/leitor/leitor.regras';
import { dataNaTela, diaSeguro, ehDaLei, ehReservada } from '../vencimentos/vencimentos.regras';
import type { Situacao } from './mister-avisos.regras';

// O AVISO DO ÚLTIMO DIA SEGURO (Vencimentos, fase V1; protótipo `mockups/regem-vencimentos.html`, VD-4 e VD-2). As regras
// puras; quem lê o banco é a volta dos avisos (`mister-avisos.service.ts`, a fonte 18).
//  • Dois tipos: `vencimento_da_lei` — licença, taxa e segurança contra incêndio — é OBRIGATÓRIO (`mister-travas.ts`: não
//    se desliga nem se cala); `vencimento_dia_seguro` é o dos outros papéis, que a pessoa pode calar.
//  • Abre no último dia seguro (o vencimento menos a folga), a partir das 9h da loja — o mesmo "dia do aviso" do boleto —, e
//    lembra uma vez quando a data do papel passa. Fecha calado quando o papel é renovado ("Já renovei"), apagado ou muda
//    de data para longe: não há "resolvido" a dizer (a baixa já foi feita por alguém na tela).
//  • Contrato, seguro, auto de infração, papel de sócio e o papel que o presidente marcou "Só presidente e C&O" vão SÓ ao
//    presidente (VD-2): `soPresidente` nos dados, conferido na entrega e no "Para você".
//  • O papel de saúde (VD-9) vai sem o nome de quem é e sem dizer o exame: só "Papel de saúde".

export const TIPOS_DE_VENCIMENTO = ['vencimento_da_lei', 'vencimento_dia_seguro'] as const;
export type TipoDeVencimento = (typeof TIPOS_DE_VENCIMENTO)[number];
export const ehAvisoDeVencimento = (t: unknown): boolean => (TIPOS_DE_VENCIMENTO as readonly string[]).includes(String(t));

/** A hora da loja em que o dia do aviso vira (a mesma do boleto): ninguém recebe aviso de prazo de madrugada. */
export const HORA_DO_AVISO_DO_VENCIMENTO = 9;

/** O "hoje" do aviso na loja: o dia dela, ou o anterior antes das 9h. */
export function diaDoAvisoDaLoja(agora: Date, fuso: string | null | undefined): string {
  const f = fusoValido(fuso);
  const hoje = dataNoFusoDaLoja(agora, f);
  const hora = Number(agora.toLocaleTimeString('en-GB', { timeZone: f, hour12: false }).slice(0, 2)) % 24;
  return hora < HORA_DO_AVISO_DO_VENCIMENTO ? somarDias(hoje, -1) : hoje;
}
/** "2027-04-08 15:00": o relógio da loja agora. */
function relogioDaLoja(agora: Date, fuso: string | null): string {
  const timeZone = fusoValido(fuso);
  return `${dataNoFusoDaLoja(agora, timeZone)} ${agora.toLocaleTimeString('en-GB', { timeZone, hour12: false }).slice(0, 5)}`;
}

export interface PapelPertoDoPrazo {
  tenantId: string;
  unidadeId: string;
  papelId: string;
  nome: string;
  categoria: string;
  quemAbre: string;
  venceEm: string;
  folgaDias: number;
  loja: string;
  /** O fuso da loja (`unidade.timezone`). */
  fuso: string | null;
}

/** O aviso deste papel neste instante — ou nada, quando o último dia seguro ainda não chegou. */
export function situacaoDoVencimento(p: PapelPertoDoPrazo, agora: Date): Situacao | null {
  const dia = diaDoAvisoDaLoja(agora, p.fuso);
  const seguro = diaSeguro(p.venceEm, p.folgaDias);
  if (!seguro || seguro > dia) return null;
  const venceu = p.venceEm < dia;
  const nome = p.categoria === 'saude' ? 'Papel de saúde' : p.nome;
  const titulo = venceu
    ? `${nome} · ${p.loja}: venceu em ${dataNaTela(p.venceEm)}`
    : seguro === dia
      ? `${nome} · ${p.loja}: hoje é o último dia seguro`
      : `${nome} · ${p.loja}: passou do último dia seguro (${dataNaTela(seguro)})`;
  const detalhe = venceu
    ? 'A data do papel passou. Resolva e dê baixa com o comprovante em Vencimentos (o item do menu depois de "Checklist & registros").'
    : `Vence em ${dataNaTela(p.venceEm)}. A partir de amanhã, o prazo normal de renovação pode não caber. Em Vencimentos, use "Estou resolvendo" ou dê baixa com o comprovante em "Já renovei".`;
  return {
    tenantId: p.tenantId,
    unidadeId: p.unidadeId,
    tipo: ehDaLei(p.categoria) ? 'vencimento_da_lei' : 'vencimento_dia_seguro',
    // A chave leva a data: o papel que mudou de data (renovado ou corrigido) é outro episódio.
    chave: `papel:${p.papelId}:${p.venceEm}`,
    titulo,
    detalhe,
    dados: {
      marco: venceu ? 'vencido' : 'dia_seguro',
      papelId: p.papelId,
      venceEm: p.venceEm,
      diaSeguro: seguro,
      soPresidente: ehReservada(p.categoria) || p.quemAbre === 'presidente',
    },
  };
}

// ───────────────────────────── o papel com várias datas (leitor de documentos, fase LD1) ─────────────────────────────
// Só com o leitor ligado (`LEITOR_DE_PAPEIS=1`) e só para o papel que tem linhas em `vencimento_data` (mig 617). O aviso olha a
// data que VALE hoje (`dataQueVale`), com a mesma chave de sempre: o papel que ganhou ficha sem mudar de data continua no mesmo
// episódio. Cada outra data que pede atenção é um episódio curto, que fecha sozinho; a que só informa ("pedir cotação") não
// abre aviso: ela já está no detalhe do papel.

/** Uma data do papel. Sem folga, ela só informa. */
export interface DataNoAviso {
  chave: string;
  nome: string;
  dia: string;
  conta: string | null;
  folgaDias: number | null;
  decide: boolean;
  /** "15:00": o papel do fiscal que dá o prazo em horas. O comum é o dia inteiro. */
  hora?: string | null;
  /** Até que hora do último dia seguro, no prazo em horas. */
  horaSegura?: string | null;
}

export interface PapelComDatas extends Omit<PapelPertoDoPrazo, 'venceEm' | 'folgaDias'> {
  tipo: string;
  datas: readonly DataNoAviso[];
  /** O papel do fiscal com a peça ligada (`FISCALIZACAO`): as duas datas são as de Vencimentos › Fiscalização, e é lá que ele se resolve. */
  fiscalizacao?: boolean;
  /** O primeiro aviso da renovação do aluguel, em meses antes do fim (18 ou 13). */
  avisoAluguelMeses: number;
  /** O primeiro aviso da renovação do seguro, em dias antes do fim (60 ou 30). */
  avisoSeguroDias: number;
}

/** O maior tempo antes de uma data em que ela já pode avisar, para a consulta não trazer o papel que está longe. */
export const MAIOR_ANTECEDENCIA_DIAS = 60;
const ULTIMOS_DIAS_DO_SEGURO = 15;
const DATA_BASE_DIAS = 30;

const O_QUE_FAZER: Partial<Record<Familia, string>> = {
  auto_infracao: 'Em Vencimentos, abra o papel para ver a conta do prazo. Com a defesa andando, use "Estou resolvendo".',
  aluguel: 'Em Vencimentos, abra o papel para ver as datas e o que mostrar ao advogado. Com ele cuidando, use "Estou resolvendo".',
  conta: 'Em Vencimentos, abra a conta para ver o valor e o consumo.',
};
const DAR_BAIXA = 'Em Vencimentos, use "Estou resolvendo" ou dê baixa com o papel novo em "Já renovei".';
const NA_FISCALIZACAO = 'Em Vencimentos › Fiscalização, abra o papel para ver a conta do prazo. Quando entregar, anote o protocolo: é ele que para a conta.';

/** O que se entrega ao fiscal. Os outros papéis vencem. */
const PRAZO_DE: Record<string, string> = { defesa: 'o prazo da defesa', resposta: 'o prazo da resposta' };
const as = (hora: string | null | undefined): string => (hora ? `, às ${hora}` : '');

/** O título do aviso da data que vale: o que ela é no `dia` do aviso. O prazo em horas diz a hora, e se ela já passou no relógio da loja. */
function oQueADataPede(vale: DataNoAviso, seguro: string, dia: string, relogio: string): string {
  const prazo = PRAZO_DE[vale.chave];
  const passou = (d: string, hora: string | null | undefined): boolean => !!hora && `${d} ${hora}` < relogio;
  if (vale.dia < dia) return `${prazo ? `${prazo} acabou` : 'venceu'} em ${dataNaTela(vale.dia)}${as(vale.hora)}`;
  if (vale.dia === dia) {
    if (passou(vale.dia, vale.hora)) return `${prazo ?? 'o prazo'} acabou hoje${as(vale.hora)}`;
    return prazo || vale.chave === 'fecha' ? `o prazo acaba hoje${as(vale.hora)}` : 'vence hoje';
  }
  if (vale.horaSegura) {
    const quando = `${dataNaTela(seguro)}${as(vale.horaSegura)}`;
    if (seguro < dia) return `passou do horário seguro (${quando})`;
    if (seguro > dia) return `o horário seguro vai até ${quando}`;
    return `o horário seguro ${passou(seguro, vale.horaSegura) ? 'acabou' : 'acaba'} hoje${as(vale.horaSegura)}`;
  }
  if (seguro < dia) return `passou do último dia seguro (${dataNaTela(seguro)})`;
  return seguro === dia ? 'hoje é o último dia seguro' : `o último dia seguro é ${dataNaTela(seguro)}`;
}

/** Os avisos deste papel neste instante: o da data que vale e os das outras datas que estão perto. */
export function situacoesDasDatas(p: PapelComDatas, agora: Date): Situacao[] {
  const dia = diaDoAvisoDaLoja(agora, p.fuso);
  const familia = familiaDoTipo(p.tipo);
  const fora: Situacao[] = [];
  const data = (chave: string): DataNoAviso | undefined => p.datas.find((d) => d.chave === chave);
  const por = (d: DataNoAviso, a: { chave: string; marco: string; titulo: string; detalhe: string; tipo: TipoDeVencimento; dados?: Record<string, unknown> }): void => {
    fora.push({
      tenantId: p.tenantId,
      unidadeId: p.unidadeId,
      tipo: a.tipo,
      chave: `papel:${p.papelId}:${a.chave}`,
      titulo: `${p.nome} · ${p.loja}: ${a.titulo}`,
      detalhe: a.detalhe,
      dados: { marco: a.marco, papelId: p.papelId, venceEm: d.dia, data: d.nome, soPresidente: ehReservada(p.categoria) || p.quemAbre === 'presidente', ...a.dados },
    });
  };

  const vale = dataQueVale(p.datas, dia);
  // A conta que passou não vira "vencida": o Regem não sabe por aqui se ela foi paga.
  if (vale && !(familia === 'conta' && vale.dia < dia)) {
    const seguro = diaSeguro(vale.dia, vale.folgaDias ?? 0)!;
    const maisCedo = familia === 'auto_infracao' ? somarDias(seguro, -AVISO_PERTO_DIAS) : familia === 'seguro' ? somarDias(vale.dia, -p.avisoSeguroDias) : seguro;
    // O marco é o último que já chegou: cada troca lembra de novo, no mesmo aviso.
    const marcos: Array<readonly [marco: string, desde: string]> = [
      ['antes', maisCedo < seguro ? maisCedo : seguro],
      ['dia_seguro', seguro],
      ...(familia === 'seguro' ? [['ultimos_dias', somarDias(vale.dia, -ULTIMOS_DIAS_DO_SEGURO)] as const] : []),
      ...(semPapelNovo(p.tipo) ? [['no_dia', vale.dia] as const] : []),
      ['vencido', somarDias(vale.dia, 1)],
    ];
    const chegaram = marcos.filter(([, desde]) => desde <= dia).sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    const marco = chegaram[chegaram.length - 1]?.[0];
    if (marco)
      por(vale, {
        chave: vale.dia,
        marco,
        titulo: oQueADataPede(vale, seguro, dia, relogioDaLoja(agora, p.fuso)),
        detalhe: `${vale.nome}: ${dataNaTela(vale.dia)}${as(vale.hora)}. ${p.fiscalizacao ? NA_FISCALIZACAO : ((familia && O_QUE_FAZER[familia]) ?? DAR_BAIXA)}`,
        tipo: ehDaLei(p.categoria) ? 'vencimento_da_lei' : 'vencimento_dia_seguro',
        // No papel do fiscal, o "Já entreguei" se desfaz: o mesmo aviso volta a ficar aberto, sem outra mensagem.
        dados: { diaSeguro: seguro, ...(semPapelNovo(p.tipo) ? { semBaixa: true } : {}), ...(p.fiscalizacao ? { semResolvido: true } : {}) },
      });
  }

  const perto = (chave: string, antes: number, titulo: (quando: string) => string, detalhe: (d: DataNoAviso) => string): void => {
    const d = data(chave);
    if (!d || d === vale || d.dia < dia || somarDias(d.dia, -antes) > dia) return;
    por(d, {
      chave: `${chave}:${d.dia}`,
      marco: d.dia === dia ? 'no_dia' : 'antes',
      titulo: titulo(d.dia === dia ? 'hoje' : `em ${dataNaTela(d.dia)}`),
      detalhe: detalhe(d),
      tipo: 'vencimento_dia_seguro',
      dados: { soVer: true },
    });
  };
  if (familia === 'auto_infracao') perto('desconto', AVISO_PERTO_DIAS, (q) => `o desconto da multa acaba ${q}`, (d) => (d.conta ? `${d.conta}.` : 'Confira no papel se pagar com ele é desistir da defesa.'));
  if (familia === 'seguro') perto('parcela', AVISO_PERTO_DIAS, (q) => `a última parcela vence ${q}`, () => 'Não pode atrasar.');
  if (familia === 'convencao') perto('data_base', DATA_BASE_DIAS, (q) => `a data-base é ${q}`, () => 'É quando o piso costuma mudar. Procure os valores novos.');

  const [fim, abre, fecha] = [data('fim'), data('abre'), data('fecha')];
  if (familia === 'aluguel' && fim && abre && fecha && fecha.dia >= dia) {
    for (const [meses, dura] of LEMBRETES_DO_ALUGUEL) {
      const desde = somarMeses(fim.dia, -meses);
      if (meses > p.avisoAluguelMeses || desde > dia || somarDias(desde, dura) <= dia) continue;
      por(meses === 12 ? fecha : abre, {
        chave: `renovacao_${meses}:${fim.dia}`,
        marco: `meses_${meses}`,
        titulo: meses === 12 ? 'a janela da renovação abriu' : `faltam ${meses} meses para o fim`,
        detalhe: `A janela da renovação vai de ${dataNaTela(abre.dia)} a ${dataNaTela(fecha.dia)}. Depois, o direito acaba.`,
        tipo: 'vencimento_dia_seguro',
        dados: { soVer: true },
      });
    }
  }
  return fora;
}

/** "Se ninguém responder", no papel com várias datas: o que o Regem faz de verdade com este aviso. `null` = o papel de uma data. */
export function semRespostaDasDatas(dados: unknown): string | null {
  const d = (dados ?? {}) as Record<string, unknown>;
  if (typeof d.data !== 'string' || typeof d.venceEm !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.venceEm)) return null;
  if (d.soVer === true) return 'é só um lembrete: ele fecha sozinho';
  const quando = dataNaTela(d.venceEm);
  return d.marco === 'vencido'
    ? `${d.data}: ${quando}. A data já passou, e o aviso continua aberto até ela mudar ou o papel sair de Vencimentos`
    : `${d.data}: ${quando}. O aviso continua aberto`;
}

/**
 * VD-2 na entrega: o aviso deste papel pode ir a esta pessoa? O presidente recebe sempre; os outros, só o papel que não é
 * reservado. A mesma régua na entrega pelo WhatsApp (`entregar`) e no "Para você" (`ehMeu`).
 */
export function vencimentoPodeIrA(a: { tipo: string; dados?: unknown }, nivel: string | null | undefined): boolean {
  if (!ehAvisoDeVencimento(a.tipo) || nivel === 'presidente') return true;
  return (a.dados as any)?.soPresidente !== true;
}
