/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PERGUNTAS DA PRÉ-ENTREVISTA (frente 1 da contratação, mig 580; protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "Pré-entrevista", blocos 1 a 4 — aprovado pelo dono em 18/12/2026; CI-12, CI-13, CI-14, CI-17 e CI-27). Tudo aqui é
// PURO: os passos na ordem, os textos (os do protótipo, literais), as opções com o id `pre:<passo>:<valor>` e a leitura do
// que a pessoa respondeu (o toque, o "1" da conexão por QR Code, o título do botão escrito, o texto livre). Quem grava e
// manda é o portão (`portao.ts`).
//
// O que o atendente NUNCA pergunta (o protótipo, "O que o atendente nunca pergunta"; Lei 9.029/1995, CLT arts. 373-A e 442-A,
// LGPD art. 5º, II): gravidez, filhos, sexo, origem, raça, cor, estado civil, deficiência, religião, saúde, opinião política,
// sindicato, antecedentes, SPC/Serasa, foto ou aparência, mais de 6 meses de experiência. A idade, só "18 anos ou mais?".

/** A versão do texto da abertura que a pessoa aceita ao tocar em "Começar" (vai em `candidato.consentimento_versao`). */
export const VERSAO_DO_CONSENTIMENTO = 'pre-entrevista-v1';
/** A versão do "Sim, quero" do banco de talentos (vai em `banco_versao` e `comunicacao_versao`). */
export const VERSAO_DO_BANCO = 'banco-pre-v1';
/** A guarda da conversa e da ficha não concluída (CI-15): 90 dias depois da última atividade. */
export const DIAS_DA_CONVERSA = 90;
/** O banco de talentos: 12 meses depois do "Sim, quero" (CI-15). */
export const MESES_DO_BANCO = 12;
/** Depois de 24 h sem resposta, o texto solto não é mais lido como resposta: a pessoa volta pelo atendente (que retoma). */
export const HORAS_DA_RETOMADA = 24;
/** A resposta que não casa com o passo: repete DUAS vezes; na 3ª, a mensagem vai ao atendente. */
export const REPETICOES_ANTES_DE_SOLTAR = 2;
/** Depois de soltar, `repeticoes` fica neste valor até a próxima resposta que casa (o texto solto segue ao atendente). */
export const REPETICOES_SOLTA = 3;
/** O "Pedir explicação" do retorno da decisão vale por 7 dias. */
export const DIAS_DA_EXPLICACAO = 7;
/** O pedido de uma pessoa ainda aberto (sem "Já respondi") por até 72 h não se repete (o aviso do Mister também dura 72 h). */
export const HORAS_DO_PEDIDO_DE_PESSOA = 72;
/** O nome, o bairro e as respostas livres cabem nisto. */
export const LETRAS_DO_NOME = 80;
export const LETRAS_DO_BAIRRO = 80;
export const LETRAS_DA_RESPOSTA = 600;

/** Os passos que esperam resposta. `dias_texto` e `adaptacao_texto` são a continuação de `dias` e de `adaptacao`. */
export type Passo =
  | 'abertura'
  | 'nome'
  | 'funcao'
  | 'ja_trabalhou'
  | 'experiencia'
  | 'dias'
  | 'dias_texto'
  | 'turno'
  | 'maior_18'
  | 'tipo_vaga'
  | 'bairro'
  | 'tempo'
  | 'conducoes'
  | 'gasto'
  | 'volta'
  | 'ctps'
  | 'conta'
  | 'adaptacao'
  | 'adaptacao_texto'
  | 'banco';

/** As 16 perguntas, na ordem do protótipo. A lista de Pessoas › Candidatos diz "parou na Nª pergunta" por esta lista. */
export const PERGUNTAS: readonly Passo[] = [
  'nome',
  'funcao',
  'ja_trabalhou',
  'experiencia',
  'dias',
  'turno',
  'maior_18',
  'tipo_vaga',
  'bairro',
  'tempo',
  'conducoes',
  'gasto',
  'volta',
  'ctps',
  'conta',
  'adaptacao',
];

/**
 * Os cinco passos da condução. Dizem onde a pessoa mora e só servem ao vale-transporte: com as vagas em ordem (CV-14, mig 664) saem da conversa,
 * e quem foi contratado responde na página da admissão. Sem a chave, são perguntados aqui, como sempre.
 */
export const PASSOS_DA_CONDUCAO = ['bairro', 'tempo', 'conducoes', 'gasto', 'volta'] as const;
const ehDaConducao = (p: Passo): boolean => (PASSOS_DA_CONDUCAO as readonly string[]).includes(p);
/** O passo seguinte com a condução de fora: qualquer um dos cinco vira o que vem depois deles. */
export const semAConducao = (p: Passo): Passo => (ehDaConducao(p) ? 'ctps' : p);
/** As perguntas que a conversa faz: as 16, ou as 11 sem a condução. */
export const perguntasQueFaz = (semConducao: boolean): readonly Passo[] => (semConducao ? PERGUNTAS.filter((p) => !ehDaConducao(p)) : PERGUNTAS);

const PASSOS: readonly Passo[] = ['abertura', ...PERGUNTAS, 'dias_texto', 'adaptacao_texto', 'banco'];
export const ehPasso = (v: unknown): v is Passo => typeof v === 'string' && (PASSOS as readonly string[]).includes(v);

/** O passo gravado depois da resposta do banco de talentos (a conversa acabou de vez). */
export const PASSO_FIM = 'fim';

/** O prefixo do passo "esperando a gerente" (o "Esperar a gerente"): a próxima mensagem reenvia a pergunta do passo. */
export const PREFIXO_DA_ESPERA = 'espera:';

/**
 * O prefixo do passo logo depois do "Falar com uma pessoa": a próxima resposta escrita é lida primeiro contra "Continuar" /
 * "Esperar a gerente" — na conexão por QR Code o "1" e o "2" do menu são DESTAS opções, não da pergunta da vez.
 */
export const PREFIXO_DA_PESSOA = 'pessoa:';

/** O passo gravado, sem os prefixos: `{ passo, esperando, pessoa }` (o que não é passo conhecido volta null). */
export function lerPasso(gravado: unknown): { passo: Passo; esperando: boolean; pessoa: boolean } | null {
  const g = String(gravado ?? '');
  const esperando = g.startsWith(PREFIXO_DA_ESPERA);
  const pessoa = !esperando && g.startsWith(PREFIXO_DA_PESSOA);
  const p = esperando ? g.slice(PREFIXO_DA_ESPERA.length) : pessoa ? g.slice(PREFIXO_DA_PESSOA.length) : g;
  return ehPasso(p) ? { passo: p, esperando, pessoa } : null;
}

/**
 * A pergunta em que a pessoa parou (1 a 16), pelo passo gravado em `pre_entrevista.passo` — para a lista de Pessoas ›
 * Candidatos ("parou na Nª pergunta"). A abertura é 0 (não começou); o banco de talentos, 16 (respondeu todas). Sem a condução são 11, e
 * quem tinha parado numa das cinco volta na que vem depois delas.
 */
export function numeroDaPergunta(gravado: unknown, semConducao = false): number {
  const perguntas = perguntasQueFaz(semConducao);
  if (gravado === PASSO_FIM) return perguntas.length;
  const l = lerPasso(gravado);
  if (!l) return 0;
  if (l.passo === 'abertura') return 0;
  if (l.passo === 'banco') return perguntas.length;
  const base: Passo = l.passo === 'dias_texto' ? 'dias' : l.passo === 'adaptacao_texto' ? 'adaptacao' : l.passo;
  return perguntas.indexOf(semConducao ? semAConducao(base) : base) + 1;
}

// ───────────────────────── a leitura do texto ─────────────────────────

/** Minúsculas, sem acento, sem pontuação, espaços simples. */
export function normalizar(t: unknown): string {
  return String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Uma linha só, sem espaço sobrando, até `max` letras (sem cortar um emoji ao meio). */
export function umaLinha(t: unknown, max: number): string {
  return String(t ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim();
}

/** O primeiro nome, para "Prazer, Carla!" e "Pronto, Carla!". */
export function primeiroNome(nome: unknown): string {
  return String(nome ?? '').trim().split(/\s+/)[0] ?? '';
}

/**
 * A pessoa ofereceu documento (CPF, RG, CNH, chave Pix, foto de documento) ou mandou um número de 11 dígitos ou mais? Nada
 * disso passa pelo chat (o protótipo, "O que nunca passa pelo chat"; a Meta proíbe pedir número completo de documento).
 */
export function ofereceDocumento(texto: unknown): boolean {
  const t = String(texto ?? '');
  // Um número de documento: 11 a 14 dígitos seguidos ou com ponto, traço e espaço no meio (CPF, CNPJ, telefone, Pix).
  for (const m of t.match(/\d[\d.\-/ ]{8,}\d/g) ?? []) {
    const d = m.replace(/\D/g, '').length;
    if (d >= 11 && d <= 14) return true;
  }
  const n = normalizar(t);
  return /\b(cpf|rg|cnh|identidade|chave pix|meu pix|pix e|documento|documentos|titulo de eleitor|certidao)\b/.test(n);
}

/** A pessoa pediu para falar com uma pessoa (a gerente, o dono, um atendente de verdade)? */
export function pedePessoa(texto: unknown): boolean {
  const n = normalizar(texto);
  if (!n) return false;
  return (
    /\b(falar|conversar)\b.*\b(com )?(alguem|uma pessoa|pessoa|gerente|dono|dona|humano|atendente|responsavel|a loja)\b/.test(n) ||
    /\b(quero|queria|prefiro|posso)\b.*\b(uma pessoa|humano|atendente humano|a gerente|o gerente|o dono|a dona)\b/.test(n)
  );
}

/** A resposta parece uma pergunta da pessoa (não a resposta do passo)? Vai ao atendente, sem contar como repetição. */
export const ehPergunta = (texto: unknown): boolean => /\?\s*$/.test(String(texto ?? '').trim()) || /^\s*(quanto|qual|quais|como|onde|quando|porque|por que|tem como)\b/i.test(String(texto ?? ''));

// ───────────────────────── as opções ─────────────────────────

/** Uma opção de um passo: o valor gravado, o título do botão (até 20 letras) e os jeitos de escrever a mesma coisa. */
export interface OpcaoDoPasso {
  valor: string;
  titulo: string;
  descricao?: string;
  apelidos?: string[];
}

/** A opção como o WhatsApp recebe (`enviarOpcoes` na API oficial; `menuNumerado` na conexão por QR Code). */
export interface OpcaoDoEnvio {
  id: string;
  titulo: string;
  descricao?: string;
}

/** Uma mensagem que o portão manda: o texto e, quando o passo tem, as opções (botões até 3; lista de 4 a 10). */
export interface MensagemDoPortao {
  texto: string;
  opcoes?: OpcaoDoEnvio[];
  /** O botão que abre a lista (só de 4 a 10 opções). */
  botaoLista?: string;
}

export const ID_COMECAR = 'pre:comecar';
export const ID_PESSOA = 'pre:pessoa';
export const ID_AGORA_NAO = 'pre:agora_nao';
export const ID_CONTINUAR = 'pre:pessoa:continuar';
export const ID_ESPERAR = 'pre:pessoa:esperar';
export const ID_BANCO_SIM = 'pre:banco:sim';
export const ID_BANCO_NAO = 'pre:banco:nao';
/** O botão "Pedir explicação" do retorno da decisão (quem manda é o serviço da decisão; quem trata o toque é o portão). */
export const ID_EXPLICAR = 'pre:explicar';
export const ehIdDaPreEntrevista = (id: unknown): boolean => typeof id === 'string' && id.startsWith('pre:');

const DIAS_TODOS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];

/** As opções fixas de cada passo de botão ou lista (a função vem da página de vagas da loja — `opcoesDaFuncao`). */
export const OPCOES_DO_PASSO: Partial<Record<Passo, OpcaoDoPasso[]>> = {
  abertura: [
    { valor: 'comecar', titulo: 'Começar', apelidos: ['comecar', 'vamos', 'bora', 'sim', 'pode comecar', 'quero', 'ok', 'pode ser', 'claro'] },
    { valor: 'pessoa', titulo: 'Falar com uma pessoa', apelidos: ['falar com uma pessoa', 'uma pessoa', 'pessoa'] },
    { valor: 'agora_nao', titulo: 'Agora não', apelidos: ['agora nao', 'nao', 'depois', 'mais tarde', 'nao quero'] },
  ],
  ja_trabalhou: [
    { valor: 'sim', titulo: 'Já trabalhei', apelidos: ['ja trabalhei', 'sim', 'ja', 'trabalhei', 'tenho experiencia', 'ja sim'] },
    { valor: 'primeiro', titulo: 'Ainda não', apelidos: ['ainda nao', 'nao', 'nunca', 'nunca trabalhei', 'primeiro emprego', 'nao tenho experiencia'] },
  ],
  experiencia: [{ valor: 'pular', titulo: 'Pular', apelidos: ['pular', 'pula', 'nada', 'nao', 'prefiro nao'] }],
  dias: [
    { valor: 'todos', titulo: 'Qualquer dia', apelidos: ['qualquer dia', 'qualquer', 'todos os dias', 'todo dia', 'todos', 'tanto faz', 'qualquer um'] },
    { valor: 'semana', titulo: 'Segunda a sexta', apelidos: ['segunda a sexta', 'dias de semana', 'durante a semana', 'de segunda a sexta'] },
    { valor: 'fim', titulo: 'Fim de semana', apelidos: ['fim de semana', 'final de semana', 'fins de semana', 'finais de semana', 'sabado e domingo'] },
    { valor: 'sex_dom', titulo: 'Sexta a domingo', apelidos: ['sexta a domingo', 'de sexta a domingo', 'sexta sabado e domingo'] },
    { valor: 'outros', titulo: 'Outros dias', descricao: 'Escrevo os dias', apelidos: ['outros dias', 'outros', 'alguns dias', 'so alguns dias'] },
  ],
  turno: [
    { valor: 'dia', titulo: 'Dia', apelidos: ['dia', 'de dia', 'durante o dia', 'manha', 'tarde', 'diurno'] },
    { valor: 'noite', titulo: 'Noite', apelidos: ['noite', 'a noite', 'de noite', 'noturno', 'madrugada'] },
    { valor: 'tanto', titulo: 'Dia e noite', apelidos: ['dia e noite', 'os dois', 'tanto faz', 'qualquer', 'qualquer um', 'ambos', 'qualquer turno', 'qualquer horario'] },
  ],
  maior_18: [
    { valor: 'sim', titulo: 'Sim', apelidos: ['sim', 'tenho', 'sou maior', 'sou maior de idade', 'tenho sim', 'mais'] },
    { valor: 'nao', titulo: 'Não', apelidos: ['nao', 'nao tenho', 'sou menor', 'sou menor de idade', 'ainda nao', 'menos'] },
  ],
  tipo_vaga: [
    { valor: 'horista', titulo: 'Intermitente', apelidos: ['intermitente', 'horista', 'por turno', 'diarista', 'freela', 'extra'] },
    { valor: 'fixa', titulo: 'Só vaga fixa', apelidos: ['so vaga fixa', 'vaga fixa', 'fixa', 'so fixa', 'clt', 'carteira assinada', 'efetivo'] },
    { valor: 'tanto', titulo: 'Os dois', apelidos: ['os dois', 'as duas', 'tanto faz', 'qualquer', 'qualquer uma', 'ambos', 'ambas'] },
  ],
  tempo: [
    { valor: 'ate_15', titulo: 'Até 15 min', apelidos: ['ate 15 min', 'ate 15', 'ate 15 minutos', 'perto', 'bem perto', 'menos de 15'] },
    { valor: '15_30', titulo: 'De 15 a 30 min', apelidos: ['de 15 a 30 min', '15 a 30', 'de 15 a 30', 'meia hora'] },
    { valor: '30_60', titulo: 'De 30 min a 1 h', apelidos: ['de 30 min a 1 h', '30 min a 1 h', 'de 30 a 60', '30 a 60', 'uma hora', '1 hora'] },
    { valor: 'mais_60', titulo: 'Mais de 1 h', apelidos: ['mais de 1 h', 'mais de uma hora', 'mais de 1 hora', 'longe'] },
  ],
  conducoes: [
    { valor: '0', titulo: 'A pé ou de bicicleta', apelidos: ['a pe ou de bicicleta', 'a pe', 'de bicicleta', 'bicicleta', 'bike', 'nenhuma', 'andando', 'de moto', 'de carro'] },
    { valor: '1', titulo: '1 condução', apelidos: ['1 conducao', 'uma conducao', 'um onibus', '1 onibus', 'uma', 'um', '1'] },
    { valor: '2', titulo: '2 ou mais', apelidos: ['2 ou mais', 'duas', 'dois onibus', '2 onibus', '2', '3', 'tres', 'mais de uma', 'duas conducoes'] },
  ],
  volta: [
    { valor: 'tem', titulo: 'Tem', apelidos: ['tem', 'sim', 'tem sim', 'tenho'] },
    { valor: 'nao_tem', titulo: 'Não tem', apelidos: ['nao tem', 'nao', 'nao tenho'] },
    { valor: 'nao_sei', titulo: 'Não sei', apelidos: ['nao sei', 'sei la', 'nao faco ideia'] },
  ],
  ctps: [
    { valor: 'tem', titulo: 'Tenho', apelidos: ['tenho', 'sim', 'tenho sim', 'ja tenho', 'tem'] },
    { valor: 'nao_tem', titulo: 'Não tenho', apelidos: ['nao tenho', 'nao', 'ainda nao'] },
    { valor: 'nao_sei', titulo: 'Não sei', apelidos: ['nao sei', 'sei la'] },
  ],
  conta: [
    { valor: 'sim', titulo: 'Tenho', apelidos: ['tenho', 'sim', 'tenho sim', 'ja tenho', 'tem'] },
    { valor: 'nao', titulo: 'Não tenho', apelidos: ['nao tenho', 'nao', 'ainda nao'] },
  ],
  adaptacao: [
    { valor: 'nao', titulo: 'Não preciso', apelidos: ['nao preciso', 'nao', 'nenhuma', 'nao precisa', 'nada'] },
    { valor: 'sim', titulo: 'Sim, vou explicar', apelidos: ['sim vou explicar', 'sim', 'preciso', 'vou explicar'] },
  ],
  banco: [
    { valor: 'sim', titulo: 'Sim, quero', apelidos: ['sim quero', 'sim', 'quero', 'pode', 'claro'] },
    { valor: 'nao', titulo: 'Agora não', apelidos: ['agora nao', 'nao', 'nao quero'] },
  ],
};

/** O pedido de uma pessoa: seguir com as perguntas ou esperar a gerente. */
export const OPCOES_DA_PESSOA: OpcaoDoPasso[] = [
  { valor: 'continuar', titulo: 'Continuar', apelidos: ['continuar', 'continua', 'vamos', 'sim', 'pode continuar', 'seguir', 'bora'] },
  { valor: 'esperar', titulo: 'Esperar a gerente', apelidos: ['esperar a gerente', 'esperar', 'espero', 'vou esperar', 'prefiro esperar'] },
];

/** O id de cada opção: a abertura e o pedido de uma pessoa têm os nomes da especificação; os passos, `pre:<passo>:<valor>`. */
export function idDaOpcao(passo: Passo | 'pessoa', valor: string): string {
  if (passo === 'abertura') return `pre:${valor}`;
  return `pre:${passo}:${valor}`;
}

/** As opções de um passo como o envio recebe. */
export function opcoesDoEnvio(passo: Passo | 'pessoa', opcoes: OpcaoDoPasso[]): OpcaoDoEnvio[] {
  return opcoes.map((o) => ({ id: idDaOpcao(passo, o.valor), titulo: o.titulo, ...(o.descricao ? { descricao: o.descricao } : {}) }));
}

/** O toque `pre:<passo>:<valor>` (ou a abertura `pre:<valor>`): de qual passo e qual valor. */
export function lerIdDaOpcao(id: unknown): { passo: Passo | 'pessoa'; valor: string } | null {
  const s = String(id ?? '');
  if (!s.startsWith('pre:')) return null;
  const resto = s.slice(4);
  if (['comecar', 'pessoa', 'agora_nao'].includes(resto)) return { passo: 'abertura', valor: resto };
  const i = resto.indexOf(':');
  if (i <= 0) return null;
  const passo = resto.slice(0, i);
  const valor = resto.slice(i + 1);
  if (!valor) return null;
  if (passo === 'pessoa') return { passo: 'pessoa', valor };
  return ehPasso(passo) ? { passo, valor } : null;
}

/**
 * Qual opção a pessoa escreveu: na conexão por QR Code o número da opção ("1", "2)"); o título ou um apelido inteiro; ou o
 * texto que COMEÇA por um deles ("Tenho. Quer que eu mande foto do RG?" = "Tenho"). Os mais longos primeiro ("não tenho"
 * antes de "não"). Na API oficial o número solto não é o índice (lá há botões, e "1" na condução é "1 condução").
 */
export function casarOpcao(texto: unknown, opcoes: OpcaoDoPasso[], canal: 'cloud' | 'evolution'): OpcaoDoPasso | null {
  const n = normalizar(texto);
  if (!n) return null;
  if (canal === 'evolution' && /^\d{1,2}$/.test(n)) {
    const i = Number(n) - 1;
    return i >= 0 && i < opcoes.length ? opcoes[i] : null;
  }
  const jeitos: { o: OpcaoDoPasso; a: string }[] = [];
  for (const o of opcoes) for (const a of new Set([normalizar(o.titulo), ...(o.apelidos ?? []).map(normalizar)])) if (a) jeitos.push({ o, a });
  jeitos.sort((x, y) => y.a.length - x.a.length);
  for (const { o, a } of jeitos) if (n === a) return o;
  for (const { o, a } of jeitos) if (n.startsWith(`${a} `)) return o;
  return null;
}

// ───────────────────────── as respostas livres ─────────────────────────

const NOME_DO_DIA: Record<string, string> = {
  seg: 'seg', segunda: 'seg', '2a': 'seg',
  ter: 'ter', terca: 'ter', '3a': 'ter',
  qua: 'qua', quarta: 'qua', '4a': 'qua',
  qui: 'qui', quinta: 'qui', '5a': 'qui',
  sex: 'sex', sexta: 'sex', '6a': 'sex',
  sab: 'sab', sabado: 'sab', sabados: 'sab',
  dom: 'dom', domingo: 'dom', domingos: 'dom',
};

/** Os dias que a pessoa escreveu ("segunda, quarta e sexta", "de quinta a domingo", "fim de semana"), na ordem da semana. */
export function lerDias(texto: unknown): string[] {
  const n = normalizar(texto).replace(/\bfeira\b/g, ' ').replace(/\s+/g, ' ');
  if (!n) return [];
  if (/\b(qualquer dia|todos os dias|todo dia)\b/.test(n)) return [...DIAS_TODOS];
  const achados = new Set<string>();
  if (/\b(fim|final|fins|finais) de semana\b/.test(n)) ['sab', 'dom'].forEach((d) => achados.add(d));
  const palavras = n.split(' ');
  for (let i = 0; i < palavras.length; i++) {
    const d = NOME_DO_DIA[palavras[i]];
    if (!d) continue;
    // "de quinta a domingo": o intervalo
    if ((palavras[i + 1] === 'a' || palavras[i + 1] === 'ate') && NOME_DO_DIA[palavras[i + 2]]) {
      const a = DIAS_TODOS.indexOf(d);
      const b = DIAS_TODOS.indexOf(NOME_DO_DIA[palavras[i + 2]]);
      for (let k = a; ; k = (k + 1) % 7) {
        achados.add(DIAS_TODOS[k]);
        if (k === b) break;
      }
      i += 2;
      continue;
    }
    achados.add(d);
  }
  return DIAS_TODOS.filter((d) => achados.has(d));
}

/** Os dias de cada opção da lista de dias (null = "Outros dias": a pessoa escreve). */
export function diasDaOpcao(valor: string): string[] | null {
  switch (valor) {
    case 'todos':
      return [...DIAS_TODOS];
    case 'semana':
      return ['seg', 'ter', 'qua', 'qui', 'sex'];
    case 'fim':
      return ['sab', 'dom'];
    case 'sex_dom':
      return ['sex', 'sab', 'dom'];
    default:
      return null;
  }
}

/** O tempo até a loja pelo que a pessoa escreveu ("uns 20 minutos", "1 hora e meia", "meia hora"); null sem número. */
export function lerTempo(texto: unknown): string | null {
  const n = normalizar(texto);
  if (!n) return null;
  let min: number | null = null;
  const horas = n.match(/(\d+(?: \d+)?) ?(h|hora|horas)\b/);
  if (/\bmeia hora\b/.test(n) && !horas) min = 30;
  if (horas) min = Number(horas[1].split(' ')[0]) * 60 + (/\be meia\b/.test(n) ? 30 : 0);
  const minutos = n.match(/(\d+) ?(min|mins|minuto|minutos)\b/);
  if (minutos) min = (min ?? 0) + Number(minutos[1]);
  if (min === null) return null;
  if (min <= 15) return 'ate_15';
  if (min <= 30) return '15_30';
  if (min <= 60) return '30_60';
  return 'mais_60';
}

/**
 * O gasto por dia, quando dá para ler UM valor ("R$ 10,00", "10 reais", "uns 15"): o número com 2 casas; senão null (o
 * texto vai sempre como veio para `pre_respostas.gasto`). "Não gasto nada" = 0.
 */
export function lerGasto(texto: unknown): number | null {
  const t = String(texto ?? '');
  const n = normalizar(t);
  if (/\b(nao gasto|nada|zero|gasto nada)\b/.test(n) && !/\d/.test(t)) return 0;
  const valores = t.match(/\d{1,4}(?:[.,]\d{1,2})?/g) ?? [];
  if (valores.length !== 1) return null;
  const v = Number(valores[0].replace(',', '.'));
  return Number.isFinite(v) && v >= 0 && v < 10_000 ? Math.round(v * 100) / 100 : null;
}

const SAUDACOES = new Set(['oi', 'ola', 'oie', 'bom dia', 'boa tarde', 'boa noite', 'tudo bem', 'ok', 'sim', 'nao', 'obrigado', 'obrigada', 'blz', 'beleza', 'certo']);

/**
 * O nome que a pessoa escreveu, sem o "meu nome é", "me chamo", "sou a" na frente e sem a pontuação no fim; null quando
 * não parece um nome (saudação, número, uma letra só).
 */
export function lerNome(texto: unknown): string | null {
  let t = umaLinha(texto, 200)
    .replace(/^(oi|ol[aá]|bom dia|boa tarde|boa noite)[\s,!.]*/i, '')
    .replace(/^(meu nome (é|e)|me chamo|eu sou( o| a)?|sou( o| a)?|aqui (é|e)( o| a)?|pode me chamar de)\s+/i, '')
    .replace(/[\s.!,;:]+$/, '')
    .trim();
  t = umaLinha(t, LETRAS_DO_NOME);
  const n = normalizar(t);
  if (!n || SAUDACOES.has(n) || /\d/.test(t)) return null;
  if ((n.match(/[a-z]/g) ?? []).length < 2) return null;
  return t;
}

/** O bairro veio com rua, número, CEP ou complemento? (o protótipo: "Só o bairro, sem o endereço"). */
export function pareceEndereco(texto: unknown): boolean {
  const t = String(texto ?? '');
  const n = normalizar(t);
  if (/\d{5}\s?-?\s?\d{3}/.test(t)) return true; // CEP
  return /\d/.test(t) && /\b(rua|r|avenida|av|travessa|tv|alameda|al|estrada|rodovia|rod|praca|numero|n|no|apto|apartamento|ap|casa|bloco|bl|lote|qd|quadra)\b/.test(n);
}

/** "Tenho 17", "17 anos", "sou de menor": a idade escrita vira o "18 anos ou mais?" (null quando não dá para ler). */
export function lerMaioridade(texto: unknown): boolean | null {
  const n = normalizar(texto);
  if (/\b(de menor|menor de idade)\b/.test(n)) return false;
  if (/\b(de maior|maior de idade)\b/.test(n)) return true;
  const m = n.match(/\b(\d{1,2})\b(?: anos?)?/);
  if (!m) return null;
  const idade = Number(m[1]);
  return idade >= 10 && idade <= 99 ? idade >= 18 : null;
}

// ───────────────────────── os textos (o protótipo, literal) ─────────────────────────

/** "Para seguir, toque numa das opções 👇" — a repetição da pergunta de botão quando a resposta não casa. */
export const TEXTO_PARA_SEGUIR = 'Para seguir, toque numa das opções 👇';
/** Na conexão por QR Code não há botão: as opções vão numeradas (`menuNumerado`). */
export const textoParaSeguir = (canal: 'cloud' | 'evolution'): string =>
  canal === 'evolution' ? 'Para seguir, responda com o número de uma das opções 👇' : TEXTO_PARA_SEGUIR;
/** A retomada pelo atendente (a pessoa voltou depois de 24 h, ou pediu de novo). */
export const TEXTO_RETOMADA = 'Vamos continuar de onde paramos.';
/** O bairro com rua ou número (o protótipo: "Só o bairro, sem o endereço"). */
export const TEXTO_SO_O_BAIRRO = 'Só o nome do bairro, por favor, sem a rua e o número.';
/** O documento oferecido (o protótipo, bloco 3). */
export const TEXTO_DO_DOCUMENTO =
  'Não precisa! Por segurança, não mande foto nem número de documento por aqui. Se a loja seguir com você, chega um link seguro do Regem para isso.';
/** A ficha que já está com a gerente (a especificação, A1 item 2). */
export const TEXTO_FICHA_COM_A_GERENTE = 'Você já tem uma ficha aqui, e a gerente está com ela. A resposta vem por aqui.';
/** "Esperar a gerente" (o protótipo, bloco 4). */
export const TEXTO_ESPERAR = 'Combinado. Quando quiser continuar, é só escrever aqui.';
/** O "Pedir explicação" anotado (o protótipo, "O retorno ao candidato"). */
export const TEXTO_EXPLICACAO_ANOTADA = 'Pedido anotado. A gerente vai te explicar por aqui.';
/** "Agora não" na abertura (o protótipo não traz: texto curto, sem prometer nada). */
export const TEXTO_AGORA_NAO = 'Tudo bem! Quando quiser fazer a pré-entrevista, é só escrever aqui.';
/** O banco de talentos: o "Sim, quero" e o "Agora não" (o protótipo não traz: texto curto). */
export const TEXTO_BANCO_SIM =
  'Combinado! Você está no banco de talentos da loja por 12 meses. Se abrir outra vaga, a loja te avisa por aqui. Para sair, é só pedir.';
export const TEXTO_BANCO_NAO = 'Tudo bem! Obrigado pelo interesse.';

/** As quatro bolhas da abertura (o protótipo, bloco 1); a última com os botões. */
export function mensagensDaAbertura(loja: string): MensagemDoPortao[] {
  const nome = umaLinha(loja, 80) || 'loja';
  return [
    { texto: `Olá! Eu sou o assistente virtual da ${nome}, um robô. Quem decide a vaga é uma pessoa da loja, a gerente.` },
    { texto: 'Vou fazer umas perguntas rápidas, iguais para todos da vaga. As respostas servem só para esta seleção.' },
    {
      texto:
        'Quem cuida dos seus dados: a loja e o Regem (o sistema da loja). A conversa passa pelo WhatsApp, da Meta, e pela empresa de IA que ajuda o atendente. Esta conversa fica guardada por 90 dias, e a decisão, por 2 anos. Para apagar seus dados, é só pedir aqui.',
    },
    {
      texto: 'Não mande documento, número de documento nem chave Pix por aqui. Para falar com uma pessoa a qualquer momento, toque em "Falar com uma pessoa".',
      opcoes: opcoesDoEnvio('abertura', OPCOES_DO_PASSO.abertura!),
    },
  ];
}

/** O que a pergunta precisa saber da ficha e da loja para sair (o nome, o turno, a hora do fim do turno da noite). */
export interface ContextoDaPergunta {
  nome?: string | null;
  turno?: string | null;
  /** A função: as da página de vagas e as vagas CLT abertas da loja (`opcoesDaFuncao`). */
  funcoes?: OpcaoDoPasso[];
  /** A hora em que o turno da noite acaba ("3h"), da página de vagas; null = "depois do fim do turno". */
  fimDaNoite?: string | null;
  /** A resposta anterior foi o "Pular" (o "Anotado!" só sai quando a pessoa contou alguma coisa). */
  pulou?: boolean;
  /** A pergunta volta depois de uma pausa ("Continuar", a retomada): sem o "Prazer, …!" e sem o "Anotado!". */
  retomando?: boolean;
}

const TEXTO_DO_TIPO_DE_VAGA = [
  'Que tipo de vaga você quer?',
  'Intermitente: com carteira assinada; a loja chama para cada turno, e você aceita ou não; não tem renda fixa no mês.',
  'Vaga fixa (CLT): salário todo mês, na escala 12x36 (12 horas de trabalho e 36 de descanso) ou 5x2 (5 dias de trabalho e 2 de folga).',
].join('\n');

/** A pergunta de um passo (o texto do protótipo e as opções). */
export function perguntaDoPasso(passo: Passo, c: ContextoDaPergunta = {}): MensagemDoPortao {
  const comOpcoes = (texto: string, p: Passo, botaoLista?: string): MensagemDoPortao => ({
    texto,
    opcoes: opcoesDoEnvio(p, OPCOES_DO_PASSO[p] ?? []),
    ...(botaoLista ? { botaoLista } : {}),
  });
  switch (passo) {
    case 'abertura': {
      const a = mensagensDaAbertura('');
      return a[a.length - 1];
    }
    case 'nome':
      return { texto: 'Para começar, qual é o seu nome?' };
    case 'funcao': {
      const p = c.retomando ? '' : primeiroNome(c.nome);
      return { texto: `${p ? `Prazer, ${p}! ` : ''}Para qual função?`, opcoes: opcoesDoEnvio('funcao', c.funcoes ?? []), botaoLista: 'Ver as funções' };
    }
    case 'ja_trabalhou': {
      // Sem função aberta na página (nem vaga CLT), a pergunta da função não sai: o "Prazer" vem aqui.
      const p = !c.retomando && !(c.funcoes ?? []).length ? primeiroNome(c.nome) : '';
      return comOpcoes(`${p ? `Prazer, ${p}! ` : ''}Já trabalhou nessa função?`, 'ja_trabalhou');
    }
    case 'experiencia':
      return comOpcoes('Se quiser, conte em poucas palavras onde trabalhou ou um curso que fez. Ou toque em "Pular".', 'experiencia');
    case 'dias':
      return comOpcoes(`${c.pulou || c.retomando ? '' : 'Anotado! '}Que dias você pode trabalhar?`, 'dias', 'Ver os dias');
    case 'dias_texto':
      return { texto: 'Escreva os dias que você pode, por exemplo: segunda, quarta e sexta.' };
    case 'turno':
      return comOpcoes('E em que turno?', 'turno');
    case 'maior_18':
      return comOpcoes('Você tem 18 anos ou mais?', 'maior_18');
    case 'tipo_vaga':
      return comOpcoes(TEXTO_DO_TIPO_DE_VAGA, 'tipo_vaga');
    case 'bairro':
      return { texto: 'Em que bairro você mora? Só o bairro, sem o endereço.' };
    case 'tempo':
      return comOpcoes('Quanto tempo leva até a loja?', 'tempo', 'Ver as opções');
    case 'conducoes':
      return comOpcoes('Quantas conduções?', 'conducoes');
    case 'gasto':
      return { texto: 'Quanto você gasta por dia para ir e voltar?' };
    case 'volta':
      return comOpcoes(
        c.turno === 'dia'
          ? 'Tem condução na volta do turno?'
          : `Tem ônibus na volta do turno da noite, ${c.fimDaNoite ? `depois das ${c.fimDaNoite}` : 'depois do fim do turno'}?`,
        'volta',
      );
    case 'ctps':
      return comOpcoes('Você já tem a Carteira de Trabalho Digital?', 'ctps');
    case 'conta':
      return comOpcoes('E conta em banco no seu nome?', 'conta');
    case 'adaptacao':
      return comOpcoes('Precisa de alguma adaptação para a entrevista na loja?', 'adaptacao');
    case 'adaptacao_texto':
      return { texto: 'Pode contar o que você precisa para a entrevista.' };
    case 'banco':
      return comOpcoes(
        'Uma pergunta à parte: quer ficar no banco de talentos da loja por 12 meses e receber aviso de outras vagas? Só entra quem disser sim.',
        'banco',
      );
  }
}

/** O passo tem opções (botão ou lista)? Os outros são de texto livre. */
export const ehPassoDeOpcao = (p: Passo): boolean => p === 'funcao' || !!OPCOES_DO_PASSO[p];
/** O passo aceita texto livre além das opções ("Pular" na experiência). */
export const ehPassoDeTexto = (p: Passo): boolean => ['nome', 'experiencia', 'dias_texto', 'bairro', 'gasto', 'adaptacao_texto'].includes(p);

/** A mensagem do fim (o protótipo, bloco 3). */
export function textoDoFim(nome: unknown): string {
  const p = primeiroNome(nome);
  return `Pronto${p ? `, ${p}` : ''}! Suas respostas foram para a gerente. Quem decide é ela, e você recebe a resposta aqui, neste número.`;
}

/**
 * O menor de 18 que quer a noite (CI-17): o atendente explica a regra e SEGUE — quem decide é a gerente (o protótipo, "A menor
 * de 18 numa vaga da noite"). Com a vaga CLT escolhida, o horário dela; sem, a regra das 22h.
 */
export function textoDoMenorNaNoite(horario: string | null): string {
  return horario
    ? `Obrigado por dizer. Esta vaga é à noite, ${horario}, e pela lei quem tem menos de 18 anos não trabalha depois das 22h. Vou anotar na sua ficha e seguir com as perguntas; quem decide é a gerente.`
    : 'Obrigado por dizer. O turno da noite passa das 22h, e pela lei quem tem menos de 18 anos não trabalha depois desse horário. Vou anotar na sua ficha e seguir com as perguntas; quem decide é a gerente.';
}

/** O pedido de uma pessoa (o protótipo, bloco 4): no horário da equipe e fora dele (com quando a equipe volta). */
export function textoDaPessoa(dentro: boolean, voltaTexto: string | null): string {
  if (dentro) return 'Claro! Avisei a gerente agora, fora da fila dos pedidos. Ela responde por aqui assim que puder. Enquanto isso, quer continuar as perguntas?';
  const quando = quandoAEquipeVolta(voltaTexto);
  return `Claro! A equipe da loja não está agora. Deixei o seu pedido com a gerente: ela responde por aqui ${quando}. Se quiser, seguimos com as perguntas agora.`;
}

/** "amanhã às 11:00" → "amanhã, a partir das 11:00"; sem data → "assim que a equipe voltar". */
export function quandoAEquipeVolta(voltaTexto: string | null): string {
  const v = String(voltaTexto ?? '').trim();
  if (!v || v === 'em breve') return 'assim que a equipe voltar';
  return v.replace(/ às /, ', a partir das ');
}

/** As opções do pedido de uma pessoa, para o envio. */
export const opcoesDaPessoa = (): OpcaoDoEnvio[] => opcoesDoEnvio('pessoa', OPCOES_DA_PESSOA);

// ───────────────────────── a função ─────────────────────────

/** Uma função da página de vagas (o código e o nome) ou uma vaga CLT aberta (o id, o nome da função e a escala). */
export interface FuncaoAberta {
  codigo?: string;
  vagaId?: string;
  nome: string;
  escala?: string | null;
}

/**
 * As opções da função (até 10, sem repetir pelo nome): as funções abertas da página de vagas da loja e as vagas CLT abertas
 * (mig 581). Com o mesmo nome, vale a vaga CLT (a escolha grava `candidato.vaga_id`) e a função guarda o código da página.
 */
export function opcoesDaFuncao(daPagina: FuncaoAberta[], vagasClt: FuncaoAberta[]): OpcaoDoPasso[] {
  const porNome = new Map<string, OpcaoDoPasso>();
  for (const v of vagasClt) {
    const chave = normalizar(v.nome);
    if (!chave || porNome.has(chave) || !v.vagaId) continue;
    porNome.set(chave, { valor: `v:${v.vagaId}`, titulo: umaLinha(v.nome, 60), descricao: `Vaga CLT ${v.escala ?? ''}`.trim() });
  }
  for (const f of daPagina) {
    const chave = normalizar(f.nome);
    if (!chave || porNome.has(chave) || !f.codigo) continue;
    porNome.set(chave, { valor: `f:${f.codigo}`, titulo: umaLinha(f.nome, 60) });
  }
  return [...porNome.values()].slice(0, 10);
}
