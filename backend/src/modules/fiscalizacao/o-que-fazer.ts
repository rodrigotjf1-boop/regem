import type { Orgao } from './fiscalizacao.regras';
import type { MomentoDaVisita } from './visita.frases';

// O QUE FAZER E O QUE NÃO FAZER COM O FISCAL NA LOJA, para o Mister dizer na conversa (fase QF4; protótipo `mockups/regem-quando-o-fiscal-chega.html`, "O fiscal está aqui").
// A tela tem os mesmos textos em `frontend/src/lib/visita-do-fiscal.ts`, para aparecerem mesmo sem a resposta do servidor: `fiscalizacao-na-conversa.spec.ts` compara os dois,
// palavra por palavra, em cada órgão.

export interface Fazer { titulo: string; texto: string }

/** O que muda com o órgão. Os outros três não têm um pedido de sempre. */
const DO_ORGAO: Partial<Record<Orgao, Fazer>> = {
  vigilancia: { titulo: 'Meça de novo o que ele medir', texto: 'A medida entra com a hora de verdade' },
  procon: { titulo: 'Mostre o preço', texto: 'Na porta, na mesa e no caixa' },
  trabalho: { titulo: 'Ele pode entrar em toda a loja', texto: 'Sem hora marcada' },
  bombeiros: { titulo: 'Teste a luz de emergência', texto: 'Na frente dele, com o extintor ao lado' },
};
const FOTO: Fazer = { titulo: 'Fotografe o que ele olhar', texto: 'O mesmo ponto, na mesma hora' };

/** `lembrarFotos`: o ajuste do presidente. `orgao` nulo: ainda não se sabe quem veio. */
export function oQueFazer(momento: MomentoDaVisita, orgao: Orgao | null, lembrarFotos = true): Fazer[] {
  const doOrgao = orgao ? DO_ORGAO[orgao] : undefined;
  switch (momento) {
    case 'chegou':
      return [
        { titulo: 'Peça o nome e a matrícula', texto: 'Serve para falar com ele depois' },
        { titulo: 'Acompanhe a visita', texto: 'A mesma pessoa, do começo ao fim' },
        { titulo: 'Mostre os papéis', texto: 'A lista está nesta tela' },
      ];
    case 'olhando':
      return [...(lembrarFotos ? [FOTO] : []), ...(doOrgao ? [doOrgao] : []), { titulo: 'Não sabe a resposta?', texto: 'Diga que vai confirmar e anote a pergunta' }];
    case 'foi':
      return [
        { titulo: 'Ele deixou papel?', texto: 'A foto vai direto ao presidente' },
        { titulo: 'Pediu para você assinar?', texto: 'Assinar mostra que você recebeu. Escreva ao lado a data e a hora. Se ninguém assina, ele chama duas testemunhas' },
        { titulo: 'Arrume o que ele apontou', texto: 'Arrumar logo, por conta própria, conta a favor' },
      ];
  }
}
export const NAO_FACA: readonly string[] = [
  'Barrar o fiscal ou fazer esperar. Quem atrapalha perde o direito à visita que só orienta.',
  'Completar planilha ou papel na hora.',
  'Oferecer qualquer coisa a ele.',
  'Assinar folha em branco.',
];

/** Até quando a loja arruma o que ele pediu, se a pessoa não disser outra data. */
export const DIAS_PARA_ARRUMAR = 30;
