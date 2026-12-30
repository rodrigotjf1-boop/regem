import { horaNoFuso } from '../../common/data';
import { junta, maiuscula, NO, O, type Aplicativo } from './achado';
import { estaVivo, type AchadoLido } from './achados-guardados';
import type { EnvioLido } from './fatos-da-loja';
import type { Andamento } from './linha-do-achado';
import { chaveDoEnvio, DO_CARDAPIO, type AppDeEntrega } from './perceber';

// O QUE FOI PEDIDO E AINDA NÃO TEM RESPOSTA: "feito" só com a resposta do aplicativo. As idades vêm do relógio do banco, que é quem carimba o
// pedido e o envio (V144). Funções puras.

const MIN = 60_000;
/** Pedida a abertura, o aplicativo leva alguns segundos para mostrar a loja aberta. Depois disto, a tela diz que não abriu. */
export const ESPERA_DE_ABRIR_MS = 2 * MIN;
/** A TV lê o Regem quando é avisada, e de tempos em tempos. */
export const ESPERA_DA_TV_MS = 5 * MIN;
/** Depois disto, o pedido antigo não diz mais nada: vale o que se leu. */
const PEDIDO_VALE_MS = 30 * MIN;
const RECUSA_VALE_MS = 24 * 60 * MIN;

const DO: Readonly<Record<Aplicativo, string>> = { ifood: 'do iFood', '99food': 'da 99', gogem: 'do totem', regemboard: 'da TV' };
export type Envios = ReadonlyMap<string, EnvioLido>;
type Pedido = Pick<AchadoLido, 'aplicativo' | 'assunto' | 'produtoId' | 'situacao' | 'acao' | 'acaoHaMs'>;

export const doDelivery = (a: Aplicativo): a is AppDeEntrega => a === 'ifood' || a === '99food';
/** O último envio que arruma este achado, se houver. */
export function envioDo(a: Pick<AchadoLido, 'aplicativo' | 'assunto' | 'produtoId'>, envios: Envios): EnvioLido | null {
  const oQue = DO_CARDAPIO[a.assunto];
  return (oQue && a.produtoId && doDelivery(a.aplicativo) && envios.get(chaveDoEnvio(a.aplicativo, a.produtoId, oQue))) || null;
}

/** `semValores`: quem olha não vê valor em reais, e a frase do aplicativo sobre um preço pode trazer um. */
export function andamentoDoAchado(a: Pedido, envios: Envios, semValores = false): Andamento | null {
  if (a.situacao !== 'aberto') return null;
  const [app, ha] = [a.aplicativo, a.acao && a.acaoHaMs !== null && a.acaoHaMs < PEDIDO_VALE_MS ? a.acaoHaMs : null];
  if (a.acao === 'abrir' && ha !== null)
    return ha < ESPERA_DE_ABRIR_MS
      ? { como: 'indo', frase: `Pedi para abrir. Esperando a resposta ${DO[app]}.` }
      : { como: 'nao_deu', frase: `${maiuscula(O[app])} ainda mostra a loja fechada. ${app === 'ifood' ? 'Confira se o programa do iFood está aberto no computador da loja.' : 'Confira no aplicativo da 99.'}` };
  if (app === 'regemboard')
    return ha === null ? null : ha < ESPERA_DA_TV_MS ? { como: 'indo', frase: 'Avisei a TV. Esperando ela ler o Regem.' } : { como: 'nao_deu', frase: 'A TV não leu o Regem. Confira se ela está ligada e com internet.' };
  const e = envioDo(a, envios);
  if (!e || e.foi || (!e.indo && e.haMs >= RECUSA_VALE_MS)) return null;
  const dita = semValores && a.assunto === 'preco' ? null : e.frase;
  return e.indo ? { como: 'indo', frase: dita ?? `Mandado. Esperando a resposta ${DO[app]}.` } : { como: 'nao_deu', frase: dita ?? `${maiuscula(O[app])} não aceitou a mudança.` };
}

/** O de uma linha com vários lugares: a recusa aparece antes da espera, que a pessoa precisa saber dela. */
export function andamentoDaLinha(g: readonly Pedido[], envios: Envios, semValores = false): Andamento | null {
  const todos = g.map((a) => andamentoDoAchado(a, envios, semValores)).filter((x): x is Andamento => !!x);
  return todos.find((x) => x.como === 'nao_deu') ?? todos[0] ?? null;
}

export type Resultado = {
  /** `feito`: o aplicativo confirmou, ou a escolha da pessoa está guardada. `indo`: a tela pergunta de novo em `acompanhar`. */
  como: 'feito' | 'indo' | 'nao_deu';
  frase: string;
  /** Os ids para perguntar de novo. Vazio quando acabou. */
  acompanhar: string[];
};
export const feito = (frase: string): Resultado => ({ como: 'feito', frase, acompanhar: [] });
export const naoDeu = (frase: string): Resultado => ({ como: 'nao_deu', frase, acompanhar: [] });

export type DoResultado = {
  envios: Envios;
  /** Por que não deu, pelo id: o que o aplicativo respondeu na hora. */
  recusas?: ReadonlyMap<string, string>;
  /** O que já valeu no Regem, mesmo quando nenhum aplicativo aceitou. */
  jaFicou?: string;
  /** O que dizer do totem que não respondeu. */
  doTotem?: string | null;
  /** Quando o aplicativo confirmou, ou foi lido de novo (ISO), por lugar. */
  lidoEm?: Partial<Record<AppDeEntrega, string>>;
  /** O preço foi lido de novo no aplicativo depois de mudar. */
  leuDeNovo?: boolean;
};

const nos = (apps: readonly Aplicativo[]): string => junta(apps.map((a) => NO[a]));

/** O que se conseguiu, para os lugares que ficaram certos. Nulo: ficou certo por outro caminho, e não foi este pedido. */
function oQueFicou(certos: readonly AchadoLido[], d: DoResultado): string | null {
  const [um] = certos;
  const apps = certos.map((a) => a.aplicativo);
  const app = um.aplicativo as AppDeEntrega;
  const em = d.lidoEm?.[app];
  switch (um.assunto) {
    case 'loja_fechada':
      return em ? `Aberta. ${maiuscula(O[app])} confirmou às ${horaNoFuso(new Date(em))}.` : null;
    case 'tv':
      return 'A TV já mostra esgotado.';
    case 'sem_estoque':
    case 'fora_de_venda': {
      const [daTv, outros] = [apps.includes('regemboard'), certos.filter((a) => a.aplicativo !== 'regemboard')];
      const pausados = outros.filter((a) => envioDo(a, d.envios)?.foi).map((a) => a.aplicativo);
      return [pausados.length ? `Pausado ${nos(pausados)}.` : null, daTv ? 'A TV já mostra esgotado.' : null].filter(Boolean).join(' ') || null;
    }
    case 'voltou': {
      const religados = certos.filter((a) => !doDelivery(a.aplicativo) || envioDo(a, d.envios)?.foi).map((a) => a.aplicativo);
      const semOTotem = d.doTotem ? religados.filter((a) => a !== 'gogem') : religados;
      return [semOTotem.length ? `Religado ${nos(semOTotem)}.` : null, d.doTotem && religados.includes('gogem') ? d.doTotem : null].filter(Boolean).join(' ') || null;
    }
    case 'preco': {
      const e = envioDo(um, d.envios);
      if (!e?.foi) return null;
      return d.leuDeNovo ? `Acertado. Li de novo ${NO[app]}, e está certo.` : `Acertado. ${maiuscula(O[app])} confirmou às ${horaNoFuso(new Date(e.em))}.`;
    }
    case 'foto':
      return `Foto mandada. ${maiuscula(junta(apps.map((a) => O[a])))} ${apps.length > 1 ? 'podem' : 'pode'} levar algumas horas para mostrar.`;
    default:
      return null;
  }
}

/**
 * Onde o pedido chegou, com os achados lidos de novo. Enquanto um lugar não responde, a tela continua perguntando; com uma recusa dita na hora,
 * ela não espera: quem pediu lê o motivo já, e o que ainda está a caminho aparece na linha.
 */
export function resultadoDe(lidos: readonly AchadoLido[], d: DoResultado): Resultado {
  const certos = lidos.filter((a) => !estaVivo(a) || a.situacao === 'mudei');
  const faltam = lidos.filter((a) => !certos.includes(a));
  const de = (a: AchadoLido): Andamento | null => (d.recusas?.has(a.id) ? { como: 'nao_deu', frase: d.recusas.get(a.id)! } : andamentoDoAchado(a, d.envios));
  const indo = faltam.map(de).find((x) => x?.como === 'indo');
  if (indo && !faltam.some((a) => d.recusas?.has(a.id))) return { como: 'indo', frase: indo.frase, acompanhar: lidos.map((a) => a.id) };
  const ficou = certos.length ? oQueFicou(certos, d) : null;
  if (!faltam.length) return feito(ficou ?? 'Está certo agora.');
  const porque = [...new Set(faltam.map((a) => de(a)?.frase ?? (envioDo(a, d.envios)?.foi ? `${maiuscula(O[a.aplicativo])} respondeu, e ainda mostra como estava. Confiro de novo na próxima leitura.` : `Ainda está como antes ${NO[a.aplicativo]}.`)))];
  return naoDeu([ficou ?? d.jaFicou, ...porque].filter(Boolean).join(' '));
}
