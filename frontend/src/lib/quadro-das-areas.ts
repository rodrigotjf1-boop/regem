import { horaDe, prazoEscrito } from './para-voce';

// MISTER › PARA VOCÊ — O QUADRO DAS ÁREAS (PV2a; protótipo `mockups/regem-mister-para-voce.html`): os tipos do que o servidor responde em
// `/mister/para-voce/areas` e o que a tela escreve com eles. Quem decide se a área pede algo, está em dia ou não tem dado é o
// servidor; "não consegui ler" conta junto de "Sem dado" e nunca de "Em dia".

export type SituacaoDaArea = 'pede' | 'ok' | 'sem' | 'nao_li';
export type AreaDoQuadro = {
  area: string;
  situacao: SituacaoDaArea;
  numero: string;
  proxima: { dia: string | null; texto: string } | null;
  falta: { texto: string; completar: { rotulo: string; href: string } | null } | null;
  href: string | null;
  leu: string[];
  incompleta: boolean;
  esperando: { id: string; titulo: string; ate: string | null }[];
};
export type QuadroDasAreas = {
  lidoEm: string;
  nivel: string;
  loja: { id: string; nome: string } | null;
  areas: AreaDoQuadro[];
};

export const ROTULO_DA_AREA: Record<SituacaoDaArea, { texto: string; tom: 'aviso' | 'ok' | 'neutro' }> = {
  pede: { texto: 'Pede você', tom: 'aviso' },
  ok: { texto: 'Em dia', tom: 'ok' },
  sem: { texto: 'Sem dado', tom: 'neutro' },
  nao_li: { texto: 'Sem leitura', tom: 'neutro' },
};

/** Os filtros do quadro, na ordem da tela. O que não deu para ler fica com o que não tem dado. */
export const FILTROS_DAS_AREAS: { rotulo: string; tom?: 'aviso'; tem: (s: SituacaoDaArea) => boolean }[] = [
  { rotulo: 'Pede você', tom: 'aviso', tem: (s) => s === 'pede' },
  { rotulo: 'Em dia', tem: (s) => s === 'ok' },
  { rotulo: 'Sem dado', tem: (s) => s === 'sem' || s === 'nao_li' },
];

/** A resposta tem o formato do quadro? O que chegar diferente vira erro de leitura, nunca um quadro pela metade. */
export function lerQuadro(v: unknown): QuadroDasAreas {
  const q = v as QuadroDasAreas | null;
  if (!q || !Array.isArray(q.areas) || !q.lidoEm) throw new Error('Não consegui ler as áreas agora.');
  return q;
}

/** A linha de baixo do cartão: a próxima data, ou o que fazer com ele. */
export function linhaDeBaixo(a: AreaDoQuadro): string {
  if (a.situacao === 'nao_li') return 'Não quer dizer que está em dia';
  if (a.situacao === 'sem') return 'Toque para ver o que falta';
  return a.proxima?.texto ?? 'Sem data marcada';
}

/** "Em dia" nunca é atestado: a frase diz o que foi olhado e quando. */
export const oQueQuerDizerEmDia = (lidoEm: string): string => `Quer dizer só que o Regem não achou nada pendente no que leu às ${horaDe(new Date(lidoEm))}.`;

export const responderAte = (ate: string | null): string => (ate ? `Responder até ${prazoEscrito(ate)}` : 'Sem prazo marcado');
