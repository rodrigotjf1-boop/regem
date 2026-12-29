import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor } from '../../common/autor-da-acao';
import { dataNoFusoDaLoja } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { diaCurto } from '../cozinha/cozinha-textos';
import { anotar, conflito, emMs, exigirDisponivel, instante, linhas, naoAchei, naVezDaEmpresa, segurancaDosAlimentosDisponivel } from './alimentos.comum';
import type { LiDto } from './dto/equipe.dto';
import { ehPeca, nomeDaPeca, PECAS, textoGuardado, type Secao } from './procedimentos';

/** O curso que a loja mandou fazer. */
export interface CursoParaMim {
  onde: string;
  texto: string;
}
export interface LeituraParaMim {
  documento: string;
  versao: number;
  nome: string;
  loja: string;
  /** O texto mudou desde a versão que a pessoa leu. */
  novo: boolean;
  texto: Secao[];
}
export interface ParaMim {
  curso: CursoParaMim | null;
  leituras: LeituraParaMim[];
}

const NADA: ParaMim = { curso: null, leituras: [] };
/** Dos mais novos para trás. O que passa daqui já foi trocado por uma versão mais nova. */
const MANDADOS_LIDOS = 300;
const naoEspera = () => naoAchei('Isto não espera mais por você. Atualize a tela.', 'LEITURA_NAO_ENCONTRADA');

/**
 * O QUE A LOJA MANDOU PARA A PRÓPRIA PESSOA, em Tarefas (fase S3; mig 637): o curso, com o endereço e o prazo, e os procedimentos assinados
 * que ela ainda não leu. Qualquer perfil: cada um só vê e só confirma o que é dele, e a pessoa sai da sessão, nunca do endereço.
 *
 * Aparece a partir do turno para que foi mandado. O curso some quando alguém anota o certificado; a leitura, quando a pessoa confirma, e a
 * confirmação é a ciência do documento controlado, a mesma da tela Documentos.
 */
@Injectable()
export class ParaMimService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Com a peça desligada, ou para o suporte da DMS, nada aparece e nada é lido. */
  async ler(u: AuthUser, agora = new Date()): Promise<ParaMim> {
    const eu = idDoAutor(u);
    if (!segurancaDosAlimentosDisponivel() || !eu) return NADA;
    const T = sql`${u.tenantId}::uuid`;
    const E = sql`${eu}::uuid`;
    // Só da loja em que a pessoa trabalha hoje, ou daquela por cuja cozinha ela responde.
    const chegaram = linhas(
      await this.db.execute(sql`
        select m.unidade_id::text as loja, l.nome as "lojaNome", l.timezone as fuso, m.o_que as "oQue", m.versao, m.onde,
               to_char(m.prazo, 'YYYY-MM-DD') as prazo, to_char(m.para_o_dia, 'YYYY-MM-DD') as para, ${emMs(sql`m.mandado_em`)} as em,
               (m.o_que = 'curso' and exists (select 1 from sst_curso k where k.tenant_id = m.tenant_id and k.colaborador_id = m.colaborador_id and k.desfeito_em is null and k.anotado_em >= m.mandado_em)) as feito
          from alimentos_mandado m
          join unidade l on l.id = m.unidade_id and l.tenant_id = m.tenant_id and l.deleted_at is null
          join colaborador c on c.id = m.colaborador_id and c.tenant_id = m.tenant_id and c.deleted_at is null
         where m.tenant_id = ${T} and m.colaborador_id = ${E}
           and (c.unidade_id is null or c.unidade_id = m.unidade_id or exists (select 1 from alimentos_config r where r.tenant_id = m.tenant_id and r.unidade_id = m.unidade_id and r.responsavel_id = c.id))
         order by m.ordem desc limit ${MANDADOS_LIDOS}`),
    ).filter((m) => m.para <= dataNoFusoDaLoja(agora, m.fuso ?? null));
    if (!chegaram.length) return NADA;
    // De cada coisa, o último que já chegou: o que foi mandado de novo para um turno que vem não esconde o de antes.
    const mandados = [...new Map(chegaram.reverse().map((m) => [`${m.loja}|${m.oQue}`, m])).values()];

    const [curso] = mandados.filter((m) => m.oQue === 'curso').sort((a, b) => Number(b.em) - Number(a.em));
    const deLer = mandados.filter((m) => ehPeca(m.oQue)).map((m) => ({ loja: m.loja, peca: m.oQue, versao: Number(m.versao) }));
    const abertas = deLer.length
      ? linhas(
          await this.db.execute(sql`
            select a.unidade_id::text as loja, a.peca, a.versao, a.regra, a.texto, a.documento_id::text as documento,
                   exists (select 1 from ciencia k where k.tenant_id = a.tenant_id and k.documento_id = a.documento_id and k.colaborador_id = ${E}) as antes
              from jsonb_to_recordset(${JSON.stringify(deLer)}::jsonb) as x(loja uuid, peca text, versao int)
              join alimentos_assinatura a on a.tenant_id = ${T} and a.unidade_id = x.loja and a.peca = x.peca and a.versao = x.versao
             where not exists (select 1 from alimentos_assinatura b where b.tenant_id = a.tenant_id and b.unidade_id = a.unidade_id and b.peca = a.peca and b.versao > a.versao)
               and not exists (select 1 from ciencia k where k.tenant_id = a.tenant_id and k.documento_id = a.documento_id and k.versao = a.versao and k.colaborador_id = ${E})`),
        )
      : [];
    const ordem = (peca: string): number => PECAS.indexOf(peca as (typeof PECAS)[number]);
    return {
      curso: curso && !curso.feito && curso.onde ? { onde: String(curso.onde), texto: textoDoCurso(curso.prazo ?? null, dataNoFusoDaLoja(agora, curso.fuso ?? null)) } : null,
      leituras: abertas
        .sort((a, b) => ordem(a.peca) - ordem(b.peca) || (a.loja < b.loja ? -1 : 1))
        .map((a) => ({
          documento: String(a.documento), versao: Number(a.versao), nome: nomeDaPeca(a.peca, a.regra), loja: String(mandados.find((m) => m.loja === a.loja)?.lojaNome ?? ''), novo: a.antes === true,
          texto: textoGuardado(a.texto) ?? [],
        })),
    };
  }

  /** "Li e entendi": a ciência da versão que a pessoa leu. Se o texto mudou no meio, ela lê o novo. */
  async li(u: AuthUser, d: LiDto, agora = new Date()): Promise<{ feito: string; repetido: boolean } & ParaMim> {
    exigirDisponivel();
    const eu = idDoAutor(u);
    if (!eu) throw naoEspera();
    const documento = d.documento.toLowerCase();
    const T = sql`${u.tenantId}::uuid`;
    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const [a] = linhas(
        await tx.execute(sql`
          select a.peca, a.regra, a.versao, a.unidade_id::text as loja,
                 exists (select 1 from alimentos_mandado m where m.tenant_id = a.tenant_id and m.unidade_id = a.unidade_id and m.colaborador_id = ${eu}::uuid and m.o_que = a.peca and m.versao = ${d.versao}) as mandado
            from alimentos_assinatura a where a.tenant_id = ${T} and a.documento_id = ${documento}::uuid order by a.versao desc limit 1`),
      );
      if (!a?.mandado) throw naoEspera();
      if (Number(a.versao) !== d.versao) throw conflito('O texto mudou depois que você abriu. Leia o novo.', 'MUDOU');
      const [nova] = linhas(
        await tx.execute(sql`
          insert into ciencia (tenant_id, colaborador_id, documento_id, versao, data) values (${T}, ${eu}::uuid, ${documento}::uuid, ${d.versao}, ${instante(Date.now())})
          on conflict do nothing returning id::text as id`),
      );
      if (!nova) return true;
      await anotar(this.auditoria, tx, u, 'procedimento_lido', { procedimento: nomeDaPeca(a.peca, a.regra), versao: d.versao }, { unidadeId: String(a.loja), tipo: 'documento_controlado', id: documento });
      return false;
    });
    return { feito: 'Obrigado. Ficou anotado que você leu.', repetido, ...(await this.ler(u, agora)) };
  }
}

function textoDoCurso(prazo: string | null, hoje: string): string {
  const quando = !prazo ? '' : prazo < hoje ? `O prazo era ${diaCurto(prazo)}. ` : `Termine até ${diaCurto(prazo)}. `;
  return `${quando}Quando terminar, mostre o certificado ao gerente. É hora de trabalho: combine com ele em que turno fazer.`;
}
