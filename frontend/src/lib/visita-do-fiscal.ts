// "O FISCAL ESTÁ AQUI" na tela (fase QF2; protótipo `mockups/regem-quando-o-fiscal-chega.html`, "O fiscal está aqui"; QF-1, QF-2 e QF-12; mig 633): os formatos que o
// servidor devolve, e o que fazer e o que não fazer em cada momento da visita. Estes textos moram aqui, e não no servidor, para aparecerem mesmo sem a resposta dele: com o
// fiscal ao lado, a tela nunca fica em branco. O `check:fiscalizacao` compara os textos com o protótipo, e os formatos com o servidor.
import type { MensagemPronta } from './api-governo';
import type { FaixaDoPedido, LojaNaTela, Orgao, TomDoServidor } from './fiscalizacao';

export type Momento = 'chegou' | 'olhando' | 'foi';
export const MOMENTOS: readonly { v: Momento; rotulo: string }[] = [
  { v: 'chegou', rotulo: 'Chegou' },
  { v: 'olhando', rotulo: 'Enquanto ele olha' },
  { v: 'foi', rotulo: 'Foi embora' },
];

/** O aviso ao presidente, pelo que de fato saiu. */
export type EstadoDoAviso = 'avisado' | 'avisando' | 'nao_saiu';
export interface VisitaNaTela {
  id: string;
  versao: number;
  lojaId: string;
  loja: string;
  orgao: Orgao;
  nome: string;
  /** "O fiscal da Vigilância". */
  quem: string;
  deHoje: boolean;
  /** A hora em que ele foi embora. Nulo: ninguém disse ainda. */
  saiu: string | null;
  faixas: Record<Momento, FaixaDoPedido>;
  aviso: EstadoDoAviso;
  fiscal: { nome: string | null; matricula: string | null } | null;
  fotos: { id: string; nome: string }[];
  perguntas: { texto: string; quando: string }[];
  /** O recado ao advogado, pronto. Só vem para o presidente, e só com o ajuste ligado. */
  advogado?: MensagemPronta;
}
export interface VisitasNaTela {
  papel: 'presidente' | 'gerente';
  lojas: LojaNaTela[];
  visitas: VisitaNaTela[];
  lembrarFotos: boolean;
  /** As lojas que medem a cozinha pelo Regem. */
  medir: string[];
}

/** O que o "Mostrar" abre. */
export type Porta =
  | { tipo: 'papel'; id: string; nome: string }
  | { tipo: 'planilha'; mes: string; lojaId: string; nome: string }
  | { tipo: 'tela'; caminho: string; nome: string };
export interface PapelParaMostrar {
  id: string;
  nome: string;
  sub: string;
  tom: TomDoServidor;
  rotulo: string;
  portas: Porta[];
}
export interface MostrarNaTela {
  orgao: Orgao;
  lojaId: string;
  loja: string;
  /** "A Vigilância costuma pedir:". */
  costuma: string;
  papeis: PapelParaMostrar[];
  prontos: number;
  total: number;
  nota: string;
}

// ── o que fazer, momento a momento ───────────────────────────────────────────

/** A linha do que fazer. O `id` diz à tela que botão vai ao lado. */
export interface Fazer {
  id: 'nome' | 'acompanhe' | 'papeis' | 'foto' | 'medir' | 'preco' | 'entrar' | 'luz' | 'pergunta' | 'papel' | 'assinar' | 'arrume';
  titulo: string;
  texto: string;
}
/** O que muda com o órgão. Os outros três não têm um pedido de sempre. */
const DO_ORGAO: Partial<Record<Orgao, Fazer>> = {
  vigilancia: { id: 'medir', titulo: 'Meça de novo o que ele medir', texto: 'A medida entra com a hora de verdade' },
  procon: { id: 'preco', titulo: 'Mostre o preço', texto: 'Na porta, na mesa e no caixa' },
  trabalho: { id: 'entrar', titulo: 'Ele pode entrar em toda a loja', texto: 'Sem hora marcada' },
  bombeiros: { id: 'luz', titulo: 'Teste a luz de emergência', texto: 'Na frente dele, com o extintor ao lado' },
};
const FOTO: Fazer = { id: 'foto', titulo: 'Fotografe o que ele olhar', texto: 'O mesmo ponto, na mesma hora' };

/** `lembrarFotos`: o ajuste do presidente. Sem a resposta do servidor, vale o de fábrica, que é lembrar. */
export function oQueFazer(momento: Momento, orgao: Orgao, lembrarFotos = true): Fazer[] {
  const doOrgao = DO_ORGAO[orgao];
  switch (momento) {
    case 'chegou':
      return [
        { id: 'nome', titulo: 'Peça o nome e a matrícula', texto: 'Serve para falar com ele depois' },
        { id: 'acompanhe', titulo: 'Acompanhe a visita', texto: 'A mesma pessoa, do começo ao fim' },
        { id: 'papeis', titulo: 'Mostre os papéis', texto: 'A lista está nesta tela' },
      ];
    case 'olhando':
      return [
        ...(lembrarFotos ? [FOTO] : []),
        ...(doOrgao ? [doOrgao] : []),
        { id: 'pergunta', titulo: 'Não sabe a resposta?', texto: 'Diga que vai confirmar e anote a pergunta' },
      ];
    case 'foi':
      return [
        { id: 'papel', titulo: 'Ele deixou papel?', texto: 'A foto vai direto ao presidente' },
        { id: 'assinar', titulo: 'Pediu para você assinar?', texto: 'Assinar mostra que você recebeu. Escreva ao lado a data e a hora. Se ninguém assina, ele chama duas testemunhas' },
        { id: 'arrume', titulo: 'Arrume o que ele apontou', texto: 'Arrumar logo, por conta própria, conta a favor' },
      ];
  }
}
export const NAO_FACA: readonly string[] = [
  'Barrar o fiscal ou fazer esperar. Quem atrapalha perde o direito à visita que só orienta.',
  'Completar planilha ou papel na hora.',
  'Oferecer qualquer coisa a ele.',
  'Assinar folha em branco.',
];

/** "2 de 5 estão prontos". */
export const quantosProntos = ({ prontos, total }: Pick<MostrarNaTela, 'prontos' | 'total'>): string =>
  prontos ? `${prontos} de ${total} ${prontos === 1 ? 'está pronto' : 'estão prontos'}` : 'Nenhum está pronto por aqui. Mostre os da loja';

/** "Ana Prado, matrícula VS-118". */
export const oFiscal = (f: NonNullable<VisitaNaTela['fiscal']>): string => [f.nome, f.matricula && `matrícula ${f.matricula}`].filter(Boolean).join(', ');

/** Em que momento a tela abre: quem volta a uma visita já anotada não recomeça do "Chegou". */
export const momentoDe = (v: VisitaNaTela): Momento =>
  v.saiu || !v.deHoje ? 'foi' : v.fiscal || v.fotos.length || v.perguntas.length ? 'olhando' : 'chegou';

/** O que a pessoa mudou em quem é o fiscal: vai só isso, e o campo esvaziado vai `null`. */
export function oFiscalQueVai(nome: string, matricula: string, antes: VisitaNaTela['fiscal']): { nome?: string | null; matricula?: string | null } {
  const limpo = (t: string): string | null => t.replace(/\s+/g, ' ').trim() || null;
  return {
    ...(limpo(nome) !== (antes?.nome ?? null) ? { nome: limpo(nome) } : {}),
    ...(limpo(matricula) !== (antes?.matricula ?? null) ? { matricula: limpo(matricula) } : {}),
  };
}

/** Até quando a loja arruma o que ele pediu, se a pessoa não disser outra data. */
export const DIAS_PARA_ARRUMAR = 30;
