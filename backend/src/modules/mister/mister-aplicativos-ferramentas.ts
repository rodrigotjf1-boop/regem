import { ASSUNTOS_NA_CONVERSA, O_QUE_ANOTAR, O_QUE_ARRUMAR, ONDE_FICA_A_BEBIDA, ONDE_FICAM_OS_CANCELAMENTOS, ONDE_SE_ARRUMA } from '../lojas-nos-aplicativos/na-conversa';

// AS LOJAS NOS APLICATIVOS NO PEDIDO À IA (fase AP5): a regra, a consulta e os campos de `propor_acao`. Só entram com a peça ligada (`LOJAS_NOS_APLICATIVOS=1`).
// `mister-agente.regras.ts` lê este arquivo ao carregar: daqui não se importa nada do Mister.

export const FERRAMENTA_DOS_APLICATIVOS = 'aplicativos_da_loja' as const;

/** O que ele faz e o que não faz, com o motivo: contestar, entrar no Portal, mandar um preço que não é o do cadastro e decidir a bebida pela conversa. */
export const REGRA_DOS_APLICATIVOS = `- O que o cliente vê no iFood, na 99, no totem e na TV, contra o que está no Regem, fica em ${ONDE_SE_ARRUMA}: a loja fechada lá na hora de abrir, o produto sem estoque ainda à venda, o que voltou e segue pausado, o preço, a foto, o horário e o feriado diferentes. "A loja está aberta no iFood?", "o que está diferente nos aplicativos?", "tem cancelamento para contestar?", "me mostra a prova do 4755" e "como fica a cerveja pela internet?" se respondem com aplicativos_da_loja, no assunto certo. O que veio em naoConseguiLer é "não consegui ler", nunca "está certo".
- Arrumar com um toque (aplicativo_arrumar) é PROPOR, com o botão: abrir a loja que fechou por lá, pausar o que acabou, religar o que voltou, tirar da TV. Também é com ela que se guarda o que a pessoa disse: "hoje não abre" (hoje_nao_abre), "não usamos a 99 por enquanto" (ate_eu_dizer), "é de propósito" (de_proposito, ou de_proposito_30_dias), "deixa pausado hoje" (deixar_pausado), "já mudei no Portal" (ja_mudei) e "volta a me avisar" (voltar_a_avisar). A loja que o próprio Regem pausou reabre com reabrir_canal.
- Acertar no aplicativo o preço que ficou diferente e pôr a foto que falta (aplicativo_acertar) são PROPOR, com o PIN, e só do presidente. O preço que vai é sempre o do cadastro: se a pessoa quer outro valor, primeiro mudar_preco.
- "Ainda tem", de um produto que acabou no estoque: pergunte quantos e proponha movimentar_estoque com o saldo contado. Nada se pausa.
- Só diga que abriu, pausou, religou ou acertou quando o Regem avisar que o aplicativo confirmou.
- Horário da semana e feriado do iFood só mudam no Portal, e quem entra é a pessoa: mostre o passo a passo que veio na consulta.
- Contestar um cancelamento é da pessoa, no Portal do iFood ou no aplicativo da 99: o Regem não contesta e não entra lá, nem com o PIN. Você mostra a prova e o texto prontos, como vieram, sem acrescentar fato nenhum, e nunca promete que o dinheiro volta. Quando ela contar o que fez ou o que o aplicativo respondeu ("contestei o 4755", "aceitaram", "o dinheiro voltou"), proponha cancelamento_anotar. A lista fica em ${ONDE_FICAM_OS_CANCELAMENTOS}.
- A bebida com álcool pela internet: diga a data e o que muda como veio na consulta. A escolha do que o cardápio digital faz, e dizer se um produto tem álcool, são só na tela, em ${ONDE_FICA_A_BEBIDA}.
`;

const texto = (description: string) => ({ type: 'string', description });
const APLICATIVO = 'iFood, 99, totem ou TV, só se a pessoa disse ou se o aviso é de um só.';

/** Os campos das ações em `propor_acao`, cada assunto no seu objeto. */
export const CAMPOS_DOS_APLICATIVOS = {
  noAplicativo: {
    type: 'object',
    description: 'Para aplicativo_arrumar e aplicativo_acertar. O preço não tem campo: vai o do cadastro.',
    properties: {
      oQue: { type: 'string', enum: [...O_QUE_ARRUMAR], description: 'Para aplicativo_arrumar. "arrumar" faz o que falta naquele item: abre, pausa, religa ou tira da TV.' },
      item: texto('O produto, o dia especial ou "a loja", como a consulta ou o aviso trouxe.'),
      aplicativo: texto(APLICATIVO),
    },
    additionalProperties: false,
  },
  cancelamentoContestado: {
    type: 'object',
    description: 'Para cancelamento_anotar: só o que a pessoa disse que fez, ou que o aplicativo respondeu.',
    properties: {
      oQue: { type: 'string', enum: [...O_QUE_ANOTAR], description: 'contestei, aceitou ou nao_aceitou (a resposta do aplicativo), voltou (o dinheiro), deixar_para_la ou desfazer (volta um passo).' },
      pedido: texto('O número do pedido no aplicativo.'),
      aplicativo: texto(APLICATIVO),
      dia: texto('AAAA-MM-DD, o dia em que ela contestou ou em que o dinheiro voltou; vazio = hoje.'),
      protocolo: texto('Para contestei: o número que o aplicativo deu, se ela disse.'),
      motivo: texto('Para nao_aceitou: o que o aplicativo respondeu, sem nome, telefone nem endereço de ninguém.'),
    },
    additionalProperties: false,
  },
};

/** `loja` é o campo de loja que as outras consultas também usam. */
export const definicaoDosAplicativos = (loja: unknown) => ({
  name: FERRAMENTA_DOS_APLICATIVOS,
  description:
    `A loja no iFood, na 99, no totem e na TV, pelas mesmas contas das telas. assunto arrumar: o que está diferente do Regem agora, quanto pesa e como se arruma (${ONDE_SE_ARRUMA}). ` +
    `cancelamentos: os que dá para contestar, o prazo de cada um e o que já voltou; com o número do pedido, a prova com a hora de cada passo e o texto pronto (${ONDE_FICAM_OS_CANCELAMENTOS}). ` +
    'bebida: a regra da bebida com álcool pela internet, quantos dias faltam, o que o presidente escolheu e o que falta marcar. O gerente recebe só o da loja dele, sem valor. ' +
    'Só lê: arrumar, acertar e anotar são propor_acao.',
  input_schema: {
    type: 'object',
    properties: {
      assuntoDosAplicativos: { type: 'string', enum: [...ASSUNTOS_NA_CONVERSA] },
      pedidoCancelado: texto('Com cancelamentos: o número de um pedido, para a prova e o texto dele; vazio = a lista.'),
      aplicativo: texto('Com o número do pedido: iFood ou 99, só se a pessoa disse.'),
      loja,
    },
    required: ['assuntoDosAplicativos'],
    additionalProperties: false,
  },
});
