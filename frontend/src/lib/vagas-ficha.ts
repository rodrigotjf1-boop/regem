// VAGAS E CANDIDATOS (F1, mig 389) — as regras da ficha do candidato no NAVEGADOR: o que cada etapa pede, os nomes de
// cada opção (a tela da loja usa os mesmos) e o corpo que vai ao servidor. É espelho de `backend/src/modules/vagas/
// vagas.ts`: a tela avisa antes de enviar; quem decide é o servidor (mudou lá, muda aqui). Arquivo puro (sem React) —
// conferido por `scripts/check-vagas.mjs`.

export const SETOR_ROTULO: Record<string, string> = {
  chapa: '🔥 Chapa', fritadeira: '🍟 Fritadeira', montagem: '🍔 Montagem', producao: '🥬 Produção',
  atendimento: '🙋 Atendimento', delivery: '🛵 Delivery', nenhum: 'Ainda não tenho prática',
};
export const DIA_ROTULO: Record<string, string> = { seg: 'Seg', ter: 'Ter', qua: 'Qua', qui: 'Qui', sex: 'Sex', sab: 'Sáb', dom: 'Dom' };
export const DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];
export const TEMPO_ROTULO: Record<string, string> = { ate6m: 'Menos de 6 meses', '6m1a': '6 meses a 1 ano', '1a2a': '1 a 2 anos', '2a': 'Mais de 2 anos' };
export const VINCULO_ROTULO: Record<string, string> = { carteira: 'Carteira assinada', informal: 'Informal (sem carteira)' };
export const CARGO_ROTULO: Record<string, string> = { lider_turno: 'Líder de turno', supervisor: 'Supervisor(a)', gerente: 'Gerente', outro: 'Outro' };
export const EQUIPE_ROTULO: Record<string, string> = { ate5: 'Até 5', '6a15': '6 a 15', '16': 'Mais de 15' };
export const GRAU_ATUAL_ROTULO: Record<string, string> = {
  fundamental: 'Ensino fundamental', medio: 'Ensino médio', eja: 'Supletivo (EJA)', tecnico: 'Curso técnico', faculdade: 'Faculdade', pos: 'Pós-graduação',
};
export const GRAU_FINAL_ROTULO: Record<string, string> = {
  fund_inc: 'Fundamental incompleto', fund: 'Fundamental completo', medio_inc: 'Médio incompleto', medio: 'Médio completo',
  tecnico: 'Técnico completo', sup_inc: 'Faculdade incompleta', superior: 'Faculdade completa',
};
export const TURNO_ESTUDO_ROTULO: Record<string, string> = { manha: '☀️ Manhã', tarde: '🌤️ Tarde', noite: '🌙 Noite', ead: '💻 On-line (EAD)' };
export const MEIO_ROTULO: Record<string, string> = {
  publico: 'Ônibus, trem, metrô ou BRT', uber: 'Uber ou app de corrida', pe: 'A pé', bike: 'Bicicleta', proprio: 'Moto ou carro',
};
export const MEIO_ICONE: Record<string, string> = { publico: '🚌', uber: '🚗', pe: '🚶', bike: '🚲', proprio: '🏍️' };
export const UBER_ROTULO: Record<string, string> = {
  sem_onibus: 'Não passa ônibus perto', madrugada: 'Para voltar de madrugada', rapido: 'É mais rápido', seguranca: 'Por segurança', outro: 'Outro motivo',
};
export const COMECA_ROTULO: Record<string, string> = { imediato: 'Imediatamente', '15d': 'Em até 15 dias', '30d': 'Em até 30 dias', aviso: 'Depois do aviso prévio' };
// CI-14 (frente 1 da contratação): a ficha não pede mais o sexo, o nascimento, o CEP nem o endereço — só o bairro e o
// "18 anos ou mais?". Esses dados chegam só depois da decisão, pelo link da admissão.
export const ORIGEM_ROTULO: Record<string, string> = { qr_loja: 'QR code na loja', instagram: 'Instagram', whatsapp: 'WhatsApp', indicacao: 'Indicação', outro: 'Outro' };
export const CURSO_SITUACAO_ROTULO: Record<string, string> = { fazendo: 'Fazendo agora', concluido: 'Concluído', parou: 'Não terminei' };
export const SITUACAO_ROTULO: Record<string, string> = {
  pre_entrevista: 'Em pré-entrevista', novo: 'Novo', analise: 'Em análise', entrevista: 'Entrevista', aprovado: 'Aprovado', contratado: 'Contratado',
  banco: 'Banco de talentos', reprovado: 'Não seguiu',
};
/** A ordem das situações na lista (o protótipo): "Em pré-entrevista" primeiro, "Não seguiu" por último. */
export const ORDEM_DAS_SITUACOES = ['pre_entrevista', 'novo', 'analise', 'entrevista', 'aprovado', 'contratado', 'banco', 'reprovado'];
/** As situações que a mão põe pelo funil da ficha — as outras saem da conversa, da decisão com o PIN ou do "Contratar". */
export const SITUACOES_DA_MAO = ['novo', 'analise', 'entrevista', 'banco'];
/** Os nomes das funções que a página traz de fábrica — reserva da lista quando os ajustes da loja não carregam (presidente
 *  na visão da rede). Função criada pela loja, sem os ajustes à mão, vira o código legível. */
export const FUNCAO_PADRAO_ROTULO: Record<string, string> = {
  chapeiro: 'Chapeiro(a)', auxiliar: 'Auxiliar de cozinha', atendimento: 'Atendimento', supervisao: 'Supervisor(a) de cozinha', gerencia: 'Gerência',
};
const legivel = (codigo: string) => {
  const t = codigo.replace(/[-_]/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};
export function nomeDaFuncao(codigo: string, nomes: Record<string, string>): string {
  return nomes[codigo] ?? FUNCAO_PADRAO_ROTULO[codigo] ?? legivel(codigo);
}
/** De onde a ficha veio: o nome do QR da loja; sem QR, o caminho conhecido (robô, indicação, link) ou o código legível. */
export const ORIGEM_LINK_ROTULO: Record<string, string> = {
  robo: 'Robô do WhatsApp', indicacao: 'Indicação', link: 'Link da vaga', pre_entrevista: 'Pré-entrevista no WhatsApp',
  // Os sites de vagas do texto pronto (mig 664).
  catho: 'Catho', infojobs: 'InfoJobs', sine: 'Sine',
};
export function nomeDaOrigem(codigo: string | null, nomeDoQr: string | null | undefined): string {
  if (!codigo) return '';
  return nomeDoQr || ORIGEM_LINK_ROTULO[codigo] || legivel(codigo);
}

// CI-14: a distância da casa até a loja (F2, mig 397) não aparece mais em tela nenhuma — antes da decisão, nada de
// endereço nem distância. O servidor ainda mede a ficha antiga que tem o endereço, só no banco.
export const SUGESTOES_DE_CURSO =['Boas práticas / manipulação de alimentos', 'Cozinha', 'Atendimento ao cliente', 'Barista', 'Informática'];

export interface HorarioPublico { ativa: boolean; inicio: string; fim: string }
export interface PaginaPublica {
  /** Por onde pedir os dados da ficha, como a loja escolheu (Configurações › Dados e câmeras). */
  pedirDados?: { whatsapp: string | null; email: string | null } | null;
  loja: { nome: string; logoRef: string | null; logoEmoji: string | null };
  cores: { principal: string | null; destaque: string | null };
  pagina: {
    titulo: string;
    frase: string;
    funcoes: { codigo: string; nome: string; salario: string; lideranca: boolean }[];
    beneficios: string[];
    vagaFixa: boolean;
    horista: boolean;
    horarios: { '12x36': HorarioPublico; '5x2': HorarioPublico; horista: HorarioPublico & { dias: string[] } };
    idadeMinima: number;
    guardaMeses: number;
    perguntas: Record<string, boolean>;
  };
  termos: { guarda: string; comunicacao: { resumo: string; texto: string[] } };
}

export interface ExperienciaForm { id: string; empresa: string; funcao: string; tempo: string; vinculo: string; atual: boolean; descricao: string }
export interface LiderancaForm { id: string; cargo: string; empresa: string; equipe: string; tempo: string; vinculo: string; descricao: string }
export interface CursoForm { id: string; nome: string; onde: string; situacao: string }
export interface FichaForm {
  /** CI-14: só "18 anos ou mais?" ('sim' | 'nao'), nunca o nascimento. */
  nome: string; maior_de_18: string; whatsapp: string; email: string;
  funcoes: string[]; setores: string[];
  tipo: string; escala: string; dias: string[]; obs_horarios: string;
  experiencia: string; exps: ExperienciaForm[]; liderou: string; lids: LiderancaForm[];
  estuda: string; grau_atual: string; grau_final: string; escola: string; turno_estudo: string;
  cursos_sit: string; cursos: CursoForm[];
  /** CI-14: do endereço, só o bairro. */
  bairro: string;
  meio: string[]; conducoes: string; uber_motivo: string; uber_obs: string; valor_ida: string; valor_volta: string;
  trabalhando: string; comeca: string; cnh: string; moto: string; feriados: string; ja_trabalhou: string;
  origem_declarada: string; indicado_por: string; sobre: string;
  consentimento: boolean; comunicacao: boolean;
  /** O banco de talentos por 12 meses: caixa à parte, nasce DESMARCADA (CI-14, LGPD art. 8º). */
  banco: boolean;
  site: string; // campo-isca: escondido de gente, robô preenche
}

export function fichaVazia(origemDeclarada = ''): FichaForm {
  return {
    nome: '', maior_de_18: '', whatsapp: '', email: '', funcoes: [], setores: [],
    tipo: '', escala: '', dias: [], obs_horarios: '',
    experiencia: '', exps: [], liderou: '', lids: [],
    estuda: '', grau_atual: '', grau_final: '', escola: '', turno_estudo: '', cursos_sit: '', cursos: [],
    bairro: '',
    meio: [], conducoes: '', uber_motivo: '', uber_obs: '', valor_ida: '', valor_volta: '',
    trabalhando: '', comeca: '', cnh: '', moto: '', feriados: '', ja_trabalhou: '',
    origem_declarada: origemDeclarada, indicado_por: '', sobre: '', consentimento: false, comunicacao: false, banco: false, site: '',
  };
}

/** A origem marcada pelo link (`?o=`) vira a resposta "como ficou sabendo" já marcada. O link dos anúncios vai para
 *  vários lugares (grupos, sites de vaga): fica sem marcar e o candidato escolhe. Outra marca é um QR impresso na loja. */
export function origemDeclaradaDoLink(o: string | null | undefined): string {
  const s = String(o ?? '').toLowerCase();
  if (!s || s === 'anuncios') return '';
  if (s === 'instagram') return 'instagram';
  if (['whatsapp', 'robo', 'direct', 'messenger'].includes(s)) return 'whatsapp';
  if (s === 'indicacao') return 'indicacao';
  return 'qr_loja';
}

export const TOTAL_ETAPAS = 7;
export const ETAPAS: { titulo: string; sub: string }[] = [
  { titulo: 'Sobre você', sub: 'Para a gente saber quem é você e como te chamar.' },
  { titulo: 'A vaga que você quer', sub: 'Pode marcar mais de uma função.' },
  { titulo: 'Seus horários', sub: 'Assim a gente encaixa você na escala certa.' },
  { titulo: 'Sua experiência', sub: 'Não tem experiência? Sem problema — conta pra gente mesmo assim.' },
  { titulo: 'Estudos e cursos', sub: 'Onde você estuda ou estudou, e os cursos que fez.' },
  { titulo: 'Onde você mora', sub: 'Só o bairro, para saber como você chega até a loja. Não é critério para a vaga.' },
  { titulo: 'Para terminar', sub: 'Últimas perguntas — falta pouco!' },
];

/** Valor em reais digitado só com números: 470 → "4,70". */
export function mascaraReais(v: string): string {
  const d = String(v ?? '').replace(/\D/g, '').replace(/^0+/, '').slice(0, 6);
  return d ? (Number(d) / 100).toFixed(2).replace('.', ',') : '';
}
export function reais(v: string | number | null | undefined): number {
  if (typeof v === 'number') return v;
  const n = Number(String(v ?? '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}
export function brl(n: number): string {
  return 'R$ ' + n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** F5b — uma pessoa na condução dos aprovados (`GET /vagas/candidatos/conducao`, `conducaoDaPessoa` no servidor). */
export interface PessoaNaConducao {
  id: string; nome: string; situacao: string; loja: string; funcoes: string[]; tipoVaga: string; dias: string[]; meios: string[];
  conducoes: number | null; uberMotivo: string | null; valorIda: number | null; valorVolta: number | null; contratadoEm: string | null;
  porDia: number | null; diasNoMes: number | null; porMes: number | null; escala: string | null; motivo: 'sem_valor' | 'escala_a_definir' | null;
}
export interface ConducaoDosAprovados { pessoas: PessoaNaConducao[]; porMes: number; porDia: number; somadas: number; foraDaSoma: number }

/** F5a — "De onde vêm as fichas" (`GET /vagas/aberturas`, `origensDasFichas` no servidor). */
/** `conversa` = a pré-entrevista pelo atendente (frente 1): sem a página, nunca tem aberturas. */
/** `site`: o link do texto pronto para um site de vagas (mig 664). */
export interface OrigemDasFichas { origem: string; nome: string; tipo: 'qr' | 'robo' | 'link' | 'conversa' | 'site'; aberturas: number; fichas: number }
export interface AberturasDaPagina {
  dias: number;
  desde: string;
  /** O primeiro dia com abertura gravada (a contagem começou com a mig 430); null = nenhuma ainda. */
  contandoDesde: string | null;
  totais: { aberturas: number; fichas: number };
  origens: OrigemDasFichas[];
}

/** "Viraram ficha": fichas ÷ aberturas, em %; sem abertura, null (a tela mostra "—", nunca 0% nem infinito). */
export function taxaDeFicha(aberturas: number, fichas: number): number | null {
  if (!aberturas) return null;
  return Math.min(100, Math.round((fichas * 100) / aberturas));
}

// F5a — a abertura da página pública conta uma vez por aparelho por dia (decisão 7 do protótipo): um cookie só com o DIA,
// por página. Sem nada da pessoa. Cookie bloqueado: conta de novo — preferível a não contar.
const nomeDoCookie = (codigo: string) => `rgm_vaga_${String(codigo).replace(/[^a-z0-9-]/gi, '')}`;
export function aberturaJaContada(codigo: string, dia: string): boolean {
  try {
    return document.cookie.split(';').some((c) => c.trim() === `${nomeDoCookie(codigo)}=${dia}`);
  } catch {
    return false;
  }
}
export function marcarAberturaContada(codigo: string, dia: string): void {
  try {
    document.cookie = `${nomeDoCookie(codigo)}=${dia}; max-age=${2 * 24 * 60 * 60}; path=/; SameSite=Lax`;
  } catch {
    /* sem cookie: a próxima abertura conta de novo */
  }
}

/** F4b, parte 1 — avisar o banco de talentos (`GET /vagas/banco/aviso`, `avisoDoBanco` no servidor). */
/** Por onde o aviso sai (F4b parte 2, mig 438): o número de marketing da loja e a situação do modelo na Meta. */
export type ViaDoAviso = 'oficial_aprovado' | 'oficial_analise' | 'oficial_sem_modelo' | 'oficial_recusado' | 'evolution' | 'sem';
export interface ViaNaTela {
  via: ViaDoAviso;
  final: string | null;
  motivo: string | null;
  motivoDaMeta: string | null;
}

export interface AvisoDoBanco {
  funcoes: { codigo: string; nome: string; detalhe: string; dentro: number }[];
  funcao: string | null;
  dentro: { id: string; nome: string; funcoes: string[]; autorizouEm: string | null; mensagem: string; link: string; naFila?: boolean }[];
  fora: { id: string; nome: string; motivo: string }[];
  /** F4b parte 2: ausente num servidor ainda sem ela — a gaveta fica na via sem número de marketing. */
  via?: ViaNaTela;
  naFila?: number;
}

/** A via manda pela fila do número de marketing? (a mesma regra do servidor, `viaManda`) */
export const viaManda = (v: ViaDoAviso | undefined) => v === 'oficial_aprovado' || v === 'evolution';

const digitos = (v: string) => String(v ?? '').replace(/\D/g, '');
/** Sem o 55 do país (mesma regra do servidor, `telefoneCadastro`). */
export function telefoneSem55(v: string): string {
  let d = digitos(v);
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  return d;
}
export function telefoneOk(v: string): boolean {
  const t = telefoneSem55(v);
  if (!/^\d{10,11}$/.test(t)) return false;
  if (Number(t.slice(0, 2)) < 11) return false;
  if (t.length === 11 && t[2] !== '9') return false;
  return true;
}

export interface Erro { campo: string; msg: string }

/** Quem marcou uma função de liderança vê a pergunta de liderança na experiência. */
export function marcouLideranca(f: FichaForm, p: PaginaPublica): boolean {
  return f.funcoes.some((c) => p.pagina.funcoes.find((x) => x.codigo === c)?.lideranca);
}
export const temPublico = (f: FichaForm) => f.meio.includes('publico');
export const temUber = (f: FichaForm) => f.meio.includes('uber');

/**
 * O que falta na etapa `n` (1 a 7). Vazio = pode seguir. CI-14 e CI-17: a idade é só "18 anos ou mais?", e a resposta
 * "Não" NÃO barra o envio — quem decide é a loja, e a decisão trava a vaga da noite para quem tem menos de 18.
 */
export function errosDaEtapa(n: number, f: FichaForm, p: PaginaPublica): Erro[] {
  const e: Erro[] = [];
  if (n === 1) {
    if (f.nome.trim().split(/\s+/).filter(Boolean).length < 2) e.push({ campo: 'nome', msg: 'Escreva seu nome e sobrenome.' });
    if (f.maior_de_18 !== 'sim' && f.maior_de_18 !== 'nao') e.push({ campo: 'maior_de_18', msg: 'Responda se você tem 18 anos ou mais.' });
    if (!telefoneOk(f.whatsapp)) e.push({ campo: 'whatsapp', msg: 'Digite o número com DDD. Ex.: (21) 9XXXX-XXXX.' });
    if (f.email.trim() && !/^\S+@\S+\.\S+$/.test(f.email.trim())) e.push({ campo: 'email', msg: 'Confira o e-mail (ou deixe em branco).' });
  }
  if (n === 2) {
    if (!f.funcoes.length) e.push({ campo: 'funcoes', msg: 'Escolha pelo menos uma função.' });
    if (!f.setores.length) e.push({ campo: 'setores', msg: 'Marque pelo menos um setor (ou "Ainda não tenho prática").' });
  }
  if (n === 3) {
    if (!f.tipo) e.push({ campo: 'tipo', msg: 'Escolha o tipo de vaga.' });
    if ((f.tipo === 'fixa' || f.tipo === 'tanto') && !f.escala) e.push({ campo: 'escala', msg: 'Escolha a escala.' });
    if ((f.tipo === 'horista' || f.tipo === 'tanto') && !f.dias.length) e.push({ campo: 'dias', msg: 'Marque os dias em que você pode trabalhar.' });
  }
  if (n === 4) {
    if (!f.experiencia) e.push({ campo: 'experiencia', msg: 'Responda sobre sua experiência.' });
    if (f.experiencia === 'sim' || f.experiencia === 'outra') {
      if (!f.exps.length) e.push({ campo: 'exps', msg: 'Adicione pelo menos uma experiência.' });
      f.exps.forEach((x, i) => {
        if (!x.empresa.trim() || !x.funcao.trim() || !x.tempo || !x.vinculo)
          e.push({ campo: 'exps', msg: `Experiência ${i + 1}: falta onde, função, tempo ou vínculo.` });
      });
    }
    if (marcouLideranca(f, p)) {
      if (!f.liderou) e.push({ campo: 'liderou', msg: 'Responda se já trabalhou em liderança.' });
      else if (f.liderou === 'sim') {
        if (!f.lids.length) e.push({ campo: 'lids', msg: 'Adicione pelo menos uma experiência de liderança.' });
        f.lids.forEach((x, i) => {
          if (!x.cargo || !x.empresa.trim() || !x.equipe || !x.tempo || !x.vinculo || !x.descricao.trim())
            e.push({ campo: 'lids', msg: `Liderança ${i + 1}: falta cargo, empresa, equipe, tempo, vínculo ou o que você fazia.` });
        });
      }
    }
  }
  if (n === 5) {
    if (!f.estuda) e.push({ campo: 'estuda', msg: 'Responda se você ainda estuda.' });
    else {
      if (f.estuda === 'sim' && !f.grau_atual) e.push({ campo: 'grau_atual', msg: 'Escolha o que você está cursando.' });
      if (f.estuda === 'nao' && !f.grau_final) e.push({ campo: 'grau_final', msg: 'Escolha até onde você estudou.' });
      if (!f.escola.trim()) e.push({ campo: 'escola', msg: f.estuda === 'sim' ? 'Escreva onde você estuda.' : 'Escreva onde você estudou por último.' });
      if (f.estuda === 'sim' && !f.turno_estudo) e.push({ campo: 'turno_estudo', msg: 'Escolha o turno da sua aula.' });
    }
    if (!f.cursos_sit) e.push({ campo: 'cursos_sit', msg: 'Responda sobre cursos.' });
    else if (f.cursos_sit !== 'nunca') {
      if (!f.cursos.length) e.push({ campo: 'cursos', msg: 'Adicione pelo menos um curso.' });
      f.cursos.forEach((x, i) => {
        if (!x.nome.trim() || !x.onde.trim() || !x.situacao) e.push({ campo: 'cursos', msg: `Curso ${i + 1}: falta qual curso, onde ou a situação.` });
      });
    }
  }
  if (n === 6) {
    if (!f.bairro.trim()) e.push({ campo: 'bairro', msg: 'Coloque o bairro.' });
    if (!f.meio.length) e.push({ campo: 'meio', msg: 'Conte como você viria para o trabalho.' });
    if (temPublico(f) && !f.conducoes) e.push({ campo: 'conducoes', msg: 'Diga quantas conduções você pega.' });
    if (temUber(f)) {
      if (!f.uber_motivo) e.push({ campo: 'uber_motivo', msg: 'Conte por que usaria Uber.' });
      else if (f.uber_motivo === 'outro' && !f.uber_obs.trim()) e.push({ campo: 'uber_motivo', msg: 'Escreva o motivo.' });
    }
    if ((temPublico(f) || temUber(f)) && (!reais(f.valor_ida) || !reais(f.valor_volta)))
      e.push({ campo: 'valor', msg: 'Informe quanto gasta na ida e na volta.' });
  }
  if (n === 7) {
    if (!f.trabalhando) e.push({ campo: 'trabalhando', msg: 'Responda se está trabalhando agora.' });
    if (!f.comeca) e.push({ campo: 'comeca', msg: 'Escolha quando pode começar.' });
    if (p.pagina.perguntas.cnh && f.setores.includes('delivery')) {
      if (!f.cnh) e.push({ campo: 'cnh', msg: 'Responda sobre a CNH.' });
      if (!f.moto) e.push({ campo: 'moto', msg: 'Responda sobre a moto.' });
    }
    if (!f.consentimento) e.push({ campo: 'consentimento', msg: 'Para enviar, marque que concorda com a guarda dos dados.' });
  }
  return e;
}

/** O item da lista sem o `id` que só a tela usa (para a chave do React). */
function semId<T extends { id: string }>(o: T): Omit<T, 'id'> {
  const copia: Partial<T> = { ...o };
  delete copia.id;
  return copia as Omit<T, 'id'>;
}

/** O corpo que vai a `POST /publico/vagas/:codigo/ficha` (o formato que o servidor lê). */
export function corpoDoEnvio(f: FichaForm, origem: string | null): Record<string, unknown> {
  const fixa = f.tipo !== 'horista';
  const horista = f.tipo !== 'fixa';
  const comExp = f.experiencia === 'sim' || f.experiencia === 'outra';
  const transporte = temPublico(f) || temUber(f);
  return {
    // CI-14: sem nascimento, sexo, CEP nem endereço — o "18 anos ou mais?" e o bairro.
    nome: f.nome.trim(), maior_de_18: f.maior_de_18 === 'sim', whatsapp: f.whatsapp, email: f.email.trim(),
    funcoes: f.funcoes, setores: f.setores, tipo: f.tipo, escala: fixa ? f.escala : null, dias: horista ? f.dias : [],
    obs_horarios: horista ? f.obs_horarios : '',
    experiencia: f.experiencia,
    exps: comExp ? f.exps.map(semId) : [],
    liderou: f.liderou === 'sim' ? true : f.liderou === 'nao' ? false : undefined,
    lids: f.liderou === 'sim' ? f.lids.map(semId) : [],
    estuda: f.estuda === 'sim', grau_atual: f.estuda === 'sim' ? f.grau_atual : undefined, grau_final: f.estuda === 'nao' ? f.grau_final : undefined,
    escola: f.escola.trim(), turno_estudo: f.estuda === 'sim' ? f.turno_estudo : undefined,
    cursos_sit: f.cursos_sit, cursos: f.cursos_sit !== 'nunca' ? f.cursos.map(semId) : [],
    bairro: f.bairro.trim(),
    meio: f.meio, conducoes: temPublico(f) ? Number(f.conducoes) : undefined,
    uber_motivo: temUber(f) ? f.uber_motivo : undefined, uber_obs: temUber(f) ? f.uber_obs : undefined,
    valor_ida: transporte ? f.valor_ida : undefined, valor_volta: transporte ? f.valor_volta : undefined,
    trabalhando: f.trabalhando, comeca: f.comeca,
    cnh: f.setores.includes('delivery') ? f.cnh : undefined, moto: f.setores.includes('delivery') ? f.moto : undefined,
    feriados: f.feriados || undefined, ja_trabalhou: f.ja_trabalhou || undefined,
    origem_declarada: f.origem_declarada || undefined, indicado_por: f.origem_declarada === 'indicacao' ? f.indicado_por : undefined,
    sobre: f.sobre || undefined, consentimento: f.consentimento, comunicacao: f.comunicacao,
    // o banco de talentos só com o `true` de verdade (V15): a caixa nasce desmarcada
    banco: f.banco === true,
    origem, site: f.site,
  };
}

/** O horário da vaga sai da escala (12x36 das 15h às 3h; 5x2 e horista das 19h às 3h — ajustes da loja). */
export function horarioTexto(h: HorarioPublico | undefined): string {
  if (!h) return '';
  const hora = (s: string) => {
    const [hh, mm] = s.split(':');
    return mm === '00' ? `${Number(hh)}h` : `${Number(hh)}h${mm}`;
  };
  return `das ${hora(h.inicio)} às ${hora(h.fim)}`;
}

// ── Pessoas › Candidatos: a ficha da pré-entrevista (frente 1 da contratação, mig 580) ─────────────────────────────────
// Os nomes das respostas como a loja lê (o protótipo, "Respostas da pré-entrevista"). Os códigos são os da mig 580 (as
// `check` das colunas) e da decisão (`backend/src/modules/vagas/decisao/decisao.ts`): `scripts/check-vagas.mjs` compara.

/** As respostas da pré-entrevista, coluna por coluna. CI-14: nenhuma é idade, nascimento, sexo, endereço nem distância. */
export const RESPOSTA_DA_PRE: Record<'experiencia' | 'turno' | 'tipo_vaga' | 'tempo_ate_loja' | 'volta_noite' | 'ctps_digital', Record<string, string>> = {
  experiencia: { sim: 'Sim', primeiro: 'Ainda não', outra: 'Em outra função' },
  turno: { dia: 'Dia', noite: 'Noite', tanto: 'Dia e noite' },
  tipo_vaga: { horista: 'Intermitente', fixa: 'Só vaga fixa', tanto: 'Os dois' },
  tempo_ate_loja: { ate_15: 'Até 15 min', '15_30': 'De 15 a 30 min', '30_60': 'De 30 min a 1 h', mais_60: 'Mais de 1 h' },
  volta_noite: { tem: 'Tem', nao_tem: 'Não tem', nao_sei: 'Não sabe' },
  ctps_digital: { tem: 'Tem', nao_tem: 'Não tem', nao_sei: 'Não sabe' },
};
/** O turno numa linha da lista ("noite", "dia e noite"). */
export const TURNO_NA_LINHA: Record<string, string> = { dia: 'dia', noite: 'noite', tanto: 'dia e noite' };
/** O que a pessoa quer, numa linha da lista. */
export const QUER_NA_LINHA: Record<string, string> = { horista: 'quer o intermitente', fixa: 'só vaga fixa', tanto: 'intermitente ou vaga fixa' };

const mesmos = (a: string[], b: string[]) => a.length === b.length && b.every((x) => a.includes(x));
/** Os dias como a pessoa escolheu: o nome da opção quando bate ("Qualquer dia"), senão a lista ("Sex, Sáb"). */
export function diasDaPre(dias: string[] | null | undefined): string {
  const d = (dias ?? []).filter((x) => DIAS.includes(x));
  if (!d.length) return '—';
  if (mesmos(d, DIAS)) return 'Qualquer dia';
  if (mesmos(d, ['seg', 'ter', 'qua', 'qui', 'sex'])) return 'Segunda a sexta';
  if (mesmos(d, ['sab', 'dom'])) return 'Sábado e domingo';
  if (mesmos(d, ['sex', 'sab', 'dom'])) return 'Sexta a domingo';
  return DIAS.filter((x) => d.includes(x)).map((x) => DIA_ROTULO[x]).join(', ');
}
/** As conduções da pré-entrevista: 0 = a pé ou de bicicleta, 1, e 2 ou mais (a pergunta não separa mais que isso). */
export function conducoesDaPre(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  if (n <= 0) return 'A pé ou de bicicleta';
  return n === 1 ? '1' : '2 ou mais';
}
const DIA_CURTO: Record<string, string> = { seg: 'seg.', ter: 'ter.', qua: 'qua.', qui: 'qui.', sex: 'sex.', sab: 'sáb.', dom: 'dom.' };
/** Os dias da vaga CLT: "dia sim, dia não" (12x36), "ter. a sáb." (seguidos) ou "seg., qua., sex." (soltos). */
export function diasDaVaga(dias: string[] | null | undefined, escala: string | null | undefined): string {
  if (escala === '12x36') return 'dia sim, dia não';
  const d = DIAS.filter((x) => (dias ?? []).includes(x));
  if (!d.length) return '';
  const seguidos = d.every((x, i) => i === 0 || DIAS.indexOf(x) === DIAS.indexOf(d[i - 1]) + 1);
  if (seguidos && d.length >= 3) return `${DIA_CURTO[d[0]]} a ${DIA_CURTO[d[d.length - 1]]}`;
  return d.map((x) => DIA_CURTO[x]).join(', ');
}
/** "19:00" → "19h"; "03:00" → "3h"; "19:30" → "19h30". */
export function horaCurta(h: string | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(h ?? ''));
  if (!m) return '';
  return m[2] === '00' ? `${Number(m[1])}h` : `${Number(m[1])}h${m[2]}`;
}
/** "parou na 1ª pergunta" — a pergunta em que a pré-entrevista está (1 a 16, ou 1 a 11 sem as da condução; do servidor). */
export function parouNaTexto(n: number | null | undefined): string {
  return n && n > 0 ? `parou na ${n}ª pergunta` : 'ainda não respondeu';
}
/**
 * Quando, como a loja lê: "hoje, 10:42", "ontem, 22:10" ou "18/01, 09:15" — no fuso da operação (V46), contra o dia de hoje
 * da loja que a tela passa (`hojeNaLoja()`). Sem instante: "—".
 */
export function quandoNaFicha(instante: string | null | undefined, hoje: string): string {
  if (!instante) return '—';
  const d = new Date(instante);
  if (Number.isNaN(d.getTime())) return '—';
  const dia = d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const hora = d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  const ontem = new Date(Date.parse(`${hoje}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  if (dia === hoje) return `hoje, ${hora}`;
  if (dia === ontem) return `ontem, ${hora}`;
  const [a, m, dd] = dia.split('-');
  return `${dd}/${m}${a === hoje.slice(0, 4) ? '' : `/${a}`}, ${hora}`;
}

/** A decisão (o mesmo nome do servidor) e os três motivos do "Não seguir" — a lista fechada, para todos. */
export const DECISOES = ['intermitente', 'clt_12x36', 'clt_5x2', 'nao_seguir'] as const;
export const DECISAO_ROTULO: Record<string, string> = {
  intermitente: 'Intermitente', clt_12x36: 'Vaga CLT 12x36', clt_5x2: 'Vaga CLT 5x2', nao_seguir: 'Não seguir',
};
export const MOTIVOS_DO_NAO = ['horario', 'vaga_preenchida', 'impedimento_legal'] as const;
export const MOTIVO_DO_NAO_ROTULO: Record<string, string> = {
  horario: 'Horário não combina', vaga_preenchida: 'Vaga preenchida', impedimento_legal: 'Impedimento legal',
};
/** O retorno ao candidato depois da decisão, como a gaveta mostra. */
export const RETORNO_ROTULO: Record<string, string> = {
  enviando: 'Mandando a resposta no WhatsApp',
  enviado: 'Resposta mandada no WhatsApp',
  fora_da_janela: 'Não saiu: já passou de 24 horas da última mensagem da pessoa. Mande pelo link, com o texto pronto.',
  falhou: 'Não saiu: o WhatsApp não aceitou o envio. Mande pelo link, com o texto pronto.',
  equipe_na_conversa: 'Não saiu: alguém da equipe está na conversa. Mande pelo link, com o texto pronto, ou do seu jeito.',
};

