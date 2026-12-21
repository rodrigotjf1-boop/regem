import { aceite } from './clausulas-v3';
import { DocumentoMontado, genero, listaComE } from './comum';
import type { DadosDoVtV2 } from './vt-v2';

// A DECLARAÇÃO DO VALE-TRANSPORTE, versão 3 (pedido do dono de 20/12/2026: "cláusula sem brecha"). A da versão 2, com o que a
// leitura do Decreto 10.854/2021 e das convenções do Rio pediu: o vale no cartão e, em dinheiro, SÓ se a convenção coletiva da
// categoria permitir (art. 110 — das duas convenções de bares e restaurantes lidas no Rio, uma permite e a outra não fala de vale); sem atualizar o endereço
// ou o caminho, o vale fica suspenso (art. 112, §1º); a declaração falsa e o uso indevido são falta grave (art. 112, §3º, agora
// com o parágrafo). O desconto AINDA não é calculado pelo Regem (pendência registrada no plano: a conta do vale): a declaração
// autoriza, não manda descontar. NÃO MUDE ESTE ARQUIVO: texto novo = `vt-v4.ts`.

export const VERSAO_VT_V3 = 'vt-v3';

export interface DadosDoVtV3 extends DadosDoVtV2 {
  menor18: boolean;
}

export function declaracaoVtV3(d: DadosDoVtV3): DocumentoMontado {
  const g = genero(d.sexo);
  const base = {
    codigo: 'vt' as const,
    versao: VERSAO_VT_V3,
    titulo: 'Declaração do vale-transporte',
    abertura: `${d.nome}, CPF ${d.cpf}, com domicílio em ${d.endereco}, declara:`,
    aceite: aceite('vt', d.nome, d.menor18),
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
          `Antes do trabalho, só para os dias ${d.intermitente ? 'de convocação aceita' : 'de trabalho'}, no cartão de transporte; ` +
          'em dinheiro, só se a convenção coletiva da categoria permitir (Decreto 10.854/2021, art. 110).',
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
          'Usa o vale só para ir de casa ao trabalho e voltar, e informa à loja qualquer mudança do endereço ou dos meios; sem o ' +
          'aviso, o vale fica suspenso até a informação nova (Decreto 10.854/2021, art. 112, §1º). A declaração falsa ou o uso ' +
          `indevido do vale é falta grave, e ${g.empregado} sabe disso (art. 112, §3º).`,
      },
    ],
    resumo: `O endereço e os meios que ${d.primeiroNome} informou no link: ${trecho}. Vale a declaração eletrônica (Decreto 10.854/2021, art. 112).`,
  };
}
