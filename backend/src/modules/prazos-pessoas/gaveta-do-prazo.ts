import { DIAS_DA_EMPRESA, DIAS_DO_RETORNO, ultimoDia } from '../ponto/afastamento';
import {
  abaixoDoPiso, afastamentosDeHoje, anosDeCasa, decidirAExperienciaAte, licencaDoPai, margemDaDataBase, prazoDaRescisao, proximoPagamento, somarDias,
} from './contas-dos-prazos';
import { semBanco } from './dia-de-banco';
import { cedoParaComecar, datasDasFerias, diasEmDobro, periodoDeFerias, proximoDiaQueServe, valorDasFerias, type DatasDasFerias, type Impedimentos } from './ferias';
import { diasDas, prazoDoPapel } from './ferias-em-aberto';
import {
  faltaNaRescisao, feriasDaPessoa, oQueFalta, oQueFaltaEscrito, parteDaExperiencia, type LinhaDoPrazo, type LojaDosPrazos, type PessoaDosPrazos,
} from './linhas-dos-prazos';
import { FERIAS, FONTES, RESCISAO, type ChaveDaFonte, type Fonte } from './regras-dos-prazos';
import { diaBr, diaComSemana, emReais, mesEscrito, nomes, plural, primeiroNome, quantoFalta, SEMANA } from './textos';

// A GAVETA de cada prazo: o que é, as datas, a conta, o que conferir e o que dá para fazer, com as palavras do protótipo. Tudo pronto: a tela
// desenha e não calcula data nem dinheiro. Sem banco e sem relógio.
//
// O corpo é fechado: toda parte tem as mesmas listas, e a que não se usa vem vazia (ERR-1919). Valor em reais só entra com `comValores`.

export type Tom = 'crit' | 'warn' | 'ok' | 'info' | 'ouro' | 'neu';
export interface Topo {
  tom: Tom;
  titulo: string;
  texto: string;
}
export interface DataDaGaveta {
  nome: string;
  dia: string;
  nota: string;
  /** "em 2 dias". */
  quando: string;
  tom: Tom | null;
}
export interface PassoDaGaveta {
  chave: 'conta' | 'pagamento' | 'exame' | 'papeis';
  nome: string;
  nota: string;
  feitoEm: string | null;
}
export interface ParteDaGaveta {
  titulo: string;
  datas: DataDaGaveta[];
  pares: Array<{ nome: string; valor: string; nota: string | null }>;
  passos: PassoDaGaveta[];
  periodos: Array<{ dias: number; de: string; ate: string }>;
  textos: Array<{ nome: string | null; texto: string }>;
}

export const ACOES = [
  'completar', 'recado_dados', 'escolher_data', 'papel_entregue', 'ferias_pagas', 'desfazer_ferias', 'recado_ferias', 'renovar', 'renovou_a_tempo', 'segue', 'fica',
  'virou_normal', 'encerrar', 'desligar', 'recado_renovacao', 'recado_encerramento', 'conta_chegou', 'paguei', 'exame_feito', 'papeis_entregues', 'recado_rescisao', 'recado_previdencia', 'ja_avisei', 'cobrir',
  'nasceu', 'turnos_cobertos', 'recado_piso', 'salario_certo', 'ver_convencao', 'reajuste_feito', 'imprimir', 'adiar',
] as const;
export type ChaveDaAcao = (typeof ACOES)[number];
export interface AcaoDaGaveta {
  chave: ChaveDaAcao;
  rotulo: string;
  principal: boolean;
  /** Pede o PIN de aprovação. */
  pin: boolean;
  /** Quando a ação é ir a outra tela: a rota dela. */
  rota: string | null;
}

export interface CorpoDaGaveta {
  topo: Topo;
  partes: ParteDaGaveta[];
  acoes: AcaoDaGaveta[];
  fontes: Fonte[];
}

/** O que a convenção da loja diz, para as frases: só o que alguém conferiu. */
export interface ConvencaoNaGaveta {
  /** "A convenção do Rio". */
  nome: string;
  fim: string | null;
  /** Centavos. */
  pisoEspecial: number | null;
  multa: number | null;
  homologaDepoisDe: number | null;
}

/** O que só a gaveta aberta precisa ler. Nulo: não deu para saber, e a frase diz isso. */
export interface DetalhesDaGaveta {
  /** Faltas sem justificativa e atrasos da pessoa no período que interessa, e quantas em cada cem tarefas dela foram feitas. */
  faltas: number | null;
  atrasos: number | null;
  tarefasFeitas: number | null;
  /** Quem mais da mesma função está de férias nos mesmos dias. */
  outrosDeFerias: string[];
  /** Quantos turnos dela caem na licença. */
  turnosNaLicenca: number | null;
}
export const SEM_DETALHES: DetalhesDaGaveta = { faltas: null, atrasos: null, tarefasFeitas: null, outrosDeFerias: [], turnosNaLicenca: null };

export interface ContextoDaGaveta {
  hoje: string;
  pessoa: PessoaDosPrazos | null;
  loja: LojaDosPrazos;
  convencao: ConvencaoNaGaveta | null;
  detalhes: DetalhesDaGaveta;
  /** Quem abriu vê salário, piso e custo? Só o presidente. */
  comValores: boolean;
  ehPresidente: boolean;
  /** O ajuste "Preparar o recado de cada prazo". */
  comRecado: boolean;
}

// ─── As peças ────────────────────────────────────────────────────────────────

const parte = (titulo: string, conteudo: Partial<Omit<ParteDaGaveta, 'titulo'>>): ParteDaGaveta => ({
  titulo, datas: [], pares: [], passos: [], periodos: [], textos: [], ...conteudo,
});
const nomear = (lista: ReadonlyArray<readonly [string | null, string]>): ParteDaGaveta['textos'] => lista.map(([nome, texto]) => ({ nome, texto }));

type LinhaDeData = readonly [nome: string, dia: string, nota: string, tom?: Tom];
const datas = (hoje: string, l: readonly LinhaDeData[]): DataDaGaveta[] =>
  l.map(([nome, dia, nota, tom]) => ({ nome, dia, nota, quando: quantoFalta(dia, hoje), tom: tom ?? (dia < hoje ? 'neu' : null) }));

const COM_PIN = new Set<ChaveDaAcao>([
  'recado_dados', 'recado_ferias', 'renovar', 'renovou_a_tempo', 'encerrar', 'recado_renovacao', 'recado_encerramento', 'recado_rescisao', 'recado_previdencia', 'recado_piso',
]);
/** O que a gerência faz: anotar o que aconteceu na loja. Dinheiro, contrato e recado com nome de pessoa são do presidente. */
export const ACOES_DA_GERENCIA: ReadonlySet<ChaveDaAcao> = new Set([
  'completar', 'escolher_data', 'papel_entregue', 'desfazer_ferias', 'exame_feito', 'papeis_entregues', 'cobrir', 'nasceu', 'turnos_cobertos', 'ver_convencao', 'imprimir', 'adiar',
]);
export const pedePin = (a: ChaveDaAcao): boolean => COM_PIN.has(a);

function acoes(c: ContextoDaGaveta, l: ReadonlyArray<readonly [ChaveDaAcao, string, string?]>): AcaoDaGaveta[] {
  return l
    .filter(([chave]) => (c.ehPresidente || ACOES_DA_GERENCIA.has(chave)) && (c.comRecado || !chave.startsWith('recado_')))
    .map(([chave, rotulo, rota], n) => ({ chave, rotulo, principal: n === 0, pin: COM_PIN.has(chave), rota: rota ?? null }));
}

interface Corpo {
  topo: Topo;
  partes: ParteDaGaveta[];
  acoes: AcaoDaGaveta[];
  fontes: readonly ChaveDaFonte[];
}
type Montar = (l: LinhaDoPrazo, p: PessoaDosPrazos, c: ContextoDaGaveta) => Corpo;

const contagem = (n: number | null, um: string, varios: string, nenhum: string): string => (n === null ? 'Não consegui ler' : n === 0 ? nenhum : plural(n, um, varios));

// ─── Cada tipo ───────────────────────────────────────────────────────────────

const falta: Montar = (_l, p, c) => {
  const nome = primeiroNome(p.nome);
  const quais = oQueFalta(p, c.comValores, c.hoje);
  const texto = quais.includes('salario') && quais.length === 1 ? `Sem isso, não dá para comparar o salário de ${nome} com o piso.` : `Sem isso, ninguém avisa das férias de ${nome}.`;
  return {
    topo: { tom: 'ouro', titulo: `Falta ${oQueFaltaEscrito(quais)}`, texto },
    partes: [
      parte('Onde achar', { textos: nomear([[null, 'No contrato, na carteira de trabalho digital ou com a contabilidade.']]) }),
      ...(c.ehPresidente ? [] : [parte('O salário', { textos: nomear([[null, 'O salário é com o presidente.']]) })]),
    ],
    acoes: acoes(c, [['completar', 'Gravar'], ['recado_dados', 'Pedir à contabilidade']]),
    fontes: [],
  };
};

const experiencia: Montar = (_l, p, c) => {
  const { hoje } = c;
  const e = p.experiencia!;
  const nome = primeiroNome(p.nome);
  const { parte: qual, fim } = parteDaExperiencia(e, hoje);
  const primeira = qual === 1;
  const passou = hoje > fim;
  const encerra = e.encerraEm === fim;
  const segueSozinha = primeira && e.renovaSozinha;

  const linhas: LinhaDeData[] = [
    ...(p.admissao ? ([['Entrou', p.admissao, 'Primeiro dia de trabalho']] as LinhaDeData[]) : []),
    ['Decidir até', decidirAExperienciaAte(fim), 'Dá tempo de preparar e assinar o papel', passou ? 'crit' : 'warn'],
    [primeira ? 'Fim da primeira parte' : 'Fim da experiência', fim, primeira ? '45º dia' : '90º dia, o máximo da lei'],
    ...(primeira ? ([[segueSozinha ? 'Se seguir, vai até' : 'Se renovar, vai até', e.fim2, '90º dia, o máximo da lei']] as LinhaDeData[]) : []),
  ];
  const { faltas, atrasos, tarefasFeitas } = c.detalhes;
  const topo: Topo = encerra
    ? {
        tom: passou ? 'crit' : 'warn', titulo: `Encerra em ${diaComSemana(fim, hoje)}`,
        texto: passou ? 'O dia passou e a saída não foi registrada. Sem isso, o contrato virou normal.' : 'Falta registrar o desligamento, para o ponto e o acesso acabarem no dia certo.',
      }
    : passou
      ? { tom: 'crit', titulo: `Os 45 dias acabaram em ${diaComSemana(fim, hoje)}`, texto: 'Se o papel da renovação foi assinado até esse dia, anote. Se não foi, já é contrato normal, sem prazo.' }
      : {
          tom: 'warn', titulo: `${primeira ? '45' : '90'} dias em ${diaComSemana(fim, hoje)}`,
          texto: segueSozinha ? 'Sem resposta, segue até o 90º dia: o contrato já diz as duas datas.' : 'Sem resposta, vira contrato normal no dia seguinte.',
        };

  const escolhas: Array<readonly [ChaveDaAcao, string, string?]> = encerra
    ? [['desligar', 'Registrar o desligamento', '/pessoas'], ['imprimir', 'Imprimir o papel'], ['recado_encerramento', 'Avisar a contabilidade']]
    : passou
      ? [['renovou_a_tempo', 'Renovou a tempo'], ['virou_normal', 'Já é contrato normal']]
      : primeira
        ? segueSozinha
          ? [['segue', 'Segue até o 90º dia'], ['encerrar', 'Encerrar no dia']]
          : [['renovar', 'Renovar'], ['encerrar', 'Encerrar no dia']]
        : [
            ['fica', 'Fica na equipe'], ['encerrar', 'Encerrar no dia'],
            ...(e.renovaSozinha ? [] : ([['imprimir', 'Imprimir a renovação'], ['recado_renovacao', 'Avisar a contabilidade da renovação']] as const)),
          ];
  return {
    topo,
    partes: [
      parte('As datas', { datas: datas(hoje, linhas) }),
      parte('O que o ponto mostra', {
        pares: [
          { nome: 'Faltas sem justificativa', valor: contagem(faltas, 'falta', 'faltas', 'Nenhuma'), nota: null },
          { nome: 'Atrasos', valor: contagem(atrasos, 'atraso', 'atrasos', 'Nenhum'), nota: null },
          { nome: 'Tarefas', valor: tarefasFeitas === null ? 'Nenhuma tarefa no período' : `${tarefasFeitas}% feitas`, nota: null },
        ],
        textos: nomear([[null, `São números. Quem conhece ${nome} é você.`]]),
      }),
      parte('Se encerrar no dia', {
        textos: nomear([[null, 'Não tem aviso prévio nem os 40% do FGTS. A rescisão é paga em 10 dias. Antes do dia, a loja paga metade do que faltava e os 40% do FGTS.']]),
      }),
    ],
    acoes: acoes(c, [...escolhas, ['adiar', 'Lembrar depois']]),
    fontes: ['clt', 'fgtsAntesDoFim'],
  };
};

const ehFimDeSemana = (dia: string): boolean => [0, 6].includes(new Date(`${dia}T12:00:00Z`).getUTCDay());
/** Por que o prazo não é um dia de banco: "cai no feriado de Natal, e na véspera os bancos não atendem". Nulo: é dia de banco. */
export function foraDoBanco(prazo: string, loja: Pick<LojaDosPrazos, 'feriados'>): string | null {
  const vespera = somarDias(prazo, -1);
  const semVespera = semBanco(vespera) && !ehFimDeSemana(vespera) ? ', e na véspera os bancos não atendem' : '';
  const feriado = loja.feriados.get(prazo);
  if (feriado) return `cai no feriado de ${feriado}${semVespera}`;
  return ehFimDeSemana(prazo) ? `cai no fim de semana${semVespera}` : null;
}

function porQueAntes(prazo: string, loja: LojaDosPrazos, hoje: string): string {
  const cai = foraDoBanco(prazo, loja);
  return cai ? `O prazo ${cai}.` : `O prazo da lei é ${diaComSemana(prazo, hoje)}. São ${RESCISAO.folga} dias de folga.`;
}

const rescisao: Montar = (_l, p, c) => {
  const { hoje, loja, convencao } = c;
  const r = p.rescisao;
  const nome = primeiroNome(p.nome);
  const { prazo, seguro } = prazoDaRescisao(p.saiuEm!, loja.feriadosDaCidade);
  const anos = p.admissao ? anosDeCasa(p.admissao, p.saiuEm!) : 0;
  const homologa = convencao?.homologaDepoisDe ?? null;
  const conferir: Array<readonly [string, string]> = [];
  if (homologa !== null && anos >= homologa)
    conferir.push([
      'Homologação',
      homologa > 0
        ? `${nome} tem mais de ${plural(homologa, 'ano', 'anos')} de casa. ${convencao!.nome} manda homologar no sindicato.`
        : `${convencao!.nome} manda homologar toda saída no sindicato.`,
    ]);
  conferir.push(['Se atrasar', `A loja paga um salário a mais, para a pessoa${c.comValores && p.salario !== null ? `: ${emReais(p.salario)}` : ''}.`]);
  const pago = r.pagoEm !== null && r.comComprovante;
  return {
    topo: pago
      ? { tom: hoje > prazo ? 'crit' : 'warn', titulo: `Pago. Falta ${nomes(faltaNaRescisao(r), 3)}`, texto: `É no mesmo prazo do pagamento: ${diaComSemana(prazo, hoje)}.` }
      : hoje > prazo
        ? { tom: 'crit', titulo: `O prazo era ${diaComSemana(prazo, hoje)}`, texto: 'Pague hoje. Com o atraso, a loja deve um salário a mais para a pessoa: a contabilidade confirma.' }
        : hoje > seguro
          ? { tom: 'crit', titulo: `Pagar hoje: o prazo da lei é ${diaComSemana(prazo, hoje)}`, texto: `O último dia seguro era ${diaComSemana(seguro, hoje)}.` }
          : { tom: 'warn', titulo: `Pagar até ${diaComSemana(seguro, hoje)}`, texto: porQueAntes(prazo, loja, hoje) },
    partes: [
      parte('As datas', {
        datas: datas(hoje, [
          ['Saiu', p.saiuEm!, 'Fim do contrato'],
          ['Último dia seguro', seguro, 'Último dia com banco', seguro < hoje ? 'crit' : 'warn'],
          ['Prazo da lei', prazo, '10 dias corridos'],
          ['Exame de saída', prazo, 'No mesmo prazo'],
        ]),
      }),
      parte('O que falta', {
        passos: [
          { chave: 'conta', nome: 'A conta e a guia do FGTS', nota: r.contaEm ? `Chegou em ${diaBr(r.contaEm)}` : 'A contabilidade ainda não mandou', feitoEm: r.contaEm },
          {
            chave: 'pagamento', nome: 'Pagar no banco', feitoEm: pago ? r.pagoEm : null,
            nota: !r.pagoEm ? 'E guardar o comprovante aqui' : r.comComprovante ? `Pago em ${diaBr(r.pagoEm)}` : `Pago em ${diaBr(r.pagoEm)}. Falta o comprovante`,
          },
          { chave: 'exame', nome: 'O exame de saída', nota: r.exameEm ? `Feito em ${diaBr(r.exameEm)}` : 'Marque na clínica. Aqui fica só a data', feitoEm: r.exameEm },
          { chave: 'papeis', nome: 'Entregar os papéis', nota: r.papeisEm ? `Entregues em ${diaBr(r.papeisEm)}` : 'Com a assinatura de quem recebe', feitoEm: r.papeisEm },
        ],
      }),
      parte('Para conferir', { textos: nomear(conferir) }),
    ],
    acoes: acoes(c, [
      ...(pago ? [] : ([['recado_rescisao', 'Cobrar a contabilidade'], ['paguei', 'Já paguei']] as const)),
      ...(r.contaEm ? [] : ([['conta_chegou', 'A conta chegou']] as const)),
      ...(r.exameEm ? [] : ([['exame_feito', 'Exame feito']] as const)),
      ...(r.papeisEm ? [] : ([['papeis_entregues', 'Papéis entregues']] as const)),
      ['adiar', 'Lembrar depois'],
    ]),
    fontes: ['clt', 'exameDeSaida'],
  };
};

const afastamento: Montar = (_l, p, c) => {
  const { hoje } = c;
  const s = afastamentosDeHoje(p.afastamentos, hoje)!;
  const comprido = s.quais.some((x) => x.dias >= DIAS_DO_RETORNO);
  return {
    topo: {
      tom: s.dias > DIAS_DA_EMPRESA ? 'crit' : 'warn', titulo: `${plural(s.dias, 'dia', 'dias')} em 60`,
      texto: s.dias > DIAS_DA_EMPRESA
        ? 'Se for o mesmo motivo, do 16º dia em diante é com a Previdência. Avise a contabilidade hoje.'
        : `Se voltar a se afastar pelo mesmo motivo até ${diaComSemana(s.ate, hoje)}, do 16º dia em diante é com a Previdência.`,
    },
    partes: [
      parte('Os dias', { periodos: s.quais.map((x) => ({ dias: x.dias, de: x.primeiroDia, ate: ultimoDia(x) })) }),
      parte('Para conferir', {
        textos: nomear([
          ['É o mesmo motivo?', 'O Regem não sabe, e não guarda. Só o mesmo motivo se soma. A contabilidade confirma com o atestado que ela recebeu.'],
          ['Voltou depois de 30 dias?', `Aí precisa do exame de retorno. ${comprido ? 'É o caso.' : 'Não é o caso.'}`],
        ]),
      }),
    ],
    acoes: acoes(c, [['recado_previdencia', 'Avisar a contabilidade'], ['ja_avisei', 'Já avisei'], ['adiar', 'Lembrar depois']]),
    fontes: ['previdencia'],
  };
};

const licenca: Montar = (l, p, c) => {
  const { hoje } = c;
  const { dia, certa, anotadaEm } = p.licenca!;
  const x = licencaDoPai(dia);
  const passouPrevista = !certa && hoje > dia;
  const { turnosNaLicenca: turnos } = c.detalhes;
  const daEscala = turnos === null
    ? 'Os dias ainda não estão montados na escala.'
    : turnos === 0
      ? 'Nenhum turno marcado nesses dias.'
      : `${plural(turnos, 'turno fica', 'turnos ficam')} sem gente. Dá para oferecer aos intermitentes.`;
  return {
    topo: {
      tom: passouPrevista ? 'warn' : 'info', titulo: `${x.dias} dias, a partir de ${diaComSemana(x.inicio, hoje)}`,
      texto: certa ? 'É a data certa.' : passouPrevista ? 'Era a data prevista, e ela já passou. Anote o dia do nascimento para a conta ficar certa.' : 'É a data prevista. No dia certo, o Regem refaz a conta.',
    },
    partes: [
      parte('As datas', {
        datas: datas(hoje, [
          ['Avisou a loja', anotadaEm, 'O pedido é 30 dias antes'],
          ['Cobrir os turnos até', l.seguro ?? x.cobrirAte, 'Duas semanas antes', 'warn'],
          ['Licença', x.inicio, `Até ${diaBr(x.fim)}. São ${x.dias} dias para quem nasce em ${x.inicio.slice(0, 4)}`],
          ['Tem proteção até', x.protegeAte, '1 mês depois da licença'],
        ]),
      }),
      parte('Para conferir', {
        textos: nomear([['Quem paga', 'A loja paga, e a Previdência devolve. A contabilidade cuida.'], ['A escala', daEscala]]),
      }),
    ],
    acoes: acoes(c, [
      ...(passouPrevista ? [] : ([['cobrir', 'Cobrir na escala', '/escala']] as const)),
      ...(certa ? [] : ([['nasceu', 'Nasceu: anotar o dia']] as const)),
      ...(passouPrevista ? [] : ([['turnos_cobertos', 'Já cobri os turnos']] as const)),
      ['adiar', 'Lembrar depois'],
    ]),
    fontes: ['licencaDoPai'],
  };
};

const piso: Montar = (_l, p, c) => {
  const { hoje, loja, convencao } = c;
  const folha = proximoPagamento(hoje, loja.feriadosDaCidade);
  const d = abaixoDoPiso({ salario: p.salario!, piso: p.piso!.centavos, pisoDesde: p.piso!.desde, admissao: p.admissao, ate: folha.doMes })!;
  const conferir: Array<readonly [string, string]> = [];
  if (convencao?.pisoEspecial)
    conferir.push([
      'A loja pode usar o piso especial?',
      `Ele é de ${emReais(convencao.pisoEspecial)}, e só vale para quem cumpre as condições da convenção. Se for o caso, o salário está certo. A contabilidade diz.`,
    ]);
  if (convencao?.multa) conferir.push(['Se não corrigir', `A convenção soma multa de ${emReais(convencao.multa)} por pessoa.`]);
  if (!conferir.length) conferir.push(['O salário está certo?', 'A contabilidade confirma qual piso vale para a função.']);
  return {
    topo: {
      tom: 'crit', titulo: `${emReais(d.porMes)} por mês abaixo do piso`,
      texto: d.meses
        ? `Desde ${diaBr(d.desde)}, ${d.meses === 1 ? 'é 1 mês' : `são ${d.meses} meses`}: ${emReais(d.total)}, sem as diferenças de férias, 13º e FGTS.`
        : `Desde ${diaBr(d.desde)}, ainda não fechou um mês.`,
    },
    partes: [
      parte('A conta', {
        pares: [
          { nome: `Piso de ${p.funcao.toLocaleLowerCase('pt-BR')}`, valor: emReais(p.piso!.centavos), nota: `Vale desde ${diaBr(p.piso!.desde)}` },
          { nome: 'Salário hoje', valor: emReais(p.salario!), nota: null },
          { nome: 'Diferença por mês', valor: emReais(d.porMes), nota: null },
          { nome: 'Corrigir até', valor: diaComSemana(folha.dia, hoje), nota: `O pagamento do salário de ${mesEscrito(folha.doMes)}` },
        ],
      }),
      parte('Para conferir', { textos: nomear(conferir) }),
    ],
    acoes: acoes(c, [['recado_piso', 'Mandar à contabilidade'], ['salario_certo', 'A contabilidade disse que está certo'], ['adiar', 'Lembrar depois']]),
    fontes: [],
  };
};

export const impedimentosDe = (p: PessoaDosPrazos, loja: LojaDosPrazos): Impedimentos | null =>
  p.folgas ? { folgas: p.folgas, feriados: loja.feriados, nome: primeiroNome(p.nome) } : null;

const ferias: Montar = (l, p, c) => {
  const { hoje, loja } = c;
  const nome = primeiroNome(p.nome);
  const f = feriasDaPessoa(p, hoje)!;
  const i = impedimentosDe(p, loja);
  const papel = prazoDoPapel(f, { folgas: p.folgas, feriados: loja.feriados, nome });
  const u = papel.ultimos;
  const primeiro = i ? proximoDiaQueServe(cedoParaComecar(hoje), i) : null;
  const emDobro = primeiro ? diasEmDobro(f.limite, primeiro, f.semData) : 0;
  const aMais = emDobro && c.comValores && p.salario !== null ? `: cerca de ${emReais(valorDasFerias(p.salario, emDobro))} a mais` : '';
  const passou = l.situacao === 'passou';

  const topo: Topo = !u
    ? {
        tom: passou ? 'crit' : 'ouro', titulo: 'Falta a folga na Escala',
        texto: `Férias não começam na folga nem nos 2 dias antes. Sem a folga de ${nome}, só dá para dizer que o papel sai, no máximo, até ${diaComSemana(papel.papelNoMaximo, hoje)}.`,
      }
    : u.papel < hoje
      ? {
          tom: 'crit', titulo: 'O papel já devia ter sido entregue',
          texto: primeiro
            ? `Avisando hoje, as férias começam em ${diaComSemana(primeiro, hoje)}${emDobro ? `, e ${plural(emDobro, 'dia sai', 'dias saem')} em dobro${aMais}` : ''}.`
            : 'Avise hoje e escolha a data.',
        }
      : { tom: l.situacao === 'emdia' ? 'ok' : 'warn', titulo: `O papel do aviso sai até ${diaComSemana(u.papel, hoje)}`, texto: `As férias têm de começar até ${diaComSemana(u.comecar, hoje)}.` };

  const folgas = p.folgas?.diasDaSemana.length ? `As folgas são ${nomes(p.folgas.diasDaSemana.map((d) => SEMANA[d]), 7)}. ` : '';
  const porIsso = u && u.comecar !== u.cabe ? ` Por isso o último dia é ${diaComSemana(u.comecar, hoje)}, e não ${diaComSemana(u.cabe, hoje)}.` : '';
  const conta: Array<readonly [string | null, string]> = [
    [null, `${nome} completou 12 meses de trabalho em ${diaBr(f.fim)}. A loja tem mais 12 para dar as férias: até ${diaBr(f.limite)}.`],
    [null, `${folgas}Férias não começam na folga, no feriado nem nos 2 dias antes.${porIsso}`],
  ];
  if (p.ultimasFerias) conta.push([null, `As últimas férias informadas, de ${diaBr(p.ultimasFerias)}, fecharam o período anterior.`]);

  const { faltas, outrosDeFerias } = c.detalhes;
  const conferir: Array<readonly [string, string]> = [
    [
      'Faltas sem justificativa',
      `Mais de ${FERIAS.faltasSemEfeito} no período diminuem os 30 dias. ${
        faltas === null ? 'Não consegui ler as deste período' : faltas === 0 ? `${nome} não teve nenhuma` : `${nome} teve ${faltas}`
      }.${faltas !== null && faltas > FERIAS.faltasSemEfeito ? ' A contabilidade confirma quantos dias ficam.' : ''}`,
    ],
    ['Quem cobre', outrosDeFerias.length ? `Da mesma função, já tem data marcada: ${nomes(outrosDeFerias)}.` : 'Ninguém mais da função tem férias marcadas nesses dias.'],
  ];
  return {
    topo,
    partes: [
      parte('As datas', {
        datas: datas(hoje, [
          ...(u
            ? ([
                ['Entregar o papel do aviso', u.papel, '30 dias antes de começar', u.papel < hoje ? 'crit' : 'warn'],
                ['Último dia para começar', u.comecar, `Para caber os ${f.semData} dias`],
              ] as LinhaDeData[])
            : ([['Entregar o papel, no máximo', papel.papelNoMaximo, 'A folga pode puxar para antes', 'warn']] as LinhaDeData[])),
          ['Limite', f.limite, 'Depois daqui, os dias são em dobro'],
        ]),
      }),
      ...(f.partes.length ? [parte('Já tem data', { periodos: f.partes.map((x) => ({ dias: diasDas(x), de: x.comeca, ate: x.termina })) })] : []),
      parte('A conta', { textos: nomear(conta) }),
      parte('Para conferir', { textos: nomear(conferir) }),
    ],
    acoes: acoes(c, [['escolher_data', u ? 'Escolher a data' : 'Ver os dias'], ['adiar', 'Lembrar depois']]),
    fontes: ['clt', 'inicioDasFerias', 'feriasEmDobro'],
  };
};

/** As quatro datas de umas férias, na gaveta e na escolha do dia. `cobra`: a que está sendo cobrada. `valor`: só para quem vê valores. */
export const datasDasFeriasNaTela = (d: DatasDasFerias, hoje: string, o: { cobra?: 'papel' | 'pagar'; valor?: number | null } = {}): DataDaGaveta[] => {
  const tom = (qual: 'papel' | 'pagar'): Tom | undefined => (o.cobra !== qual ? undefined : d[qual] < hoje ? 'crit' : 'warn');
  return datas(hoje, [
    ['Entregar o papel', d.papel, 'Em duas vias, com a assinatura', tom('papel')],
    ['Pagar', d.pagar, `Até 2 dias antes, em dia de banco${o.valor == null ? '' : `. Cerca de ${emReais(o.valor)}`}`, tom('pagar')],
    ['Primeiro dia', d.comeca, SEMANA[new Date(`${d.comeca}T12:00:00Z`).getUTCDay()]],
    ['Volta ao trabalho', d.volta, 'Ou no primeiro dia escalado depois dele'],
  ]);
};

/** Férias que já têm data: entregar o papel, ou pagar. */
const comData = (oQue: 'papel' | 'pagar'): Montar => (l, p, c) => {
  const { hoje, loja } = c;
  const m = p.naEscala.find((x) => l.id === `${oQue}_${x.id}`)!;
  const dias = diasDas(m);
  const d = datasDasFerias(m.comeca, dias, loja.feriadosDaCidade);
  // O limite é o do período DELAS: o que está em aberto agora já pode ser o seguinte.
  const emDobro = m.combinada && p.admissao ? diasEmDobro(periodoDeFerias(p.admissao, m.combinada.periodo).limite, m.comeca, dias) : 0;
  const valor = c.comValores && p.salario !== null ? valorDasFerias(p.salario, dias) + valorDasFerias(p.salario, emDobro) : null;
  const seguro = oQue === 'papel' ? d.papel : d.pagar;
  const quando = `De ${diaBr(m.comeca)} a ${diaBr(m.termina)}, ${plural(dias, 'dia', 'dias')}.`;
  return {
    topo: {
      tom: l.situacao === 'passou' ? 'crit' : l.situacao === 'emdia' ? 'ok' : 'warn',
      titulo: l.situacao === 'passou'
        ? oQue === 'papel' ? 'O papel já devia ter sido entregue' : 'O pagamento já devia ter saído'
        : `${oQue === 'papel' ? 'Entregar o papel' : 'Pagar'} até ${diaComSemana(seguro, hoje)}`,
      texto: oQue === 'pagar' && valor !== null ? `${quando} Cerca de ${emReais(valor)}. O valor certo é o da contabilidade.` : quando,
    },
    partes: [
      parte('As datas', { datas: datasDasFeriasNaTela(d, hoje, { cobra: oQue }) }),
      ...(m.combinada ? [] : [parte('Para conferir', { textos: nomear([['De onde veio', 'Estas férias foram marcadas direto na Escala. Para mudar ou tirar, é por lá.']]) })]),
    ],
    acoes: acoes(c, [
      oQue === 'papel' ? ['papel_entregue', 'Papel entregue'] : ['ferias_pagas', 'Já paguei'],
      ...(oQue === 'papel' ? ([['imprimir', 'Imprimir o papel']] as const) : []),
      ['recado_ferias', 'Avisar a contabilidade'],
      ...(m.combinada && hoje < m.comeca ? ([['desfazer_ferias', 'Desfazer']] as const) : []),
      ['adiar', 'Lembrar depois'],
    ]),
    fontes: ['clt'],
  };
};

const DA_PESSOA: Record<Exclude<LinhaDoPrazo['tipo'], 'base'>, Montar> = {
  falta, exper: experiencia, rescisao, afasta: afastamento, pai: licenca, piso, ferias, papel: comData('papel'), pagar: comData('pagar'),
};

/** O reajuste não é de uma pessoa: é da convenção. */
function reajuste(l: LinhaDoPrazo, c: ContextoDaGaveta): Corpo {
  const { hoje, convencao } = c;
  const base = l.data!;
  const margem = margemDaDataBase(base);
  const ano = base.slice(0, 4);
  const passou = hoje >= base;
  return {
    topo: {
      tom: l.situacao === 'emdia' ? 'ok' : l.situacao === 'passou' ? 'crit' : 'warn', titulo: `Reajuste em ${diaComSemana(base, hoje)}`,
      texto: passou ? `A folha já sai com o índice e o piso de ${ano}? Confira com a contabilidade.` : `Falta guardar o índice e o piso de ${ano}.`,
    },
    partes: [
      parte('As datas', {
        datas: datas(hoje, [
          ['Procurar os valores novos', margem, '30 dias antes'],
          ['Data-base', base, 'Salário e piso mudam'],
          ...(convencao?.fim ? ([['Fim da convenção', convencao.fim, 'Depois, precisa de uma nova']] as LinhaDeData[]) : []),
        ]),
      }),
      parte('Para conferir', {
        textos: nomear([
          ['Demissão perto da data', `O contrato que termina de ${diaBr(margem)} a ${diaBr(somarDias(base, -1))} custa um salário a mais. O aviso prévio conta.`],
        ]),
      }),
    ],
    acoes: acoes(c, [['ver_convencao', 'Ver a convenção'], ['reajuste_feito', 'O reajuste já está na folha'], ['adiar', 'Lembrar depois']]),
    fontes: ['pertoDoReajuste', 'fimDoAviso'],
  };
}

export function corpoDaGaveta(l: LinhaDoPrazo, c: ContextoDaGaveta): CorpoDaGaveta {
  const corpo = l.tipo === 'base' ? reajuste(l, c) : DA_PESSOA[l.tipo](l, c.pessoa!, c);
  return { ...corpo, fontes: corpo.fontes.map((f) => ({ ...FONTES[f] })) };
}
