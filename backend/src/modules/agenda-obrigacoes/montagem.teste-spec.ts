import { contaDeConsumo } from '../contas-a-pagar/contas-pg.teste-spec';
import { EMPRESA, idDaObrigacao, regimeDaEmpresa, type Identidade } from './agenda.regras';
import type { Cadastro, EmpresaDaAgenda, LojaDaAgenda, Respostas } from './cadastro-da-agenda';
import type { DoMes } from './dinheiro-da-agenda';
import { lerGuia, type GuiaDigitada } from './guia.regras';
import type { GuiaNaAgenda, LinhaGravada } from './guias-da-agenda';
import { montarObrigacao, prever, quaisExistem } from './obrigacao-da-agenda';
import type { Tipo } from './obrigacoes';
import type { DeOndeVem } from './valores-da-agenda';

// AS PEÇAS DE TESTE DA AGENDA, sem banco: do cadastro à obrigação pronta, como a leitura a monta. "Hoje" é o do protótipo.
export const HOJE = '2026-12-23';
export const CNPJ = '12345678000195';
export const [CENTRO, NORTE] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];

export const loja = (o: Partial<LojaDaAgenda> = {}): LojaDaAgenda => ({
  id: CENTRO, nome: 'Loja Centro', fuso: null, hoje: HOJE, empresa: EMPRESA, cnpj: CNPJ, pessoas: 7, empregados: 7, folhaDasAdmissoes: null, feriados: [], taxa: { datas: [], papel: null, falta: 'falta a data' }, ...o,
});
export const empresa = (lojas: LojaDaAgenda[], o: Partial<EmpresaDaAgenda> = {}): EmpresaDaAgenda => ({
  lugar: EMPRESA, escopo: 'Empresa toda', cnpj: CNPJ, regime: regimeDaEmpresa([1]), fuso: null, hoje: HOJE, empregados: lojas.reduce((s, l) => s + l.empregados, 0), lojas, matriz: lojas[0].id, ...o,
});
export const cadastro = (lojas: LojaDaAgenda[], o: Partial<EmpresaDaAgenda> = {}): Cadastro => ({ lojas, empresas: [empresa(lojas, o)] });
export const sim = (...L: [string, string][]): Respostas => new Map(L.map(([lugar, p]) => [`${lugar}.${p}`, { resposta: 'sim', em: '2026-12-01T12:00:00Z', contadorEm: null }]));
export const NENHUMA: Respostas = new Map();
export const doMes = (mes: string, centavos: number): DoMes => ({ mes, centavos });
export const dinheiro = (o: { liquidas?: [string, DoMes[]][]; brutas?: [string, DoMes[]][]; impostos?: [string, DoMes[]][]; dita?: number; vendas?: [string, number][]; hoje?: string } = {}): DeOndeVem => ({
  hoje: o.hoje ?? HOJE, liquidas: new Map(o.liquidas), brutas: new Map(o.brutas), impostos: new Map(o.impostos),
  ditaAoMister: o.dita ? { centavos: o.dita, dia: '2026-12-02' } : null, vendas: new Map([[EMPRESA, new Map(o.vendas)]]),
});
export const da = (tipo: Tipo, competencia: string, lugar = EMPRESA): Identidade => ({ tipo, competencia, lugar });

export const linha = (o: Identidade, mais: Partial<LinhaGravada> = {}): LinhaGravada => ({
  ...o, id: 'l1', versao: '0', lojaId: o.lugar === EMPRESA ? null : o.lugar, disse: null, contadorData: null, contador: null, valorCentavos: null, brutaCentavos: null, valor: null,
  pagaEm: null, pagaCentavos: null, comprovanteRef: null, baixa: null, entregueEm: null, recibo: null, reciboRef: null, entrega: null, confirmadaEm: null, ...mais,
});
const DAS = contaDeConsumo({ segmento: 5, empresa: '0328', centavos: 1_200_000 });
let nGuia = 0;
export function guia(d: GuiaDigitada = {}, mais: Partial<GuiaNaAgenda> = {}): GuiaNaAgenda {
  const lida = lerGuia({ mes: '2026-11', documento: '12.345.678/0001-95', vencimento: '2026-12-21', linhaDigitavel: DAS.linhaDigitavel, ...d });
  if (!lida.ok) throw new Error(lida.motivo);
  return {
    id: `g${++nGuia}`, obrigacaoId: 'l1', versao: '1', agora: 'chegou', lida: lida.guia, fechada: false, identidade: `i${nGuia}`, origem: 'digitada', fotoRef: null, mandada: null, confirmada: null,
    lancada: null, contaId: null, tituloId: null, naContaLoja: null, naContaCentavos: null, naContaVence: null, pagaEm: null, pagaCentavos: null, ...mais,
  };
}
/** Uma obrigação da empresa de uma loja só, como a leitura a monta. */
export function montar(
  o: Identidade,
  { l = null, guias = [], h = dinheiro(), r = NENHUMA, hoje = HOJE, taxa }: { l?: Partial<LinhaGravada> | null; guias?: GuiaNaAgenda[]; h?: DeOndeVem; r?: Respostas; hoje?: string; taxa?: LojaDaAgenda['taxa'] } = {},
) {
  const lojas = [loja({ hoje, ...(taxa ? { taxa } : {}) })];
  const c = cadastro(lojas, { hoje });
  const gravada = l || guias.length ? { linha: linha(o, l ?? {}), guias } : null;
  const [x] = quaisExistem(c, r, { de: '2026-12-01', ateDoMes: '2027-01-31', ateDoAno: '2027-12-31' }, gravada ? [gravada] : []).filter((e) => idDaObrigacao(e.o) === idDaObrigacao(o));
  return montarObrigacao(prever(x, r, h, 15), gravada?.linha ?? null, guias);
}
