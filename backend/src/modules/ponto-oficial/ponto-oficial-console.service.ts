import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { VINCULO_PRESTADOR } from '../../common/prestador';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { inserirAuditoriaDaDistribuicao, type AutorDaDistribuicao } from '../distribuicao/distribuicao-auditoria';
import { TETO_DO_CALCULO_POR_HORA } from './cota';
import { linhas } from './dados';
import { RECUSAS_PARA_SUSPENDER } from './ponto-oficial-leitor.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PONTO OFICIAL NO CONSOLE DA DMS (fase P1, mig 588; PS-10; protótipo `regem-ponto-secullum.html`, aba "Console da DMS"): por
// empresa, a situação da ligação, a última leitura boa, o erro técnico (já sem segredo) e CONTAGENS — lojas, pessoas, falhas, a
// fila do cálculo e as chamadas da hora contra o teto de 100. Nada de pessoa: nem nome, nem CPF, nem o e-mail do usuário da
// Secullum. A Diretoria e o Técnico leem e agem (o protótipo não separa).
//
// As ações (parte 4, as lacunas da PR): "Ler agora", "Pausar a leitura" (com o motivo, obrigatório), "Retomar a leitura" e
// "Tentar de novo agora" (a leitura suspensa depois de 3 recusas: UMA tentativa). Cada uma leva a situação que a tela MOSTROU
// (`situacaoVista`) e só age se ainda é ela — senão 409 com a de agora (V128, V141); a auditoria da distribuição vai na MESMA
// transação do efeito; repetir o que já está feito devolve "já estava" sem gravar de novo (idempotente). Pausar não apaga nada.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SituacaoNoConsole = 'lendo' | 'pausada' | 'suspensa' | 'precisa_religar' | 'configurando' | 'desligada';
const SITUACOES: readonly SituacaoNoConsole[] = ['lendo', 'pausada', 'suspensa', 'precisa_religar', 'configurando', 'desligada'];

export type AcaoDoConsole = 'ler_agora' | 'pausar' | 'retomar' | 'tentar_de_novo';
/** A situação em que cada ação vale, e a situação depois dela. */
const ACOES: Record<AcaoDoConsole, { em: SituacaoNoConsole; depois: SituacaoNoConsole }> = {
  ler_agora: { em: 'lendo', depois: 'lendo' },
  pausar: { em: 'lendo', depois: 'pausada' },
  retomar: { em: 'pausada', depois: 'lendo' },
  tentar_de_novo: { em: 'suspensa', depois: 'precisa_religar' },
};

/** O que a gaveta oferece em cada situação (o protótipo: "ler" na ligação em dia, "tentar" na suspensa). */
export function acoesDaSituacao(s: SituacaoNoConsole): AcaoDoConsole[] {
  if (s === 'lendo') return ['ler_agora', 'pausar'];
  if (s === 'pausada') return ['retomar'];
  if (s === 'suspensa') return ['tentar_de_novo'];
  return [];
}

/** A situação da ligação como o console vê (a MESMA expressão na leitura e na gravação condicional das ações). */
const SITUACAO = sql`(case when g.estado = 'desligado' then 'desligada'
                           when g.estado = 'configurando' then 'configurando'
                           when g.pausada_em is not null then 'pausada'
                           when g.estado = 'precisa_religar' and g.recusas >= ${RECUSAS_PARA_SUSPENDER}::int then 'suspensa'
                           when g.estado = 'precisa_religar' then 'precisa_religar'
                           else 'lendo' end)`;

const NOMES_DA_AUDITORIA: Record<string, string> = {
  'ponto_oficial.ligar': 'Ligação começada: o usuário da Secullum foi conferido',
  'ponto_oficial.banco': 'Banco do Ponto Web escolhido',
  'ponto_oficial.lojas': 'Lojas do ponto oficial gravadas',
  'ponto_oficial.religar': 'Religada com a senha nova',
  'ponto_oficial.desligar': 'Desligada; a senha foi apagada',
};
const NOMES_DA_DMS: Record<string, string> = {
  ponto_oficial_ler_agora: 'Leitura pedida pela DMS',
  ponto_oficial_pausar: 'Leitura pausada pela DMS',
  ponto_oficial_retomar: 'Leitura retomada pela DMS',
  ponto_oficial_tentar_de_novo: 'Nova tentativa de entrar pedida pela DMS',
};
const NOMES_DA_LEITURA: Record<string, string> = {
  entrar: 'a entrada na Secullum',
  empresas: 'as empresas',
  funcionarios: 'as pessoas',
  fonte: 'as batidas',
  cartoes: 'os cartões',
  calculo: 'o cálculo',
};

function soOsCampos(dto: any, permitidos: string[]): Record<string, any> {
  if (dto === undefined || dto === null) return {};
  if (typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Corpo inválido.');
  const sobra = Object.keys(dto).filter((k) => !permitidos.includes(k));
  if (sobra.length) throw new BadRequestException(`Campo não aceito: ${sobra.join(', ')}.`);
  return dto;
}

const iso = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
};

@Injectable()
export class PontoOficialConsoleService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async visao() {
    const empresas = linhas(
      await this.db.execute(sql`
        select g.tenant_id::text as "tenantId", e.nome as empresa, g.estado, g.recusas, g.banco_id::text as "bancoId",
               ${SITUACAO} as situacao, g.pausada_em as "pausadaEm",
               g.erro_tipo as "erroTipo", g.erro_tecnico as "erroTecnico", g.erro_em as "erroEm", g.ligado_em as "ligadoEm",
               g.desligado_em as "desligadoEm", g.proxima_leitura_em as "proximaLeitura", g.fonte_lida_em as "fonteLidaEm",
               (select count(*) from secullum_loja l where l.tenant_id = g.tenant_id and l.usa_ponto_oficial)::int as lojas,
               (select count(*) from secullum_pessoa p where p.tenant_id = g.tenant_id and p.banco_id = g.banco_id)::int as pessoas,
               (select max(r.em) from secullum_leitura r where r.tenant_id = g.tenant_id and r.ok) as "ultimaOk",
               (select count(*) from secullum_leitura r where r.tenant_id = g.tenant_id and not r.ok
                   and r.em > now() - interval '24 hours')::int as "falhas24h",
               (select count(*) from secullum_calculo_fila f where f.tenant_id = g.tenant_id and f.situacao = 'pendente')::int as "filaPendente",
               (select count(*) from secullum_calculo_fila f where f.tenant_id = g.tenant_id and f.situacao = 'desistiu'
                   and f.feito_em > now() - interval '7 days')::int as "desistiu7d",
               (select count(*) from secullum_chamada c where c.banco_id = g.banco_id and c.rota = 'Calcular'
                   and c.em > now() - interval '1 hour')::int as "chamadasNaHora"
          from secullum_ligacao g
          join empresa e on e.id = g.tenant_id
         order by (g.estado = 'precisa_religar') desc, (g.estado = 'ligado') desc, e.nome, g.tenant_id`),
    ).map((r) => ({
      ...r,
      bancoId: r.bancoId ? Number(r.bancoId) : null,
      suspensa: r.situacao === 'suspensa',
      pausada: r.situacao === 'pausada',
      acoes: acoesDaSituacao(r.situacao),
      tetoPorHora: TETO_DO_CALCULO_POR_HORA,
    }));
    const contar = (f: (r: any) => boolean) => empresas.filter(f).length;
    return {
      totais: {
        empresas: empresas.length,
        ligadas: contar((r) => r.estado === 'ligado'),
        precisamReligar: contar((r) => r.situacao === 'precisa_religar'),
        suspensas: contar((r) => r.situacao === 'suspensa'),
        pausadas: contar((r) => r.situacao === 'pausada'),
        configurando: contar((r) => r.estado === 'configurando'),
        desligadas: contar((r) => r.estado === 'desligado'),
        comFalha24h: contar((r) => r.falhas24h > 0),
      },
      empresas,
    };
  }

  /** A gaveta de uma empresa: os blocos do protótipo (a ligação, a leitura, o cálculo, as divergências, a credencial) e a trilha. */
  async detalhe(tenantId: string) {
    if (typeof tenantId !== 'string' || !UUID.test(tenantId)) throw new BadRequestException('Empresa inválida.');
    const [g] = linhas(
      await this.db.execute(sql`
        select g.tenant_id::text as "tenantId", e.nome as empresa, ${SITUACAO} as situacao, g.estado, g.recusas,
               g.banco_nome as "bancoNome", g.ligado_em as "ligadoEm", g.desligado_em as "desligadoEm",
               g.cursor_fonte::text as cursor, g.fonte_lida_em as "fonteLidaEm", g.proxima_leitura_em as "proximaLeitura",
               g.proxima_tentativa_em as "proximaTentativa", g.erro_tipo as "erroTipo", g.erro_tecnico as "erroTecnico",
               g.erro_em as "erroEm", g.senha_recusada_desde as "recusadaDesde", (g.credencial_cifrada is not null) as "credencialGuardada",
               g.pausada_em as "pausadaEm", g.pausa_motivo as "pausaMotivo",
               (select count(*) from secullum_loja l where l.tenant_id = g.tenant_id and l.usa_ponto_oficial)::int as lojas,
               (select count(*) from secullum_pessoa p where p.tenant_id = g.tenant_id and p.banco_id = g.banco_id)::int as "pessoasNaSecullum",
               (select count(*) from secullum_pessoa p where p.tenant_id = g.tenant_id and p.banco_id = g.banco_id
                   and p.casado_em is not null)::int as "pessoasCasadas",
               (select max(r.em) from secullum_leitura r where r.tenant_id = g.tenant_id and r.ok and r.tipo = 'fonte') as "ultimaLeitura",
               (select count(*) from secullum_leitura r where r.tenant_id = g.tenant_id and not r.ok
                   and r.em > now() - interval '24 hours')::int as "falhas24h",
               (select count(*) from secullum_calculo_fila f where f.tenant_id = g.tenant_id and f.situacao = 'pendente')::int as "filaPendente",
               (select count(*) from secullum_calculo_fila f where f.tenant_id = g.tenant_id and f.situacao = 'desistiu'
                   and f.feito_em > now() - interval '7 days')::int as "desistiu7d",
               (select count(*) from secullum_chamada c where c.banco_id = g.banco_id and c.rota = 'Calcular'
                   and c.em > now() - interval '1 hour')::int as "chamadasNaHora"
          from secullum_ligacao g
          join empresa e on e.id = g.tenant_id
         where g.tenant_id = ${tenantId}::uuid`),
    );
    if (!g) throw new NotFoundException('Esta empresa não tem a Secullum.');
    // As divergências, SÓ contagens: o colaborador das lojas ligadas sem CPF no Regem, o CPF do Regem que não está na Secullum,
    // e a pessoa ativa da Secullum que não casou com ninguém do Regem.
    const [div] = linhas(
      await this.db.execute(sql`
        select count(*) filter (where dp.cpf is null)::int as "semCpf",
               count(*) filter (where dp.cpf is not null and not exists (
                 select 1 from secullum_pessoa p where p.tenant_id = c.tenant_id and p.cpf = dp.cpf))::int as "cpfNaoAchado"
          from colaborador c
          join secullum_loja l on l.tenant_id = c.tenant_id and l.unidade_id = c.unidade_id and l.usa_ponto_oficial
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.status <> 'desligado'
           and c.vinculo::text <> ${VINCULO_PRESTADOR}`),
    );
    const [so] = linhas(
      await this.db.execute(sql`
        select count(*)::int as n from secullum_pessoa p
         where p.tenant_id = ${tenantId}::uuid and p.casado_em is null and p.demissao is null`),
    );
    return {
      ...g,
      ligadoEm: iso(g.ligadoEm),
      desligadoEm: iso(g.desligadoEm),
      fonteLidaEm: iso(g.fonteLidaEm),
      proximaLeitura: iso(g.proximaLeitura),
      proximaTentativa: iso(g.proximaTentativa),
      erroEm: iso(g.erroEm),
      recusadaDesde: iso(g.recusadaDesde),
      pausadaEm: iso(g.pausadaEm),
      ultimaLeitura: iso(g.ultimaLeitura),
      tetoPorHora: TETO_DO_CALCULO_POR_HORA,
      divergencias: { semCpf: Number(div?.semCpf ?? 0), cpfNaoAchado: Number(div?.cpfNaoAchado ?? 0), soNaSecullum: Number(so?.n ?? 0) },
      trilha: await this.trilha(tenantId),
      acoes: acoesDaSituacao(g.situacao),
    };
  }

  /**
   * "O que aconteceu": a ligação pela auditoria da empresa (o que mudou e o perfil — nunca o nome), as ações da DMS pela
   * auditoria da distribuição, e as leituras (a primeira, a última e as falhas recentes). Da mais velha para a mais nova; as 30
   * mais recentes.
   */
  private async trilha(tenantId: string): Promise<Array<{ em: string; texto: string }>> {
    const saida: Array<{ em: string; texto: string }> = [];
    for (const a of linhas(
      await this.db.execute(sql`
        select acao, actor_perfil as perfil, created_at as em from audit_log
         where tenant_id = ${tenantId}::uuid and tipo = 'ponto_oficial'
         order by created_at desc limit 20`),
    )) {
      const quem = a.perfil ? ` (${a.perfil === 'presidente' ? 'pelo presidente' : `perfil ${String(a.perfil)}`})` : '';
      saida.push({ em: iso(a.em) as string, texto: `${NOMES_DA_AUDITORIA[String(a.acao)] ?? `Mudança na ligação: ${String(a.acao)}`}${quem}.` });
    }
    for (const d of linhas(
      await this.db.execute(sql`
        select acao, detalhe, criado_em as em from distribuicao_auditoria
         where alvo = ${tenantId} and acao like 'ponto_oficial_%'
         order by criado_em desc limit 20`),
    )) {
      const motivo = typeof d.detalhe?.motivo === 'string' && d.detalhe.motivo ? `: ${d.detalhe.motivo}` : '';
      saida.push({ em: iso(d.em) as string, texto: `${NOMES_DA_DMS[String(d.acao)] ?? String(d.acao)}${motivo}.` });
    }
    const leituras = linhas(
      await this.db.execute(sql`
        (select tipo, ok, registros, erro_tipo as "erroTipo", em, 'falha' as qual from secullum_leitura
          where tenant_id = ${tenantId}::uuid and not ok order by em desc limit 15)
        union all
        (select tipo, ok, registros, erro_tipo, em, 'primeira' from secullum_leitura
          where tenant_id = ${tenantId}::uuid and ok and tipo = 'fonte' order by em asc limit 1)
        union all
        (select tipo, ok, registros, erro_tipo, em, 'ultima' from secullum_leitura
          where tenant_id = ${tenantId}::uuid and ok and tipo = 'fonte' order by em desc limit 1)`),
    );
    const vistas = new Set<string>();
    for (const l of leituras) {
      const em = iso(l.em) as string;
      const chave = `${em}|${l.qual}`;
      if (vistas.has(chave)) continue;
      vistas.add(chave);
      if (l.qual === 'primeira') saida.push({ em, texto: `Primeira leitura das batidas: ${Number(l.registros) || 0} registros.` });
      else if (l.qual === 'ultima') saida.push({ em, texto: `Última leitura das batidas: ${Number(l.registros) || 0} registros.` });
      else if (l.tipo === 'entrar' && (l.erroTipo === 'senha' || l.erroTipo === 'banco')) saida.push({ em, texto: 'A Secullum recusou a entrada do usuário do Regem.' });
      else saida.push({ em, texto: `Falha ao ler ${NOMES_DA_LEITURA[String(l.tipo)] ?? String(l.tipo)}${l.erroTipo ? ` (${String(l.erroTipo)})` : ''}.` });
    }
    // A primeira e a última leitura podem ser a mesma: uma linha só.
    const unicas = saida.filter((x, i) => saida.findIndex((y) => y.em === x.em && y.texto.replace(/^(Primeira|Última)/, '') === x.texto.replace(/^(Primeira|Última)/, '')) === i);
    return unicas.sort((a, b) => a.em.localeCompare(b.em)).slice(-30);
  }

  /** Uma ação do console sobre a ligação de uma empresa (ver o topo do arquivo). */
  async agir(tenantId: string, acao: AcaoDoConsole, dto: any, autor: AutorDaDistribuicao) {
    if (typeof tenantId !== 'string' || !UUID.test(tenantId)) throw new BadRequestException('Empresa inválida.');
    const regra = ACOES[acao];
    if (!regra) throw new BadRequestException('Ação inválida.');
    const d = soOsCampos(dto, acao === 'pausar' ? ['situacaoVista', 'motivo'] : ['situacaoVista']);
    const vista = d.situacaoVista;
    if (typeof vista !== 'string' || !(SITUACOES as readonly string[]).includes(vista))
      throw new BadRequestException('Diga a situação que a tela mostrou ("situacaoVista").');
    let motivo: string | null = null;
    if (acao === 'pausar') {
      motivo = typeof d.motivo === 'string' ? d.motivo.trim() : '';
      if (!motivo || motivo.length > 300) throw new BadRequestException('Escreva o motivo da pausa (até 300 letras): ele fica na auditoria da DMS.');
    }
    if (vista !== regra.em)
      throw new ConflictException({ statusCode: 409, code: 'SITUACAO_MUDOU', message: 'Esta ação não vale para a situação que a tela mostrou.', atual: vista });
    return this.db.transaction(async (tx: any) => {
      const efeito =
        acao === 'ler_agora'
          ? sql`proxima_leitura_em = now()`
          : acao === 'pausar'
            ? sql`pausada_em = now(), pausada_por = ${String(autor?.sub ?? autor?.id ?? '') || null}, pausa_motivo = ${motivo}`
            : acao === 'retomar'
              ? sql`pausada_em = null, pausada_por = null, pausa_motivo = null, proxima_leitura_em = now()`
              : sql`recusas = ${RECUSAS_PARA_SUSPENDER - 1}::int, proxima_tentativa_em = now(), proxima_leitura_em = now()`;
      // "Ler agora" com a leitura já pedida não grava de novo (idempotente): a condição deixa a linha de fora.
      const jaPedida = acao === 'ler_agora' ? sql`and (g.proxima_leitura_em is null or g.proxima_leitura_em > now())` : sql``;
      const r = linhas(
        await tx.execute(sql`
          update secullum_ligacao g set ${efeito}
           where g.tenant_id = ${tenantId}::uuid and ${SITUACAO} = ${regra.em} ${jaPedida}
          returning 1 as ok`),
      );
      if (!r.length) {
        const [agora] = linhas(await tx.execute(sql`select ${SITUACAO} as situacao from secullum_ligacao g where g.tenant_id = ${tenantId}::uuid`));
        if (!agora) throw new NotFoundException('Esta empresa não tem a Secullum.');
        if (agora.situacao === regra.depois) return { ok: true, jaEstava: true, situacao: agora.situacao };
        throw new ConflictException({
          statusCode: 409,
          code: 'SITUACAO_MUDOU',
          message: 'A ligação mudou desde que você abriu a gaveta. Confira a situação de agora e tente de novo.',
          atual: agora.situacao,
        });
      }
      await inserirAuditoriaDaDistribuicao(tx, autor, `ponto_oficial_${acao}`, tenantId, { situacaoVista: vista, ...(motivo ? { motivo } : {}) });
      return { ok: true, jaEstava: false, situacao: regra.depois };
    });
  }
}
