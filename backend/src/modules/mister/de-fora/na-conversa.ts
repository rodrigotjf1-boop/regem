import type { ProntoPeloMister, SemPronto } from '../../../common/pelo-mister';
import { emReais } from '../../compras-prontas/quanto-pedir.textos';
import { acharPeloNome, limpo } from '../../manutencao-nuvem/mister/na-conversa';
import { ASSUNTOS_DE_FORA, doSistema, oSistema, TIPO_DO_ASSUNTO, TIPOS_DE_FORA, doTipo, type AcaoDeFora, type AssuntoDeFora, type SistemaDeFora, type TipoDeFora } from './catalogo';
import { desdeQuando, emQueHora } from './contas';
import { comOPorque, daParaReligar, junta, ONDE_SE_CONSERTA, ONDE_SE_RELIGA, oQueHouve, prontoDaAcao, type Dita, type Onde } from './falas';
import { POR_QUE_JA_SE_SABE, type JaSeSabe } from './o-que-o-regem-sabe';

// AS SUGESTÕES DE FORA NA CONVERSA — puras: o que a IA lê, e o que se propõe do que a pessoa disse. Os nomes que vieram de outro sistema vão entre aspas.

/** Sem falar há mais que isto, não se sabe como estão. O RegemCast só fala quando há campanha. */
const H = 60 * 60_000;
const CALADO_DEPOIS_DE: Record<SistemaDeFora, number> = { orzuni: 6 * H, gogem: 6 * H, regemboard: 6 * H, regemcast: 48 * H };
const DO_QUE_FALA: Record<SistemaDeFora, string> = { orzuni: 'dos itens no iFood', gogem: 'dos totens', regemboard: 'das TVs', regemcast: 'das campanhas' };
const NADA_DISSE: Record<SistemaDeFora, string> = { orzuni: 'nenhum item fora do ar', gogem: 'nenhum totem parado', regemboard: 'nenhuma TV parada', regemcast: 'nenhuma campanha esperando' };
const NA_LISTA = 20;
/** A IA não lê "está tudo bem" onde só não há aviso. */
const LEIA = 'Aqui só há o que cada sistema contou. Não ter aviso não prova que está funcionando.';

/** O assunto vazio, ou que não existe, é tudo o que a pessoa vê. */
export const lerAssunto = (v: unknown): AssuntoDeFora => ((ASSUNTOS_DE_FORA as readonly unknown[]).includes(v) ? (v as AssuntoDeFora) : 'tudo');
export const tiposDoAssunto = (a: AssuntoDeFora): TipoDeFora[] => (a === 'tudo' ? [...TIPOS_DE_FORA] : [TIPO_DO_ASSUNTO[a]]);

export interface DitaNaConversa extends Dita {
  loja: string | null;
  fuso: string | null;
  sabe: JaSeSabe | null;
}
export interface SinalDaLoja {
  sistema: SistemaDeFora;
  /** Nula: uma linha para todas as que a pessoa vê. */
  loja: string | null;
  fuso: string | null;
  /** O sistema está ligado, com a permissão de avisar. */
  ligado: boolean;
  falou: string | null;
  abertas: number;
}

/** O que se sabe de um sistema agora, sem nunca dizer que está tudo bem. */
export function comoEsta(s: SinalDaLoja, agora: Date): string {
  const quem = `${maiuscula(oSistema(s.sistema))}${s.loja ? ` em ${s.loja}` : ''}`;
  if (!s.ligado) return `${quem} não está ligado com a permissão de avisar o Mister: não dá para saber ${DO_QUE_FALA[s.sistema]} por aqui. Quem liga é o presidente, em Configurações › Aplicativos conectados.`;
  if (!s.falou) return `${quem} está ligado, e ainda não falou com o Regem: não dá para saber ${DO_QUE_FALA[s.sistema]} por aqui.`;
  if (agora.getTime() - Date.parse(s.falou) > CALADO_DEPOIS_DE[s.sistema]) return `${quem} não fala com o Regem ${desdeQuando(s.falou, agora, s.fuso)}: não dá para saber ${DO_QUE_FALA[s.sistema]} de lá para cá.`;
  return `${quem} falou com o Regem ${emQueHora(s.falou, agora, s.fuso)}${s.abertas ? '' : `, e não contou ${NADA_DISSE[s.sistema]}`}.`;
}
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

const O_QUE_E: Record<TipoDeFora, string> = {
  'cardapio.item_fora_do_ar': 'item fora do ar no iFood', 'totem.parado': 'totem parado', 'tv.parada': 'TV parada', 'campanha.espera_aprovacao': 'campanha esperando a aprovação do presidente',
};

/** O que dá para fazer com esta, dito à IA. */
function oQueDaParaFazer(d: DitaNaConversa): string | null {
  const l = d.linha;
  if (l.situacao !== 'aberta' || l.pedidaEm || d.sabe) return null;
  if (l.tipo === 'campanha.espera_aprovacao') return 'aprovar só no RegemCast, com o acesso da pessoa; ou deixar como está (sugestao_deixar)';
  if (l.tipo !== 'cardapio.item_fora_do_ar') return 'pedir a manutenção (sugestao_manutencao), ou deixar como está (sugestao_deixar)';
  return daParaReligar(l) ? 'religar no iFood (sugestao_religar), ou deixar como está (sugestao_deixar)' : 'isto se acerta no iFood, não religando por aqui; ou deixar como está (sugestao_deixar)';
}
function comoAnda(d: DitaNaConversa, agora: Date): string | null {
  const l = d.linha;
  if (l.situacao === 'nao_deu') return `pediram para religar ${emQueHora(l.pedidaEm ?? l.fechadaEm!, agora, d.fuso)}, e o iFood ${l.motivo === 'ifood_nao_respondeu' ? 'não respondeu' : 'não aceitou'}: o motivo está em ${ONDE_SE_RELIGA}`;
  if (l.pedidaEm) return l.efeito === 'pedir_manutencao' ? `a manutenção foi pedida ${emQueHora(l.pedidaEm, agora, d.fuso)}: acompanhe em ${ONDE_SE_CONSERTA}` : `pediram para religar ${emQueHora(l.pedidaEm, agora, d.fuso)}, e o iFood ainda não respondeu`;
  return d.sabe ? `não é novidade: ${POR_QUE_JA_SE_SABE[d.sabe]}` : null;
}

export function oQueContaram(ds: readonly DitaNaConversa[], sinais: readonly SinalDaLoja[], o: { valores: boolean; agora: Date }): Record<string, unknown> {
  const um = (d: DitaNaConversa): Record<string, unknown> => {
    const custo = d.linha.conteudo.fatos.custo_estimado_centavos;
    return limpo({
      oQue: O_QUE_E[d.linha.tipo], nome: d.nome, loja: d.loja, situacao: oQueHouve(d.linha, { agora: o.agora, fuso: d.fuso }),
      custoEstimado: typeof custo === 'number' ? (o.valores ? emReais(custo) : 'este perfil não vê valores') : null,
      quemContou: `${doSistema(d.linha.sistema).slice(3)}, na leitura ${deQueHora(d.linha.lidoEm, o.agora, d.fuso)}`,
      comoAnda: comoAnda(d, o.agora), daParaFazer: oQueDaParaFazer(d),
    });
  };
  return limpo({
    contaram: ds.length ? ds.slice(0, NA_LISTA).map(um) : 'nenhum sistema contou nada que esteja aberto agora',
    mais: ds.length > NA_LISTA ? `e mais ${ds.length - NA_LISTA}: peça por assunto ou por loja` : null,
    sistemas: sinais.map((s) => comoEsta(s, o.agora)),
    leia: LEIA,
  });
}
/** "das 19h42", "de ontem, às 19h42". */
function deQueHora(v: string, agora: Date, fuso: string | null): string {
  const q = emQueHora(v, agora, fuso);
  return q.startsWith('às ') ? `das ${q.slice(3)}` : q.startsWith('à ') ? `da ${q.slice(2)}` : `de ${q.replace(/^em /, '')}`;
}

// ─── O que a pessoa pediu ────────────────────────────────────────────────────

const DO_QUE: Record<AcaoDeFora, { tipos: readonly TipoDeFora[]; nenhum: string }> = {
  sugestao_religar: { tipos: ['cardapio.item_fora_do_ar'], nenhum: 'Nenhum item aberto fora do ar no iFood, pelo que o Orzuni contou.' },
  sugestao_manutencao: { tipos: ['totem.parado', 'tv.parada'], nenhum: 'Nenhum totem nem TV parados, pelo que o GoGeM e o RegeMBoard contaram.' },
  sugestao_deixar: { tipos: TIPOS_DE_FORA, nenhum: 'Nada aberto agora do que os outros sistemas contaram.' },
};
export const tiposDaAcao = (a: AcaoDeFora): readonly TipoDeFora[] => DO_QUE[a].tipos;
const PELA_TELA: Record<AcaoDeFora, string[]> = { sugestao_religar: [`religar pela tela, em ${ONDE_SE_RELIGA}`], sugestao_manutencao: ['abrir um pedido à mão em Tarefas › Manutenção'], sugestao_deixar: [] };

/** `ds`: as abertas que esta pessoa vê, já com o que o Regem sabe de cada uma. */
export function oQueProporDe(acao: AcaoDeFora, ds: readonly DitaNaConversa[], qual: string, o: Omit<Onde, 'loja' | 'fuso'>): ProntoPeloMister | SemPronto {
  const { tipos, nenhum } = DO_QUE[acao];
  const todas = ds.filter((d) => tipos.includes(d.linha.tipo));
  const nomes = (l: readonly DitaNaConversa[]): string => junta([...l.slice(0, 10).map((d) => `${d.nome}${d.loja ? ` (${d.loja})` : ''}`), ...(l.length > 10 ? [`mais ${l.length - 10}`] : [])]);
  if (!todas.length) return { erro: nenhum, porque: 'falta_dado', caminhos: PELA_TELA[acao] };
  const achadas = qual ? acharPeloNome(todas, qual, (d) => [d.nome, `${d.nome} ${d.loja ?? ''}`]) : todas;
  if (!achadas.length) return { erro: `Nenhum sistema contou nada com este nome. O que está aberto: ${nomes(todas)}.` };
  const livres = achadas.filter((d) => !d.linha.pedidaEm && !d.sabe && (acao !== 'sugestao_religar' || daParaReligar(d.linha)));
  if (!livres.length) return porQueNao(acao, achadas, o.agora);
  // Várias de uma vez, só as iguais que a pessoa pediu juntas: o resto se pergunta. A campanha é da empresa inteira, e não conta como outra loja.
  if (new Set(livres.map((d) => d.linha.tipo)).size > 1 || (livres.length > 1 && acao === 'sugestao_deixar' && !qual)) return { erro: `Falta saber qual: ${nomes(livres)}. Pergunte.` };
  if (new Set(livres.map((d) => d.linha.lojaId)).size > 1) return { erro: `São de mais de uma loja: ${nomes(livres)}. Pergunte de qual.` };
  const [{ linha, loja, fuso }] = livres;
  return prontoDaAcao(acao, linha.tipo, livres, { loja, fuso, agora: o.agora });
}

function porQueNao(acao: AcaoDeFora, achadas: readonly DitaNaConversa[], agora: Date): SemPronto {
  const pedidas = achadas.filter((d) => d.linha.pedidaEm);
  if (pedidas.length) return { erro: `${junta(pedidas.map((d) => d.nome))}: já foi pedido ${emQueHora(pedidas[0].linha.pedidaEm!, agora, pedidas[0].fuso)}. ${pedidas[0].linha.efeito === 'pedir_manutencao' ? `Acompanhe em ${ONDE_SE_CONSERTA}.` : 'O iFood ainda não respondeu.'}` };
  const sabidas = achadas.filter((d) => d.sabe);
  if (sabidas.length) return { erro: `${comOPorque(sabidas.map((d) => ({ nome: d.nome, sabe: d.sabe! })))}. Religar por aqui não resolve: é no Regem que isto se acerta primeiro.`, porque: 'so_na_tela', caminhos: PELA_TELA[acao] };
  return { erro: `${junta(achadas.map((d) => `${d.nome} ${oQueHouve(d.linha, { agora, fuso: d.fuso })}`))}. Isto se acerta no iFood, e não religando por aqui.`, porque: 'so_na_tela', caminhos: ['acertar no Portal do iFood'] };
}

export const sistemaDoTipo = (t: TipoDeFora): SistemaDeFora => doTipo(t).sistema;
