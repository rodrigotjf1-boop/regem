import { contatoDa99 } from '../../common/telefone-da-99';
import { junta } from '../dados-da-loja/dados.frases';

// O DADO DE CLIENTE QUE O PRESIDENTE LIBEROU (QF-10): como ele se escreve. O número que não é do cliente (a central do iFood, o que a 99 empresta) é dito como o que
// é: ninguém manda ao Procon um 0800 no lugar do telefone de uma pessoa.

export type CampoDoCliente = 'nome' | 'telefone' | 'endereco';
export const CAMPOS_DO_CLIENTE: readonly CampoDoCliente[] = ['nome', 'telefone', 'endereco'];
const DITO: Record<CampoDoCliente, string> = { nome: 'nome', telefone: 'telefone', endereco: 'endereço' };
/** Na ordem da tela, com acento. */
export const dizerCampos = (campos: readonly string[]): string[] => CAMPOS_DO_CLIENTE.filter((c) => campos.includes(c)).map((c) => DITO[c]);
/** "Telefone e endereço de cliente": o que continua fora. Vazio = os três foram liberados. */
export const oQueContinuaFora = (campos: readonly string[]): string => junta(CAMPOS_DO_CLIENTE.filter((c) => !campos.includes(c)).map((c) => DITO[c]));

const SEM_TELEFONE = 'O aplicativo não informa o telefone do cliente';
export function telefoneParaMostrar(p: { canal: string | null; telefone: string | null; daPlataforma?: unknown }): string {
  if (p.canal === '99food' && p.daPlataforma) return contatoDa99({ receive_address: p.daPlataforma }).celular ?? SEM_TELEFONE;
  const digitos = String(p.telefone ?? '').replace(/\D/g, '');
  if (!digitos) return p.canal === 'ifood' || p.canal === '99food' ? SEM_TELEFONE : 'Sem o telefone';
  return p.canal === 'ifood' || /^(55)?0800/.test(digitos) ? SEM_TELEFONE : String(p.telefone).trim();
}

/** Uma linha só. O pedido que o cliente buscou não tem endereço. */
export function enderecoDoPedido(e: Record<string, unknown> | null | undefined): string {
  const t = (k: string): string => String(e?.[k] ?? '').replace(/\s+/g, ' ').trim();
  if (t('tipo') && t('tipo') !== 'entrega') return 'O cliente buscou na loja';
  const rua = [t('rua'), t('numero')].filter(Boolean).join(', ');
  const inteiro = rua ? [rua, t('bairro'), [t('cidade'), t('uf')].filter(Boolean).join('/'), t('cep')].filter(Boolean).join(', ') : t('endereco');
  return inteiro || 'Sem o endereço';
}
