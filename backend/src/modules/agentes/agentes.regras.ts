import { ErroMcp, ErroPorta, type AgenteDoProduto } from '../../dms/integracao-dms';

// OS AGENTES DO REGEM NO HUB DA DMS (fase 3; protótipo `prototipos/agentes.html` do hub, aprovado em 21/12/2026, AU-1 a
// AU-8). O Regem declara TRÊS agentes de IA, e é o código daqui, nunca a IA, que conta o gasto deles e os para:
//  • `mister`       — a conversa com o presidente e o gerente e os textos que o Mister escreve;
//  • `mister-fotos` — a leitura da foto e do documento que a equipe manda ao Mister;
//  • `atendente`    — o atendente virtual do WhatsApp e a leitura da foto do cliente.
// Este arquivo é o ÚNICO lugar que diz de qual agente é cada recurso da IA. O teste (`agentes.spec.ts`) varre o código:
// recurso novo sem linha aqui reprova, para nenhum gasto do Mister ou do atendente ficar fora da conta sem ninguém ver.

export const AGENTE_MISTER = 'mister';
export const AGENTE_DAS_FOTOS = 'mister-fotos';
export const AGENTE_ATENDENTE = 'atendente';
export type AgenteDoRegem = typeof AGENTE_MISTER | typeof AGENTE_DAS_FOTOS | typeof AGENTE_ATENDENTE;

/**
 * O que o Regem declara ao hub. O teto é de um DIA, somando todas as lojas, em centavos de dólar: saiu do uso real de 30 dias
 * (o pico foi de cerca da metade do teto do Mister e bem abaixo dos outros dois). Vale até a DMS escolher outro no console.
 * `baratoProvado` fica falso nos três: nenhum passou ainda na prova com um modelo mais barato (AU-5), então nenhum troca de
 * modelo em 80% do teto.
 */
export const AGENTES_DO_REGEM: readonly (AgenteDoProduto & { agente: AgenteDoRegem })[] = [
  {
    agente: AGENTE_MISTER,
    nome: 'Mister',
    faz: 'Conversa com o presidente e o gerente no WhatsApp e na tela, e escreve os relatórios e os avisos.',
    tetoCentavos: 1200,
    baratoProvado: false,
  },
  {
    agente: AGENTE_DAS_FOTOS,
    nome: 'Leitor de fotos do Mister',
    faz: 'Lê a foto e o documento que a equipe manda ao Mister: a nota, o boleto e a lista de compras.',
    tetoCentavos: 300,
    baratoProvado: false,
  },
  {
    agente: AGENTE_ATENDENTE,
    nome: 'Atendente virtual',
    faz: 'Responde o cliente no WhatsApp, monta o pedido e lê a foto que o cliente manda.',
    tetoCentavos: 500,
    baratoProvado: false,
  },
];

/** De qual agente é cada recurso da IA (a coluna `recurso` do medidor). */
export const AGENTE_DO_RECURSO: Readonly<Record<string, AgenteDoRegem>> = {
  // A conversa e os textos do Mister.
  mister_perguntas: AGENTE_MISTER,
  mister_resumo_dia: AGENTE_MISTER,
  mister_resumo_semana: AGENTE_MISTER,
  mister_ideias_semana: AGENTE_MISTER,
  mister_aviso_escrito: AGENTE_MISTER,
  mister_decisao: AGENTE_MISTER,
  mister_perfil: AGENTE_MISTER,
  mister_resposta_escrita: AGENTE_MISTER,
  // A leitura das regras da escala quando é o Mister que pede (fase E5 da escala pela conversa).
  mister_escala: AGENTE_MISTER,
  // A leitura de foto e documento.
  mister_foto: AGENTE_DAS_FOTOS,
  mister_documento: AGENTE_DAS_FOTOS,
  mister_ligacao: AGENTE_DAS_FOTOS,
  mister_imagem_conferida: AGENTE_DAS_FOTOS,
  // Vencimentos (fase V2): a foto do papel, na tela de "Guardar um papel" e na conversa do Mister.
  vencimento_papel: AGENTE_DAS_FOTOS,
  // A agenda de impostos e obrigações: a guia, em "Enviar a guia" e na conversa do Mister.
  guia_de_imposto: AGENTE_DAS_FOTOS,
  // O atendente e a foto do cliente.
  atendente: AGENTE_ATENDENTE,
  foto_do_cliente: AGENTE_ATENDENTE,
};

/** Os recursos que não são de nenhum dos três agentes, com o porquê: não contam e a parada não os toca. */
export const RECURSOS_SEM_AGENTE: Readonly<Record<string, string>> = {
  // Pagos pela DMS no console, sem loja: a avaliação roda numa empresa de teste e tem custo próprio na linha dela.
  mister_avaliacao: 'avaliação do Mister, pela chave da distribuição',
  mister_mentor: 'Mentor do Mister, pela chave da distribuição',
  mister_sentinela: 'análise do Sentinela, pela chave da distribuição',
  atendente_avaliacao: 'avaliação do atendente, pela chave da distribuição',
  // Uma pessoa pede na tela e vê o resultado: não é um agente que age.
  copiloto: 'sugestão de resposta que o atendente humano pede na Central',
  'banner-melhorar-pedido': 'o texto do banner que a pessoa pede na tela',
  escala: 'a conversa das regras da escala que a pessoa pede na tela (Escalas › Montar escala)',
  cotacao_resposta: 'a leitura da resposta do fornecedor que a pessoa pede na tela (Estoque › Preços › Cotação)',
  avaliacao_resposta: 'o texto da resposta que a pessoa lê, muda e publica com o PIN (Delivery › Avaliações)',
  treino_aula: 'a aula de 2 minutos que o gestor lê, muda e manda à equipe (Checklist & registros › Treinos)',
  // A pré-entrevista do candidato tem o próprio portão, e não está entre os agentes aprovados.
  pre_entrevista_ia: 'pré-entrevista do candidato (portão próprio)',
  pre_entrevista_resumo: 'resumo da pré-entrevista (portão próprio)',
};

/** O agente do recurso, ou null (o recurso não é de agente). */
export function agenteDoRecurso(recurso: string): AgenteDoRegem | null {
  return Object.prototype.hasOwnProperty.call(AGENTE_DO_RECURSO, recurso) ? AGENTE_DO_RECURSO[recurso] : null;
}

/** O custo em dólares como o pacote conta: milionésimos inteiros, nunca negativo. */
export function microDeDolar(usd: number): number {
  return Number.isFinite(usd) && usd > 0 ? Math.round(usd * 1_000_000) : 0;
}

/**
 * A assinatura de uma chamada do laço: a CONVERSA, a ferramenta e os argumentos, com as chaves em ordem (a IA pode mandar os
 * mesmos argumentos em outra ordem). A conversa entra de propósito: vinte clientes pedindo o cardápio no mesmo pico são vinte
 * conversas, não um laço, e a trava não pode parar a loja no movimento. O pacote guarda só um resumo disto, nunca o texto.
 */
export function assinaturaDaChamada(conversa: string, ferramenta: string, argumentos: unknown): string {
  return `${conversa}\n${ferramenta}\n${emOrdem(argumentos)}`;
}

/** Qualquer valor em texto, com as chaves dos objetos em ordem. */
export function emOrdem(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(emOrdem).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${emOrdem(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** Como um pedido a outro produto terminou, para o registro do hub (fase 4). `status` nulo: não houve resposta. */
export type DesfechoDoPedido = { status: number | null; semResposta?: boolean; problema?: string | null };

/**
 * O desfecho de um pedido a outro produto que terminou em erro do cliente da porta (fase 4, quem pediu a quem): a falta de
 * resposta (queda ou prazo), a recusa da ferramenta MCP (`isError`: conta como recusa) ou o status e o problema do Padrão.
 * Qualquer outro erro (o token que não veio, a falha antes de pedir) é falha do lado de quem pediu.
 */
export function desfechoDoErro(e: unknown): DesfechoDoPedido {
  if (e instanceof ErroMcp) {
    if (e.tipo === 'sem-resposta') return { status: null, semResposta: true, problema: 'sem-resposta' };
    if (e.tipo === 'ferramenta') return { status: 422, problema: e.problema || null };
    return { status: e.status >= 400 ? e.status : null, problema: e.problema || null };
  }
  if (e instanceof ErroPorta) {
    if (!e.status) return { status: null, semResposta: true, problema: e.problema || null };
    return { status: e.status >= 400 ? e.status : null, problema: e.problema || null };
  }
  return { status: null };
}

/** O que a loja lê com o leitor de fotos parado (protótipo do hub, "O que a loja lê"). */
export const FRASE_DAS_FOTOS_PARADAS =
  'Parei de ler fotos de nota, por segurança. Nada foi lançado. Se precisar lançar agora, use Estoque › Recebimento. Aviso quando voltar.';
/** Quando a leitura volta: uma vez, a quem mandou foto no meio. */
export const FRASE_DAS_FOTOS_DE_VOLTA = 'Voltei a ler as suas fotos. O que você mandou enquanto eu estava parado não foi lançado: pode mandar de novo.';
/** A recusa clara da tela (e do link do PIN) com o Mister parado: só o efeito, sem o porquê técnico. */
export const FRASE_DO_MISTER_PARADO = 'O Mister está parado agora. Nada foi feito: use a tela do Regem ou tente de novo quando ele voltar.';
