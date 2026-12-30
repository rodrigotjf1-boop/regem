import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { IDEIA_SEM_PRESSA, PORQUE_NAO_PODE } from '../../common/texto-que-promete-pressa';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import {
  contaDasAcoes, faixaDaLoja, itensDaLoja, nomeacaoAte, ordemDasAcoes, pausaDaCamara, porQueRever, programaAte, proximaNomeacao, quandoCresce, resumoDasAcoes, situacaoDaAcao,
  subDaAcao, treinoDaPrevencaoAte, type ChaveDoItem, type ItemDaLoja, type PorqueRever,
} from './contas-da-loja';
import { comMaiuscula, diaBr, diaComSemana, horaNaTela, noDia, nomes, ONDE_FICA, plural, quandoFoi, type Faixa } from './frases-da-saude';
import type { LojaLida, OndeEsta, TextoSegurado } from './loja.leitura';
import { diasQueValem, type DadoDaGaveta, type Selo } from './pessoa-na-tela';
import { ANTES_NA_LOJA, FONTES, LOJA, PALAVRAS_DO_TREINO, SAUDE_MENTAL_DESDE, type ChaveDaFonte, type ComoConfirma, type Treino } from './regras-da-saude';

// UMA LOJA NA TELA: os itens, a gaveta de cada um, as ações, o que muda quando a equipe cresce e o que cada diálogo já abre escolhido. Sem
// banco. A tela só desenha o que vem daqui, e a prova são as gavetas do script do protótipo (`loja-pg.teste-spec.ts`).

export type FazerNaLoja =
  /** O programa: já foi revisto, o texto a quem fez, o papel em Vencimentos. */
  | 'revisto' | 'escrever' | 'abrir_papel' | 'abrir_aparelhos' | 'desfazer_programa'
  /** As ações. */
  | 'acao_nova' | 'acao_feita' | 'ver_foto' | 'desfazer_acao'
  /** As máquinas: o diálogo do treino, o mesmo da pessoa. O alvo é "moedor/<pessoa>". */
  | 'treino'
  /** A pessoa da prevenção. */
  | 'nomear' | 'treino_prevencao' | 'pedir_nomeacao' | 'abrir_documento' | 'desfazer_nomeacao'
  /** O texto que promete pressa. O alvo é o id dele; `abrir_texto` leva ao lugar onde se escreve. */
  | 'abrir_texto' | 'liberar_texto' | 'desistir_texto'
  /** A câmara fria: o alvo de "sairam" é a contagem. */
  | 'entraram' | 'sairam'
  /** A saída livre, o mural (o alvo de "lembrar" é o aviso) e a vistoria. */
  | 'ver_foto_da_saida' | 'pedir_foto' | 'criar_item' | 'parar_item' | 'publicar' | 'lembrar' | 'vistoria';
export interface BotaoDaLoja {
  fazer: FazerNaLoja;
  rotulo: string;
  alvo: string | null;
  destaque: boolean;
}
export interface LinhaDaLoja {
  chave: string;
  titulo: string;
  texto: string;
  selo: Selo | null;
  botoes: BotaoDaLoja[];
}
export interface ParteDaGaveta {
  titulo: string;
  /** O que alguém escreveu, entre aspas, com a linha pequena de onde veio. */
  frase: { texto: string; sub: string } | null;
  dados: DadoDaGaveta[];
  linhas: LinhaDaLoja[];
  /** Uma lista de coisas, sem botão. */
  pontos: string[];
  dica: string | null;
  fonte: { nome: string; url: string; lidaEm: string } | null;
}
export interface GavetaDoItem {
  topo: Faixa;
  partes: ParteDaGaveta[];
  pe: BotaoDaLoja[];
}
export interface ItemNaTela extends ItemDaLoja {
  gaveta: GavetaDoItem;
}

export interface DialogosDaLoja {
  /**
   * A equipe da loja, em ordem de nome, para quem abre um diálogo que pede uma pessoa. `anota`: quem pede pode anotar nela. `de`: o primeiro
   * dia que um treino dela aceita (o último é hoje).
   */
  pessoas: Array<{ id: string; nome: string; versao: string; anota: boolean; de: string }>;
  /** Como a pessoa confirma o treino: no celular dela, ou com a foto do papel assinado. */
  confirma: ComoConfirma;
  revisto: { de: string; ate: string; pedeArquivo: boolean };
  escrever: { titulo: string; texto: string } | null;
  acao: { de: string; ate: string };
  acaoFeita: { de: string; ate: string };
  nomear: { atual: string | null; de: string; ate: string; frase: string } | null;
  treinoPrevencao: { de: string; ate: string } | null;
  texto: { ideia: string };
}
export interface LojaNaTela {
  hoje: string;
  presidente: boolean;
  podeGravar: boolean;
  loja: { id: string; nome: string };
  /** Para escolher outra: só quando quem pede vê mais de uma. */
  lojas: Array<{ id: string; nome: string }>;
  faixa: Faixa;
  itens: ItemNaTela[];
  acoes: { conta: string; linhas: LinhaDaLoja[]; nova: BotaoDaLoja | null };
  cresce: { texto: string; linhas: LinhaDaLoja[]; dica: string; fonte: ParteDaGaveta['fonte'] };
  dialogos: DialogosDaLoja | null;
  versao: string;
}

// ─── As peças ────────────────────────────────────────────────────────────────

const botao = (fazer: FazerNaLoja, rotulo: string, alvo: string | null = null, destaque = false): BotaoDaLoja => ({ fazer, rotulo, alvo, destaque });
const dado = (rotulo: string, valor: string, sub: string | null = null): DadoDaGaveta => ({ rotulo, valor, sub });
const linha = (chave: string, titulo: string, texto: string, selo: Selo | null = null, botoes: BotaoDaLoja[] = []): LinhaDaLoja => ({ chave, titulo, texto, selo, botoes });
const fonte = (f: ChaveDaFonte): ParteDaGaveta['fonte'] => ({ nome: FONTES[f].nome, url: FONTES[f].url, lidaEm: FONTES[f].lidaEm });
const parte = (titulo: string, x: Partial<Omit<ParteDaGaveta, 'titulo'>>): ParteDaGaveta => ({ titulo, frase: null, dados: [], linhas: [], pontos: [], dica: null, fonte: null, ...x });

/** Onde cada texto de promoção se escreve, no menu. Quem confere contra o menu de verdade é o check da tela (V65). */
export const ONDE_SE_ESCREVE: Record<OndeEsta, { texto: string; rota: string }> = {
  campanha: { texto: 'Delivery › Marketing', rota: '/marketing' },
  cupom: { texto: 'Delivery › Marketing', rota: '/marketing' },
  banner: { texto: 'Delivery › Configurações', rota: '/delivery/configuracoes' },
  cardapio: { texto: 'Delivery › Configurações', rota: '/delivery/configuracoes' },
};

/** O texto que vai ao mural: siga a campanha do posto, e os dias do exame preventivo, que não são descontados. */
export const AVISO_DA_VACINA = {
  titulo: 'Vacina e exame preventivo',
  corpo:
    `A empresa avisa: siga as campanhas de vacinação do posto de saúde. Você pode faltar até ${LOJA.diasDoPreventivo} dias por ano para o exame preventivo, sem desconto. Traga o comprovante.`,
} as const;
/** O que a norma pede de vestiário e lugar para comer. */
export const DO_VESTIARIO = [
  'Vestiário com armário que tranca, se a equipe troca de uniforme na loja', 'Lugar limpo para comer, com mesa e assento', 'Água potável',
] as const;

/** O que a pessoa da prevenção faz: é o que ela lê antes de confirmar, e o que vai no papel. */
export const O_QUE_ELA_FAZ: readonly string[] = [
  'Olha a loja com atenção ao que pode machucar alguém: piso, fio, lâmina, óleo quente, saída fechada.', 'Avisa a gerência, e ajuda a cobrar o que ficou de ser arrumado.',
  `Faz um curso de ${LOJA.horasDaPrevencao} horas, no horário de trabalho, que vale por ${LOJA.mesesDoTreinoDaPrevencao / 12} anos.`,
  'Não responde sozinha pela segurança da loja: isso continua com a empresa.',
];
/** "Loja Centro nomeia esta pessoa para ajudar na prevenção de acidentes, de 02/03/2027 a 01/03/2028." */
export const fraseDaNomeacao = (loja: string, de: string, ate: string): string => `${loja} nomeia esta pessoa para ajudar na prevenção de acidentes, de ${diaBr(de)} a ${diaBr(ate)}.`;

/** O recado a quem fez o programa, com o que mudou desde ele. Quem confere e manda é a pessoa. */
export function textoAQuemFez(loja: string, feitoEm: string, porque: readonly PorqueRever[], hoje: string): string {
  const pontos = porque.map((x) =>
    x.tipo === 'mudou' ? `- ${comMaiuscula(x.texto)}, ${noDia(x.dia, hoje)}`
      : x.tipo === 'saude_mental' ? `- Falta a parte da saúde mental, que entrou em ${diaBr(SAUDE_MENTAL_DESDE)}`
        : `- O prazo de ${LOJA.mesesDoPrograma / 12} anos ${x.ate < hoje ? 'passou' : 'termina'} em ${diaBr(x.ate)}`);
  return `Olá. Aqui é da ${loja}.\n\nO programa de riscos é de ${diaBr(feitoEm)} e precisa ser revisto:\n${pontos.join('\n')}\n\nQuando você pode vir olhar a cozinha?`;
}

// ─── A gaveta de cada item ───────────────────────────────────────────────────

interface Contexto {
  l: LojaLida;
  /** Falso para quem só lê. */
  grava: boolean;
  presidente: boolean;
}

function doPrograma({ l, grava }: Contexto): Omit<GavetaDoItem, 'topo'> {
  const { hoje } = l.loja;
  const p = l.programa;
  if (!p)
    return {
      partes: [
        parte('O que é', {
          dica: 'A lista dos riscos da loja e o que fazer com cada um. Quem faz é um técnico de segurança do trabalho, e não o Regem. Se você já tem o papel, anote o dia em que ele foi feito.',
          fonte: fonte('programa'),
        }),
      ],
      pe: grava ? [botao('revisto', 'Anotar o programa', null, true)] : [],
    };
  const porque = porQueRever(p, l.conta.mudou, hoje);
  const aparelhos = l.conta.mudou.some((m) => m.tipo === 'aparelho');
  const partes = [
    ...(porque.length
      ? [parte('Por que rever', {
          linhas: porque.map((x, i) =>
            x.tipo === 'mudou' ? linha(`rever:${i}`, comMaiuscula(x.texto), comMaiuscula(diaComSemana(x.dia, hoje)))
              : x.tipo === 'saude_mental'
                ? linha(`rever:${i}`, 'Falta a parte da saúde mental', p.feitoEm < SAUDE_MENTAL_DESDE ? `Entrou na norma em ${diaBr(SAUDE_MENTAL_DESDE)}, depois deste programa` : `Está na norma desde ${diaBr(SAUDE_MENTAL_DESDE)}`)
                : linha(`rever:${i}`, x.ate < hoje ? 'O prazo passou' : 'O prazo está chegando', `${x.ate < hoje ? 'Valeu' : 'Vale'} até ${diaBr(x.ate)}`)),
          dica: aparelhos ? 'O aparelho já estava na loja antes do programa? Anote o dia da compra em Manutenção › Aparelhos, e ele sai daqui.' : null,
          fonte: fonte('programa'),
        })]
      : []),
    parte('O programa', {
      dados: [
        dado('Feito em', diaBr(p.feitoEm)), dado('Vale até', diaBr(programaAte(p)), `${LOJA.mesesDoPrograma / 12} anos, se nada mudar`),
        dado('A parte da saúde mental', p.saudeMental === null ? 'Ninguém disse' : p.saudeMental ? 'Está nele' : 'Não está'),
        dado('O papel', p.papel ? 'Está em Vencimentos' : 'Não está guardado', p.papel && !p.papel.temArquivo ? 'Sem o arquivo' : null), dado('Ações', resumoDasAcoes(l.acoes, hoje)),
      ],
    }),
  ];
  return {
    partes,
    pe: [
      ...(grava && porque.length ? [botao('escrever', 'Escrever a quem fez', null, true)] : []),
      ...(grava ? [botao('revisto', 'Já foi revisto')] : []),
      ...(p.papel ? [botao('abrir_papel', 'Abrir o papel', p.papel.id)] : []),
      ...(aparelhos ? [botao('abrir_aparelhos', 'Ver os aparelhos')] : []),
      ...(grava ? [botao('desfazer_programa', 'Anotei errado', p.id)] : []),
    ],
  };
}

function daMaquina({ l, grava }: Contexto, item: ItemDaLoja, maquina: Treino): Omit<GavetaDoItem, 'topo'> {
  const { hoje } = l.loja;
  const m = l.conta.maquinas.find((x) => x.maquina === maquina)!;
  const { comArtigo, de } = PALAVRAS_DO_TREINO[maquina];
  const linhas = [
    ...m.usaram.map((x) => linha(`usou:${x.id}`, x.nome, `Usou ${quandoFoi(x.dia, hoje)}`, { tom: 'crit', texto: 'Sem treino' }, grava ? [botao('treino', 'Registrar o treino', `${maquina}/${x.id}`, true)] : [])),
    ...m.treinados.map((x) => {
      const passou = x.ate !== null && x.ate < hoje;
      return linha(`treino:${x.id}`, x.nome, `Treino em ${diaBr(x.dia)}${x.ate ? `. Refazer até ${diaBr(x.ate)}` : ''}`, passou ? { tom: 'warn', texto: 'Venceu' } : { tom: 'ok', texto: 'Pode' });
    }),
  ];
  const daTarefa = l.equipe.ajustes.maquinaSoTreinado ? ` A tarefa ${de} não cai para quem não tem.` : '';
  return {
    partes: [
      parte('Quem pode usar', {
        linhas, dica: `${linhas.length ? '' : `Ninguém da loja tem o treino para usar ${comArtigo}. `}O treino é antes de usar e fica registrado.${daTarefa}`, fonte: fonte('maquinas'),
      }),
    ],
    pe: grava ? [botao('treino', 'Registrar o treino', `${maquina}/${m.usaram[0]?.id ?? ''}`, item.tom !== 'ok')] : [],
  };
}

function daNomeacao({ l, grava }: Contexto, item: ItemDaLoja): Omit<GavetaDoItem, 'topo'> {
  const { hoje } = l.loja;
  if (l.conta.pessoas >= LOJA.pessoasDaComissao)
    return {
      partes: [
        parte('O que muda', {
          dica: `Com ${LOJA.pessoasDaComissao} pessoas ou mais no endereço, a pessoa nomeada dá lugar a uma comissão, eleita pela equipe. A eleição tem prazos e papéis próprios: combine com o contador ou com quem cuida da segurança do trabalho.`,
          fonte: fonte('comissao'),
        }),
      ],
      pe: [],
    };
  const n = l.nomeacao;
  const oQueE = 'Ajuda a loja a prevenir. A nomeação é por escrito, todo ano.';
  if (!n)
    return {
      partes: [
        parte('Quem é', {
          dica: `${l.nomeadaSaiu ? `${l.nomeadaSaiu} era a pessoa nomeada, e não está mais nesta loja. ` : ''}${oQueE} Pode ser qualquer pessoa da equipe.`, fonte: fonte('nomeacao'),
        }),
      ],
      pe: grava && l.pessoas.length ? [botao('nomear', 'Nomear', null, true)] : [],
    };
  const ate = nomeacaoAte(n);
  const treinoAte = treinoDaPrevencaoAte(n);
  const confirmou = n.confirmadaEm ? `Confirmou ${n.confirmadaComo === 'papel' ? 'no papel, ' : ''}em ${diaBr(dataNoFusoDaLoja(n.confirmadaEm, l.fuso))}` : 'Ainda não confirmou que leu';
  const renova = item.tom !== 'ok' && ate <= somarDias(hoje, ANTES_NA_LOJA.nomeacao);
  return {
    partes: [
      parte('Quem é', {
        dados: [
          dado('Pessoa', n.nome, n.funcao || null), dado('Nomeação de', diaBr(n.de), confirmou), dado('Renovar até', comMaiuscula(diaComSemana(ate, hoje))),
          dado(`Treino de ${LOJA.horasDaPrevencao} horas`, treinoAte ? `${treinoAte < hoje ? 'Valeu' : 'Vale'} até ${diaBr(treinoAte)}` : 'Falta anotar',
            `O curso feito há menos de ${LOJA.mesesDoTreinoDaPrevencao / 12} anos ainda vale`),
        ],
        dica: oQueE, fonte: fonte('nomeacao'),
      }),
    ],
    pe: [
      ...(grava ? [botao('nomear', 'Renovar a nomeação', null, renova)] : []),
      ...(grava && !n.confirmadaEm ? [botao('pedir_nomeacao', 'Pedir a confirmação', n.colaboradorId, !renova)] : []),
      ...(grava ? [botao('treino_prevencao', `Anotar o treino de ${LOJA.horasDaPrevencao} horas`, n.id, !renova && !!n.confirmadaEm && (!treinoAte || treinoAte < hoje))] : []),
      ...(n.documentoId ? [botao('abrir_documento', 'Abrir o papel', n.documentoId)] : []),
      ...(grava ? [botao('desfazer_nomeacao', 'Nomeei errado', n.id)] : []),
    ],
  };
}

const ondeEsta = (x: Pick<TextoSegurado, 'nome' | 'dia'>, hoje: string): string => `${x.nome}, ${quandoFoi(x.dia, hoje)}`;
function daMoto({ l, grava, presidente }: Contexto): Omit<GavetaDoItem, 'topo'> {
  const { hoje } = l.loja;
  const partes: ParteDaGaveta[] = l.textos.map((x) =>
    parte('O texto que segurei', {
      frase: { texto: x.trecho, sub: ondeEsta(x, hoje) },
      linhas: [
        linha(`texto:${x.id}`, x.por ? `Escrito por ${x.por}` : 'Ainda não foi ao ar', 'Troque o texto no lugar em que ele foi escrito. Eu leio de novo antes de publicar.', null, [
          botao('abrir_texto', `Abrir ${ONDE_SE_ESCREVE[x.onde].texto}`, ONDE_SE_ESCREVE[x.onde].rota, true),
          ...(grava ? [botao('desistir_texto', 'Não vai mais ao ar', x.id)] : []),
          ...(presidente ? [botao('liberar_texto', 'Publicar assim mesmo', x.id)] : []),
        ]),
      ],
      dica: PORQUE_NAO_PODE[x.motivo], fonte: fonte('pressa'),
    }));
  if (l.noAr.length)
    partes.push(parte('O que já está no ar', {
      linhas: l.noAr.map((x) => linha(`no-ar:${x.onde}:${x.id}`, x.nome, `"${x.trecho}"`, null, [botao('abrir_texto', `Abrir ${ONDE_SE_ESCREVE[x.onde].texto}`, ONDE_SE_ESCREVE[x.onde].rota)])),
      dica: `${PORQUE_NAO_PODE[l.noAr[0].motivo]} Eu só aviso: não tiro nada do ar.`, fonte: fonte('pressa'),
    }));
  if (l.temMoto)
    partes.push(parte('O registro do entregador', {
      dados: [
        dado(`Adicional de ${LOJA.adicionalDaMoto}%`, 'Entra na folha', 'Quem calcula é o contador'),
        dado('Laudo', l.laudo ? `Está em Vencimentos${l.laudo.venceEm ? `, até ${diaBr(l.laudo.venceEm)}` : ''}` : 'Não está em Vencimentos', l.laudo ? null : 'Guarde como "Laudo do entregador de moto"'),
        dado('Se a atividade mudar', 'O laudo é refeito'),
      ],
      fonte: fonte('moto'),
    }));
  return { partes, pe: [] };
}

function doFrio({ l, grava }: Contexto): Omit<GavetaDoItem, 'topo'> {
  const { hoje } = l.loja;
  const hora = (ms: number): string => horaNaTela(new Date(ms), l.fuso);
  const contagens = l.camara.map((c) => ({ ...c, pausa: pausaDaCamara(c.entrouEm.getTime()) }));
  const dentro = contagens.filter((c) => !c.saiuEm && c.pausa.ate > l.agora);
  const [c] = contagens;
  const { pausa } = c ?? {};
  const comoLembra = l.conta.frio!.lembra
    ? 'A tela da cozinha lembra a pausa na hora.'
    : l.equipe.ajustes.lembrarPausa ? 'Nenhuma tela da cozinha está ligada nesta loja: a pausa só aparece aqui.' : `O lembrete na tela da cozinha está desligado em ${ONDE_FICA.ajustes.texto}.`;
  if (dentro.length)
    return {
      partes: [
        parte('Na câmara agora', {
          linhas: dentro.map((x) =>
            linha(
              `camara:${x.id}`, nomes(x.quem.map((y) => y.nome)), `${x.quem.length > 1 ? 'Entraram' : 'Entrou'} às ${hora(x.entrouEm.getTime())}. Pausa das ${hora(x.pausa.de)} às ${hora(x.pausa.ate)}`,
              x.pausa.de <= l.agora ? { tom: 'warn', texto: 'Hora da pausa' } : null, grava ? [botao('sairam', x.quem.length > 1 ? 'Já saíram' : 'Já saiu', x.id, true)] : [],
            )),
          dica: `Com 1 hora e 40 lá dentro, são 20 minutos fora. Conta como trabalho. ${comoLembra}`, fonte: fonte('camaraFria'),
        }),
      ],
      pe: grava ? [botao('entraram', 'Entrou mais alguém')] : [],
    };
  return {
    partes: [
      parte('A última contagem', {
        dados: c && pausa
          ? [
              dado('Quem', nomes(c.quem.map((x) => x.nome))), dado(c.quem.length > 1 ? 'Entraram às' : 'Entrou às', hora(c.entrouEm.getTime()), comMaiuscula(quandoFoi(dataNoFusoDaLoja(c.entrouEm, l.fuso), hoje))),
              c.saiuEm && c.saiuEm.getTime() < pausa.de
                ? dado(c.quem.length > 1 ? 'Saíram às' : 'Saiu às', hora(c.saiuEm.getTime()), 'Antes de 1 hora e 40')
                : dado('Pausa', `Das ${hora(pausa.de)} às ${hora(pausa.ate)}`, 'Depois de 1 hora e 40. Conta como trabalho'),
            ]
          : [],
        dica: `${c ? '' : 'Ninguém anotou uma entrada ainda. '}${comoLembra}`, fonte: fonte('camaraFria'),
      }),
    ],
    pe: grava ? [botao('entraram', 'Entraram na câmara', null, true)] : [],
  };
}

function daSaida({ l, grava }: Contexto, item: ItemDaLoja): Omit<GavetaDoItem, 'topo'> {
  const { hoje } = l.loja;
  const { temItem } = l.conta.saida;
  const s = l.saida;
  return {
    partes: [
      parte('A última foto', {
        dados: s ? [dado('Quando', `${comMaiuscula(quandoFoi(s.dia, hoje))}, às ${s.hora}`), dado('Quem', s.quem ?? 'Alguém que saiu')] : [],
        dica: [
          s ? '' : 'Nenhuma foto nos últimos 30 dias.',
          l.saidaTodoDia ? 'Peço a foto em Tarefas todo dia, na abertura.' : temItem ? 'A foto vem da lista de abertura e das tarefas da loja.' : 'Nada na lista de abertura pede esta foto. Posso criar a tarefa, com foto, todo dia na abertura.',
          l.saidaPedida ? 'A foto de hoje já está na lista de tarefas.' : '', 'Durante o trabalho, a saída nunca fica trancada.',
        ].filter(Boolean).join(' '),
        fonte: fonte('saidaLivre'),
      }),
    ],
    pe: [
      ...(grava && !l.saidaPedida ? [botao('pedir_foto', 'Pedir a foto de hoje', null, item.tom === 'warn' && temItem)] : []),
      ...(grava && !temItem ? [botao('criar_item', 'Pedir todo dia', null, true)] : []),
      ...(s ? [botao('ver_foto_da_saida', 'Ver a foto', s.foto)] : []),
      ...(grava && l.saidaTodoDia ? [botao('parar_item', 'Parar de pedir todo dia')] : []),
    ],
  };
}

function doMural({ l, grava }: Contexto): Omit<GavetaDoItem, 'topo'> {
  const { mural } = l;
  const faltam = mural ? l.conta.pessoas - mural.leram.length : 0;
  return {
    partes: [
      parte('O aviso', {
        frase: { texto: AVISO_DA_VACINA.corpo, sub: 'Texto escrito a partir da lei' },
        dados: mural
          ? [
              dado('Publicado em', diaBr(mural.dia)), dado('Leram', `${mural.leram.length} de ${l.conta.pessoas}`),
              ...(mural.lembradoEm ? [dado('Lembrei quem não leu em', diaBr(dataNoFusoDaLoja(mural.lembradoEm, l.fuso)))] : []),
            ]
          : [],
        dica: `${mural ? '' : 'Ainda não foi ao mural desta loja. '}O Regem nunca pergunta se a pessoa tomou a vacina ou fez o exame.`, fonte: fonte('vacina'),
      }),
    ],
    pe: !grava
      ? []
      : mural
        ? [...(faltam > 0 ? [botao('lembrar', 'Lembrar quem não leu', mural.id, true)] : []), botao('publicar', 'Publicar de novo')]
        : [botao('publicar', 'Publicar no mural', null, true)],
  };
}

const doBanheiro = ({ l, grava }: Contexto): Omit<GavetaDoItem, 'topo'> => ({
  partes: [
    parte('O que a norma pede', {
      pontos: DO_VESTIARIO.map((x) => `${x}.`), dica: l.naVistoria ? 'Os três itens já estão na lista de tarefas deste mês.' : 'Os três itens entram na lista de tarefas, para alguém conferir na vistoria.',
      fonte: fonte('vestiario'),
    }),
  ],
  pe: grava && !l.naVistoria ? [botao('vistoria', 'Pôr na vistoria')] : [],
});

function gavetaDoItem(c: Contexto, item: ItemDaLoja): GavetaDoItem {
  const chave: ChaveDoItem = item.chave;
  const corpo = chave === 'programa' ? doPrograma(c)
    : chave === 'nomeacao' ? daNomeacao(c, item)
      : chave === 'moto' ? daMoto(c)
        : chave === 'frio' ? doFrio(c)
          : chave === 'saida' ? daSaida(c, item)
            : chave === 'mural' ? doMural(c)
              : chave === 'banheiro' ? doBanheiro(c)
                : daMaquina(c, item, chave.slice('maquina:'.length) as Treino);
  return { topo: { tom: item.tom, titulo: item.selo, texto: `${item.sub}.` }, ...corpo };
}

// ─── As ações, o tamanho da equipe e os diálogos ─────────────────────────────

function linhasDasAcoes({ l, grava }: Contexto): LinhaDaLoja[] {
  const { hoje } = l.loja;
  return [...l.acoes].sort(ordemDasAcoes(hoje)).map((a) => {
    const situacao = situacaoDaAcao(a, hoje);
    return linha(
      `acao:${a.id}`, a.oQue, `${subDaAcao(a, hoje)}${a.acidenteId ? '. Veio de um acidente' : ''}`,
      situacao === 'feita' ? { tom: 'ok', texto: 'Feita' } : situacao === 'atrasada' ? { tom: 'crit', texto: 'Atrasada' } : null,
      [
        ...(grava && situacao !== 'feita' ? [botao('acao_feita', 'Já foi feita', a.id, situacao === 'atrasada')] : []),
        ...(a.fotoId ? [botao('ver_foto', 'Ver a foto', a.fotoId)] : []),
        ...(grava ? [botao('desfazer_acao', 'Tirar', a.id)] : []),
      ],
    );
  });
}

/** Até quando se marca uma ação para a frente. */
const MESES_DA_ACAO = 24;
/** Até onde se anota para trás o dia do programa e o do curso. */
const ANOS_PARA_TRAS = 10;

export function lojaNaTela(l: LojaLida, quem: { presidente: boolean; grava: boolean; mexeEm: (p: { id: string; nivel: string }) => boolean; lojas: Array<{ id: string; nome: string }> }): LojaNaTela {
  const { hoje } = l.loja;
  const c: Contexto = { l, grava: quem.grava, presidente: quem.presidente };
  const itens = itensDaLoja(l.conta);
  const nome = l.loja.nome;
  const porque = l.programa ? porQueRever(l.programa, l.conta.mudou, hoje) : [];
  const proxima = proximaNomeacao(l.nomeacao, hoje);
  const comissao = l.conta.pessoas >= LOJA.pessoasDaComissao;
  return {
    hoje, presidente: quem.presidente, podeGravar: quem.grava, loja: { id: l.loja.id!, nome }, lojas: quem.lojas, faixa: faixaDaLoja(itens),
    itens: itens.map((x) => ({ ...x, gaveta: gavetaDoItem(c, x) })),
    acoes: { conta: contaDasAcoes(l.acoes), linhas: linhasDasAcoes(c), nova: quem.grava ? botao('acao_nova', 'Anotar uma ação') : null },
    cresce: {
      texto: `${nome}: ${plural(l.conta.pessoas, 'pessoa', 'pessoas')}.`,
      linhas: quandoCresce(l.conta.pessoas).map((x) =>
        linha(`cresce:${x.pessoas}`, `Com ${x.pessoas} pessoas`, x.oQue,
          x.faltam ? { tom: x.perto ? 'warn' : 'neu', texto: x.faltam === 1 ? 'Falta 1' : `Faltam ${x.faltam}` } : { tom: 'warn', texto: 'Já vale' })),
      dica: `Conta por endereço. Aviso quando faltarem ${ANTES_NA_LOJA.pessoas}.`, fonte: fonte('banheiro'),
    },
    dialogos: quem.grava
      ? {
          pessoas: l.pessoas.map((x) => ({ id: x.p.id, nome: x.p.nome, versao: x.versao, anota: quem.mexeEm({ id: x.p.id, nivel: x.nivel }), de: diasQueValem(x).de })),
          confirma: l.equipe.ajustes.confirma,
          revisto: { de: somarMeses(hoje, -12 * ANOS_PARA_TRAS), ate: hoje, pedeArquivo: !!l.programa?.papel },
          escrever: l.programa && porque.length ? { titulo: 'A quem fez o programa de riscos', texto: textoAQuemFez(nome, l.programa.feitoEm, porque, hoje) } : null,
          acao: { de: hoje, ate: somarMeses(hoje, MESES_DA_ACAO) },
          acaoFeita: { de: somarMeses(hoje, -12), ate: hoje },
          nomear: comissao || !l.pessoas.length ? null : { atual: l.nomeacao?.colaboradorId ?? null, ...proxima, frase: fraseDaNomeacao(nome, proxima.de, proxima.ate) },
          treinoPrevencao: l.nomeacao ? { de: somarDias(somarMeses(hoje, -LOJA.mesesDoTreinoDaPrevencao), 1), ate: hoje } : null,
          texto: { ideia: IDEIA_SEM_PRESSA },
        }
      : null,
    versao: l.versao,
  };
}
