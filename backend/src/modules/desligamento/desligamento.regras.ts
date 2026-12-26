import { BadRequestException } from '@nestjs/common';
import { dataNoFuso, hojeISO, somarDias } from '../../common/data';
import { exigirBooleano } from '../../common/exigir';
import { diasEntre, ehDia } from '../../common/regras-escala';
import { telefoneParaWhatsapp } from '../compras/pedido-texto';

// AS REGRAS DO DESLIGAMENTO (mig 135), puras: ler o que a tela manda e dizer até quando vale o acesso da pessoa.
//
// O ACESSO VAI ATÉ O ÚLTIMO DIA. Quem cumpre o aviso, quem pediu demissão para o dia 30 e quem está no fim da experiência
// trabalha até lá: entra no app e bate o ponto. Passado o último dia, a rotina (`desligamento-rotina.service.ts`) encerra o
// acesso. Só a justa causa e a saída que já aconteceu encerram na hora do registro.
//
// O último dia é um campo só, `desligamento_data`: no aviso trabalhado ele é o `aviso_fim`.

export const TIPOS_DE_DESLIGAMENTO = ['sem_justa_causa', 'justa_causa', 'pedido_demissao', 'acordo', 'experiencia'] as const;
export type TipoDeDesligamento = (typeof TIPOS_DE_DESLIGAMENTO)[number];
export type OpcaoDoAviso = '2h' | '7dias';

/** O aviso vai de 30 a 90 dias: 30, mais 3 por ano de casa (CLT, art. 487; Lei 12.506/2011). */
export const DIAS_DO_AVISO = { min: 30, max: 90 } as const;
/** O registro de uma saída que já aconteceu pode ser antigo; o de uma que vai acontecer, não passa disto. */
const DIAS_PARA_A_FRENTE = 180;
const PRIMEIRO_DIA_ACEITO = '2000-01-01';
/** O início do aviso, contado de hoje: para trás (registro atrasado) e para a frente. */
const INICIO_DO_AVISO = { antes: 120, depois: 120 } as const;
const LETRAS_DO_MOTIVO = 500;

const CAMPOS = [
  'tipo', 'motivo', 'avisoInicio', 'avisoOpcao', 'avisoDias', 'desligamentoData', 'enviarPonto', 'contadorId', 'pontoInicio', 'pontoFim',
] as const;

export interface PedidoDeDesligamento {
  tipo: TipoDeDesligamento;
  motivo: string | null;
  /** Só na dispensa sem justa causa com o aviso trabalhado (CLT, art. 488). */
  aviso: { inicio: string; fim: string; opcao: OpcaoDoAviso } | null;
  ultimoDia: string;
  enviarPonto: boolean;
  contadorId: string | null;
  pontoInicio: string;
  pontoFim: string;
}

const recusa = (message: string, code: string) => new BadRequestException({ message, code });
const vazio = (v: unknown) => v === undefined || v === null || v === '';

function dia(v: unknown, oQue: string): string {
  if (!ehDia(v)) throw recusa(`${oQue}: informe um dia que exista.`, 'DESLIGAMENTO_DATA');
  return v;
}

/**
 * O corpo do "Registrar desligamento", campo a campo (V158): o valor que não serve é recusado com o motivo, antes de qualquer
 * gravação. Nada é "consertado" calado: 15 dias de aviso não viram 30, e um aviso pela metade não vira saída imediata.
 */
export function lerDesligamento(corpo: unknown, hoje: string = hojeISO()): PedidoDeDesligamento {
  const d = (corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : {}) as Record<string, unknown>;
  const aMais = Object.keys(d).filter((k) => !(CAMPOS as readonly string[]).includes(k));
  if (aMais.length) throw recusa(`Campo desconhecido no desligamento: ${aMais.slice(0, 3).join(', ')}.`, 'DESLIGAMENTO_CAMPO');

  const tipo = d.tipo as TipoDeDesligamento;
  if (!TIPOS_DE_DESLIGAMENTO.includes(tipo)) throw recusa('Escolha o tipo de desligamento.', 'DESLIGAMENTO_TIPO');

  let motivo: string | null = null;
  if (!vazio(d.motivo)) {
    if (typeof d.motivo !== 'string') throw recusa('O motivo precisa ser um texto.', 'DESLIGAMENTO_MOTIVO');
    motivo = d.motivo.trim() || null;
    if (motivo && motivo.length > LETRAS_DO_MOTIVO) throw recusa(`O motivo passa de ${LETRAS_DO_MOTIVO} letras.`, 'DESLIGAMENTO_MOTIVO');
  }

  const temAviso = !vazio(d.avisoInicio) || !vazio(d.avisoOpcao);
  if (temAviso && tipo !== 'sem_justa_causa')
    throw recusa('O aviso prévio trabalhado é só da dispensa sem justa causa.', 'DESLIGAMENTO_AVISO');

  let aviso: PedidoDeDesligamento['aviso'] = null;
  let ultimoDia: string;
  if (temAviso) {
    if (vazio(d.avisoInicio)) throw recusa('Informe o primeiro dia do aviso.', 'DESLIGAMENTO_AVISO');
    if (d.avisoOpcao !== '2h' && d.avisoOpcao !== '7dias')
      throw recusa('Escolha como o aviso é cumprido: 2 horas a menos por dia ou 7 dias corridos no fim.', 'DESLIGAMENTO_AVISO');
    const inicio = dia(d.avisoInicio, 'Início do aviso');
    const distancia = diasEntre(hoje, inicio);
    if (distancia < -INICIO_DO_AVISO.antes || distancia > INICIO_DO_AVISO.depois)
      throw recusa(`O início do aviso fica a até ${INICIO_DO_AVISO.depois} dias de hoje. Confira o ano.`, 'DESLIGAMENTO_DATA');
    const dias = vazio(d.avisoDias) ? DIAS_DO_AVISO.min : Number(d.avisoDias);
    if (!Number.isInteger(dias) || dias < DIAS_DO_AVISO.min || dias > DIAS_DO_AVISO.max)
      throw recusa(`O aviso prévio vai de ${DIAS_DO_AVISO.min} a ${DIAS_DO_AVISO.max} dias.`, 'DESLIGAMENTO_AVISO');
    ultimoDia = somarDias(inicio, dias - 1); // o primeiro dia do aviso é o 1º da conta
    aviso = { inicio, fim: ultimoDia, opcao: d.avisoOpcao };
  } else {
    ultimoDia = vazio(d.desligamentoData) ? hoje : dia(d.desligamentoData, 'Data do desligamento');
    if (ultimoDia < PRIMEIRO_DIA_ACEITO || diasEntre(hoje, ultimoDia) > DIAS_PARA_A_FRENTE)
      throw recusa(`A data do desligamento vai até ${DIAS_PARA_A_FRENTE} dias à frente. Confira o ano.`, 'DESLIGAMENTO_DATA');
  }

  const enviarPonto = vazio(d.enviarPonto) ? false : exigirBooleano(d.enviarPonto, 'enviarPonto');
  const contadorId = vazio(d.contadorId) ? null : String(d.contadorId);
  if (enviarPonto && !contadorId)
    throw new BadRequestException('Selecione o contador (ou cadastre um) para enviar o ponto.');
  const pontoFim = vazio(d.pontoFim) ? hoje : dia(d.pontoFim, 'Fim do período do ponto');
  const pontoInicio = vazio(d.pontoInicio) ? somarDias(hoje, -90) : dia(d.pontoInicio, 'Início do período do ponto');
  if (pontoInicio > pontoFim) throw recusa('O período do ponto começa depois de terminar.', 'DESLIGAMENTO_DATA');

  return { tipo, motivo, aviso, ultimoDia, enviarPonto, contadorId, pontoInicio, pontoFim };
}

/** O acesso termina no próprio registro? A justa causa, sempre; o resto, só se o último dia já passou (ou é hoje, sem aviso). */
export function encerraNoRegistro(p: Pick<PedidoDeDesligamento, 'tipo' | 'aviso' | 'ultimoDia'>, hoje: string): boolean {
  if (p.tipo === 'justa_causa') return true;
  return p.aviso ? p.ultimoDia < hoje : p.ultimoDia <= hoje;
}

/** O contador como fica gravado: para onde vai, e se está valendo. */
export type ContatoDoContador = { whatsapp: string; email: string | null; ativo: boolean };
/** O contato muda? O mesmo número escrito de outro jeito não conta; o cadastro antigo que volta a valer, sim. */
export function mudaOContato(antes: ContatoDoContador, depois: ContatoDoContador): boolean {
  const numero = (c: ContatoDoContador) => telefoneParaWhatsapp(c.whatsapp) ?? c.whatsapp.trim();
  const email = (c: ContatoDoContador) => String(c.email ?? '').trim().toLowerCase();
  return numero(antes) !== numero(depois) || email(antes) !== email(depois) || (depois.ativo && !antes.ativo);
}

/**
 * O último dia de trabalho mais recente cujo acesso já terminou em `agora`. Até o meio-dia, o de anteontem; do meio-dia em
 * diante, o de ontem: quem fechou a casa de madrugada, no último dia, ainda registra a saída. `folgaMin` atrasa essa virada (a
 * nuvem espera a loja — ver a rotina).
 */
export function ultimoDiaEncerrado(agora: Date, folgaMin = 0): string {
  const virada = new Date(agora.getTime() - (12 * 60 + folgaMin) * 60_000);
  return somarDias(dataNoFuso(virada), -1);
}
