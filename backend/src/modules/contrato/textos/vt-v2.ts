import { aceite } from './clausulas-v2';
import { DocumentoMontado, genero, listaComE, Sexo } from './comum';
import type { DadosDoVt } from './vt-v1';

// A DECLARAÇÃO DO VALE-TRANSPORTE, versão 2 (pedido do dono de 20/12/2026: "o uso de vale transporte quando necessário"). Vai em
// todo envelope: quem precisa pede, com o endereço e os meios (Decreto 10.854/2021, art. 112); quem não precisa declara que não
// quer, e a loja tem a prova de que ofereceu. Entram o jeito de receber (nunca em dinheiro: art. 110), a autorização do desconto
// da parte de quem usa (até 6% do salário básico, proporcional aos vales do período: arts. 114 e 115) e o aviso de aceite. O
// desconto AINDA não é calculado pelo Regem (pergunta 12 à contabilidade): a declaração autoriza, não manda descontar.
// NÃO MUDE ESTE ARQUIVO: texto novo = `vt-v3.ts`.

export const VERSAO_VT_V2 = 'vt-v2';

export interface DadosDoVtV2 extends DadosDoVt {
  sexo: Sexo;
  intermitente: boolean;
}

export function declaracaoVtV2(d: DadosDoVtV2): DocumentoMontado {
  const g = genero(d.sexo);
  const base = {
    codigo: 'vt' as const,
    versao: VERSAO_VT_V2,
    titulo: 'Declaração do vale-transporte',
    abertura: `${d.nome}, CPF ${d.cpf}, com domicílio em ${d.endereco}, declara:`,
    aceite: aceite('vt', d.nome),
  };
  if (!d.quer) {
    return {
      ...base,
      clausulas: [
        {
          titulo: 'Não precisa do vale',
          texto: 'A loja ofereceu o vale-transporte e, por escolha própria, não quer receber agora.',
        },
        {
          titulo: 'Se mudar',
          texto:
            'Se passar a precisar, pede à loja, por escrito ou pelo meio eletrônico, com o endereço e os meios de transporte de casa ' +
            'ao trabalho e de volta (Decreto 10.854/2021, art. 112).',
        },
      ],
      resumo: `${d.primeiroNome} informou no link que não quer o vale. A declaração vale por meio eletrônico (Decreto 10.854/2021, art. 112).`,
    };
  }
  const meios = listaComE(d.meios);
  const trecho = meios ? `ida e volta de ${meios}` : 'ida e volta';
  return {
    ...base,
    clausulas: [
      { titulo: 'Precisa do vale', texto: `Pede o vale-transporte para ir de casa ao trabalho e voltar: ${trecho}.` },
      {
        titulo: 'Como recebe',
        texto:
          `No cartão de transporte, antes do trabalho, só para os dias ${d.intermitente ? 'de convocação aceita' : 'de trabalho'}, ` +
          'nunca em dinheiro (Decreto 10.854/2021, art. 110).',
      },
      {
        titulo: 'Desconto',
        texto:
          `Autoriza a loja a descontar a parte que a lei deixa com quem usa: até 6% do salário básico${d.intermitente ? ' do período trabalhado' : ''}, ` +
          'sem os adicionais, na proporção dos vales recebidos e nunca mais que o valor deles (Decreto 10.854/2021, arts. 114 e 115).',
      },
      {
        titulo: 'Compromisso',
        texto:
          'Usa o vale só para ir de casa ao trabalho e voltar, e informa à loja qualquer mudança do endereço ou dos meios. A ' +
          `declaração falsa ou o uso indevido do vale é falta grave, e ${g.empregado} sabe disso (Decreto 10.854/2021, art. 112).`,
      },
    ],
    resumo: `O endereço e os meios que ${d.primeiroNome} informou no link: ${trecho}. Vale a declaração eletrônica (Decreto 10.854/2021, art. 112).`,
  };
}
