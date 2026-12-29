import { ONDE_VOLTA_A_VENDER } from '../../common/fora-de-venda';
import { deFora } from '../governo/governo.textos';
import type { CasoPassouMal } from '../seguranca-alimentos/caso-tela';
import { aLoja, junta } from '../seguranca-alimentos/equipe-contas';
import type { ProcedimentosNaTela } from '../seguranca-alimentos/procedimentos-tela';
import { nomeEMarca } from '../seguranca-alimentos/recolhidos-contas';
import type { GavetaDoRecolhido } from '../seguranca-alimentos/recolhidos-tela';
import { maiuscula, ONDE_FICA_A_EQUIPE, ONDE_FICAM_OS_AJUSTES, ONDE_FICAM_OS_PRAZOS } from './mister-acoes-cozinha';
import type { PrazoQuePassa } from './mister-cozinha-avisos-cadastro';
import { comFora, mensagemDoQueJuntei, NOME_DO_USO, ONDE_FICA_O_CASO } from './mister-cozinha-consulta';

// O QUE O BOTÃO DE UM AVISO DA COZINHA RESPONDE (fase S5): só os textos, sem banco. Quem confere a pessoa, lê o que há agora e faz é
// `mister-cozinha-avisos-toques.ts`.
//
//  • A mensagem que leva botão ou link é cortada calada em 1.024 letras: a lista comprida diz quantas linhas ficaram na tela.
//  • Nenhum texto dá a comida por boa nem por ruim, nem diz de onde veio o mal-estar: quem decide é a pessoa.

type Parte = string | null | false;
const partes = (...p: Parte[]): string => p.filter((x): x is string => !!x).join('\n\n');

/** As linhas que cabem em `letras`, e quantas ficaram de fora. A primeira sempre entra. */
export function listaQueCabe(itens: readonly string[], letras: number): string {
  const ditas: string[] = [];
  let usadas = 0;
  for (const i of itens) {
    usadas += i.length + 3;
    if (ditas.length && usadas > letras) break;
    ditas.push(`• ${i}`);
  }
  const faltam = itens.length - ditas.length;
  return [...ditas, ...(faltam ? [`• e mais ${faltam}, na tela`] : [])].join('\n');
}

export const NAO_E_MAIS_SEU = 'Este aviso não está mais disponível para você: o seu perfil ou a sua loja mudou. Quem muda o perfil é o presidente.';

// ─── O recolhido ─────────────────────────────────────────────────────────────

export const QUEM_CONFERIA_SAIU = `Quem ia conferir não está mais na equipe desta loja. Me diga outro nome, ou veja quem responde pela cozinha em ${ONDE_FICAM_OS_AJUSTES}.`;

/** "Ver os pratos": onde o produto entra, pelas fichas técnicas. `tira`: esta pessoa pode tirar um prato de venda. */
export function osPratosDoRecolhido(g: Pick<GavetaDoRecolhido, 'nome' | 'marca' | 'onde'>, tira: boolean): string {
  const { pratos, complementos } = g.onde;
  return partes(
    `*${maiuscula(deFora(nomeEMarca(g), 90))}*`,
    pratos.length > 0 && `Pelas fichas técnicas, vai em:\n${listaQueCabe(pratos.map(comFora), 400)}`,
    complementos.length > 0 && `${pratos.length ? 'Também em' : 'Vai em'} complementos, que se pausam em Cadastros › Cardápio:\n${listaQueCabe(complementos.map((c) => deFora(c, 80)), 160)}`,
    !pratos.length && !complementos.length && 'Nenhuma ficha técnica usa este insumo. Confira com a cozinha onde ele vai.',
    tira && pratos.some((p) => !p.fora) && 'Se eles continuam à venda, quem decide é você. Para tirar um, me diga qual: eu mostro antes o que sai.',
  );
}

// ─── O cliente que passou mal ────────────────────────────────────────────────

/** Vai numa mensagem sem botão nem link: é comprida, e leva o nome de quem estava na cozinha. */
export const oQueJuntei = (c: CasoPassouMal): string => partes(!c.aberto && 'Este caso já foi fechado em Atendimento.', mensagemDoQueJuntei(c));
/** O que fica guardado no lugar daquela mensagem, para quando a pessoa a citar: a IA não recebe o nome de ninguém da equipe por aqui. */
export const NA_MEMORIA_DO_CASO = 'O que o Regem juntou do caso do cliente que passou mal. Para falar dele, leia cozinha_e_alimentos, no assunto passou_mal.';

export const PRATOS_JA_FORA = `Os pratos deste pedido já estão fora de venda. Para voltar, só na tela, com o PIN: ${ONDE_VOLTA_A_VENDER}.`;
export const QUAL_FOI_O_PRATO = `Eu não sei que prato foi neste pedido. Me diga qual você quer tirar, ou escolha em ${ONDE_FICA_O_CASO}.`;
/** Cada prato é uma pergunta com botão: passando de três, os outros ficam ditos pelo nome. */
export const osOutrosPratos = (nomes: readonly string[]): string =>
  `${nomes.length === 1 ? 'Falta um prato' : `Faltam ${nomes.length} pratos`} deste pedido: ${junta(nomes.slice(0, 6).map((n) => `"${deFora(n, 80)}"`))}${nomes.length > 6 ? ' e outros' : ''}. Me diga qual você quer tirar, ou escolha em ${ONDE_FICA_O_CASO}.`;

// ─── A regra nova ────────────────────────────────────────────────────────────

/** "Ver os rascunhos": o que já dá para ler e assinar. Assinar é sempre na tela, com o PIN. */
export function osRascunhos(p: ProcedimentosNaTela, loja: string): string {
  const prontos = [p.manual, ...p.lista].filter((x) => x.situacao === 'rascunho').map((x) => x.nome);
  const daLoja = aLoja(deFora(loja, 60));
  if (!prontos.length) return `Nenhum rascunho espera por você na ${daLoja} agora. O que ainda falta está em ${ONDE_FICA_A_EQUIPE}.`;
  return partes(
    `Prontos para você ler, na ${daLoja}:\n${listaQueCabe(prontos, 500)}`,
    'Eu montei com o que a loja informou, para você conferir. Ler e assinar é na tela, com o seu PIN.',
  );
}
export const oQueFaltaNaLoja = (loja: string): string => `O que falta na ${aLoja(deFora(loja, 60))} está em ${ONDE_FICA_A_EQUIPE}: uma linha para cada coisa, com o que fazer.`;
/** Junto do "Me lembre": o que dá para fazer enquanto o dia não chega. */
export const ENQUANTO_ISSO = 'Enquanto isso, dá para adiantar o curso:';

// ─── O cadastro ──────────────────────────────────────────────────────────────

/** "Ver os outros": os prazos que também passam do limite, menos o do aviso. */
export function asOutrasEtiquetas(outros: readonly PrazoQuePassa[]): string {
  if (!outros.length) return 'Nenhuma outra etiqueta passa do máximo agora.';
  return partes(
    `${outros.length === 1 ? 'Também passa' : 'Também passam'} do máximo:\n${listaQueCabe(outros.map((p) => `${deFora(p.nome, 80)}${p.uso === 'aberto' ? `, ${NOME_DO_USO.aberto}` : ''}. ${deFora(p.texto, 160)}`), 640)}`,
    `Para mudar uma, me diga qual. Ou mude em ${ONDE_FICAM_OS_PRAZOS}.`,
  );
}
export const ondeInformarOPrato = (nome: string): string =>
  `Em Cadastros › Cardápio › Avisos ao cliente, procure "${deFora(nome, 80)}" e diga o que ele leva. Enquanto ninguém disser, o cliente que perguntar ouve "não temos essa informação".`;
