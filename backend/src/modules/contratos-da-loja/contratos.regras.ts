import { diasEntre, somarMeses } from '../vencimento-regras/vencimento-regras';
import { JANELA_DA_RENOVACAO } from '../vencimentos/leitor/contas';
import { LEMBRETES_DO_ALUGUEL } from '../vencimentos/leitor/leitor.regras';

// OS CONTRATOS DA LOJA (protótipo `mockups/regem-caixa-e-contratos.html`, CX-10 a CX-14) — o que é cada contrato, a data que ainda dá para
// decidir, a situação dele, quem o vê e quando ele avisa. Funções puras, em dia civil: a lista, a contagem, a gaveta, o aviso e o Mister leem
// daqui (V74). Ninguém aqui diz se a loja tem o direito: quem diz é o advogado.

// ─── O que é ───────────────────────────────────────────────────────────────────────────

export const TIPOS_DE_CONTRATO = ['aluguel', 'seguro', 'servico', 'emprestado', 'marca', 'proposta'] as const;
export type TipoDeContrato = (typeof TIPOS_DE_CONTRATO)[number];
export const NOME_DO_TIPO: Record<TipoDeContrato, string> = {
  aluguel: 'Aluguel',
  seguro: 'Seguro',
  servico: 'Serviço',
  emprestado: 'Emprestado',
  marca: 'Marca',
  proposta: 'Proposta',
};

/** O serviço que tem regra própria: a internet (a fidelidade), a segurança (o certificado) e o controle de pragas. */
export const RAMOS_DO_SERVICO = ['internet', 'seguranca', 'pragas', 'outro'] as const;
export type RamoDoServico = (typeof RAMOS_DO_SERVICO)[number];
export const NOME_DO_RAMO: Record<RamoDoServico, string> = { internet: 'Internet', seguranca: 'Segurança', pragas: 'Controle de pragas', outro: 'Outro serviço' };

/** O que a conta da data precisa saber de um contrato. */
export type ContratoNaConta = {
  tipo: TipoDeContrato;
  ramo: RamoDoServico | null;
  /** O fim do contrato; na proposta, o dia de responder; na internet, o fim da fidelidade; na marca, até quando o registro vale. */
  acabaEm: string | null;
  /** A pessoa conferiu as datas com o papel ao lado. A que só foi lida não vale para nada (nem situação, nem aviso, nem caixa). */
  conferido: boolean;
  /** Só na segurança: até quando vale o certificado que a empresa mandou. */
  certificadoAte: string | null;
};

// ─── A próxima data ────────────────────────────────────────────────────────────────────

/** O que falta para a data valer. */
export type OQueFalta = 'data' | 'conferir' | 'certificado';
export type ProximaData = {
  dia: string | null;
  /** "Acaba", "Renovar até", "O prazo da renovação abre"… A palavra que vem antes do dia. */
  oque: string;
  falta: OQueFalta | null;
};
const semDia = (falta: OQueFalta | null): ProximaData => ({ dia: null, oque: '', falta });

/** As datas do pedido de renovação do aluguel, contadas do fim do contrato (Lei 8.245/1991, art. 51). */
export const janelaDoAluguel = (fim: string): { abre: string; fecha: string } => ({
  abre: somarMeses(fim, -JANELA_DA_RENOVACAO.abre),
  fecha: somarMeses(fim, -JANELA_DA_RENOVACAO.fecha),
});

export type MomentoDoAluguel = 'longe' | 'aberta' | 'fechada' | 'vencido';
/** Onde o contrato do aluguel está hoje. "Aberta" e "fechada" falam do prazo da lei, nunca do direito desta loja. */
export function momentoDoAluguel(fim: string, hoje: string): MomentoDoAluguel {
  if (fim < hoje) return 'vencido';
  const { abre, fecha } = janelaDoAluguel(fim);
  return hoje < abre ? 'longe' : hoje <= fecha ? 'aberta' : 'fechada';
}

/** A menos de 12 meses do fim, o direito de renovar PODE ter passado: quem responde é o advogado, com o contrato na mão. */
export const podeTerPassado = (fim: string, hoje: string): boolean => momentoDoAluguel(fim, hoje) !== 'longe';

/** Por quanto tempo a marca ainda se renova, pagando a taxa extra, depois de o registro vencer (Lei 9.279/1996, art. 133). */
export const MESES_COM_TAXA_EXTRA = 6;
/** O pedido de renovação da marca se faz no último ano do registro. */
export const MESES_PARA_RENOVAR_A_MARCA = 12;

/**
 * A próxima data que decide alguma coisa. Data que ninguém conferiu, ou que não existe onde ela tem de existir, volta como falta: o contrato
 * sem data nunca aparece "Em dia". Só o que é emprestado pode não ter data.
 */
export function proximaData(c: ContratoNaConta, hoje: string): ProximaData {
  if (c.tipo === 'servico' && c.ramo === 'seguranca') {
    if (!c.certificadoAte || c.certificadoAte < hoje) return semDia('certificado');
    if (c.acabaEm && c.conferido && c.acabaEm < c.certificadoAte) return { dia: c.acabaEm, oque: c.acabaEm < hoje ? 'Venceu' : 'Acaba', falta: null };
    return { dia: c.certificadoAte, oque: 'O certificado vale até', falta: null };
  }
  if (!c.acabaEm) return semDia(c.tipo === 'emprestado' ? null : 'data');
  if (!c.conferido) return semDia('conferir');
  const dia = c.acabaEm;
  const passou = dia < hoje;
  switch (c.tipo) {
    case 'proposta':
      return { dia, oque: passou ? 'O prazo de responder era' : 'Responder até', falta: null };
    case 'marca':
      return { dia, oque: passou ? 'Venceu' : 'Renovar até', falta: null };
    case 'emprestado':
      return { dia, oque: passou ? 'Era para devolver' : 'Devolver até', falta: null };
    case 'servico':
      if (c.ramo === 'internet') return { dia, oque: passou ? 'A fidelidade acabou' : 'A fidelidade acaba', falta: null };
      return { dia, oque: passou ? 'Venceu' : 'Acaba', falta: null };
    case 'aluguel': {
      const { abre, fecha } = janelaDoAluguel(dia);
      switch (momentoDoAluguel(dia, hoje)) {
        case 'vencido':
          return { dia, oque: 'Venceu', falta: null };
        case 'longe':
          return { dia: abre, oque: 'O prazo da renovação abre', falta: null };
        case 'aberta':
          return { dia: fecha, oque: 'O prazo da renovação fecha', falta: null };
        default:
          return { dia, oque: 'Acaba', falta: null };
      }
    }
    default:
      return { dia, oque: passou ? 'Venceu' : 'Acaba', falta: null };
  }
}

// ─── A situação ────────────────────────────────────────────────────────────────────────

export const SITUACOES = ['agora', 'ler', 'papel', 'perto', 'dia'] as const;
export type SituacaoDoContrato = (typeof SITUACOES)[number];
export const NOME_DA_SITUACAO: Record<SituacaoDoContrato, string> = {
  agora: 'Pede você',
  ler: 'Ler antes de assinar',
  papel: 'Falta um papel',
  perto: 'Chegando',
  dia: 'Em dia',
};
export const AGORA_DIAS = 30;
export const PERTO_DIAS = 180;

export function situacaoDoContrato(c: ContratoNaConta, hoje: string): SituacaoDoContrato {
  if (c.tipo === 'proposta') return 'ler';
  const p = proximaData(c, hoje);
  if (p.falta) return 'papel';
  if (!p.dia) return 'dia';
  // Passada a fidelidade, trocar de internet não custa multa: não há o que decidir com pressa.
  if (c.tipo === 'servico' && c.ramo === 'internet' && p.dia < hoje) return 'dia';
  const n = diasEntre(hoje, p.dia);
  return n <= AGORA_DIAS ? 'agora' : n <= PERTO_DIAS ? 'perto' : 'dia';
}

/** Na ordem da lista: a situação, depois a data, depois o nome e o id (V168: a ordem nunca empata). */
export function naOrdem<T extends ContratoNaConta & { id: string; nome: string }>(L: readonly T[], hoje: string): T[] {
  const chave = (c: T) => [SITUACOES.indexOf(situacaoDoContrato(c, hoje)), proximaData(c, hoje).dia ?? '9999-12-31', c.nome, c.id] as const;
  return [...L]
    .map((c) => ({ c, k: chave(c) }))
    .sort((a, b) => a.k[0] - b.k[0] || (a.k[1] < b.k[1] ? -1 : a.k[1] > b.k[1] ? 1 : 0) || (a.k[2] < b.k[2] ? -1 : a.k[2] > b.k[2] ? 1 : 0) || (a.k[3] < b.k[3] ? -1 : 1))
    .map((x) => x.c);
}

// ─── Quem vê (CX-13) ───────────────────────────────────────────────────────────────────

/**
 * O gerente vê a internet, o que é emprestado e os outros serviços da loja DELE, sem valor. O aluguel, o seguro, a marca, a proposta, a segurança
 * da porta (o contrato que pode virar conta para a loja) e o que é de todas as lojas são só do presidente.
 */
export const gerenteVeOContrato = (c: Pick<ContratoNaConta, 'tipo' | 'ramo'> & { lojaId: string | null }): boolean =>
  c.lojaId !== null && (c.tipo === 'emprestado' || (c.tipo === 'servico' && c.ramo !== 'seguranca'));

// ─── Quando avisar (CX-11) ─────────────────────────────────────────────────────────────

export const PRIMEIRO_AVISO = [90, 60, 30] as const;
export type PrimeiroAviso = (typeof PRIMEIRO_AVISO)[number];
/** O segundo aviso de quem tem prazo curto: uma semana antes. */
export const AVISO_PERTO = 7;
/** A proposta se responde em dias: avisa três dias antes. */
export const AVISO_DA_PROPOSTA = 3;
/** Vencido, o aviso sai na primeira semana e depois se cala: a lista continua dizendo "Pede você". */
const DIAS_DO_VENCIDO = 7;

/**
 * O aviso do aluguel que vale hoje: os de 18, 13 e 12 meses antes do fim, e um por semana no último mês do prazo da lei. A chave é a do que já
 * foi avisado: a mesma nunca sai duas vezes, e a data corrigida (o aditivo) faz as chaves novas valerem.
 */
export function marcoDoAluguel(fim: string, hoje: string): string | null {
  const { fecha } = janelaDoAluguel(fim);
  if (hoje <= fecha) {
    const ultimoMes = somarMeses(fecha, -1);
    if (hoje >= ultimoMes) return `aluguel:${fim}:semana-${Math.floor(diasEntre(ultimoMes, hoje) / 7) + 1}`;
    for (const [meses, dias] of [...LEMBRETES_DO_ALUGUEL].reverse()) {
      const desde = somarMeses(fim, -meses);
      if (hoje >= desde && diasEntre(desde, hoje) < dias) return `aluguel:${fim}:${meses}-meses`;
    }
    return null;
  }
  return hoje > fim && diasEntre(fim, hoje) <= DIAS_DO_VENCIDO ? `aluguel:${fim}:venceu` : null;
}

/** O aviso dos outros contratos: o primeiro com os dias do ajuste, o da última semana e o de quem venceu. Sem data que valha, nenhum. */
export function marcoDoContrato(c: ContratoNaConta, hoje: string, primeiro: PrimeiroAviso): string | null {
  if (c.tipo === 'aluguel') return c.acabaEm && c.conferido ? marcoDoAluguel(c.acabaEm, hoje) : null;
  const p = proximaData(c, hoje);
  if (!p.dia) return null;
  const n = diasEntre(hoje, p.dia);
  if (c.tipo === 'proposta') return n >= 0 && n <= AVISO_DA_PROPOSTA ? `proposta:${p.dia}:perto` : null;
  if (n < 0) return -n <= DIAS_DO_VENCIDO && !(c.tipo === 'servico' && c.ramo === 'internet') ? `${c.tipo}:${p.dia}:venceu` : null;
  if (n <= AVISO_PERTO) return `${c.tipo}:${p.dia}:perto`;
  return n <= primeiro ? `${c.tipo}:${p.dia}:primeiro` : null;
}

/** Os avisos do aluguel que a gaveta mostra: os três da lei, o dia em que o prazo abre e o último mês. */
export function avisosDoAluguel(fim: string, hoje: string): { nome: string; dia: string | null; dado: boolean }[] {
  const { abre, fecha } = janelaDoAluguel(fim);
  const [primeiro, segundo] = [somarMeses(fim, -18), somarMeses(fim, -13)];
  return [
    { nome: 'Primeiro', dia: primeiro, dado: primeiro < hoje },
    { nome: segundo < hoje ? 'Segundo' : 'Próximo', dia: segundo, dado: segundo < hoje },
    { nome: 'No dia em que abre', dia: abre, dado: abre < hoje },
    { nome: 'No último mês', dia: null, dado: fecha < hoje },
  ];
}
