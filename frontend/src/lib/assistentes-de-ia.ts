// O QUE O CARTÃO "ASSISTENTES DE IA" LÊ E DIZ (`GET /assistentes-de-ia`, mig 655; `mockups/regem-ia-do-dono.html`). As contas são do servidor;
// aqui moram os nomes, as frases e a tela em que cada item se preenche. Sem import: o `npm run check:assistentes` roda este arquivo sozinho.
import type { Assistente } from './chegada-do-assistente';
import type { PinDaPagina } from './mister-link';

export type ItemDaVitrine = 'horario' | 'feriado' | 'telefone' | 'endereco' | 'link' | 'descricao' | 'alergenos' | 'preco';
export type SituacaoDoFato = 'diferente' | 'branco' | 'preencher' | 'certo';
export type FatoNaTela = {
  id: string;
  item: ItemDaVitrine;
  nome: string;
  unidadeId: string | null;
  loja: string;
  muda: 'horarios' | 'loja' | 'cardapio';
  situacao: SituacaoDoFato;
  noRegem: string;
  tem?: number;
  de?: number;
  contato?: boolean;
  nota?: string;
  /** O que o Google mostra, da última leitura: nulo = em branco lá. Sem o campo, este item não se compara (fase VI2). */
  google?: string | null;
  correcao?: CorrecaoNaTela;
  /** A diferença que o presidente deixou como está: o Google com a hora do balcão, e o cadastro com a da entrega. */
  deixado?: boolean;
  /** Só ao presidente, na diferença que dá para deixar como está: volta com o pedido, para a porta conferir que continua a mesma. */
  marca?: string;
};
export type DeixadoNoGoogle = { item: ItemDoGoogle; deixado: boolean; mudou: boolean };
/** A última correção mandada ao Google, enquanto o item ainda não está igual. */
export type CorrecaoNaTela = { situacao: 'mandando' | 'mandada' | 'incerta' | 'recusada' | 'nao_mudou'; dito: string; em: string; quem: string };
export type LojaNoGoogle = {
  unidadeId: string;
  loja: string;
  situacao: 'nao_ligada' | 'escolher' | 'caiu' | 'ligada';
  lidaEm: string | null;
  falha: 'esperando' | 'acesso' | 'fora' | null;
};
/** Os itens do cartão que o Google também mostra. */
export const ITENS_DO_GOOGLE = ['horario', 'feriado', 'telefone'] as const;
export type ItemDoGoogle = (typeof ITENS_DO_GOOGLE)[number];
export type PreviaNoGoogle = { item: ItemDoGoogle; nome: string; unidadeId: string; loja: string; de: string | null; para: string; marca: string; pin: PinDaPagina };
export type CorrigidoNoGoogle = { id: string; situacao: CorrecaoNaTela['situacao'] | 'confirmada'; mensagem: string; repetido: boolean };
export type CardapioDosAssistentes = { id: string; unidadeId: string | null; loja: string; ativo: boolean; leem: boolean };
export type PedidoDoGerente = { id: string; item: ItemDaVitrine; nome: string; unidadeId: string; loja: string; quem: string; em: string };
export type CartaoDosAssistentes = {
  presidente: boolean;
  hoje: string;
  cardapios: CardapioDosAssistentes[];
  fatos: FatoNaTela[];
  contagem: Record<SituacaoDoFato | 'todos', number>;
  proxima: { dia: string; porFeriado: boolean };
  /** Nulo: o Regem ainda não compara com o Google, e o cartão é só o da página. */
  google: LojaNoGoogle[] | null;
  chegou: { dias: number; desde: string; total: number; por: { assistente: Assistente; nome: string; quantos: number }[] };
  pedidos: PedidoDoGerente[];
};

export const SITUACOES: readonly { id: SituacaoDoFato; aba: string; chip: string; tom: 'critico' | 'aviso' | 'ok' | 'neutro' }[] = [
  { id: 'diferente', aba: 'Diferentes', chip: 'Diferente', tom: 'aviso' },
  { id: 'branco', aba: 'Em branco', chip: 'Em branco', tom: 'aviso' },
  { id: 'preencher', aba: 'Falta preencher', chip: 'Falta preencher', tom: 'aviso' },
  { id: 'certo', aba: 'Certos', chip: 'Certo', tom: 'ok' },
];
export const situacaoDoFato = (id: SituacaoDoFato) => SITUACOES.find((s) => s.id === id)!;

/**
 * A tela em que o item se preenche: o caminho do menu, como a pessoa lê, e o endereço, que já abre no que falta. `horarios` é outra parte da
 * mesma tela do cartão.
 */
export function ondeSePreenche(f: Pick<FatoNaTela, 'item' | 'muda'>): { caminho: string; rota: string } {
  if (f.muda === 'horarios') return { caminho: 'Delivery › Configurações › Horários', rota: '/delivery/configuracoes?aba=horarios' };
  if (f.muda === 'loja') return { caminho: 'Configurações › Loja', rota: '/loja' };
  if (f.item === 'alergenos') return { caminho: 'Cadastros › Cardápio › Avisos ao cliente', rota: '/produtos?aba=avisos&situacao=sem' };
  if (f.item === 'descricao') return { caminho: 'Cadastros › Cardápio', rota: '/produtos?falta=descricao' };
  return { caminho: 'Cadastros › Cardápio', rota: '/produtos' };
}

/** O que falta, dito para a pessoa. `null` = está certo. */
export function oQueFalta(f: FatoNaTela): string | null {
  if (f.situacao !== 'preencher') return f.nota ?? null;
  const faltam = (f.de ?? 0) - (f.tem ?? 0);
  if (f.de !== undefined) return `${faltam} de ${f.de} sem informação. O assistente diz que a loja não informou.`;
  return f.nota ?? null;
}

/**
 * Quem preenche: o presidente, em qualquer tela; o gerente, no horário (é outra parte desta tela) e no cardápio, quando pode mexer nele. O
 * telefone e o endereço ficam em Configurações › Loja, que é só do presidente: o gerente pede.
 */
export const podePreencher = (f: Pick<FatoNaTela, 'muda'>, presidente: boolean, mexeNoCardapio: boolean): boolean =>
  presidente || f.muda === 'horarios' || (f.muda === 'cardapio' && mexeNoCardapio);

const diaEMes = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
/** "Vale olhar de novo em 31/08, uma semana antes do feriado." A leitura é feita na hora: a data é a de voltar aqui. */
export const quandoOlhar = (p: CartaoDosAssistentes['proxima']): string => `Vale olhar de novo em ${diaEMes(p.dia)}${p.porFeriado ? ', uma semana antes do feriado' : ''}.`;

// ── o que o Google mostra ao lado (fase VI2, mig 669) ──

const diaDe = (instante: string): string => new Date(instante).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
/** A loja do item no Google. O cardápio da empresa inteira só se compara na empresa de uma loja: é a única da lista. */
export const aLojaNoGoogle = (c: Pick<CartaoDosAssistentes, 'google'>, f: Pick<FatoNaTela, 'unidadeId'>): LojaNoGoogle | null =>
  c.google?.find((l) => l.unidadeId === f.unidadeId) ?? (f.unidadeId === null && c.google?.length === 1 ? c.google[0] : null);
export const comparado = (f: Pick<FatoNaTela, 'google'>): boolean => f.google !== undefined;

/** Há o que dizer do Google nesta tela? Com a loja ligada, a coluna aparece também sem leitura: o lugar vazio diz "Sem comparação". */
export const temOGoogle = (c: Pick<CartaoDosAssistentes, 'google' | 'fatos'>): boolean => !!c.google?.some((l) => l.situacao === 'ligada') || c.fatos.some(comparado);

/** A coluna "No Google". O que ele não mostra, e o que o cadastro ainda não diz, não se compara. */
export function noGoogle(f: Pick<FatoNaTela, 'item' | 'google' | 'situacao'>): string {
  if (f.google !== undefined) return f.google ?? 'Em branco';
  return (ITENS_DO_GOOGLE as readonly string[]).includes(f.item) && f.situacao !== 'preencher' ? 'Sem comparação' : 'Não se compara';
}

/** O que se diz da comparação de todas as lojas à vista. */
export function sobreOGoogle(c: Pick<CartaoDosAssistentes, 'google' | 'hoje' | 'proxima'>): string {
  const ligadas = (c.google ?? []).filter((l) => l.situacao === 'ligada');
  if (!ligadas.length) return `O Google ainda não está ligado. Sem ele, confiro só a página do cardápio, que sai do Regem. ${quandoOlhar(c.proxima)}`;
  const quando = c.proxima.dia <= c.hoje ? 'Confiro ainda hoje.' : `Confiro de novo em ${diaEMes(c.proxima.dia)}${c.proxima.porFeriado ? ', uma semana antes do feriado' : ''}.`;
  return `Uma vez por mês, e na semana de cada feriado, comparo com o Google o horário da entrega, o feriado e o telefone. ${quando}`;
}

/** Como está a ligação de uma loja. `ligar`: falta a pessoa ir a Delivery › Avaliações. `null` = lida, e sem nada a dizer. */
export function avisoDoGoogle(l: LojaNoGoogle): { texto: string; ligar: boolean } | null {
  if (l.situacao === 'nao_ligada') return { texto: `A ${l.loja} não está ligada ao Google.`, ligar: true };
  if (l.situacao === 'escolher') return { texto: `Falta dizer qual é o perfil da ${l.loja} no Google.`, ligar: true };
  if (l.situacao === 'caiu') return { texto: `O Google não aceita mais o acesso da ${l.loja}. Ligue de novo.`, ligar: true };
  const antes = l.lidaEm ? ` O que aparece aqui é de ${diaDe(l.lidaEm)}.` : ' O que está no Regem continua valendo.';
  if (l.falha === 'esperando') return { texto: `O Google ainda não liberou para o Regem o horário e o telefone da ${l.loja}.${antes}`, ligar: false };
  if (l.falha === 'acesso') return { texto: `O Google não deixou ler o perfil da ${l.loja}. Confira se a conta ligada ainda administra a loja.${antes}`, ligar: true };
  if (l.falha === 'fora') return { texto: `Não consegui ler o Google da ${l.loja} agora. Tento de novo em uma hora.${antes}`, ligar: false };
  return l.lidaEm ? null : { texto: `A ${l.loja} está ligada ao Google. A primeira leitura é ainda hoje.`, ligar: false };
}
export const conferidoEm = (l: LojaNoGoogle | null): string | null => (l?.lidaEm ? diaDe(l.lidaEm) : null);

/** O horário da porta e o da entrega podem ser dois, e os dois certos. Trocar o do Google muda o que ele diz da loja inteira. */
export const DOIS_HORARIOS = 'No Google está o horário do balcão, e o do cardápio é o da entrega.';
export const TROCA_O_DA_PORTA = 'Isto troca o horário que o Google mostra para a loja inteira. Se o balcão fecha em outra hora, deixe como está.';

/** O alto da gaveta de um item comparado. */
export function comoEstaNoGoogle(f: FatoNaTela): { tom: 'ok' | 'aviso' | 'critico'; titulo: string; texto: string } {
  if (f.deixado) return { tom: 'ok', titulo: 'Deixado assim', texto: DOIS_HORARIOS };
  if (f.situacao === 'certo') return { tom: 'ok', titulo: 'Certo', texto: 'O Google mostra o mesmo que o seu cadastro.' };
  if (f.situacao === 'branco')
    return {
      tom: 'aviso', titulo: 'Em branco no Google',
      texto: f.item === 'telefone' ? 'O assistente pode dar um número que achou em outro lugar.' : f.item === 'feriado' ? `O assistente pode mandar cliente com a loja ${f.noRegem === 'Fechada' ? 'fechada' : 'em outro horário'}.` : 'O assistente não acha no Google quando a loja abre.',
    };
  if (f.contato) return { tom: 'critico', titulo: 'Este número não é do seu cadastro', texto: 'Quem ligar pode falar com outra pessoa, e pagar a ela. Eu não liguei.' };
  return { tom: 'aviso', titulo: 'Diferente', texto: 'O assistente pode dizer o que está no Google.' };
}

/** O que houve com a última correção deste item. */
export function sobreACorrecao(k: CorrecaoNaTela): { tom: 'info' | 'aviso'; texto: string } {
  const mandou = `${k.quem} mandou corrigir em ${diaDe(k.em)}.`;
  if (k.situacao === 'recusada') return { tom: 'aviso', texto: `${mandou} O Google não aceitou. Confira no Perfil da Empresa o que ele pede.` };
  if (k.situacao === 'nao_mudou') return { tom: 'aviso', texto: `${mandou} O Google recebeu e continua mostrando o de antes. Confira no Perfil da Empresa.` };
  if (k.situacao === 'incerta') return { tom: 'aviso', texto: `${mandou} O Google não respondeu. Na próxima leitura confiro se mudou.` };
  return { tom: 'info', texto: `${mandou} Na próxima leitura confiro se mudou.` };
}

/** O Google publica sozinho depois de uma ligação ou de uma mensagem automática dele. Só o dono da conta desliga, lá. */
export const COMO_DESLIGAR_AS_LIGACOES: readonly string[] = [
  'Abra "Mais" e depois "Configurações do Perfil da Empresa".', 'Entre em "Configurações avançadas".', 'Procure as chamadas e mensagens automáticas do Google.', 'Desligue "Publicar no perfil em seu nome".',
];

export const visitas = (n: number): string => `${n.toLocaleString('pt-BR')} ${n === 1 ? 'visita' : 'visitas'}`;

/** O selo do cartão na grade. O que espera a pessoa vem primeiro. */
export function seloDoCartao(c: CartaoDosAssistentes): { tom: 'ok' | 'off' | 'atencao'; texto: string } {
  const noAr = c.cardapios.filter((k) => k.ativo);
  if (!noAr.length) return { tom: 'off', texto: 'sem cardápio no ar' };
  if (c.presidente && c.pedidos.length) return { tom: 'atencao', texto: c.pedidos.length === 1 ? '1 pedido' : `${c.pedidos.length} pedidos` };
  if (noAr.every((k) => !k.leem)) return { tom: 'off', texto: 'fora dos assistentes' };
  const falta = c.contagem.preencher + c.contagem.branco + c.contagem.diferente;
  return falta ? { tom: 'atencao', texto: `${falta} para acertar` } : { tom: 'ok', texto: 'tudo certo' };
}
