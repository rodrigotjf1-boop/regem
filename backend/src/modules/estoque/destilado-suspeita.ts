import { cnpjComMascara } from '../../common/cnpj';
import { dataNoFusoDaLoja } from '../../common/data';
import { documentoDaChave } from '../../common/nota-por-foto';
import { diaBr, emLista, quanto } from '../compras-prontas/quanto-pedir.textos';
import type { Secao } from '../dados-da-loja/copia-blocos';
import type { FolhaEmPdf } from '../dados-da-loja/copia-pdf';

// A BEBIDA SEPARADA PARA CONFERÊNCIA (CF-12): o que a tela mostra e a folha que a pessoa leva à Vigilância, à polícia e ao Procon. São os registros
// da loja, sem conclusão nenhuma: nada aqui diz que a bebida é boa, segura ou falsa. Isso quem diz é a análise.

export interface EntradaLida {
  id: string;
  dia: string;
  hora: string;
  /** O instante exato, para somar o que se vendeu desde ali. */
  em: string;
  quantidade: number;
  nota: string | null;
  chave: string;
  lote: string;
  fotoLacre: string;
  fotoRotulo: string;
  pessoas: string[];
  recebeu: string | null;
  vendedor: string | null;
}
/** O que se vende com o destilado, com o que a tela precisa para pausar em cada canal. */
export interface Drinque {
  id: string;
  nome: string;
  codigo: string | null;
  disponivelBalcao: boolean;
  disponivelCardapio: boolean;
  canaisPausados: string[];
  noIfood: boolean;
  na99: boolean;
  pausadoEstoque: boolean;
  permiteNegativo: boolean;
}
export interface Suspeita {
  produto: { id: string; nome: string; unidade: string };
  saldo: number;
  entradas: EntradaLida[];
  escolhida: string | null;
  vendido: { porDia: { dia: string; quantidade: number }[]; total: number };
  drinques: Drinque[];
  complementos: string[];
}

const dataBr = (dia: string): string => `${diaBr(dia)}/${dia.slice(0, 4)}`;
/** A chave como a nota a imprime: de quatro em quatro. */
export const chaveEmGrupos = (chave: string): string => chave.replace(/(.{4})(?=.)/g, '$1 ');
/** Quem emitiu mora dentro da própria chave: o CNPJ, com letras ou não. O produtor rural pessoa física tem o CPF no lugar dele. */
export function emitenteDaChave(chave: string): [string, string] {
  return documentoDaChave(chave)?.tipo === 'cpf' ? ['Quem emitiu', 'Pessoa física, com o CPF dentro da chave'] : ['CNPJ de quem emitiu', cnpjComMascara(chave.slice(6, 20))];
}
const horaNaLoja = (em: Date, fuso: string): string => em.toLocaleTimeString('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function folhaDaSuspeita(s: Suspeita, de: { loja: string; quem: string | null; em: Date; fuso: string }): { arquivo: string; papel: FolhaEmPdf } {
  const { nome, unidade } = s.produto;
  const e = s.entradas.find((x) => x.id === s.escolhida) ?? null;
  const hoje = dataNoFusoDaLoja(de.em, de.fuso);
  const secoes: Secao[] = [];
  if (e) {
    secoes.push({
      titulo: 'A nota',
      blocos: [{
        campos: [
          ...(e.nota ? ([['Número anotado', e.nota]] as [string, string][]) : []),
          ['Chave de acesso', chaveEmGrupos(e.chave)],
          emitenteDaChave(e.chave),
          ['Vendedor no cadastro', e.vendedor ?? 'Não informado'],
          ['Lote no rótulo', e.lote],
          ['Quantidade que entrou', quanto(e.quantidade, unidade)],
        ],
      }],
    });
    secoes.push({
      titulo: 'Quem recebeu',
      blocos: [{
        campos: [
          ['Entrada feita', `${dataBr(e.dia)}, às ${e.hora}${e.recebeu ? `, por ${e.recebeu}` : ''}`],
          ['Abriram a caixa', emLista(e.pessoas) || 'Não informado'],
        ],
      }],
    });
    secoes.push({ titulo: 'As fotos', blocos: [{ fotos: [{ quando: 'O lacre', endereco: e.fotoLacre }, { quando: 'O rótulo com o lote', endereco: e.fotoRotulo }] }] });
    secoes.push({
      titulo: 'O que foi vendido desde a entrada',
      blocos: [{
        linhas: [
          ...s.vendido.porDia.map((d) => ({ forte: dataBr(d.dia), texto: quanto(d.quantidade, unidade) })),
          { forte: 'Total', texto: s.vendido.porDia.length ? quanto(s.vendido.total, unidade) : 'Nada vendido.' },
        ],
      }],
    });
  } else secoes.push({ titulo: 'A nota', blocos: [{ linhas: [{ texto: 'Nenhuma entrada deste produto tem a chave da nota guardada no Regem.' }] }] });
  secoes.push({
    titulo: 'Na loja',
    blocos: [{
      campos: [
        ['Saldo no estoque', quanto(s.saldo, unidade)],
        ['Vai em', emLista([...s.drinques.map((d) => d.nome), ...s.complementos]) || 'Nenhum produto do cardápio'],
      ],
    }],
  });
  return {
    arquivo: `bebida-separada-${hoje}.pdf`,
    papel: {
      titulo: `Bebida separada para conferência: ${nome}`,
      sub: [de.loja, `Feita em ${dataBr(hoje)}, às ${horaNaLoja(de.em, de.fuso)}${de.quem ? `, por ${de.quem}` : ''}.`],
      abertura: 'São os registros da loja sobre esta bebida. Eles mostram de onde ela veio e não dizem se ela é segura: quem diz isso é a análise.',
      secoes,
      rodape: `Registros do Regem. ${nome}.`,
    },
  };
}
