// O que a tela do DMS Graph diz sobre quem lê as fotos — as funções puras (sem React), para o `check:integracoes` as
// conferir. Saíram de `graph-clique.tsx` (que as reexporta) na auditoria de Integrações R1 (29/11/2026).

import type { RecursoDoGraph } from './graph-recursos';

export type SituacaoDoGraph = {
  ligado: boolean;
  empresaNome: string | null;
  /** Sem CNPJ, o presidente informa na janela antes de ligar (GR-8). */
  empresaTemCnpj: boolean;
  reservaIa: boolean;
  pronto: boolean;
  naNuvem: boolean;
  podeLigar: boolean;
  ligacao: null | {
    contaNome: string | null;
    desde: string;
    por: string | null;
    permissoes: string[];
    ultimoUso: string | null;
    ultimaLeitura: { em: string; resultado: string } | null;
    franquia: { mes: string; usados: number; total: number; em: string; doMesAtual: boolean } | null;
  };
  desligadaPeloGraphEm: string | null;
  /** Tudo o que o Regem pode ter no Graph. */
  permissoes: RecursoDoGraph[];
  /** Até este dia a ligação só com a leitura ainda ouve e fala. */
  legadoAte: string;
};

/**
 * O nome da franquia do mês do DMS Graph (INT-R1-94). Ela é UMA para a empresa e conta toda operação que passa por ela — a
 * foto e o documento analisados (atendente e Mister), o áudio ouvido e a resposta em áudio (`docs/decisoes-design.md`,
 * Mister versão 5, decisão 6) — e o Graph devolve só o total. Antes o cartão dizia "Fotos lidas" e "1 de 500 fotos neste
 * mês" com um áudio só. Uma conta só de fotos só quando a fonte separar a modalidade.
 */
export const NOME_DA_FRANQUIA = 'Fotos, documentos e áudios';
export const FRANQUIA_SEM_USO = 'Neste mês, a franquia do DMS Graph ainda não foi usada (nenhuma foto, documento ou áudio). Ela volta a zero no dia 1º de cada mês.';

/** O uso da franquia em palavras, para a ajuda de quem lê: "1 de 500 da franquia do mês, que soma fotos, documentos e áudios". */
export function usoDaFranquia(f: { usados: number; total: number }): string {
  return `${f.usados} de ${f.total} da franquia do mês, que soma fotos, documentos e áudios`;
}

/** "novembro" do "2026-11". */
export function nomeDoMes(mes: string): string {
  const [a, m] = mes.split('-').map(Number);
  if (!a || !m) return 'este mês';
  return new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long' });
}

/** "01/12" — o dia em que a franquia do mês "2026-11" volta. */
export function diaDaVolta(mes: string): string {
  const [a, m] = mes.split('-').map(Number);
  if (!a || !m) return 'o dia 1º';
  const d = new Date(a, m, 1);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** A franquia do mês acabou (o último número que veio é deste mês e chegou ao total). */
export function franquiaAcabou(s: SituacaoDoGraph | null): boolean {
  const f = s?.ligacao?.franquia;
  return !!f && f.doMesAtual && f.total > 0 && f.usados >= f.total;
}

/** A última tentativa de leitura, em palavras (o resultado curto que o servidor grava). */
export function resultadoDaLeitura(r: string): string {
  if (r === 'lida') return 'lida pelo DMS Graph';
  if (r === 'franquia-esgotada') return 'a franquia do mês acabou; foi à IA da empresa';
  if (r === 'demora') return 'o DMS Graph demorou; foi à IA da empresa';
  if (r === 'tipo-nao-aceito') return 'tipo de imagem que o DMS Graph não lê; foi à IA da empresa';
  if (r === 'integracao-parada') return 'a DMS pausou o DMS Graph; foi à IA da empresa';
  if (r === 'ligacao-desfeita') return 'a ligação foi desfeita no DMS Graph';
  if (r === 'fora-do-formato') return 'o DMS Graph não descreveu; foi à IA da empresa';
  return 'o DMS Graph não leu; foi à IA da empresa';
}

/**
 * O título e a nota da volta do Graph que NÃO ligou (`/integracoes/graph/volta`). O servidor diz se a empresa continua ligada
 * (`continuaLigada`, INT-R1-95): o "Pedir mais" recusado, vencido ou com erro deixa a ligação de antes viva — a página não
 * pode dizer "a empresa não foi ligada" a quem já usa o Graph. Sem a resposta (a leitura falhou, a sessão terminou, a rede
 * caiu), o título não afirma nenhum dos dois.
 */
export function tituloDaVolta(continuaLigada: boolean | null | undefined): { titulo: string; nota: string } {
  if (continuaLigada === true) {
    return {
      titulo: 'A empresa continua ligada ao DMS Graph',
      nota: 'O que você pediu agora não foi liberado. O que já estava liberado segue igual, e as fotos dos clientes seguem como antes.',
    };
  }
  if (continuaLigada === false) {
    return { titulo: 'A empresa não foi ligada ao DMS Graph', nota: 'Nada mudou no que já existia, e as fotos dos clientes seguem como antes.' };
  }
  return { titulo: 'A ligação com o DMS Graph não foi concluída', nota: 'Nada mudou no que já existia, e as fotos dos clientes seguem como antes.' };
}

/** Quem lê a foto agora (a linha de Atendimento › Fotos do cliente e a ajuda dela). */
export function quemLeAgora(s: SituacaoDoGraph): { selo: string; tom: 'ok' | 'off' | 'atencao'; texto: string } {
  const f = s.ligacao?.franquia;
  if (s.ligacao && franquiaAcabou(s) && f) {
    return {
      // O selo diz o MESMO que o texto: sem a chave de IA da empresa não há reserva (antes dizia "IA da empresa até …"
      // mesmo sem ela, ao lado do texto "o atendente pede para o cliente escrever" — auditoria de Integrações R1).
      selo: s.reservaIa ? `IA da empresa até ${diaDaVolta(f.mes)}` : `Cliente escreve até ${diaDaVolta(f.mes)}`,
      tom: 'atencao',
      texto: s.reservaIa
        ? `A franquia do DMS Graph de ${nomeDoMes(f.mes)} acabou. Até ${diaDaVolta(f.mes)}, as fotos são lidas pela IA da empresa.`
        : `A franquia do DMS Graph de ${nomeDoMes(f.mes)} acabou e a empresa não tem chave de IA: até ${diaDaVolta(f.mes)}, o atendente pede para o cliente escrever, como antes.`,
    };
  }
  if (s.ligacao) {
    // a franquia conta também os áudios e os documentos: o número não é "de fotos" (INT-R1-94)
    const uso = f && f.doMesAtual ? ` (${usoDaFranquia(f)})` : '';
    return {
      selo: 'DMS Graph',
      tom: 'ok',
      texto: `Quem lê agora: o DMS Graph${uso}. Se ele não ler em 10 segundos, ${s.reservaIa ? 'a foto vai à IA da empresa' : 'o atendente pede para o cliente escrever (a empresa não tem chave de IA)'}.`,
    };
  }
  if (s.reservaIa) {
    return {
      selo: 'IA da empresa',
      tom: 'off',
      texto: 'Quem lê agora: a chave de IA da empresa (o gasto aparece em Mister › IA e uso). Com o DMS Graph, a foto é lida dentro da franquia do mês.',
    };
  }
  return {
    selo: 'Ninguém',
    tom: 'off',
    texto: 'Sem o DMS Graph e sem a chave de IA da empresa, o atendente pede para o cliente escrever, como antes. Ligue o DMS Graph ou a chave de IA em Mister › IA e uso.',
  };
}
