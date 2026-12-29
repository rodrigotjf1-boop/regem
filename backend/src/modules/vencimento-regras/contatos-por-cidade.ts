import { segurancaDosAlimentosDisponivel } from '../../common/seguranca-dos-alimentos';
import type { Prazo } from './vencimento-regras';

// O TELEFONE DE UM ÓRGÃO, POR CIDADE (fase S4 da "Segurança dos alimentos", SA-12). É da distribuição, como as regras por cidade, e mora na
// mesma tabela: a mesma escolha pelo lugar da loja e a mesma conferência a cada 180 dias. No lugar do prazo em palavras vai o telefone, e no
// da norma, a página oficial de onde ele saiu. Não é papel de loja: não aparece em Vencimentos, e só o console o oferece com a peça ligada.

export const TELEFONE_DA_VIGILANCIA = 'telefone_da_vigilancia';

export interface ContatoPorCidade {
  tipo: string;
  nome: string;
  folga: number;
  /** A tela troca "prazo" por "telefone" e "norma" por "de onde saiu". */
  contato: true;
}
const CONTATOS: readonly ContatoPorCidade[] = [{ tipo: TELEFONE_DA_VIGILANCIA, nome: 'Telefone da Vigilância Sanitária', folga: 0, contato: true }];

/** O que o console oferece hoje. */
export const contatosPorCidade = (): readonly ContatoPorCidade[] => (segurancaDosAlimentosDisponivel() ? CONTATOS : []);
export const contatoDoTipo = (tipo: unknown): ContatoPorCidade | undefined => CONTATOS.find((c) => c.tipo === tipo);

/** O que falta para o contato valer. Nulo: está certo. */
export function oQueFaltaNoContato(p: Pick<Prazo, 'prazoTipo' | 'prazoTexto'>, folgaDias: number | null): string | null {
  // 150, 156 e 136 são telefones: três algarismos já bastam.
  if (p.prazoTipo !== 'texto' || !/\d{3}/.test(String(p.prazoTexto ?? '').replace(/[\s().-]/g, ''))) return 'Escreva o telefone, com o DDD quando houver.';
  return folgaDias === null ? null : 'O telefone não tem folga.';
}
