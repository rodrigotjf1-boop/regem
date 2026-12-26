import type { Identidade } from './agenda.regras';
import type { EmpresaDaAgenda, LojaDaAgenda } from './cadastro-da-agenda';
import { mesDoDia, mesEscrito } from './datas-das-obrigacoes';
import { anoDoDecimo, dasPelaVenda, emVigor, fgtsDoMes, guardarParaODecimo, metade, vendaDoMes, type DoMes, type GuardarParaODecimo } from './dinheiro-da-agenda';
import type { GuiaNaAgenda, LinhaGravada } from './guias-da-agenda';
import { podeVirMaior } from './obrigacoes';

// DE ONDE SAI O VALOR de uma obrigação que ainda não tem guia nem folha — funções puras. Cada valor diz de onde veio, e só o que nasce da
// própria loja, do mesmo mês ou do mês de antes, serve para conferir uma guia: o resto é uma ideia, e a guia não é segurada por ele.
// O total bruto da folha nunca se deduz do que a loja paga (o líquido): sem o bruto, a conta diz que falta.

/** O que já se sabe de dinheiro, lido uma vez para a agenda inteira. */
export type DeOndeVem = {
  hoje: string;
  /** Por loja, o total da folha que o contador mandou: o que ela paga e o bruto. */
  liquidas: ReadonlyMap<string, readonly DoMes[]>;
  brutas: ReadonlyMap<string, readonly DoMes[]>;
  /** O valor de cada guia que virou conta, ou de cada baixa com valor, por `tipo.lugar`. Nas do ano, o `mes` é o ano. */
  impostos: ReadonlyMap<string, readonly DoMes[]>;
  /** A folha que a pessoa disse ao Mister. É da empresa inteira: só serve quando uma loja só tem gente. */
  ditaAoMister: { centavos: number; dia: string } | null;
  /** A venda de cada dia, por empresa. */
  vendas: ReadonlyMap<string, ReadonlyMap<string, number>>;
};

export type ValorEsperado = {
  centavos: number;
  /** A guia se compara com ele. Falso: é uma ideia do valor, e nenhuma guia é segurada por ela. */
  compara: boolean;
  /** "8% da folha bruta de novembro" */
  de: string;
};
const esperado = (centavos: number, de: string): ValorEsperado => ({ centavos, compara: true, de });
const ideia = (centavos: number, de: string): ValorEsperado => ({ centavos, compara: false, de });

/** O que as linhas gravadas e as guias contam dos meses de antes. */
export function historico(gravadas: readonly { linha: LinhaGravada; guias: readonly GuiaNaAgenda[] }[]): Pick<DeOndeVem, 'liquidas' | 'brutas' | 'impostos'> {
  const [liquidas, brutas, impostos] = [new Map<string, DoMes[]>(), new Map<string, DoMes[]>(), new Map<string, DoMes[]>()];
  const por = (m: Map<string, DoMes[]>, chave: string, mes: string, centavos: number | null): void => {
    if (centavos) m.set(chave, [...(m.get(chave) ?? []), { mes, centavos }]);
  };
  for (const { linha, guias } of gravadas) {
    if (linha.tipo === 'salario') {
      por(liquidas, linha.lugar, linha.competencia, linha.valorCentavos);
      por(brutas, linha.lugar, linha.competencia, linha.brutaCentavos);
    }
    const conta = guias.find((g) => g.agora === 'paga') ?? guias.find((g) => g.agora === 'lancada');
    por(impostos, `${linha.tipo}.${linha.lugar}`, linha.competencia, conta?.naContaCentavos ?? linha.pagaCentavos);
  }
  return { liquidas, brutas, impostos };
}

/** O mais novo antes de `limite`. */
const antesDe = (L: readonly DoMes[] | undefined, limite: string, serve: (mes: string) => boolean = () => true): DoMes | null =>
  (L ?? []).filter((x) => x.mes < limite && serve(x.mes)).reduce<DoMes | null>((m, x) => (!m || x.mes > m.mes ? x : m), null);

type Folha = Pick<LojaDaAgenda, 'id' | 'folhaDasAdmissoes'>;
/** A folha bruta que vale naquele mês. `de`: "da folha bruta de novembro". */
export function folhaBruta(loja: Folha, mes: string, h: DeOndeVem): { centavos: number; de: string } | null {
  const dita = emVigor(h.brutas.get(loja.id) ?? [], mes);
  if (dita) return { centavos: dita.centavos, de: `da folha bruta de ${mesEscrito(dita.mes)}` };
  return loja.folhaDasAdmissoes ? { centavos: loja.folhaDasAdmissoes, de: 'dos salários das admissões feitas no Regem' } : null;
}

const somar = (L: readonly { centavos: number }[]): number => L.reduce((s, x) => s + x.centavos, 0);
const comParcelaDo13 = (mes: string): boolean => /-1[12]$/.test(mes);

/** O que se espera pagar. Nulo: não há de onde tirar (ou não se paga nada nela). */
export function valorEsperado(o: Identidade, onde: { loja: LojaDaAgenda | null; empresa: EmpresaDaAgenda }, h: DeOndeVem): ValorEsperado | null {
  const { tipo, competencia, lugar } = o;
  const { loja, empresa } = onde;
  const dela = h.impostos.get(`${tipo}.${lugar}`);
  switch (tipo) {
    case 'salario': {
      if (!loja) return null;
      const liquida = emVigor(h.liquidas.get(loja.id) ?? [], competencia);
      if (liquida) return ideia(liquida.centavos, `Pelo total da folha de ${mesEscrito(liquida.mes)}`);
      const bruta = folhaBruta(loja, competencia, h);
      if (bruta) return ideia(bruta.centavos, `A partir ${bruta.de}`);
      return h.ditaAoMister && ideia(h.ditaAoMister.centavos, 'Pela folha que você disse ao Mister');
    }
    case 'decimo_1':
    case 'decimo_2': {
      const bruta = loja && folhaBruta(loja, `${competencia}-${tipo === 'decimo_1' ? 11 : 12}`, h);
      return bruta && ideia(metade(bruta.centavos), `A metade ${bruta.de}`);
    }
    case 'fgts': {
      const comGente = empresa.lojas.filter((l) => l.pessoas > 0);
      const folhas = comGente.map((l) => folhaBruta(l, competencia, h));
      // Quem não está em loja nenhuma não entra na folha de nenhuma: a soma das lojas ficaria baixa.
      const todos = empresa.empregados === empresa.lojas.reduce((s, l) => s + l.empregados, 0);
      if (todos && folhas.length && folhas.every((f) => f !== null)) {
        const L = folhas as { centavos: number; de: string }[];
        return esperado(fgtsDoMes(somar(L), competencia), `8% ${L.length === 1 ? L[0].de : 'da folha bruta das lojas'}${comParcelaDo13(competencia) ? ', com a parcela do 13º' : ''}`);
      }
      const ultimo = antesDe(dela, competencia);
      const peso = (mes: string): number => (comParcelaDo13(mes) ? 3 : 2);
      return ultimo && esperado(Math.round((ultimo.centavos * peso(competencia)) / peso(ultimo.mes)), `Pelo FGTS de ${mesEscrito(ultimo.mes)}`);
    }
    case 'inss_ir': {
      // O de dezembro leva o imposto de renda do 13º: não diz quanto é um mês comum.
      const comum = antesDe(dela, competencia, (mes) => !mes.endsWith('-12'));
      if (comum) return esperado(comum.centavos, `Pelo INSS e IR de ${mesEscrito(comum.mes)}`);
      const dezembro = antesDe(dela, competencia);
      return dezembro && ideia(dezembro.centavos, 'Pelo INSS e IR de dezembro, que leva o do 13º');
    }
    case 'inss_13': {
      const mensal = antesDe(h.impostos.get(`inss_ir.${lugar}`), `${competencia}-12`, (mes) => !mes.endsWith('-12'));
      return mensal && ideia(mensal.centavos, `Pelo INSS e IR de ${mesEscrito(mensal.mes)}`);
    }
    case 'das': {
      // O de dezembro de 2026 soma o que o regime de caixa deixou para trás: não serve de medida para os outros.
      const ultimo = antesDe(dela, competencia, (mes) => !podeVirMaior('das', mes));
      if (!ultimo) return null;
      const porDia = h.vendas.get(empresa.lugar) ?? new Map<string, number>();
      const [antes, agora] = [vendaDoMes(porDia, ultimo.mes, h.hoje), vendaDoMes(porDia, competencia, h.hoje)];
      const pelaVenda = antes && agora && dasPelaVenda(agora.centavos, ultimo.centavos, antes.centavos);
      return pelaVenda
        ? esperado(pelaVenda, `Pela venda de ${mesEscrito(competencia)}${agora?.projetada ? ' até ontem' : ''}, com o peso do DAS de ${mesEscrito(ultimo.mes)}`)
        : ideia(ultimo.centavos, `Pelo DAS de ${mesEscrito(ultimo.mes)}`);
    }
    case 'parcelamento': {
      const ultima = antesDe(dela, competencia);
      return ultima && esperado(ultima.centavos, `Pela parcela de ${mesEscrito(ultima.mes)}`);
    }
    case 'taxa_prefeitura': {
      const deAntes = antesDe(dela, competencia);
      return deAntes && ideia(deAntes.centavos, `Pela taxa de ${deAntes.mes}`);
    }
    default:
      return null;
  }
}

/** Para cima do esperado, esta não segura: leva o consignado, o que o regime de caixa deixou, ou o imposto de renda do 13º. */
export const podeVirAcima = (o: Identidade, consignado: boolean): boolean =>
  (o.tipo === 'fgts' && consignado) || podeVirMaior(o.tipo, o.competencia) || (o.tipo === 'inss_ir' && o.competencia.endsWith('-12'));

/** De que meses de venda o DAS precisa: o dele e o da última guia, se ela não ficou velha. Nulo: a venda não muda nada. */
const MESES_PARA_TRAS = 3;
export function vendaQueODasPede(dela: readonly DoMes[] | undefined, competencias: readonly string[], hoje: string): { de: string; ate: string } | null {
  const meses = competencias.filter((c) => c <= mesDoDia(hoje)).flatMap((c) => {
    const ultimo = antesDe(dela, c, (mes) => !podeVirMaior('das', mes));
    return ultimo && distancia(ultimo.mes, c) <= MESES_PARA_TRAS ? [ultimo.mes, c] : [];
  }).sort();
  return meses.length ? { de: meses[0], ate: meses[meses.length - 1] } : null;
}
const distancia = (a: string, b: string): number => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

// ─── O 13º (AO-10) ─────────────────────────────────────────────────────────────────

export type DecimoDaAgenda = {
  /** Nula: falta a folha bruta de alguma loja, ou não há ninguém na folha. A conta pela metade enganaria. */
  conta: GuardarParaODecimo | null;
  /** De onde saiu a folha de cada loja. */
  folhas: { lojaId: string; loja: string; centavos: number; de: string }[];
  semFolha: LojaDaAgenda[];
};
export function decimoDaAgenda(lojas: readonly LojaDaAgenda[], h: DeOndeVem, comecouEm: string): DecimoDaAgenda {
  const comGente = lojas.filter((l) => l.pessoas > 0);
  const ano = anoDoDecimo(h.hoje);
  const inicio = mesDoDia(comecouEm) > `${ano}-01` ? mesDoDia(comecouEm) : `${ano}-01`;
  // A agenda pode ter começado antes de alguém informar a folha: vale a primeira que chegou depois.
  const primeira = (l: LojaDaAgenda): { centavos: number; de: string } | null => {
    const [depois] = [...(h.brutas.get(l.id) ?? [])].filter((x) => x.mes > inicio).sort((a, b) => (a.mes < b.mes ? -1 : 1));
    return depois ? { centavos: depois.centavos, de: `da folha bruta de ${mesEscrito(depois.mes)}` } : null;
  };
  const noComeco = comGente.map((l) => ({ l, folha: folhaBruta(l, inicio, h) ?? primeira(l) }));
  const semFolha = noComeco.filter((x) => !x.folha).map((x) => x.l);
  const naTela = (L: readonly { l: LojaDaAgenda; folha: { centavos: number; de: string } | null }[]) =>
    L.flatMap(({ l, folha }) => (folha ? [{ lojaId: l.id, loja: l.nome, centavos: folha.centavos, de: folha.de }] : []));
  if (!comGente.length || semFolha.length) return { conta: null, folhas: naTela(noComeco), semFolha };
  const agosto = comGente.map((l) => ({ l, folha: folhaBruta(l, `${ano}-08`, h) }));
  const conta = guardarParaODecimo({
    ano, comecouEm, hoje: h.hoje, folhaNoComeco: somar(naTela(noComeco)), folhaDeAgosto: agosto.every((x) => x.folha) ? somar(naTela(agosto)) : null,
  });
  return { conta, folhas: naTela(conta.refeita ? agosto : noComeco), semFolha };
}
