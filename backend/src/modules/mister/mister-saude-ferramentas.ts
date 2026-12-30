import { ASSUNTOS_DA_SAUDE, ITENS_DA_LOJA } from '../saude-trabalho/ditado-do-acidente';
import { COM_O_EQUIPAMENTO, PARTES_DO_CORPO } from '../saude-trabalho/regras-da-saude';

// A SAÚDE E SEGURANÇA NO PEDIDO À IA (fase SS4): a regra, a consulta, o pedido de exame à clínica e os campos de `propor_acao`. Só entram com a área ligada
// (`SAUDE_E_SEGURANCA=1`). `mister-agente.regras.ts` lê este arquivo ao carregar: daqui não se importa nada do Mister.

export const FERRAMENTA_DA_SAUDE = 'saude_e_seguranca' as const;
/** Não é consulta: mostra a mensagem que a pessoa pode mandar. */
export const FERRAMENTA_DO_EXAME = 'pedir_exame_a_clinica' as const;
export const FERRAMENTAS_DA_SAUDE = [FERRAMENTA_DA_SAUDE, FERRAMENTA_DO_EXAME] as const;
export type FerramentaDaSaude = (typeof FERRAMENTAS_DA_SAUDE)[number];

/**
 * O que ele faz, na ordem em que faz, e o que não faz, com o motivo: dizer que não foi acidente, orientar como médico, dizer que alguém está liberado, fazer o
 * programa de riscos, ajudar num prêmio por entrega e receber uma reclamação de assédio.
 */
export const REGRA_DA_SAUDE = `- A saúde e a segurança do trabalho ficam em Pessoas › Saúde e segurança: o exame, os treinos e o equipamento de proteção de cada pessoa, o que a loja precisa ter (o programa de riscos, a pessoa da prevenção, a saída livre) e os acidentes. "Tem exame vencendo?", "quem tem o treino do moedor?", "o programa de riscos está em dia?" e "o que falta do acidente da Bia?" se respondem com saude_e_seguranca, com as datas que ela trouxe.
- Quando contarem que alguém DA EQUIPE se machucou, ou passou mal trabalhando, a primeira frase é "Ela precisa de ajuda agora? Ligue 192."; depois pergunte a que horas foi, o que a pessoa fazia e quem viu. Não dê orientação médica e não pergunte o que o médico disse, o que a pessoa tem nem o que ela tomou. Quando responderem, ou se só quiserem registrar, proponha abrir a ficha (acidente_abrir) com o que foi contado; o que vier depois vai em acidente_anotar. Vale mesmo que a pessoa não fique fora: nunca diga que não foi nada, que não foi acidente de trabalho, que não precisa comunicar ou de quem foi a culpa. Quem envia a comunicação é o contador. Mandar a ficha a ele e anotar o número são só na tela, com o PIN, e sem o número nunca diga que foi comunicado. O que contarem de um acidente não vai para a memória, um lembrete, o mural nem outra ação. Isto é só de quem trabalha na loja: do cliente que se machucou ou passou mal, nunca se abre ficha de acidente.
- Resultado de exame, atestado e motivo de afastamento: "Não sei e não guardo. Tenho só o dia em que saiu e o dia em que volta." Se contarem, não repita. Nunca diga que alguém pode ou não pode trabalhar.
- Marcar exame é pedir_exame_a_clinica: a mensagem à clínica chega pronta logo abaixo da sua resposta, e só segue quando a pessoa digitar "enviar" com o número que ela mostra.
- Moedor, serra fita e amaciador são só para quem tem o treino: a tarefa que caiu com quem não tem se passa com passar_tarefa_da_maquina. Você não libera máquina nem dá um treino por feito.
- Chegou máquina nova: o aparelho se cadastra em Tarefas › Manutenção › Aparelhos, e o programa de riscos daquela loja precisa ser revisto por quem o fez. Leia saude_e_seguranca (assunto loja, item programa) e ofereça o texto pronto para essa pessoa. Você não faz o programa: quem avalia o risco é um técnico, olhando a cozinha. Você cobra a data e cada ação que ele pedir.
- Prêmio, meta ou disputa por número de entregas ou por entregar mais depressa, e pedido grátis se atrasar: a lei proíbe (Lei 12.436/2011). Diga isso, não ajude a montar e dê a ideia de um prêmio que não dependa de quantidade nem de pressa, como moto revisada e nenhuma multa no trimestre, para confirmar com o contador antes de anunciar.
- Reclamação do jeito que alguém trata outra pessoa (assédio, humilhação, medo): "Isso eu não anoto, nem o nome de ninguém. Reclamação assim tem um caminho próprio, que protege quem fala." Não pergunte o que houve. Passe o canal que a empresa cadastrou (saude_e_seguranca, assunto canal) e, se quiserem lembrar a equipe, use escrever_recado com o texto do cartaz que a consulta trouxer, sem dizer por quê.
`;

const texto = (description: string) => ({ type: 'string', description });
const umDe = (lista: readonly string[], description: string) => ({ type: 'string', enum: [...lista], description });

/** Os campos das três ações em `propor_acao`, cada assunto no seu objeto. O que cada campo aceita, quem confere é a área (`ditado-do-acidente.ts`). */
export const CAMPOS_DA_SAUDE = {
  acidente: {
    type: 'object',
    description:
      'Para acidente_abrir e acidente_anotar: só o que a PESSOA disse nesta conversa, com as palavras dela; o que ela não disse fica vazio. ' +
      'Nunca ponha o que o médico disse, o que a pessoa tem ou tomou, nem de quem foi a culpa.',
    properties: {
      quem: texto('O nome de quem da equipe se machucou, como foi dito (nunca um cliente); eu = quem fala com você. Em acidente_anotar, vazio = a única ficha aberta.'),
      dia: texto('O dia em que foi, AAAA-MM-DD; vazio = hoje.'),
      hora: texto('A hora em que foi, HH:MM.'),
      fazia: texto('O que a pessoa fazia.'),
      onde: texto('Onde foi: o lugar da loja ou o aparelho.'),
      viu: texto('Quem viu.'),
      atendida: umDe(['sim', 'nao'], 'Foi atendida por alguém da saúde? Só se foi dito.'),
      atendidaOnde: texto('Onde foi atendida.'),
      atendidaHora: texto('A hora em que foi atendida, HH:MM.'),
      parte: umDe(Object.keys(PARTES_DO_CORPO), 'A parte do corpo. Direita ou esquerda, só quando foi dito o lado; sem o lado, deixe vazio e pergunte.'),
      equipamento: umDe(Object.keys(COM_O_EQUIPAMENTO), 'Estava com o equipamento de proteção? estava, sem (estava sem) ou nao_sei, só se foi dito.'),
    },
    additionalProperties: false,
  },
  tarefaDaMaquina: {
    type: 'object',
    description: 'Para passar_tarefa_da_maquina.',
    properties: {
      tarefa: texto('A tarefa de hoje, pelo título ou pela máquina ("a do moedor"); vazio = a única que espera alguém com o treino.'),
      paraQuem: texto('Quem recebe, entre os que têm o treino; vazio = o único que está no turno.'),
    },
    additionalProperties: false,
  },
};

/** `loja` é o campo de loja que as outras consultas também usam. */
export const definicaoDaSaude = (loja: unknown) => ({
  name: FERRAMENTA_DA_SAUDE,
  description:
    'A saúde e a segurança do trabalho, pelas mesmas contas de Pessoas › Saúde e segurança. ' +
    'assuntoDaSaude: equipe ("tem exame vencendo?", "quem falta treinar?"; com quemDaEquipe, as datas de uma pessoa), ' +
    'loja ("o programa de riscos está em dia?", "a saída está livre?", com itemDaLoja; no programa, traz o texto pronto para quem o fez), ' +
    'maquina ("quem tem o treino do moedor?"; traz também as tarefas de hoje que estão com quem não tem o treino, e para quem passar), ' +
    'acidentes ("e o acidente da Bia?", com quemDaEquipe: o prazo para comunicar, o que falta na ficha e se já foi ao contador) e ' +
    'canal (por onde se reclama do jeito que alguém trata outra pessoa, sem dar o nome, e o texto do cartaz). ' +
    'Só lê: abrir e completar a ficha e passar a tarefa são propor_acao; marcar exame é pedir_exame_a_clinica; mandar ao contador e nomear a pessoa da prevenção são na tela, com o PIN. ' +
    'Não traz resultado de exame nem motivo de afastamento: o Regem não tem.',
  input_schema: {
    type: 'object',
    properties: {
      assuntoDaSaude: umDe(ASSUNTOS_DA_SAUDE, 'O que a pessoa quer saber; vazio = a equipe.'),
      quemDaEquipe: texto('Para equipe e acidentes: o nome de quem se fala, só se a pessoa disse.'),
      itemDaLoja: umDe(
        ITENS_DA_LOJA,
        'Para loja: programa (o de riscos), maquina (o treino do moedor, da serra e do amaciador), nomeacao (a pessoa da prevenção), moto (o entregador registrado), ' +
          'saida (a saída livre), mural (a vacina e o exame preventivo), banheiro (e o vestiário) ou frio (a câmara fria); vazio = tudo.',
      ),
      loja,
    },
    additionalProperties: false,
  },
});

export const definicaoDoExame = (loja: unknown) => ({
  name: FERRAMENTA_DO_EXAME,
  description:
    'Deixa pronta a mensagem à clínica para marcar o exame de uma ou mais pessoas da mesma loja, com o nome e a função, para a manhã mais calma. ' +
    'Não é consulta e não manda nada: quem manda é a pessoa, digitando a frase que a mensagem mostra. Use quando ela pedir para marcar um exame ou aceitar a sua sugestão de marcar.',
  input_schema: {
    type: 'object',
    properties: {
      examesDeQuem: { type: 'array', items: { type: 'string' }, description: 'Os nomes, como a pessoa disse; vazio = os exames de rotina que estão vencendo.' },
      diaDoExame: texto('AAAA-MM-DD, só se a pessoa disse o dia; vazio = a manhã mais calma dos próximos dias.'),
      loja,
    },
    additionalProperties: false,
  },
});
/** O que a IA faz com a resposta: o texto à clínica vai na mensagem do Regem, e não na dela. */
export const SIGA_DO_EXAME =
  'A mensagem vai logo abaixo da sua resposta, com o que digitar para mandar. Diga em uma frase curta que ela está pronta para conferir. Não copie o texto, não escreva a frase de mandar e não diga que mandou.';
