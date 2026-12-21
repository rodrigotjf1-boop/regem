import { ADICIONAL_NOTURNO_PCT } from '../../common/conta-do-turno';
import { dataNoFusoDaLoja } from '../../common/data';
import { duracaoPaga } from '../../common/horas-das-batidas';
import { aPessoa, dataEHoraNaLoja, diaComAno, horaNoFusoDaLoja } from '../convocacao/textos';
import { formatarDocumento } from '../fiscal/destinatario';
import { horasPorExtenso, reais } from '../vaga-clt/conferencia-da-vaga';
import { horarioDaConta, pelaPessoa, vintePorCentoDaNoite, type NumerosDaConta, type TipoDaConta } from './textos-da-conta';

// AS LINHAS DO RECIBO (frente 3 da contratação, fase 8; protótipo, aba "Conta do dia", C:212–249). Função PURA e UMA só para os
// três lugares (V74): o PDF que vai à pessoa, a parte "Recibo" da gaveta e a página dela. O recibo discrimina cada parcela (CLT,
// art. 452-A §7º). Antes do pagamento, é a prévia: o INSS e o líquido são os da prévia do pagamento.

export interface LinhasDoRecibo {
  titulo: string;
  previa: string | null;
  campos: Array<{ rotulo: string; valor: string }>;
  parcelas: Array<[string, string]>;
  fgts: string | null;
  pago: string | null;
  confirmado: string | null;
  rodape: string;
}

export interface ContaDoRecibo {
  tipo: TipoDaConta;
  /** "Burger da Praça · Centro". */
  loja: string;
  cnpj: string | null;
  nome: string;
  sexo: 'F' | 'M' | null;
  cpfMascarado: string | null;
  funcao: string;
  data: string;
  inicio: string;
  fim: string;
  pausaInicio: string | null;
  pausaFim: string | null;
  numeros: NumerosDaConta | null;
  multaCentavos: number | null;
  inssCentavos: number;
  liquidoCentavos: number;
  fuso: string | null;
  /** O desconto do vale-transporte (mig 600); nulo na multa. */
  vale: { valeCentavos: number | null; percentual: number; descontoCentavos: number } | null;
}

export interface PagamentoDoRecibo {
  pagoEm: Date;
  chavePixMascarada: string;
}

/** "557,41" — o valor sem o "R$" (as colunas do recibo). */
const valor = (centavos: number): string => reais(centavos).replace(/^R\$\s/, '');
const menos = (centavos: number): string => (centavos > 0 ? `−${valor(centavos)}` : valor(centavos));

export function linhasDoRecibo(c: ContaDoRecibo, pagamento: PagamentoDoRecibo | null, confirmadoEm: Date | null): LinhasDoRecibo {
  // "CNPJ 11.222.333/0001-81" (o formatador já põe o nome do documento).
  const cnpj = c.cnpj ? formatarDocumento(c.cnpj) : '';
  const n = c.numeros;
  const campos = [
    { rotulo: 'Empregador', valor: [c.loja, cnpj].filter(Boolean).join(' · ') },
    {
      rotulo: c.sexo === 'F' ? 'Empregada' : 'Empregado',
      valor: [c.nome, c.cpfMascarado ? `CPF ${c.cpfMascarado}` : ''].filter(Boolean).join(' · '),
    },
    { rotulo: 'Função', valor: `${c.funcao} · contrato intermitente` },
    { rotulo: 'Turno', valor: `${diaComAno(c.data)}, ${horarioDaConta(c)}` },
  ];

  const parcelas: Array<[string, string]> = [];
  if (c.tipo === 'multa') {
    parcelas.push(['Multa de 50% (CLT, art. 452-A §4º)', valor(c.multaCentavos ?? 0)]);
    parcelas.push(['Líquido, no Pix', valor(c.liquidoCentavos)]);
  } else if (n) {
    const quanto = n.minNoite ? `${duracaoPaga(n.minDia, n.minNoite)} pagos` : horasPorExtenso(n.minDia / 60);
    parcelas.push([`Horas (${quanto} × ${reais(n.horaDiaCentavos)})`, valor(n.horas)]);
    if (n.periculosidade > 0) parcelas.push([`Periculosidade (${n.periculosidadePct}%)`, valor(n.periculosidade)]);
    const vinte = vintePorCentoDaNoite(n);
    if (!n.minNoite) parcelas.push(['Adicional noturno', '—']);
    else parcelas.push([n.adicional > vinte ? 'Adicional noturno (a hora do contrato)' : `Adicional noturno (${ADICIONAL_NOTURNO_PCT}%)`, valor(n.adicional)]);
    if (n.extra > 0) parcelas.push(['Hora extra (50%)', valor(n.extra)]);
    parcelas.push(
      ['DSR', valor(n.dsr)],
      ['Férias', valor(n.ferias)],
      ['1/3 de férias', valor(n.terco)],
      ['13º', valor(n.decimo)],
      ['Bruto', valor(n.bruto)],
      ['INSS', menos(c.inssCentavos)],
      c.vale && c.vale.descontoCentavos > 0
        ? [`Vale-transporte (${c.vale.percentual}% das horas, até o vale de ${reais(c.vale.valeCentavos ?? 0)})`, menos(c.vale.descontoCentavos)]
        : ['Vale-transporte', '—'],
      ['Líquido, no Pix', valor(c.liquidoCentavos)],
    );
  }

  return {
    titulo: c.tipo === 'multa' ? 'Recibo da multa do turno desmarcado' : 'Recibo da conta do dia',
    previa: pagamento ? null : 'Prévia: o recibo sai quando o pagamento for lançado.',
    campos,
    parcelas,
    fgts: c.tipo === 'turno' && n ? `FGTS de ${reais(n.fgts)} (8% do bruto), pago pela loja na guia do mês: só informação.` : null,
    pago: pagamento
      ? `Pago por Pix em ${diaComAno(dataNoFusoDaLoja(pagamento.pagoEm, c.fuso))}, às ${horaNoFusoDaLoja(pagamento.pagoEm, c.fuso)}, à chave ${pagamento.chavePixMascarada}.`
      : null,
    confirmado: confirmadoEm ? `✓ Confirmado ${pelaPessoa(c.nome, c.sexo)} em ${dataEHoraNaLoja(confirmadoEm, c.fuso)}` : null,
    rodape:
      c.tipo === 'multa'
        ? 'A multa é a do turno desmarcado pela loja sem justo motivo (CLT, art. 452-A §4º).'
        : `O recibo discrimina cada parcela (CLT, art. 452-A §7º). No mês, ${aPessoa(c.nome, c.sexo)} recebe o comprovante do INSS e do FGTS recolhidos (§8º).`,
  };
}

/** O nome do arquivo: "recibo-19-01-2027.pdf", pelo dia do turno (C:262). */
export function nomeDoRecibo(data: string): string {
  return `recibo-${data.slice(8, 10)}-${data.slice(5, 7)}-${data.slice(0, 4)}.pdf`;
}
