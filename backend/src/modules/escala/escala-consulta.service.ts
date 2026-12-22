import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { somarDias } from '../../common/data';
import { dataDaLoja } from '../../common/data-da-loja';
import { diasDoPeriodo, quemPodeCobrir, type DiaDoPeriodo, type EscalaLida, type PessoaParaCobrir, type QuemCobre } from '../../common/escala-do-periodo';
import { ehDia } from '../../common/regras-escala';
import { comOsFatos, TIPOS_DE_REGRA_DA_LOJA, type DiaNaConferencia, type RegraNaConferencia } from '../../common/regras-da-loja';
import { janelaDaConferencia } from './escala.service';
import { EscalaMontagemService } from './escala-montagem.service';
import { EscalaRegrasDaLojaService, paraAConferencia } from './escala-regras-da-loja.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

/** Quantos dias uma pergunta lê de cada vez (um mês com folga). */
export const MAX_DIAS_DA_CONSULTA = 45;

export type CoberturaDoDia = { data: string; pessoa: string } & (
  | { naEscala: false }
  | { naEscala: true; funcao: string; horario: string; ferias?: boolean; opcoes: QuemCobre }
);

/**
 * LER A ESCALA DE UM PERÍODO (fase E5 de `docs/plano-escala-pela-conversa.md`): as respostas do Mister sobre a escala da loja — quem
 * folga, quanta gente falta, quem pode cobrir. Só leitura, uma loja de cada vez; as contas ficam em `common/escala-do-periodo.ts`.
 */
@Injectable()
export class EscalaConsultaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly regrasDaLoja: EscalaRegrasDaLojaService,
    private readonly montagem: EscalaMontagemService,
  ) {}

  /** Os dias de [de, ate] da loja, com quem trabalha, quem folga e quanta gente falta. */
  async periodo(tenantId: string, unidadeId: string | null | undefined, de: string, ate: string): Promise<{ loja: { id: string; nome: string }; hoje: string; dias: DiaDoPeriodo[] }> {
    if (!ehDia(de) || !ehDia(ate)) throw new BadRequestException({ message: 'Diga o primeiro e o último dia do período.', code: 'PERIODO_INVALIDO' });
    if (ate < de) throw new BadRequestException({ message: 'O último dia vem antes do primeiro.', code: 'PERIODO_INVALIDO' });
    if (somarDias(de, MAX_DIAS_DA_CONSULTA - 1) < ate) throw new BadRequestException({ message: `Leia até ${MAX_DIAS_DA_CONSULTA} dias de cada vez.`, code: 'PERIODO_LONGO' });
    const loja = await this.regrasDaLoja.lojaDasRegras(tenantId, unidadeId);
    const lida = await this.ler(tenantId, loja.id, de, ate);
    return { loja, hoje: lida.hoje, dias: diasDoPeriodo(lida) };
  }

  /** As pessoas da loja que uma pergunta pode citar (o nome e se é intermitente). */
  async pessoas(tenantId: string, unidadeId: string | null | undefined): Promise<PessoaParaCobrir[]> {
    const loja = await this.regrasDaLoja.lojaDasRegras(tenantId, unidadeId);
    return this.gente(tenantId, loja.id, await dataDaLoja(this.db, tenantId, loja.id));
  }

  /** Quem pode cobrir o turno de `pessoaId` no dia. Cada turno dela nesta loja naquele dia é um item (o normal é um só). */
  async quemCobre(tenantId: string, unidadeId: string | null | undefined, dia: string, pessoaId: string): Promise<{ loja: { id: string; nome: string }; turnos: CoberturaDoDia[] }> {
    if (!ehDia(dia)) throw new BadRequestException({ message: 'Diga o dia.', code: 'PERIODO_INVALIDO' });
    const loja = await this.regrasDaLoja.lojaDasRegras(tenantId, unidadeId);
    const lida = await this.ler(tenantId, loja.id, dia, dia);
    const gente = await this.gente(tenantId, loja.id, lida.hoje);
    const nome = lida.nomes.pessoas.get(pessoaId) ?? gente.find((g) => g.id === pessoaId)?.nome ?? 'Pessoa sem nome';
    // O turno escrito (o fato "folgou" de hoje já o tira da conta; a pergunta é justamente sobre ele).
    const dela = lida.escritos.filter((x) => x.daLoja && x.colaboradorId === pessoaId && x.data === dia);
    if (!dela.length) return { loja, turnos: [{ data: dia, pessoa: nome, naEscala: false }] };
    return {
      loja,
      turnos: dela.map((t) => ({
        data: dia,
        pessoa: nome,
        naEscala: true as const,
        funcao: t.funcaoId ? (lida.nomes.funcoes.get(t.funcaoId) ?? '') : '',
        horario: `${t.horaInicio.slice(0, 5)} às ${t.horaFim.slice(0, 5)}`,
        opcoes: quemPodeCobrir(lida, t, gente),
      })),
    };
  }

  private async gente(tenantId: string, lojaId: string, hoje: string): Promise<PessoaParaCobrir[]> {
    const lidas = await this.montagem.genteDaLoja(tenantId, lojaId, hoje, this.db);
    return lidas.map((g) => ({
      id: g.id,
      nome: g.nome,
      funcaoId: g.funcaoId,
      jornadaTipo: g.jornadaTipo ?? null,
      domingoQuinzenal: g.domingoQuinzenal === true,
      menor18: g.menor18 === true,
      admissaoPendente: g.admissaoPendente === true,
      intermitente: g.intermitente,
      motivo: g.motivo,
    }));
  }

  /** A escala da loja no período e em volta dele, com as regras, os dias fechados, as férias, as vagas e as faltas anotadas. */
  private async ler(tenantId: string, lojaId: string, de: string, ate: string): Promise<EscalaLida & { escritos: DiaNaConferencia[] }> {
    const hoje = await dataDaLoja(this.db, tenantId, lojaId);
    // Seis domingos antes (o rodízio) e três semanas depois — ou a janela da Escala, quando ela passa disso (o mês da 12x36).
    const [deDaEscala, ateDaEscala] = janelaDaConferencia(de, ate);
    const janelaDe = [somarDias(de, -42), deDaEscala].sort()[0];
    const janelaAte = [somarDias(ate, 21), ateDaEscala].sort()[1];
    const [cadastro, regrasLidas, fechados, ferias, aloc] = await Promise.all([
      this.regrasDaLoja.cadastroDaLoja(tenantId, lojaId),
      this.regrasDaLoja.regrasVivas(tenantId, lojaId),
      this.regrasDaLoja.diasFechados(tenantId, lojaId, janelaDe, janelaAte),
      this.regrasDaLoja.feriasDoCalendario(tenantId, janelaDe, janelaAte),
      // Quem tem turno NESTA loja na faixa — em todas as lojas da empresa — e as vagas do período.
      this.db.execute(sql`
        with gente as (
          select distinct x.colaborador_id
            from escala_alocacao x
           where x.tenant_id = ${tenantId}::uuid and x.unidade_id = ${lojaId}::uuid and x.deleted_at is null
             and x.colaborador_id is not null and x.data between ${janelaDe}::date and ${janelaAte}::date
        )
        select a.colaborador_id::text as colaborador_id, c.nome, a.data::text as data, (a.unidade_id = ${lojaId}::uuid) as da_loja,
               e.funcao_id::text as funcao_id, a.turno_id::text as turno_id, a.presenca::text as presenca, (o.id is not null) as oferecida,
               coalesce(a.hora_inicio_override, t.hora_inicio)::text as hi, coalesce(a.hora_fim_override, t.hora_fim)::text as hf,
               coalesce(a.pausa_inicio_override, t.pausa_inicio)::text as pi, coalesce(a.pausa_fim_override, t.pausa_fim)::text as pf
          from escala_alocacao a
          join turno t on t.id = a.turno_id and t.tenant_id = a.tenant_id
          left join etiqueta e on e.id = a.etiqueta_id and e.tenant_id = a.tenant_id
          left join colaborador c on c.id = a.colaborador_id and c.tenant_id = a.tenant_id
          left join turno_oferecido o on o.escala_alocacao_id = a.id and o.tenant_id = a.tenant_id
         where a.tenant_id = ${tenantId}::uuid and a.deleted_at is null
           and ((a.colaborador_id in (select colaborador_id from gente) and a.data between ${janelaDe}::date and ${janelaAte}::date)
             or (a.colaborador_id is null and a.unidade_id = ${lojaId}::uuid and a.data between ${de}::date and ${ate}::date))
         order by a.data, a.id`),
    ]);
    await this.regrasDaLoja.nomearQuemSaiu(tenantId, regrasLidas, cadastro.nomes);
    const regras: RegraNaConferencia[] = [
      ...regrasLidas.filter((r) => (TIPOS_DE_REGRA_DA_LOJA as readonly string[]).includes(String(r.tipo))).map(paraAConferencia),
      ...ferias,
    ];
    const lidas = linhas(aloc).filter((a) => a.hi && a.hf);
    for (const a of lidas) if (a.colaborador_id && !cadastro.nomes.pessoas.has(a.colaborador_id)) cadastro.nomes.pessoas.set(a.colaborador_id, String(a.nome ?? 'Pessoa sem nome'));
    const escritos: DiaNaConferencia[] = lidas
      .filter((a) => a.colaborador_id)
      .map((a) => ({
        colaboradorId: a.colaborador_id,
        data: a.data,
        daLoja: a.da_loja === true,
        funcaoId: a.funcao_id ?? null,
        turnoId: a.turno_id ?? null,
        horaInicio: a.hi,
        horaFim: a.hf,
        pausaInicio: a.pi ?? null,
        pausaFim: a.pf ?? null,
      }));
    return {
      de,
      ate,
      janelaDe,
      janelaAte,
      escritos,
      dias: comOsFatos(escritos, regras, hoje),
      vagas: lidas.filter((a) => !a.colaborador_id).map((a) => ({ data: a.data, funcaoId: a.funcao_id ?? null, horaInicio: a.hi, horaFim: a.hf, oferecida: a.oferecida === true })),
      faltas: new Set(lidas.filter((a) => a.colaborador_id && a.da_loja === true && String(a.presenca).startsWith('falta')).map((a) => `${a.colaborador_id}|${a.data}`)),
      regras,
      fechados,
      nomes: cadastro.nomes,
      hoje,
    };
  }
}
