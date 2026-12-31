import { conciliacaoDisponivel } from '../../conciliacao/conciliacao.regras';
import { ConciliacaoService } from '../../conciliacao/conciliacao.service';
import { ConciliacaoTaxasService } from '../../conciliacao/conciliacao-taxas.service';
import type { LinhaDeTaxa } from '../../conciliacao/conciliacao.taxas';
import { completar, nomeCurto, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/formas-pagamento?aba=taxas';
const FALTA_O_COMBINADO = completar('Falta a taxa combinada de cada forma de pagamento', 'Dizer as taxas combinadas', TELA);

const mesAnterior = (hoje: string): string => {
  const [ano, mes] = hoje.split('-').map(Number);
  return mes === 1 ? `${ano - 1}-12` : `${ano}-${String(mes - 1).padStart(2, '0')}`;
};

/** Formas de pagamento › Taxas do mês: a que passou do combinado neste mês. */
async function doMes(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(ConciliacaoTaxasService).doMes(c.user, c.unidade, {});
  const n = (s: string) => r.resumo.contagem.find((x) => x.situacao === s)?.n ?? 0;
  const formas = r.resumo.contagem.reduce((t, x) => t + x.n, 0);
  if (formas && n('semcomb') === formas) return { falta: FALTA_O_COMBINADO };
  return {
    pede: [
      ...se(n('acima'), `${plural(n('acima'), 'taxa cobrada', 'taxas cobradas')} acima do combinado`),
      ...se(n('prazo'), `${plural(n('prazo'), 'pagamento demora', 'pagamentos demoram')} mais do que o combinado`),
    ],
    fatos: [
      ...se(n('igual'), `${plural(n('igual'), 'taxa igual', 'taxas iguais')} ao combinado neste mês`),
      ...se(n('semcomb'), `${plural(n('semcomb'), 'forma', 'formas')} de pagamento sem a taxa combinada`),
    ],
  };
}

/** A taxa do último mês inteiro, na forma em que a loja mais vendeu. */
async function doMesPassado(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(ConciliacaoTaxasService).doMes(c.user, c.unidade, { mes: mesAnterior(c.hoje) });
  // Sem "Ver valores em R$" a tela não manda a taxa.
  const linhas: (Pick<LinhaDeTaxa, 'nome' | 'chave'> & Partial<Pick<LinhaDeTaxa, 'baseCentavos' | 'cobrado'>>)[] = r.itens;
  const maior = linhas.filter((t) => t.cobrado?.taxa).sort((a, b) => (b.baseCentavos ?? 0) - (a.baseCentavos ?? 0) || (a.chave < b.chave ? -1 : 1))[0];
  return { fatos: maior ? [`${nomeCurto(maior.nome, 40)}: ${maior.cobrado!.taxa} em ${r.nome}`] : [] };
}

/** Banco e repasses › Conciliação: o que ainda pede uma explicação da pessoa. */
async function daConciliacao(c: ContextoDoQuadro): Promise<Parte> {
  const { pedeVoce } = await c.achar(ConciliacaoService).mes(c.user, c.unidade, {});
  return { pede: se(pedeVoce.total, `${plural(pedeVoce.total, 'recebimento', 'recebimentos')} com diferença a explicar`) };
}

export const CUSTOS: LeitorDaArea = {
  area: 'Custos e taxas', href: TELA, vazio: FALTA_O_COMBINADO,
  fontes: [
    { soPresidente: true, ligada: conciliacaoDisponivel, ler: doMesPassado },
    { soPresidente: true, ligada: conciliacaoDisponivel, ler: doMes },
    { soPresidente: true, ligada: conciliacaoDisponivel, ler: daConciliacao },
  ],
};
