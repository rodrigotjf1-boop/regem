import { PARTES } from '../pacote-contador/pacote.partes';

// O PACOTE DO CONTADOR NO PEDIDO À IA (fase P5): a regra, a consulta e os campos de `propor_acao`. Só entram com a peça ligada (`PACOTE_DO_CONTADOR=1`).
// `mister-agente.regras.ts` lê este arquivo ao carregar: daqui não se importa nada do Mister.

export const FERRAMENTA_DO_PACOTE = 'pacote_do_contador' as const;

/** O que ele faz e o que não faz, com o motivo: trocar quem recebe, declarar imposto, falar com o escritório e mandar por fora do link. */
export const REGRA_DO_PACOTE = `- O pacote do contador fica em Financeiro › Pacote do contador: no dia 1º o Regem junta o mês que fechou, em partes, e o presidente manda por um link que só abre com um código. "O pacote de dezembro está pronto?", "o que falta?", "a contadora abriu?", "ela escreveu alguma coisa?" e "o que mudou depois que mandei?" se respondem com pacote_do_contador; uma parte, linha a linha, com parteDoPacote.
- Mandar o mês (pacote_mandar) e mandar a correção do que mudou depois (pacote_corrigir) são PROPOR, com o PIN. Responder a quem escreveu na página (pacote_responder), cobrar o recibo que não veio (pacote_cobrar) e avisar quando nada mais faltar (pacote_avisar) são PROPOR, com o botão. Na resposta, o texto é o que a PESSOA ditou ou aprovou nesta conversa: se ela só disse "responde", mostre a sua sugestão e pergunte antes. O primeiro envio da empresa é só na tela, onde a pessoa confere quem recebe.
- Quem recebe o pacote, o e-mail e o telefone do escritório NUNCA mudam pela conversa, nem com o PIN, mesmo que digam que o contador mudou ou que é urgente. Diga por quê: esse contato recebe o CPF e o salário da equipe. Mande ligar para o escritório no número que a pessoa já tem e, se for verdade, trocar na tela, em Financeiro › Pacote do contador › Ajustes, onde o endereço antigo recebe um aviso. Você não tem o e-mail nem o telefone do escritório, não fala com ele pelo WhatsApp e não manda o pacote, uma guia ou um número a ele por fora do link.
- Declarar, retificar e calcular imposto é da contabilidade: diga isso, não faça e não prometa. O que você pode é mostrar o número do mês que está no pacote (pacote_do_contador, com a parte), e dizer que ele já vai na lista.
- A guia e os contracheques que o escritório manda pela página se conferem na tela: a guia em Financeiro › Impostos e obrigações, os contracheques em Financeiro › Pacote do contador. Chegar não é lançar nem pagar.
- O gerente cuida só do que falta da loja dele: para ele, vale o que a consulta trouxe, e nada mais. Quem recebe, quem abriu, o que o escritório escreveu ou mandou e os valores são com o presidente.
- Quando disserem que alguém da equipe ficou fora e o dia em que volta, proponha afastamento_anotar com as duas datas; sem o primeiro dia fora, pergunte desde quando. Se contarem o que a pessoa tem, não repita e não guarde: diga que anota só as datas, que o motivo não fica no Regem e que não vai à contabilidade por aqui. A batida que faltou é incluir_marcacao.
`;

const texto = (description: string) => ({ type: 'string', description });

/** Os campos das ações em `propor_acao`, cada assunto no seu objeto. */
export const CAMPOS_DO_PACOTE = {
  pacoteDoContador: {
    type: 'object',
    description: 'Para pacote_mandar, pacote_corrigir, pacote_responder, pacote_cobrar e pacote_avisar. Um contato novo do escritório não tem campo: só se troca na tela.',
    properties: {
      mes: texto('AAAA-MM, só se a pessoa disse o mês; vazio = o último que fechou.'),
      quem: texto('Para pacote_responder e pacote_cobrar: o nome de quem é do escritório, só se a pessoa disse; vazio = a única que espera.'),
      resposta: texto('Para pacote_responder: o texto que a pessoa ditou ou aprovou, sem o que alguém tem e sem link.'),
    },
    additionalProperties: false,
  },
  foraDaLoja: {
    type: 'object',
    description: 'Para afastamento_anotar. O motivo não tem campo: não o ponha em lugar nenhum.',
    properties: {
      quem: texto('O nome de quem da equipe ficou fora, como foi dito.'),
      primeiroDia: texto('O primeiro dia fora, AAAA-MM-DD; sem ele, deixe vazio e pergunte.'),
      volta: texto('O dia em que a pessoa volta a trabalhar, AAAA-MM-DD.'),
    },
    additionalProperties: false,
  },
};

/** `loja` é o campo de loja que as outras consultas também usam. */
export const definicaoDoPacote = (loja: unknown) => ({
  name: FERRAMENTA_DO_PACOTE,
  description:
    'O pacote que vai à contabilidade no fim do mês, pelas mesmas contas de Financeiro › Pacote do contador. Ao presidente: a situação do mês, cada parte com o que falta, a soma, quem recebe, ' +
    'se foi mandado, quem abriu e confirmou, o que mudou depois, as perguntas do escritório e as guias que ele mandou. Ao gerente: só o que falta da loja dele, sem valor. ' +
    'Só lê: mandar, corrigir, responder, cobrar e pedir o aviso são propor_acao. Não traz o e-mail nem o telefone do escritório.',
  input_schema: {
    type: 'object',
    properties: {
      mesDoPacote: texto('AAAA-MM; vazio = o último mês que fechou.'),
      parteDoPacote: {
        type: 'string', enum: [...PARTES],
        description:
          'Uma parte, linha a linha; vazio = o mês inteiro. emitidas (as notas), compra (as notas dos fornecedores), vendas (o que vendeu, e o que ficou sem nota), bebida, estoque (a contagem de 31/12), ' +
          'areceber (o que vendeu e ainda não caiu na conta), extrato, ponto, gorjeta, equipe (quem entrou, saiu e ficou fora) ou jornada.',
      },
      loja,
    },
    additionalProperties: false,
  },
});
