import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { mesesDeNovo, perguntoDeNovo } from '../dados-da-loja/cameras.regras';
import { casoNaLoja, faixaEmPedidos, faltamPassos, quandoADms } from '../dados-da-loja/caso.frases';
import { naHoraDaLoja, type CasoComConta } from '../dados-da-loja/caso-lido';
import { dataInteira, diaComSemana } from '../dados-da-loja/dados.frases';
import { faixaDaFolha, situacaoDaFolha } from '../dados-da-loja/folha.regras';
import { daLoja } from '../vencimentos/leitor/ao-guardar';
import { CHAVE_DOS_DADOS } from './mister-avisos-dados-da-loja';
import { diaDoAvisoDaLoja } from './mister-avisos-vencimentos';
import type { Situacao } from './mister-avisos.regras';

// OS AVISOS DAS CÂMERAS, DA FOLHA E DO QUE VAZOU (CD2 e CD3; protótipo `mockups/regem-dados-da-loja.html`). As regras puras: quem lê o banco é o
// `mister-avisos-dados-da-loja.leitura.ts`, e quem entrega é a volta dos avisos.
//
//  • `dados_caso`: alguém da loja abriu um caso. Vai na hora, de dia ou de noite, só ao presidente (quem marcou um horário de ficar quieto recebe logo
//    depois dele); e volta às 9h da manhã seguinte, do último dia seguro e do último dia. Depois de avisar, lembra de dizer à ANPD que as pessoas
//    receberam e de completar o que faltou.
//  • `dados_cameras`: passaram os meses que a empresa escolheu. Vai ao gerente da loja; se ele não cuida das câmeras, ao presidente.
//  • `dados_folha`: está na hora de conferir a folha do que a loja guarda. Só ao presidente.
//
// SÃO AVISOS COMUNS: a pessoa desliga e cala. O protótipo põe o cadeado em "Avisar você na hora"; para virar obrigatório falta o sim do dono, e aí basta
// pôr 'dados_caso' em `AVISOS_OBRIGATORIOS` (`mister-travas.ts`): os Ajustes passam a dizer "Sempre avisa" sozinhos.
//
// Nenhum diz o nome de quem usava o aparelho, nem o que alguém escreveu no caso. O texto é sempre o daqui, nunca escrito pela IA.

/** A chave do aviso de um caso: a tela da loja procura por ela para saber se o presidente já recebeu. */
export const chaveDoCaso = (casoId: string, oQue: 'avisar' | 'declarar' | 'completar'): string => `${CHAVE_DOS_DADOS}caso:${casoId}:${oQue}`;

const abra = (parte: string): string => `Abra em Configurações › Dados e câmeras › ${parte}.`;
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);

// ── o caso ────────────────────────────────────────────────────────────────────
export interface CasoParaAvisar {
  c: CasoComConta;
  /** Quantos passos ainda faltam na loja. */
  faltam: number;
  /** Ainda falta avisar a DMS (o dado que veio do iFood tem 24 horas). */
  faltaADms: boolean;
  /** O nível de quem abriu o caso. */
  abriuNivel: string | null;
}

/** Quantos dias antes do último o aviso volta: dizer à ANPD que receberam, e completar o que ficou sem resposta. */
const DIAS_ANTES = { declarar: 2, completar: 5 } as const;

const situacao = (c: CasoComConta, oQue: 'avisar' | 'declarar' | 'completar', marco: string, prazo: string, titulo: string, detalhe: string): Situacao => ({
  tenantId: c.tenantId, unidadeId: c.lojaId, tipo: 'dados_caso', chave: chaveDoCaso(c.id, oQue), titulo: `${casoNaLoja(c)}: ${titulo}`, detalhe: `${detalhe}\n\n${abra('Vazou')}`,
  dados: { marco, casoId: c.id, prazo, ultimoDia: oQue === 'avisar' ? c.prazos.ultimo : prazo, soPresidente: true },
});

/** Decidir se avisa, e avisar: aberto desde que o caso nasce até as pessoas e a ANPD serem avisadas, ou até o presidente decidir que não. */
function daDecisao({ c, faltam, faltaADms, abriuNivel }: CasoParaAvisar, dia: string, agora: Date): Situacao | null {
  const { seguro, ultimo, dmsAte } = c.prazos;
  const marco = dia >= ultimo ? 'ultimo_dia' : dia >= seguro ? 'dia_seguro' : dia > naHoraDaLoja(c, c.criadoEm).dia ? 'manha' : 'abriu';
  // Foi o presidente que abriu: ele já sabe, e o primeiro aviso é o da manhã seguinte.
  if (marco === 'abriu' && abriuNivel === 'presidente') return null;
  const faixa = faixaEmPedidos(c, '');
  if (!faixa) return null;
  const passos = faltam ? `${faltamPassos(faltam)} na loja.` : `${faltamPassos(0)}.`;
  const dms = !faltaADms ? '' : dmsAte > agora ? ` Avise também a DMS, até ${quandoADms(c)}.` : ' Falta avisar a DMS: avise agora.';
  const naTela = c.situacao === 'decidir' ? 'As perguntas da lei e os rascunhos estão na tela. Quem decide é você.' : 'Os rascunhos estão na tela.';
  return situacao(c, 'avisar', marco, seguro >= c.hoje ? seguro : ultimo, minuscula(faixa.titulo), `${faixa.texto} ${passos}${dms}\n\n${naTela}`);
}

/** Depois de avisar: a ANPD pede a declaração de que as pessoas receberam, e o que ficou sem resposta ainda se completa. */
function daAnpd(c: CasoComConta, dia: string): Situacao[] {
  const { declararAte, completarAte } = c.prazos;
  const l: Situacao[] = [];
  if (!c.declarouDia && dia >= somarDias(declararAte, -DIAS_ANTES.declarar)) {
    const quando = diaComSemana(declararAte, c.hoje);
    l.push(
      situacao(
        c, 'declarar', dia >= declararAte ? 'ultimo_dia' : 'dia_seguro', declararAte,
        declararAte < c.hoje ? 'falta dizer à ANPD que as pessoas receberam' : `diga à ANPD que as pessoas receberam, até ${quando}`,
        `Ela pede uma declaração, com os meios usados para avisar. ${declararAte < c.hoje ? 'O último dia foi' : 'O último dia é'} ${quando}. Depois, marque na tela.`,
      ),
    );
  }
  if (!c.completouDia && completarAte && completarAte >= c.hoje && dia >= somarDias(completarAte, -DIAS_ANTES.completar)) {
    l.push(
      situacao(
        c, 'completar', 'dia_seguro', completarAte, `se algo ficou sem resposta, complete na ANPD até ${diaComSemana(completarAte, c.hoje)}`,
        'Se já está completo, é só marcar na tela.',
      ),
    );
  }
  return l;
}

/** Os avisos deste caso neste instante. O guardado não tem nenhum. */
export function situacoesDoCaso(x: CasoParaAvisar, agora: Date): Situacao[] {
  const dia = diaDoAvisoDaLoja(agora, x.c.fuso);
  if (x.c.situacao === 'decidir' || x.c.situacao === 'avisar') return [daDecisao(x, dia, agora)].filter((s): s is Situacao => !!s);
  return x.c.situacao === 'completar' ? daAnpd(x.c, dia) : [];
}

// ── as câmeras e a folha ──────────────────────────────────────────────────────
export interface CamerasParaAvisar {
  tenantId: string;
  unidadeId: string;
  loja: string;
  fuso: string | null;
  /** O dia em que alguém conferiu pela última vez. A loja que nunca respondeu não recebe aviso. */
  conferidaEm: string;
  meses: number;
  /** O gerente cuida das câmeras da loja dele? */
  gerente: boolean;
}
/** A pergunta de tantos em tantos meses, a partir das 9h da loja. Uma vez por conferência. */
export function situacaoDasCamerasDaLoja(l: CamerasParaAvisar, agora: Date): Situacao | null {
  if (perguntoDeNovo(l.conferidaEm, mesesDeNovo(l.meses)) > diaDoAvisoDaLoja(agora, l.fuso)) return null;
  return {
    tenantId: l.tenantId, unidadeId: l.unidadeId, tipo: 'dados_cameras', chave: `${CHAVE_DOS_DADOS}cameras:${l.unidadeId}:${l.conferidaEm}`,
    titulo: `Confira as câmeras ${daLoja(l.loja)}`,
    detalhe: `Ainda são estas? A última vez que alguém conferiu foi em ${dataInteira(l.conferidaEm)}. Veja os lugares, a placa, quem vê e por quantos dias o gravador guarda.\n\n${abra('Câmeras')}`,
    dados: { marco: 'de_novo', ...(l.gerente ? {} : { soPresidente: true }) },
  };
}

/** A folha, uma vez por ano: o aviso sai junto com o lembrete da tela, quinze dias antes. */
export function situacaoDaFolhaDaEmpresa(f: { tenantId: string; conferidaDia: string }, agora: Date): Situacao | null {
  if (situacaoDaFolha(f.conferidaDia, diaDoAvisoDaLoja(agora, null)) !== 'conferir') return null;
  const faixa = faixaDaFolha(f.conferidaDia, dataNoFusoDaLoja(agora, null));
  return {
    tenantId: f.tenantId, unidadeId: null, tipo: 'dados_folha', chave: `${CHAVE_DOS_DADOS}folha:${f.conferidaDia}`, titulo: `A folha do que a loja guarda: ${minuscula(faixa.titulo)}`,
    detalhe: `${faixa.texto} É uma vez por ano: o que a loja guarda, quem vê e até quando.\n\n${abra('O que a loja guarda')}`, dados: { marco: 'conferir', soPresidente: true },
  };
}
