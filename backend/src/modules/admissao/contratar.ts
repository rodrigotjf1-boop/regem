import { BadRequestException, ConflictException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { hojeISO } from '../../common/data';
import { FUSO_SQL } from '../../common/fuso-sql';
import { sqlUnidade } from '../../common/filtro-unidade';
import { maiorPisoNaData } from '../../common/piso-na-data';
import { divisorDaHora } from '../../common/regras-escala';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { fraseDosAtrasados, servidoresAtrasados } from '../../common/servidores-da-empresa';
import { sqlChaveTelefone, chaveTelefone } from '../../common/telefone-chave';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ColaboradorService } from '../colaborador/colaborador.service';
import { VERSAO_MINIMA_INTERMITENTE } from '../colaborador/vinculo';
import { salarioMinimoNaData } from '../../common/salario-minimo';
import { reais } from '../vaga-clt/conferencia-da-vaga';
import { entraNaNoite, travadoPelaIdade } from '../vagas/decisao/decisao';
import { contratadoDaFicha, paginaDaLinha } from '../vagas/vagas';
import { recalcularAdmissao, registrarEventoDaAdmissao, type VinculoDaAdmissao } from './comum/itens-da-admissao';
import type { DepsDoEnvio } from './comum/mensagem-ao-trabalhador';
import {
  hashDoCodigo,
  linkDaAdmissao,
  mandarLinkDaAdmissao,
  nomeDaLoja,
  nomeDoVinculo,
  novoCodigo,
  partesDoLink,
  VALIDADE_DO_LINK_DIAS,
} from './link-da-admissao';
import { primeiroNome } from './mascaras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O "CONTRATAR" COM O VÍNCULO E A PRÉVIA (frente 2 da contratação, fase 3; protótipo, aba Admissão, linhas 2228–2272). Com o
// módulo "Contratação" ligado na loja da ficha, o "Contratar" da ficha do candidato escolhe o vínculo (intermitente, CLT 12x36
// ou CLT 5x2), confere as regras (a hora da noite, o piso, os colegas, o acordo da 12x36, a vaga CLT, a CI-2, o servidor da
// loja) e, numa transação só, cria o colaborador, a admissão com o link seguro e o histórico; depois do commit, manda o link
// ao WhatsApp da pessoa. A prévia (`POST /admissoes/previa`) é a MESMA conta, sem gravar (V74): a tela mostra o ✓/✕ e o
// servidor confere de novo no "Contratar".

/** O módulo da frente 2 (Configurações › Módulos › "Contratação", nasce desligado — `modulo.service.ts`). */
export const MODULO_CONTRATACAO = 'contratacao';

export const VINCULOS: readonly VinculoDaAdmissao[] = ['intermitente', 'clt_12x36', 'clt_5x2'];
/** O teto do valor da hora (R$ 10.000,00) — só para recusar o número digitado errado. */
const HORA_MAXIMA_CENTAVOS = 1_000_000;

export interface PedidoDoContratar {
  vinculo: VinculoDaAdmissao;
  horaDiaCentavos: number | null;
  horaNoiteCentavos: number | null;
}

export interface ItemDaPrevia {
  codigo: string;
  ok: boolean;
  titulo: string;
  detalhe: string;
}

export interface DepsDoContratar {
  db: any;
  auditoria: AuditoriaService;
  colaboradores: ColaboradorService;
  /** O envio ao WhatsApp da loja (a API oficial e a conexão por QR Code). Sem ele, o link sai só pelo `wa.me`. */
  envio: Omit<DepsDoEnvio, 'db'> | null;
  log?: Logger;
}

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const centavosDoBanco = (v: unknown): number | null => (v === null || v === undefined ? null : Math.round(Number(v) * 100));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Só o presidente, ou o gerente com a permissão "Admissões" (a supervisão nunca — a matriz da frente 2). */
export function exigirQuemAdmite(user: AuthUser): void {
  if (user.categoria === 'presidente') return;
  if (user.categoria === 'gerente' && podeAcessar(user.permissoes, 'admissoes')) return;
  throw new ForbiddenException(
    'Contratar pela admissão é do presidente ou do gerente com a permissão "Admissões". Quem muda o perfil é o presidente.',
  );
}

/** A hora de noite mínima: a de dia com 20% a mais, arredondada PARA CIMA ao centavo (CLT, art. 73). */
export function horaNoiteMinima(horaDiaCentavos: number): number {
  return Math.ceil((horaDiaCentavos * 120) / 100);
}

/** A hora pelo salário do mês (o mesmo arredondamento da vaga CLT: o centavo mais próximo). */
export function horaDoSalario(salarioMesCentavos: number, divisor: number): number {
  return Math.round(salarioMesCentavos / divisor);
}

function horaDoPedido(v: unknown, campo: string): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0 || v > HORA_MAXIMA_CENTAVOS)
    throw new BadRequestException({ message: 'O valor da hora vai em centavos, um número inteiro maior que zero.', campo });
  return v;
}

/**
 * O corpo do "Contratar" e da prévia (V158): só `vinculo` e as horas (e o `candidatoId` na prévia). No intermitente as duas
 * horas são obrigatórias; na CLT elas não vão (o salário vem da vaga).
 */
export function pedidoDoContratar(
  dto: unknown,
  { comCandidato = false, horasOpcionais = false } = {},
): PedidoDoContratar & { candidatoId?: string } {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Escolha o vínculo: intermitente, CLT 12x36 ou CLT 5x2.');
  const d = dto as Record<string, unknown>;
  const aceitos = ['vinculo', 'horaDiaCentavos', 'horaNoiteCentavos', ...(comCandidato ? ['candidatoId'] : [])];
  const fora = Object.keys(d).filter((k) => !aceitos.includes(k));
  if (fora.length) throw new BadRequestException({ message: `Campo que a tela não manda: "${fora[0]}".`, campo: fora[0] });
  if (!VINCULOS.includes(d.vinculo as VinculoDaAdmissao))
    throw new BadRequestException({ message: 'Escolha o vínculo: intermitente, CLT 12x36 ou CLT 5x2.', campo: 'vinculo' });
  const vinculo = d.vinculo as VinculoDaAdmissao;
  const horaDiaCentavos = horaDoPedido(d.horaDiaCentavos, 'horaDiaCentavos');
  const horaNoiteCentavos = horaDoPedido(d.horaNoiteCentavos, 'horaNoiteCentavos');
  if (vinculo === 'intermitente' && !horasOpcionais) {
    if (horaDiaCentavos === null) throw new BadRequestException({ message: 'Informe o valor da hora de dia.', campo: 'horaDiaCentavos' });
    if (horaNoiteCentavos === null) throw new BadRequestException({ message: 'Informe o valor da hora de noite.', campo: 'horaNoiteCentavos' });
  } else if (vinculo !== 'intermitente' && (horaDiaCentavos !== null || horaNoiteCentavos !== null)) {
    throw new BadRequestException({ message: 'Na CLT o salário vem da vaga: o valor da hora não vai.', campo: 'horaDiaCentavos' });
  }
  const out: PedidoDoContratar & { candidatoId?: string } = { vinculo, horaDiaCentavos, horaNoiteCentavos };
  if (comCandidato) {
    if (typeof d.candidatoId !== 'string' || !UUID.test(d.candidatoId))
      throw new BadRequestException({ message: 'Ficha não encontrada.', campo: 'candidatoId' });
    out.candidatoId = d.candidatoId;
  }
  return out;
}

/** A ficha do candidato da loja do cabeçalho (V48 — `sqlUnidade`), com a trava quando quem chama vai gravar. */
export async function lerFicha(conn: any, tenantId: string, unidade: string | null, id: string, travar = false): Promise<any> {
  if (!UUID.test(String(id))) throw new NotFoundException('Ficha não encontrada.');
  const [c] = linhas(
    await conn.execute(sql`
      select c.* from candidato c
       where c.id = ${id}::uuid and c.tenant_id = ${tenantId}::uuid ${sqlUnidade('c.unidade_id', unidade)}
      ${travar ? sql`for update` : sql``}`),
  );
  if (!c) throw new NotFoundException('Ficha não encontrada.');
  return c;
}

/** O que a conferência lê do banco: a função, o piso, os colegas, a vaga CLT e o acordo da 12x36. */
export interface ContextoDoContratar {
  hoje: string;
  divisor: number;
  funcaoId: string | null;
  funcaoNome: string;
  piso: { centavos: number; fonte: string | null } | null;
  colega: { nome: string; funcao: string; horaCentavos: number } | null;
  vaga: {
    id: string;
    escala: '5x2' | '12x36';
    salarioMesCentavos: number;
    entrada: string;
    saida: string;
    funcaoId: string | null;
    funcaoNome: string;
    conferencia: Array<{ codigo: string; ok?: boolean; tipo?: string; titulo: string; detalhe: string }>;
  } | null;
  acordo: { tipo: string; enviadoEm: string } | null;
  clt: boolean;
  atrasados: Awaited<ReturnType<typeof servidoresAtrasados>>;
  idadeTrava: boolean;
  vagaPede18: boolean;
  jornada: ReturnType<typeof contratadoDaFicha>;
}

const ESCALA_DO_VINCULO: Record<VinculoDaAdmissao, '5x2' | '12x36' | null> = { intermitente: null, clt_12x36: '12x36', clt_5x2: '5x2' };

/** Lê o contexto da conferência pela conexão de quem chama (o `tx` no "Contratar" — V136). */
export async function contextoDoContratar(conn: any, c: any, vinculo: VinculoDaAdmissao): Promise<ContextoDoContratar> {
  const tenantId = String(c.tenant_id);
  const unidadeId: string | null = c.unidade_id ?? null;
  const hoje = hojeISO();
  const divisor = divisorDaHora(hoje);
  const escala = ESCALA_DO_VINCULO[vinculo];
  const [pagina] = linhas(await conn.execute(sql`select * from vaga_pagina where tenant_id = ${tenantId}::uuid and unidade_id = ${unidadeId}::uuid`));
  const funcoesDaLoja = linhas(
    await conn.execute(sql`select id::text as id, nome from funcao where tenant_id = ${tenantId}::uuid and deleted_at is null`),
  );
  const pag = paginaDaLinha(pagina);
  const jornada = contratadoDaFicha(c, pag.funcoes, funcoesDaLoja, vinculo);

  // A vaga CLT da decisão: aberta, da MESMA loja e da escala pedida (a junção confere a empresa — V130).
  let vaga: ContextoDoContratar['vaga'] = null;
  if (escala && c.vaga_id) {
    const [v] = linhas(
      await conn.execute(sql`
        select v.id, v.escala, v.salario_mes, to_char(v.entrada, 'HH24:MI') as entrada, to_char(v.saida, 'HH24:MI') as saida,
               v.funcao_id, v.funcao_nome, v.conferencia
          from vaga v
         where v.id = ${c.vaga_id}::uuid and v.tenant_id = ${tenantId}::uuid and v.unidade_id = ${unidadeId}::uuid
           and v.situacao = 'aberta' and v.escala = ${escala}`),
    );
    if (v)
      vaga = {
        id: String(v.id),
        escala: v.escala,
        salarioMesCentavos: centavosDoBanco(v.salario_mes) ?? 0,
        entrada: v.entrada,
        saida: v.saida,
        funcaoId: v.funcao_id ?? null,
        funcaoNome: String(v.funcao_nome ?? ''),
        conferencia: Array.isArray(v.conferencia) ? v.conferencia : [],
      };
  }

  const funcaoId = vaga?.funcaoId ?? jornada.funcaoId;
  const funcaoNome =
    (vaga?.funcaoNome ||
      funcoesDaLoja.find((f) => f.id === funcaoId)?.nome ||
      jornada.funcaoDaFicha ||
      'Colaborador').slice(0, 120);

  // O MAIOR piso vigente da função (da loja ou da empresa toda — V4), com a fonte dele: a mesma leitura da convocação
  // (`common/piso-na-data.ts`), na data de hoje.
  const piso: ContextoDoContratar['piso'] = await maiorPisoNaData(conn, tenantId, unidadeId, funcaoId ?? null, hoje);

  // A maior hora das admissões vivas da mesma função e loja (quem foi admitido pelo Regem) — uma leitura só.
  let colega: ContextoDoContratar['colega'] = null;
  if (funcaoId) {
    const cs = linhas(
      await conn.execute(sql`
        select col.nome, a.funcao_nome, a.vinculo, a.hora_dia_centavos, a.salario_mes_centavos
          from admissao a
          join colaborador col on col.id = a.colaborador_id and col.tenant_id = a.tenant_id
         where a.tenant_id = ${tenantId}::uuid and a.funcao_id = ${funcaoId}::uuid
           and a.unidade_id is not distinct from ${unidadeId}::uuid and a.situacao <> 'encerrada'`),
    );
    for (const x of cs) {
      const hora = x.vinculo === 'intermitente' ? Number(x.hora_dia_centavos) : horaDoSalario(Number(x.salario_mes_centavos), divisor);
      if (Number.isFinite(hora) && (!colega || hora > colega.horaCentavos))
        colega = { nome: String(x.nome ?? '').trim(), funcao: String(x.funcao_nome ?? ''), horaCentavos: hora };
    }
  }

  let acordo: ContextoDoContratar['acordo'] = null;
  if (escala === '12x36') {
    const [a] = linhas(
      await conn.execute(sql`
        select tipo, to_char(enviado_em at time zone ${FUSO_SQL}, 'DD/MM/YYYY') as enviado_em
          from acordo_coletivo
         where tenant_id = ${tenantId}::uuid and (unidade_id = ${unidadeId}::uuid or unidade_id is null) and excluido_em is null
           and permite_12x36 and vigencia_inicio <= ${hoje}::date and (vigencia_fim is null or vigencia_fim >= ${hoje}::date)
         order by (unidade_id is not null) desc, enviado_em desc, id
         limit 1`),
    );
    if (a) acordo = { tipo: String(a.tipo), enviadoEm: String(a.enviado_em) };
  }

  const atrasados = vinculo === 'intermitente' ? await servidoresAtrasados(conn, tenantId, VERSAO_MINIMA_INTERMITENTE) : [];
  // A trava dos 18 anos (a regra da frente 1): a vaga pede 18 quando o turno que a pessoa quer toca a noite, a página pede
  // 18 ou a vaga CLT entra na noite. `idadeTrava` = a ficha diz menor E a vaga pede.
  const vagaNaNoite = vaga ? entraNaNoite(vaga.entrada, vaga.saida) : false;
  const vagaPede18 = travadoPelaIdade({ maiorDe18: false, turno: c.turno, idadeMinima: pag.idadeMinima, vagaNaNoite });
  const idadeTrava = travadoPelaIdade({ maiorDe18: c.maior_de_18, turno: c.turno, idadeMinima: pag.idadeMinima, vagaNaNoite });
  return { hoje, divisor, funcaoId, funcaoNome, piso, colega, vaga, acordo, clt: !!escala, atrasados, idadeTrava, vagaPede18, jornada };
}

/** A CI-2: o telefone da ficha é de um colaborador ATIVO da empresa com vínculo CLT (não excluído, não bloqueado, não desligado). */
export async function jaEhClt(conn: any, tenantId: string, telefone: string | null): Promise<boolean> {
  const chave = chaveTelefone(telefone ?? '');
  if (!chave) return false;
  const [x] = linhas(
    await conn.execute(sql`
      select 1 as sim from colaborador c
       where c.tenant_id = ${tenantId}::uuid and c.vinculo = 'clt' and c.deleted_at is null
         and coalesce(c.status, 'ativo') = 'ativo' and c.desligado_em is null
         and ${sqlChaveTelefone(sql`c.telefone`)} = ${chave}
       limit 1`),
  );
  return !!x;
}

export const MSG_CI2 = 'Quem já é CLT na empresa não vira intermitente.';

/**
 * A CONFERÊNCIA (pura): os itens com ✓/✕ que a prévia mostra e o "Contratar" exige todos ✓. Os textos são os do protótipo.
 * `jaClt` = a CI-2 lida do banco.
 */
export function itensDaPrevia(ctx: ContextoDoContratar, p: PedidoDoContratar, jaClt: boolean): ItemDaPrevia[] {
  const itens: ItemDaPrevia[] = [];
  const funcao = ctx.funcaoNome.toLocaleLowerCase('pt-BR');
  if (p.vinculo === 'intermitente') {
    if (jaClt) itens.push({ codigo: 'ci2', ok: false, titulo: 'Já é CLT na empresa', detalhe: `${MSG_CI2} Mudar o contrato pede o acordo do empregado e não pode prejudicar ele (CLT, art. 468).` });
    if (ctx.atrasados.length)
      itens.push({
        codigo: 'servidor',
        ok: false,
        titulo: 'O servidor da loja precisa ser atualizado',
        detalhe: `O vínculo intermitente precisa do servidor da loja atualizado: ${fraseDosAtrasados(ctx.atrasados, VERSAO_MINIMA_INTERMITENTE)}.`,
      });
    const dia = p.horaDiaCentavos ?? 0;
    const noite = p.horaNoiteCentavos ?? 0;
    const minimaNoite = horaNoiteMinima(dia);
    // Na prévia as horas podem faltar (a tela pergunta antes de digitar): sem as duas, o item fica ✕ — "0 ≥ 0" não é conferência.
    const semHoras = p.horaDiaCentavos === null || p.horaNoiteCentavos === null;
    itens.push(
      semHoras
        ? { codigo: 'hora_noite', ok: false, titulo: 'Falta o valor da hora', detalhe: 'Informe a hora de dia e a de noite: a de noite é pelo menos a de dia com 20% a mais (CLT, art. 73).' }
        : noite >= minimaNoite
          ? { codigo: 'hora_noite', ok: true, titulo: 'Hora de noite com 20% a mais', detalhe: `${reais(noite)} a hora de noite; o mínimo é ${reais(minimaNoite)}, a de dia com 20% a mais (CLT, art. 73).` }
          : { codigo: 'hora_noite', ok: false, titulo: 'A hora de noite está baixa', detalhe: `A hora de noite precisa ser pelo menos ${reais(minimaNoite)}: a de dia com 20% a mais (CLT, art. 73).` },
    );
    // O maior dos dois: o piso do ano anterior pode ficar abaixo do mínimo de janeiro, e a hora nunca fica abaixo do mínimo.
    const minimo = salarioMinimoNaData(ctx.hoje).centavos;
    const pisoVale = ctx.piso && ctx.piso.centavos >= minimo ? ctx.piso : null;
    const base = pisoVale?.centavos ?? minimo;
    const pisoHora = horaDoSalario(base, ctx.divisor);
    const fonte = pisoVale
      ? `o piso ${pisoVale.fonte ? pisoVale.fonte : `cadastrado para ${funcao}`}, ${reais(base)} por mês`
      : ctx.piso
        ? `o salário mínimo, ${reais(base)} por mês (o piso cadastrado, ${reais(ctx.piso.centavos)}, ficou abaixo dele)`
        : `o salário mínimo, ${reais(base)} por mês (nenhum piso cadastrado para a função: vale o maior da convenção da loja)`;
    itens.push(
      dia >= pisoHora
        ? { codigo: 'piso', ok: true, titulo: 'Acima do piso da função', detalhe: `${reais(pisoHora)} a hora: ${fonte}, dividido por ${ctx.divisor}.` }
        : { codigo: 'piso', ok: false, titulo: 'Abaixo do piso da função', detalhe: `A hora de dia precisa ser pelo menos ${reais(pisoHora)}: ${fonte}, dividido por ${ctx.divisor}.` },
    );
    if (!ctx.colega)
      itens.push({
        codigo: 'colegas',
        ok: true,
        titulo: 'Não fica abaixo dos colegas da mesma função',
        detalhe: ctx.funcaoId
          ? 'Ninguém da mesma função foi admitido pelo Regem nesta loja ainda.'
          : 'A função da ficha não casa com uma função do cadastro: a conferência com os colegas fica sem comparação.',
      });
    else {
      const det = `${ctx.colega.nome}, ${ctx.colega.funcao.toLocaleLowerCase('pt-BR')}: ${reais(ctx.colega.horaCentavos)} a hora.`;
      itens.push(
        dia >= ctx.colega.horaCentavos
          ? { codigo: 'colegas', ok: true, titulo: 'Não fica abaixo dos colegas da mesma função', detalhe: det }
          : { codigo: 'colegas', ok: false, titulo: 'Abaixo dos colegas da mesma função', detalhe: `${det} A hora do intermitente não pode ser menor que a de quem faz a mesma função (CLT, art. 452-A).` },
      );
    }
  } else {
    const escala = ESCALA_DO_VINCULO[p.vinculo]!;
    itens.push(
      ctx.vaga
        ? {
            codigo: 'vaga',
            ok: true,
            titulo: 'Vaga CLT aberta',
            detalhe: `${ctx.vaga.funcaoNome}, ${escala}, ${reais(ctx.vaga.salarioMesCentavos)} por mês, das ${ctx.vaga.entrada} às ${ctx.vaga.saida}.`,
          }
        : {
            codigo: 'vaga',
            ok: false,
            titulo: 'Nenhuma vaga CLT aberta',
            detalhe: `Nenhuma vaga CLT aberta nesta loja na ${escala} para esta ficha: abra a vaga pela Escala (aba Vaga CLT) e decida a ficha por ela.`,
          },
    );
    // A vaga aberta em dezembro e contratada em janeiro: o salário dela foi conferido com o mínimo do ano anterior.
    const minimo = salarioMinimoNaData(ctx.hoje).centavos;
    if (ctx.vaga && ctx.vaga.salarioMesCentavos < minimo)
      itens.push({
        codigo: 'salario_minimo',
        ok: false,
        titulo: 'O salário da vaga está abaixo do salário mínimo',
        detalhe: `${reais(ctx.vaga.salarioMesCentavos)} por mês, e o salário mínimo é ${reais(minimo)}. Abra a vaga de novo pela Escala com o salário corrigido.`,
      });
    if (escala === '12x36')
      itens.push(
        ctx.acordo
          ? { codigo: 'acordo', ok: true, titulo: 'Convenção ou acordo que prevê a 12x36', detalhe: `Enviado em ${ctx.acordo.enviadoEm}.` }
          : {
              codigo: 'acordo',
              ok: false,
              titulo: 'A 12x36 pede convenção ou acordo coletivo',
              detalhe:
                'Sem uma convenção ou um acordo coletivo que preveja a 12x36, o Regem não deixa contratar nela. Qual convenção vale para a loja fica a confirmar com a contabilidade.',
            },
      );
    else
      for (const x of ctx.vaga?.conferencia ?? [])
        if (x.codigo === 'turno_8h' || x.codigo === 'domingo')
          itens.push({ codigo: x.codigo, ok: x.ok !== false && x.tipo !== 'erro', titulo: String(x.titulo ?? ''), detalhe: String(x.detalhe ?? '') });
  }
  if (ctx.idadeTrava)
    itens.push({
      codigo: 'idade',
      ok: false,
      titulo: 'A vaga pede 18 anos ou mais',
      detalhe: 'A ficha diz menos de 18 anos e o turno passa das 22h ou a vaga pede 18 anos: a lei proíbe trabalho noturno antes dos 18 (CF, art. 7º, XXXIII).',
    });
  return itens;
}

/** O vínculo que a decisão já marcou (a tela vem com ele escolhido). */
export function vinculoSugerido(decisao: unknown): VinculoDaAdmissao {
  return VINCULOS.includes(decisao as VinculoDaAdmissao) ? (decisao as VinculoDaAdmissao) : 'intermitente';
}

/** `POST /admissoes/previa` — a conta sem gravar. */
export async function previaDaAdmissao(deps: Pick<DepsDoContratar, 'db'>, user: AuthUser, unidade: string | null, dto: unknown) {
  exigirQuemAdmite(user);
  // Na prévia as horas podem faltar (a tela pergunta antes de a pessoa digitar): os itens saem com o mínimo que vale.
  const p = pedidoDoContratar(dto, { comCandidato: true, horasOpcionais: true });
  const c = await lerFicha(deps.db, user.tenantId, unidade, p.candidatoId!);
  const ctx = await contextoDoContratar(deps.db, c, p.vinculo);
  const jaClt = p.vinculo === 'intermitente' ? await jaEhClt(deps.db, user.tenantId, c.telefone) : false;
  return {
    candidato: { nome: String(c.nome ?? ''), funcao: ctx.funcaoNome, decisao: c.decisao ?? null },
    vinculoSugerido: vinculoSugerido(c.decisao),
    itens: itensDaPrevia(ctx, p, jaClt),
    horaNoiteMinimaCentavos: p.horaDiaCentavos ? horaNoiteMinima(p.horaDiaCentavos) : null,
    ...(ctx.vaga
      ? { vaga: { id: ctx.vaga.id, escala: ctx.vaga.escala, salarioMesCentavos: ctx.vaga.salarioMesCentavos, entrada: ctx.vaga.entrada, saida: ctx.vaga.saida } }
      : {}),
  };
}

/** O texto do histórico do "Contratar": "Fulana contratou: intermitente, R$ 50,00 a hora" / "CLT 5x2, R$ 2.100,00 por mês". */
export function textoDoContratado(quem: string, vinculo: VinculoDaAdmissao, horaDia: number | null, salarioMes: number | null): string {
  const valor = vinculo === 'intermitente' ? `${reais(horaDia ?? 0)} a hora` : `${reais(salarioMes ?? 0)} por mês`;
  return `${quem || 'A loja'} contratou: ${nomeDoVinculo(vinculo)}, ${valor}`;
}

/**
 * `POST /vagas/candidatos/:id/contratar` com o módulo "Contratação" ligado (o `VagasService` decide). A ordem (V86): o
 * corpo e quem pede; numa transação com a ficha TRAVADA, a situação dela (o duplo toque devolve a admissão viva), a CI-2, o
 * servidor da loja, a conferência inteira — só então as gravações (o colaborador, a admissão com o link, a conta, o histórico,
 * a ficha, a auditoria). Depois do commit, o link ao WhatsApp (V167).
 */
export async function contratarComVinculo(deps: DepsDoContratar, user: AuthUser, unidade: string | null, id: string, dto: unknown) {
  exigirQuemAdmite(user);
  const p = pedidoDoContratar(dto);
  const quem = String(user.nome ?? '').trim() || 'A loja';
  // O que a transação decide: o duplo toque (a admissão viva) ou a contratação nova (o `db` das dependências é `any`).
  type Vez =
    | { repetido: true; viva: any; c: any }
    | { repetido: false; c: any; colaboradorId: string; admissaoId: string; codigo: string; hash: string; venceEm: Date; funcao: string };
  const r = await repetirNoImpasse<Vez>(() =>
    deps.db.transaction(async (tx: any) => {
      const c = await lerFicha(tx, user.tenantId, unidade, id, true);
      if (c.situacao === 'contratado' || c.colaborador_id) {
        // O duplo toque (V149): a admissão viva da ficha com o MESMO pedido devolve o que a 1ª fez, sem outro link.
        const [viva] = linhas(
          await tx.execute(sql`
            select a.id, a.colaborador_id, a.vinculo, a.hora_dia_centavos, a.hora_noite_centavos, a.link_vence_em
              from admissao a
             where a.tenant_id = ${user.tenantId}::uuid and a.candidato_id = ${c.id}::uuid and a.situacao <> 'encerrada'
             order by a.created_at desc limit 1`),
        );
        if (
          viva &&
          viva.vinculo === p.vinculo &&
          (viva.hora_dia_centavos ?? null) === p.horaDiaCentavos &&
          (viva.hora_noite_centavos ?? null) === p.horaNoiteCentavos
        )
          return { repetido: true as const, viva, c };
        throw new ConflictException('Esta ficha já foi contratada.');
      }
      if (c.situacao === 'pre_entrevista' || !String(c.nome ?? '').trim())
        throw new ConflictException('A pré-entrevista ainda não terminou: contrate depois da última resposta e da decisão.');
      if (c.decisao === 'nao_seguir') throw new ConflictException('A decisão desta ficha foi "Não seguir": ela não se contrata por aqui.');
      if (p.vinculo === 'intermitente' && (await jaEhClt(tx, user.tenantId, c.telefone))) throw new ConflictException(MSG_CI2);
      const ctx = await contextoDoContratar(tx, c, p.vinculo);
      if (ctx.atrasados.length)
        throw new ConflictException(
          `O vínculo intermitente precisa do servidor da loja atualizado: ${fraseDosAtrasados(ctx.atrasados, VERSAO_MINIMA_INTERMITENTE)}.`,
        );
      const itens = itensDaPrevia(ctx, p, false);
      const ruins = itens.filter((i) => !i.ok);
      if (ruins.length) {
        const vagaFalta = ruins.find((i) => i.codigo === 'vaga');
        throw new BadRequestException({
          message: vagaFalta ? vagaFalta.detalhe : `Não dá para contratar ainda: ${ruins.map((i) => i.titulo.toLocaleLowerCase('pt-BR')).join('; ')}.`,
          code: 'CONTRATAR_CONFERENCIA',
          itens,
        });
      }

      // A vaga CLT vira PREENCHIDA, antes de qualquer outra gravação e por gravação condicional (V141): a leitura do contexto
      // não trava a vaga, então dois "Contratar" pela mesma vaga se cruzam aqui — o segundo recebe 409 com o motivo e a
      // transação dele não grava nada. A vaga preenchida sai da faixa de Candidatos e da Escala (`v.situacao = 'aberta'`).
      if (ctx.vaga) {
        const [preenchida] = linhas(
          await tx.execute(sql`
            update vaga set situacao = 'preenchida', fechada_em = clock_timestamp(), atualizado_em = clock_timestamp()
             where id = ${ctx.vaga.id}::uuid and tenant_id = ${user.tenantId}::uuid and unidade_id = ${c.unidade_id}::uuid
               and situacao = 'aberta'
            returning id`),
        );
        if (!preenchida)
          throw new ConflictException({
            message: 'A vaga CLT desta ficha acabou de ser preenchida ou fechada: recarregue a ficha.',
            code: 'VAGA_NAO_ESTA_ABERTA',
          });
      }

      // As gravações (tudo pelo `tx` — V136).
      const salarioMes = ctx.vaga?.salarioMesCentavos ?? null;
      const colaborador = await deps.colaboradores.criarNaTransacao(
        tx,
        user.tenantId,
        {
          nome: ctx.jornada.nome,
          telefone: ctx.jornada.telefone,
          vinculo: ctx.jornada.vinculo,
          jornadaTipo: ctx.jornada.jornadaTipo,
          unidadeId: c.unidade_id ?? undefined,
          ...(ctx.funcaoId ? { funcaoId: ctx.funcaoId } : {}),
        } as any,
        user.categoria,
        unidade,
        { colaboradorId: user.colaboradorId, categoria: user.categoria },
      );
      const codigo = novoCodigo();
      const hash = hashDoCodigo(codigo);
      const [a] = linhas(
        await tx.execute(sql`
          insert into admissao (tenant_id, unidade_id, colaborador_id, candidato_id, vinculo, funcao_id, funcao_nome,
                                hora_dia_centavos, hora_noite_centavos, salario_mes_centavos, vaga_id, vaga_pede_18,
                                link_hash, link_vence_em, contratada_por, contratada_por_nome)
          values (${user.tenantId}::uuid, ${c.unidade_id ?? null}, ${colaborador.id}::uuid, ${c.id}::uuid, ${p.vinculo},
                  ${ctx.funcaoId}, ${ctx.funcaoNome},
                  ${p.vinculo === 'intermitente' ? p.horaDiaCentavos : null}, ${p.vinculo === 'intermitente' ? p.horaNoiteCentavos : null},
                  ${p.vinculo === 'intermitente' ? null : salarioMes}, ${ctx.vaga?.id ?? null}, ${ctx.vagaPede18},
                  ${hash}, clock_timestamp() + make_interval(days => ${VALIDADE_DO_LINK_DIAS}::int),
                  ${user.colaboradorId ?? null}, ${user.nome ?? null})
          returning id, link_vence_em`),
      );
      const admissaoId = String(a.id);
      await registrarEventoDaAdmissao(
        tx,
        user.tenantId,
        admissaoId,
        'contratada',
        textoDoContratado(quem, p.vinculo, p.horaDiaCentavos, salarioMes),
        { id: user.colaboradorId ?? null, nome: user.nome ?? null },
      );
      await recalcularAdmissao(tx, user.tenantId, admissaoId);
      await tx.execute(sql`
        update candidato set situacao = 'contratado', colaborador_id = ${colaborador.id}::uuid, atualizado_em = clock_timestamp()
         where id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
      await tx.execute(sql`
        insert into candidato_evento (candidato_id, tenant_id, tipo, de, para, texto, autor_id, autor_nome)
        values (${c.id}::uuid, ${user.tenantId}::uuid, 'situacao', ${c.situacao}, 'contratado',
                ${`Contratado: ${nomeDoVinculo(p.vinculo)}. A admissão está em Pessoas › Contratação › Admissões`},
                ${user.colaboradorId ?? null}, ${user.nome ?? null})`);
      await deps.auditoria.registrarNaTransacao(tx, {
        tenantId: user.tenantId,
        unidadeId: c.unidade_id ?? null,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'pessoas',
        acao: 'admissao.contratada',
        entidadeTipo: 'admissao',
        entidadeId: admissaoId,
        // O QUE aconteceu, sem dado pessoal (nem telefone, nem valor da hora).
        detalhe: {
          candidatoId: c.id,
          colaboradorId: colaborador.id,
          vinculo: p.vinculo,
          funcaoAchada: !!ctx.funcaoId,
          ...(ctx.vaga ? { vagaPreenchidaId: ctx.vaga.id } : {}),
        },
        origem: 'web',
      });
      return { repetido: false as const, c, colaboradorId: String(colaborador.id), admissaoId, codigo, hash, venceEm: new Date(a.link_vence_em), funcao: ctx.funcaoNome };
    }),
  );

  if (r.repetido) {
    return {
      ok: true,
      colaboradorId: String(r.viva.colaborador_id),
      admissaoId: String(r.viva.id),
      vinculo: r.viva.vinculo as VinculoDaAdmissao,
      link: { resultado: null, venceEm: r.viva.link_vence_em ? new Date(r.viva.link_vence_em).toISOString() : null, waMe: null },
      repetido: true,
    };
  }

  // Depois do commit: o link ao WhatsApp da pessoa (rede fora da transação — V167). Nunca derruba o "Contratar".
  const link = await enviarLinkDaAdmissao(deps, {
    tenantId: user.tenantId,
    unidadeId: r.c.unidade_id ?? null,
    admissaoId: r.admissaoId,
    hash: r.hash,
    codigo: r.codigo,
    venceEm: r.venceEm,
    telefone: r.c.telefone ?? null,
    nome: String(r.c.nome ?? ''),
    funcao: r.funcao,
    vinculo: p.vinculo,
  });
  return {
    ok: true,
    colaboradorId: r.colaboradorId,
    admissaoId: r.admissaoId,
    vinculo: p.vinculo,
    link: { resultado: link.resultado, venceEm: r.venceEm.toISOString(), waMe: link.waMe },
  };
}

/**
 * Monta as 3 partes e manda o link (o "Contratar" e o "Mandar um link novo"). Sem o envio do WhatsApp (o módulo sem as
 * dependências), o resultado é `falhou` com o `wa.me` pronto — quem está na tela manda do próprio WhatsApp.
 */
export async function enviarLinkDaAdmissao(
  deps: Pick<DepsDoContratar, 'db' | 'envio' | 'log'>,
  a: {
    tenantId: string;
    unidadeId: string | null;
    admissaoId: string;
    hash: string;
    codigo: string;
    venceEm: Date;
    telefone: string | null;
    nome: string;
    funcao: string;
    vinculo: VinculoDaAdmissao;
  },
) {
  try {
    const loja = await nomeDaLoja(deps.db, a.tenantId, a.unidadeId);
    const partes = partesDoLink({
      primeiroNome: primeiroNome(a.nome),
      loja,
      funcao: a.funcao,
      vinculo: a.vinculo,
      venceEm: a.venceEm,
      link: linkDaAdmissao(a.codigo),
    });
    const envio: DepsDoEnvio = deps.envio
      ? { ...deps.envio, db: deps.db, log: deps.log }
      : {
          db: deps.db,
          log: deps.log,
          cloud: { enviarTexto: async () => { throw new Error('sem o WhatsApp oficial'); }, enviarLink: async () => { throw new Error('sem o WhatsApp oficial'); } } as any,
          whatsapp: { enviar: async () => { throw new Error('sem o WhatsApp'); } } as any,
        };
    return await mandarLinkDaAdmissao(envio, {
      tenantId: a.tenantId,
      admissaoId: a.admissaoId,
      hash: a.hash,
      telefone: a.telefone,
      nome: primeiroNome(a.nome) ?? 'a pessoa',
      partes,
    });
  } catch (e: any) {
    deps.log?.error(`Admissão ${a.admissaoId}: o link não foi mandado — ${e?.code ?? e?.message ?? e}`);
    return { resultado: 'falhou' as const, waMe: null };
  }
}
