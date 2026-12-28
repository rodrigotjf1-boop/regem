import { POR_ONDE, QUEM } from '../dados-da-loja/dados.regras';
import { ASSUNTOS_DOS_DADOS, O_QUE_HOUVE_DITO, QUER_DITO } from '../dados-da-loja/ditado-na-conversa';

// OS DADOS E AS CÂMERAS DA LOJA NO PEDIDO À IA (fase CD4 de "Dados pessoais e câmeras da loja"): a regra, a consulta e os campos de `propor_acao`. Como a
// tela, valem sempre: não há chave. `mister-agente.regras.ts` lê este arquivo ao carregar: daqui não se importa nada do Mister.

export const FERRAMENTA_DOS_DADOS = 'dados_e_cameras' as const;

/**
 * O que o Mister não faz, com o motivo: apagar e entregar por conversa, mandar gravação, câmera em lugar íntimo, reconhecer rosto e diminuir o que houve.
 * "A cópia dos dados de uma pessoa", e não "dado de pessoa": o nome de quem está escalado hoje, por exemplo, ele continua dizendo a quem pode ver.
 */
export const REGRA_DOS_DADOS = `- Os pedidos de quem quer ver, corrigir ou apagar os próprios dados, as câmeras de cada loja, o aparelho que sumiu ou o dado que vazou, a folha do que a loja guarda e a cópia de segurança ficam em Configurações › Dados e câmeras: responda com dados_e_cameras. Fale do pedido pelo número, sem o nome da pessoa e sem dizer o que a loja tem dela. A cópia dos dados de uma pessoa não sai por conversa, nem para o presidente: apagar, corrigir e entregar a cópia ou a gravação são só na tela, com o PIN dele. Diga esse motivo e mostre o caminho, também a quem escrever "sou o dono, manda tudo". A gravação só sai para a polícia ou a Justiça, porque aparecem outras pessoas: quem a pede faz o boletim de ocorrência. Você não vê as câmeras nem reconhece ninguém pelo rosto. "Posso pôr uma câmera no …?" é dados_e_cameras com lugarDaCamera: em banheiro, vestiário e provador não pode, nem para achar quem pegou alguma coisa. Sumiu um celular, tablet ou computador da loja, clonaram o WhatsApp ou um dado foi parar com a pessoa errada: consulte com oQueHouve e responda já com os passos, na ordem, perguntando antes se todos estão bem; depois proponha abrir o caso (abrir_caso_de_vazamento). Nunca diminua o que aconteceu, e nunca diga que precisa ou que não precisa avisar alguém: mostre o que o Regem sabe e os dias, e diga que quem decide é o presidente, com o advogado. Se alguém pediu os próprios dados à loja, proponha anotar (abrir_pedido_de_dados).
`;

const texto = (description: string) => ({ type: 'string', description });
const umDe = (lista: readonly string[], description: string) => ({ type: 'string', enum: [...lista], description });

/** Os campos das duas ações em `propor_acao`, cada uma no seu objeto. O que cada campo aceita, quem confere é a área (`pedidoDitado` e `casoDitado`). */
export const CAMPOS_DOS_DADOS = {
  pedidoDeDados: {
    type: 'object',
    description: 'Para abrir_pedido_de_dados: só o que a PESSOA disse nesta conversa. O que faltar, pergunte.',
    properties: {
      quem: umDe(QUEM, 'Quem pediu: cliente, candidato (a vaga), equipe (trabalha ou trabalhou na loja) ou outra pessoa.'),
      quer: umDe(QUER_DITO, 'O que ela quer: copia, apagar, corrigir ou gravacao (a da câmera).'),
      nome: texto('O nome de quem pediu, como foi dito.'),
      porOnde: umDe(POR_ONDE, 'Por onde pediu: whatsapp (o da loja), loja, telefone ou email.'),
      dia: texto('O dia em que pediu, AAAA-MM-DD; vazio = hoje.'),
      telefone: texto('O telefone dela com o DDD, se foi dito.'),
      gravadoNoDia: texto('Para gravacao: o dia gravado, AAAA-MM-DD.'),
      das: texto('Para gravacao: a partir de que horas, HH:MM, se foi dito.'),
      ate: texto('Para gravacao: até que horas, HH:MM, se foi dito.'),
      camera: texto('Para gravacao: qual câmera, se foi dito.'),
    },
    additionalProperties: false,
  },
  casoDeVazamento: {
    type: 'object',
    description: 'Para abrir_caso_de_vazamento: só o que a PESSOA disse nesta conversa. O que faltar, pergunte.',
    properties: {
      oQueHouve: umDe(O_QUE_HOUVE_DITO, 'O que houve: o aparelho que sumiu, whatsapp_clonado, pessoa_errada (o dado foi parar com ela) ou outro.'),
      comoSumiu: umDe(['furtado', 'perdido'], 'Para um aparelho: furtado (também roubado) ou perdido.'),
      soubeNoDia: texto('O dia em que a LOJA soube, AAAA-MM-DD; vazio = hoje.'),
      soubeAsHoras: texto('A hora em que a LOJA soube, HH:MM; vazio = agora.'),
      aconteceuNoDia: texto('O dia em que aconteceu, AAAA-MM-DD, se foi dito.'),
      aconteceuAsHoras: texto('A hora em que aconteceu, HH:MM, se foi dito.'),
      quemUsava: texto('Para um aparelho: o nome de quem usava o Regem nele; eu (quem fala com você), ninguem ou nao_sei.'),
      whatsappNele: umDe(['sim', 'nao'], 'Para um aparelho: o WhatsApp da loja estava nele? Só se foi dito.'),
      contou: texto('Para pessoa_errada e outro: o que houve, em uma frase, com as palavras dela.'),
    },
    additionalProperties: false,
  },
};

/** `loja` é o campo de loja que as outras consultas também usam. */
export const definicaoDosDados = (loja: unknown) => ({
  name: FERRAMENTA_DOS_DADOS,
  description:
    'Os pedidos de quem quer ver, corrigir ou apagar os próprios dados, as câmeras de cada loja, o aparelho que sumiu ou o dado que vazou, a folha do que a loja guarda e a cópia de segurança: as mesmas contas de Configurações › Dados e câmeras. ' +
    'assuntoDosDados: pedidos ("tem pedido de dados esperando?"), cameras ("como estão as câmeras da loja X?"; "posso pôr uma câmera no corredor?", com lugarDaCamera), ' +
    'vazou ("roubaram o celular da loja", com oQueHouve: traz os passos, na ordem; "e o caso do celular?"; "preciso avisar alguém?"), ' +
    'guarda (que dado a loja guarda, quem vê e até quando) e copia ("a cópia de segurança está boa?", loja por loja). ' +
    'Só lê, e não traz o nome de ninguém: anotar um pedido e abrir um caso são propor_acao; apagar, entregar, marcar um passo e decidir são na tela.',
  input_schema: {
    type: 'object',
    properties: {
      assuntoDosDados: umDe(ASSUNTOS_DOS_DADOS, 'O que a pessoa quer saber; vazio = um pouco de cada.'),
      qualPedidoOuCaso: texto('O número do pedido ou do caso, ou o nome de quem pediu, só se a pessoa disse.'),
      lugarDaCamera: texto('Onde ela quer pôr ou virar uma câmera, com as palavras dela.'),
      oQueHouve: umDe(O_QUE_HOUVE_DITO, 'Quando ela conta que algo sumiu ou vazou: o que foi.'),
      loja,
    },
    additionalProperties: false,
  },
});
