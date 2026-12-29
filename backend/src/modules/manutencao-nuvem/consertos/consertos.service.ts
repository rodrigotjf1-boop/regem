import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { uuidDeChave } from '../../../common/id-deterministico';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { type AparelhoLido, lerAparelhos } from '../../manutencao/manutencao-dados';
import {
  conferirDia,
  conflito,
  cortar,
  type Executor,
  type Gravado,
  instante,
  linhas,
  naoAchei,
  outraNoLugar,
  podeMudar,
  proibido,
  recusar,
  TEXTOS,
} from '../../manutencao/manutencao.comum';
import type { ConsertoDto, DecisaoDto, DesfazerAnotacaoDto, PrecoDeUmNovoDto } from '../dto/manutencao-nuvem.dto';
import { acharAparelho, type LojaNaNuvem, lojasNaNuvem, naTrilha, semValores, veValoresNa } from '../manutencao-nuvem.comum';
import { porQueNaoPede } from '../orcamentos/orcamentos.regras';
import { lerNaConta } from './aparelhos-na-conta';
import { type AnotacaoLida, asQueValem, type Decisao, lerAnotacoes, type TipoDaAnotacao, versaoDaHistoria } from './consertos.leitura';
import { telaDoConserto, telaDosConsertos } from './consertos.tela';
import { inicioDosDoisAnos } from './conta-da-troca';

/** Uma linha pronta para gravar. */
interface Linha {
  id: string;
  tipo: TipoDaAnotacao;
  dia?: string;
  valorCentavos?: number | null;
  peca?: string | null;
  pedidoId?: string | null;
  decisao?: Decisao;
  pct?: number;
  desfazId?: string;
}

/** O que a conferência tem na mão: o aparelho seguro, a loja dele e tudo o que já foi anotado. */
interface Onde {
  tx: Executor;
  aparelho: AparelhoLido;
  loja: LojaNaNuvem;
  anotacoes: readonly AnotacaoLida[];
  ve: boolean;
}

interface Pedido {
  tipo: TipoDaAnotacao;
  acao: string;
  id: string;
  versao: string;
  /** A mesma anotação, repetida pela rede ou por dois toques? */
  mesma: (ja: AnotacaoLida, ve: boolean) => boolean;
  /** Toda recusa sai daqui. As linhas entram nesta ordem; a última é a do pedido. */
  conferir: (o: Onde) => Promise<{ linhas: Linha[]; detalhe: Record<string, unknown> }>;
}

const DE_ANTES_DOS_DOIS_ANOS = 'Guardado. É de mais de 2 anos atrás: fica na história e não entra na conta.';

/**
 * O QUE O APARELHO JÁ CUSTOU (M2; MT-7): o conserto com a peça e o preço, o preço de um novo igual, a decisão da pessoa e o desfazer. Só
 * acréscimo: errou, entra uma linha que desfaz. Anotar o conserto é de quem está na loja com a permissão da manutenção; o preço e a decisão,
 * de quem vê valores. O Regem faz a conta e nunca diz para trocar.
 */
@Injectable()
export class ConsertosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Tarefas › Manutenção › Aparelhos: a coluna dos consertos, "Repete defeito" e a conta. */
  async lista(u: AuthUser, unidade: string | null, agora = Date.now()) {
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    const aparelhos = (await lerAparelhos(this.db, u.tenantId, lojas.map((l) => l.id))).filter((a) => a.emUso);
    return telaDosConsertos(lojas, await lerNaConta(this.db, u.tenantId, lojas, aparelhos, agora), (l) => veValoresNa(u, l));
  }

  /** A ficha de um aparelho, também o que está fora de uso. */
  async ficha(u: AuthUser, unidade: string | null, id: string, agora = Date.now()) {
    const { aparelho, loja } = await acharAparelho(this.db, u.tenantId, await lojasNaNuvem(this.db, u, unidade, agora), id);
    const [a] = await lerNaConta(this.db, u.tenantId, [loja], [aparelho], agora, true);
    return telaDoConserto(a, { ve: veValoresNa(u, loja), quem: { id: u.colaboradorId ?? null, muda: podeMudar(u) }, podePedir: porQueNaoPede(u, loja.nuvem.quemManda) === null });
  }

  // ───────────────────────────────────────────── anotar ─────────────────────────────

  /** Grava: o escopo, a repetição, a versão que a pessoa viu, as conferências e as linhas, nesta ordem e com o aparelho seguro. */
  private async anotar(u: AuthUser, unidade: string | null, aparelhoId: string, p: Pedido, agora: number): Promise<{ repetido: boolean; loja: LojaNaNuvem }> {
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    const id = p.id.toLowerCase();
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const { aparelho, loja } = await acharAparelho(tx, u.tenantId, lojas, aparelhoId, true);
        const anotacoes = (await lerAnotacoes(tx, u.tenantId, [aparelho.id])).get(aparelho.id)!;
        const ve = veValoresNa(u, loja);
        const ja = anotacoes.find((a) => a.id === id);
        // Repetir é da mesma pessoa. A de outra com este id é recusada sem comparar: a resposta diria o que está gravado.
        if (ja && ja.tipo === p.tipo && ja.por === (u.colaboradorId ?? null) && p.mesma(ja, ve)) return { repetido: true, loja };
        if (ja) throw outraNoLugar('ANOTACAO_JA_GRAVADA');
        if (versaoDaHistoria(anotacoes) !== p.versao) throw conflito('Alguém anotou neste aparelho enquanto você olhava. Confira como está agora e tente de novo.', 'HISTORIA_MUDOU');
        const { linhas: novas, detalhe } = await p.conferir({ tx, aparelho, loja, anotacoes, ve });
        for (const n of novas) {
          const criada = linhas(
            await tx.execute(sql`
              insert into aparelho_anotacao (id, tenant_id, unidade_id, aparelho_id, tipo, dia, valor_centavos, peca, pedido_id, decisao, pct, desfaz_id, por, por_nome, criado_em)
              values (${n.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${aparelho.id}::uuid, ${n.tipo}, ${n.dia ?? null}::date, ${n.valorCentavos ?? null}::int, ${n.peca ?? null}::text,
                      ${n.pedidoId ?? null}::uuid, ${n.decisao ?? null}::text, ${n.pct ?? null}::int, ${n.desfazId ?? null}::uuid, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}::text,
                      ${instante(agora)})
              on conflict (id) do nothing returning id`),
          );
          if (!criada.length) throw outraNoLugar('ANOTACAO_JA_GRAVADA');
        }
        await naTrilha(this.auditoria, tx, u, { lojaId: loja.id, entidade: 'aparelho', id: aparelho.id, acao: p.acao, detalhe: { aparelho: aparelho.nome, ...detalhe } });
        return { repetido: false, loja };
      }),
    );
  }

  /** A anotação que se quer tirar: existe, vale, e é da conta desta pessoa mexer nela. */
  private alvo(u: AuthUser, o: Onde, id: string): AnotacaoLida {
    const alvo = o.anotacoes.find((a) => a.id === id);
    if (!alvo || alvo.tipo === 'desfez') throw naoAchei(TEXTOS.naoAcheiRegistro, 'ANOTACAO_NAO_ENCONTRADA');
    if (alvo.tipo !== 'conserto' && !o.ve) throw semValores();
    if (!podeMudar(u) && alvo.por !== (u.colaboradorId ?? null)) throw proibido('Quem mexe é quem anotou, o gerente da loja ou o presidente.', 'SEM_ACESSO');
    if (!asQueValem(o.anotacoes).includes(alvo)) throw conflito('Esta anotação já foi desfeita.', 'JA_DESFEITA');
    return alvo;
  }

  /** O conserto feito: o dia, a peça e quanto custou (sem o valor = "não sei"). `noLugarDe` corrige uma anotação, na mesma gravação. */
  async conserto(u: AuthUser, unidade: string | null, aparelhoId: string, dto: ConsertoDto, agora = Date.now()): Promise<Gravado> {
    const id = dto.id.toLowerCase();
    const peca = dto.peca === undefined ? null : cortar(dto.peca, 120);
    const pedidoId = dto.pedidoId?.toLowerCase() ?? null;
    const noLugarDe = dto.noLugarDe?.toLowerCase() ?? null;
    const { repetido, loja } = await this.anotar(
      u,
      unidade,
      aparelhoId,
      {
        tipo: 'conserto',
        acao: noLugarDe ? 'corrigiu_conserto_do_aparelho' : 'anotou_conserto_do_aparelho',
        id,
        versao: dto.versao,
        // Quem não vê valores não os mandou: o que está gravado pode ser o preço que outra pessoa pôs.
        mesma: (ja, ve) => ja.dia === dto.dia && ja.peca === peca && ja.pedidoId === pedidoId && (!ve || ja.valorCentavos === (dto.valorCentavos ?? null)),
        conferir: async (o) => {
          if (dto.valorCentavos !== undefined && !o.ve) throw semValores();
          const dia = conferirDia(dto.dia, o.loja.hoje);
          const antes = noLugarDe ? this.alvo(u, o, noLugarDe) : null;
          if (antes && antes.tipo !== 'conserto') recusar('Só o conserto se corrige. O preço de um novo, informe de novo.', 'NAO_E_CONSERTO');
          if (pedidoId) await this.conferirPedido(o, u.tenantId, pedidoId, noLugarDe);
          const valorCentavos = o.ve ? (dto.valorCentavos ?? null) : (antes?.valorCentavos ?? null);
          return {
            linhas: [
              ...(antes ? [{ id: uuidDeChave('aparelho_anotacao', u.tenantId, id, 'desfez'), tipo: 'desfez' as const, desfazId: antes.id }] : []),
              { id, tipo: 'conserto', dia, valorCentavos, peca, pedidoId },
            ],
            detalhe: { dia, peca, comValor: valorCentavos !== null, ...(antes ? { antes: { dia: antes.dia, peca: antes.peca } } : {}) },
          };
        },
      },
      agora,
    );
    return { id, repetido, texto: dto.dia < inicioDosDoisAnos(loja.hoje) ? DE_ANTES_DOS_DOIS_ANOS : 'Guardado. Entra na conta dos 2 anos deste aparelho.' };
  }

  /** Um conserto por pedido, e o pedido é deste aparelho. O cancelado não é conserto. */
  private async conferirPedido(o: Onde, tenantId: string, pedidoId: string, menos: string | null): Promise<void> {
    const [p] = linhas(
      await o.tx.execute(sql`
        select 1 as ha from pedido_manutencao
         where id = ${pedidoId}::uuid and tenant_id = ${tenantId}::uuid and aparelho_id = ${o.aparelho.id}::uuid and status <> 'cancelado' and deleted_at is null`),
    );
    if (!p) recusar('Este pedido não é deste aparelho. Escolha de novo.', 'PEDIDO_DE_OUTRO');
    if (asQueValem(o.anotacoes).some((a) => a.pedidoId === pedidoId && a.id !== menos))
      throw conflito('O conserto deste pedido já está anotado. Se está errado, corrija aquele.', 'PEDIDO_JA_ANOTADO');
  }

  /** Quanto custa um novo igual, dito por uma pessoa com o dia. O Regem não estima. */
  async precoDeUmNovo(u: AuthUser, unidade: string | null, aparelhoId: string, dto: PrecoDeUmNovoDto, agora = Date.now()): Promise<Gravado> {
    const id = dto.id.toLowerCase();
    const { repetido } = await this.anotar(
      u,
      unidade,
      aparelhoId,
      {
        tipo: 'preco_novo',
        acao: 'informou_preco_de_um_novo',
        id,
        versao: dto.versao,
        mesma: (ja, ve) => ve && ja.dia === dto.dia && ja.valorCentavos === dto.valorCentavos,
        conferir: async (o) => {
          if (!o.ve) throw semValores();
          this.conferirEmUso(o);
          const dia = conferirDia(dto.dia, o.loja.hoje);
          return { linhas: [{ id, tipo: 'preco_novo', dia, valorCentavos: dto.valorCentavos }], detalhe: { dia } };
        },
      },
      agora,
    );
    return { id, repetido, texto: 'Guardado. A conta foi feita com este preço.' };
  }

  /** "Vou consertar" ou "Vou trocar": a decisão é da pessoa, e fica com a conta que ela viu. */
  async decisao(u: AuthUser, unidade: string | null, aparelhoId: string, dto: DecisaoDto, agora = Date.now()): Promise<Gravado> {
    const id = dto.id.toLowerCase();
    const { repetido } = await this.anotar(
      u,
      unidade,
      aparelhoId,
      {
        tipo: 'decisao',
        acao: dto.decisao === 'trocar' ? 'decidiu_trocar_o_aparelho' : 'decidiu_consertar_o_aparelho',
        id,
        versao: dto.versao,
        mesma: (ja, ve) => ve && ja.decisao === dto.decisao && ja.pct === dto.pct,
        conferir: async (o) => {
          if (!o.ve) throw semValores();
          this.conferirEmUso(o);
          const [a] = await lerNaConta(o.tx, u.tenantId, [o.loja], [o.aparelho], agora);
          if (a.conta.pct === null) recusar('Falta quanto custa um novo igual. Informe antes de decidir.', 'SEM_PRECO_DE_UM_NOVO');
          if (a.conta.pct !== dto.pct) throw conflito(`A conta mudou: agora está em ${a.conta.pct}% do preço de um novo. Confira e decida de novo.`, 'CONTA_MUDOU');
          return { linhas: [{ id, tipo: 'decisao', dia: o.loja.hoje, decisao: dto.decisao, pct: dto.pct }], detalhe: { decisao: dto.decisao } };
        },
      },
      agora,
    );
    return {
      id,
      repetido,
      texto: dto.decisao === 'trocar' ? 'Anotado. Quando o novo chegar, cadastre e tire este de uso: a agenda dele sai junto.' : 'Anotado. A pergunta só volta se a conta subir mais.',
    };
  }

  private conferirEmUso(o: Onde): void {
    if (!o.aparelho.emUso) throw conflito('Este aparelho está fora de uso.', 'FORA_DE_USO');
  }

  /** Desfaz quem anotou, o gerente da loja ou o presidente; o preço de um novo e a decisão, só quem vê valores. */
  async desfazer(u: AuthUser, unidade: string | null, aparelhoId: string, dto: DesfazerAnotacaoDto, agora = Date.now()): Promise<Gravado> {
    const id = dto.id.toLowerCase();
    const alvoId = dto.anotacaoId.toLowerCase();
    const { repetido } = await this.anotar(
      u,
      unidade,
      aparelhoId,
      {
        tipo: 'desfez',
        acao: 'desfez_anotacao_do_aparelho',
        id,
        versao: dto.versao,
        mesma: (ja) => ja.desfazId === alvoId,
        conferir: async (o) => {
          const alvo = this.alvo(u, o, alvoId);
          return { linhas: [{ id, tipo: 'desfez', desfazId: alvo.id }], detalhe: { desfez: alvo.tipo, dia: alvo.dia, peca: alvo.peca } };
        },
      },
      agora,
    );
    return { id, repetido, texto: 'Desfeito. A conta voltou ao que era antes desta anotação.' };
  }
}
