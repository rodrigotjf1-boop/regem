import { AREAS, type Area } from '../mister-areas';
import type { AreaDoQuadro, QuadroDasAreas } from './quadro.service';

// O QUADRO DAS ÁREAS NA CONVERSA (PV2a). `mister-agente.regras.ts` lê este arquivo ao carregar: daqui, do Mister, só a lista de áreas e tipos.
//
// A IA conduz a conversa. O texto diz o que cada situação quer dizer e o que ela não pode trocar: o que não foi lido e o que falta nunca
// viram "em dia", e "em dia" nunca vira "a loja está regular".

export const FERRAMENTA_DO_QUADRO = 'quadro_das_areas' as const;

export const REGRA_DO_QUADRO = `- "Como está a loja?", "o que está pendente?" e "o que falta ligar?" se respondem com quadro_das_areas, que olha cada área pelas telas do Regem. Comece pelo que pede a pessoa, com o que foi lido e a próxima data, e resuma o resto. "Em dia" quer dizer só que o Regem não achou nada pendente no que leu naquela hora: não diga que a loja está regular ou sem problema, porque quem diz isso é o documento. A área sem dado e a que não foi lida agora você diz pelo nome, nunca como em dia. Para o detalhe de uma área, chame a consulta dela.
`;

export const definicaoDoQuadro = (loja: unknown) => ({
  name: FERRAMENTA_DO_QUADRO,
  description:
    'Como está cada área da loja agora, lido das telas do Regem: o que pede a pessoa, o que está em dia, a próxima data e o que falta cadastrar ou ligar. ' +
    'Traz só as áreas que esta pessoa vê. Use para "como está a loja?", "o que está pendente?", "o que falta ligar?" e "está tudo certo?". Não traz a lista de cada área: para isso, chame a consulta dela.',
  input_schema: {
    type: 'object',
    properties: {
      areaDaLoja: { type: 'string', enum: [...AREAS], description: 'Só uma área, quando a pessoa perguntar de uma; vazio = todas.' },
      loja,
    },
    additionalProperties: false,
  },
});

export const areaDaFerramenta = (v: unknown): Area | null => (AREAS as readonly unknown[]).includes(v) ? (v as Area) : null;

const naConversa = (a: AreaDoQuadro) => ({
  area: a.area,
  oQueFoiLido: a.leu,
  ...(a.proxima ? { proximaData: a.proxima.texto } : {}),
  ...(a.esperando.length ? { esperandoEstaPessoa: a.esperando.slice(0, 5).map((i) => i.titulo) } : {}),
  ...(a.incompleta ? { aviso: 'Uma parte desta área não foi lida agora.' } : {}),
});

/** O quadro como a IA o recebe: as quatro situações separadas, para nenhuma passar por outra. */
export function quadroNaConversa(q: QuadroDasAreas, hora: string) {
  const da = (s: AreaDoQuadro['situacao']) => q.areas.filter((a) => a.situacao === s);
  return {
    lido: `hoje, às ${hora}`,
    loja: q.loja?.nome ?? 'todas as lojas',
    pedemAPessoa: da('pede').map(naConversa),
    emDia: da('ok').map(naConversa),
    semDado: da('sem').map((a) => ({ area: a.area, oQueFalta: a.falta?.texto ?? a.numero, ...(a.falta?.completar ? { ondeCompletar: a.falta.completar.rotulo } : {}) })),
    naoLidasAgora: da('nao_li').map((a) => a.area),
    comoLer: '"emDia" só diz que o Regem não achou nada pendente no que leu nesta hora. "semDado" e "naoLidasAgora" não são "em dia".',
  };
}
