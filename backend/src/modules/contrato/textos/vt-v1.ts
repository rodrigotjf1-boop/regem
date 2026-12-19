import { DocumentoMontado, listaComE } from './comum';

// A DECLARAÇÃO DO VALE-TRANSPORTE, versão 1 (protótipo, aba "Contrato e assinatura", "No envelope", item 2: "O endereço e os
// meios que a Carla informou no link … Vale a declaração eletrônica (Decreto 10.854/2021, art. 112)"). O decreto pede que a
// pessoa informe, por escrito ou por meio eletrônico, o endereço e os meios de transporte; a declaração falsa ou o uso
// indevido é falta grave. Os meios são os que a pessoa marcou no link (`admissao.vt_meios`). NÃO MUDE ESTE ARQUIVO: texto
// novo = `vt-v2.ts`.

export const VERSAO_VT = 'vt-v1';

export interface DadosDoVt {
  nome: string;
  primeiroNome: string;
  cpf: string;
  endereco: string;
  quer: boolean;
  meios: string[];
}

export function declaracaoVtV1(d: DadosDoVt): DocumentoMontado {
  const meios = listaComE(d.meios);
  if (!d.quer) {
    return {
      codigo: 'vt',
      versao: VERSAO_VT,
      titulo: 'Declaração do vale-transporte',
      abertura: `${d.nome}, CPF ${d.cpf}, com domicílio em ${d.endereco}, declara:`,
      clausulas: [
        { titulo: 'Não quer o vale', texto: 'Não quer receber o vale-transporte agora.' },
        {
          titulo: 'Se mudar',
          texto:
            'Se quiser o vale depois, informa à loja, por escrito ou pelo meio eletrônico, o endereço e os meios de ' +
            'transporte de casa ao trabalho e de volta (Decreto 10.854/2021, art. 112).',
        },
      ],
      resumo: `${d.primeiroNome} informou no link que não quer o vale. A declaração vale por meio eletrônico (Decreto 10.854/2021, art. 112).`,
    };
  }
  const trecho = meios ? `ida e volta de ${meios}` : 'ida e volta';
  return {
    codigo: 'vt',
    versao: VERSAO_VT,
    titulo: 'Declaração do vale-transporte',
    abertura: `${d.nome}, CPF ${d.cpf}, com domicílio em ${d.endereco}, declara:`,
    clausulas: [
      {
        titulo: 'Quer o vale',
        texto: `Quer o vale-transporte para ir de casa ao trabalho e voltar: ${trecho}.`,
      },
      {
        titulo: 'Compromisso',
        texto:
          'Usa o vale só para ir de casa ao trabalho e voltar, e informa à loja qualquer mudança do endereço ou dos meios. ' +
          'A declaração falsa ou o uso indevido do vale é falta grave (Decreto 10.854/2021, art. 112).',
      },
    ],
    resumo: `O endereço e os meios que ${d.primeiroNome} informou no link: ${trecho}. Vale a declaração eletrônica (Decreto 10.854/2021, art. 112).`,
  };
}
