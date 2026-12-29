import { ANOTAVEIS, DECISOES } from '../prazos-pessoas/dto/prazos-pessoas.dto';
import { ASSUNTOS_DO_RECADO } from '../prazos-pessoas/recados';

// OS PRAZOS DAS PESSOAS E A GORJETA DO MÊS NO PEDIDO À IA (fase D5): a regra, a consulta e os campos de `propor_acao`. Os três só vão com
// `PRAZOS_DAS_PESSOAS=1` (`instrucoesDaConversa` e `ferramentasDaConversa`, em `mister-agente.regras.ts`): com a chave desligada, o pedido é
// letra por letra o de antes. `mister-agente.regras.ts` lê este arquivo ao carregar: daqui não se importa nada do Mister.
//
// A IA passa o NOME da pessoa, como quem pede disse. Quem acha é o servidor, entre as que ela vê, e nenhum código vai à IA.

export const FERRAMENTA_DOS_PRAZOS = 'prazos_das_pessoas' as const;
export const ASSUNTOS_DOS_PRAZOS = ['prazos', 'ferias', 'desligar', 'gorjeta'] as const;
export type AssuntoDosPrazos = (typeof ASSUNTOS_DOS_PRAZOS)[number];

/** O que se anota com um toque: os botões "já fiz" da gaveta, e o "lembrar depois". */
export const O_QUE_SE_ANOTA = [...ANOTAVEIS, 'adiar'] as const;
export type OQueSeAnota = (typeof O_QUE_SE_ANOTA)[number];
/** Qual prazo adiar, quando a pessoa tem mais de um. */
export const QUAIS_PRAZOS = ['experiencia', 'ferias', 'rescisao', 'afastamento', 'licenca_do_pai', 'piso', 'reajuste', 'dados'] as const;
export type QualPrazo = (typeof QUAIS_PRAZOS)[number];

export const REGRA_DOS_PRAZOS = `- Os prazos da equipe (fim da experiência, férias e o papel delas, rescisão, afastamento que soma, licença do pai, salário abaixo do piso e o reajuste da categoria) e a gorjeta do mês ficam em Pessoas › Prazos e sindicato: "que prazo da equipe está chegando?", "que dias servem para as férias do Bruno?", "quanto fica para desligar a Carla hoje?" e "quanto deu a gorjeta de novembro?" se respondem com prazos_das_pessoas. Quando vierem as duas datas, diga as duas: o último dia seguro e o dia da lei. Passe o nome como a pessoa disse; se a resposta trouxer mais de uma com ele, pergunte qual. Quem decide sobre gente é quem pergunta: nunca diga quem deveria sair, ficar ou ser renovado, não dê opinião sobre ninguém e não compare pessoas por custo, falta ou desempenho. A conta de uma saída é de UMA pessoa, a que o presidente escolher. Gravidez, doença, deficiência e o motivo de um afastamento você não pergunta, não guarda, não repete e não põe em recado nem na memória: se a pessoa contar, diga que isso você não guarda, e que o presidente anota só até quando ela tem proteção, sem o motivo. Você não muda salário e não propõe desconto no salário de ninguém (copo quebrado, diferença de caixa). Salário, piso, custo de uma saída e a parte de cada um na gorjeta são do presidente: à gerência, diga que isso é com ele. Sem a regra da gorjeta confirmada, diga só quanto entrou: nunca calcule nem sugira quanto cabe a alguém. Para gravar, propor_acao com pessoaDoPrazo: prazo_anotar (o que já aconteceu, ou "me lembra disso dia 30"), prazo_decidir (renovar ou encerrar a experiência, com o PIN), prazo_ferias ("combinei com ele dia 27": o Regem põe as férias na Escala, sem regras_da_escala nem folga_na_escala), prazo_licenca (só de quem vai ser pai: "o bebê chega dia 20", "nasceu ontem"), rescisao_paga ("já paguei": o comprovante vem depois, em foto ou PDF), prazo_recado (avisar, cobrar ou perguntar à contabilidade, com o PIN) e gorjeta_fechar (com o PIN). Nada vale antes do toque ou do PIN: não diga que anotou, avisou nem fechou.
`;

const DIA = 'AAAA-MM-DD, só o dia que a PESSOA disse nesta conversa';

/** Os campos das ações dos prazos em `propor_acao`. A loja vai no campo `loja`, que as outras ações também usam. */
export const CAMPOS_DOS_PRAZOS = {
  pessoaDoPrazo: {
    type: 'string',
    description: 'Para as ações dos prazos da equipe: o nome da pessoa, como quem pede disse. Vazio só no que é da equipe inteira: o reajuste da categoria e o recado que pergunta da convenção.',
  },
  oQueAnotar: {
    type: 'string',
    enum: [...O_QUE_SE_ANOTA],
    description:
      'Para prazo_anotar, o que já aconteceu: segue (a experiência segue até o 90º dia), fica (a pessoa fica depois da experiência), virou_normal (o contrato já é normal), papel_entregue (o papel das férias), ferias_pagas, ' +
      'conta_chegou (a conta da rescisão), exame_feito (o exame de saída), papeis_entregues (os papéis da saída), ja_avisei (a contabilidade já sabe dos afastamentos), turnos_cobertos (os da licença do pai), ' +
      'salario_certo (a contabilidade disse que o salário abaixo do piso está certo) ou reajuste_feito (o reajuste já está na folha). adiar = lembrar deste prazo em outro dia.',
  },
  qualPrazo: { type: 'string', enum: [...QUAIS_PRAZOS], description: 'Para prazo_anotar com adiar: de qual prazo é o lembrete. Obrigatório no reajuste; nos outros, só quando a pessoa tem mais de um.' },
  diaDoPrazo: {
    type: 'string',
    description:
      `${DIA}. Em prazo_anotar, quando aconteceu (vazio = hoje) ou, com adiar, quando lembrar; em prazo_ferias, o primeiro dia delas; em prazo_licenca, o do nascimento, previsto ou certo; ` +
      'em rescisao_paga, o do pagamento (vazio = hoje); em prazo_decidir, só com renovou_a_tempo, o da assinatura; em prazo_recado, só com custo, o da saída.',
  },
  decisaoDoPrazo: {
    type: 'string',
    enum: [...DECISOES],
    description: 'Para prazo_decidir: renovar (a experiência continua por mais um período), encerrar (ela acaba no último dia) ou renovou_a_tempo (a renovação já foi assinada antes do fim, e faltava anotar).',
  },
  diasDeFerias: { type: 'integer', description: 'Para prazo_ferias: quantos dias de férias, só se a pessoa disse; vazio = o que a tela propõe.' },
  recadoSobre: {
    type: 'string',
    enum: [...ASSUNTOS_DO_RECADO],
    description:
      'Para prazo_recado: renovacao (avisar da renovação), encerramento (do fim da experiência), rescisao (cobrar a conta), previdencia (os afastamentos que somam), piso (o salário abaixo dele), ferias (as combinadas), ' +
      'dados (pedir o que falta da pessoa), custo (pedir a conta certa de uma saída) ou convencao (perguntar qual convenção vale para a loja).',
  },
  mesDaGorjeta: { type: 'string', description: 'Para gorjeta_fechar: o mês, AAAA-MM; vazio = o que acabou.' },
};

/** `loja` é o campo de loja que as outras consultas também usam. */
export const definicaoDosPrazos = (loja: unknown) => ({
  name: FERRAMENTA_DOS_PRAZOS,
  description:
    'Os prazos da equipe e a gorjeta do mês, os mesmos de Pessoas › Prazos e sindicato. ' +
    'assuntoDoPrazo: prazos ("que prazo está chegando?", "como está a rescisão do Igor?": de quem, o quê, o último dia seguro, o dia da lei e o que dá para fazer), ' +
    'ferias ("quem tem férias para marcar?", "que dias servem para o Bruno?", "e se começar dia 27?": com pessoaDoPrazo, os dias que servem e as datas do papel e do pagamento), ' +
    'desligar ("quanto fica para desligar a Carla hoje?": a conta de UMA pessoa num dia e o que pesa nela; só o presidente, e cada consulta fica anotada) ' +
    'e gorjeta ("quanto deu a gorjeta de novembro?", "o que falta para fechar?": o que entrou, a divisão pela regra que a loja confirmou e o que falta). ' +
    'Só lê: anotar, decidir, combinar férias, falar com a contabilidade e fechar o mês são propor_acao.',
  input_schema: {
    type: 'object',
    properties: {
      assuntoDoPrazo: { type: 'string', enum: [...ASSUNTOS_DOS_PRAZOS], description: 'O que a pessoa quer saber; vazio = prazos.' },
      pessoaDoPrazo: { type: 'string', description: 'O nome da pessoa da equipe, como quem pergunta disse. Obrigatório em desligar; vazio nos outros = todas.' },
      diaDoPrazo: { type: 'string', description: `${DIA}. Em desligar, o dia da demissão (vazio = hoje); em ferias, o primeiro dia que ela quer conferir.` },
      diasDeFerias: { type: 'integer', description: 'Em ferias: quantos dias de férias, só se a pessoa disse; vazio = o que a tela propõe.' },
      mesDaGorjeta: { type: 'string', description: 'Em gorjeta: o mês, AAAA-MM; vazio = o que acabou.' },
      loja,
    },
    additionalProperties: false,
  },
});
