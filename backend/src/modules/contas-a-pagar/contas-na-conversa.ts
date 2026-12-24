import { cabecalho } from '../../common/documento-por-foto';
import type { ContaAgora } from './conta-agora';
import { FAIXA_DO_PORQUE, textoDoMotivo } from './quem-recebe';

// O QUE O MISTER DIZ DE UMA CONTA A PAGAR — só texto, sem banco. Quem ouve é o presidente (só ele manda documento por foto), e por isso o
// valor aparece. Nenhum número inteiro de conta de banco, de Pix nem de CPF: os motivos já saem da conferência com a máscara. E nenhuma
// frase oferece pagar: liberar, lançar e dar baixa são na tela, com o PIN de aprovação ou com a prova.

/** O papel que chegou: o título da mensagem é o dele, como foi lido. */
export interface Papel { tipo: 'boleto' | 'conta'; beneficiario: string | null; valorCentavos: number | null; vencimento: string | null }

const LUGAR = 'Financeiro › Contas a pagar';

/** Por onde confirmar que a cobrança é de verdade: nunca pelo número que está nela. */
function porOndeConfirmar(fornecedor: string | null, telefone: string | null): string {
  if (!fornecedor) return 'Antes de pagar, confira pelo caminho oficial de quem cobra, nunca pelo número que está na cobrança.';
  return `Antes de pagar, ligue para ${fornecedor} ${telefone ? `no ${telefone}, o número do seu cadastro` : 'num número que você já usa'}, nunca no da cobrança.`;
}

/** A segurada: cada motivo, por onde confirmar e onde se resolve. Sem botão nenhum. */
export function dizSegurada(c: Pick<ContaAgora, 'motivos' | 'fornecedor'>, papel: Papel, o: { jaEstava: boolean; telefone: string | null }): string {
  const motivos = c.motivos.map((m) => `• ${textoDoMotivo(m, true)}`).join('\n');
  return [
    cabecalho(papel),
    `${o.jaEstava ? '⚠️ Esta cobrança já estava segurada. Continuo sem lançar:' : '⚠️ Segurei e não lancei:'}\n${motivos}`,
    `${porOndeConfirmar(c.fornecedor, o.telefone)}\nLiberar ou descartar é em ${LUGAR}.`,
  ].join('\n\n');
}

/** A que confere, mas pede o "sim" de alguém: o porquê, e onde se lança. */
export function dizAConferir(c: Pick<ContaAgora, 'porque'>, papel: Papel): string {
  const f = FAIXA_DO_PORQUE[c.porque ?? 'pede_pin'];
  // Lançar com o PIN é a frase seguinte: a da faixa não se repete.
  const porque = `${f.titulo}. ${f.texto}`.replace(/\s*Lançar pede o PIN de aprovação\.$/, '');
  return `${cabecalho(papel)}\n\n${porque}\n\nNão lancei: ela está em ${LUGAR}, em "A conferir". Lançar é lá, com o seu PIN de aprovação.`;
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

/** "Mandar outra foto" numa cobrança segurada. */
export const OUTRA_FOTO_NA_SEGURADA = `Esta cobrança está segurada, e outra foto não muda isso. Liberar ou descartar é em ${LUGAR}.`;
/** A conferência não rodou agora: nada foi lançado, e o botão tenta de novo. */
export const NAO_CONFERI = 'Não consegui conferir quem recebe agora. Nada foi lançado.';
