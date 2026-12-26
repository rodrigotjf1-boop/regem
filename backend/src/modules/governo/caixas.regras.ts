import { somarDias } from '../../common/data';
import { diasEntre, somarMeses } from '../vencimento-regras/vencimento-regras';
import { expedienteAntes, proximaSegunda, somarExpedientes } from './governo.dias';
import { diaEscrito, passo, plural, type Passo } from './governo.textos';

// AS CAIXAS DO GOVERNO (CG-5, CG-6, CG-11, CG-16) — as regras puras. Sem banco e sem rede.
//
// ⚠️ O Regem NUNCA abre, lê nem responde mensagem do governo, nem com o PIN: abrir vale como "recebi", e o prazo começa no dia. Aqui
// só existem a lembrança de olhar e a conta do PIOR CASO: se uma mensagem tivesse chegado logo depois da última olhada, até quando ela
// valeria como não lida. O último dia seguro é o dia útil antes disso. É informação para a tela: o aviso obrigatório (CG-7) não foi
// aprovado e não existe nesta fase.

export type Caixa = 'receita' | 'simples' | 'justica' | 'trabalho' | 'banco_central';
export const CAIXAS: readonly Caixa[] = ['receita', 'simples', 'justica', 'trabalho', 'banco_central'];
export type QuemOlha = 'presidente' | 'contador' | 'advogado';

export type ResultadoDaOlhada = 'nada' | 'abri' | 'outro_abre' | 'estranho';
/** O que dá para responder em "Já olhei". O relatório do Banco Central é uma consulta: não tem mensagem para abrir. */
export const resultadosDe = (c: Caixa): readonly ResultadoDaOlhada[] => (c === 'banco_central' ? ['nada', 'estranho'] : ['nada', 'abri', 'outro_abre']);

/** Quem abre a mensagem quando não é o presidente: na da Justiça, o advogado; nas outras, o contador. */
export const quemMaisAbre = (c: Caixa): 'contador' | 'advogado' => (c === 'justica' ? 'advogado' : 'contador');

export type SituacaoDaCaixa = 'chegou' | 'pede' | 'falta_procuracao' | 'em_dia';
export const SITUACOES_DA_CAIXA: readonly SituacaoDaCaixa[] = ['chegou', 'pede', 'falta_procuracao', 'em_dia'];

/** A mensagem que tivesse chegado logo depois deste dia valeria como lida (na Justiça, a citação ficaria sem confirmação) em… */
export function piorCaso(caixa: Caixa, dia: string): string | null {
  switch (caixa) {
    case 'receita':
      return somarDias(dia, 15);
    case 'simples':
      return somarDias(dia, 45);
    case 'justica':
      // Sem descontar o recesso de 20/12 a 20/01: contar a menos é o lado seguro.
      return somarExpedientes(dia, 3);
    case 'trabalho':
      return somarDias(dia, 15);
    default:
      return null;
  }
}

/** Quando lembrar de olhar de novo. */
export function lembreteDaCaixa(caixa: Caixa, dia: string, bcMeses: number): string {
  switch (caixa) {
    case 'receita':
      return somarDias(dia, 10);
    case 'simples':
      return somarMeses(dia, 1);
    case 'justica':
      return somarExpedientes(dia, 2);
    case 'trabalho':
      return proximaSegunda(dia);
    default:
      return somarMeses(dia, bcMeses);
  }
}

export interface EstadoDaCaixa {
  /** A última vez que alguém disse "Já olhei". `null` = ninguém disse ainda. */
  ultima: { dia: string; resultado: ResultadoDaOlhada } | null;
  /** O dia da última olhada em que nada ficou por abrir, ANTES da `ultima`. */
  limpaAntes: string | null;
  bcMeses: number;
  /** A empresa deu a procuração, e o Regem sabe quando chega mensagem na Receita. Nesta fase, nunca. */
  procuracao: boolean;
}

export interface ContaDaCaixa {
  situacao: SituacaoDaCaixa;
  piorCaso: string | null;
  diaSeguro: string | null;
  /** O último dia seguro é hoje ou já passou. Só informa: não há aviso obrigatório nesta fase. */
  diaSeguroChegou: boolean;
  /** `null` = ninguém olhou ainda, ou já se sabe que há mensagem esperando alguém abrir. */
  lembrete: string | null;
}

export function contaDaCaixa(caixa: Caixa, e: EstadoDaCaixa, hoje: string): ContaDaCaixa {
  const esperaAlguem = e.ultima?.resultado === 'outro_abre';
  // Com uma mensagem por abrir, ela chegou em algum dia depois da olhada limpa anterior: é de lá que o pior caso conta.
  const base = esperaAlguem ? e.limpaAntes : (e.ultima?.dia ?? null);
  const pior = base ? piorCaso(caixa, base) : null;
  const diaSeguro = pior ? expedienteAntes(pior) : null;
  const lembrete = e.ultima && !esperaAlguem ? lembreteDaCaixa(caixa, e.ultima.dia, e.bcMeses) : null;

  let situacao: SituacaoDaCaixa;
  if (esperaAlguem) situacao = 'chegou';
  else if (!lembrete || lembrete <= hoje) situacao = 'pede';
  else if (caixa === 'receita' && !e.procuracao) situacao = 'falta_procuracao';
  else situacao = 'em_dia';
  return { situacao, piorCaso: pior, diaSeguro, diaSeguroChegou: !!diaSeguro && diaSeguro <= hoje, lembrete };
}

// ─── As frases e a ficha de cada caixa ───────────────────────────────────────────────────────────────────────────────────

/** A faixa do alto da gaveta. */
export function faixaDaCaixa(caixa: Caixa, c: ContaDaCaixa, ultima: string | null, quemAbre: string, hoje: string): { titulo: string; texto: string } {
  const relatorio = caixa === 'banco_central';
  if (c.situacao === 'chegou')
    return {
      titulo: 'Chegou mensagem',
      texto: c.piorCaso
        ? `Falta ${quemAbre} abrir. Contando da última vez em que não havia nada, ela pode valer como lida ${diaEscrito(c.piorCaso, hoje)}.`
        : `Falta ${quemAbre} abrir. Não dá para contar o prazo: ninguém tinha marcado uma olhada antes desta.`,
    };
  if (c.situacao === 'pede') {
    if (!ultima)
      return relatorio
        ? { titulo: 'Pede olhar', texto: 'Ninguém marcou ainda que leu o relatório.' }
        : { titulo: 'Pede olhar', texto: 'Ninguém marcou ainda que olhou esta caixa. Sem isso, não dá para contar o prazo.' };
    return { titulo: 'Pede olhar', texto: `Faz ${plural(diasEntre(ultima, hoje), 'dia', 'dias')} que ninguém marca que olhou.` };
  }
  if (c.situacao === 'falta_procuracao')
    return { titulo: 'Falta a procuração', texto: 'Sem ela, o Regem não sabe quando chega mensagem: só lembra de olhar a cada 10 dias.' };
  return relatorio
    ? { titulo: 'Em dia', texto: 'Alguém leu o relatório dentro do tempo combinado.' }
    : { titulo: 'Em dia', texto: 'Alguém olhou dentro do tempo combinado. Não quer dizer que não há mensagem.' };
}

export interface FichaDaCaixa {
  nome: string;
  sistema: string;
  regra: string;
  /** O que o Regem sabe desta caixa. */
  sabe: string;
  /** Só a da Justiça: o recesso não entra na conta. */
  recesso: string | null;
  endereco: string | null;
  passos: Passo[];
}

export const POR_QUE_NAO_ABRE =
  'Abrir vale como "recebi", e o prazo começa no dia. O Regem não abre mensagem do governo, nem com o PIN: lembra, mostra o caminho e conta o prazo.';
/** Embaixo de todo caminho. */
export const O_SITE_E_SEU = 'O site abre no seu navegador. O Regem não entra junto nem guarda a sua senha do gov.br.';

export function fichaDaCaixa(caixa: Caixa, quem: QuemOlha): FichaDaCaixa {
  const volte = passo('Volte aqui e marque "Já olhei"');
  switch (caixa) {
    case 'receita':
      return {
        nome: 'Caixa postal da Receita',
        sistema: 'e-CAC',
        regra:
          'Para quem optou por receber por lá, a mensagem vale como lida 15 dias depois de chegar. Aberta antes, conta do dia em que abriu.',
        sabe: 'Nada: sem a procuração, só lembra de olhar.',
        recesso: null,
        endereco: 'https://cav.receita.fazenda.gov.br/autenticacao/login',
        passos: [
          passo('Entre no e-CAC com a conta gov.br da empresa, prata ou ouro'),
          passo('Abra a Caixa postal', 'O prazo começa no dia em que você abrir a mensagem.'),
          volte,
        ],
      };
    case 'simples':
      return {
        nome: 'Caixa do Simples',
        sistema: 'DTE-SN',
        regra: 'A mensagem vale como lida 45 dias depois de chegar. O aviso de exclusão do Simples dá 90 dias para acertar a dívida.',
        sabe: quem === 'contador' ? 'O que o contador responde.' : 'Só o "Já olhei".',
        recesso: null,
        endereco: 'https://www8.receita.fazenda.gov.br/SimplesNacional/',
        passos:
          quem === 'contador'
            ? [passo('Quem olha é o contador', 'Pergunte a ele uma vez por mês.'), passo('A resposta dele conta como "Já olhei"', 'Fica com o nome dele e o dia.')]
            : [passo('Entre no Portal do Simples Nacional', 'Com o código de acesso ou o certificado digital.'), passo('Abra a caixa do DTE-SN'), volte],
      };
    case 'justica':
      return {
        nome: 'Caixa da Justiça',
        sistema: 'Domicílio Judicial Eletrônico',
        regra:
          'Citação não confirmada em 3 dias úteis, sem motivo justo: multa de até 5% do valor da causa. A micro e a pequena com e-mail na Redesim são dispensadas do cadastro.',
        sabe: 'Só o "Já olhei".',
        recesso:
          'O Regem conta os dias úteis sem descontar o recesso: a lei suspende os prazos dos processos de 20/12 a 20/01. Se isso vale para a confirmação da citação, a data real fica mais longe. Pergunte ao advogado.',
        endereco: 'https://domicilio-eletronico.pdpj.jus.br/',
        passos: [
          passo('Entre no Domicílio Judicial Eletrônico, do CNJ', 'No primeiro acesso, com o certificado digital da empresa.'),
          passo('Veja as comunicações e confirme a citação que houver'),
          passo('Mande ao advogado e marque "Já olhei"'),
        ],
      };
    case 'trabalho':
      return {
        nome: 'Caixa do Ministério do Trabalho',
        sistema: 'DET',
        regra:
          'Depois de 15 dias sem abrir, vale como lida, e o prazo de defesa corre. Toda empresa deve entrar e cadastrar o contato.',
        sabe: 'Só o "Já olhei".',
        recesso: null,
        endereco: 'https://det.sit.trabalho.gov.br/',
        passos: [
          passo('Entre no DET, do Ministério do Trabalho, com a conta gov.br', 'Ou o contador, com a procuração.'),
          passo('Confira as mensagens e o contato cadastrado'),
          volte,
        ],
      };
    default:
      return {
        nome: 'Relatório do Banco Central',
        sistema: 'Registrato',
        regra:
          'Mostra as contas, as dívidas e as chaves Pix no nome da empresa. Grátis; entra quem a empresa cadastrou no gov.br, com prata ou ouro e a verificação em duas etapas.',
        sabe: 'Só o banco, o tipo e desde quando: o que você anotar, ou o que o Mister ler do PDF. Nunca os saldos.',
        recesso: null,
        endereco: 'https://www.bcb.gov.br/meubc/registrato',
        passos: [
          passo('Entre no Registrato, do Banco Central', 'Com o gov.br prata ou ouro e a verificação em duas etapas.'),
          passo('Peça o relatório de contas e o de empréstimos'),
          passo('Mande os PDFs ao Mister, ou marque "Já li o relatório" e anote as contas e as dívidas', 'Só o banco, o tipo e desde quando. Os saldos não entram.'),
        ],
      };
  }
}

/** O que fazer quando aparece uma conta ou dívida que a pessoa não conhece (CG-11). */
export const CONTA_DESCONHECIDA: readonly Passo[] = [
  passo('Fale com o banco pelo telefone do site oficial dele', 'Nunca pelo telefone de uma mensagem.'),
  passo('Conte ao contador'),
  passo('Ligue o BC Protege+', 'Com ele, todo banco consulta antes de abrir conta no nome da empresa. Quem liga é você, no site do Banco Central.'),
];
export const BC_PROTEGE = 'https://www.bcb.gov.br/meubc/bcprotege';
