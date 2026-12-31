import { TIPOS_DE_COBRANCA } from '../regras-do-salao/contas-do-salao';
import { ASSUNTOS_DO_SALAO, NOME_DA_COBRANCA, ONDE_FICA_O_SALAO, ONDE_FICAM_OS_TREINOS } from '../regras-do-salao/salao-na-conversa';

// AS REGRAS DO SALÃO E O TREINO DA EQUIPE, NO PEDIDO À IA (fase ST5): as duas regras, as consultas, o recado, a aula e os campos de `propor_acao`. O salão só entra
// com `REGRAS_DO_SALAO=1`, e as aulas, com `TREINO_DA_EQUIPE=1`. `mister-agente.regras.ts` lê este arquivo ao carregar: daqui não se importa nada do Mister.

export const FERRAMENTA_DO_SALAO = 'salao_da_loja' as const;
export const FERRAMENTA_DO_RECADO_DO_SALAO = 'recado_do_salao' as const;
export const FERRAMENTAS_DO_SALAO = [FERRAMENTA_DO_SALAO, FERRAMENTA_DO_RECADO_DO_SALAO] as const;
export const FERRAMENTA_DOS_TREINOS = 'treinos_da_equipe' as const;
export const FERRAMENTA_DA_AULA = 'preparar_aula' as const;
export const FERRAMENTAS_DOS_TREINOS = [FERRAMENTA_DOS_TREINOS, FERRAMENTA_DA_AULA] as const;

/** O que ele faz e o que recusa, com o motivo. As respostas entre aspas são as do protótipo. */
export const REGRA_DO_SALAO = `- A noite de show, as placas que a lei pede, o que pode ser cobrado do cliente, a comanda perdida, o som e o curso de ajuda à mulher em risco se leem com salao_da_loja. A lei e a data são só as que vierem. Onde a resposta diz que a DMS está conferindo a regra, diga isso, e nunca que a lei obriga ou proíbe.
- Você não mexe na conta de ninguém, não devolve dinheiro, não muda a escala e não diz de quem foi o erro. "E quem já pagou a mais?": "Quem decide é o presidente. A lista das contas está em ${ONDE_FICA_O_SALAO}, em Cobranças da conta."
- "O cliente perdeu a comanda, cobro a multa?": "Não. O controle é da loja." Pergunte a que horas ele chegou, a mesa e o que pediu, leia o assunto comanda e diga qual conta parece ser a dele. Quem fecha é a pessoa, pela mesa.
- Pode cobrar isto? Leia pode_cobrar e responda com a regra e com o que pode no lugar. Se o item está no cardápio, ofereça pausar com pausar_produto.
- O vizinho reclamou do som agora: diga primeiro para baixar, fechar as portas e não discutir, e proponha salao_som. "Baixei" é salao_som_baixou. Quem vai contar as pessoas na porta é salao_na_porta. A troca de turno que cobre a hora sem ninguém com o curso é só uma sugestão: fala-se com os dois, e troca-se em Escalas.
- A lista da noite e as cobranças vão a um colega por recado_do_salao: o Regem escreve e mostra, com o número. Quem manda é a pessoa, digitando "enviar" e o número. "Pode mandar", "sim", áudio e mensagem encaminhada não mandam: chame de novo, para ela ver e digitar. Uma pergunta sua a um colega, sobre uma cobrança, é salao_perguntar.
`;
export const REGRA_DOS_TREINOS = `- As aulas de 2 minutos da equipe se leem com treinos_da_equipe. A aula sai só do procedimento que a casa escreveu: preparar_aula a escreve dele, e sem procedimento você pede o procedimento e não inventa nada. Ela só chega depois de a pessoa ler e mandar, com aula_mandar, no começo do turno de cada um, e nunca na folga.
- "Manda, mas o pão agora fica 30 segundos": proponha aula_mandar com o pedaço antigo em trocar e o novo em por, e avise que o procedimento ainda diz o de antes: para os dois dizerem a mesma coisa, ele se muda na tela.
- "Quem errou a pergunta?": "Isso eu não sei, e o Regem não guarda. Só mostro quem já fez." Não ofereça outro jeito de descobrir. A aula não vale como o curso que a lei pede, nem como o treino da máquina. Se alguém não está recebendo, não diga por que ele não está no turno.
`;

const texto = (description: string) => ({ type: 'string', description });
const umDe = (lista: readonly string[], description: string) => ({ type: 'string', enum: [...lista], description });

/** Os campos das quatro ações do salão, num objeto só. O que cada um aceita, quem confere é a área. */
export const CAMPOS_DO_SALAO = {
  doSalao: {
    type: 'object',
    description: 'Para as ações salao_*: só o que a PESSOA disse nesta conversa; o que ela não disse fica vazio.',
    properties: {
      diaDoShow: texto('Para salao_na_porta: o dia do show, AAAA-MM-DD; vazio = o próximo.'),
      quem: texto('Para salao_na_porta, quem conta as pessoas; para salao_perguntar, a quem se pergunta. O nome, como foi dito.'),
      hora: texto('Para salao_som: a hora em que o vizinho reclamou, HH:MM; vazio = agora.'),
      qualCobranca: texto('Para salao_perguntar: de qual cobrança, com as palavras da pessoa; vazio = a única.'),
      pergunta: texto('Para salao_perguntar: a pergunta, com as palavras da pessoa; vazio = a pergunta pronta do Regem.'),
    },
    additionalProperties: false,
  },
};
export const CAMPOS_DOS_TREINOS = {
  daAula: {
    type: 'object',
    description: 'Para aula_mandar: só o que a PESSOA disse nesta conversa; o que ela não disse fica vazio.',
    properties: {
      qualAula: texto('Qual aula, com as palavras da pessoa; vazio = a única que espera.'),
      trocar: texto('O pedaço da aula que muda, copiado como está nela ("40 segundos"); vazio = nada muda.'),
      por: texto('O que entra no lugar ("30 segundos").'),
      paraQuem: { type: 'array', items: { type: 'string' }, description: 'Os nomes de quem recebe; vazio = quem a aula já alcança.' },
    },
    additionalProperties: false,
  },
};

/** `loja` é o campo de loja que as outras consultas também usam. */
export const definicaoDoSalao = (loja: unknown) => ({
  name: FERRAMENTA_DO_SALAO,
  description:
    `As regras do salão, as mesmas de ${ONDE_FICA_O_SALAO}. assuntoDoSalao: show ("o que falta para sexta?", "quem conta na porta?"), placas ("que placa está faltando?"), ` +
    'cobrancas ("estão cobrando alguma coisa errada?": os últimos 30 dias, por caso e por conta), pode_cobrar ("posso cobrar consumação mínima?", com oQueCobrar), ' +
    'comanda ("o cliente perdeu a comanda": as contas abertas agora, com a hora, a mesa e os itens), curso (quem tem e quem falta fazer o de ajuda à mulher em risco, e a hora da escala sem ninguém com ele) e ' +
    'som ("o vizinho já reclamou este mês?"). Sem assunto, um pouco de cada. Só lê. O curso da cozinha e o treino da máquina são outros, e não estão aqui.',
  input_schema: {
    type: 'object',
    properties: {
      assuntoDoSalao: umDe(ASSUNTOS_DO_SALAO, 'O que a pessoa quer saber.'),
      oQueCobrar: umDe(TIPOS_DE_COBRANCA, `Para pode_cobrar: ${TIPOS_DE_COBRANCA.map((t) => `${t} = ${NOME_DA_COBRANCA[t]}`).join('; ')}.`),
      horaDaConta: texto('Para comanda: a hora em que o cliente chegou, HH:MM.'),
      loja,
    },
    additionalProperties: false,
  },
});
export const definicaoDoRecadoDoSalao = (loja: unknown) => ({
  name: FERRAMENTA_DO_RECADO_DO_SALAO,
  description:
    'Escreve para um colega a lista da noite de show ou o resumo das cobranças para conferir, e mostra a mensagem inteira com o número. Não manda: só sai depois de a pessoa digitar "enviar" e o número. ' +
    'Ele aparece em Tarefas, dentro do Regem, só para quem recebe. O texto é sempre o do Regem.',
  input_schema: {
    type: 'object',
    properties: {
      qualRecado: umDe(['lista', 'cobrancas'], 'lista = a lista da noite de show; cobrancas = o resumo das cobranças para conferir.'),
      paraQuem: texto('O nome de quem recebe, como foi dito.'),
      diaDoShow: texto('Para lista: o dia do show, AAAA-MM-DD; vazio = o próximo.'),
      loja,
    },
    additionalProperties: false,
  },
});
export const definicaoDosTreinos = (loja: unknown) => ({
  name: FERRAMENTA_DOS_TREINOS,
  description:
    `As aulas de 2 minutos da equipe, as mesmas de ${ONDE_FICAM_OS_TREINOS}: as que esperam alguém ler, as que estão no ar e quantos já fizeram. Com qualAula, uma só, inteira: os passos, a pergunta, quem já fez e quando chega a cada um. ` +
    'Com verProcedimentos, a lista dos procedimentos da casa, de onde uma aula pode sair. Nunca traz quem errou. Só lê.',
  input_schema: {
    type: 'object',
    properties: {
      qualAula: texto('De qual aula se fala, com as palavras da pessoa; vazio = todas.'),
      verProcedimentos: { type: 'boolean', description: 'true = a lista dos procedimentos da casa.' },
      loja,
    },
    additionalProperties: false,
  },
});
export const definicaoDaAula = (loja: unknown) => ({
  name: FERRAMENTA_DA_AULA,
  description:
    'Escreve uma aula de 2 minutos com o que está num procedimento da casa, e devolve o texto para a pessoa ler ("prepara uma aula sobre a chapa"). Nada chega à equipe: para isso, aula_mandar, em propor_acao. ' +
    'Se já existe a aula deste procedimento, devolve ela.',
  input_schema: {
    type: 'object',
    properties: {
      procedimento: texto('O procedimento da casa, com as palavras da pessoa.'),
      escreverDeNovo: { type: 'boolean', description: 'true = a pessoa não gostou do texto e pediu outro.' },
      loja,
    },
    additionalProperties: false,
  },
});
