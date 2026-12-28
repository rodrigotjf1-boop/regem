// AS MEDIDAS DA COZINHA NAS TELAS (fase S1 da "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`): o que o
// servidor devolve, as contas do grau que a tela faz antes de mandar e os corpos de cada chamada. Sem importar nada: o
// `npm run check:cozinha` carrega este arquivo sozinho e compara as contas e as formas com as do servidor (`cozinha-contas.ts`,
// `cozinha-tela.ts` e o DTO, em `backend/src/modules/cozinha/`).
//
// Quem decide é sempre o servidor. A tela repete a conta do grau por causa do aparelho sem rede: é ali que a pessoa ainda está na frente do
// visor, e o sinal de menos esquecido tem de ser perguntado na hora, e não quando a medida subir.

// ───────────────────────────────────────────── o que o servidor devolve ─────────────────────────────────────────────

export type TipoDeEquipamento = 'frio' | 'gelo' | 'quente' | 'balcao_frio';
export type SituacaoDoEquipamento = 'fora' | 'faltou' | 'agora' | 'ok' | 'tarde';
export type SituacaoDoEsfriamento = 'esfriando' | 'chegou' | 'passou';
export type DestinoDaComida = 'segue' | 'separei' | 'descartei';
export type TipoDoOleo = 'trocou' | 'filtrou' | 'nada';
export type Tom = 'crit' | 'warn' | 'ok' | 'info';

/** O limite de uma medida. `exclui` = o próprio número já está fora ("abaixo de 5 °C"). */
export interface Limite {
  valor: number;
  exclui: boolean;
}
export interface TextoComFonte {
  texto: string;
  fontes: string[];
}
export interface FaixaDaTela {
  tom: Tom;
  titulo: string;
  texto: string | null;
  linhas: { nome: string; texto: string }[];
}
export interface EquipamentoNaTela {
  id: string;
  nome: string;
  tipo: TipoDeEquipamento;
  vezes: string;
  temDeFicar: string;
  limite: Limite;
  situacao: SituacaoDoEquipamento;
  rotulo: string;
  detalhe: string;
  grau: string | null;
  quem: string;
  exemplo: string;
}
export interface LinhaDeHoje {
  id: string;
  hora: string;
  situacao: 'fora' | 'ok' | 'branco' | 'agora' | 'espera';
  rotulo: string | null;
  texto: string;
  grau: string | null;
  valor: number | null;
  nota: string | null;
  origem: string | null;
  foto: string | null;
  podeCorrigir: boolean;
}
/** A comida que estava dentro: o que a regra diz, quem decide e as três respostas (SA-6). */
export interface Comida {
  regra: TextoComFonte;
  quemDecide: string;
  destinos: { id: string; nome: string }[];
}
/** O que vai para Tarefas › Manutenção, já escrito. */
export interface PedidoDeConserto {
  titulo: string;
  descricao: string;
  equipamentoRef: string;
  aparelhoId: string;
}
export interface GavetaDoEquipamento {
  equipamento: EquipamentoNaTela;
  loja: string;
  topo: { tom: Tom; titulo: string; texto: string | null };
  conferir: readonly string[];
  comida: (Comida & { medidaId: string; feito: string | null }) | null;
  conserto: { titulo: string; texto: string; aberto: string | null; pedido: PedidoDeConserto } | null;
  hoje: LinhaDeHoje[];
  antes: { id: string; quando: string; grau: string; texto: string }[];
  regra: TextoComFonte & { vem: string | null };
}
export interface EsfriamentoNaTela {
  id: string;
  nome: string;
  situacao: SituacaoDoEsfriamento;
  texto: string;
  alvo: string;
  resta: string;
  linhas: { nome: string; valor: string }[];
  dica: string;
  comida: Comida | null;
  podeCancelar: boolean;
}
export interface OleoNaTela {
  texto: string;
  situacao: 'passou' | 'dentro' | 'sem_costume';
  rotulo: string | null;
  pergunta: string;
  opcoes: { id: string; nome: string; texto: string }[];
  regra: string;
  insumo: { nome: string; unidade: string } | null;
}
export interface AmostraNaTela {
  id: string;
  titulo: string;
  texto: string;
  pratos: string[];
  podeDescartar: boolean;
}
export interface ResumoDaPlanilha {
  mes: string;
  titulo: string;
  loja: string;
  pedidas: number;
  feitas: number;
  emBranco: number;
  foraDaFaixa: number;
  resumo: string;
  fica: string;
  guardar: { tempo: string; regra: string };
}
export interface PlanilhaNaTela extends ResumoDaPlanilha {
  brancos: { nome: string; quando: string }[];
  foras: { nome: string; quando: string; grau: string; texto: string }[];
}
export interface LinhaDoRegistro {
  id: string;
  nome: string;
  quando: string;
  texto: string;
}

export interface Nomeado {
  id: string;
  nome: string;
}
/** O fuso dá a hora da medida que ainda está guardada no aparelho. */
export interface LojaNaTela extends Nomeado {
  fuso: string;
}
export interface Quem {
  id: string;
  nome: string | null;
}

export interface AbaDaCozinha {
  agora: number;
  hoje: string;
  eu: Quem;
  loja: LojaNaTela;
  lojas: Nomeado[];
  ligada: boolean;
  podeMudar: boolean;
  deNovoMinutos: number;
  aviso: { texto: string; desde: string; faltam: number; norma: string; endereco: string } | null;
  avisoDaRotina: string | null;
  faixa: FaixaDaTela | null;
  situacoes: { id: 'todos' | SituacaoDoEquipamento; nome: string; quantos: number }[];
  equipamentos: EquipamentoNaTela[];
  naCozinha: { esfriando: EsfriamentoNaTela[]; oleo: OleoNaTela | null; amostras: AmostraNaTela[]; amostra: (TextoComFonte & { gramas: number; horas: number }) | null } | null;
  planilha: ResumoDaPlanilha | null;
}
export type EquipamentoAberto = GavetaDoEquipamento & { agora: number; fuso: string; ligada: boolean; emUso: boolean; podeMudar: boolean; deNovoMinutos: number };
export type PlanilhaAberta = PlanilhaNaTela & {
  hoje: string;
  lojaId: string;
  meses: Nomeado[];
  registros: { esfriaram: LinhaDoRegistro[]; oleo: LinhaDoRegistro[]; amostras: LinhaDoRegistro[] };
};
export type TurnoDaCozinha =
  | { ligada: false }
  | { ligada: true; escolhaALoja: true; lojas: string[] }
  | {
      ligada: true;
      escolhaALoja: false;
      agora: number;
      eu: Quem;
      loja: LojaNaTela;
      deNovoMinutos: number;
      equipamentos: EquipamentoNaTela[];
      esfriando: EsfriamentoNaTela[];
      faixa: FaixaDaTela | null;
    };

/** O que o KDS abre no "Anotar" e no "Abrir". */
export type AlvoDaMedida = 'aparelho' | 'esfriamento';
export type PainelDaMedida = {
  agora: number;
  loja: LojaNaTela;
  ligada: boolean;
  deNovoMinutos: number;
  equipe: { id: string; nome: string; noTurno: boolean }[];
  eu: string | null;
} & (
  | ({ alvo: 'aparelho'; emUso: boolean } & Pick<GavetaDoEquipamento, 'equipamento' | 'topo' | 'conferir' | 'comida'>)
  | { alvo: 'esfriamento'; esfriamento: EsfriamentoNaTela }
);

export interface AjustesDaCozinha {
  versao: string;
  ligada: boolean;
  horasFrio: string[];
  expostoMinutos: number;
  deNovoMinutos: number;
  frioMax: number | null;
  guardarDias: number;
  oleoProdutos: string[];
  oleoInsumoId: string | null;
  amostra: boolean;
  avisarEtiqueta: boolean;
  frasePacote: boolean;
  /** A impressora da etiqueta do pacote; nula = a frase sai na via do pedido. */
  pacoteImpressoraId: string | null;
}
export interface EquipamentoNoCadastro {
  id: string;
  nome: string;
  tipo: TipoDeEquipamento;
  nomeDoTipo: string;
  emUso: boolean;
  versao: string;
  horas: string[];
  temDeFicar: string;
  horasProprias: string[] | null;
  limite: number | null;
  servicoDe: string | null;
  servicoAte: string | null;
}
export interface AjustesNaTela {
  loja: Nomeado;
  lojas: Nomeado[];
  hoje: string;
  aviso: AbaDaCozinha['aviso'];
  ajustes: AjustesDaCozinha;
  mudado: { por: string | null; dia: string; hora: string } | null;
  opcoes: {
    vezes: { vezes: number; nome: string; horas: string[] }[];
    minimoDeVezes: number | null;
    minimoQueVem: { vezes: number; desde: string } | null;
    geladeira: { valor: number | null; nome: string; nota: string | null }[];
    guardar: { dias: number; nome: string }[];
    guardarRegra: string;
    amostra: (TextoComFonte & { gramas: number; horas: number }) | null;
    /** O que a regra dali diz do pacote da entrega, e onde a etiqueta dele pode sair. Ausente na leitura da API anterior a este grupo. */
    pacote?: TextoComFonte & { obrigatoria: boolean; ajuda: string; impressoras: (Nomeado & { emUso: boolean })[] };
    tipos: { id: TipoDeEquipamento; nome: string; exposto: boolean; temDeFicar: string; regra: TextoComFonte }[];
  };
  equipamentos: EquipamentoNoCadastro[];
  oleo: { produtos: Nomeado[]; insumo: (Nomeado & { unidade: string }) | null };
}
export interface Achado extends Nomeado {
  nota: string | null;
  unidade: string;
}

/** A resposta de cada anotação. `repetida` = o servidor já a tinha (a resposta de antes se perdeu no caminho). */
export interface Anotado {
  id: string;
  repetida: boolean;
  texto: string;
}
export type MedidaAnotada = Anotado & { fora: boolean; grau: string };
export type OleoAnotado = Anotado & { estoque: { baixou: boolean; motivo: string | null } | null };
export interface LeituraDaFoto {
  fotoRef: string;
  lido: number | null;
  motivo: string;
  texto: string;
}

// ───────────────────────────────────────────── as cores e as palavras ────────────────────────

/** Os tons das peças da tela (`Faixa` e `Selo`). */
export const TOM_DA_FAIXA = { crit: 'critico', warn: 'aviso', ok: 'ok', info: 'info' } as const satisfies Record<Tom, string>;
export const TOM_DA_SITUACAO = { fora: 'critico', faltou: 'aviso', agora: 'info', ok: 'ok', tarde: 'neutro' } as const satisfies Record<SituacaoDoEquipamento, string>;
export const TOM_DA_LINHA = { fora: 'critico', ok: 'ok', branco: 'aviso', agora: 'info', espera: 'neutro' } as const satisfies Record<LinhaDeHoje['situacao'], string>;
export const TOM_DO_QUE_ESFRIA = { esfriando: 'info', chegou: 'ok', passou: 'critico' } as const satisfies Record<SituacaoDoEsfriamento, string>;

/** O nome no meio da frase: "Anotar: geladeira dos molhos". A sigla ("BK 2") e o nome próprio de uma letra ficam como estão. */
export const emFrase = (nome: string): string => (/^\p{Lu}\p{Ll}/u.test(nome) ? nome.charAt(0).toLowerCase() + nome.slice(1) : nome);

// ───────────────────────────────────────────── o número do visor ─────────────────────────────────────────────

/** O que o visor de um equipamento de cozinha pode marcar. */
export const GRAU_MINIMO = -60;
export const GRAU_MAXIMO = 300;

const decimos = (v: number): number => Math.round(v * 10);

/** "3,8 °C", "−18 °C" (com o sinal de menos de verdade, que não quebra a linha). */
export function grau(v: number): string {
  const n = Math.abs(decimos(v)) / 10;
  return `${decimos(v) < 0 ? '−' : ''}${String(n).replace('.', ',')} °C`;
}

/** O número que a pessoa digitou ou a foto trouxe: vírgula ou ponto, uma casa, com ou sem "°C". `null` = não é um número. */
export function lerGrau(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && Math.abs(v * 10 - decimos(v)) < 1e-6 ? decimos(v) / 10 : null;
  if (typeof v !== 'string') return null;
  const t = v
    .trim()
    .replace(/\s*(°|º)?\s*c$/i, '')
    .replace(/[−–—]/g, '-')
    .replace(/^\+/, '')
    .replace(/\s+/g, '')
    .replace(',', '.');
  if (!/^-?\d{1,3}(\.\d)?$/.test(t)) return null;
  const n = Number(t);
  return n === 0 ? 0 : n;
}

export type RecusaDoGrau = {
  code: 'GRAU_INVALIDO' | 'GRAU_IMPOSSIVEL' | 'GRAU_SEM_SINAL' | 'GRAU_ESTRANHO';
  message: string;
  /** A pessoa pode responder "é isso mesmo" (o freezer que parou marca 18 °C de verdade). */
  confirmavel: boolean;
};

/** O número pode ser gravado? O que parece engano volta com a pergunta. `tipo` nulo = a comida que está esfriando. */
export function conferirGrau(tipo: TipoDeEquipamento | null, v: unknown, confirmado = false): { valor: number } | { recusa: RecusaDoGrau } {
  const valor = lerGrau(v);
  if (valor === null)
    return { recusa: { code: 'GRAU_INVALIDO', message: 'Escreva só o número que está no visor, com até uma casa. Exemplo: 3,8.', confirmavel: false } };
  if (valor < GRAU_MINIMO || valor > GRAU_MAXIMO)
    return {
      recusa: { code: 'GRAU_IMPOSSIVEL', message: `Confira o número: o visor marca entre ${grau(GRAU_MINIMO)} e ${grau(GRAU_MAXIMO)}.`, confirmavel: false },
    };
  if (confirmado || !tipo) return { valor };
  if (tipo === 'gelo' && valor > 0)
    return { recusa: { code: 'GRAU_SEM_SINAL', message: `Faltou o sinal de menos? Você escreveu ${grau(valor)}. No freezer, o visor costuma marcar ${grau(-valor)}.`, confirmavel: true } };
  if (tipo === 'quente' && valor < 0)
    return { recusa: { code: 'GRAU_ESTRANHO', message: `O sinal de menos está certo? Você escreveu ${grau(valor)}.`, confirmavel: true } };
  if ((tipo === 'frio' || tipo === 'balcao_frio') && valor >= 30)
    return { recusa: { code: 'GRAU_ESTRANHO', message: `Faltou a vírgula? Você escreveu ${grau(valor)}.`, confirmavel: true } };
  return { valor };
}

export function foraDaFaixa(tipo: TipoDeEquipamento, limite: Limite, valor: number): boolean {
  const d = decimos(valor) - decimos(limite.valor);
  if (d === 0) return limite.exclui;
  return tipo === 'quente' ? d < 0 : d > 0;
}

/** O que cabe no campo do visor: números, uma vírgula com uma casa e o sinal de menos na frente. */
export function limparGrau(texto: string): string {
  const t = texto.replace(/[−–—]/g, '-').replace(/\./g, ',').replace(/[^\d,-]/g, '');
  const menos = t.startsWith('-') ? '-' : '';
  const [inteiro, ...casas] = t.replace(/-/g, '').split(',');
  return `${menos}${inteiro.slice(0, 3)}${casas.length ? `,${casas.join('').slice(0, 1)}` : ''}`;
}
/** O teclado de números do celular não tem o sinal de menos: um botão ao lado do campo troca. */
export const trocarOSinal = (texto: string): string => (texto.startsWith('-') ? texto.slice(1) : `-${texto}`);
/** O grau como a pessoa o escreveria no campo: "-18,5". */
export const noCampo = (v: number): string => String(decimos(v) / 10).replace('.', ',');

/** O que se diz enquanto a pessoa digita. Fora da faixa, a medida entra assim mesmo: o que muda é que o Regem pede outra. */
export function aoDigitar(e: Pick<EquipamentoNaTela, 'tipo' | 'limite'>, valor: number, deNovoAs: string): { tom: 'critico' | 'ok'; titulo: string; texto: string | null } {
  return foraDaFaixa(e.tipo, e.limite, valor)
    ? { tom: 'critico', titulo: 'Fora da faixa', texto: `Anoto assim mesmo e peço outra medida às ${deNovoAs}.` }
    : { tom: 'ok', titulo: 'Na faixa', texto: null };
}
/** A medida que ficou neste aparelho. `deNovoAs` = ela está fora da faixa: sem o servidor, quem diz a hora de medir de novo é a tela. */
export const aoGuardar = (deNovoAs: string | null): string =>
  `Guardado neste aparelho, com a hora de agora. Sobe sozinho quando a conexão voltar.${deNovoAs ? ` Está fora da faixa: meça de novo às ${deNovoAs}.` : ''}`;

// ───────────────────────────────────────────── o que se mede ─────────────────────────────────────────────

export interface AlvoDeMedir {
  alvo: AlvoDaMedida;
  id: string;
  nome: string;
  /** Nulos na comida que está esfriando: ela não tem faixa, tem o tempo. */
  tipo: TipoDeEquipamento | null;
  limite: Limite | null;
  pergunta: string;
  exemplo: string;
  linhas: { nome: string; valor: string }[];
  dica: string | null;
}
export const medirEquipamento = (e: EquipamentoNaTela): AlvoDeMedir => ({
  alvo: 'aparelho',
  id: e.id,
  nome: e.nome,
  tipo: e.tipo,
  limite: e.limite,
  pergunta: 'Quanto marca o visor?',
  exemplo: e.exemplo,
  linhas: [{ nome: 'Tem de ficar', valor: e.temDeFicar }],
  dica: null,
});
export const medirOQueEsfria = (x: EsfriamentoNaTela): AlvoDeMedir => ({
  alvo: 'esfriamento',
  id: x.id,
  nome: x.nome,
  tipo: null,
  limite: null,
  pergunta: 'Quanto marca agora?',
  exemplo: '14',
  linhas: x.linhas,
  dica: x.dica,
});

// ───────────────────────────────────────────── os corpos ─────────────────────────────────────────────

/** Uma medida pronta para ir ao servidor, ou para esperar a rede neste aparelho. */
export interface MedidaParaMandar {
  id: string;
  alvo: AlvoDaMedida;
  alvoId: string;
  /** O que a pessoa escreveu. */
  valor: string;
  /** O que a foto propôs; nulo = sem foto, ou a foto não deu para ler. */
  lido: number | null;
  fotoRef: string | null;
  /** Ela respondeu "é isso mesmo" à pergunta do sinal ou da vírgula. */
  confirmado: boolean;
}
/** Na tela, quem mede é quem está nela, e a hora é a do servidor: `quemId` só vai pelo KDS, ou quando a medida esperou a rede. */
export interface QuemEQuando {
  quemId?: string;
  medidoEm?: string;
  margemMs?: number;
}
export function corpoDaMedida(m: MedidaParaMandar, q: QuemEQuando = {}) {
  return {
    id: m.id,
    ...(m.alvo === 'esfriamento' ? { esfriamentoId: m.alvoId } : { equipamentoId: m.alvoId }),
    valor: m.valor,
    ...(m.fotoRef ? { fotoRef: m.fotoRef } : {}),
    ...(m.fotoRef && m.lido !== null ? { lido: m.lido } : {}),
    ...(m.confirmado ? { confirmado: true } : {}),
    ...(q.quemId ? { quemId: q.quemId } : {}),
    ...(q.medidoEm !== undefined && q.margemMs !== undefined ? { medidoEm: q.medidoEm, margemMs: q.margemMs } : {}),
  };
}

/** O que se fez da comida: o destino, o que a pessoa escreveu, ou os dois. */
export interface OQueSeFez {
  id: string;
  /** A medida que ficou fora, ou a comida que passou do tempo de esfriar. */
  medidaId?: string;
  esfriamentoId?: string;
  destino?: DestinoDaComida;
  nota?: string;
  /** Só pelo KDS. */
  quemId?: string;
}
export function corpoDaDecisao(d: OQueSeFez) {
  const nota = d.nota?.trim();
  return {
    id: d.id,
    ...(d.medidaId ? { medidaId: d.medidaId } : { esfriamentoId: d.esfriamentoId }),
    ...(d.destino ? { destino: d.destino } : {}),
    ...(nota ? { nota } : {}),
    ...(d.quemId ? { quemId: d.quemId } : {}),
  };
}

/** Os pratos do almoço, um por linha (ou separados por vírgula), sem repetir. */
export function lerPratos(texto: string): string[] {
  const vistos = new Set<string>();
  return texto
    .split(/[\n,;]+/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p && !vistos.has(p.toLowerCase()) && !!vistos.add(p.toLowerCase()));
}
export function problemaDosPratos(pratos: readonly string[]): string | null {
  if (!pratos.length) return 'Escreva pelo menos um prato.';
  if (pratos.length > 60) return 'São até 60 pratos por vez.';
  const curto = pratos.find((p) => p.length < 2);
  if (curto) return `Escreva o nome inteiro: "${curto}".`;
  const comprido = pratos.find((p) => p.length > 60);
  return comprido ? `Encurte o nome: "${comprido.slice(0, 40)}…" passa de 60 letras.` : null;
}

/** A quantidade de óleo que entrou: até 3 casas, maior que zero. `undefined` = em branco (não mexe no estoque); `null` = não é número. */
export function lerQuantidade(texto: string): number | null | undefined {
  const t = texto.trim().replace(',', '.');
  if (!t) return undefined;
  if (!/^\d{1,6}(\.\d{1,3})?$/.test(t)) return null;
  const n = Number(t);
  return n > 0 && n <= 100_000 ? n : null;
}

// ───────────────────────────────────────────── os ajustes ─────────────────────────────────────────────

export const ehHora = (v: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const minutosDe = (h: string): number => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
/** Na ordem do turno, que começa às 05:00: a da madrugada é a última. */
export const naOrdemDoTurno = (horas: readonly string[]): string[] => [...new Set(horas)].sort((a, b) => ((minutosDe(a) + 1140) % 1440) - ((minutosDe(b) + 1140) % 1440));
export const mesmasHoras = (a: readonly string[], b: readonly string[]): boolean => naOrdemDoTurno(a).join() === naOrdemDoTurno(b).join();

/** O que falta para salvar as horas; nulo = estão boas. As mesmas conferências do servidor. */
export function problemaDasHoras(horas: readonly string[], minimo: number | null): string | null {
  if (!horas.length) return 'Escolha pelo menos uma hora.';
  if (horas.some((h) => !ehHora(h))) return 'Complete a hora que está em branco.';
  if (new Set(horas).size !== horas.length) return 'Há uma hora repetida.';
  if (minimo !== null && horas.length < minimo) return `A regra de São Paulo pede pelo menos ${minimo} medidas por dia.`;
  const h = naOrdemDoTurno(horas);
  for (let i = 0; i < h.length; i++)
    for (let k = i + 1; k < h.length; k++) {
      const d = Math.abs(minutosDe(h[i]) - minutosDe(h[k]));
      if (Math.min(d, 1440 - d) < 60) return `Deixe pelo menos 1 hora entre uma medida e outra: ${h[i]} e ${h[k]} estão perto demais.`;
    }
  return null;
}

/** O que a pessoa preenche na gaveta do equipamento. Horas vazias = as da loja; faixa vazia = a da regra. */
export interface CadastroDoEquipamento {
  nome: string;
  tipo: TipoDeEquipamento | '';
  proprias: boolean;
  horas: string[];
  servicoDe: string;
  servicoAte: string;
  limite: string;
}
export const CADASTRO_EM_BRANCO: CadastroDoEquipamento = { nome: '', tipo: '', proprias: false, horas: [], servicoDe: '', servicoAte: '', limite: '' };
export const doCadastro = (e: EquipamentoNoCadastro): CadastroDoEquipamento => ({
  nome: e.nome,
  tipo: e.tipo,
  proprias: e.horasProprias !== null,
  horas: e.horasProprias ?? [],
  servicoDe: e.servicoDe ?? '',
  servicoAte: e.servicoAte ?? '',
  limite: e.limite === null ? '' : noCampo(e.limite),
});
export const ehExposto = (tipo: string): boolean => tipo === 'quente' || tipo === 'balcao_frio';

/** O que falta para salvar o equipamento; nulo = pode ir. A faixa mais frouxa do que a regra quem recusa é o servidor, com o motivo. */
export function faltaNoEquipamento(c: CadastroDoEquipamento, minimoDeVezes: number | null): string | null {
  if (c.nome.trim().length < 2) return 'Dê um nome ao equipamento.';
  if (!c.tipo) return 'Escolha o tipo.';
  if (c.proprias) {
    const horas = problemaDasHoras(c.horas, ehExposto(c.tipo) ? null : minimoDeVezes);
    if (horas) return horas;
  }
  if (ehExposto(c.tipo)) {
    if (!!c.servicoDe !== !!c.servicoAte) return 'Diga o começo e o fim do serviço.';
    if (!c.proprias && !c.servicoDe) return 'Diga o começo e o fim do serviço, ou as horas de medir.';
    if (c.servicoDe && c.servicoDe === c.servicoAte) return 'O começo e o fim do serviço são a mesma hora.';
  }
  if (c.limite.trim() && lerGrau(c.limite) === null) return 'Escreva a faixa só com o número. Exemplo: 4.';
  return null;
}

/** As escolhas próprias como o servidor as guarda: nulo = o da loja, ou o da regra. */
function escolhasDe(c: CadastroDoEquipamento) {
  const exposto = ehExposto(c.tipo);
  return {
    horas: c.proprias ? naOrdemDoTurno(c.horas) : null,
    limite: c.limite.trim() ? lerGrau(c.limite) : null,
    servicoDe: exposto && c.servicoDe ? c.servicoDe : null,
    servicoAte: exposto && c.servicoAte ? c.servicoAte : null,
  };
}
export function corpoDoEquipamentoNovo(id: string, lojaId: string, c: CadastroDoEquipamento) {
  const { horas, limite, servicoDe, servicoAte } = escolhasDe(c);
  return {
    id,
    lojaId,
    nome: c.nome.trim(),
    tipo: c.tipo as TipoDeEquipamento,
    ...(horas ? { horas } : {}),
    ...(limite !== null ? { limite } : {}),
    ...(servicoDe ? { servicoDe } : {}),
    ...(servicoAte ? { servicoAte } : {}),
  };
}
/** Só o que mudou; nulo = nada mudou. Trocar o tipo recomeça as escolhas próprias no servidor: aí vão todas. */
export function corpoDoEquipamentoMudado(antes: EquipamentoNoCadastro, c: CadastroDoEquipamento) {
  const agora = escolhasDe(c);
  const trocou = c.tipo !== antes.tipo;
  const horas = JSON.stringify(agora.horas) !== JSON.stringify(antes.horasProprias && naOrdemDoTurno(antes.horasProprias));
  const mudou = {
    ...(c.nome.trim() !== antes.nome ? { nome: c.nome.trim() } : {}),
    ...(trocou ? { tipo: c.tipo as TipoDeEquipamento } : {}),
    ...(trocou || horas ? { horas: agora.horas } : {}),
    ...(trocou || agora.limite !== antes.limite ? { limite: agora.limite } : {}),
    ...(trocou || agora.servicoDe !== antes.servicoDe ? { servicoDe: agora.servicoDe } : {}),
    ...(trocou || agora.servicoAte !== antes.servicoAte ? { servicoAte: agora.servicoAte } : {}),
  };
  return Object.keys(mudou).length ? { versao: antes.versao, ...mudou } : null;
}

const CAMPOS_DOS_AJUSTES = [
  'ligada',
  'horasFrio',
  'expostoMinutos',
  'deNovoMinutos',
  'frioMax',
  'guardarDias',
  'oleoProdutos',
  'oleoInsumoId',
  'amostra',
  'avisarEtiqueta',
  'frasePacote',
  'pacoteImpressoraId',
] as const;
/** Só os ajustes que mudaram, com a versão que a tela leu; nulo = nada mudou. O que a leitura não trouxe a tela não mostrou: não vai. */
export function corpoDosAjustes(lojaId: string, antes: AjustesDaCozinha, agora: AjustesDaCozinha) {
  const mudou = CAMPOS_DOS_AJUSTES.filter((k) => antes[k] !== undefined && JSON.stringify(antes[k]) !== JSON.stringify(agora[k]));
  return mudou.length ? { versao: antes.versao, lojaId, ...(Object.fromEntries(mudou.map((k) => [k, agora[k]])) as Partial<Omit<AjustesDaCozinha, 'versao'>>) } : null;
}

/** Os ajustes nos controles da tela: um valor em cada um, com as listas escritas em JSON e o "da regra" em branco. */
export type CamposDosAjustes = Record<Exclude<keyof AjustesDaCozinha, 'versao'>, string | boolean>;
export const nosCampos = (a: AjustesDaCozinha): CamposDosAjustes => ({
  ligada: a.ligada,
  horasFrio: JSON.stringify(naOrdemDoTurno(a.horasFrio)),
  expostoMinutos: String(a.expostoMinutos),
  deNovoMinutos: String(a.deNovoMinutos),
  frioMax: a.frioMax === null ? '' : String(a.frioMax),
  guardarDias: String(a.guardarDias),
  oleoProdutos: JSON.stringify(a.oleoProdutos),
  oleoInsumoId: a.oleoInsumoId ?? '',
  amostra: a.amostra,
  avisarEtiqueta: a.avisarEtiqueta,
  frasePacote: a.frasePacote,
  pacoteImpressoraId: a.pacoteImpressoraId ?? '',
});
export const lerLista = (v: unknown): string[] => (typeof v === 'string' && v ? (JSON.parse(v) as string[]) : []);
export const dosCampos = (versao: string, v: Readonly<Record<string, unknown>>): AjustesDaCozinha => ({
  versao,
  ligada: v.ligada === true,
  horasFrio: naOrdemDoTurno(lerLista(v.horasFrio)),
  expostoMinutos: Number(v.expostoMinutos),
  deNovoMinutos: Number(v.deNovoMinutos),
  frioMax: v.frioMax === '' ? null : Number(v.frioMax),
  guardarDias: Number(v.guardarDias),
  oleoProdutos: lerLista(v.oleoProdutos),
  oleoInsumoId: v.oleoInsumoId ? String(v.oleoInsumoId) : null,
  amostra: v.amostra === true,
  avisarEtiqueta: v.avisarEtiqueta === true,
  frasePacote: v.frasePacote === true,
  pacoteImpressoraId: v.pacoteImpressoraId ? String(v.pacoteImpressoraId) : null,
});
/** Chegou leitura nova com alteração na tela, ou a resposta do que foi salvo: o que a pessoa mexeu fica, e o resto passa a ser o de agora. */
export const juntarCampos = <T extends Readonly<Record<string, unknown>>>(naTela: T, antes: T, agora: T): T =>
  Object.fromEntries(Object.keys(agora).map((k) => [k, naTela[k] === antes[k] ? agora[k] : naTela[k]])) as T;

/** O nome do que foi escolhido no cadastro: o que a pessoa acabou de escolher vem antes do que já estava gravado. Nunca em branco. */
export const nomeDoEscolhido = (id: string, escolhidos: readonly Nomeado[], gravados: readonly Nomeado[], semNome: string): string =>
  [...escolhidos].reverse().concat(gravados).find((x) => x.id === id && x.nome)?.nome ?? semNome;

/** "10:00, 15:00 e 20:00". */
export const horasDitas = (horas: readonly string[]): string => (horas.length < 2 ? (horas[0] ?? '') : `${horas.slice(0, -1).join(', ')} e ${horas[horas.length - 1]}`);
