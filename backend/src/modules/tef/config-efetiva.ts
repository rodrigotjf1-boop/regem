import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type ConfigTefEfetiva = { ativo: boolean; provedor: string; terminalId: string | null; origem: 'loja' | 'rede' | 'padrao' };

/**
 * A configuração do TEF que VALE para uma loja (FIN-R5-02, auditoria do Financeiro, rodada 5 — V59): a da loja; sem a da loja, a
 * da rede (a linha sem loja); sem nenhuma, o padrão (desligado, provedor `mock`). Campo a campo: o terminal que a loja não tem vem da
 * rede; o PROVEDOR é da distribuição (a tela não o grava — FIN-R2-30), então o `mock` da linha da loja (o padrão da coluna, quando a
 * tela criou a linha só para ligar o TEF) não esconde o provedor de verdade da rede. Antes, o PDV lia SEMPRE a da rede — com a rede
 * desligada e a filial ligada, o débito passava sem maquininha — e a cobrança de uma filial sem linha própria nascia `mock` mesmo
 * com o SiTef na rede.
 * `exec` = o banco ou a transação em curso.
 */
export async function configTefEfetiva(exec: any, tenantId: string, unidadeId: string | null | undefined): Promise<ConfigTefEfetiva> {
  const r: any = await exec.execute(sql`
    select unidade_id, ativo, provedor, terminal_id from tef_config
     where tenant_id = ${tenantId} and (unidade_id is null ${unidadeId ? sql`or unidade_id = ${unidadeId}` : sql``})`);
  const linhas: any[] = r.rows ?? r;
  const daLoja = unidadeId ? linhas.find((l) => l.unidade_id === unidadeId) : undefined;
  const daRede = linhas.find((l) => l.unidade_id == null);
  return {
    ativo: !!(daLoja ?? daRede)?.ativo,
    provedor: (daLoja?.provedor && daLoja.provedor !== 'mock' ? daLoja.provedor : daRede?.provedor) || 'mock',
    terminalId: daLoja?.terminal_id || daRede?.terminal_id || null,
    origem: daLoja ? 'loja' : daRede ? 'rede' : 'padrao',
  };
}
