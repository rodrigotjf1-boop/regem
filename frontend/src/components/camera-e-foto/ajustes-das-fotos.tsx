'use client';

import type { GrupoDeAjustes } from '@/components/ui/ajustes';
import { apiFotos } from '@/lib/api-padrao-por-foto';
import { ajustesDasFotosNaTela, corpoDosAjustesDasFotos } from '@/lib/padrao-por-foto';
import { AjustesEmGaveta, nuncaMuda } from './ajustes-em-gaveta';

const GRUPOS: GrupoDeAjustes[] = [
  {
    titulo: 'Padrão por foto',
    itens: [
      { id: 'compararFoto', rotulo: 'Comparar com a foto certa', ajuda: 'Só nas tarefas que têm foto certa.', tipo: 'chave' },
      { id: 'pedirOutra', rotulo: 'Pedir outra quando a foto é repetida', ajuda: 'Antes de a tarefa fechar. Quem tirou ainda pode dizer que é esta mesmo.', tipo: 'chave' },
      {
        id: 'avisarGerente', rotulo: 'Avisar o gerente', ajuda: 'Pelo WhatsApp, quando o mesmo ponto falta na foto. Na tela, toda foto diferente aparece na hora.', tipo: 'selecao',
        opcoes: [{ v: 'primeira', rotulo: 'Na primeira foto diferente' }, { v: 'terceira', rotulo: 'Na terceira foto diferente' }, { v: 'semana', rotulo: 'Só no resumo da semana' }],
      },
      {
        id: 'quandoAcabando', rotulo: 'Quando as fotos do mês estiverem acabando', tipo: 'selecao',
        opcoes: [{ v: 'prato_vitrine', rotulo: 'Conferir só prato e vitrine' }, { v: 'parar', rotulo: 'Parar de conferir' }],
      },
    ],
  },
  {
    titulo: 'O que não muda',
    itens: [
      { id: 'rosto', rotulo: 'Rosto', tipo: 'livre', desenhar: nuncaMuda('Nunca reconhece') },
      { id: 'comGente', rotulo: 'Foto com gente', tipo: 'livre', desenhar: nuncaMuda('Não aparece aqui') },
      { id: 'nota', rotulo: 'Nota para pessoa', tipo: 'livre', desenhar: nuncaMuda('Não existe') },
      { id: 'comida', rotulo: 'Comida boa ou ruim', tipo: 'livre', desenhar: nuncaMuda('Ele não diz') },
    ],
  },
];

export const AjustesDasFotosEmGaveta = (p: { voltarPara: string; aoFechar: () => void; aoSalvo: () => void }) => (
  <AjustesEmGaveta
    id="fotos-ajustes"
    titulo="Fotos"
    ler={apiFotos.ajustes}
    mudar={apiFotos.mudarAjustes}
    naTela={ajustesDasFotosNaTela}
    corpo={corpoDosAjustesDasFotos}
    grupos={GRUPOS}
    paraQuemSoVe="Estes ajustes são do presidente. Você confere as fotos da sua loja."
    {...p}
  />
);
