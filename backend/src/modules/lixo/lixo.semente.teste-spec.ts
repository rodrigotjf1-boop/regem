// SÓ PARA AS SPECS do lixo com Postgres (o jest só roda `.spec.ts`). A bancada é a do quanto preparar; as tabelas da 673 são da nuvem e da loja, e já
// estão no banco do teste. Tudo inventado, em empresas que só o teste usa.
import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { AuthUser } from '../../auth/auth-user';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { AlertaKdsService } from '../kds/alerta-kds.service';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { abrirABancada as abrirADoPreparo, as, inserir, inserirVarias, servicosDo as servicosDoPreparo, type Bancada, type Casa } from '../quanto-preparar/preparo.semente.teste-spec';
import { DoacaoService } from '../sobra-do-dia/doacao.service';
import { SobraDoDiaController } from '../sobra-do-dia/sobra-do-dia.controller';
import { SobraDoDiaService } from '../sobra-do-dia/sobra-do-dia.service';
import { ANOTADAS, COISAS, HOJE, MUDANCA, type Coisa } from './desenho-do-lixo.teste-spec';
import { LixoAcoesService } from './lixo-acoes.service';
import { LixoAjustesService } from './lixo-ajustes.service';
import { LixoVencendoService } from './lixo-vencendo.service';
import { LixoController } from './lixo.controller';
import { LixoService } from './lixo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export { AGORA, as, inserir, inserirVarias, pelaPorta, recusado, recusaPelaPorta, URL_PG } from '../quanto-preparar/preparo.semente.teste-spec';
export type { Bancada, Casa } from '../quanto-preparar/preparo.semente.teste-spec';

const DO_LIXO = ['lixo_resposta', 'lixo_mudanca', 'lote_primeiro', 'lixo_ajuste', 'doacao_alimento', 'alerta_kds', 'desperdicio'];

export async function abrirABancada(nome: string, o: Parameters<typeof abrirADoPreparo>[1] = {}): Promise<Bancada> {
  const b = await abrirADoPreparo(nome, o);
  const empresas: string[] = [];
  return {
    ...b,
    novaEmpresa: async (lojas) => {
      const casa = await b.novaEmpresa(lojas);
      empresas.push(casa.t);
      return casa;
    },
    fechar: async () => {
      for (const tabela of DO_LIXO) await b.q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await b.fechar();
    },
  };
}

/** Os serviços montados como os módulos os montam. `recados`: o que foi às telas da cozinha. */
export function servicosDo(b: Pick<Bancada, 'db' | 'auditoria'>) {
  const preparo = servicosDoPreparo(b);
  const eventos = new EventEmitter2();
  const recados: any[] = [];
  eventos.on('kds.alerta.mostrar', (x) => recados.push(x));
  const baixas: any[] = [];
  eventos.on('estoque.baixado', (x) => baixas.push(x));
  const desperdicio = new DesperdicioService(b.db, eventos);
  const avisos = new AlertaKdsService(b.db, eventos);
  const [sobra, doacao] = [new SobraDoDiaService(b.db, desperdicio), new DoacaoService(b.db, b.auditoria, eventos)];
  const lixo = new LixoService(b.db);
  const [vencendo, acoes, ajustes] = [new LixoVencendoService(b.db, preparo.contas), new LixoAcoesService(b.db, lixo, avisos, b.auditoria), new LixoAjustesService(b.db, b.auditoria)];
  return {
    preparo, desperdicio, avisos, sobra, doacao, lixo, vencendo, acoes, ajustes, recados, baixas,
    portaDaSobra: new SobraDoDiaController(sobra, doacao), porta: new LixoController(lixo, vencendo, acoes, ajustes),
  };
}

export type NovaAnotacao = { item?: string | null; quanto: number | null; motivo?: string; origem?: string | null; custo?: number | null; unidade?: string; em?: string; por?: string | null; descricao?: string };
/** O que alguém anotou em Estoque › Desperdício. `em`: a hora do registro, no relógio da loja. */
export const anotar = (b: Pick<Bancada, 'q'>, casa: Pick<Casa, 't'>, loja: string | null, dia: string, a: NovaAnotacao): Promise<string> =>
  inserir(b.q, 'desperdicio', {
    tenant_id: casa.t, unidade_id: loja, item_id: a.item ?? null, descricao: a.descricao ?? 'perda do teste', quantidade: a.quanto, custo_unitario: a.custo === undefined ? 1 : a.custo,
    unidade_medida: a.unidade ?? null, motivo: a.motivo ?? 'Validade', origem: a.origem ?? null, data: dia, created_at: as(dia, a.em ?? '22:00').toISOString(), registrado_por_id: a.por ?? null,
  });
/** Um lote no estoque, com a entrada dele. */
export async function lote(b: Pick<Bancada, 'q'>, casa: Pick<Casa, 't'>, loja: string | null, item: string, quantidade: number, validade: string | null, { codigo = null as string | null, entrada = '2027-06-01' } = {}): Promise<string> {
  const id = await inserir(b.q, 'lote', { tenant_id: casa.t, unidade_id: loja, item_id: item, quantidade, validade, codigo, entrada, custo_unitario: 1 });
  await inserir(b.q, 'movimento_estoque', { tenant_id: casa.t, unidade_id: loja, item_id: item, tipo: 'entrada', quantidade, motivo: 'compra', data: entrada, created_at: as(entrada, '10:00').toISOString() });
  return id;
}
/** O que uma ordem de produção deu de pronto: a entrada no estoque, sem os ingredientes. */
export const produzido = (b: Pick<Bancada, 'q'>, casa: Pick<Casa, 't'>, loja: string, item: string, dia: string, quantidade: number, hora = '15:00'): Promise<string> =>
  inserir(b.q, 'movimento_estoque', {
    tenant_id: casa.t, unidade_id: loja, item_id: item, tipo: 'entrada', quantidade, motivo: 'producao', ref_tipo: 'producao', ref_id: randomUUID(), data: dia, created_at: as(dia, hora).toISOString(),
  });
/** As duas lojas do protótipo, com as 21 anotações de lá e a mudança do brownie. Quem anotou tem nome, para se provar que ele não sai daqui. */
export async function semearOLixo(b: Pick<Bancada, 'q' | 'novaEmpresa'>) {
  const casa = await b.novaEmpresa(['Loja Centro', 'Loja Norte']);
  const { t } = casa;
  const [um, dois] = casa.lojas;
  const dono: AuthUser = await casa.pessoa('Dono', 'presidente');
  const gerente: AuthUser = await casa.pessoa('Gerente da Um', 'gerente', { unidade: um });
  const cozinheiro: AuthUser = await casa.pessoa('Zuleide da Cozinha', 'execucao', { unidade: um });
  const de = {} as Record<Coisa, string>;
  for (const [k, c] of Object.entries(COISAS) as [Coisa, (typeof COISAS)[Coisa]][])
    de[k] = ['alface', 'tomate', 'pao'].includes(k)
      ? await inserir(b.q, 'item_estoque', { tenant_id: t, nome: c.nome, unidade_medida: c.unidade, custo_medio: c.custo / 100 })
      : (await casa.preparado(c.nome, { unidade: c.unidade, rende: c.unidade === 'kg' ? 0.5 : 1, custo: c.custo / 100 })).item;
  const loja = { c: um, n: dois };
  for (const [dia, lj, k, quanto, motivo] of ANOTADAS)
    await anotar(b, casa, loja[lj], dia, {
      item: de[k], quanto, custo: COISAS[k].custo / 100, unidade: COISAS[k].unidade, por: cozinheiro.colaboradorId, descricao: 'foi a Zuleide',
      ...(motivo === 'Sobra do dia' ? { motivo: 'Outro', origem: 'sobra_do_dia' } : { motivo }),
    });
  for (const l of casa.lojas) await casa.pedidos(l, Object.fromEntries(Array.from({ length: 60 }, (_, k) => [somarDias(HOJE, -(k + 1)), 4])));
  const mudanca = await inserir(b.q, 'lixo_mudanca', {
    tenant_id: t, unidade_id: um, item_id: de.brownie, tipo: 'teste', situacao: 'teste', menos: MUDANCA.menos, fazia: MUDANCA.fazia, dia_semana: MUDANCA.diaSemana, desde: MUDANCA.desde, ate: MUDANCA.ate,
  });
  return { casa, t, um, dois, dono, gerente, cozinheiro, de, loja, mudanca };
}
export const saldo = async (b: Pick<Bancada, 'q'>, t: string, item: string): Promise<number> =>
  (await b.q("select coalesce(sum(case tipo when 'saida' then -quantidade else quantidade end), 0)::float8 as s from movimento_estoque where tenant_id = $1 and item_id = $2", [t, item]))[0].s;
