import { sql } from 'drizzle-orm';
import { cnpjLimpo, cnpjValido } from '../../common/cnpj';
import { FUSO_OPERACAO, dataNoFusoDaLoja, somarDias } from '../../common/data';
import { fusoValido, instanteDoRelogio } from '../../common/relogio-no-fuso';
import type { EmpresaDaSecullum } from './secullum-cliente';
import type { TipoDoRelogio } from './regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS LEITURAS DO BANCO QUE A ROTINA, A LIGAÇÃO E AS ROTAS DIVIDEM (ponto oficial, mig 588). Toda consulta leva a empresa.

export const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

export const fusoDe = (f: unknown): string => (fusoValido(f) ? f : FUSO_OPERACAO);

export interface LojaLigada {
  unidadeId: string;
  nome: string;
  fuso: string;
  empresaDocumento: string;
  empresaNome: string | null;
  tipoRelogio: TipoDoRelogio;
}

/** As lojas da empresa que usam o ponto oficial (as vivas), com o fuso e a empresa da Secullum. `soDaLoja` recorta uma. */
export async function lojasLigadas(exec: any, tenantId: string, soDaLoja?: string | null): Promise<LojaLigada[]> {
  const r = linhas(
    await exec.execute(sql`
      select l.unidade_id::text as "unidadeId", u.nome, u.timezone as fuso, l.empresa_documento as "empresaDocumento",
             l.empresa_nome as "empresaNome", l.tipo_relogio as "tipoRelogio"
        from secullum_loja l
        join unidade u on u.id = l.unidade_id and u.tenant_id = l.tenant_id and u.deleted_at is null
       where l.tenant_id = ${tenantId}::uuid and l.usa_ponto_oficial
         ${soDaLoja ? sql`and l.unidade_id = ${soDaLoja}::uuid` : sql``}
       order by u.nome, l.unidade_id`),
  );
  return r.map((x) => ({ ...x, fuso: fusoDe(x.fuso) }));
}

/** O fuso da 1ª loja ligada (o "hoje" da rotina da empresa), ou o da operação. */
export function fusoDaEmpresa(lojas: LojaLigada[]): string {
  return lojas[0]?.fuso ?? FUSO_OPERACAO;
}

export type OrigemDoCnpj = 'esocial' | 'fiscal_loja' | 'fiscal_empresa' | 'empresa';

export interface CnpjDaLoja {
  unidadeId: string;
  nome: string;
  cnpj: string | null;
  origem: OrigemDoCnpj | null;
}

/**
 * O CNPJ de cada loja viva, nesta ordem: o do estabelecimento do eSocial (mig 585), o da configuração fiscal DA LOJA, e — só
 * com uma loja na empresa — o da configuração fiscal sem loja e o do cadastro da empresa [confirmar com o dono a ordem: D-AG-84].
 * Só o CNPJ com os dígitos certos vale.
 */
export async function cnpjsDasLojas(exec: any, tenantId: string): Promise<CnpjDaLoja[]> {
  const lojas = linhas(
    await exec.execute(sql`
      select u.id::text as "unidadeId", u.nome,
             (select e.cnpj from esocial_estabelecimento e where e.tenant_id = u.tenant_id and e.unidade_id = u.id) as esocial,
             (select f.cnpj from fiscal_config f where f.tenant_id = u.tenant_id and f.unidade_id = u.id and f.cnpj is not null
               order by f.ativo desc, f.id limit 1) as "fiscalLoja"
        from unidade u
       where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null
       order by u.nome, u.id`),
  );
  let daEmpresa: { fiscal: string | null; cadastro: string | null } = { fiscal: null, cadastro: null };
  if (lojas.length === 1) {
    const [e] = linhas(
      await exec.execute(sql`
        select (select f.cnpj from fiscal_config f where f.tenant_id = ${tenantId}::uuid and f.unidade_id is null and f.cnpj is not null
                 order by f.ativo desc, f.id limit 1) as fiscal,
               (select cnpj from empresa where id = ${tenantId}::uuid) as cadastro`),
    );
    daEmpresa = { fiscal: e?.fiscal ?? null, cadastro: e?.cadastro ?? null };
  }
  const valido = (v: unknown) => (cnpjValido(v) ? cnpjLimpo(v) : null);
  return lojas.map((l) => {
    const opcoes: Array<[string | null, OrigemDoCnpj]> = [
      [valido(l.esocial), 'esocial'],
      [valido(l.fiscalLoja), 'fiscal_loja'],
      [valido(daEmpresa.fiscal), 'fiscal_empresa'],
      [valido(daEmpresa.cadastro), 'empresa'],
    ];
    const achado = opcoes.find(([c]) => !!c);
    return { unidadeId: l.unidadeId, nome: l.nome, cnpj: achado?.[0] ?? null, origem: achado?.[1] ?? null };
  });
}

/** A empresa da Secullum com o mesmo documento (a ativa primeiro). */
export function empresaDoCnpj(empresas: EmpresaDaSecullum[], cnpj: string | null): EmpresaDaSecullum | null {
  if (!cnpj) return null;
  return empresas.filter((e) => e.documento === cnpj).sort((a, b) => Number(a.desativada) - Number(b.desativada))[0] ?? null;
}

export interface TurnoEscalado {
  unidadeId: string;
  colaboradorId: string;
  data: string;
  inicio: string;
  fim: string;
}

/** Os turnos escalados (ativos, com pessoa) das lojas entre dois dias. */
export async function turnosEscalados(exec: any, tenantId: string, unidades: string[], de: string, ate: string): Promise<TurnoEscalado[]> {
  if (!unidades.length) return [];
  return linhas(
    await exec.execute(sql`
      select ea.unidade_id::text as "unidadeId", ea.colaborador_id::text as "colaboradorId", ea.data::text as data,
             to_char(coalesce(ea.hora_inicio_override, t.hora_inicio), 'HH24:MI') as inicio,
             to_char(coalesce(ea.hora_fim_override, t.hora_fim), 'HH24:MI') as fim
        from escala_alocacao ea
        join turno t on t.id = ea.turno_id and t.tenant_id = ea.tenant_id
       where ea.tenant_id = ${tenantId}::uuid and ea.unidade_id = any(${`{${unidades.join(',')}}`}::uuid[])
         and ea.deleted_at is null and ea.status = 'ativa' and ea.colaborador_id is not null
         and ea.data between ${de}::date and ${ate}::date
       order by ea.data, inicio, ea.colaborador_id`),
  );
}

/** O começo e o fim de um turno no fuso da loja (o fim antes do começo vira a noite: o dia seguinte). */
export function janelaDoTurno(t: { data: string; inicio: string; fim: string }, fuso: string): { inicio: Date; fim: Date } | null {
  const ini = instanteDoRelogio(`${t.data}T${t.inicio}`, fuso);
  const diaDoFim = t.fim <= t.inicio ? somarDias(t.data, 1) : t.data;
  const fim = instanteDoRelogio(`${diaDoFim}T${t.fim}`, fuso);
  return ini && fim ? { inicio: ini, fim } : null;
}

export const FOLGA_DA_LOJA_ABERTA_MS = 60 * 60_000;

/** A loja está "aberta" (PS-6): alguém escalado com o turno começando em até 1 hora ou terminado há menos de 1 hora. */
export function lojaAberta(turnos: TurnoEscalado[], fuso: string, agora: Date): boolean {
  return turnos.some((t) => {
    const j = janelaDoTurno(t, fuso);
    return !!j && agora.getTime() >= j.inicio.getTime() - FOLGA_DA_LOJA_ABERTA_MS && agora.getTime() <= j.fim.getTime() + FOLGA_DA_LOJA_ABERTA_MS;
  });
}

/** O dia de hoje e o de ontem no fuso da loja. */
export function hojeEOntem(fuso: string, agora = new Date()): { hoje: string; ontem: string } {
  const hoje = dataNoFusoDaLoja(agora, fuso);
  return { hoje, ontem: somarDias(hoje, -1) };
}

/** As pessoas da Secullum ligadas aos colaboradores da empresa pelo CPF (a ativa primeiro, depois a admissão mais nova). */
export async function pessoasComColaborador(exec: any, tenantId: string, bancoId: number): Promise<any[]> {
  return linhas(
    await exec.execute(sql`
      select p.funcionario_id::text as "funcionarioId", p.nome, p.cpf, p.tem_pis as "temPis", p.empresa_documento as "empresaDocumento",
             p.admissao::text as admissao, p.demissao::text as demissao,
             c.id::text as "colaboradorId", c.nome as "colaboradorNome", c.unidade_id::text as "colaboradorLoja"
        from secullum_pessoa p
        left join colaborador_dados_pessoais dp on dp.tenant_id = p.tenant_id and dp.cpf = p.cpf
        left join colaborador c on c.id = dp.colaborador_id and c.tenant_id = p.tenant_id and c.deleted_at is null
       where p.tenant_id = ${tenantId}::uuid and p.banco_id = ${bancoId}::bigint
       order by p.nome, p.funcionario_id`),
  );
}
