import { somarDias } from '../../common/data';
import { diasEntre } from '../vencimento-regras/vencimento-regras';
import { situacaoDoPapel, type SituacaoDoPapel } from '../vencimentos/vencimentos.regras';
import { expedienteAte } from './governo.dias';
import { diaBr, diaEscrito, faltam, passo, type Passo } from './governo.textos';

// AS CERTIDÕES (CG-1, CG-4, CG-12, CG-13) — as regras puras: até quando vale, o último dia seguro, a situação e as frases. Sem banco.
//
// A situação sai de UMA conta. O que é igual ao de qualquer papel de Vencimentos (vencida, passou do dia seguro, chegando, em dia,
// faltando) é a função de lá; aqui entra só o que a certidão tem a mais: a pendência no órgão e o "só quando pedirem".

export type TipoDeCertidao = 'federal' | 'trabalhista' | 'fgts' | 'estado' | 'cidade';
export const TIPOS_DE_CERTIDAO: readonly TipoDeCertidao[] = ['federal', 'trabalhista', 'fgts', 'estado', 'cidade'];

/** Estas valem para a empresa toda; a do estado e a da cidade, para cada loja. */
export const TIPOS_DA_EMPRESA: readonly TipoDeCertidao[] = ['federal', 'trabalhista', 'fgts'];
export const TIPOS_DA_LOJA: readonly TipoDeCertidao[] = ['estado', 'cidade'];
export const ehDaEmpresa = (t: TipoDeCertidao): boolean => TIPOS_DA_EMPRESA.includes(t);

export type Modo = 'sempre' | 'pedir';
/** CG-4: estas duas ficam sempre em dia, sem escolha. */
export const modoTravado = (t: TipoDeCertidao): boolean => t === 'federal' || t === 'trabalhista';

export type SituacaoDaCertidao = 'pendencia' | SituacaoDoPapel | 'pedir';
/** Na ordem em que a lista mostra: o que pede a pessoa vem antes. */
export const SITUACOES_DA_CERTIDAO: readonly SituacaoDaCertidao[] = [
  'pendencia', 'vencido', 'passou', 'chegando', 'faltando', 'andamento', 'pedir', 'em_dia',
];
/** "O que pede você": o que alguém precisa fazer agora. */
export const pedeAPessoa = (s: SituacaoDaCertidao): boolean => SITUACOES_DA_CERTIDAO.indexOf(s) <= SITUACOES_DA_CERTIDAO.indexOf('faltando');

// ─── A validade escrita ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Quantos dias vale, contados da emissão, quando a regra é a mesma no país inteiro. A do estado e a da cidade: só o que está escrito. */
export const DIAS_DE_VALIDADE: Readonly<Partial<Record<TipoDeCertidao, number>>> = { federal: 180, trabalhista: 180, fgts: 30 };
/** O órgão conta o dia da emissão ou não: a data escrita pode variar isto para os lados. */
const TOLERANCIA_DIAS = 2;
/** Nenhuma certidão vale mais que isto: além daqui, a data foi lida errado. */
const VALIDADE_MAXIMA_DIAS = 731;

export type ValidadeConferida = { ok: true; valeAte: string } | { ok: false; code: string; message: string };

/**
 * A validade que vale é a ESCRITA no papel; a conta serve para achar a leitura errada. Sem a data escrita, só dá para calcular a das
 * três que têm prazo nacional.
 */
export function conferirValidade(tipo: TipoDeCertidao, emitidaEm: string, escrita: string | null, hoje: string): ValidadeConferida {
  if (emitidaEm > hoje) return { ok: false, code: 'EMISSAO_FUTURA', message: `A data de emissão, ${diaBr(emitidaEm)}, ainda não chegou. Confira no PDF.` };
  const dias = DIAS_DE_VALIDADE[tipo];
  if (!escrita) {
    if (!dias) return { ok: false, code: 'FALTA_A_VALIDADE', message: 'Diga até quando ela vale. A data está escrita na certidão.' };
    return { ok: true, valeAte: somarDias(emitidaEm, dias) };
  }
  const escritos = diasEntre(emitidaEm, escrita);
  if (escritos < 0)
    return { ok: false, code: 'VALIDADE_NAO_BATE', message: `A validade, ${diaBr(escrita)}, é de antes da emissão, ${diaBr(emitidaEm)}. Confira no PDF.` };
  if (dias && Math.abs(escritos - dias) > TOLERANCIA_DIAS)
    return {
      ok: false,
      code: 'VALIDADE_NAO_BATE',
      message:
        `Esta certidão vale ${dias} dias. Tirada em ${diaBr(emitidaEm)}, iria até ${diaBr(somarDias(emitidaEm, dias))}, ` +
        `e a data informada é ${diaBr(escrita)}. Confira as duas no PDF.`,
    };
  if (escritos > VALIDADE_MAXIMA_DIAS)
    return { ok: false, code: 'VALIDADE_NAO_BATE', message: `De ${diaBr(emitidaEm)} a ${diaBr(escrita)} são mais de 2 anos. Confira as duas datas no PDF.` };
  return { ok: true, valeAte: escrita };
}

// ─── A conta da situação ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Vale até 45 dias (a do FGTS): a folga é a curta, e "Chegando" começa uma semana antes, não um mês. */
export const CURTA_ATE_DIAS = 45;
export const CHEGANDO_DA_CURTA = 7;

export type Folgas = { longa: number; curta: number };

export interface EstadoDaCertidao {
  documento: { emitidaEm: string; valeAte: string } | null;
  /** O órgão não emitiu, e ninguém disse ainda que se resolveu. */
  pendencia: boolean;
  /** O modo escolhido (o dela, ou o dos ajustes). */
  modo: Modo;
  /** Alguém depende dela valendo até este dia (o mais longe, entre os que ainda valem). */
  dependeAte: string | null;
  /** "Estou tirando", até este dia. */
  andamentoAte: string | null;
}

export interface ContaDaCertidao {
  situacao: SituacaoDaCertidao;
  /** O modo que vale agora: enquanto alguém depende dela, fica sempre em dia (CG-13). */
  modo: Modo;
  /** A folga dos ajustes, em dias. Sem documento, não há. */
  folgaDias: number | null;
  diaSeguro: string | null;
  /** O vencimento menos a folga caiu em dia sem expediente, e passou para o dia útil antes. */
  recuou: boolean;
}

export function contaDaCertidao(c: EstadoDaCertidao, folgas: Folgas, hoje: string): ContaDaCertidao {
  const modo: Modo = c.dependeAte ? 'sempre' : c.modo;
  let folgaDias: number | null = null;
  let diaSeguro: string | null = null;
  let recuou = false;
  let curta = false;
  if (c.documento) {
    curta = diasEntre(c.documento.emitidaEm, c.documento.valeAte) <= CURTA_ATE_DIAS;
    folgaDias = curta ? folgas.curta : folgas.longa;
    const pelaFolga = somarDias(c.documento.valeAte, -folgaDias);
    diaSeguro = expedienteAte(pelaFolga);
    recuou = diaSeguro !== pelaFolga;
  }

  let situacao: SituacaoDaCertidao;
  if (c.pendencia) situacao = 'pendencia';
  else if (c.andamentoAte && c.andamentoAte >= hoje) situacao = 'andamento';
  else if (modo === 'pedir') situacao = 'pedir';
  else
    situacao = situacaoDoPapel(
      {
        situacao: c.documento ? 'guardado' : 'faltando',
        venceEm: c.documento?.valeAte ?? null,
        folgaDias: c.documento && diaSeguro ? diasEntre(diaSeguro, c.documento.valeAte) : 0,
        emAndamento: false,
      },
      hoje,
      curta ? CHEGANDO_DA_CURTA : undefined,
    );
  return { situacao, modo, folgaDias, diaSeguro, recuou };
}

/** A ordem da lista: a situação e, dentro dela, o dia seguro mais perto (sem dia seguro, por último). */
export function ordemDaCertidao(a: { situacao: SituacaoDaCertidao; diaSeguro: string | null }, b: { situacao: SituacaoDaCertidao; diaSeguro: string | null }): number {
  const s = SITUACOES_DA_CERTIDAO.indexOf(a.situacao) - SITUACOES_DA_CERTIDAO.indexOf(b.situacao);
  if (s) return s;
  const [x, y] = [a.diaSeguro ?? '9', b.diaSeguro ?? '9'];
  return x < y ? -1 : x > y ? 1 : 0;
}

// ─── As frases ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ParaAFrase {
  conta: ContaDaCertidao;
  documento: { valeAte: string } | null;
  /** O motivo é o que a pessoa escreveu. O gerente não o recebe: sai `null`. */
  pendencia: { dia: string; motivo: string | null } | null;
  andamento: { desde: string; ate: string } | null;
}

/** A linha de "O que pede você". */
export function fraseDoPedido(c: ParaAFrase, hoje: string): string {
  const seguro = c.conta.diaSeguro;
  switch (c.conta.situacao) {
    case 'pendencia':
      return `Não saiu em ${diaBr(c.pendencia!.dia)}.${c.pendencia!.motivo ? ` ${c.pendencia!.motivo}` : ''}`;
    case 'vencido':
      return `Venceu ${diaEscrito(c.documento!.valeAte, hoje)}.`;
    case 'passou':
      return `O último dia seguro foi ${diaEscrito(seguro!, hoje)}; vence ${diaEscrito(c.documento!.valeAte, hoje)}.`;
    case 'chegando':
      return `O último dia seguro é ${diaEscrito(seguro!, hoje)}, ${faltam(seguro!, hoje)}.`;
    default:
      return 'Ninguém guardou ainda.';
  }
}

/** A faixa do alto da gaveta. */
export function faixaDaCertidao(c: ParaAFrase, hoje: string): { titulo: string; texto: string } {
  const vale = c.documento?.valeAte ?? null;
  switch (c.conta.situacao) {
    case 'pendencia':
      return {
        titulo: 'A certidão não saiu',
        texto: `Em ${diaEscrito(c.pendencia!.dia, hoje)}, o órgão não emitiu.${c.pendencia!.motivo ? ` ${c.pendencia!.motivo}` : ''} A causa é deles: o Regem não adivinha.`,
      };
    case 'vencido':
      return { titulo: 'Vencida', texto: `Venceu ${diaEscrito(vale!, hoje)}.` };
    case 'passou':
      return {
        titulo: 'Passou do último dia seguro',
        texto: `Ainda vale até ${diaEscrito(vale!, hoje)}, mas a folga de ${c.conta.folgaDias} dias acabou ${diaEscrito(c.conta.diaSeguro!, hoje)}.`,
      };
    case 'chegando':
      return { titulo: 'Chegando', texto: `O último dia seguro é ${diaEscrito(c.conta.diaSeguro!, hoje)}, ${faltam(c.conta.diaSeguro!, hoje)}.` };
    case 'faltando':
      return { titulo: 'Ninguém guardou esta certidão ainda', texto: 'Tire no site oficial e envie o PDF: o Regem passa a contar a validade.' };
    case 'andamento':
      return {
        titulo: 'Você disse que está tirando',
        texto: `Desde ${diaEscrito(c.andamento!.desde, hoje)}, até ${diaEscrito(c.andamento!.ate, hoje)}. Continua contando até o PDF chegar.`,
      };
    case 'pedir':
      return {
        titulo: 'Só quando pedirem',
        texto: `${vale ? 'Fica guardada a última' : 'Nenhuma guardada ainda'}, e o Regem não avisa. Mude o modo se alguém começar a pedir.`,
      };
    default:
      return { titulo: 'Em dia', texto: `Vale até ${diaEscrito(vale!, hoje)}. Não quer dizer "a empresa está regular": quem diz é a certidão.` };
  }
}

export type SituacaoDoItemQueDepende = 'nao_saiu' | 'andamento' | 'falta' | 'vale' | 'vence_antes';

/** "Quem depende": esta certidão vai estar valendo no dia em que vão pedir? */
export function situacaoDoQueDepende(c: ParaAFrase, ate: string, hoje: string): { situacao: SituacaoDoItemQueDepende; frase: string } {
  const vale = c.documento?.valeAte ?? null;
  // A que já vale até o dia serve, mesmo que a próxima não tenha saído.
  if (vale && vale >= ate) return { situacao: 'vale', frase: `Vale até ${diaBr(vale)}.` };
  if (c.conta.situacao === 'pendencia') return { situacao: 'nao_saiu', frase: fraseDoPedido(c, hoje) };
  if (c.conta.situacao === 'andamento') return { situacao: 'andamento', frase: `Você disse que tira até ${diaEscrito(c.andamento!.ate, hoje)}.` };
  if (!vale) return { situacao: 'falta', frase: 'Ninguém guardou ainda.' };
  return { situacao: 'vence_antes', frase: `${vale < hoje ? 'Venceu' : 'Vence'} ${diaEscrito(vale, hoje)}: precisa de uma nova.` };
}

// ─── A ficha de cada uma ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface FichaDaCertidao {
  nome: string;
  /** Quem emite e do que ela fala. */
  orgao: string;
  valePara: string;
  regra: string;
  quemTira: string;
  /** O site oficial, para a PESSOA abrir no navegador dela. `null` = cada estado e cada cidade tem o seu, e a pessoa procura. */
  endereco: string | null;
  passos: Passo[];
}

export type LugarDaCertidao = { cnpj: string | null; estado: string | null; cidade: string | null };

/** O caminho é da pessoa: o Regem não abre o site, não passa pelo "não sou robô" e não guarda senha (CG-2). */
export function fichaDaCertidao(tipo: TipoDeCertidao, l: LugarDaCertidao): FichaDaCertidao {
  const cnpj = l.cnpj ? `o CNPJ ${l.cnpj}` : `o CNPJ ${ehDaEmpresa(tipo) ? 'da empresa' : 'da loja'}`;
  const baixe = passo('Baixe o PDF e use "Enviar a certidão"');
  switch (tipo) {
    case 'federal':
      return {
        nome: 'Certidão federal',
        orgao: 'Receita e Procuradoria (CND)',
        valePara: 'A matriz e as filiais',
        regra: 'Vale 180 dias, contados da emissão.',
        quemTira: 'Você, no site',
        endereco: 'https://www.gov.br/pt-br/servicos/emitir-certidao-de-regularidade-fiscal',
        passos: [
          passo('Abra o site da Receita, em Certidões', 'Sem conta: qualquer pessoa tira a certidão de qualquer CNPJ.'),
          passo(`Informe ${cnpj} e marque o "não sou robô"`),
          baixe,
        ],
      };
    case 'trabalhista':
      return {
        nome: 'Certidão trabalhista',
        orgao: 'Justiça do Trabalho (CNDT)',
        valePara: 'Todos os estabelecimentos e as filiais',
        regra: 'Vale 180 dias, contados da emissão.',
        quemTira: 'Você, no site',
        endereco: 'https://cndt-certidao.tst.jus.br/gerarCertidao',
        passos: [
          passo('Abra o site da certidão trabalhista, do TST', 'cndt-certidao.tst.jus.br'),
          passo(`Informe ${cnpj} e digite os caracteres da imagem`),
          baixe,
        ],
      };
    case 'fgts':
      return {
        nome: 'Certidão do FGTS',
        orgao: 'Caixa (CRF)',
        valePara: 'A empresa inteira: uma filial com pendência derruba a de todas',
        regra: 'Vale 30 dias. A nova sai a partir do 5º dia antes de vencer.',
        quemTira: 'Você, no site da Caixa',
        endereco: 'https://consulta-crf.caixa.gov.br/consultacrf/pages/consultaEmpregador.jsf',
        passos: [
          passo('Abra a consulta de regularidade do empregador, no site da Caixa'),
          passo(`Informe ${cnpj}`, 'A tela pode pedir o "não sou robô".'),
          baixe,
        ],
      };
    case 'estado':
      return {
        nome: 'Certidão do estado',
        orgao: `${l.estado ? `${l.estado} · ` : ''}ICMS e dívida ativa`,
        valePara: 'A loja do CNPJ informado. Confira na certidão se ela vale para as outras.',
        regra: 'A validade está escrita na certidão; muda em cada estado.',
        quemTira: 'Você, no site do estado',
        endereco: null,
        passos: [
          passo(`Abra o site da Fazenda ou da Procuradoria ${l.estado ? `do estado (${l.estado})` : 'do seu estado'}`, 'Procure por "certidão negativa".'),
          passo(`Informe ${cnpj}`),
          baixe,
        ],
      };
    default:
      return {
        nome: 'Certidão da cidade',
        orgao: `${l.cidade ? `${l.cidade} · ` : ''}ISS e taxas`,
        valePara: 'A loja do CNPJ informado. Confira na certidão se ela vale para as outras.',
        regra: 'A validade está escrita na certidão; muda em cada cidade.',
        quemTira: 'Você, no site da prefeitura',
        endereco: null,
        passos: [
          passo(`Abra o site da prefeitura ${l.cidade ? `(${l.cidade})` : 'da sua cidade'}`, 'Procure por "certidão negativa".'),
          passo(`Informe ${cnpj}`),
          baixe,
        ],
      };
  }
}
