import { grau, minuscula } from '../cozinha/cozinha-contas';
import { NORMAS, numeroQueValeOuVem, type AssuntoDaRegra, type NormaId } from '../cozinha/regras-da-cozinha';
import { aLoja, horasDitas, junta } from './equipe-contas';

// O MANUAL E OS PROCEDIMENTOS ESCRITOS da cozinha (fase S3 da "Segurança dos alimentos"): 4 na regra nacional (RDC 216/2004, item 4.11.4),
// 9 em São Paulo (Portaria CVS 3/2026, art. 170), e o manual nas duas. Aqui moram os modelos; quem guarda, assina e publica é o serviço.
//
// COMO O RASCUNHO NASCE, e o que ele nunca faz:
//  • É uma INSTRUÇÃO para a equipe ("Lave…", "Confira…"), escrita com palavras nossas a partir do que a regra manda cada um conter. Texto fixo,
//    sem IA.
//  • O que é FATO da loja (o produto, a empresa, o dia, quem faz) sai do que o Regem já tem. O que ele não sabe vira PERGUNTA, e sem a resposta
//    não há rascunho: ele nunca escreve o que a loja não disse que faz.
//  • Quem assina leu, mudou o que não era assim e responde pelo que está escrito.
//
// Número de regra não entra solto aqui: sai de `regras-da-cozinha.ts`, com a fonte.

export const PROCEDIMENTOS = ['higiene', 'limpeza', 'agua', 'pragas', 'treino', 'chegada', 'manutencao', 'lixo', 'transporte'] as const;
export type Procedimento = (typeof PROCEDIMENTOS)[number];
export const PECAS = ['manual', ...PROCEDIMENTOS] as const;
export type Peca = (typeof PECAS)[number];
export const ehPeca = (v: unknown): v is Peca => typeof v === 'string' && (PECAS as readonly string[]).includes(v);

export type RegraEscrita = 'br' | 'sp';
/** Qual lista vale na loja: a do estado que já vale ou que vai começar, ou a nacional. */
export const regraEscrita = (uf: string | null, dia: string): RegraEscrita => (numeroQueValeOuVem('procedimentos', uf, dia)?.norma.uf === 'SP' ? 'sp' : 'br');
/** Os que a regra pede, na ordem em que a tela mostra. */
export const DA_REGRA: Record<RegraEscrita, readonly Procedimento[]> = {
  br: ['limpeza', 'higiene', 'pragas', 'agua'],
  sp: ['higiene', 'limpeza', 'agua', 'pragas', 'treino', 'chegada', 'manutencao', 'lixo', 'transporte'],
};

const NOMES: Record<Peca, string> = {
  manual: 'Manual de boas práticas',
  higiene: 'Higiene e saúde da equipe',
  limpeza: 'Limpeza da cozinha e dos equipamentos',
  agua: "Limpeza da caixa-d'água",
  pragas: 'Controle de pragas',
  treino: 'Treino da equipe',
  chegada: 'Chegada da mercadoria',
  manutencao: 'Manutenção e termômetros',
  lixo: 'Lixo e resíduos',
  transporte: 'Transporte da comida',
};
export const nomeDaPeca = (p: Peca, regra: RegraEscrita): string => (p === 'agua' && regra === 'sp' ? "Caixa-d'água e água potável" : NOMES[p]);

/** Onde cada norma diz o que a peça tem de conter. */
const ONDE: Record<Peca, { br?: string; sp: string }> = {
  manual: { br: 'item 4.11.1', sp: 'art. 170' },
  higiene: { br: 'item 4.11.8', sp: 'art. 172' },
  limpeza: { br: 'item 4.11.5', sp: 'art. 175' },
  agua: { br: 'item 4.11.7', sp: 'art. 176' },
  pragas: { br: 'item 4.11.6', sp: 'art. 178' },
  treino: { sp: 'art. 173' },
  chegada: { sp: 'art. 174' },
  manutencao: { sp: 'art. 177' },
  lixo: { sp: 'art. 179' },
  transporte: { sp: 'art. 180' },
};
const A_NORMA: Record<RegraEscrita, NormaId> = { br: 'rdc_216_2004', sp: 'cvs_3_2026' };

/** O que o Regem já sabe da loja. */
export interface DadosDaLoja {
  loja: string;
  uf: string | null;
  hoje: string;
  /** Quem responde pela cozinha. */
  responde: string | null;
  /** Os equipamentos que a cozinha mede: o nome, a faixa ("até 5 °C") e as horas. */
  equipamentos: ReadonlyArray<{ nome: string; faixa: string; horas: readonly string[] }>;
  /** O que a loja já marcou para conferir de tempos em tempos: "Coifa: limpar os filtros, todo mês". */
  manutencao: readonly string[];
  /** Quem limpou a caixa-d'água e quem fez o controle de pragas da última vez, pelo comprovante em Vencimentos. A data não entra no texto: ela
   *  muda a cada serviço, e o texto assinado continuaria com a velha. */
  agua: string | null;
  pragas: string | null;
  /** De quantos em quantos meses a loja refaz o treino e o exame, e por quantos dias guarda os registros. */
  repetir: number;
  mesesDoExame: number;
  guardarDias: number;
}

export interface Pergunta {
  chave: string;
  texto: string;
  ajuda?: string;
}
export type Respostas = Readonly<Record<string, string>>;
export interface Secao {
  titulo: string;
  itens: string[];
}
export const SECOES = ['Para que serve', 'Onde vale', 'O passo a passo', 'Quem faz e quem confere', 'O que fica anotado', 'De onde vem'] as const;
/** Quanto cabe em cada resposta e em cada linha do texto. */
export const TETO = { resposta: 400, linha: 500, linhas: 30 } as const;

// ─── As perguntas: só o que o Regem não sabe ─────────────────────────────────

const PERGUNTAS: Record<Peca, (d: DadosDaLoja, regra: RegraEscrita) => Pergunta[]> = {
  manual: () => [
    { chave: 'o_que_faz', texto: 'Em poucas palavras, o que a loja prepara e vende?' },
    { chave: 'agua', texto: 'De onde vem a água da loja: da rua ou de poço?' },
  ],
  higiene: (_d, regra) => [
    { chave: 'maos', texto: 'Que sabonete e que produto para matar os micróbios ficam nas pias?', ajuda: 'Copie do rótulo, com o princípio ativo.' },
    ...(regra === 'br' ? [{ chave: 'treino', texto: 'Quantas horas dura o treino da equipe, e quem dá?' }] : []),
  ],
  limpeza: () => [
    { chave: 'produtos', texto: 'Que produtos a loja usa para lavar e para matar os micróbios?', ajuda: 'Copie do rótulo, com o princípio ativo.' },
    { chave: 'diluir', texto: 'Quanto de cada um por litro de água, e por quantos minutos ele age?', ajuda: 'Está no rótulo. Diga também se a água é fria ou morna.' },
    { chave: 'quando', texto: 'Quando se limpam o piso, as bancadas, os equipamentos e a coifa?' },
    { chave: 'quem', texto: 'Quem limpa?' },
  ],
  agua: (d) => (d.agua ? [] : [{ chave: 'quem', texto: "Quem limpa a caixa-d'água, e quando foi a última vez?", ajuda: 'Se for uma empresa, guarde o comprovante em Vencimentos: o Regem passa a ler de lá.' }]),
  pragas: (d) => (d.pragas ? [] : [{ chave: 'quem', texto: 'Que empresa faz o controle de pragas, e de quanto em quanto tempo?', ajuda: 'Com o comprovante em Vencimentos, o Regem passa a ler de lá.' }]),
  treino: (d) => (d.responde ? [] : [{ chave: 'quem', texto: 'Quem organiza o treino da equipe?' }]),
  chegada: () => [],
  manutencao: (d) => [
    ...(d.manutencao.length ? [] : [{ chave: 'revisao', texto: 'De quanto em quanto tempo os equipamentos são revisados, e por quem?' }]),
    { chave: 'termometro', texto: 'De quanto em quanto tempo os termômetros são conferidos, e por quem?', ajuda: 'A regra chama de calibração.' },
  ],
  lixo: () => [
    { chave: 'coleta', texto: 'Quem busca o lixo comum, o reciclável e o óleo usado, e em que dias?' },
    { chave: 'onde', texto: 'Onde o lixo fica até a coleta?' },
  ],
  transporte: () => [
    { chave: 'quem', texto: 'Quem leva a comida pronta: a loja, o aplicativo ou os dois?' },
    { chave: 'bolsa', texto: 'Em bolsa térmica? Quem limpa, e quando?' },
    { chave: 'tempo', texto: 'Quanto tempo leva o pedido mais longe?' },
  ],
};
export const perguntasDe = (p: Peca, d: DadosDaLoja): Pergunta[] => PERGUNTAS[p](d, regraEscrita(d.uf, d.hoje));
const respondida = (r: Respostas, chave: string): string => (r[chave] ?? '').replace(/\s+/g, ' ').trim();
export const perguntasAbertas = (p: Peca, d: DadosDaLoja, r: Respostas): Pergunta[] => perguntasDe(p, d).filter((q) => !respondida(r, q.chave));

// ─── Os textos ───────────────────────────────────────────────────────────────

const ponto = (t: string): string => (/[.!?]$/.test(t) ? t : `${t}.`);
const quemConfere = (d: DadosDaLoja): string => d.responde ?? 'quem responde pela cozinha';
const servico = (empresa: string): string[] => [ponto(`Quem faz: ${empresa}`), 'O dia da última vez e o da próxima estão em Vencimentos.'];

interface Miolo {
  serve: string;
  vale: string;
  passos: string[];
  quem: string[];
  anota: string[];
}

function miolo(p: Peca, d: DadosDaLoja, r: Respostas): Miolo {
  const regra = regraEscrita(d.uf, d.hoje);
  const sp = regra === 'sp';
  const n = (assunto: AssuntoDaRegra): number => numeroQueValeOuVem(assunto, d.uf, d.hoje)!.valor;
  const dito = (chave: string): string => ponto(respondida(r, chave));
  const dias = `O Regem guarda por ${d.guardarDias} dias ou mais.`;
  const loja = aLoja(d.loja);
  switch (p) {
    case 'higiene':
      return {
        serve: 'Quem prepara não passa doença para a comida.',
        vale: `Para todos que mexem com a comida na ${loja}.`,
        passos: [
          'Lave as mãos ao chegar, ao trocar de tarefa, depois do banheiro, do lixo, do dinheiro e do celular, e antes de tocar na comida pronta.',
          `Como lavar: molhe as mãos e os antebraços, ponha o sabonete, esfregue as palmas, as costas, entre os dedos e as unhas${sp ? ` por ${n('maos_segundos')} segundos ou mais` : ''}, enxágue e seque com papel.`,
          `Nas pias: ${dito('maos')}`,
          'Uniforme limpo, trocado todo dia e usado só dentro da loja. Cabelo preso e coberto. Unhas curtas, sem esmalte. Sem anel, brinco, pulseira nem relógio.',
          `Ferida na mão, tosse ou mal-estar: avise o gerente. A pessoa sai da comida enquanto durar${sp ? ' e vai ao médico' : ''}.`,
          `O exame de quem mexe com a comida é refeito a cada ${d.mesesDoExame} meses${sp ? ', com a coprocultura e o parasitológico' : ''}. A loja anota só a data.`,
          sp
            ? `Todos fazem o curso de boas práticas, de ${horasDitas(n('curso_horas'))} ou mais. O resto está em "${nomeDaPeca('treino', regra)}".`
            : `O treino da equipe é refeito a cada ${d.repetir} meses: a higiene de cada um, como mexer com a comida e as doenças que ela passa. ${dito('treino')}`,
        ],
        quem: ['Todos fazem.', ponto(`Quem confere: ${quemConfere(d)}`)],
        anota: ['O dia do curso e o do exame de cada pessoa.', 'O dia em que alguém saiu da comida, sem o motivo.'],
      };
    case 'limpeza':
      return {
        serve: 'Tirar a sujeira e matar os micróbios do que encosta na comida.',
        vale: `No piso, nas paredes, nas bancadas, nos equipamentos e nos utensílios da ${loja}.`,
        passos: [
          'Tire a sujeira grossa. Nunca varra a seco onde se prepara a comida.',
          'Lave com água e detergente, e enxágue.',
          'Passe o produto que mata os micróbios, espere o tempo dele e enxágue.',
          sp
            ? 'Moedor, fatiador, liquidificador e tudo que tem parte escondida: desmonte e lave uma vez por dia ou mais, e sempre que trocar de alimento.'
            : 'Moedor, fatiador, liquidificador e tudo que tem parte escondida: desmonte antes de lavar.',
          'Use luva de borracha e bota. Com produto forte, também os óculos.',
          `Os produtos: ${dito('produtos')}`,
          `Quanto e por quanto tempo: ${dito('diluir')}`,
          `Quando: ${dito('quando')}`,
        ],
        quem: [`Quem limpa: ${dito('quem')}`, ponto(`Quem confere: ${quemConfere(d)}`)],
        anota: ['O dia, o que foi limpo e quem limpou.', dias],
      };
    case 'agua':
      return {
        serve: 'A água da loja servir para beber, cozinhar e lavar.',
        vale: `Na caixa-d'água da ${loja}.`,
        passos: [
          'A caixa fica tampada, sem rachadura nem vazamento.',
          `A limpeza é feita a cada ${n('agua_meses')} meses, no máximo, e sempre que alguma coisa puder ter sujado a água.`,
          ...(d.agua ? servico(d.agua) : [`Quem limpa: ${dito('quem')}`]),
          'O produto, a quantidade e o tempo ficam escritos no comprovante de quem limpou.',
          ...(sp ? ['Se tiver filtro: limpe ou troque no prazo do fabricante, e guarde o comprovante.'] : []),
        ],
        quem: [ponto(`Quem marca e confere: ${quemConfere(d)}`)],
        anota: ['O comprovante da limpeza, em Vencimentos.', dias],
      };
    case 'pragas':
      return {
        serve: 'Barata, rato, formiga e mosca não entram, não acham comida e não ficam.',
        vale: `Na cozinha, no estoque, no salão e no lixo da ${loja}.`,
        passos: [
          'Comida em pote fechado, longe do chão e da parede.',
          'Lixo tampado, e fora da cozinha antes de encher.',
          'Ralo fechado. Porta e janela fechadas ou com tela.',
          'Olhe as caixas que chegam antes de guardar. O papelão não fica na cozinha.',
          'Viu um sinal? Avise o gerente na hora. Ninguém da loja aplica veneno.',
          'Quando o cuidado do dia não basta, quem aplica o produto é uma empresa licenciada.',
          ...(d.pragas ? servico(d.pragas) : [`Quem faz: ${dito('quem')}`]),
        ],
        quem: ['Todos olham.', ponto(`Quem confere e chama a empresa: ${quemConfere(d)}`)],
        anota: ['O comprovante do serviço, em Vencimentos.', dias],
      };
    case 'treino':
      return {
        serve: 'Quem mexe com a comida sabe como cuidar dela.',
        vale: `Para todos que mexem com a comida na ${loja}.`,
        passos: [
          `Cada pessoa faz um curso de boas práticas de ${horasDitas(n('curso_horas'))} ou mais, e a loja guarda o certificado.`,
          'O curso fala das doenças que a água e a comida passam, da higiene e da saúde da equipe, da água e das pragas, de como mexer com a comida e de como limpar a cozinha.',
          `A loja repassa o que é da casa a cada ${d.repetir} meses, com estes procedimentos na mão.`,
          'Quem entra lê os procedimentos nos primeiros dias, em Tarefas.',
        ],
        quem: [d.responde ? ponto(`Quem organiza: ${d.responde}`) : `Quem organiza: ${dito('quem')}`],
        anota: ['O que foi ensinado, as horas, o dia, quem fez e quem deu.', dias],
      };
    case 'chegada':
      return {
        serve: 'Só entra na loja o que está bom.',
        vale: `Em toda entrega de fornecedor na ${loja}.`,
        passos: [
          'Receba em lugar coberto e limpo, longe do sol e da chuva.',
          'Confira o prazo de validade, a embalagem inteira, a cor, o cheiro e a textura.',
          `Meça e anote a temperatura do que vem frio ou quente. Congelado: ${grau(n('chegada_congelado'))} ou menos. Peixe: até ${grau(n('chegada_peixe'))}. Carne: até ${grau(n('chegada_carne'))}. O resto do frio: até ${grau(n('chegada_frio'))}. Quente: acima de ${grau(n('chegada_quente'))}. Se o rótulo pedir outra, vale a do rótulo.`,
          'Congelado mole, com gelo solto ou com a caixa molhada não entra.',
          'O que não serve volta com o entregador. Se ficar, separe e escreva o que é.',
          'Nada direto no chão. Guarde na hora, primeiro o congelado e o frio.',
        ],
        quem: ['Quem recebe a mercadoria faz.', ponto(`Quem confere: ${quemConfere(d)}`)],
        anota: ['A embalagem, a validade e a temperatura de cada entrega.', dias],
      };
    case 'manutencao':
      return {
        serve: 'O equipamento guarda a comida na temperatura certa, e o termômetro diz a verdade.',
        vale: `Nos equipamentos da ${loja}.`,
        passos: [
          ...d.equipamentos.map((e) => `${e.nome}: ${minuscula(e.faixa)}${e.horas.length ? `, medida às ${junta(e.horas)}` : ''}.`),
          ...(d.manutencao.length ? d.manutencao.map(ponto) : [`A revisão: ${dito('revisao')}`]),
          `Os termômetros: ${dito('termometro')}`,
          'Saiu da faixa? Meça de novo, confira a porta e a borracha, e avise o gerente.',
        ],
        quem: ['Quem está no turno mede.', ponto(`Quem confere e chama o técnico: ${quemConfere(d)}`)],
        anota: ['As medidas, com a hora de cada uma. A que ninguém fez fica em branco.', 'O dia de cada revisão e de cada conferência do termômetro.', dias],
      };
    case 'lixo':
      return {
        serve: 'O lixo não suja a comida nem chama praga.',
        vale: `Na cozinha e no lugar do lixo da ${loja}.`,
        passos: [
          'Lixeira com tampa e pedal, para ninguém pôr a mão.',
          'Tire o lixo antes de encher, e nunca enquanto a mercadoria entra pelo mesmo caminho.',
          `Onde fica até a coleta: ${dito('onde')}`,
          `Quem busca, e quando: ${dito('coleta')}`,
          'Óleo usado: num recipiente duro e fechado, fora da cozinha, com a etiqueta "Resíduo de óleo" e o nome de quem busca. Nunca no ralo nem no lixo comum.',
          'Lave as lixeiras e o lugar do lixo com o mesmo cuidado da cozinha.',
        ],
        quem: ['Quem está no turno tira o lixo.', ponto(`Quem confere: ${quemConfere(d)}`)],
        anota: ['O comprovante de quem buscou o óleo.', dias],
      };
    case 'transporte':
      return {
        serve: 'A comida chega ao cliente como saiu da cozinha.',
        vale: `Em toda entrega da ${loja}.`,
        passos: [
          `Quem leva: ${dito('quem')}`,
          `A bolsa: ${dito('bolsa')}`,
          `O pedido mais longe: ${dito('tempo')}`,
          `A comida quente viaja a ${grau(n('quente_min'))} ou mais, e a fria, a até ${grau(n('balcao_frio_max'))}.`,
          'O pacote sai com o lacre e com a frase "Produto para consumo imediato."',
          'Comida pronta não divide a bolsa com comida crua.',
        ],
        quem: ['Quem despacha fecha e lacra.', ponto(`Quem confere: ${quemConfere(d)}`)],
        anota: ['O dia em que a bolsa ou o veículo foi limpo, quem limpou e qual foi.', dias],
      };
    case 'manual':
      return {
        serve: 'Contar como a loja cuida da comida, do prédio e da equipe.',
        vale: `Em toda a ${loja}.`,
        passos: [
          `O que a loja faz: ${dito('o_que_faz')}`,
          `A água: ${dito('agua')} A caixa é limpa a cada ${n('agua_meses')} meses, no máximo.`,
          'O prédio: piso, parede e teto lisos, claros e sem buraco. Luz com proteção. Ralo com tampa.',
          `Os equipamentos: ${d.equipamentos.length ? ponto(junta(d.equipamentos.map((e) => `${e.nome} (${minuscula(e.faixa)})`))) : 'cada geladeira, freezer e estufa fica na faixa da regra, e a loja mede e anota.'}`,
          'A comida: do estoque sai primeiro o que vence primeiro. Tudo que é aberto ou preparado leva a etiqueta com a data.',
          `A equipe: ${sp ? `o curso de ${horasDitas(n('curso_horas'))} ou mais` : `o treino a cada ${d.repetir} meses`}, o exame a cada ${d.mesesDoExame} meses e as mãos lavadas.`,
          `O passo a passo de cada assunto está nos procedimentos: ${junta(DA_REGRA[regra].map((x) => minuscula(nomeDaPeca(x, regra))))}.`,
        ],
        quem: [ponto(`Quem responde pela cozinha: ${d.responde ?? 'a loja ainda vai dizer'}`)],
        anota: [`As medidas, os comprovantes e quem leu cada procedimento. ${dias}`],
      };
  }
}


/** O rascunho, ou nulo enquanto faltar resposta: ninguém assina uma frase que a loja não disse. */
export function rascunhoDe(p: Peca, d: DadosDaLoja, r: Respostas): Secao[] | null {
  if (perguntasAbertas(p, d, r).length) return null;
  const regra = regraEscrita(d.uf, d.hoje);
  const m = miolo(p, d, r);
  const onde = ONDE[p];
  const fontes = [`${NORMAS[A_NORMA[regra]].nome}, ${onde[regra] ?? onde.sp}.`, ...(regra === 'sp' && onde.br ? [`${NORMAS.rdc_216_2004.nome}, ${onde.br}.`] : [])];
  const partes = [[m.serve], [m.vale], m.passos, m.quem, m.anota, fontes];
  return SECOES.map((titulo, i) => ({ titulo, itens: partes[i] }));
}

/** O texto que a pessoa mudou à mão: as mesmas partes, na mesma ordem, sem parte vazia. Devolve o motivo da recusa, ou o texto limpo. */
export function lerTextoMudado(v: unknown): { texto: Secao[] } | { recusa: string } {
  if (!Array.isArray(v) || v.length !== SECOES.length) return { recusa: 'O texto não veio inteiro. Atualize a tela e tente de novo.' };
  const texto: Secao[] = [];
  for (let i = 0; i < SECOES.length; i++) {
    const s = v[i] as { titulo?: unknown; itens?: unknown } | null;
    if (!s || s.titulo !== SECOES[i] || !Array.isArray(s.itens)) return { recusa: 'O texto não veio inteiro. Atualize a tela e tente de novo.' };
    if (s.itens.some((x) => typeof x !== 'string')) return { recusa: 'O texto não veio inteiro. Atualize a tela e tente de novo.' };
    const itens = (s.itens as string[]).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!itens.length) return { recusa: `Falta escrever "${SECOES[i]}".` };
    if (itens.length > TETO.linhas) return { recusa: `"${SECOES[i]}" tem linhas demais: até ${TETO.linhas}.` };
    if (itens.some((x) => x.length > TETO.linha)) return { recusa: `Uma linha de "${SECOES[i]}" passou de ${TETO.linha} letras.` };
    texto.push({ titulo: SECOES[i], itens });
  }
  return { texto };
}
/** Só as respostas das perguntas que a peça faz, limpas. A resposta vazia apaga a de antes. */
export function lerRespostas(p: Peca, d: DadosDaLoja, v: unknown): { respostas: Record<string, string> } | { recusa: string } {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return { recusa: 'As respostas não vieram. Atualize a tela e tente de novo.' };
  const respostas: Record<string, string> = {};
  const chaves = perguntasDe(p, d).map((q) => q.chave);
  if (Object.keys(v).some((c) => !chaves.includes(c))) return { recusa: 'As perguntas mudaram. Atualize a tela e responda de novo.' };
  for (const q of perguntasDe(p, d)) {
    const x = (v as Record<string, unknown>)[q.chave];
    if (x === undefined || x === null) continue;
    if (typeof x !== 'string') return { recusa: 'As respostas não vieram. Atualize a tela e tente de novo.' };
    const t = x.replace(/\s+/g, ' ').trim();
    if (t.length > TETO.resposta) return { recusa: `Uma resposta passou de ${TETO.resposta} letras.` };
    respostas[q.chave] = t;
  }
  return { respostas };
}
/** O texto como o banco o devolve, na ordem de sempre: o jsonb guarda os campos na ordem dele, e a comparação é letra por letra. */
export const textoGuardado = (v: unknown): Secao[] | null =>
  Array.isArray(v) ? v.map((s: { titulo?: unknown; itens?: unknown }) => ({ titulo: String(s?.titulo ?? ''), itens: Array.isArray(s?.itens) ? s.itens.map(String) : [] })) : null;
export const mesmoTexto = (a: readonly Secao[] | null, b: readonly Secao[] | null): boolean => JSON.stringify(a) === JSON.stringify(b);

// ─── A situação de cada um ───────────────────────────────────────────────────

/** `ok`: assinado, e o texto de agora é o que foi assinado. `rascunho`: pronto para ler e assinar. `pergunta`: falta a loja contar. */
export type SituacaoDaPeca = 'ok' | 'rascunho' | 'pergunta';
export const NOME_DA_SITUACAO_DA_PECA: Record<SituacaoDaPeca, string> = { ok: 'Assinado', rascunho: 'Rascunho pronto', pergunta: 'Falta você responder' };
