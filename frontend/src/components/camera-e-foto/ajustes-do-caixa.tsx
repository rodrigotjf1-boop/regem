'use client';

import type { GrupoDeAjustes } from '@/components/ui/ajustes';
import { apiCaixa } from '@/lib/api-caixa-conferido';
import { A_PARTIR_DE, ajustesDoCaixaNaTela, corpoDosAjustesDoCaixa, doQueNasceSozinho, GUARDAS_DO_RECORTE, type LigarOCaixa } from '@/lib/caixa-conferido';
import { AjustesEmGaveta, nuncaMuda } from './ajustes-em-gaveta';

const sozinho = (l: LigarOCaixa) => {
  const { ajuda, travado } = doQueNasceSozinho(l.sozinho);
  return { ajuda, ...(travado ? { travado } : {}) };
};
const gruposDe = (l: LigarOCaixa): GrupoDeAjustes[] => [
  {
    titulo: 'Caixa e câmera',
    itens: [
      {
        id: 'ligado', rotulo: 'Conferir o caixa', ajuda: 'Só liga com a ciência da equipe e o relatório de impacto.', tipo: 'chave',
        ...(!l.ligado && l.faltam ? { travado: `${l.faltam === 1 ? 'Ainda falta 1 parte' : `Ainda faltam ${l.faltam} partes`}. Veja em "Antes de ligar".` } : {}),
      },
      { id: 'aPartirDe', rotulo: 'Vira caso a partir de', ajuda: 'E só se passar do triplo do comum.', tipo: 'selecao', opcoes: A_PARTIR_DE.map((n) => ({ v: String(n), rotulo: `${n} no mesmo turno` })) },
      { id: 'pedeSozinho', rotulo: 'Pedir o recorte quando o caso nasce', tipo: 'chave', ...sozinho(l) },
      {
        id: 'guardaRecorteDias', rotulo: 'Guardar o recorte por', ajuda: 'O caso aberto fica até fechar, no máximo 90 dias.', tipo: 'selecao',
        opcoes: GUARDAS_DO_RECORTE.map((n) => ({ v: String(n), rotulo: `${n} dias` })),
      },
      { id: 'ia', rotulo: 'A IA olha o recorte', ajuda: 'Diz se tinha gente no balcão. Mil recortes custam perto de R$\u00a02,58.', tipo: 'livre', desenhar: nuncaMuda('Ainda não') },
    ],
  },
  {
    titulo: 'O que não muda',
    itens: [
      { id: 'quemVe', rotulo: 'Quem vê os casos do caixa', tipo: 'livre', desenhar: nuncaMuda('Só o presidente') },
      { id: 'nota', rotulo: 'Nota para pessoa', tipo: 'livre', desenhar: nuncaMuda('Não existe') },
      { id: 'rosto', rotulo: 'Rosto', tipo: 'livre', desenhar: nuncaMuda('Nunca reconhece') },
      { id: 'video', rotulo: 'Vídeo e áudio', tipo: 'livre', desenhar: nuncaMuda('Não saem da loja') },
      { id: 'quemEstava', rotulo: 'Quem estava no turno', tipo: 'livre', desenhar: nuncaMuda('Nunca aparece aqui') },
      { id: 'guarda', rotulo: 'Por quanto tempo o caso fica', tipo: 'livre', desenhar: nuncaMuda('No máximo 90 dias') },
    ],
  },
];

export const AjustesDoCaixaEmGaveta = ({ l, ...p }: { l: LigarOCaixa; voltarPara: string; aoFechar: () => void; aoSalvo: () => void }) => (
  <AjustesEmGaveta
    id="caixa-ajustes"
    titulo="Caixa e câmera"
    ler={apiCaixa.ajustes}
    mudar={apiCaixa.mudarAjustes}
    naTela={ajustesDoCaixaNaTela}
    corpo={corpoDosAjustesDoCaixa}
    grupos={gruposDe(l)}
    paraQuemSoVe="Estes ajustes são do presidente."
    {...p}
  />
);
