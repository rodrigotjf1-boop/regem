import { sql } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import { sqlUnidade } from '../../../common/filtro-unidade';
import { DiasEspeciaisService } from '../../cardapio/dias-especiais.service';
import { RelatoriosService } from '../../relatorios/relatorios.service';
import { completar, linhas, naData, nomeCurto, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/relatorios';
const VAZIO = completar('Nenhuma venda nos últimos 30 dias', 'Abrir o Balcão', '/pdv');
const DIAS_DO_FERIADO = 10;

/** Relatórios › Vendas: a conta oficial do dia de ontem, a mesma do Painel. */
async function dasVendas(c: ContextoDoQuadro): Promise<Parte> {
  const relatorios = c.achar(RelatoriosService);
  const quantas = async (de: string, ate: string) => Number((await relatorios.vendasOficiais(c.tenantId, de, ate, false, c.unidade)).resumo.vendas);
  const ontem = somarDias(c.hoje, -1);
  const n = await quantas(ontem, ontem);
  if (!n && !(await quantas(somarDias(c.hoje, -29), c.hoje))) return { falta: VAZIO };
  return { fatos: [n ? `${plural(n, 'pedido', 'pedidos')} ontem` : 'Nenhum pedido ontem'] };
}

/** O caixa que ficou aberto: a mesma régua do aviso do Mister, mais de 24 horas. */
async function doCaixa(c: ContextoDoQuadro): Promise<Parte> {
  const [r] = linhas(
    await c.db.execute(sql`
      select count(*)::int as n from caixa_sessao s
       where s.tenant_id = ${c.tenantId}::uuid and s.status = 'aberta' and s.aberta_em < now() - interval '24 hours' ${sqlUnidade('s.unidade_id', c.unidade)}`),
  );
  const n = Number(r?.n ?? 0);
  return { pede: se(n, `${plural(n, 'caixa aberto', 'caixas abertos')} há mais de 24 horas`) };
}

/** Horários: o feriado de até 10 dias sem resposta e o próximo dia especial, loja por loja. */
async function dosDiasEspeciais(c: ContextoDoQuadro): Promise<Parte> {
  const dias = c.achar(DiasEspeciaisService);
  const sem = new Map<string, string>();
  const proximos: { dia: string; nome: string }[] = [];
  for (const loja of c.lojas) {
    for (const f of (await dias.semResposta(c.tenantId, loja.id, DIAS_DO_FERIADO)).itens) sem.set(f.data, f.nome);
    for (const p of (await dias.listar(c.tenantId, loja.id, 'proximos')).itens) proximos.push({ dia: p.data, nome: p.nome });
  }
  // O dia que vale para a empresa inteira fica numa linha sem loja.
  for (const p of (await dias.listar(c.tenantId, null, 'proximos')).itens) proximos.push({ dia: p.data, nome: p.nome });
  const faltam = [...sem].sort(([a], [b]) => (a < b ? -1 : 1));
  return {
    pede: se(faltam.length, faltam.length === 1 ? `Falta dizer como a loja fica: ${nomeCurto(faltam[0][1], 40)}` : `Falta dizer como a loja fica em ${faltam.length} feriados`),
    datas: [...faltam.map(([dia, nome]) => naData(c, dia, nomeCurto(nome, 50))), ...proximos.map((p) => naData(c, p.dia, nomeCurto(p.nome, 50)))],
  };
}

export const VENDAS: LeitorDaArea = {
  area: 'Vendas e cardápio', href: TELA, vazio: VAZIO,
  fontes: [{ chave: 'relatorios_vendas', ler: dasVendas }, { chave: 'turnos', ler: doCaixa }, { chave: 'loja', ler: dosDiasEspeciais }],
};
