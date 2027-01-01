import { createHash } from 'crypto';
import { entregadorDeForaLigado } from '../../../common/entregador-de-fora';
import { diaBr, noDia } from '../../fiscal-conferencia/fiscal-conferencia.textos';

// O CATÁLOGO DO QUE SE PODE AUTORIZAR (AG12, fase SQ1; `mockups/regem-mister-autorizacoes.html`) — FECHADO, no código.
//
// Uma autorização é um fato e uma ação escritos aqui, e mais nada: ninguém (nem a IA, nem a tela, nem uma mensagem) descreve uma ação
// nova. O que não se autoriza (pagar, publicar, mandar mensagem a muita gente, mandar dado de alguém para fora, apagar, assinar, admitir)
// não está bloqueado numa lista: não existe aqui. A spec confere tipo por tipo a ação que cada um dispara.
//
// As frases são as que a pessoa assina com o PIN, e saem só daqui: a tela, a página do PIN e a conversa mostram o que este arquivo monta.

export const TIPOS = ['religar', 'plano', 'impressao', 'teste', 'nota', 'boleto', 'de_fora'] as const;
export type Tipo = (typeof TIPOS)[number];
export const ehTipo = (v: unknown): v is Tipo => TIPOS.includes(v as Tipo);
/** Os que existem nesta instalação: sem a chave do entregador de fora, ninguém ouve falar do dele. */
export const tiposDaInstalacao = (): Tipo[] => TIPOS.filter((t) => t !== 'de_fora' || entregadorDeForaLigado());

export type Por = 'dia' | 'mes';
export const POR_DITO: Readonly<Record<Por, string>> = { dia: 'dia', mes: 'mês' };

export interface TipoDeAutorizacao {
  nome: string;
  /** O fato: "Sempre que …". */
  quando: string;
  /** A ação: "o Mister pode …". */
  faz: string;
  /** O que continua com a pessoa. */
  fica: string;
  por: Por;
  limites: readonly number[];
  /** O limite do período é em reais, pela soma do que cada vez custou, e não em vezes. */
  limiteEmReais?: true;
  /** Gasta dinheiro: só se oferece e se assina com o portão aberto (SQ-10; `portao.ts`). */
  soDepoisDaProva?: true;
  /** Até quanto cada um, em centavos. Só o que mexe com a lista de contas, ou gasta, tem. */
  valores?: readonly number[];
  /** O que vem escolhido em "Dar uma". */
  deInicio: { limite: number; valor?: number; dias: Dias };
  fez: string;
  volta: string;
  /** Vale para a empresa inteira, e só o presidente vê. */
  soPresidente: boolean;
  /** Dá tempo de avisar na véspera? */
  avisaAntes: boolean;
  confere: readonly string[];
  /** A ligação de que ela depende: caiu, ela para sozinha. */
  cai: string;
  /**
   * A porta por onde a ação sai: o procedimento da proposta, o pedido do plano, ou a anotação do boleto que a pessoa fotografou. Nada de
   * pagamento, publicação ou dado de alguém. Só uma gasta, e é a que tem `soDepoisDaProva`: o entregador de fora, com os dois tetos.
   */
  porta: 'aplicativo_arrumar' | 'pedido_de_plano' | 'reiniciar_impressao' | 'imprimir_teste' | 'consultar_nota' | 'anotar_boleto' | 'fora_chamar';
  /**
   * A versão da porta. Mudou o que a ação faz? Suba o número: quem assinou a anterior deixa de valer e assina de novo (a frase dizia
   * outra coisa).
   */
  versao: number;
}

export const DIAS = [30, 60, 90] as const;
export type Dias = (typeof DIAS)[number];
export const ehDias = (v: unknown): v is Dias => DIAS.includes(v as Dias);

export const CATALOGO: Readonly<Record<Tipo, TipoDeAutorizacao>> = {
  religar: {
    nome: 'Religar o produto que voltou',
    quando: 'um produto parado por falta voltar a ter estoque',
    faz: 'religar esse produto nos aplicativos em que ele estava à venda',
    fica: 'O que você pausou de propósito continua pausado.',
    por: 'dia', limites: [3, 5, 10], deInicio: { limite: 5, dias: 90 },
    fez: 'Religou', volta: 'Se errar, é só pausar de novo.', soPresidente: false, avisaAntes: false,
    confere: ['O estoque subiu por uma nota ou uma contagem.', 'A pausa era por falta, e não escolha de alguém.', 'O produto estava à venda naquele aplicativo antes.'],
    cai: 'A ligação com o aplicativo caiu.', porta: 'aplicativo_arrumar', versao: 1,
  },
  plano: {
    nome: 'Pedir o próximo plano de postagens',
    quando: 'faltarem 5 dias para o plano de postagens acabar, sem o próximo pronto',
    faz: 'pedir ao Liame um plano igual ao atual',
    fica: 'Publicar continua com você.',
    por: 'mes', limites: [1], deInicio: { limite: 1, dias: 90 },
    fez: 'Pediu', volta: 'É um rascunho. Dá para jogar fora.', soPresidente: true, avisaAntes: true,
    confere: ['O plano de agora acaba em 5 dias.', 'O próximo ainda não existe.', 'Você não disse "não desta vez".'],
    cai: 'A ligação com o Liame caiu.', porta: 'pedido_de_plano', versao: 1,
  },
  impressao: {
    nome: 'Reiniciar a impressão parada',
    quando: 'uma impressora ficar 2 minutos parada com via esperando',
    faz: 'reiniciar a impressão dela',
    fica: 'A via que já saiu não sai de novo.',
    por: 'dia', limites: [1, 2, 3, 5], deInicio: { limite: 2, dias: 90 },
    fez: 'Reiniciou', volta: 'Não muda pedido nenhum.', soPresidente: false, avisaAntes: false,
    confere: ['A loja está aberta.', 'Tem via esperando há mais de 2 minutos.', 'O computador da impressora responde.'],
    cai: 'O computador da impressora parou de responder.', porta: 'reiniciar_impressao', versao: 1,
  },
  teste: {
    nome: 'Mandar a via de teste',
    quando: 'uma impressora que estava fora voltar a responder',
    faz: 'mandar uma via de teste para ela',
    fica: 'A via diz que é teste.',
    por: 'dia', limites: [1, 3, 5], deInicio: { limite: 3, dias: 90 },
    fez: 'Mandou', volta: 'Gasta um pedaço de papel.', soPresidente: false, avisaAntes: false,
    confere: ['A impressora ficou fora mais de 5 minutos.', 'Ela voltou a responder.', 'A loja está aberta.'],
    cai: 'A impressora saiu do cadastro.', porta: 'imprimir_teste', versao: 1,
  },
  nota: {
    nome: 'Consultar a nota de novo',
    quando: 'uma nota ficar 10 minutos sem resposta da SEFAZ',
    faz: 'perguntar de novo à SEFAZ o que deu',
    fica: 'Ele só pergunta. Não emite e não cancela.',
    por: 'dia', limites: [5, 10, 20], deInicio: { limite: 10, dias: 90 },
    fez: 'Perguntou', volta: 'É só uma pergunta.', soPresidente: false, avisaAntes: false,
    confere: ['A nota foi mandada e ficou sem resposta.', 'A última pergunta foi há mais de 10 minutos.', 'Ainda cabe no limite de perguntas da SEFAZ.'],
    cai: 'O certificado da loja venceu.', porta: 'consultar_nota', versao: 1,
  },
  // SQ-3: o fato é a foto que a pessoa manda. Só anota, nas mesmas condições de antes da frase; ela acrescenta o valor, a quantidade e a data.
  boleto: {
    nome: 'Anotar o boleto por foto',
    quando: 'você mandar a foto de um boleto com o código certo, de um fornecedor do cadastro',
    faz: 'anotar esse boleto nas contas a pagar',
    fica: 'Pagar continua com você.',
    por: 'mes', limites: [5, 10, 20], valores: [50_000, 100_000, 200_000, 500_000], deInicio: { limite: 10, valor: 200_000, dias: 90 },
    fez: 'Anotou', volta: 'Tem "Desfazer", e nada é pago.', soPresidente: true, avisaAntes: false,
    confere: ['O valor e a data saem do código de barras.', 'O CNPJ é o do fornecedor do cadastro.', 'Esse boleto ainda não está na lista.'],
    cai: 'O fornecedor mudou de conta ou de CNPJ.', porta: 'anotar_boleto', versao: 1,
  },
  // EF-3: gasta dinheiro. O preço e a hora são relidos no chamado, e o teto dos ajustes de cada loja continua valendo por cima da frase.
  de_fora: {
    nome: 'Chamar o entregador de fora',
    quando: 'um pedido pronto não tiver entregador da casa que chegue na hora',
    faz: 'chamar um entregador de fora para ele',
    fica: 'O que o cliente paga na porta continua com os da casa. O teto de cada loja continua valendo. O serviço recebe só o endereço e o contato da entrega.',
    por: 'dia', limites: [40, 60, 100], limiteEmReais: true, soDepoisDaProva: true, valores: [1_200, 1_500, 2_000], deInicio: { limite: 60, valor: 1_500, dias: 30 },
    fez: 'Chamou', volta: 'Dá para cancelar. Depois do aceite, o serviço de entrega pode cobrar.', soPresidente: true, avisaAntes: false,
    confere: ['O pedido está pronto, e ninguém da casa chega a tempo.', 'O entregador de fora chega dentro do prometido.', 'O preço é o de agora, e cabe no valor por pedido.'],
    cai: 'O serviço de entrega foi desligado.', porta: 'fora_chamar', versao: 1,
  },
};
/** O limite, na unidade dele: "5", ou "R$ 60,00". */
export const oLimite = (tipo: Tipo, limite: number): string => (CATALOGO[tipo].limiteEmReais ? emReais(limite * 100) : String(limite));

/** O que toda autorização confere por último, qualquer que seja o tipo. */
export const CONFERE_O_LIMITE = 'O limite ainda não chegou.';

/** O que ninguém autoriza: é o que a tela diz. Não há código que leia esta lista para liberar ou barrar nada. */
export const NUNCA: readonly string[] = [
  'Pagar ou mudar quem recebe.', 'Publicar em nome da loja.', 'Mandar mensagem a muita gente.', 'Mandar para fora dado de cliente ou da equipe.',
  'Apagar, trocar senha ou permissão.', 'Assinar ou mandar ao governo.', 'Admitir, demitir ou punir.',
];
/** As que mexem com dinheiro: só depois de `DIAS_DE_PROVA` dias sem nenhum erro nas primeiras (SQ-10). */
export const AINDA_NAO: ReadonlyArray<{ nome: string; como: string; tipo?: Tipo }> = [
  { nome: 'Chamar o entregador de fora', como: 'Com um limite em reais por dia', tipo: 'de_fora' },
  { nome: 'Mandar o prêmio de desculpas', como: 'Com um limite em reais por mês' },
];
export const DIAS_DE_PROVA = 60;

// ── as lojas da frase ──

export interface LojaDita {
  id: string;
  nome: string;
}

/** "na Loja Centro"; "em Praça da Matriz", quando o nome não começa por "Loja". */
export const naLoja = (nome: string): string => (/^loja\b/i.test(nome) ? `na ${nome}` : `em ${nome}`);
const TODAS: Record<number, string> = { 2: 'nas duas lojas', 3: 'nas três lojas' };
/** "na Loja Centro", "nas duas lojas", "nas 4 lojas". As lojas são as que existiam na assinatura: a loja nova não entra sozinha. */
export const ondeVale = (lojas: readonly LojaDita[]): string =>
  lojas.length === 1 ? naLoja(lojas[0].nome) : (TODAS[lojas.length] ?? `nas ${lojas.length} lojas`);
/** O mesmo, no alto de uma lista: "Loja Centro", "As duas lojas". */
export const lojasDitas = (lojas: readonly LojaDita[]): string =>
  lojas.length === 1 ? lojas[0].nome : lojas.length === 2 ? 'As duas lojas' : lojas.length === 3 ? 'As três lojas' : `As ${lojas.length} lojas`;

// ── a frase ──

/** "R$ 2.000,00", sem quebrar entre o cifrão e o número. */
export const emReais = (centavos: number): string => `R$\u00a0${(centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface ParaAssinar {
  tipo: Tipo;
  lojas: readonly LojaDita[];
  limite: number;
  /** Até quanto cada um, em centavos. Nulo nos tipos sem valor. */
  valor?: number | null;
  dias: Dias;
  /** O dia da assinatura e o último dia em que ela vale (AAAA-MM-DD). */
  de: string;
  ate: string;
}

/** A frase inteira, como a pessoa a assina. */
export function frase(a: Pick<ParaAssinar, 'tipo' | 'lojas' | 'limite' | 'valor' | 'ate'>): string {
  const t = CATALOGO[a.tipo];
  const cada = a.valor ? `, de até ${emReais(a.valor)} cada` : '';
  // O que gasta diz primeiro quanto pode ir em cada pedido, e que o dia é um só para as lojas da frase.
  const ate = t.limiteEmReais
    ? `Até ${emReais(a.valor ?? 0)} por pedido e ${oLimite(a.tipo, a.limite)} por ${POR_DITO[t.por]}${a.lojas.length > 1 ? ', somando as lojas' : ''}`
    : `Até ${a.limite} por ${POR_DITO[t.por]}${cada}`;
  return `Sempre que ${t.quando}, o Mister pode ${t.faz}. ${ate}. Vale até ${diaBr(a.ate)}, ${ondeVale(a.lojas)}.`;
}

/**
 * A impressão do que a tela mostrou: a frase, o que continua com a pessoa, quem são as lojas (pelo id, e não só pelo nome) e a versão da
 * porta. O PIN assina esta impressão: mudou qualquer parte entre abrir a tela e tocar em "Assinar", a assinatura é recusada com a frase
 * nova.
 */
export function marcaDaFrase(tenantId: string, a: ParaAssinar): string {
  const t = CATALOGO[a.tipo];
  // O valor só entra quando existe: a impressão das que não têm continua a mesma.
  const partes = [tenantId, a.tipo, String(t.versao), [...a.lojas].map((l) => l.id).sort().join(','), String(a.limite), String(a.dias), a.de, a.ate, frase(a), t.fica, ...(a.valor ? [String(a.valor)] : [])];
  return createHash('sha256').update(partes.join('\u0000')).digest('hex');
}

/** "Acaba no domingo, 15/08/2027, quando o turno fechar." */
export const quandoAcabaDito = (ate: string, hoje: string): string => `Acaba ${noDia(ate, hoje)}, quando o turno fechar.`;
