// AS TRAVAS DA CONVERSA DO MISTER (fase AG2, passo 1 — sem IA). Regras puras, que o código cumpre e a IA não muda. Cada uma
// responde "pode?" ou "quebrou?"; nenhuma responde "interessa?" (quem decide o que interessa é a IA, com o perfil da pessoa).
//
//  • O TETO CONTRA ENXURRADA (D-AG-40): 12 mensagens por hora e 40 em 24 horas por pessoa, só das que o Mister manda por
//    conta própria — a resposta ao que a pessoa pergunta não conta. Não é cota de avisos: fica acima do uso normal e existe
//    para o dia em que um defeito ou um ataque tentar mandar cem. Passou: segura, manda UMA mensagem dizendo isso e o suporte
//    da DMS fica sabendo. O que foi segurado continua aberto no Regem; não sai depois, aos poucos.
//    Um assunto só não gasta o teto dos outros (ERR-2198): a partir da 4ª mensagem do mesmo assunto em 24 horas, ele só
//    usa a parte comum (9 na hora, 30 no dia), e as vagas que sobram esperam quem ainda não falou — o boleto, o resumo.
//  • O AVISO OBRIGATÓRIO (D-AG-15, o "piso"): a lista curta que nada cala. Não conta no teto, não é segurado por ele e o texto
//    é sempre o do código (a IA não escreve nem reescreve). Item novo nesta lista só com decisão do dono.
//  • PARAR AVISOS vale até para o obrigatório: nada vai ao WhatsApp da pessoa. O obrigatório vai então à tela do Regem (só
//    quem é do nível de quem receberia), aos outros que recebem e ao suporte da DMS.
//  • O lembrete que a PESSOA pediu ("me lembra às 9h") conta, mas nunca é segurado: foi ela quem marcou a hora.

export const TETO_POR_HORA = 12;
export const TETO_POR_DIA = 40;
/** Quantas do mesmo assunto, em 24 horas, ainda usam o teto inteiro. Depois delas, o assunto é "repetido". */
export const PRIMEIRAS_DO_ASSUNTO = 3;
/** As vagas do teto que o assunto repetido não usa: ficam para os outros assuntos da mesma pessoa. */
export const VAGAS_DOS_OUTROS = { hora: 3, dia: 10 } as const;
/** Um aviso de "segurei os próximos" por episódio: enquanto houver um nas últimas 24 horas, não sai outro. */
export const HORAS_DO_EPISODIO = 24;
/** Quanto o diário guarda (D-AG-43). O gatilho da mig 592 recusa apagar antes disso. */
export const DIARIO_GUARDA_DIAS = 180;

export type OrigemDoEnvio = 'aviso' | 'regra' | 'lembrete' | 'relatorio' | 'sugestao' | 'pedido';
export type Barrou = 'teto_hora' | 'teto_dia' | 'pausa';
/**
 * Por que a vez não veio: o teto, uma ordem da própria pessoa (o horário de ficar quieto, o "não me mande isso") ou o Mister
 * parado (`modules/agentes`): parado, só o aviso obrigatório sai.
 */
export type PorQueSegurou = Exclude<Barrou, 'pausa'> | 'silencio' | 'calado' | 'parado';
/** O motivo como fica na trilha do aviso (`mister_aviso.entregas`). */
export const MOTIVO_NA_TRILHA: Record<PorQueSegurou, string> = {
  teto_hora: 'segurado_pelo_teto',
  teto_dia: 'segurado_pelo_teto',
  silencio: 'horario_de_silencio',
  calado: 'a_pessoa_calou',
  parado: 'mister_parado',
};

/** O `resultado` da regra e do lembrete que não saíram com o Mister parado: ficam só em Mister › Para você, sem sair atrasados. */
export const GUARDADO_COM_O_MISTER_PARADO = 'guardado: o Mister estava parado';

/**
 * Os avisos obrigatórios que já existem, pelo tipo. Os que faltam (nota parada, acesso suspeito) entram aqui. O prazo da lei
 * entrou com Vencimentos (V1, VD-4, decisão do dono de 21/12/2026): o último dia seguro da licença, da taxa e da segurança
 * contra incêndio (`vencimento_da_lei`) e, desde a CD1, o do pedido de dados pessoais. O das notas de compra pela SEFAZ (N3, NS-7): o
 * último dia seguro para responder a uma nota (`nota_compra_dia_seguro`) — depois do prazo, a compra passa a valer como feita. O repasse
 * retido da conciliação (CN5): o protótipo aprovado diz que ele sempre avisa (CN-11). O da agenda de impostos e obrigações (O3, AO-9): o
 * último dia seguro do que se paga e tem multa, uma vez por obrigação (`obrigacao_dia_seguro`).
 *
 * `fiscal_na_loja` (o fiscal na loja; o protótipo diz que ele sempre avisa) espera o sim do dono: com ele, é uma linha a mais nesta lista. O último dia seguro do papel do
 * fiscal também espera: a linha dele é em `CATEGORIAS_DA_LEI` (`vencimentos.regras.ts`).
 */
export const AVISOS_OBRIGATORIOS = [
  'servidor_sem_sinal',
  'telefone_ligado',
  'acesso_encerrado',
  'pin_de_aprovacao',
  'certificado',
  'chave_ia',
  'vencimento_da_lei',
  // Contas a pagar (C3; CB-7 e CB-10).
  'conta_aviso_de_corte',
  'conta_fornecedor_mudou',
  'nota_compra_dia_seguro',
  'conciliacao_retido',
  'obrigacao_dia_seguro',
] as const;
export const ehAvisoObrigatorio = (tipo: unknown): boolean => (AVISOS_OBRIGATORIOS as readonly string[]).includes(String(tipo));

/**
 * Quantas já saíram para a pessoa (sem as obrigatórias) → o que barra a próxima, ou null quando ela pode sair. `doAssunto` são
 * as que saíram do MESMO assunto nas 24 horas: o repetido para antes, e deixa as vagas dos outros.
 */
export function tetoQueBarra(jaSairam: { naHora: number; noDia: number; doAssunto: number }): Exclude<Barrou, 'pausa'> | null {
  const repetido = jaSairam.doAssunto >= PRIMEIRAS_DO_ASSUNTO;
  if (jaSairam.naHora >= TETO_POR_HORA - (repetido ? VAGAS_DOS_OUTROS.hora : 0)) return 'teto_hora';
  if (jaSairam.noDia >= TETO_POR_DIA - (repetido ? VAGAS_DOS_OUTROS.dia : 0)) return 'teto_dia';
  return null;
}

/**
 * A entrega à tela de um aviso obrigatório cujo dono pausou o WhatsApp leva `so`: só o presidente, ou o presidente e o gerente
 * — o certificado ou o acesso encerrado de alguém não é assunto do caixa nem da cozinha. Sem `so`, é de todos os logados. Quem
 * aplica é a leitura da tela (`sqlVeNaTela`, em `avisos-na-tela.service.ts`).
 */
export type SoNaTela = 'presidente' | 'gerente';
/** Quem está olhando a tela vê este aviso? Sem `so`, todos; com ele, só o nível dele para cima. */
export const veNaTela = (so: SoNaTela | null | undefined, nivel: string | null): boolean =>
  !so || nivel === 'presidente' || (so === 'gerente' && nivel === 'gerente');

export const TEXTOS_DAS_TRAVAS = {
  /** A única mensagem do episódio. O presidente tem o Histórico; o gerente não — por isso a frase muda. */
  segurei: (presidente: boolean): string =>
    'Tive muitos avisos de uma vez e segurei os próximos, para não encher o seu WhatsApp.\n\n' +
    (presidente ? 'Todos estão no Regem, em Mister › Histórico.' : 'Todos continuam no Regem: o presidente vê a lista em Mister › Histórico.') +
    '\n\nO que é obrigatório continua chegando aqui, e o suporte do Regem também é avisado.',
  /** O mesmo aviso no modelo da Meta (fora das 24 horas): uma linha, sem quebra. */
  segureiNoModelo: 'tive muitos avisos de uma vez e segurei os próximos',
} as const;
