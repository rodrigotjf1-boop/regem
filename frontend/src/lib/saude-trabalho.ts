// SAÚDE E SEGURANÇA DO TRABALHO (protótipo `mockups/regem-saude-e-seguranca.html`; migs 632 e 642): as formas do que o servidor devolve e os
// textos fixos das telas. A situação, a frase, o selo, os botões que valem agora e os dias que cada campo aceita chegam prontos. A única conta
// daqui é a do "O próximo fica para", a mesma do servidor (`npm run check:saude-trabalho` compara as duas). O que é da loja está em
// `saude-loja.ts`, e os acidentes em `saude-acidentes.ts`.
//
// Só datas: não há tipo, campo nem texto daqui para o resultado de um exame ou para o motivo de um afastamento.
import type { ForaDaLista, OndeFica } from './prazos-pessoas';

export type Tom = 'crit' | 'warn' | 'ok';
export interface Faixa { tom: Tom; titulo: string; texto: string }
export interface Selo { tom: Tom | 'info' | 'neu'; texto: string }
/** Um botão que vale agora. `alvo`: aquilo de que ele fala, conforme o que ele faz. */
export interface BotaoNaTela<F extends string> { fazer: F; rotulo: string; alvo: string | null; destaque: boolean }
/** Uma linha com os botões dela: na gaveta da pessoa, na da loja e no caso do acidente. */
export interface LinhaNaTela<F extends string> { chave: string; titulo: string; texto: string; selo: Selo | null; botoes: BotaoNaTela<F>[] }
export type Situacao = 'antes' | 'vence' | 'falta' | 'ok';
export type Grupo = 'cozinha' | 'limpeza' | 'moto' | 'salao';
export type Maquina = 'moedor' | 'serra_fita' | 'amaciador';
export type Treino = 'extintor' | Maquina;
export type TipoDeExame = 'entrada' | 'rotina' | 'volta' | 'mudanca' | 'saida';
export type MotivoDaTroca = 'furou' | 'rasgou' | 'quebrou' | 'gastou' | 'perdeu' | 'tamanho';
export type OrigemDoPrazo = 'programa' | 'seguro';
export type ComoConfirma = 'celular' | 'papel';

// ─── A lista ────────────────────────────────────────────────────────────────

/**
 * `ver`: a gaveta da pessoa. `marcar`: a mensagem à clínica. `saida`: a gaveta de quem saiu. `grupos`: dizer o que cada função pede.
 * `acidente`: o caso (`caso`), na parte "Acidentes".
 */
export interface PedeVoce {
  chave: string;
  titulo: string;
  texto: string;
  fazer: 'ver' | 'marcar' | 'saida' | 'grupos' | 'acidente';
  pessoas: string[];
  loja: string | null;
  caso?: string;
}
export interface GrupoNaTela { grupo: Grupo; nome: string; selo: string; deOnde: string; equipamento: string[]; maquinas: string[]; funcoes: string[] }
export interface LinhaDaPessoa {
  id: string;
  nome: string;
  funcao: string;
  loja: string;
  situacao: Situacao;
  selo: Selo;
  frase: string;
  /** `data`: `vale` é um dia, e não o que falta para saber dele. */
  exame: { vale: string; data: boolean; ultimo: string };
  treinos: string;
  equipamento: string;
}
export interface ListaDaEquipe {
  hoje: string;
  presidente: boolean;
  /** Falso para quem só lê (o suporte da DMS). */
  podeGravar: boolean;
  lojas: { id: string; nome: string }[];
  faixa: Faixa | null;
  pede: PedeVoce[];
  cadaFuncao: GrupoNaTela[];
  contagem: Record<Situacao | 'todos', number>;
  linhas: LinhaDaPessoa[];
  /** Sem filtro: quantas pessoas há, e de quantas ninguém disse nem uma data de exame. */
  datas: { pessoas: number; semNenhuma: number };
  foraDaLista: ForaDaLista[];
}

// ─── A gaveta da pessoa ─────────────────────────────────────────────────────

export type Fazer =
  | 'marcar' | 'exame' | 'mudanca' | 'treino' | 'extintor' | 'pedir' | 'entrega' | 'trocar' | 'nao_trocar' | 'desfazer' | 'ver_papel' | 'mandar_papel';
/** `alvo`: a anotação ("treino/<id>"), o treino, a peça, a entrega ou o papel, conforme o que o botão faz. */
export type Botao = BotaoNaTela<Fazer>;
export type LinhaDaGaveta = LinhaNaTela<Fazer>;
export interface DadoDaGaveta { rotulo: string; valor: string; sub: string | null }
/** `ultima`: o dia da última entrega da peça à pessoa. Nula: ela ainda não tem. */
export interface PecaParaEntregar { nome: string; protecao: boolean; trocar: MotivoDaTroca | null; ultima: string | null }
export interface DialogosDaPessoa {
  confirma: ComoConfirma;
  exame: { de: string; ate: string; tipos: { tipo: TipoDeExame; nome: string; meses: number | null }[] };
  mudanca: { de: string; ate: string; dia: string | null; funcaoId: string | null; funcoes: { id: string; nome: string; grupo: string | null }[] };
  treino: { de: string; ate: string; treinos: { treino: Treino; nome: string }[] };
  entrega: { de: string; ate: string; pecas: PecaParaEntregar[]; motivos: { motivo: MotivoDaTroca; nome: string }[] };
  extintor: { linhas: string[] };
}
export interface GavetaDaPessoa {
  id: string;
  nome: string;
  funcao: string;
  loja: string;
  /** O estado que a pessoa viu: vai de volta em toda gravação. */
  versao: string;
  topo: Faixa;
  soLe: string | null;
  exame: { dados: DadoDaGaveta[]; mudanca: LinhaDaGaveta | null; anotados: LinhaDaGaveta[] };
  treinos: LinhaDaGaveta[];
  equipamento: LinhaDaGaveta[];
  esperando: { quantos: number; texto: string; botao: Botao | null } | null;
  pe: Botao[];
  dialogos: DialogosDaPessoa | null;
}

/** `anotacao`: para mandar a foto do papel da mesma anotação. `gaveta` nula: a pessoa saiu da equipe. */
export interface Anotado { feito: string; repetido: boolean; anotacao: string | null; gaveta: GavetaDaPessoa | null }
/** Para o celular da pessoa. `mandou` falso: `feito` diz por que não foi. */
export interface Mandado { mandou: boolean; feito: string; gaveta: GavetaDaPessoa | null }
export type QueSeAnota = 'exame' | 'mudanca' | 'treino' | 'entrega';

// ─── As datas, a clínica e os grupos ────────────────────────────────────────

export interface DatasNaTela {
  /** Quem ainda não tem data nenhuma, com os dias que cada um aceita. */
  pessoas: { id: string; nome: string; funcao: string; loja: string; de: string; ate: string }[];
  prontas: number;
  /** De quantos quem anota é o presidente. */
  comOPresidente: number;
}
export interface DatasGravadas extends DatasNaTela { feito: string; gravadas: number; repetido: boolean }

export interface PedidoNaTela {
  numero: number;
  versao: string;
  clinica: { nome: string; porOnde: 'whatsapp' | 'email' } | null;
  /** O que falta para mandar, e onde se resolve. */
  falta: { texto: string; rota: string | null } | null;
  de: string;
  ate: string;
  dia: string;
  dica: string;
  mensagem: string;
  /** "enviar 12". */
  confirma: string;
}
/** `abrir`: a conversa com a mensagem escrita. Quem manda é a pessoa, no WhatsApp ou no e-mail dela. */
export interface PedidoMandado { feito: string; repetido: boolean; abrir: string }

export interface GrupoParaMudar {
  grupo: Grupo;
  nome: string;
  meses: number;
  origem: OrigemDoPrazo;
  /** Sem o programa de riscos, o prazo não passa disto. */
  mesesSemPrograma: number;
  maquinas: Maquina[];
  equipamento: string[];
  versao: string;
}
export interface FuncaoNaTela { id: string; nome: string; grupo: Grupo | null; pessoas: number }
export interface FuncoesNaTela { funcoes: FuncaoNaTela[]; grupos: GrupoParaMudar[] }

// ─── Os ajustes ─────────────────────────────────────────────────────────────

export interface ValoresDosAjustes {
  lembrar: boolean;
  avisar: '45_15_3' | '30_7' | '15';
  exames: 'programa' | 'anual';
  maquinas: 'anual' | 'dois_anos' | 'quando_mudar';
  confirma: ComoConfirma;
  guardarAnos: 2 | 5 | 20;
  maquinaSoTreinado: boolean;
  lembrarPausa: boolean;
  gerenteVeAcidentes: boolean;
  segurarPressa: boolean;
  /** Onde a equipe reclama de assédio ou de medo, por fora do Regem. Nulo: a loja ainda não cadastrou. */
  canalDenuncia: string | null;
}
export interface ClinicaDaLoja {
  loja: string;
  nomeDaLoja: string;
  /** `telefone`: só os algarismos, com o 55. Um dos dois contatos, o outro nulo. */
  clinica: { nome: string; telefone: string | null; email: string | null } | null;
  versao: string;
}
/** `prazoDoAcidente`: como está o aviso do prazo de comunicar, e onde se liga e desliga. Sem o `onde`, ele não se desliga. */
export interface AjustesNaTela { versao: string; valores: ValoresDosAjustes; clinicas: ClinicaDaLoja[]; prazoDoAcidente: { texto: string; onde: OndeFica | null } }

// ─── O que só a própria pessoa confirma ─────────────────────────────────────

/** `nomeacao`: ser a pessoa da prevenção. `aviso`: a ciência do aviso do mural. */
export interface ItemParaConfirmar { que: 'treino' | 'entrega' | 'nomeacao' | 'aviso'; id: string; titulo: string; texto: string; licao: string[] | null; botao: string }
export interface ParaEla { itens: ItemParaConfirmar[] }
export interface Confirmou { itens: ItemParaConfirmar[]; feito: string; repetida: boolean }

// ─── Os textos fixos ────────────────────────────────────────────────────────

/** Na ordem da lista: primeiro quem precisa do exame antes. */
export const SITUACOES: readonly { situacao: Situacao; nome: string; tom?: 'critico' | 'aviso' }[] = [
  { situacao: 'antes', nome: 'Exame antes', tom: 'critico' },
  { situacao: 'vence', nome: 'Vence logo', tom: 'aviso' },
  { situacao: 'falta', nome: 'Falta algo', tom: 'aviso' },
  { situacao: 'ok', nome: 'Em dia' },
];
export const MAQUINAS: readonly { maquina: Maquina; nome: string }[] = [
  { maquina: 'moedor', nome: 'Moedor de carne' },
  { maquina: 'serra_fita', nome: 'Serra fita' },
  { maquina: 'amaciador', nome: 'Amaciador de bife' },
];
export const ORIGENS: readonly { v: OrigemDoPrazo; rotulo: string }[] = [
  { v: 'programa', rotulo: 'Do programa de riscos' },
  { v: 'seguro', rotulo: 'O caminho mais seguro, sem o programa' },
];

// ─── Os limites da porta (`dto/saude-trabalho.dto.ts`): o check compara cada um ───

/** O nome de quem ensinou, de 2 a 60 letras. */
export const QUEM_ENSINOU = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]{1,59}$/u;
/** O nome de uma peça que o grupo pede, de 2 a 40. */
export const NOME_DA_PECA = /^[\p{L}\p{M}\d][\p{L}\p{M}\d .,'’/()°-]{1,39}$/u;
export const LIMITES = {
  pecasDoGrupo: 20, pessoasNaMensagem: 30, datasPorVez: 500, funcoesPorVez: 200, unidades: 50, prazoMenor: 1, prazoMaior: 24, busca: 80,
  nomeDaClinica: 80, telefoneDaClinica: 30, emailDaClinica: 120, canalMenor: 4, canalMaior: 200,
} as const;

/** Onde cada coisa fica, como o menu escreve. */
export const ONDE_FICA = {
  equipe: { texto: 'Pessoas › Saúde e segurança', rota: '/saude-trabalho' },
  ajustes: { texto: 'Configurações › Saúde e segurança', rota: '/config/saude' },
} as const;

/** `n` meses depois de um dia: 31/08 + 6 meses = 28/02, o último dia do mês. A mesma conta do servidor (`vencimento-regras.ts`). */
export function somarMeses(dia: string, n: number): string {
  const [a, m, d] = dia.split('-').map(Number);
  const total = a * 12 + (m - 1) + n;
  const ano = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const dois = (x: number) => String(x).padStart(2, '0');
  return `${String(ano).padStart(4, '0')}-${dois(mes)}-${dois(Math.min(d, ultimo))}`;
}

/** "Luva térmica, avental e bota": só a primeira guarda a maiúscula. */
export function juntar(nomes: readonly string[]): string {
  const l = nomes.map((n, i) => (i ? n.charAt(0).toLowerCase() + n.slice(1) : n));
  return l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`;
}
