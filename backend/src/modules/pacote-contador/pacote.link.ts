// O ENDEREÇO E OS CÓDIGOS DO PACOTE (PC-3): o endereço vai por e-mail e o código pelo WhatsApp, e quem pega um não abre com o outro.
//
// O banco guarda só o resumo de cada um. O endereço de um link (e os códigos que confirmam um contato) saem do id da linha com a chave deste
// servidor (`derivar`): na hora de mandar, e de mandar de novo, eles se refazem iguais, sem ficar escritos na fila de recados, na resposta da tela
// ou no log. O código que abre a página é sorteado a cada pedido e sai na hora.
import { randomInt, timingSafeEqual } from 'node:crypto';
import { derivar } from '../../common/cifra-segredo';
import { hashDoCodigo } from '../admissao/link-da-admissao';
import { baseDoApp } from '../vagas/pagina-para-o-robo';

export { codigoTemFormato as ehEndereco, hashDoCodigo as resumoDe, novoCodigo as novaSessao } from '../admissao/link-da-admissao';

/** O endereço (32 letras) de uma linha de `pacote_envio` ou `pacote_contato`. */
export const enderecoDe = (id: string): string => derivar(`pacote:link:${id}`).subarray(0, 24).toString('base64url');
/** A página pública do pacote: `${APP_URL}/k/<endereço>`. */
export const urlDoPacote = (endereco: string): string => `${baseDoApp()}/k/${endereco}`;

/** De que contato do advogado o link é: o e-mail e o WhatsApp do dia do envio, em resumo. Nulo: falta um dos dois. */
export const contatoDoAdvogado = (a: { email: string | null; whatsapp: string | null } | null): string | null => (a?.email && a.whatsapp ? hashDoCodigo(`advogado:${a.email.toLowerCase()}:${a.whatsapp}`) : null);

const SEIS = 1_000_000;
const comSeis = (n: number): string => String(n % SEIS).padStart(6, '0');

/** Os dois códigos que confirmam um contato: um segue por e-mail, o outro pelo WhatsApp. */
export const codigoDoContato = (id: string, por: 'email' | 'whatsapp'): string => comSeis(derivar(`pacote:codigo-${por}:${id}`).readUInt32BE(0));
/** O código que abre a página: outro a cada pedido. */
export const novoCodigoDaPagina = (): string => comSeis(randomInt(0, SEIS));

/** O resumo do código leva o endereço junto: seis números sozinhos se adivinham de um banco copiado, e o endereço não está nele. */
export const resumoDoCodigo = (endereco: string, codigo: string): string => hashDoCodigo(`${endereco}:${codigo}`);
export const mesmoResumo = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** O código como a pessoa digita: com espaço ou hífen no meio também vale. Outra coisa não é um código. */
export function codigoDigitado(v: unknown): string | null {
  const so = typeof v === 'string' ? v.replace(/[\s-]/g, '') : '';
  return /^\d{6}$/.test(so) ? so : null;
}
