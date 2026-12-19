import { aberturaComAsPartes, Clausula, clausulaFuncaoELocal, dataBr, DocumentoMontado, listaComE, PartesDoContrato, reais } from './comum';

// OS CONTRATOS CLT 12x36 E 5x2, versão 1 (protótipo, aba "Contrato e assinatura", "O contrato por dentro", linhas 3160–3178:
// "O mesmo envelope, com o contrato CLT no lugar do intermitente. Os dados vêm da vaga CLT aberta pela Escala"). A 12x36 só
// com convenção ou acordo coletivo que a preveja (CI-7; CLT, art. 59-A — o envelope leva a base coletiva, nunca um acordo
// individual); a 5x2 com turno de até 8 horas, sem acordo de compensação (CI-6), e o domingo de folga (CI-8: CLT, art. 386
// para as mulheres; Lei 10.101/2000, art. 6º, para os demais — `common/domingo-quinzenal.ts`). O salário até o 5º dia útil
// do mês seguinte (CLT, art. 459, §1º). NÃO MUDE ESTE ARQUIVO: texto novo = `clt-v2.ts`.

export const VERSAO_CLT_12X36 = 'clt-12x36-v1';
export const VERSAO_CLT_5X2 = 'clt-5x2-v1';

/** O turno da vaga CLT aberta pela Escala (mig 581), quando a admissão veio de uma. */
export interface TurnoDaVaga {
  entrada: string; // HH:MM
  saida: string; // HH:MM
  intervaloMin: number;
  intervaloPago: boolean;
  dias: string[]; // 'seg' … 'dom' (5x2)
}

export interface DadosDoClt {
  partes: PartesDoContrato;
  funcao: string;
  salarioMesCentavos: number;
  turno: TurnoDaVaga | null;
}

const NOME_DO_DIA: Record<string, string> = {
  seg: 'segunda',
  ter: 'terça',
  qua: 'quarta',
  qui: 'quinta',
  sex: 'sexta',
  sab: 'sábado',
  dom: 'domingo',
};

function horario(t: TurnoDaVaga | null): string {
  if (!t) return '';
  const intervalo =
    t.intervaloMin > 0
      ? `, com intervalo de ${t.intervaloMin} min${t.intervaloPago ? ' pago' : ''}`
      : t.intervaloPago
        ? ', com o intervalo pago no lugar do descanso'
        : '';
  return `, das ${t.entrada} às ${t.saida}${intervalo}`;
}

function clausulaSalario(c: number): Clausula {
  return { titulo: 'Salário', texto: `${reais(c)} por mês, pagos até o 5º dia útil do mês seguinte (CLT, art. 459, §1º).` };
}

export interface BaseColetiva {
  tipo: 'convencao' | 'acordo';
  vigenciaInicio: string; // AAAA-MM-DD
}

export function contratoClt12x36V1(d: DadosDoClt & { base: BaseColetiva }): DocumentoMontado {
  const base = d.base.tipo === 'convencao' ? 'a convenção coletiva' : 'o acordo coletivo';
  return {
    codigo: 'contrato',
    versao: VERSAO_CLT_12X36,
    titulo: 'Contrato de trabalho · CLT 12x36',
    abertura: aberturaComAsPartes(d.partes),
    clausulas: [
      clausulaFuncaoELocal(d.funcao, d.partes.empregadora.loja),
      {
        titulo: 'Jornada',
        texto:
          `12 horas de trabalho por 36 de descanso${horario(d.turno)}, como prevê ${base} de trabalho vigente desde ` +
          `${dataBr(d.base.vigenciaInicio)} (CLT, art. 59-A).`,
      },
      clausulaSalario(d.salarioMesCentavos),
    ],
    resumo: `${d.funcao} · CLT 12x36 · salário de ${reais(d.salarioMesCentavos)} por mês`,
  };
}

export function contratoClt5x2V1(d: DadosDoClt): DocumentoMontado {
  const dias = d.turno?.dias?.length ? `, ${listaComE(d.turno.dias.map((x) => NOME_DO_DIA[x] ?? x))}` : '';
  return {
    codigo: 'contrato',
    versao: VERSAO_CLT_5X2,
    titulo: 'Contrato de trabalho · CLT 5x2',
    abertura: aberturaComAsPartes(d.partes),
    clausulas: [
      clausulaFuncaoELocal(d.funcao, d.partes.empregadora.loja),
      {
        titulo: 'Jornada',
        texto: `5 dias de trabalho e 2 de folga${dias}, com turno de até 8 horas${horario(d.turno)}, sem acordo de compensação.`,
      },
      {
        titulo: 'Domingos',
        texto:
          'Folga no domingo a cada 3 semanas para os homens e a cada 2 para as mulheres (CLT, art. 386; Lei 10.101/2000, ' +
          'art. 6º, parágrafo único).',
      },
      clausulaSalario(d.salarioMesCentavos),
    ],
    resumo: `${d.funcao} · CLT 5x2 · salário de ${reais(d.salarioMesCentavos)} por mês`,
  };
}
