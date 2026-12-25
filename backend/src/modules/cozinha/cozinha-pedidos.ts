import { uuidDeChave } from '../../common/id-deterministico';
import { PEDE_A_MEDIDA } from '../kds/alerta-kds';
import { esfriamento, horaDe, type HoraDeMedir, JANELA_DA_HORA_MS, type Medida, temDeFicar, VIRADA_DO_TURNO_MIN } from './cozinha-contas';
import type { DecisaoGravada, EquipamentoDaLoja, Esfriamento, RetratoDaCozinha } from './cozinha-dados';
import {
  detalheDeFora,
  detalheDeNovo,
  detalheDoPedido,
  detalheDoQueEsfria,
  detalheDoQuePassou,
  tituloDeFora,
  tituloDeNovo,
  tituloDoPedido,
  tituloDoQuePassou,
} from './cozinha-textos';
import { estadoDe, idsDaVez, limiteDeAgora } from './cozinha-tela';

// O QUE AS TELAS DO KDS TÊM DE MOSTRAR AGORA das medidas da cozinha. Puro: do retrato da loja sai a lista INTEIRA do que espera
// alguém, e o serviço (`cozinha-pedidos.service.ts`) só acerta a diferença com o que está nas telas. Por isso nada aqui lembra do que
// já foi pedido: a medida anotada em qualquer lugar, a hora que passou e a rotina desligada tiram o aviso da lista, e ele sai das telas.
//
// O id de cada aviso sai da chave de negócio (o equipamento, o dia e a hora): a nuvem e o servidor da loja, que podem trocar de vez no
// meio, falam do MESMO aviso. O que atravessa a noite sem resposta troca de id com o dia de trabalho: quem abre a loja ouve de novo.

const MINUTO = 60_000;
/** O que esfria tem 2 horas: a medida é pedida quando faltam 30 e quando faltam 10 minutos. */
export const ANTES_DO_FIM_MIN = [30, 10] as const;
/** Quem mediu um pouco antes do pedido já respondeu a ele. */
const FOLGA_DO_ESFRIAMENTO = 10 * MINUTO;

/** O que o aviso espera. `medir` sai só com a medida; os outros dois, também com o que foi feito da comida ou com o "Ciente". */
export type EsperaDaCozinha = 'medir' | 'fora' | 'passou';
export type AlvoDaCozinha = 'aparelho' | 'esfriamento';

/** O `ref` do aviso: o que ele espera, de quem, e a partir de quando uma anotação responde a ele (ms). */
export interface RefDoAviso {
  espera: EsperaDaCozinha;
  alvo: AlvoDaCozinha;
  id: string;
  desde: number;
}
const emTexto = (r: RefDoAviso): string => `${r.espera === 'medir' ? PEDE_A_MEDIDA : `${r.espera}:`}${r.alvo}:${r.id}:${r.desde}`;
const FORMA_DO_REF = /^(medir|fora|passou):(aparelho|esfriamento):([0-9a-f-]{36}):(\d{1,15})$/;
export function lerRefDoAviso(ref: string | null): RefDoAviso | null {
  const m = FORMA_DO_REF.exec(ref ?? '');
  return m ? { espera: m[1] as EsperaDaCozinha, alvo: m[2] as AlvoDaCozinha, id: m[3], desde: Number(m[4]) } : null;
}

export interface AvisoDaCozinha {
  id: string;
  ref: string;
  titulo: string;
  detalhe: string;
  /** Nunca "urgente": o pedido cancelado e o alterado passam na frente destes. */
  prioridade: 'alta' | 'info';
}

/** A comida desta vez fora da faixa ainda espera uma decisão? Quem separou ou descartou já a tirou dali; "segue em uso" vale até a medida seguinte. */
function faltaDecidir(ultima: Medida, daVez: readonly string[], decisoes: readonly DecisaoGravada[]): boolean {
  const ids = new Set(daVez);
  const feito = [...decisoes].reverse().find((d) => d.destino && d.medidaId && ids.has(d.medidaId));
  return !feito || (feito.destino === 'segue' && feito.em < ultima.em);
}

const raiz = (m: Medida): string => m.antes[0]?.id ?? m.id;

function doEquipamento(e: EquipamentoDaLoja, r: RetratoDaCozinha, decisoes: readonly DecisaoGravada[]): AvisoDaCozinha[] {
  const { situacao, ultima, vez, deNovoEm, hora } = estadoDe(e, r);
  const tem = temDeFicar(e.tipo, limiteDeAgora(e, r));
  const idDaHora = (h: HoraDeMedir): string => uuidDeChave('medida_kds', e.id, h.dia, h.hora);
  const medir = (id: string, desde: number, titulo: string, detalhe: string): AvisoDaCozinha => ({
    id,
    ref: emTexto({ espera: 'medir', alvo: 'aparelho', id: e.id, desde }),
    titulo,
    detalhe,
    prioridade: 'info',
  });
  if (situacao !== 'fora' || !ultima || !vez)
    return hora ? [medir(idDaHora(hora), hora.em - JANELA_DA_HORA_MS, tituloDoPedido(e.nome), detalheDoPedido(hora.hora, tem))] : [];
  const hoje = r.relogio.turno(r.agora);
  const avisos: AvisoDaCozinha[] = [];
  if (faltaDecidir(ultima, idsDaVez(vez), decisoes))
    avisos.push({
      id: uuidDeChave('medida_kds_fora', raiz(ultima), hoje),
      ref: emTexto({ espera: 'fora', alvo: 'aparelho', id: e.id, desde: ultima.em + 1 }),
      titulo: tituloDeFora(e.nome),
      detalhe: detalheDeFora(ultima, tem, r.agora, r.relogio),
      prioridade: 'alta',
    });
  // Um pedido só por equipamento: a hora marcada que chega com o "de novo" ainda aberto troca de id, e por isso toca outra vez.
  const texto = [tituloDeNovo(e.nome), detalheDeNovo(ultima, tem, r.agora, r.relogio)] as const;
  if (hora) avisos.push(medir(idDaHora(hora), hora.em - JANELA_DA_HORA_MS, ...texto));
  else if (deNovoEm !== null && r.agora >= deNovoEm) avisos.push(medir(uuidDeChave('medida_kds_de_novo', raiz(ultima), hoje), ultima.em + 1, ...texto));
  return avisos;
}

function doQueEsfria(x: Esfriamento, r: RetratoDaCozinha): AvisoDaCozinha[] {
  const { ate, situacao } = esfriamento(x.saiuEm, x.minutos, x.alvo, x.medidas, r.agora);
  const ref = (espera: EsperaDaCozinha, desde: number): string => emTexto({ espera, alvo: 'esfriamento', id: x.id, desde });
  if (situacao === 'passou')
    return [
      {
        id: uuidDeChave('esfria_kds_passou', x.id, r.relogio.turno(r.agora)),
        ref: ref('passou', ate),
        titulo: tituloDoQuePassou(x.nome),
        detalhe: detalheDoQuePassou(x.alvo, ate, r.agora, r.relogio),
        prioridade: 'alta',
      },
    ];
  const passo = [...ANTES_DO_FIM_MIN].reverse().find((min) => r.agora >= ate - min * MINUTO);
  if (situacao !== 'esfriando' || passo === undefined) return [];
  const desde = ate - passo * MINUTO - FOLGA_DO_ESFRIAMENTO;
  if (x.medidas.some((m) => m.em >= desde)) return [];
  return [
    {
      id: uuidDeChave('esfria_kds', x.id, String(passo)),
      ref: ref('medir', desde),
      titulo: tituloDoPedido(x.nome),
      detalhe: detalheDoQueEsfria(x.alvo, ate, r.agora, r.relogio),
      prioridade: 'alta',
    },
  ];
}

/** Tudo o que espera alguém agora, o que mais aperta primeiro. Rotina desligada = nada. */
export function avisosDaCozinha(r: RetratoDaCozinha, esfriando: readonly Esfriamento[], decisoes: readonly DecisaoGravada[]): AvisoDaCozinha[] {
  if (!r.ajustes.ligada) return [];
  const todos = [...r.equipamentos.filter((e) => e.emUso).flatMap((e) => doEquipamento(e, r, decisoes)), ...esfriando.flatMap((x) => doQueEsfria(x, r))];
  return [...todos.filter((a) => a.prioridade === 'alta'), ...todos.filter((a) => a.prioridade !== 'alta')];
}

/** Quem respondeu a um aviso, e quando. */
export interface RespostaDoAviso {
  em: number;
  por: { id: string | null; nome: string | null };
}

/** A anotação que tirou o aviso da lista: a medida, a correção dela ou o que foi feito da comida. Nula = ninguém respondeu a tempo. */
export function quemRespondeu(ref: RefDoAviso, r: RetratoDaCozinha, esfriamentos: readonly Esfriamento[], decisoes: readonly DecisaoGravada[]): RespostaDoAviso | null {
  const x = ref.alvo === 'esfriamento' ? (esfriamentos.find((e) => e.id === ref.id) ?? null) : null;
  const medidas = x ? x.medidas : (r.equipamentos.find((e) => e.id === ref.id)?.medidas ?? []);
  const feitas = x ? x.decisoes : decisoes.filter((d) => d.aparelhoId === ref.id);
  const chegouEm = x ? esfriamento(x.saiuEm, x.minutos, x.alvo, x.medidas, r.agora).chegouEm : null;
  const pelaMedida = medidas.flatMap((m): RespostaDoAviso[] => {
    const por = { id: m.quemId ?? null, nome: m.quem };
    // Depois do tempo, só responde a medida que chegou atrasada ao Regem e mostra que esfriou a tempo.
    if (ref.espera === 'passou') return m.em === chegouEm && m.em <= ref.desde ? [{ em: m.gravadaEm, por }] : [];
    // A correção da medida que abriu o aviso (anotaram 84, era 8,4) responde na hora em que foi feita.
    return [{ em: m.antes.length && m.em === ref.desde - 1 ? m.gravadaEm : m.em, por }];
  });
  // O que se decidiu da medida que abriu o aviso responde a ele, mesmo com o relógio de um lado um pouco atrás do outro.
  const daQueAbriu = new Set(medidas.filter((m) => m.em === ref.desde - 1).flatMap((m) => [m.id, ...m.antes.map((a) => a.id)]));
  const pelaDecisao =
    ref.espera === 'medir'
      ? []
      : feitas
          .filter((d) => d.destino)
          .map((d): RespostaDoAviso => ({ em: d.medidaId && daQueAbriu.has(d.medidaId) ? Math.max(d.em, ref.desde) : d.em, por: { id: d.quemId, nome: d.quem } }));
  return [...pelaMedida, ...pelaDecisao].filter((a) => a.em >= ref.desde).sort((a, b) => a.em - b.em).pop() ?? null;
}

/** Quando a lista muda só pelo relógio: a próxima hora de medir, a de medir de novo, os passos do que esfria e a virada do turno. */
export function proximaMudanca(r: RetratoDaCozinha, esfriando: readonly Esfriamento[]): number {
  const virada = r.relogio.instante(r.relogio.turno(r.agora), horaDe(VIRADA_DO_TURNO_MIN)) + 24 * 60 * MINUTO;
  const horas = r.equipamentos.filter((e) => e.emUso).flatMap((e) => {
    const { proxima, deNovoEm } = estadoDe(e, r);
    return [proxima?.em ?? 0, deNovoEm ?? 0];
  });
  const passos = esfriando.flatMap((x) => {
    const ate = x.saiuEm + x.minutos * MINUTO;
    return [...ANTES_DO_FIM_MIN.map((min) => ate - min * MINUTO), ate + 1];
  });
  return Math.min(virada, ...[...horas, ...passos].filter((em) => em > r.agora));
}
