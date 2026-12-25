import { raizDoCnpj } from '../../common/cnpj';
import type { ContaAgora } from './conta-agora';
import { documentoLido, normalizarNome } from './quem-recebe';

// O COMPROVANTE CONTRA A CONTA (CB-6 e CB-13) — só regra, sem banco: o dinheiro foi para quem devia receber? Só o CNPJ responde. O nome
// parecido é justamente o que o golpista usa; sem um documento para comparar, quem confere é a pessoa.

/** Quem devia receber: o cadastro do fornecedor ou, sem ele, a cobrança que não está sob suspeita. */
export interface QuemDevia { cnpj: string | null; nome: string | null }
/** A conta que pode ser a de um pagamento, com quem devia receber por ela. */
export interface ContaDoPagamento { conta: ContaAgora; devia: QuemDevia }
export type ParaQuemFoi = 'certo' | 'outro' | 'nao_sei';

/** O documento de quem recebeu, como o banco escreveu no comprovante (o CPF vem escondido, e ainda diz que é uma pessoa). */
export function paraQuemFoi(documento: string | null, devia: QuemDevia): ParaQuemFoi {
  const recebeu = documentoLido(documento);
  if (!devia.cnpj || (!recebeu.cnpj && !recebeu.cpf)) return 'nao_sei';
  // Outra filial do mesmo CNPJ é a mesma empresa.
  return recebeu.cnpj && raizDoCnpj(recebeu.cnpj) === raizDoCnpj(devia.cnpj) ? 'certo' : 'outro';
}

/** As palavras que não dizem de quem é a conta. */
const SEM_PESO = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o', 'conta', 'boleto', 'fatura', 'fornecedor', 'ltda', 'me', 'sa', 'eireli']);

/** O nome que a pessoa disse ("o boleto da Boa Vista") é o desta conta? Todas as palavras que pesam precisam estar nele. */
export function ehDeQuemFalou(dito: string, nomes: readonly (string | null | undefined)[]): boolean {
  const palavras = normalizarNome(dito).split(' ').filter((p) => p.length > 1 && !SEM_PESO.has(p));
  if (!palavras.length) return false;
  return nomes.some((n) => {
    const nome = ` ${normalizarNome(n)} `;
    return palavras.every((p) => nome.includes(` ${p}`));
  });
}
