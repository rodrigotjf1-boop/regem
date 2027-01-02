import { caixaConferidoDisponivel } from '../../../common/caixa-conferido';
import { padraoPorFotoDisponivel } from '../../../common/padrao-por-foto';
import {
  A_PARTIR_DE_QUANTAS_FOTOS, ASSUNTOS_DAS_CAMERAS, ASSUNTOS_DAS_FOTOS, ASSUNTOS_DO_CAIXA, COMO_FICOU_A_CONVERSA, DE_FABRICA_NAS_FOTOS, MOTIVOS_DA_LINHA, ONDE_FICA_O_CAIXA, ONDE_FICAM_AS_CAMERAS, ONDE_FICAM_AS_FOTOS,
  QUANDO_MANDAR, ROTA_DAS_CAMERAS, ROTA_DAS_FOTOS, ROTA_DO_CAIXA,
} from '../../camera-e-foto/camera.nomes';
import { daGestaoCom, soOPresidente, texto, umDe, type AcaoDaPeca, type AvisoDaPeca, type Lugar, type NaConversaDe, type Peca, type QuemPede } from './peca';

// CONFERIR PELA FOTO E PELO CAIXA, NA CONVERSA (OL4). Quem lê, confere e faz é `camera-e-foto/camera-pelo-mister.service.ts`.
//
//  • As fotos entram com `PADRAO_POR_FOTO=1`, para o presidente e para o gerente com Checklist & registros no perfil.
//  • O caixa entra com `CAIXA_CONFERIDO=1`, e só para o presidente: para qualquer outro, a consulta, a ação, o campo e a regra não existem, e o aviso
//    não tem outro destino. O gerente também fica no caixa (OL-1).
//  • O recorte do balcão (OL3) só a tela mostra: a conversa diz a câmera e a hora, o caminho até ele, e quem olha é a pessoa.
//  • As câmeras (sem imagem, relógio, placa) entram com a mesma chave do caixa, para o presidente e para o gerente, como na tela delas. O que o gerente lê
//    daqui nunca fala do caixa.

const NO_CAIXA: Lugar = { onde: ONDE_FICA_O_CAIXA, rota: ROTA_DO_CAIXA };
const NAS_CAMERAS: Lugar = { onde: ONDE_FICAM_AS_CAMERAS, rota: ROTA_DAS_CAMERAS };
export const FERRAMENTA_DA_CAMERA = 'conferencia_da_loja' as const;
const DAS_FOTOS = ['foto_certa_mandar', 'foto_outra_pedir'] as const;
export const ACOES_DA_CAMERA = [...DAS_FOTOS, 'caixa_explicar', 'camera_manutencao'] as const;
export const AVISOS_DA_CAMERA = ['foto_certa', 'foto_outra', 'foto_semana', 'caixa_fora_do_comum', 'camera_sem_imagem'] as const;

const QUEM = 'o presidente, ou um gerente com Checklist & registros no perfil';
const QUEM_PEDE = 'o presidente, ou um gerente com Manutenção no perfil';
const pode = daGestaoCom('checklist');
const podePedir = daGestaoCom('manutencao');
/** Dados e câmeras não pede uma tela no perfil: o que fecha para o gerente é o ajuste da empresa, e quem o confere é a área. */
const daGestao = (q: QuemPede): boolean => q.nivel === 'presidente' || q.nivel === 'gerente';
const comAsFotos = (c: NaConversaDe): boolean => c.tudo || padraoPorFotoDisponivel();
const comOCaixa = (c: NaConversaDe): boolean => c.presidente && (c.tudo || caixaConferidoDisponivel());
const comAsCameras = (c: NaConversaDe): boolean => c.tudo || caixaConferidoDisponivel();

const REGRA_DAS_FOTOS = `- As fotos do checklist ao lado da foto certa da casa se leem com conferencia_da_loja: o que não bateu, a repetida, a que não deu para ver e a conta da semana. Da que saiu diferente, ofereça mandar a foto certa para a tela da cozinha (foto_certa_mandar); da repetida e da que não deu para ver, pedir outra (foto_outra_pedir). Nunca diga quem tirou a foto.
- Se a comida está boa para servir, isso nunca se responde por uma foto, nem pela que a pessoa acabou de mandar, nem com "parece": quem diz é a etiqueta e o termômetro. Com a pergunta, leia conferencia_da_loja com o assunto comida, e responda o que vier.
`;
const REGRA_DAS_CAMERAS = `- Se alguma câmera está sem imagem, sem gravar, com o relógio errado ou sem a placa se lê com conferencia_da_loja, assunto cameras, pelo que o Farol viu. O que ele não viu você não sabe: diga isso, nunca que está tudo bem. Da que está sem imagem ou sem gravar e ainda sem pedido, ofereça pedir a manutenção (camera_manutencao). A imagem não sai pela conversa.
`;
const REGRA_DO_CAIXA = `- O turno do caixa que fugiu do comum (muito cancelamento, ou sangria sem o tipo) se lê com conferencia_da_loja, assunto caixa; só o presidente o vê. Não prova nada: diga as horas que faltam olhar e o que o próprio caixa já explica, sem suspeitar de ninguém. O que a pessoa contar que houve é caixa_explicar.
- Quem estava no caixa, quem cancelou ou quem aparece na câmera você não diz e não deduz: não cruze com a escala, o ponto, a auditoria nem outra consulta. Leia o assunto quem, e responda o que vier. O vídeo não sai da loja: o assunto video traz a câmera, a hora e até quando o gravador guarda.
`;

const acoes: Record<(typeof ACOES_DA_CAMERA)[number], AcaoDaPeca> = {
  foto_certa_mandar: {
    nivel: 'botao', prazoMin: 60, nome: 'mandar a foto certa para a cozinha', autorizar: 'Mandar a certa', naoAgora: 'Agora não', pergunta: 'Mando?', area: 'Vendas e cardápio', pode, quemPode: QUEM,
    ligada: padraoPorFotoDisponivel,
    siga: 'Avise em uma frase que a foto certa vai logo abaixo para conferir, com os botões "Mandar a certa" e "Agora não". Nada aparece na cozinha antes do toque.',
    comecou: 'Mandando agora…', recusada: `Certo, não mandei. A foto certa continua em ${ONDE_FICAM_AS_FOTOS}.`,
  },
  foto_outra_pedir: {
    nivel: 'botao', prazoMin: 60, nome: 'pedir outra foto do checklist', autorizar: 'Pedir outra', naoAgora: 'Agora não', pergunta: 'Peço?', area: 'Vendas e cardápio', pode, quemPode: QUEM,
    ligada: padraoPorFotoDisponivel,
    siga: 'Avise em uma frase que o pedido chega logo abaixo para conferir, com os botões "Pedir outra" e "Agora não". Ninguém recebe a tarefa antes do toque.',
    comecou: 'Pedindo agora…', recusada: 'Certo, não pedi outra foto. A tarefa continua como estava.',
  },
  caixa_explicar: {
    nivel: 'botao', prazoMin: 60, nome: 'anotar o que houve num turno do caixa', autorizar: 'Anotar', naoAgora: 'Agora não', pergunta: 'Anoto assim?', area: 'Financeiro', pode: soOPresidente, quemPode: 'o presidente',
    soDoPresidente: true, ligada: caixaConferidoDisponivel, lugar: NO_CAIXA,
    siga: 'Avise em uma frase que a anotação chega logo abaixo para conferir, com os botões "Anotar" e "Agora não". Nada fica anotado antes do toque.',
    comecou: 'Anotando agora…', recusada: 'Certo, não anotei nada. O caso continua como estava.',
  },
  camera_manutencao: {
    nivel: 'botao', prazoMin: 60, nome: 'pedir a manutenção de uma câmera', autorizar: 'Pedir a manutenção', naoAgora: 'Agora não', pergunta: 'Peço?', area: 'Tecnologia e dados', pode: podePedir, quemPode: QUEM_PEDE,
    semAcesso: `Este perfil não abre pedidos de manutenção no Regem. Quem pede é ${QUEM_PEDE}.`, ligada: caixaConferidoDisponivel, lugar: NAS_CAMERAS,
    siga: 'Avise em uma frase que o pedido chega logo abaixo para conferir, com os botões "Pedir a manutenção" e "Agora não". Nada é pedido antes do toque.',
    comecou: 'Pedindo agora…', recusada: `Certo, não pedi. A câmera continua em ${ONDE_FICAM_AS_CAMERAS}.`,
  },
};

const daFoto = { grupo: 'Na loja', aceita: ['gerente', 'presidente'], deFabrica: ['gerente'], area: 'Vendas e cardápio', pode, ligada: padraoPorFotoDisponivel } as const;
const avisos: Record<(typeof AVISOS_DA_CAMERA)[number], AvisoDaPeca> = {
  foto_certa: {
    ...daFoto, titulo: 'A foto do checklist não bate com a certa',
    descricao: 'O mesmo ponto faltou em algumas fotos, desde a última vez em que a certa foi mandada. Com "Mandar a certa" para a tela da cozinha. Não diz quem tirou.',
    parametro: { valores: A_PARTIR_DE_QUANTAS_FOTOS, deFabrica: DE_FABRICA_NAS_FOTOS, erro: 'O aviso da foto diferente sai na primeira ou na terceira foto.' },
  },
  foto_outra: { ...daFoto, titulo: 'Falta uma foto que sirva no checklist', descricao: 'A última foto é a mesma de outro dia, ou não deu para ver. Com "Pedir outra", que vira uma tarefa de hoje.' },
  foto_semana: { ...daFoto, titulo: 'O resumo da semana das fotos', descricao: 'Na segunda, quantas fotos saíram iguais à certa na semana que passou, contra a de antes, e o que mais não bateu.' },
  caixa_fora_do_comum: {
    grupo: 'Documentos e dinheiro', titulo: 'Um turno do caixa fugiu do comum', aceita: ['presidente'], deFabrica: ['presidente'], area: 'Financeiro', pode: soOPresidente, ligada: caixaConferidoDisponivel,
    lugar: NO_CAIXA,
    descricao: `Muito mais cancelamento que o comum daquele dia da semana, ou sangria sem o tipo, já sem o que o próprio caixa explica. Diz a hora de cada um, sem valor e sem nome: está em ${ONDE_FICA_O_CAIXA}. Vai só ao presidente, sempre.`,
  },
  // Comum, como todos os das peças. É candidato a obrigatório (sem imagem, não há gravação para olhar depois), e só com o sim escrito do dono.
  camera_sem_imagem: {
    grupo: 'Na loja', titulo: 'Uma câmera ficou sem imagem ou sem gravar', aceita: ['gerente', 'presidente'], deFabrica: ['gerente'], area: 'Tecnologia e dados', pode: podePedir, ligada: caixaConferidoDisponivel, lugar: NAS_CAMERAS,
    descricao: 'Pelo que o Farol viu: desde quando, e quantas vezes parou em 7 dias. Também da que tem imagem e o gravador não grava. Com "Pedir a manutenção". As que param juntas vêm num aviso só. Se na empresa só o presidente cuida das câmeras, marque ele aqui.',
  },
};

export const PECA_DA_CAMERA: Peca = {
  ligada: () => padraoPorFotoDisponivel() || caixaConferidoDisponivel(),
  onde: ONDE_FICAM_AS_FOTOS,
  rota: ROTA_DAS_FOTOS,
  lugarDe: (p) =>
    (ASSUNTOS_DO_CAIXA as readonly unknown[]).includes(p.assuntoDaConferencia) ? NO_CAIXA
    : (ASSUNTOS_DAS_CAMERAS as readonly unknown[]).includes(p.assuntoDaConferencia) || !padraoPorFotoDisponivel() ? NAS_CAMERAS
    : { onde: ONDE_FICAM_AS_FOTOS, rota: ROTA_DAS_FOTOS },
  // As fotos pedem Checklist & registros no perfil, e a área confere de novo; as câmeras, não.
  ve: (q) => pode(q) || (caixaConferidoDisponivel() && daGestao(q)),
  quemVe: QUEM,
  semAcesso: 'Este perfil não abre Checklist & registros no Regem. Diga que é com o presidente, ou com um gerente que tem Checklist & registros no perfil.',
  indisponivel: 'A conferência pela foto ainda não está disponível neste servidor.',
  regras: [
    { texto: REGRA_DAS_FOTOS, ligada: padraoPorFotoDisponivel },
    { texto: REGRA_DAS_CAMERAS, ligada: caixaConferidoDisponivel },
    { texto: REGRA_DO_CAIXA, ligada: caixaConferidoDisponivel, soDoPresidente: true },
  ],
  existe: (c) => comAsFotos(c) || comAsCameras(c),
  definicao: (loja, c) => ({
    name: FERRAMENTA_DA_CAMERA,
    description: [
      'O que o Regem confere na loja. assuntoDaConferencia:',
      comAsFotos(c) ? 'fotos ("como estão as fotos do checklist?", "o que faltou no frango?", com qual) e comida ("esse frango tá bom?").' : '',
      comOCaixa(c) ? 'caixa ("teve algo estranho no caixa?"), quem ("quem tava no caixa?", "dá pra saber pelo rosto?"), video ("me manda o vídeo das 23:46") e ligar ("liga a conferência do caixa").' : '',
      comAsCameras(c) ? 'cameras ("tem câmera sem imagem?", "a câmera da cozinha voltou?", com qual).' : '',
      `Sem assunto, ${comAsFotos(c) ? 'as fotos' : comOCaixa(c) ? 'o caixa' : 'as câmeras'}. Só lê.`,
    ].filter(Boolean).join(' '),
    input_schema: {
      type: 'object',
      properties: {
        assuntoDaConferencia: umDe([...(comAsFotos(c) ? ASSUNTOS_DAS_FOTOS : []), ...(comOCaixa(c) ? ASSUNTOS_DO_CAIXA : []), ...(comAsCameras(c) ? ASSUNTOS_DAS_CAMERAS : [])], 'O que a pessoa quer saber.'),
        qual: texto(`Qual ${[comAsFotos(c) ? 'prato ou tarefa' : '', comOCaixa(c) ? 'caixa' : '', comAsCameras(c) ? 'câmera' : ''].filter(Boolean).join(', ')}, com as palavras da pessoa; vazio = tudo.`),
        ...(comOCaixa(c) ? { dia: texto('Para o caixa: o dia, AAAA-MM-DD; vazio = os que faltam olhar.'), hora: texto('Para o caixa: a hora que ela disse, HH:MM.') } : {}),
        loja,
      },
      additionalProperties: false,
    },
  }),
  campos: (c) => ({
    naConferencia: {
      type: 'object',
      description: `Para ${[comAsFotos(c) ? DAS_FOTOS.join(', ') : '', comOCaixa(c) ? 'caixa_explicar' : '', comAsCameras(c) ? 'camera_manutencao' : ''].filter(Boolean).join(', ')}: só o que a PESSOA disse nesta conversa; o que ela não disse fica vazio.`,
      properties: {
        ...(comAsFotos(c)
          ? { qualFoto: texto('Para as fotos: o prato ou a tarefa, com as palavras da pessoa.'), quando: umDe(QUANDO_MANDAR, 'Para foto_certa_mandar: agora, ou turno = antes do próximo turno; vazio = o Regem escolhe.') }
          : {}),
        ...(comOCaixa(c)
          ? {
              caixa: texto('Para caixa_explicar: o caixa, se ela disse.'),
              dia: texto('Para caixa_explicar: o dia do turno, AAAA-MM-DD, se ela disse.'),
              horas: { type: 'array', items: { type: 'string' }, description: 'Para caixa_explicar: as horas de que ela falou, HH:MM; vazio = tudo o que falta olhar naquele turno.' },
              motivo: umDe(MOTIVOS_DA_LINHA, 'O que houve: devolveu = o cliente devolveu; errado = foi lançado errado; desistiu = o cliente desistiu.'),
              oQueHouve: texto('O que ela contou, com as palavras dela e sem nome de ninguém da equipe; obrigatório em outro.'),
              falei: umDe(COMO_FICOU_A_CONVERSA, 'Só quando ela diz que falou com a equipe sobre o turno INTEIRO: explicado = ficou explicado; acompanha = quer acompanhar este caixa.'),
            }
          : {}),
        ...(comAsCameras(c) ? { qualCamera: texto('Para camera_manutencao: a câmera, com as palavras da pessoa.') } : {}),
      },
      additionalProperties: false,
    },
  }),
  naFoto: () => (padraoPorFotoDisponivel() ? 'Regra da casa: a foto não diz se a comida está boa para servir. Quem diz é a etiqueta de validade e o termômetro. Não opine sobre cor, ponto ou aparência.' : null),
  acoes,
  avisos,
};
