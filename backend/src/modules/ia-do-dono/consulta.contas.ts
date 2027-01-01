import { diaCurto, diaDaSemanaDe } from '../../common/horario-da-data';
import type { Assunto } from './ligacao.contas';

// As contas de uma CONSULTA da IA do dono (fase VI3; as mesmas do script do protótipo `mockups/regem-ia-do-dono.html`: `sitL`, `NAO`, `FORA`,
// `CANAL`, `total`). Aqui também nascem os títulos do registro "O que ela leu": saem do que o Regem buscou, nunca do que a IA escreveu.

export const DESFECHOS = ['lendo', 'ok', 'parte', 'nao', 'parada', 'falhou'] as const;
export type Desfecho = (typeof DESFECHOS)[number];

/** Por que ela não teve resposta. Lista fechada: o texto que a IA mandou nunca é guardado. */
export const MOTIVOS = ['cliente', 'mudar', 'loja', 'texto', 'assunto', 'nao_existe', 'pedido', 'periodo', 'acesso'] as const;
export type Motivo = (typeof MOTIVOS)[number];

/** O que a tela diz de cada recusa: o que houve, e onde a pessoa vê aquilo no Regem. `{loja}` é a loja da ligação. */
export const NAO: Record<Motivo, readonly [string, string]> = {
  cliente: ['Dado de cliente não sai', 'Você vê em Delivery › Clientes.'],
  mudar: ['Ela só consulta', 'Mudar, pagar e aprovar é só na tela do Regem.'],
  loja: ['A ligação é só da {loja}', 'Ela não vê a outra loja.'],
  texto: ['Texto de outra pessoa não sai', 'Você lê em Delivery › Avaliações.'],
  assunto: ['Este assunto não está liberado para ela', 'Você muda em "O que ela pode ver", na ligação.'],
  nao_existe: ['Ela pediu o que não existe', 'Ela lê só vendas, pedidos, estoque e contas a pagar.'],
  pedido: ['Ela pediu de um jeito que eu não aceito', 'Nada foi lido.'],
  periodo: ['O período é grande demais', 'Ela lê até 31 dias de cada vez.'],
  acesso: ['O acesso não vale mais', 'Nada foi lido.'],
};

/** A resposta que vai para a IA. Diz o que houve e onde a pessoa acha; nunca diz o que existe do outro lado. */
export const RECUSA_PARA_A_IA: Record<Motivo, string> = {
  cliente: 'O Regem não entrega dado de cliente por aqui. A pessoa vê em Delivery › Clientes, no Regem.',
  mudar: 'Esta ligação só consulta. Ela não muda, não paga e não aprova nada. A pessoa faz isso no Regem.',
  loja: 'Esta ligação não vê essa loja.',
  texto: 'O Regem não entrega por aqui o que outra pessoa escreveu. A pessoa lê no Regem.',
  assunto: 'Este assunto não está liberado para esta ligação. O presidente da empresa muda isso no Regem.',
  nao_existe: 'Esta consulta não existe. As que existem são vendas, pedidos, estoque e contas a pagar.',
  pedido: 'Pedido recusado: há um campo que não existe, ou um valor fora da lista. Nada foi lido.',
  periodo: 'O período tem de ter de 1 a 31 dias, até hoje. Nada foi lido.',
  acesso: 'Esta ligação não vale mais.',
};

export type SituacaoDaConsulta = 'parada' | 'nao' | 'parte' | 'ok' | 'falhou';
export function situacaoDaConsulta(c: { desfecho: Desfecho; fora: readonly string[] }): SituacaoDaConsulta {
  if (c.desfecho === 'parada') return 'parada';
  if (c.desfecho === 'nao') return 'nao';
  // A que ficou "lendo" é a que o servidor não terminou: nada saiu.
  if (c.desfecho === 'falhou' || c.desfecho === 'lendo') return 'falhou';
  return c.fora.length ? 'parte' : 'ok';
}

// ── os canais ──

export const CANAIS = ['balcao', 'mesas', 'digital', 'totem', 'lancado', 'food99'] as const;
export type Canal = (typeof CANAIS)[number];
export const NOME_DO_CANAL: Record<Canal, string> = {
  balcao: 'Balcão', mesas: 'Mesas', digital: 'Cardápio digital', totem: 'Totem', lancado: 'Pedido lançado na loja', food99: '99',
};
export const TOTAL_DOS_SEUS_CANAIS = 'Nos seus canais';

/** O que ficou de fora, na ordem em que a tela diz. */
export const FORA = {
  ifood: 'A venda do iFood', food99: 'A venda da 99', outros: 'A venda de outro aplicativo', quem: 'O nome de quem recebe', equipe: 'O pagamento da equipe', presidente: 'Aluguel, seguro e imposto',
} as const;
export type DeFora = keyof typeof FORA;

/**
 * De que canal é um pedido que chegou por um canal (`pedido_externo.canal`). Lista do que PODE sair: o valor que não está nela é de outro
 * aplicativo e fica de fora, também o que ninguém conhece ainda.
 */
const DO_REGEM: Readonly<Record<string, Canal>> = { cardapio: 'digital', n8n: 'digital', whatsapp: 'digital', manual: 'lancado', balcao: 'lancado', totem: 'totem', gogem: 'totem' };
export const PLATAFORMAS_DO_REGEM: readonly string[] = Object.keys(DO_REGEM);
export function canalDoPedido(plataforma: unknown): Canal | DeFora {
  const p = String(plataforma ?? '').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(DO_REGEM, p)) return DO_REGEM[p];
  if (p === 'ifood') return 'ifood';
  return p === '99food' || p === 'food99' ? 'food99' : 'outros';
}

// ── o que saiu ──

/** Uma linha do registro: o nome e o valor, já escritos como a pessoa lê. */
export type LinhaQueSaiu = [string, string];
/** O registro guarda as primeiras linhas; o resto fica só na contagem. */
export const LINHAS_NO_REGISTRO = 40;

const NBSP = '\u00a0';
export function emReais(centavos: number): string {
  const [inteiro, resto] = (Math.abs(Math.round(centavos)) / 100).toFixed(2).split('.');
  return `${centavos < 0 ? '-' : ''}R$${NBSP}${inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${resto}`;
}
/** Quantidade como a loja escreve: vírgula, e sem zeros à toa. */
export const emNumero = (v: number): string => String(Math.round(v * 1000) / 1000).replace('.', ',');

export const somarCentavos = (valores: readonly number[]): number => valores.reduce((s, v) => s + v, 0);

// ── os títulos do registro ──

const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
/** "segunda, 16/08"; com o ano quando ele não é o de `hoje`. */
export function diaPorExtenso(dia: string, hoje: string): string {
  return `${SEMANA[diaDaSemanaDe(dia)]}, ${diaCurto(dia)}${dia.slice(0, 4) === hoje.slice(0, 4) ? '' : `/${dia.slice(0, 4)}`}`;
}
const curto = (dia: string, hoje: string): string => `${diaCurto(dia)}${dia.slice(0, 4) === hoje.slice(0, 4) ? '' : `/${dia.slice(0, 4)}`}`;
/** "de segunda, 16/08" ou "de 10/08 a 16/08". */
export const doPeriodo = (de: string, ate: string, hoje: string): string => (de === ate ? `de ${diaPorExtenso(de, hoje)}` : `de ${curto(de, hoje)} a ${curto(ate, hoje)}`);
const naLoja = (loja: string | null): string => (loja ? ` na ${loja}` : '');
const daLoja = (loja: string | null): string => (loja ? `, na ${loja}` : '');

export const tituloDasVendas = (o: { de: string; ate: string; por: 'canal' | 'dia' | 'loja'; loja: string | null; hoje: string }): string =>
  `Vendas ${doPeriodo(o.de, o.ate, o.hoje)}, por ${o.por}${daLoja(o.loja)}`;
export const tituloDosPedidos = (o: { de: string; ate: string; ver: 'quantos' | 'por_hora' | 'mais_vendidos'; loja: string | null; hoje: string }): string => {
  const quando = doPeriodo(o.de, o.ate, o.hoje);
  if (o.ver === 'mais_vendidos') return `O que mais saiu ${quando.replace(/^de /, o.de === o.ate ? (/^(sábado|domingo)/.test(quando.slice(3)) ? 'no ' : 'na ') : 'de ')}${daLoja(o.loja)}`;
  return `${o.ver === 'por_hora' ? 'Pedidos por hora' : 'Pedidos'} ${quando}${daLoja(o.loja)}`;
};
export const tituloDoEstoque = (o: { ver: 'abaixo_do_minimo' | 'saldo'; item: string | null; quantos: number; loja: string | null }): string => {
  if (o.ver === 'abaixo_do_minimo') return `O que está abaixo do mínimo${naLoja(o.loja)}`;
  return `Saldo de ${o.item ?? `${o.quantos} ${o.quantos === 1 ? 'produto' : 'produtos'}`}${naLoja(o.loja)}`;
};
export const tituloDasContas = (o: { ver: 'vencidas' | 'proximos_7_dias' | 'proximos_30_dias'; loja: string | null }): string =>
  `${{ vencidas: 'As contas vencidas', proximos_7_dias: 'O que vence em 7 dias', proximos_30_dias: 'O que vence em 30 dias' }[o.ver]}${daLoja(o.loja)}`;
/** A consulta que não chegou a ser feita: sem repetir o que a IA mandou. */
export const TITULO_DA_RECUSA: Record<Motivo, string> = {
  cliente: 'Dado de cliente', mudar: 'Mudar alguma coisa na loja', loja: 'Uma loja que ela não vê', texto: 'O que outra pessoa escreveu', assunto: 'Um assunto que não está liberado',
  nao_existe: 'Uma consulta que não existe', pedido: 'Uma consulta com um campo que não existe', periodo: 'Um período grande demais', acesso: 'Uma consulta sem acesso',
};
export const NOME_DO_ASSUNTO: Record<Assunto | 'outro', string> = { vendas: 'Vendas', pedidos: 'Pedidos', estoque: 'Estoque', contas: 'Contas a pagar', outro: 'Outro assunto' };
