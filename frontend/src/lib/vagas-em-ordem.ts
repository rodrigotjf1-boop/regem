// AS VAGAS EM ORDEM (protótipo `mockups/regem-campanhas-e-vagas.html`, vista "As vagas"; fase CV4; mig 664): os tipos do que o servidor manda e as
// frases da parte "Vagas abertas" de Pessoas › Candidatos. Só funções, sem leitura nem relógio: o "hoje" é o do servidor. Nenhuma conta da ordem
// nasce aqui: a nota, a situação e o porquê vêm prontos, e a tela não recebe idade, sexo, endereço nem foto de ninguém. O `npm run
// check:vagas-em-ordem` compara os tipos com as respostas gravadas do serviço.
import { comMaiuscula, emLista, quantos, type Tom } from './conciliacao';
import type { PinDaPagina } from './mister-link';

/** A chave da peça em `/modulos/meus`: desligada, a parte "Vagas abertas" não existe. */
export const CHAVE_DAS_VAGAS = 'vagas_em_ordem';

// ─── o que o servidor manda ──────────────────────────────────────────────

export type SituacaoNaOrdem = 'ver' | 'semexp' | 'parte' | 'semdado' | 'fora' | 'trava';
export type AndamentoDaFicha = 'entrevista' | 'nao_pode' | 'por_mandar' | 'convite_sem_resposta' | 'convidada' | 'respondida' | 'sem_resposta' | 'nova';
export type Peso = 'iguais' | 'experiencia' | 'horario';
export type Lembrete = 'vespera' | 'duas_horas' | 'os_dois';
export type Lugar = 'catho' | 'infojobs' | 'sine';

export interface AjustesDasVagas { peso: Peso; diasSemResposta: number; lembrete: Lembrete; versao: number }
export interface LojaDaTela { id: string; nome: string; temPagina: boolean }
export interface QuemChamar { id: string; nome: string; experiencia: string }
export interface VagaNaTela {
  id: string;
  funcao: string;
  nome: string;
  lojaId: string;
  loja: string;
  dias: string[];
  entrada: string;
  saida: string;
  /** "Sexta a domingo, das 18:00 às 02:00". */
  quando: string;
  /** Há quantos dias. */
  abertaHa: number;
  fichas: number;
  /** Têm experiência e podem no horário inteiro. */
  prontas: number;
  chamar: QuemChamar[];
  pagina: { noAr: boolean; fichas: number };
  /** As fichas da conversa pelo WhatsApp da loja. */
  conversa: number;
  lugares: Array<{ codigo: Lugar; nome: string; fichas: number }>;
  /** Quantas pessoas do banco de talentos dá para avisar desta vaga. */
  banco: number;
  versao: number;
}
export interface FichaNaTela {
  id: string;
  vagaId: string;
  nome: string;
  vaga: string;
  loja: string;
  experiencia: string;
  horario: string;
  situacao: SituacaoNaOrdem;
  nomeDaSituacao: string;
  nota: number;
  de: number;
  andamento: AndamentoDaFicha;
  /** Está esperando a loja. */
  espera: boolean;
  onde: string;
  /** Tem um texto escrito para a IA. Só marca: não muda a ordem. */
  marcada: boolean;
  podeConvidar: boolean;
}
export interface HorarioNaTela { id: string; lojaId: string; dia: string; hora: string; escrito: string; quem: { id: string; nome: string } | null }
export interface CaminhoDaVaga { passos: Array<{ nome: string; n: number }>; pararamNoMeio: number; naConducao: number; frase: string | null }
export interface FuncaoParaAbrir { lojaId: string; funcao: string; nome: string }
export interface TelaDasVagas {
  ligada: true;
  presidente: boolean;
  hoje: string;
  lojas: LojaDaTela[];
  ajustes: AjustesDasVagas;
  vagas: VagaNaTela[];
  /** Abertas na Página de vagas, ainda sem os dias e o horário. */
  semHorario: Array<{ lojaId: string; loja: string; funcao: string; nome: string }>;
  paraAbrir: FuncaoParaAbrir[];
  fichas: FichaNaTela[];
  horarios: HorarioNaTela[];
  /** Só o presidente recebe: soma as lojas. */
  caminho: CaminhoDaVaga | null;
}

export interface LinhaDoPorque { oque: string; resposta: string; pontos: number; de: number }
export interface TrechoParaAIa { de: number; ate: number }
export interface FichaAberta extends FichaNaTela {
  porque: LinhaDoPorque[];
  entraNaOrdem: boolean;
  dias: number;
  diasSemResposta: number;
  entrevista: string | null;
  escreveu: Array<{ onde: string; texto: string; marcas: TrechoParaAIa[] }>;
  pediuPessoa: boolean;
  saiuDasMensagens: boolean;
  convite: { id: string; porMandar: boolean; lembreteAMao: boolean } | null;
  /** Por que não entra na ordem: a lei na vaga da noite, ou a idade que a Página de vagas pede. */
  trava: { titulo: string; texto: string } | null;
  /** O recado que sai se ninguém mudar o texto. */
  resposta: string;
}

export interface TextosDaVaga {
  versao: number;
  texto: string;
  pronto: string;
  letras: number;
  lugares: Array<{ codigo: Lugar; nome: string; texto: string; link: string | null }>;
}
export interface ConviteFeito { id: string; candidatoId: string; nome: string; saiu: boolean; waMe: string | null }
/** O aviso ao banco de talentos: quantas pessoas, quanto custa e quanto cabe no teto do mês. Só o presidente recebe. */
export interface AvisoAoBanco {
  pessoas: number;
  /** Já estão na fila desta vaga. */
  naFila: number;
  custoCentavos: number;
  /** Quanto ainda cabe no mês. Nulo: a empresa não escolheu o teto. */
  livreCentavos: number | null;
  /** Por que não sai agora pelo número de marketing. Nulo: sai. */
  motivo: string | null;
  /** O que se escreve para mandar: "enviar 34". */
  frase: string;
  pin: PinDaPagina;
}
/** `avisa`: quem convidou recebe o aviso da escolha pelo Mister. */
export interface Convidadas { convites: ConviteFeito[]; fora: Array<{ candidatoId: string; nome: string; motivo: string }>; livres: number; avisa: boolean }

// ─── a página em que a pessoa escolhe o horário ──────────────────────────

export interface PaginaDaEscolha {
  situacao: 'escolher' | 'marcado' | 'avisado' | 'encerrado';
  empresa: string | null;
  loja: string | null;
  vaga: string | null;
  quando: string | null;
  /** O primeiro nome de quem convidou. */
  com: string | null;
  marcado: string | null;
  horarios: Array<{ id: string; escrito: string }>;
}

// ─── as situações, na ordem da lista ─────────────────────────────────────

export const SITUACOES: readonly { sit: SituacaoNaOrdem; nome: string; tom: Tom }[] = [
  { sit: 'ver', nome: 'Ver primeiro', tom: 'ok' },
  { sit: 'semexp', nome: 'Sem experiência', tom: 'info' },
  { sit: 'parte', nome: 'Só parte dos dias', tom: 'aviso' },
  { sit: 'semdado', nome: 'Falta saber o horário', tom: 'aviso' },
  { sit: 'fora', nome: 'Não pode no horário', tom: 'neutro' },
  { sit: 'trava', nome: 'A lei não deixa', tom: 'critico' },
];
/** O nome no filtro é o que as fichas mostram. A trava tem mais de um motivo: com os dois na lista, vale o que elas têm em comum. */
export function nomeNoFiltro(sit: SituacaoNaOrdem, fichas: readonly Pick<FichaNaTela, 'situacao' | 'nomeDaSituacao'>[]): string {
  const nomes = new Set(fichas.filter((f) => f.situacao === sit).map((f) => f.nomeDaSituacao));
  return nomes.size === 1 ? [...nomes][0] : nomes.size ? 'Menos de 18 anos' : (SITUACOES.find((s) => s.sit === sit)?.nome ?? '');
}
export const tomDaSituacao = (s: SituacaoNaOrdem): Tom => SITUACOES.find((x) => x.sit === s)?.tom ?? 'neutro';

/** O que já não vale na tela: fecha o diálogo e lê de novo. */
export const PEDE_RELER: ReadonlySet<string> = new Set([
  'VAGA_MUDOU', 'VAGA_NAO_ENCONTRADA', 'FICHA_NAO_ENCONTRADA', 'NINGUEM_PARA_CONVIDAR', 'CONVITE_MUDOU', 'CONVITE_NAO_ENCONTRADO', 'HORARIO_TOMADO', 'HORARIO_NAO_ENCONTRADO', 'JA_ABERTA',
  'PEDIDO_USADO', 'BANCO_MUDOU', 'NINGUEM_PARA_AVISAR', 'PEDIU_PARA_SAIR',
]);

// ─── as contas da porta ──────────────────────────────────────────────────

export const LETRAS_DO_RECADO = 600;
export const LETRAS_DO_CONVITE = 10;
export const LETRAS_DA_RESPOSTA = 2;
export const MAIS_CONVITES_POR_VEZ = 20;
export const MAIS_HORARIOS_POR_VEZ = 8;
export const MINUTOS_DA_CONVERSA = 30;
export const DIAS_A_FRENTE = 60;

export const DIAS_DA_SEMANA: readonly { dia: string; curto: string; nome: string }[] = [
  { dia: 'seg', curto: 'Seg', nome: 'segunda' }, { dia: 'ter', curto: 'Ter', nome: 'terça' }, { dia: 'qua', curto: 'Qua', nome: 'quarta' }, { dia: 'qui', curto: 'Qui', nome: 'quinta' },
  { dia: 'sex', curto: 'Sex', nome: 'sexta' }, { dia: 'sab', curto: 'Sáb', nome: 'sábado' }, { dia: 'dom', curto: 'Dom', nome: 'domingo' },
];
/** Os dias marcados na ordem da semana, como a porta os recebe. */
export const naOrdemDaSemana = (dias: readonly string[]): string[] => DIAS_DA_SEMANA.map((d) => d.dia).filter((d) => dias.includes(d));
export const horaValida = (h: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(h);

/** O que falta para guardar os dias e o horário da vaga, ou nulo. */
export function faltaNoHorario(v: { dias: readonly string[]; entrada: string; saida: string }): string | null {
  if (!v.dias.length) return 'Marque os dias da vaga.';
  if (!horaValida(v.entrada) || !horaValida(v.saida)) return 'Diga a que horas começa e a que horas termina.';
  if (v.entrada === v.saida) return 'A hora de sair precisa ser diferente da de entrar.';
  return null;
}

/** Soma dias a uma data `AAAA-MM-DD`, sem fuso no meio. */
export const maisDias = (dia: string, n: number): string => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// ─── as frases ───────────────────────────────────────────────────────────

export const haDias = (n: number): string => (n <= 0 ? 'hoje' : n === 1 ? 'ontem' : `há ${n} dias`);
export const pessoas = (n: number): string => quantos(n, 'pessoa', 'pessoas');
export const fichas = (n: number): string => quantos(n, 'ficha', 'fichas');
export const nomeDaVaga = (v: { nome: string; loja: string }): string => `${v.nome}, ${v.loja}`;
export const lojasDaTela = (t: Pick<TelaDasVagas, 'lojas'>): string => (t.lojas.length === 1 ? t.lojas[0].nome : t.lojas.length === 2 ? 'As duas lojas' : `As ${t.lojas.length} lojas`);

/** "5 pessoas têm experiência e podem no horário inteiro." */
export function quemEstaPronto(v: Pick<VagaNaTela, 'fichas' | 'prontas'>): { quantas: string; resto: string } {
  if (!v.fichas) return { quantas: 'Nenhuma ficha', resto: ' chegou para esta vaga ainda.' };
  if (!v.prontas) return { quantas: 'Ninguém', resto: ' com experiência na função pode no horário inteiro.' };
  return { quantas: pessoas(v.prontas), resto: v.prontas === 1 ? ' tem experiência e pode no horário inteiro.' : ' têm experiência e podem no horário inteiro.' };
}
/** "Falta chamar 4." */
export const faltaChamar = (v: Pick<VagaNaTela, 'prontas' | 'chamar'>): string | null => (!v.prontas ? null : v.chamar.length ? `Falta chamar ${v.chamar.length}.` : 'Você já chamou todas.');

/** O alto da gaveta: o que esta ficha pede agora. A lei vem antes de tudo; o texto para a IA, antes do resto. */
export function topoDaFicha(f: FichaAberta): { tom: Tom; titulo: string; texto: string } {
  if (f.trava) return { tom: 'critico', ...f.trava };
  if (f.entrevista) return { tom: 'info', titulo: 'Entrevista marcada', texto: `${comMaiuscula(f.entrevista)}.` };
  switch (f.andamento) {
    case 'nao_pode':
      return { tom: 'aviso', titulo: 'Avisou que não pode ir', texto: 'O horário voltou para as outras pessoas. Convide de novo para ela escolher outro.' };
    case 'por_mandar':
      return { tom: 'aviso', titulo: 'Convite pronto, falta mandar', texto: 'A conversa com ela não está aberta no número da loja. Mande do seu WhatsApp.' };
    case 'convite_sem_resposta':
      return { tom: 'aviso', titulo: `Não respondeu ao convite de ${f.dias} dias atrás`, texto: 'Convide de novo, ou chame outra pessoa.' };
    case 'convidada':
      return { tom: 'info', titulo: `Convite mandado ${haDias(f.dias)}`, texto: 'Falta a pessoa escolher o horário.' };
    case 'respondida':
      return { tom: 'info', titulo: `Respondida ${haDias(f.dias)}`, texto: 'Você já falou com esta pessoa.' };
    case 'sem_resposta':
      return { tom: 'aviso', titulo: `Sem resposta há ${f.dias} dias`, texto: 'Quem demora a responder perde a pessoa para outra loja.' };
    default:
      return { tom: 'info', titulo: `Chegou ${haDias(f.dias)}`, texto: `Ainda dentro do prazo de ${f.diasSemResposta} dias.` };
  }
}

/** O texto em pedaços, com os escritos para a IA marcados. */
export function emPedacos(texto: string, marcas: readonly TrechoParaAIa[]): Array<{ texto: string; marcado: boolean }> {
  const pedacos: Array<{ texto: string; marcado: boolean }> = [];
  let ate = 0;
  for (const m of [...marcas].sort((a, b) => a.de - b.de)) {
    const de = Math.max(ate, m.de);
    if (m.ate <= de) continue;
    if (de > ate) pedacos.push({ texto: texto.slice(ate, de), marcado: false });
    pedacos.push({ texto: texto.slice(de, m.ate), marcado: true });
    ate = m.ate;
  }
  if (ate < texto.length) pedacos.push({ texto: texto.slice(ate), marcado: false });
  return pedacos;
}

/** "Vão junto os 4 horários livres. Quem responde primeiro escolhe primeiro." */
export const vaoJunto = (livres: number): string =>
  livres === 1 ? 'Vai junto o horário livre. Só uma pessoa fica com ele.' : `Vão junto os ${livres} horários livres. Quem responde primeiro escolhe primeiro.`;

/** Quem ficou de fora do convite, e por quê: "Ariel: já tem entrevista marcada." */
export const quemFicouDeFora = (fora: Convidadas['fora']): string[] => fora.map((f) => (f.nome ? `${f.nome}: ${f.motivo.charAt(0).toLowerCase()}${f.motivo.slice(1)}` : f.motivo));

/** O recado de quando todos os convites saíram pelo número da loja. Só promete o aviso a quem o recebe. */
export function conviteMandado(n: number, avisa: boolean): string {
  const saiu = n === 1 ? 'Convite mandado.' : `${n} convites mandados.`;
  if (avisa) return `${saiu} Eu aviso no WhatsApp quando ${n === 1 ? 'a pessoa escolher' : 'escolherem'}.`;
  return `${saiu} ${n === 1 ? 'O horário que a pessoa escolher aparece' : 'Os horários que escolherem aparecem'} aqui, em "Os horários de entrevista".`;
}

/** O tamanho da barra de cada passo, sobre o primeiro: o menor ainda se vê. */
export const larguraDoPasso = (n: number, primeiro: number): number => (primeiro > 0 ? Math.min(100, Math.max(1, Math.round((n * 100) / primeiro))) : 0);

/** As funções que dá para abrir numa loja. */
export const funcoesDaLoja = (t: Pick<TelaDasVagas, 'paraAbrir'>, lojaId: string): FuncaoParaAbrir[] => t.paraAbrir.filter((f) => f.lojaId === lojaId);

/** Fechar a última vaga da loja tira a Página de vagas do ar. */
export const ehAUltima = (t: Pick<TelaDasVagas, 'vagas' | 'semHorario'>, v: Pick<VagaNaTela, 'id' | 'lojaId' | 'funcao'>): boolean =>
  !t.vagas.some((x) => x.lojaId === v.lojaId && x.id !== v.id) && !t.semHorario.some((s) => s.lojaId === v.lojaId && s.funcao !== v.funcao);

/** "Loja Centro e Loja Norte ainda não têm a Página de vagas." */
export function semAPagina(lojas: readonly LojaDaTela[]): string | null {
  const nomes = lojas.filter((l) => !l.temPagina).map((l) => l.nome);
  return nomes.length ? `${emLista(nomes)} ainda não ${nomes.length === 1 ? 'tem' : 'têm'} a Página de vagas.` : null;
}

// ─── os ajustes ──────────────────────────────────────────────────────────

export const PESOS: readonly { v: Peso; rotulo: string }[] = [
  { v: 'iguais', rotulo: 'Experiência e horário iguais' }, { v: 'experiencia', rotulo: 'A experiência' }, { v: 'horario', rotulo: 'O horário' },
];
export const DIAS_SEM_RESPOSTA = [2, 3, 5] as const;
export const LEMBRETES: readonly { v: Lembrete; rotulo: string }[] = [
  { v: 'vespera', rotulo: 'Na véspera' }, { v: 'duas_horas', rotulo: '2 horas antes' }, { v: 'os_dois', rotulo: 'Na véspera e 2 horas antes' },
];
