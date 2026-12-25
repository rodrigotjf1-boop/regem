import { cabecalho, diaComSemana } from '../../common/documento-por-foto';
import type { ContaAgora } from './conta-agora';
import { datasDoCorte, DIAS_DO_AVISO_DA_LUZ, doServico } from './corte-de-consumo';
import { FAIXA_DO_PORQUE, textoDoMotivo } from './quem-recebe';

// O QUE O MISTER DIZ DE UMA CONTA A PAGAR — só texto, sem banco. Nenhum número inteiro de conta de banco, de Pix nem de CPF: os motivos já
// saem da conferência com a máscara. E nenhuma frase oferece pagar: liberar, lançar e dar baixa pedem o PIN de aprovação ou a prova.

/** O papel que chegou: o título da mensagem é o dele, como foi lido. */
export interface Papel { tipo: 'boleto' | 'conta'; beneficiario: string | null; valorCentavos: number | null; vencimento: string | null }

/**
 * Quem lê, e com o que na mão. `tela`: sem botão embaixo (a conexão por QR Code), a frase diz onde se resolve. `botoes`: um toque pede o
 * PIN. `gerente`: só o presidente libera, e o telefone do fornecedor não vai a ele.
 */
export type ParaQuem = 'tela' | 'botoes' | 'gerente';

const LUGAR = 'Financeiro › Contas a pagar';

/** Por onde confirmar que a cobrança é de verdade: nunca pelo número que está nela. */
function porOndeConfirmar(fornecedor: string | null, telefone: string | null): string {
  if (!fornecedor) return 'Antes de pagar, confira pelo caminho oficial de quem cobra, nunca pelo número que está na cobrança.';
  return `Antes de pagar, ligue para ${fornecedor} ${telefone ? `no ${telefone}, o número do seu cadastro` : 'num número que você já usa'}, nunca no da cobrança.`;
}

/** A segurada: cada motivo, por onde confirmar e como se resolve. */
export function dizSegurada(
  c: Pick<ContaAgora, 'motivos' | 'fornecedor'>, papel: Papel, o: { jaEstava: boolean; telefone: string | null; para?: ParaQuem; veValores?: boolean },
): string {
  const motivos = c.motivos.map((m) => `• ${textoDoMotivo(m, o.veValores !== false)}`).join('\n');
  const confirme = porOndeConfirmar(c.fornecedor, o.telefone);
  return [
    cabecalho(papel),
    `${o.jaEstava ? '⚠️ Esta cobrança já estava segurada. Continuo sem lançar:' : '⚠️ Segurei e não lancei:'}\n${motivos}`,
    o.para === 'gerente' ? 'Não pague e não responda a quem cobrou. Só o presidente libera, com o PIN dele.'
      : o.para === 'botoes' ? `${confirme}\nLiberar pede o seu PIN, e vale só para esta conta.` : `${confirme}\nLiberar ou descartar é em ${LUGAR}.`,
  ].join('\n\n');
}

/** O porquê de esperar o "sim". Lançar com o PIN é a frase seguinte de quem chama: a da faixa não se repete. */
export function porqueAConferir(porque: ContaAgora['porque']): string {
  const f = FAIXA_DO_PORQUE[porque ?? 'pede_pin'];
  return `${f.titulo}. ${f.texto}`.replace(/\s*Lançar pede o PIN de aprovação\.$/, '');
}

/** A que confere, mas pede o "sim" de alguém: o porquê, e como se lança. O gerente lança a da loja dele, com o PIN dele (CB-4). */
export function dizAConferir(c: Pick<ContaAgora, 'porque'>, papel: Papel, comBotoes = false): string {
  return `${cabecalho(papel)}\n\n${porqueAConferir(c.porque)}\n\n${
    comBotoes ? 'Lanço nas contas a pagar? Lançar pede o seu PIN de aprovação.' : `Não lancei: ela está em ${LUGAR}, em "A conferir". Lançar é lá, com o seu PIN de aprovação.`}`;
}

/** O papel é um aviso de corte (CB-10): desde quando o corte pode acontecer, de onde saiu a data e até quando pagar com folga. */
export function dizOCorte(c: Pick<ContaAgora, 'base' | 'categoria' | 'corte'>): string | null {
  const { corte } = c;
  if (!corte) return null;
  const abre = `⚠️ É um aviso de corte${doServico(c.categoria)}${corte.avisoEm ? `, de ${diaComSemana(corte.avisoEm)}` : ''}.`;
  if (c.base === 'paga') return `${abre} Esta conta está paga no Regem: mostre o comprovante à empresa e confirme que ela recebeu.`;
  if (!corte.aPartirDe) return `${abre} O papel não diz o dia do corte. Confirme com a empresa e pague quanto antes.`;
  const daConta = datasDoCorte({ categoria: c.categoria, avisoEm: corte.avisoEm, impressa: null }).aPartirDe === corte.aPartirDe;
  return [
    abre,
    daConta
      ? `A distribuidora precisa avisar com pelo menos ${DIAS_DO_AVISO_DA_LUZ} dias, e o corte não pode começar em feriado, na véspera de um, nem na sexta, no sábado ou no domingo. A primeira data possível é ${diaComSemana(corte.aPartirDe)}.`
      : `O papel diz que o corte pode acontecer a partir de ${diaComSemana(corte.aPartirDe)}.`,
    corte.ultimoDia && `Último dia seguro para pagar: ${diaComSemana(corte.ultimoDia)}.`,
  ].filter(Boolean).join(' ');
}

/** A foto do presidente em que tudo confere (D-AG-62): entrou sozinha, e o "Desfazer" vai junto. */
export function dizLancada(c: Pick<ContaAgora, 'fornecedor'>, papel: Papel, juntou: boolean): string {
  return `${cabecalho(papel)}\n\nO código de barras confere, e quem recebe é ${c.fornecedor ?? 'o seu fornecedor'}, do seu cadastro: o mesmo CNPJ e um banco que já era dele. ${
    juntou ? 'Ficou na conta que o recebimento já tinha criado.' : 'Lancei nas contas a pagar.'}`;
}

/** A mesma cobrança de novo. A paga se diz paga: é o que evita pagar duas vezes. */
export function dizJaNasContas(c: Pick<ContaAgora, 'base'>): string {
  const estado = c.base === 'paga' ? 'já foi paga' : c.base === 'esperando' ? 'já está nas contas a pagar, esperando o comprovante' : 'já está nas contas a pagar';
  return `Esta cobrança ${estado}: não lancei de novo.`;
}

const A_BAIXA = `A baixa fecha em ${LUGAR}: com um toque, quando o pagamento aparecer no extrato, ou com o seu PIN de aprovação.`;
/** "Já paguei" e o "Desfazer" dele (CB-6): a palavra não é prova, então ninguém diz "paga" aqui. */
export const FRASES_DO_JA_PAGUEI = {
  anotei: `Anotei: esperando o comprovante. Paro de avisar desta conta.\n\n${A_BAIXA}`,
  jaEsperava: `Esta conta já está esperando o comprovante.\n\n${A_BAIXA}`,
  jaPaga: 'Esta conta já está paga.',
  segurada: `Esta conta está segurada por suspeita. Veja o motivo em ${LUGAR} antes de pagar.`,
  aConferir: `Esta conta ainda espera a sua conferência, em ${LUGAR}, em "A conferir". Lance antes, e depois diga que pagou.`,
  fora: 'Este boleto não está mais nas contas a pagar.',
  desfeito: 'Desfeito: a conta voltou a avisar.',
  baixaFeita: `Esta conta já está paga. Desfazer a baixa é em ${LUGAR}.`,
  naoEsperava: 'Esta conta não está esperando o comprovante: não há o que desfazer.',
} as const;

/** O "Já paguei" com os botões "Dar baixa com o PIN" e "Desfazer" embaixo. */
export const ESPERANDO_COM_BOTOES = 'Quando o pagamento aparecer no extrato, eu te peço um toque para dar a baixa. Se quiser fechar agora, é com o seu PIN.';
/** Aluguel, seguro e a cobrança que é de outra loja: o gerente mandou a foto, e a conta não é dele. */
export const SO_O_PRESIDENTE_VE = `Esta conta fica com o presidente: é ele quem confere e lança, em ${LUGAR}. Não pague antes de falar com ele.`;
/** A nota do fornecedor por foto (com o estoque) continua só do presidente; a conta a pagar da loja, o gerente manda. */
export const NOTA_E_COM_O_PRESIDENTE = 'A nota do fornecedor, por foto, é só com o presidente. A conta a pagar da sua loja, pode mandar aqui.';

/** "Mandar outra foto" numa cobrança segurada. */
export const OUTRA_FOTO_NA_SEGURADA = `Esta cobrança está segurada, e outra foto não muda isso. Liberar ou descartar é em ${LUGAR}.`;
/** A conferência não rodou agora: nada foi lançado, e o botão tenta de novo. */
export const NAO_CONFERI = 'Não consegui conferir quem recebe agora. Nada foi lançado.';
