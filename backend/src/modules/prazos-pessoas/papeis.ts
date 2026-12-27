import type { DatasDasFerias, PeriodoDeFerias } from './ferias';
import { comMaiuscula, diaBr, plural, SEMANA } from './textos';

// OS PAPÉIS que a pessoa assina, em duas vias: o aviso de férias, a renovação e o fim da experiência. O servidor manda o conteúdo pronto, e
// a tela só o desenha para imprimir. Só datas e nomes: nenhum valor. O dia da entrega fica em branco, para a pessoa escrever ao assinar.

export interface Papel {
  titulo: string;
  linhas: Array<{ nome: string; valor: string }>;
  texto: string[];
  /** Quem assina, na ordem. Cada um com o lugar da data. */
  assinaturas: string[];
  vias: number;
  aoPe: string;
}

export interface QuemAssina {
  empresa: string;
  loja: string;
  pessoa: string;
  funcao: string;
}

const VIAS = 2;
const AO_PE = 'Duas vias: uma fica com a loja, assinada, e a outra com a pessoa.';
const escrito = (dia: string): string => `${comMaiuscula(SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()])}, ${diaBr(dia)}`;

const cabeca = (q: QuemAssina): Papel['linhas'] => [
  { nome: 'Empresa', valor: q.empresa },
  ...(q.loja && q.loja !== q.empresa ? [{ nome: 'Loja', valor: q.loja }] : []),
  { nome: 'Nome', valor: q.pessoa },
  ...(q.funcao ? [{ nome: 'Função', valor: q.funcao }] : []),
];
const papel = (q: QuemAssina, titulo: string, linhas: Papel['linhas'], texto: string[]): Papel => ({
  titulo, linhas: [...cabeca(q), ...linhas], texto, assinaturas: [q.empresa, q.pessoa], vias: VIAS, aoPe: AO_PE,
});

/** O aviso de férias (CLT, art. 135): por escrito, 30 dias antes, e a pessoa assina que recebeu. */
export const papelDasFerias = (q: QuemAssina, d: DatasDasFerias, dias: number, periodo: Pick<PeriodoDeFerias, 'inicio' | 'fim'> | null): Papel =>
  papel(
    q,
    'Aviso de férias',
    [
      { nome: 'Primeiro dia', valor: escrito(d.comeca) },
      { nome: 'Último dia', valor: escrito(d.termina) },
      { nome: 'Quantos dias', valor: plural(dias, 'dia', 'dias') },
      ...(periodo ? [{ nome: 'Do período', valor: `${diaBr(periodo.inicio)} a ${diaBr(periodo.fim)}` }] : []),
      { nome: 'Volta ao trabalho', valor: escrito(d.volta) },
      { nome: 'Pagamento até', valor: escrito(d.pagar) },
    ],
    ['A empresa avisa que as suas férias são nas datas acima.', 'Recebi a minha via deste aviso.'],
  );

/** A renovação da experiência: uma só, e o contrato todo não passa de 90 dias (CLT, arts. 445 e 451). */
export const papelDaRenovacao = (q: QuemAssina, d: { entrou: string; fim: string; vaiAte: string }): Papel =>
  papel(
    q,
    'Renovação do contrato de experiência',
    [
      { nome: 'Começou em', valor: escrito(d.entrou) },
      { nome: 'Terminaria em', valor: escrito(d.fim) },
      { nome: 'Vai até', valor: escrito(d.vaiAte) },
    ],
    [`As partes renovam a experiência uma única vez, até ${diaBr(d.vaiAte)}. O resto do contrato não muda.`],
  );

/** O fim da experiência no dia combinado: não tem aviso prévio nem os 40% do FGTS. */
export const papelDoFimDaExperiencia = (q: QuemAssina, d: { entrou: string; fim: string; pagarAte: string }): Papel =>
  papel(
    q,
    'Fim do contrato de experiência',
    [
      { nome: 'Começou em', valor: escrito(d.entrou) },
      { nome: 'Último dia de trabalho', valor: escrito(d.fim) },
      { nome: 'Pagamento até', valor: escrito(d.pagarAte) },
    ],
    [`O contrato de experiência termina em ${diaBr(d.fim)}, no dia combinado, e não será renovado.`, 'Recebi a minha via deste aviso.'],
  );
