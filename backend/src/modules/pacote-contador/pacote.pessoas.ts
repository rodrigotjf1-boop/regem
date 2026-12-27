// QUEM RECEBE O PACOTE (PC-3 e PC-4): até cinco pessoas do escritório, cada uma com o que cuida. O contato só vale depois que a própria pessoa digita os
// dois códigos, um do e-mail e um do WhatsApp. Funções puras: limpar o que foi escrito, o que uma mudança mexe e em que pé o contato está.
import { emailParaEnvio, telefoneParaWhatsapp } from '../compras/pedido-texto';
import { recusa } from '../governo/governo.comum';
import type { Cuida } from './pacote.partes';
import { daPessoa } from './pacote.textos';

export const PESSOAS_NO_MAXIMO = 5;
/** Quanto tempo a pessoa tem para digitar os dois códigos. */
export const HORAS_PARA_CONFIRMAR = 72;
/** Quantos códigos errados param o link. */
export const ERROS_NO_MAXIMO = 5;
export const CODIGOS_POR_DIA = 5;
export const SEGUNDOS_ENTRE_CODIGOS = 60;

export type Contato = { nome: string; cuida: Cuida; email: string; whatsapp: string };

/** O que cada um recebe, na linha dela em Ajustes. */
export const O_QUE_RECEBE: Readonly<Record<Cuida, string>> = {
  fiscal: 'Notas, vendas, bebida, estoque e banco',
  folha: 'Ponto, gorjeta e mudanças da equipe',
  tudo: 'Todas as partes',
};

export function lerNome(v: unknown): string {
  const nome = daPessoa(v, 80);
  if (nome.length < 2) throw recusa('Escreva o nome da pessoa.', 'NOME_INVALIDO');
  return nome;
}
export function lerEmail(v: unknown): string {
  const email = emailParaEnvio(v)?.toLowerCase();
  if (!email || email.length < 6 || email.length > 160) throw recusa('Confira o e-mail.', 'EMAIL_INVALIDO');
  return email;
}
/** Com o 55. O de outro país vem com o "+" na frente. */
export function lerWhatsapp(v: unknown): string {
  const numero = telefoneParaWhatsapp(v);
  if (!numero || !/^\d{10,15}$/.test(numero)) throw recusa('Confira o WhatsApp, com o DDD.', 'WHATSAPP_INVALIDO');
  return numero;
}

export type OQueMuda = { nome: boolean; cuida: boolean; email: boolean; whatsapp: boolean };
export const oQueMuda = (antes: Contato, depois: Contato): OQueMuda => ({
  nome: antes.nome !== depois.nome, cuida: antes.cuida !== depois.cuida, email: antes.email !== depois.email, whatsapp: antes.whatsapp !== depois.whatsapp,
});
export const mudaAlgo = (m: OQueMuda): boolean => m.nome || m.cuida || m.email || m.whatsapp;
export const mudaOContato = (m: OQueMuda): boolean => m.email || m.whatsapp;
/** O nome se corrige sem PIN; para onde o pacote vai e o que a pessoa abre, só com ele. */
export const pedePin = (m: OQueMuda): boolean => m.cuida || mudaOContato(m);
/** O link que ela já tem mostra partes que deixaram de ser dela. */
export const deixaDeVer = (antes: Cuida, depois: Cuida): boolean => antes !== depois && depois !== 'tudo';

export type SituacaoDoContato = 'conferido' | 'esperando' | 'venceu' | 'parou';
/** `conferencia`: a última. "Parou": cinco códigos errados. */
export function situacaoDoContato(p: { confirmadoEm: Date | null; conferencia: { venceu: boolean; erros: boolean } | null }): SituacaoDoContato {
  if (p.confirmadoEm) return 'conferido';
  if (p.conferencia?.erros) return 'parou';
  return p.conferencia && !p.conferencia.venceu ? 'esperando' : 'venceu';
}
