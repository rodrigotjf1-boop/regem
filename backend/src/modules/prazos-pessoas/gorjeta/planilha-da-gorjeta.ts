// A PLANILHA DA GORJETA, para a contabilidade pôr na folha: uma linha por pessoa que dividiu, e a conta do mês na segunda folha. Função pura, pelo
// escritor comum (V99). Quem ficou de fora não vai: a folha não precisa dele, e o porquê é assunto da loja. O Regem não calcula férias, 13º nem
// encargo, e isso fica escrito.
import { escreverXlsxComFolhas } from '../../../common/escrever-planilha';
import type { Anexo } from '../../fiscal-conferencia/fiscal-conferencia.planilha';
import type { NoCadastro } from '../../pacote-contador/fontes/cadastro';
import { cpfEscrito, folha, horas, reais } from '../../pacote-contador/pacote.planilhas';
import { diaBr, mesComAno, mesNoArquivo, nomesDeArquivo } from '../../pacote-contador/pacote.textos';
import type { RegraDaLoja, NaDivisao } from './mes-da-gorjeta';
import { regraEscrita } from './gorjeta-na-tela';
import type { FormaDaTaxa } from './taxa-do-mes.leitura';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface ParaAPlanilha {
  loja: { id: string; nome: string };
  mes: string;
  regra: RegraDaLoja;
  entrou: readonly FormaDaTaxa[];
  total: number;
  fica: number;
  dividido: number;
  dentro: readonly NaDivisao[];
  cadastro: ReadonlyMap<string, NoCadastro>;
  /** O dia e quem fechou. Nulo: é a prévia, e o mês ainda pode mudar. */
  fechado: { dia: string; por: string | null } | null;
}

export function planilhaDaGorjeta(p: ParaAPlanilha): Anexo {
  const porHoras = p.regra.forma === 'horas';
  const nome = `gorjeta-${mesNoArquivo(p.mes)}-${p.mes.slice(0, 4)}-${nomesDeArquivo([p.loja]).get(p.loja.id)}.xlsx`;
  const folhas = [
    folha('Gorjeta', [['Pessoa', 30], ['CPF', 16], ['Matrícula', 11], ['Função', 22], ...(porHoras ? [['Horas', 10] as [string, number], ['Pontos', 9] as [string, number]] : []), ['Valor', 14]],
      p.dentro.map((x) => {
        const c = p.cadastro.get(x.id);
        return [x.nome, cpfEscrito(c?.cpf), c?.matricula, x.funcao, ...(porHoras ? [horas(x.minutos ?? 0), x.pontos] : []), reais(x.centavos)];
      })),
    folha('A conta do mês', [['Assunto', 26], ['', 60]], [
      ['Loja', p.loja.nome],
      ['Mês', mesComAno(p.mes)],
      ['Situação', p.fechado ? `Fechado em ${diaBr(p.fechado.dia)}${p.fechado.por ? `, por ${p.fechado.por}` : ''}` : 'Prévia: o mês ainda não foi fechado, e pode mudar'],
      ['Como foi dividida', regraEscrita(p.regra)],
      ...p.entrou.map((x) => [x.nome, reais(x.centavos)]),
      ['Total', reais(p.total)],
      ['Fica na loja', reais(p.fica)],
      ['Para a equipe', reais(p.dividido)],
      ['Pessoas', p.dentro.length],
      ['O que não está aqui', 'Férias, 13º, FGTS e INSS sobre a gorjeta: essa conta é da contabilidade'],
    ]),
  ];
  return { arquivo: p.fechado ? nome : `previa-da-${nome}`, mime: XLSX, bytes: escreverXlsxComFolhas(folhas) };
}
