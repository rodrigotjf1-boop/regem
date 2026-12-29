import { diaDito } from '../../cozinha/cozinha-textos';
import type { AparelhoLido } from '../../manutencao/manutencao-dados';
import { ditoDe, nomeDaLoja } from '../../manutencao/manutencao-tela';
import { maiuscula, type Tom } from '../../manutencao/manutencao-textos';
import type { LojaNaNuvem } from '../manutencao-nuvem.comum';
import { DO_MOMENTO, linhaDoCaso } from './caso.tela';
import type { CasoComEstado, HoraDaQueda, PerguntaDaQueda } from './luz.leitura';
import type { MomentoDoCaso } from './prazos-da-distribuidora';
import { asHoras } from './textos-prontos';

// A LISTA DE "QUEIMOU COM A LUZ", A PERGUNTA DA QUEDA E O CASO NOVO (M3; MT-8). Funções puras. O Regem só sabe que o servidor da loja parou de
// dar sinal: por isso é sempre pergunta, e o texto diz que a internet também tira o servidor do ar.

export const FOI_QUEDA_DE_LUZ = 'Foi queda de luz? Algum aparelho não ligou de novo?';
export const POR_QUE_PERGUNTO = 'A internet que cai também tira o servidor do ar. Por isso eu pergunto.';

type Relogio = Pick<LojaNaNuvem, 'relogio' | 'hoje'>;
const diaEHora = (ms: number, loja: Relogio): { dia: string; hora: string } => ({ dia: loja.relogio.dia(ms), hora: loja.relogio.hora(ms) });

/** "terça, 26/01, das 21:32 às 21:51". */
export function quedaDita(q: HoraDaQueda, loja: Relogio): string {
  const caiu = diaEHora(q.caiuEm, loja);
  return `${diaDito(caiu.dia, loja.hoje)}, ${asHoras({ caiu, voltou: q.voltouEm === null ? null : diaEHora(q.voltouEm, loja) }, loja.hoje)}`;
}
/** "O servidor da loja ficou sem sinal: terça, 26/01, das 21:32 às 21:51." O que se viu, e mais nada. */
export const oQueSeViu = (q: HoraDaQueda, loja: Relogio): string =>
  q.voltouEm === null ? `O servidor da loja está sem sinal desde ${quedaDita(q, loja)}.` : `O servidor da loja ficou sem sinal: ${quedaDita(q, loja)}.`;

export const perguntaNaTela = ({ queda, loja }: PerguntaDaQueda, lojas: readonly LojaNaNuvem[], aparelhos: readonly AparelhoLido[]) => ({
  id: queda.id,
  versao: queda.versao,
  lojaId: loja.id,
  loja: nomeDaLoja(lojas, loja.id),
  titulo: FOI_QUEDA_DE_LUZ,
  texto: oQueSeViu(queda, loja),
  dica: POR_QUE_PERGUNTO,
  /** Os aparelhos em uso da loja: "Um não ligou" abre a escolha. */
  aparelhos: aparelhos.filter((a) => a.lojaId === loja.id && a.emUso).map(({ id, nome }) => ({ id, nome })),
});
export type PerguntaNaTela = ReturnType<typeof perguntaNaTela>;

export interface CasoNaLista {
  id: string;
  aparelhoId: string;
  titulo: string;
  loja: string | null;
  momento: MomentoDoCaso;
  selo: string;
  tom: Tom;
  linha: string;
  queda: string;
}
export const casoNaLista = ({ caso, estado, loja, aparelho }: CasoComEstado, lojas: readonly LojaNaNuvem[]): CasoNaLista => ({
  id: caso.id,
  aparelhoId: aparelho.id,
  titulo: aparelho.nome,
  loja: nomeDaLoja(lojas, loja.id),
  momento: estado.momento,
  selo: DO_MOMENTO[estado.momento].nome,
  tom: DO_MOMENTO[estado.momento].tom,
  linha: linhaDoCaso(estado, loja.hoje),
  queda: `Queda de ${quedaDita(caso.queda, loja)}`,
});

export function telaDaLuz(p: { lojas: readonly LojaNaNuvem[]; perguntas: readonly PerguntaDaQueda[]; casos: readonly CasoComEstado[]; aparelhos: readonly AparelhoLido[] }) {
  const casos = p.casos.map((c) => casoNaLista(c, p.lojas));
  return {
    perguntas: p.perguntas.map((q) => perguntaNaTela(q, p.lojas, p.aparelhos)),
    casos: casos.filter((c) => c.momento !== 'fim'),
    encerrados: casos.filter((c) => c.momento === 'fim'),
    /** A pergunta da queda está ligada em alguma destas lojas? Desligada, o caso se abre pela ficha do aparelho. */
    pergunta: p.lojas.some((l) => l.nuvem.perguntaQueda),
    vazio: 'Nenhum caso. Se a luz cair e um aparelho não ligar de novo, abra a ficha dele em Aparelhos e toque em "Queimou com a luz".',
  };
}
export type TelaDaLuz = ReturnType<typeof telaDaLuz>;

/** Os que guardam comida ou remédio têm a vistoria em 1 dia útil. Nasce do tipo do aparelho, e a pessoa confere. */
const GUARDA_COMIDA: readonly string[] = ['frio', 'gelo', 'balcao_frio'];
/** Quantas quedas a tela oferece. */
export const QUEDAS_NA_TELA = 5;
/** O mesmo sumiço, visto pela batida e pelo vigia, tem quase a mesma hora. */
const A_MESMA_MS = 2 * 60_000;

/** O que "Queimou com a luz" abre, na ficha do aparelho: as quedas que o servidor mostrou e o que o Regem já sabe. */
export function telaDoCasoNovo(p: {
  aparelho: AparelhoLido;
  loja: LojaNaNuvem;
  lojas: readonly LojaNaNuvem[];
  quedas: readonly ({ id: string } & HoraDaQueda)[];
  vigia: readonly HoraDaQueda[];
  aberto: CasoComEstado | null;
  instalacao: string | null;
}) {
  const { aparelho: a, loja } = p;
  const vigia = p.vigia.filter((v) => !p.quedas.some((q) => Math.abs(q.caiuEm - v.caiuEm) < A_MESMA_MS)).map((v) => ({ id: null, ...v }));
  const quedas = [...p.quedas, ...vigia].sort((x, y) => y.caiuEm - x.caiuEm).slice(0, QUEDAS_NA_TELA);
  return {
    aparelho: { id: a.id, nome: a.nome, versao: a.versao, emUso: a.emUso, parado: ditoDe(a, loja.hoje).situacao === 'parado' },
    lojaId: loja.id,
    loja: nomeDaLoja(p.lojas, loja.id),
    hoje: loja.hoje,
    /** O caso deste aparelho que ainda corre: a tela o oferece antes de abrir outro. */
    aberto: p.aberto && { id: p.aberto.caso.id, texto: `Já há um caso aberto deste aparelho, da queda de ${quedaDita(p.aberto.caso.queda, p.aberto.loja)}.` },
    /** Sem o id, a hora veio do vigia: a pessoa confere e a informa. */
    quedas: quedas.map((q) => {
      const caiu = diaEHora(q.caiuEm, loja);
      const voltou = q.voltouEm === null ? null : diaEHora(q.voltouEm, loja);
      return { id: q.id, texto: maiuscula(quedaDita(q, loja)), caiuDia: caiu.dia, caiuHora: caiu.hora, voltouDia: voltou?.dia ?? null, voltouHora: voltou?.hora ?? null };
    }),
    semQueda: 'Eu não vi o servidor da loja sair do ar nestes dias. Informe a hora em que a luz caiu.',
    guardaComida: GUARDA_COMIDA.includes(a.tipo),
    instalacao: p.instalacao,
  };
}
export type TelaDoCasoNovo = ReturnType<typeof telaDoCasoNovo>;
