import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuthUser } from '../../../auth/auth-user';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { autorizarPorPinDoUsuario, NIVEIS_DA_PLATAFORMA } from '../../../common/autorizacao-gestor';
import { chaveDeQuemPede, recusaDaConfirmacaoTravada, REGUA_DA_CONFIRMACAO, reservarTentativa, zerarTentativas } from '../../../common/trava-da-senha';
import { hojeISO } from '../../../common/data';
import { sqlUnidade } from '../../../common/filtro-unidade';
import { chaveTelefone, sqlChaveTelefone, telefoneCadastro } from '../../../common/telefone-chave';
import { estadoDaPausa } from '../../whatsapp/robo-pausa';
import { sqlConversaNaJanela } from '../../whatsapp/janela-da-conversa';
import { WhatsappCloudService } from '../../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../../whatsapp/whatsapp.service';
import { menuNumerado } from '../../whatsapp/robo-resposta.service';
import { paginaDaLinha } from '../vagas';
import { vagasEmOrdem } from '../../../common/vagas-em-ordem';
import { soltarOConvite } from '../../vagas-em-ordem/ganchos-das-vagas';
import {
  ANOS_DA_DECISAO,
  BOTAO_EXPLICACAO,
  DECISAO_ROTULO,
  DadosDoRetorno,
  Decisao,
  MOTIVO_ROTULO,
  MotivoDoNao,
  PedidoDeDecisao,
  SITUACOES_QUE_DECIDEM,
  TRAVADO_PELA_IDADE,
  entraNaNoite,
  escalaDaDecisao,
  lerDecisao,
  linkDoRetorno,
  mesmaDecisao,
  situacaoDepoisDaDecisao,
  textoDoRetorno,
  travadoPelaIdade,
} from './decisao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A DECISÃO SOBRE O CANDIDATO (frente 1 da contratação, mig 580/581). Só presidente e gerente, com o PRÓPRIO PIN, e só na
// nuvem (o módulo de vagas nem sobe no servidor da loja). As recusas de regra saem ANTES da vez do PIN e de qualquer gravação
// (V86); a gravação é uma transação só (a decisão, a ficha, o histórico e a auditoria); o retorno ao candidato sai DEPOIS do
// commit, fora da transação (V167), e nunca derruba a resposta.

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O rótulo da situação nas recusas (os mesmos nomes da tela). */
const SITUACAO_NA_RECUSA: Record<string, string> = {
  pre_entrevista: 'Em pré-entrevista',
  aprovado: 'Aprovado',
  contratado: 'Contratado',
  reprovado: 'Não seguiu',
};

/** A ficha lida para decidir: a ficha, a decisão gravada dela e a idade mínima da página da loja. */
interface FichaParaDecidir {
  id: string;
  tenant_id: string;
  unidade_id: string;
  nome: string | null;
  telefone: string | null;
  situacao: string;
  maior_de_18: boolean | null;
  turno: string | null;
  banco_aceito_em: string | null;
  banco_cancelado_em: string | null;
  decisao_id: string | null;
  d_decisao: string | null;
  d_motivo: string | null;
  d_vaga_id: string | null;
  d_retorno: string | null;
  d_em: string | null;
  d_quem: string | null;
  /** Já tem decisão que vale: gravada e sem outra pré-entrevista concluída depois dela. */
  decidida: boolean;
  idade_minima: number | null;
}

interface VagaParaDecidir {
  id: string;
  escala: string;
  entrada: string;
  saida: string;
  funcao_nome: string;
}

/** O que a decisão grava e devolve. */
export interface DecisaoGravada {
  id: string;
  decisao: Decisao;
  motivo: MotivoDoNao | null;
  vagaId: string | null;
  situacao: string;
  decididoPorNome: string | null;
  retorno: string | null;
}

@Injectable()
export class DecisaoService {
  private readonly log = new Logger('DecisaoDoCandidato');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly cloud: WhatsappCloudService,
    private readonly whatsapp: WhatsappService,
  ) {}

  /**
   * `POST /vagas/candidatos/:id/decisao`. A ordem importa: (1) o corpo (V158); (2) a ficha e as regras, sem gravar nada — a
   * recusa de regra não gasta a vez do PIN; (3) o PIN da pessoa logada, com a vez reservada ANTES (V98) fora da transação;
   * (4) a transação, que trava a ficha e confere TUDO de novo (o duplo toque devolve a decisão gravada — V149); (5) o retorno.
   */
  async decidir(user: AuthUser, unidade: string | null, id: string, dto: unknown) {
    const pedido = lerDecisao(dto);
    // V96: a porta já tem `@Roles`; o serviço confere o nível de novo (quem chama por outro caminho não passa).
    if (!(NIVEIS_DA_PLATAFORMA as readonly string[]).includes(String(user.categoria))) {
      throw new ForbiddenException('Só o presidente e o gerente decidem sobre o candidato.');
    }
    if (!UUID.test(String(id))) throw new NotFoundException('Ficha não encontrada.');

    // (2) as regras, sem gravar.
    const antes = await this.lerFicha(this.db, user.tenantId, unidade, id, false);
    const vagaAntes = await this.lerVaga(this.db, antes, pedido, false);
    this.conferir(antes, vagaAntes, pedido);

    // (3) o PIN da própria pessoa.
    const chave = chaveDeQuemPede(user.tenantId, user.colaboradorId);
    const vez = await reservarTentativa(this.db, 'confirmacao', chave, REGUA_DA_CONFIRMACAO);
    if (!vez.reservou) throw recusaDaConfirmacaoTravada(vez.travadaAte);
    const quem = await autorizarPorPinDoUsuario(this.db, user.tenantId, user.colaboradorId, pedido.pin, NIVEIS_DA_PLATAFORMA);
    await zerarTentativas(this.db, 'confirmacao', chave);

    // (4) a transação.
    const r = await this.db.transaction(async (tx: any) => {
      const c = await this.lerFicha(tx, user.tenantId, unidade, id, true);
      const vaga = await this.lerVaga(tx, c, pedido, true);
      const repetida = this.conferir(c, vaga, pedido);
      if (repetida) return { repetida: true as const, c };
      const nova = situacaoDepoisDaDecisao(pedido.decisao, { aceitoEm: c.banco_aceito_em, canceladoEm: c.banco_cancelado_em });
      const [d] = linhas(
        await tx.execute(sql`
        insert into candidato_decisao (tenant_id, unidade_id, candidato_id, candidato_nome, telefone, decisao, motivo, vaga_id,
                                       decidido_por, decidido_por_nome, expurgo_em)
        values (${c.tenant_id}, ${c.unidade_id}, ${c.id}, ${c.nome}, ${c.telefone}, ${pedido.decisao}, ${pedido.motivo},
                ${pedido.vagaId}, ${quem.id}, ${quem.nome},
                (${hojeISO()}::date + make_interval(years => ${ANOS_DA_DECISAO}::int))::date)
        returning id`),
      );
      await tx.execute(sql`
        update candidato
           set decisao = ${pedido.decisao}, decisao_id = ${d.id}, situacao = ${nova},
               vaga_id = ${escalaDaDecisao(pedido.decisao) ? sql`${pedido.vagaId}::uuid` : sql`vaga_id`},
               atualizado_em = clock_timestamp()
         where id = ${c.id} and tenant_id = ${c.tenant_id}`);
      // Quem não segue não ocupa mais o horário de entrevista que escolheu pelo link.
      if (pedido.decisao === 'nao_seguir' && vagasEmOrdem()) await soltarOConvite(tx, c.tenant_id, [c.id], new Date());
      const texto =
        pedido.decisao === 'nao_seguir'
          ? `Decisão: não seguir — ${MOTIVO_ROTULO[pedido.motivo as MotivoDoNao]}.`
          : `Decisão: seguir — ${DECISAO_ROTULO[pedido.decisao]}${vaga ? ` (${vaga.funcao_nome})` : ''}.`;
      await tx.execute(sql`
        insert into candidato_evento (candidato_id, tenant_id, tipo, de, para, texto, autor_id, autor_nome)
        values (${c.id}, ${c.tenant_id}, 'decisao', ${c.situacao}, ${nova}, ${texto}, ${quem.id}, ${quem.nome})`);
      await this.auditoria.registrarNaTransacao(tx, {
        tenantId: c.tenant_id,
        unidadeId: c.unidade_id,
        atorId: quem.id,
        atorPerfil: user.categoria,
        tipo: 'pessoas',
        acao: 'candidato.decisao',
        entidadeTipo: 'candidato',
        entidadeId: c.id,
        detalhe: { decisao: pedido.decisao, motivo: pedido.motivo, vagaId: pedido.vagaId, de: c.situacao, para: nova, decisaoId: d.id },
        origem: 'web',
      });
      return { repetida: false as const, decisaoId: String(d.id), situacao: nova, c };
    });

    if (r.repetida) {
      return {
        ok: true,
        repetida: true,
        decisao: {
          id: String(r.c.decisao_id),
          decisao: r.c.d_decisao as Decisao,
          motivo: (r.c.d_motivo as MotivoDoNao) ?? null,
          vagaId: r.c.d_vaga_id ?? null,
          situacao: r.c.situacao,
          decididoPorNome: r.c.d_quem,
          retorno: r.c.d_retorno,
        } satisfies DecisaoGravada,
      };
    }
    // (5) o retorno, depois do commit (V167). Nunca derruba a resposta: o que não saiu fica marcado na decisão.
    let retorno: string | null = null;
    try {
      retorno = await this.enviarRetorno(user.tenantId, r.decisaoId);
    } catch (e: any) {
      this.log.error(`Retorno da decisão ${r.decisaoId} não saiu: ${e?.message ?? e}`, e?.stack);
    }
    return {
      ok: true,
      repetida: false,
      decisao: {
        id: r.decisaoId,
        decisao: pedido.decisao,
        motivo: pedido.motivo,
        vagaId: pedido.vagaId,
        situacao: r.situacao,
        decididoPorNome: quem.nome,
        retorno,
      } satisfies DecisaoGravada,
    };
  }

  /** A ficha para decidir, da empresa e da loja de quem decide (V4/V48), com a decisão gravada e a idade mínima da página. */
  private async lerFicha(db: any, tenantId: string, unidade: string | null, id: string, travar: boolean): Promise<FichaParaDecidir> {
    const [c] = linhas(
      await db.execute(sql`
      select c.id, c.tenant_id, c.unidade_id, c.nome, c.telefone, c.situacao, c.maior_de_18, c.turno,
             c.banco_aceito_em, c.banco_cancelado_em, c.decisao_id,
             d.decisao as d_decisao, d.motivo as d_motivo, d.vaga_id as d_vaga_id, d.retorno as d_retorno,
             d.decidido_em as d_em, d.decidido_por_nome as d_quem,
             (d.id is not null and (c.pre_concluida_em is null or c.pre_concluida_em <= d.decidido_em)) as decidida,
             (select vp.idade_minima from vaga_pagina vp where vp.tenant_id = c.tenant_id and vp.unidade_id = c.unidade_id) as idade_minima
        from candidato c
        left join candidato_decisao d on d.id = c.decisao_id and d.tenant_id = c.tenant_id
       where c.id = ${id}::uuid and c.tenant_id = ${tenantId} ${sqlUnidade('c.unidade_id', unidade)}
      ${travar ? sql`for update of c` : sql``}`),
    );
    if (!c) throw new NotFoundException('Ficha não encontrada.');
    return c as FichaParaDecidir;
  }

  /** A vaga CLT escolhida: da MESMA empresa e da loja da ficha, aberta e da escala da decisão. Na transação, segura a vaga. */
  private async lerVaga(db: any, c: FichaParaDecidir, pedido: PedidoDeDecisao, travar: boolean): Promise<VagaParaDecidir | null> {
    const escala = escalaDaDecisao(pedido.decisao);
    if (!escala) return null;
    const [v] = linhas(
      await db.execute(sql`
      select v.id, v.escala, v.entrada::text as entrada, v.saida::text as saida, v.funcao_nome
        from vaga v
       where v.id = ${pedido.vagaId}::uuid and v.tenant_id = ${c.tenant_id} and v.unidade_id = ${c.unidade_id}
         and v.situacao = 'aberta' and v.escala = ${escala}
      ${travar ? sql`for share of v` : sql``}`),
    );
    if (!v) throw new BadRequestException({ message: `Nenhuma vaga CLT ${escala} aberta nesta loja com essa escolha.`, code: 'DECISAO_SEM_VAGA', campo: 'vagaId' });
    return v as VagaParaDecidir;
  }

  /**
   * As regras da decisão, iguais fora e dentro da transação. Devolve `true` quando o pedido repete a decisão já gravada (o
   * duplo toque — V149); lança a recusa (409 para o que já foi decidido ou ainda não pode, 400 para a escolha que não vale).
   */
  private conferir(c: FichaParaDecidir, vaga: VagaParaDecidir | null, pedido: PedidoDeDecisao): boolean {
    if (c.decidida) {
      if (mesmaDecisao({ decisao: String(c.d_decisao), motivo: c.d_motivo, vagaId: c.d_vaga_id }, pedido)) return true;
      throw new ConflictException({
        message: 'A decisão sobre esta ficha já foi gravada e não volta atrás. Uma decisão nova só depois de outra pré-entrevista.',
        code: 'DECISAO_JA_GRAVADA',
      });
    }
    if (!(SITUACOES_QUE_DECIDEM as readonly string[]).includes(c.situacao)) {
      throw new ConflictException({
        message:
          c.situacao === 'pre_entrevista'
            ? 'A pré-entrevista ainda não terminou: a decisão vem depois da última resposta.'
            : `A ficha está em "${SITUACAO_NA_RECUSA[c.situacao] ?? c.situacao}": a decisão vale só para fichas em Novo, Em análise, Entrevista ou Banco de talentos.`,
        code: 'DECISAO_FORA_DA_SITUACAO',
      });
    }
    const travado = travadoPelaIdade({
      maiorDe18: c.maior_de_18,
      turno: c.turno,
      idadeMinima: c.idade_minima ?? paginaDaLinha(null).idadeMinima,
      vagaNaNoite: vaga ? entraNaNoite(vaga.entrada, vaga.saida) : false,
    });
    if (travado && !(pedido.decisao === 'nao_seguir' && pedido.motivo === 'impedimento_legal')) {
      throw new BadRequestException({ message: `${TRAVADO_PELA_IDADE}: só "Não seguir" com "Impedimento legal".`, code: 'DECISAO_TRAVADA_IDADE' });
    }
    return false;
  }

  // ── o retorno ao candidato ────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Manda o retorno da decisão no WhatsApp e grava o resultado em `candidato_decisao.retorno`. Só uma vez por decisão (a vez
   * marcada `enviando` antes, condicional). Sem mandar: alguém da equipe na conversa (`equipe_na_conversa`) ou fora da janela
   * de 24 h (`fora_da_janela` — a ficha mostra o link `wa.me` com o texto pronto). Devolve a situação do retorno.
   */
  async enviarRetorno(tenantId: string, decisaoId: string): Promise<string | null> {
    const [dados] = await lerDadosDoRetorno(this.db, tenantId, [decisaoId]);
    if (!dados || dados.retorno) return dados?.retorno ?? null;
    const marcar = async (retorno: string, de: string | null): Promise<boolean> => {
      const r = linhas(
        await this.db.execute(sql`
        update candidato_decisao set retorno = ${retorno}, retorno_em = clock_timestamp()
         where id = ${decisaoId}::uuid and tenant_id = ${tenantId}
           and ${de === null ? sql`retorno is null` : sql`retorno = ${de}`}
        returning id`),
      );
      return r.length > 0;
    };
    const tel = telefoneCadastro(dados.telefone);
    if (!tel) {
      await marcar('falhou', null);
      return 'falhou';
    }
    // Alguém da equipe está na conversa (o robô calado): a pessoa decide como dar a notícia.
    let pausado = false;
    try {
      pausado = (await estadoDaPausa(this.db, tenantId, `55${tel}`)).pausado;
    } catch (e: any) {
      this.log.warn(`Retorno da decisão ${decisaoId}: não deu para ler a pausa do robô (${e?.code ?? e?.message ?? e}); segue sem ela.`);
    }
    if (pausado) {
      await marcar('equipe_na_conversa', null);
      return 'equipe_na_conversa';
    }
    const canal = await this.canalNaJanela(tenantId, tel);
    if (!canal) {
      await marcar('fora_da_janela', null);
      return 'fora_da_janela';
    }
    if (!(await marcar('enviando', null))) return null;
    const texto = textoDoRetorno(dados.retorno_dados);
    const naoSeguir = dados.retorno_dados.decisao === 'nao_seguir';
    try {
      if (canal.tipo === 'cloud') {
        if (naoSeguir) await this.cloud.enviarOpcoes(tenantId, canal.para, texto, [{ ...BOTAO_EXPLICACAO }]);
        else await this.cloud.enviarTexto(tenantId, canal.para, texto);
      } else {
        await this.whatsapp.enviar(tenantId, canal.para, naoSeguir ? menuNumerado(texto, [{ ...BOTAO_EXPLICACAO }]) : texto);
      }
    } catch (e: any) {
      this.log.warn(`Retorno da decisão ${decisaoId} falhou no envio: ${e?.message ?? e}`);
      await marcar('falhou', 'enviando');
      return 'falhou';
    }
    await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`
        update candidato_decisao set retorno = 'enviado', retorno_em = clock_timestamp()
         where id = ${decisaoId}::uuid and tenant_id = ${tenantId} and retorno = 'enviando'`);
      if (dados.candidato_id)
        await tx.execute(sql`
          insert into candidato_evento (candidato_id, tenant_id, tipo, texto)
          values (${dados.candidato_id}, ${tenantId}, 'comunicacao', 'Retorno da decisão enviado pelo WhatsApp.')`);
    });
    return 'enviado';
  }

  /**
   * Por onde o retorno pode sair agora, sem modelo da Meta. API oficial: a conversa aberta nas últimas 24 h (a regra do
   * "Chegou tudo certo?", pelo índice). Conexão por QR Code (Evolution): a pessoa falou com a loja nas últimas 24 h na
   * pré-entrevista — a conversa da Evolution não fica guardada no Regem; fora disso, o retorno vai pelo link (mais seguro
   * para o número da loja do que mensagem fria). Sem configuração do WhatsApp: fora da janela.
   */
  protected async canalNaJanela(tenantId: string, tel: string): Promise<{ tipo: 'cloud' | 'evolution'; para: string } | null> {
    const [cfg] = linhas(
      await this.db.execute(sql`
      select provedor, coalesce(wa_cloud_phone_id, '') as phone_id
        from cardapio_config where tenant_id = ${tenantId} and unidade_id is null limit 1`),
    );
    if (!cfg) return null;
    const chave = chaveTelefone(tel);
    if (!chave) return null;
    if (cfg.provedor === 'cloud') {
      if (!cfg.phone_id) return null;
      const [j] = linhas(
        await this.db.execute(sql`
        select conversa.para from (select ${tenantId}::uuid as tenant_id, ${chave}::text as chave) b
        join ${sqlConversaNaJanela(sql`b.tenant_id`, sql`b.chave`)} conversa on true`),
      );
      return j?.para ? { tipo: 'cloud', para: String(j.para) } : null;
    }
    const [p] = linhas(
      await this.db.execute(sql`
      select 1 as ok from pre_entrevista p
       where p.tenant_id = ${tenantId} and ${sqlChaveTelefone(sql`p.telefone`)} = ${chave}
         and p.atividade_em > now() - interval '24 hours'
       limit 1`),
    );
    return p ? { tipo: 'evolution', para: `55${tel}` } : null;
  }
}

/** O que o retorno de uma decisão precisa, lido do banco (o texto sai sempre igual: no envio e no link da ficha). */
export interface LinhaDoRetorno {
  id: string;
  candidato_id: string | null;
  telefone: string | null;
  retorno: string | null;
  retorno_dados: DadosDoRetorno;
}

/**
 * Lê as decisões com o que o texto do retorno usa: a ficha (nome, turno, banco), a loja, a função (a da vaga CLT ou a
 * primeira da ficha pelo nome da página) e quem decidiu (o nome e o nível de agora). A empresa na junção das duas pontas.
 */
export async function lerDadosDoRetorno(db: any, tenantId: string, ids: string[]): Promise<LinhaDoRetorno[]> {
  const validos = ids.filter((x) => UUID.test(String(x)));
  if (!validos.length) return [];
  const rs = linhas(
    await db.execute(sql`
    select d.id, d.candidato_id, d.telefone, d.retorno, d.decisao, d.motivo, d.decidido_por_nome,
           coalesce(c.nome, d.candidato_nome) as nome, c.turno, c.maior_de_18, c.funcoes,
           c.banco_aceito_em, c.banco_cancelado_em,
           u.nome as loja, v.funcao_nome as vaga_funcao, v.entrada::text as vaga_entrada, v.saida::text as vaga_saida,
           coalesce(pa.nivel, f.categoria::text) as nivel_de_quem,
           vp.idade_minima, vp.funcoes as pagina_funcoes
      from candidato_decisao d
      join unidade u on u.id = d.unidade_id and u.tenant_id = d.tenant_id
      left join candidato c on c.id = d.candidato_id and c.tenant_id = d.tenant_id
      left join vaga v on v.id = d.vaga_id and v.tenant_id = d.tenant_id
      left join colaborador q on q.id = d.decidido_por and q.tenant_id = d.tenant_id
      left join perfil_acesso pa on pa.id = q.perfil_acesso_id
      left join funcao f on f.id = q.funcao_id
      left join vaga_pagina vp on vp.tenant_id = d.tenant_id and vp.unidade_id = d.unidade_id
     where d.tenant_id = ${tenantId} and d.id in (${sql.join(validos.map((x) => sql`${x}::uuid`), sql`, `)})`),
  );
  return rs.map((l: any) => {
    const pagina = paginaDaLinha(l.pagina_funcoes ? { funcoes: l.pagina_funcoes, idade_minima: l.idade_minima } : null);
    const primeira = Array.isArray(l.funcoes) ? l.funcoes[0] : null;
    const funcao = l.vaga_funcao ?? (primeira ? (pagina.funcoes.find((f) => f.codigo === primeira)?.nome ?? null) : null);
    const vagaDaNoite = l.vaga_entrada ? entraNaNoite(l.vaga_entrada, l.vaga_saida) : false;
    const travado = travadoPelaIdade({
      maiorDe18: l.maior_de_18,
      turno: l.turno,
      idadeMinima: l.idade_minima ?? pagina.idadeMinima,
      vagaNaNoite: vagaDaNoite,
    });
    return {
      id: String(l.id),
      candidato_id: l.candidato_id ? String(l.candidato_id) : null,
      telefone: l.telefone,
      retorno: l.retorno,
      retorno_dados: {
        decisao: l.decisao,
        motivo: l.motivo,
        nome: l.nome,
        loja: String(l.loja ?? 'loja'),
        funcao,
        turno: l.turno,
        quem: { nome: l.decidido_por_nome, nivel: l.nivel_de_quem },
        noBanco: !!l.banco_aceito_em && !l.banco_cancelado_em,
        travado,
        vagaDaNoite,
      },
    };
  });
}

/** O link `wa.me` do retorno que não saiu (fora da janela, equipe na conversa, falhou). Saiu ou está saindo: sem link. */
export function linkDaLinha(l: LinhaDoRetorno): string | null {
  if (l.retorno === 'enviado' || l.retorno === 'enviando') return null;
  return linkDoRetorno(l.telefone, textoDoRetorno(l.retorno_dados), l.retorno_dados.decisao);
}
