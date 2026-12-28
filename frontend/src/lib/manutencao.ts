// A MANUTENÇÃO PREVENTIVA NAS TELAS (fase M1; protótipo `mockups/regem-manutencao-preventiva.html`): o que o servidor devolve, o que cada
// formulário confere antes de mandar e os corpos de cada chamada. Sem importar nada: o `npm run check:manutencao` carrega este arquivo sozinho
// e compara as formas e os corpos com os do servidor (`manutencao-tela.ts` e o DTO, em `backend/src/modules/manutencao/`).
//
// Quem decide é sempre o servidor, e as frases já vêm prontas de lá. O que custou só está na resposta de quem vê (MT-13): por isso `custou` e
// `aMais` são campos que podem não existir.

// ───────────────────────────────────────────── o que o servidor devolve ─────────────────────────────────

export type Tom = 'crit' | 'warn' | 'ok' | 'ouro' | 'info';
export type SituacaoDoServico = 'atrasada' | 'hora' | 'dia' | 'sem';
export type SituacaoDoAparelho = 'parado' | 'garantia' | 'dados' | 'bom';
export type OrigemDoPrazo = 'manual' | 'cidade' | 'referencia' | 'loja';
export type UnidadeDoPrazo = 'dia' | 'mes';
export type TipoDeAparelho = 'frio' | 'gelo' | 'quente' | 'balcao_frio' | 'ar' | 'coifa' | 'fritadeira' | 'fogao' | 'moedor' | 'outro';

export interface Nomeado {
  id: string;
  nome: string;
}
export interface Topo {
  tom: Tom;
  titulo: string;
  texto: string;
}
/** Uma linha da ficha. O que ninguém disse vem como "Falta", nunca em branco. */
export interface LinhaDaFicha {
  rotulo: string;
  valor: string;
  falta: boolean;
  nota: string | null;
}
/** O que toda gravação responde. */
export interface Gravado {
  id: string;
  repetido: boolean;
  texto: string;
}

export interface ServicoNaLista extends Nomeado {
  que: string;
  /** Só para quem vê mais de uma loja. */
  loja: string | null;
  lojaId: string;
  situacao: SituacaoDoServico;
  nomeDaSituacao: string;
  tom: Tom;
  cada: string;
  origem: string;
  /** Nula = "Sem data". */
  proxima: string | null;
  ultima: string;
  detalhe: string;
}
export interface ItemQuePede {
  chave: string;
  titulo: string;
  /** Só para quem vê mais de uma loja. */
  loja: string | null;
  texto: string;
  abre: { que: 'servico' | 'aparelho'; id: string };
}
export interface TelaDaAgenda {
  lojas: Nomeado[];
  podeMudar: boolean;
  primeiraVez: boolean;
  faixa: Topo | null;
  pede: ItemQuePede[];
  mais: number;
  todoDia: { chave: string; nome: string; loja: string | null; feito: boolean; nomeDaSituacao: string; tom: Tom; texto: string }[];
  filtros: { id: SituacaoDoServico; nome: string }[];
  servicos: ServicoNaLista[];
  /** O que alguém tirou da agenda; vazio para quem não traz de volta. */
  foraDaAgenda: (Nomeado & { que: string; loja: string | null })[];
}
export interface TelaDoTurno {
  itens: ServicoNaLista[];
}

export interface PrazoProposto {
  prazoN: number;
  prazoUnidade: UnidadeDoPrazo;
  botao: string;
  previa: { titulo: string; hoje: string; fica: string; proxima: string; aMais?: { valor: string; pelo: string } | null };
}
export interface AnotacaoNaTela {
  id: string;
  titulo: string;
  quando: string;
  texto: string;
  foto: string | null;
  custou?: string;
  /** "Desfeita por …": a linha errada continua à vista. */
  desfeita: string | null;
  podeDesfazer: boolean;
}
export interface EdicaoDoServico {
  lojaId: string;
  chave: string;
  aparelhoId: string | null;
  nome: string;
  que: string;
  origem: OrigemDoPrazo | null;
  prazoN: number | null;
  prazoUnidade: UnidadeDoPrazo | null;
  empresa: boolean;
  empresaNome: string | null;
  folga: number | null;
  ultimaEm: string | null;
  quandoEncher: boolean;
  cabe: number | null;
  tem: number | null;
  porDia: number | null;
  papelId: string | null;
  papeis: readonly Nomeado[];
}
export interface TelaDoServico {
  id: string;
  versao: string;
  nome: string;
  que: string;
  loja: Nomeado;
  aparelhoId: string | null;
  naAgenda: boolean;
  situacao: SituacaoDoServico;
  topo: Topo;
  naoDa: { titulo: string; texto: string; novo: PrazoProposto | null } | null;
  quantoTem: { linhas: LinhaDaFicha[]; dica: string | null } | null;
  prazo: { cada: string; origem: string; url: string | null; nota: string | null; aviso: string };
  ultima: { quando: string; quem: string; foto: string | null; custou?: string } | null;
  papel: { texto: string; detalhe: string | null; abrir: string | null; botao: string | null } | null;
  antes: AnotacaoNaTela[];
  pode: { mudar: boolean; voltar: boolean };
  falha: { botao: string; titulo: string; max: string } | null;
  feito: { principal: boolean; max: string; foto: string; papel: string | null; quem: string | null; custa: boolean; frases: Record<string, string> };
  edicao: EdicaoDoServico | null;
}

export interface PrazoOferecido {
  origem: 'cidade' | 'referencia';
  prazoN: number;
  prazoUnidade: UnidadeDoPrazo;
  nome: string;
  texto: string;
  url: string | null;
  nota: string | null;
}
export interface ServicoOferecido {
  chave: string;
  que: string;
  nome: string;
  /** O serviço que não está na lista: a pessoa escreve o que é. */
  escreve: boolean;
  empresa: boolean;
  folga: number;
  quandoEncher: boolean;
  dica: string | null;
  prazos: PrazoOferecido[];
  /** Por que não há regra da cidade nem do estado. */
  semRegra: string | null;
}
export interface TelaDasOpcoes {
  loja: Nomeado;
  lojas: Nomeado[];
  hoje: string;
  onde: { aparelhoId: string | null; nome: string; servicos: string[] }[];
  servicos: ServicoOferecido[];
  folgaDaEquipe: number;
  folgaMaxima: number;
  /** "3,2 litros", pela venda de fritura; nulo = a pessoa diz. */
  porDiaPelaVenda: string | null;
}

export interface TipoNaTela {
  id: TipoDeAparelho;
  nome: string;
  pedePotencia: boolean;
  naCozinha: boolean;
}
export interface AparelhoNaLista extends Nomeado {
  marca: string;
  loja: string | null;
  lojaId: string;
  garantia: string;
  situacao: SituacaoDoAparelho;
  nomeDaSituacao: string;
  tom: Tom;
  detalhe: string;
}
export interface TelaDosAparelhos {
  lojas: Nomeado[];
  podeMudar: boolean;
  primeiraVez: boolean;
  filtros: { id: SituacaoDoAparelho; nome: string }[];
  aparelhos: AparelhoNaLista[];
  parados: { id: string; titulo: string; texto: string }[];
  foraDeUso: (Nomeado & { loja: string | null; versao: string })[];
  soma: { lojaId: string; titulo: string; aparelhos: (Nomeado & { potencia: string })[]; tom: Tom; texto: string }[];
  regraDaSoma: string;
  tipos: TipoNaTela[];
  /** Só as lojas que medem a temperatura: o aviso aparece antes de cadastrar um aparelho da cozinha. */
  entraNasMedidas: { lojaId: string; texto: string }[];
}
export interface PedidoDoAparelho {
  titulo: string;
  descricao: string;
  equipamentoRef: string;
  aparelhoId: string;
  prioridade: string;
}
export interface EdicaoDoAparelho {
  nome: string;
  tipo: TipoDeAparelho;
  marcaModelo: string | null;
  serie: string | null;
  compradoEm: string | null;
  garantiaMeses: number | null;
  btu: number | null;
  etiquetaRef: string | null;
  /** Por que o tipo não muda mais. */
  tipoFixo: string | null;
  entraNasMedidas: string | null;
  tipos: TipoNaTela[];
}
export interface TelaDoAparelho {
  id: string;
  versao: string;
  nome: string;
  tipo: TipoDeAparelho;
  nomeDoTipo: string;
  loja: Nomeado;
  emUso: boolean;
  hoje: string;
  situacao: SituacaoDoAparelho;
  topo: Topo;
  ficha: LinhaDaFicha[];
  etiqueta: string | null;
  oQueVem: { id: string; que: string; proxima: string; nomeDaSituacao: string; tom: Tom }[];
  parado: boolean;
  paradas: { id: string; titulo: string; quando: string; texto: string }[];
  conserto: { aberto: string | null; pedido: PedidoDoAparelho };
  pode: { mudar: boolean; mudarDeLoja: boolean };
  outrasLojas: Nomeado[];
  edicao: EdicaoDoAparelho | null;
}
/** O que a foto da etiqueta propõe. A pessoa confere campo a campo antes de guardar. */
export interface LeituraDaEtiqueta {
  etiquetaRef: string;
  marcaModelo: string | null;
  serie: string | null;
  btu: number | null;
  motivo: 'lida' | 'sem_dados' | 'sem_leitura' | 'demorou';
  texto: string;
}

export type PrazoCurto = 'propor' | 'avisar';
export interface AjustesDaManutencao {
  versao: string;
  lembrar: boolean;
  folgaEquipe: number;
  prazoCurto: PrazoCurto;
  gerenteVeValor: boolean;
  tarefas: string[];
}
export interface AjustesNaTela {
  loja: Nomeado;
  lojas: Nomeado[];
  ajustes: AjustesDaManutencao;
  mudado: { por: string | null; dia: string; hora: string } | null;
  opcoes: { folgas: { dias: 1 | 3 | 7; nome: string }[]; prazoCurto: readonly { id: PrazoCurto; nome: string }[]; tarefasAte: number };
  temDoQueLembrar: boolean;
}
export interface TarefaAchada {
  nome: string;
  nota: string;
}

// ───────────────────────────────────────────── as cores ───────────────────────────────────────────

/** Os tons das peças da tela (`Faixa` e `Selo`). A garantia no fim pede atenção, e não é defeito: fica com a cor do aviso. */
export const TOM_NA_TELA = { crit: 'critico', warn: 'aviso', ok: 'ok', ouro: 'aviso', info: 'info' } as const satisfies Record<Tom, string>;

/** O nome no meio da frase: "Já foi feito: caixa de gordura". A sigla ("BK 2") fica como está. */
export const emFrase = (nome: string): string => (/^\p{Lu}\p{Ll}/u.test(nome) ? nome.charAt(0).toLowerCase() + nome.slice(1) : nome);

// ───────────────────────────────────────────── os números que a pessoa escreve ───────────────────────────

/** `undefined` = em branco; `null` = não é o número que se pede. */
type Lido = number | null | undefined;

/** Litros: vírgula ou ponto, até 2 casas. "1.200" não passa: seriam mil e duzentos ou um vírgula dois? A tela pergunta. */
export function lerLitros(texto: string, comZero = false): Lido {
  const t = texto.trim().replace(',', '.');
  if (!t) return undefined;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n <= 100_000 && (n > 0 || comZero) ? n : null;
}
/** Um número inteiro entre os dois. O ponto de milhar é aceito: "12.000" na etiqueta do ar. */
export function lerInteiro(texto: string, de: number, ate: number): Lido {
  const t = texto.trim();
  if (!t) return undefined;
  if (!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(t)) return null;
  const n = Number(t.replace(/\./g, ''));
  return n >= de && n <= ate ? n : null;
}
/** O número no campo: 7.5 → "7,5"; nulo → em branco. */
export const noCampo = (n: number | null): string => (n === null ? '' : String(n).replace('.', ','));

export const GARANTIA_ATE = 120;
export const BTU_MINIMO = 1_000;
export const BTU_MAXIMO = 600_000;
/** Até 3 anos em dias, ou até 10 anos em meses. */
export const PRAZO_ATE: Record<UnidadeDoPrazo, number> = { dia: 1_095, mes: 120 };

// ───────────────────────────────────────────── a ficha do aparelho ────────────────────────────────────────

/** O que a pessoa preenche na ficha. */
export interface CamposDaFicha {
  nome: string;
  tipo: TipoDeAparelho | '';
  marcaModelo: string;
  serie: string;
  compradoEm: string;
  garantiaMeses: string;
  btu: string;
  etiquetaRef: string | null;
}
export const FICHA_EM_BRANCO: CamposDaFicha = { nome: '', tipo: '', marcaModelo: '', serie: '', compradoEm: '', garantiaMeses: '', btu: '', etiquetaRef: null };
export const daFicha = (e: EdicaoDoAparelho): CamposDaFicha => ({
  nome: e.nome,
  tipo: e.tipo,
  marcaModelo: e.marcaModelo ?? '',
  serie: e.serie ?? '',
  compradoEm: e.compradoEm ?? '',
  garantiaMeses: noCampo(e.garantiaMeses),
  btu: noCampo(e.btu),
  etiquetaRef: e.etiquetaRef,
});

/** O que a leitura da foto propôs entra só no campo que está em branco: o que a pessoa escreveu não é trocado. */
export function comALeitura(c: CamposDaFicha, l: LeituraDaEtiqueta): CamposDaFicha {
  return {
    ...c,
    etiquetaRef: l.etiquetaRef,
    marcaModelo: c.marcaModelo.trim() || !l.marcaModelo ? c.marcaModelo : l.marcaModelo,
    serie: c.serie.trim() || !l.serie ? c.serie : l.serie,
    btu: c.btu.trim() || l.btu === null ? c.btu : noCampo(l.btu),
  };
}

/** O que falta para guardar a ficha; nulo = pode ir. */
export function faltaNaFicha(c: CamposDaFicha, pedePotencia: boolean): string | null {
  if (c.nome.trim().length < 2) return 'Dê um nome ao aparelho.';
  if (!c.tipo) return 'Escolha o tipo.';
  if (c.marcaModelo.trim().length === 1) return 'Escreva a marca e o modelo inteiros, ou deixe em branco.';
  if (c.serie.trim().length === 1) return 'Escreva o número de série inteiro, ou deixe em branco.';
  if (lerInteiro(c.garantiaMeses, 0, GARANTIA_ATE) === null) return 'A garantia vai de 0 a 120 meses. Em branco, ela fica por informar.';
  if (pedePotencia && lerInteiro(c.btu, BTU_MINIMO, BTU_MAXIMO) === null) return 'Confira a potência: o ar-condicionado traz um número como 12.000 BTU/h.';
  return null;
}

/** A ficha como o servidor a guarda. */
function valoresDaFicha(c: CamposDaFicha, pedePotencia: boolean) {
  return {
    marcaModelo: c.marcaModelo.trim() || null,
    serie: c.serie.trim() || null,
    compradoEm: c.compradoEm || null,
    garantiaMeses: lerInteiro(c.garantiaMeses, 0, GARANTIA_ATE) ?? null,
    btu: pedePotencia ? (lerInteiro(c.btu, BTU_MINIMO, BTU_MAXIMO) ?? null) : null,
    etiquetaRef: c.etiquetaRef,
  };
}
const semNulos = <T extends object>(o: T): { [K in keyof T]?: NonNullable<T[K]> } =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null)) as { [K in keyof T]?: NonNullable<T[K]> };

export const corpoDoAparelhoNovo = (id: string, lojaId: string, c: CamposDaFicha, pedePotencia: boolean) => ({
  id,
  lojaId,
  nome: c.nome.trim(),
  tipo: c.tipo as TipoDeAparelho,
  ...semNulos(valoresDaFicha(c, pedePotencia)),
});
/** Só o que mudou, com a versão que a tela leu; nulo = nada mudou. */
export function corpoDoAparelhoMudado(versao: string, antes: EdicaoDoAparelho, c: CamposDaFicha, pedePotencia: boolean) {
  const agora = valoresDaFicha(c, pedePotencia);
  const mudou = {
    ...(c.nome.trim() !== antes.nome ? { nome: c.nome.trim() } : {}),
    ...(c.tipo !== antes.tipo ? { tipo: c.tipo as TipoDeAparelho } : {}),
    ...(Object.fromEntries(Object.entries(agora).filter(([k, v]) => v !== antes[k as keyof typeof agora])) as Partial<typeof agora>),
  };
  // A potência que sai junto com o tipo já é tirada pelo servidor.
  if ('tipo' in mudou && !pedePotencia) delete mudou.btu;
  return Object.keys(mudou).length ? { versao, ...mudou } : null;
}

// ───────────────────────────────────────────── a manutenção da agenda ───────────────────────────────────────

/** De onde vem o prazo, no formulário. "Ainda não sei" = fica sem data; "como está" = o gravado, quando a lista de agora já não o traz. */
export type EscolhaDoPrazo = OrigemDoPrazo | 'nao_sei' | 'como_esta';

/** O que a pessoa preenche na manutenção. */
export interface CamposDoServico {
  /** Vazio = da loja, sem um aparelho da lista. */
  aparelhoId: string;
  chave: string;
  nome: string;
  que: string;
  prazo: EscolhaDoPrazo | '';
  prazoN: string;
  prazoUnidade: UnidadeDoPrazo;
  empresa: boolean;
  empresaNome: string;
  folga: string;
  ultimaEm: string;
  cabe: string;
  tem: string;
  porDia: string;
  papelId: string;
}
export const SERVICO_EM_BRANCO: CamposDoServico = {
  aparelhoId: '',
  chave: '',
  nome: '',
  que: '',
  prazo: '',
  prazoN: '',
  prazoUnidade: 'mes',
  empresa: false,
  empresaNome: '',
  folga: '',
  ultimaEm: '',
  cabe: '',
  tem: '',
  porDia: '',
  papelId: '',
};
type Prazo = { prazoN: number | null; prazoUnidade: UnidadeDoPrazo | null };
export const mesmoPrazo = (a: Prazo, b: Prazo): boolean => a.prazoN === b.prazoN && a.prazoUnidade === b.prazoUnidade;
const daPessoa = (o: EscolhaDoPrazo | '' | null): o is 'manual' | 'loja' => o === 'manual' || o === 'loja';

/** O gravado, no formulário. `s` = o que se oferece para este serviço agora: a regra que mudou de número deixa de ser a da lista. */
export const doServico = (e: EdicaoDoServico, s: ServicoOferecido): CamposDoServico => ({
  aparelhoId: e.aparelhoId ?? '',
  chave: e.chave,
  nome: e.nome,
  que: e.que,
  prazo: !e.origem ? 'nao_sei' : daPessoa(e.origem) || s.prazos.some((p) => p.origem === e.origem && mesmoPrazo(p, e)) ? e.origem : 'como_esta',
  prazoN: daPessoa(e.origem) ? noCampo(e.prazoN) : '',
  prazoUnidade: e.prazoUnidade ?? 'mes',
  empresa: e.empresa,
  empresaNome: e.empresaNome ?? '',
  folga: noCampo(e.folga),
  ultimaEm: e.ultimaEm ?? '',
  cabe: noCampo(e.cabe),
  tem: noCampo(e.tem),
  porDia: noCampo(e.porDia),
  papelId: e.papelId ?? '',
});
/** O que a troca do serviço traz pronto: o nome, quem costuma fazer e a folga. O prazo, quem escolhe é a pessoa. */
export const comOServico = (c: CamposDoServico, s: ServicoOferecido): CamposDoServico => ({
  ...SERVICO_EM_BRANCO,
  aparelhoId: c.aparelhoId,
  chave: s.chave,
  nome: c.aparelhoId ? '' : s.nome,
  empresa: s.empresa,
  folga: String(s.folga),
  ultimaEm: c.ultimaEm,
});

/** O número da pessoa, ou o que está escrito na regra e na referência. Nulo = sem prazo. */
function prazoEscolhido(c: CamposDoServico, s: ServicoOferecido): { origem: OrigemDoPrazo; prazoN: number; prazoUnidade: UnidadeDoPrazo } | null {
  if (daPessoa(c.prazo)) {
    const n = lerInteiro(c.prazoN, 1, PRAZO_ATE[c.prazoUnidade]);
    return typeof n === 'number' ? { origem: c.prazo, prazoN: n, prazoUnidade: c.prazoUnidade } : null;
  }
  const da = s.prazos.find((p) => p.origem === c.prazo);
  return da ? { origem: da.origem, prazoN: da.prazoN, prazoUnidade: da.prazoUnidade } : null;
}

/** O que falta para guardar a manutenção; nulo = pode ir. */
export function faltaNoServico(c: CamposDoServico, s: ServicoOferecido | null, o: { deAparelho: boolean; folgaMaxima: number }): string | null {
  if (!s) return 'Escolha o serviço.';
  if (!o.deAparelho && c.nome.trim().length < 2) return 'Diga o que vai ser cuidado.';
  if (s.escreve && c.que.trim().length < 2) return 'Diga qual é o serviço.';
  if (s.quandoEncher) {
    const [cabe, tem, porDia] = [lerLitros(c.cabe), lerLitros(c.tem, true), lerLitros(c.porDia)];
    if ([cabe, tem, porDia].includes(null)) return 'Escreva os litros só com o número. Exemplo: 50 ou 7,5.';
    if (typeof cabe === 'number' && typeof tem === 'number' && tem > cabe) return 'Tem mais do que cabe: confira os dois números.';
  } else {
    if (!c.prazo) return 'Diga de quanto em quanto tempo, ou que ainda não sabe.';
    if (daPessoa(c.prazo) && !prazoEscolhido(c, s)) return 'Confira o prazo: até 1.095 dias (3 anos), ou até 120 meses (10 anos).';
  }
  if (c.empresa) {
    if (c.empresaNome.trim().length === 1) return 'Escreva o nome inteiro da empresa, ou deixe em branco.';
    if (typeof lerInteiro(c.folga, 1, o.folgaMaxima) !== 'number') return `Confira quantos dias antes chamar a empresa: de 1 a ${o.folgaMaxima}.`;
  }
  return null;
}

/** O cadastro como o servidor o guarda. */
function valoresDoServico(c: CamposDoServico, s: ServicoOferecido, folgaMaxima: number) {
  const oleo = s.quandoEncher;
  return {
    prazo: oleo ? null : prazoEscolhido(c, s),
    empresa: c.empresa,
    empresaNome: (c.empresa && c.empresaNome.trim()) || null,
    folga: c.empresa ? (lerInteiro(c.folga, 1, folgaMaxima) ?? null) : null,
    ultimaEm: c.ultimaEm || null,
    cabe: oleo ? (lerLitros(c.cabe) ?? null) : null,
    tem: oleo ? (lerLitros(c.tem, true) ?? null) : null,
    porDia: oleo ? (lerLitros(c.porDia) ?? null) : null,
  };
}

export function corpoDoServicoNovo(id: string, lojaId: string, c: CamposDoServico, s: ServicoOferecido, folgaMaxima: number) {
  const { prazo, empresa, ...resto } = valoresDoServico(c, s, folgaMaxima);
  return {
    id,
    lojaId,
    chave: s.chave,
    empresa,
    ...(c.aparelhoId ? { aparelhoId: c.aparelhoId } : { nome: c.nome.trim() }),
    ...(s.escreve ? { que: c.que.trim() } : {}),
    ...(prazo ?? {}),
    ...semNulos(resto),
  };
}

/** Só o que mudou, com a versão que a tela leu; nulo = nada mudou. */
export function corpoDoServicoMudado(versao: string, antes: EdicaoDoServico, c: CamposDoServico, s: ServicoOferecido, folgaMaxima: number) {
  const { prazo, empresa, folga, ...agora } = valoresDoServico(c, s, folgaMaxima);
  const mesmo = c.prazo === 'como_esta' || (prazo ? prazo.origem === antes.origem && mesmoPrazo(prazo, antes) : antes.origem === null);
  const mudou = {
    ...(!antes.aparelhoId && c.nome.trim() !== antes.nome ? { nome: c.nome.trim() } : {}),
    ...(s.escreve && c.que.trim() !== antes.que ? { que: c.que.trim() } : {}),
    ...(s.quandoEncher || mesmo ? {} : (prazo ?? { origem: null })),
    ...(empresa !== antes.empresa ? { empresa } : {}),
    ...(folga !== null && (folga !== antes.folga || !antes.empresa) ? { folga } : {}),
    ...(Object.fromEntries(Object.entries(agora).filter(([k, v]) => v !== antes[k as keyof typeof agora] && !(k === 'empresaNome' && !empresa))) as Partial<typeof agora>),
    ...((c.papelId || null) !== antes.papelId ? { papelId: c.papelId || null } : {}),
  };
  return Object.keys(mudou).length ? { versao, ...mudou } : null;
}

/** O prazo menor que o Regem propôs, aceito pela pessoa: quem escolhe continua sendo a loja (MT-4). */
export const corpoDaProposta = (versao: string, p: Pick<PrazoProposto, 'prazoN' | 'prazoUnidade'>) => ({ versao, origem: 'loja' as const, prazoN: p.prazoN, prazoUnidade: p.prazoUnidade });

// ───────────────────────────────────────────── as anotações ────────────────────────────────────────────

/** `reais`: o que o campo de moeda devolve ("450.00"), só quando uma empresa fez. */
export const corpoDoFeito = (p: { id: string; versao: string; dia: string; quemFez: string; reais: string; fotoRef: string | null; nota: string }) => ({
  id: p.id,
  versao: p.versao,
  dia: p.dia,
  ...(p.quemFez.trim() ? { quemFez: p.quemFez.trim() } : {}),
  ...(p.reais ? { valorCentavos: Math.round(Number(p.reais) * 100) } : {}),
  ...(p.fotoRef ? { fotoRef: p.fotoRef } : {}),
  ...(p.nota.trim() ? { nota: p.nota.trim() } : {}),
});
/** Uma nota de uma letra só não diz nada, e o servidor a recusa. */
export const notaCurta = (nota: string): boolean => nota.trim().length === 1;
/** O valor que cabe: até um milhão de reais. */
export const VALOR_ATE = 1_000_000;

// ───────────────────────────────────────────── os ajustes ─────────────────────────────────────────────

const CAMPOS_DOS_AJUSTES = ['lembrar', 'folgaEquipe', 'prazoCurto', 'gerenteVeValor', 'tarefas'] as const;
/** Só os ajustes que mudaram, com a versão que a tela leu; nulo = nada mudou. */
export function corpoDosAjustes(lojaId: string, antes: AjustesDaManutencao, agora: AjustesDaManutencao) {
  const mudou = CAMPOS_DOS_AJUSTES.filter((k) => JSON.stringify(antes[k]) !== JSON.stringify(agora[k]));
  return mudou.length ? { versao: antes.versao, lojaId, ...(Object.fromEntries(mudou.map((k) => [k, agora[k]])) as Partial<Omit<AjustesDaManutencao, 'versao'>>) } : null;
}
/** Os ajustes nos controles da tela: um valor em cada um, com a lista de tarefas escrita em JSON. */
export const nosCampos = (a: AjustesDaManutencao): Record<Exclude<keyof AjustesDaManutencao, 'versao'>, string | boolean> => ({
  lembrar: a.lembrar,
  folgaEquipe: String(a.folgaEquipe),
  prazoCurto: a.prazoCurto,
  gerenteVeValor: a.gerenteVeValor,
  tarefas: JSON.stringify(a.tarefas),
});
export const lerLista = (v: unknown): string[] => (typeof v === 'string' && v ? (JSON.parse(v) as string[]) : []);
export const dosCampos = (versao: string, v: Readonly<Record<string, unknown>>): AjustesDaManutencao => ({
  versao,
  lembrar: v.lembrar === true,
  folgaEquipe: Number(v.folgaEquipe),
  prazoCurto: v.prazoCurto as PrazoCurto,
  gerenteVeValor: v.gerenteVeValor === true,
  tarefas: lerLista(v.tarefas),
});
