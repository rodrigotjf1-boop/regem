import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { semanaDe } from '../treino-equipe/contas-do-treino';
import { BaseDoSalaoService, type LojaNoSalao } from './base-do-salao.service';
import { lerCobrancas, type CobrancasLidas } from './cobrancas.leitura';
import { contasParaConferir, oQueONomeParece, ORDEM_DAS_COBRANCAS, quantas, regraDaCobranca, totalAMais, type Cobranca, type MarcaDoItem, type SituacaoDaCobranca, type TipoDeCobranca } from './contas-do-salao';
import { cadaItem, type DecisaoDto, type ItensDto } from './dto/salao.dto';
import { lerEquipe } from './equipe-e-turnos';
import { NaContaService } from './na-conta.service';
import { ultimosRecados, type RecadoDado } from './recados.leitura';
import { perguntaDaCobranca, sobreACobranca, sobreASemana } from './recados.textos';
import { ehCerta } from './regra-daqui';
import {
  aLojaDaGravacao, anotar, asLojasDe, ehPresidente, exigirDisponivel, exigirQueGrave, instanteDoApp, linhas, listaPg, mudouNoMeio, naoAchei, naVezDoSalao, pedidoUsado, podeGravar, quemFaz, recusar,
  type Executor,
} from './salao.comum';

/** As contas que a gaveta mostra, da mais nova à mais velha. O total vai ao lado. */
const CONTAS_NA_GAVETA = 30;
/** Os itens cujo nome lembra uma cobrança e que a loja ainda não disse o que são. */
const ITENS_QUE_PARECEM = 20;

export interface CobrancaNaTela {
  id: string;
  lojaId: string;
  loja: string;
  tipo: TipoDeCobranca;
  chave: string;
  situacao: SituacaoDaCobranca;
  nome: string;
  dia: string;
  /** "31 de 34 mesas", "14 contas". */
  quantas: string;
  totalDeContas: number;
  contas: { id: string; dia: string; hora: string; mesa: string | null }[];
  /** Em centavos. Só o presidente recebe: para os outros, nulo. */
  aMais: number | null;
  precos: Cobranca['precos'];
  oque: string;
  faz: string;
  item: Cobranca['item'];
  /** Até qual conta a pessoa viu: volta igual na decisão. */
  ate: string | null;
  decisao: Cobranca['decisao'];
  regra: { lei: string; norma: string; normaUrl: string | null } | null;
  /** O texto pronto da pergunta, depois do nome de quem recebe. */
  pergunta: string;
  /** A última pergunta sobre este caso. */
  perguntada: RecadoDado | null;
}
export interface LojaNasCobrancas {
  id: string;
  nome: string;
  contou: boolean;
  onde: string | null;
  versao: number;
  /** O que a loja já disse que cada item é, e os que o nome lembra uma cobrança. */
  itens: { id: string; nome: string; tipo: MarcaDoItem }[];
  parecem: { id: string; nome: string; parece: Exclude<MarcaDoItem, 'nada'> }[];
  /** O que está para conferir: quantos casos, em quantas contas, e quanto. */
  resumo: { casos: number; contas: number; aMais: number | null };
  /** Quem pode receber uma pergunta ou as cobranças para conferir. */
  equipe: { id: string; nome: string; funcao: string }[];
  /** As cobranças para conferir que já saíram nesta semana. */
  mandadas: RecadoDado | null;
}

/** AS COBRANÇAS QUE A REGRA NÃO DEIXA (fase ST2): as contas dos últimos 30 dias, o que a loja decidiu e o que cada item do cardápio é. Nada aqui mexe na conta de ninguém. */
@Injectable()
export class CobrancasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly naConta: NaContaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async aba(u: AuthUser, unidade: string | null) {
    exigirDisponivel();
    const lojas = await this.base.lojas(this.db, u.tenantId, await asLojasDe(this.db, u, unidade));
    const lidas = await lerCobrancas(this.db, u.tenantId, lojas);
    const nomes = await this.itensDasLojas(this.db, u.tenantId, lojas);
    const ids = lojas.map((l) => l.id);
    const equipe = await lerEquipe(this.db, u.tenantId, lojas);
    const perguntas = await ultimosRecados(this.db, u.tenantId, ids, 'pergunta');
    const mandadas = await ultimosRecados(this.db, u.tenantId, ids, 'cobrancas');
    const valores = ehPresidente(u);
    const ordem = new Map(lojas.map((l, i) => [l.id, i]));
    return {
      presidente: valores, podeGravar: podeGravar(u),
      lojas: lojas.map((l): LojaNasCobrancas => {
        const dela = lidas.find((x) => x.loja.id === l.id)?.cobrancas ?? [];
        const conferir = dela.filter((c) => c.situacao === 'conferir');
        return {
          id: l.id, nome: l.nome, contou: !!l.config.respostas, onde: l.onde, versao: l.config.versao, ...nomes.get(l.id)!,
          resumo: { casos: conferir.length, contas: contasParaConferir(dela), aMais: valores ? totalAMais(dela) : null },
          equipe: equipe.get(l.id)!.map(({ id, nome, funcao }) => ({ id, nome, funcao })),
          mandadas: mandadas.get(l.id, sobreASemana(semanaDe(l.hoje))),
        };
      }),
      // De cada loja a lista já vem na ordem certa: o que pede conferência primeiro, e a loja desempata.
      cobrancas: lidas
        .flatMap((x) => x.cobrancas.map((c) => cobrancaNaTela(x, c, valores, perguntas.get(x.loja.id, sobreACobranca(c.tipo, c.chave)))))
        .map((c, i) => ({ c, i }))
        .sort((a, b) => ORDEM_DAS_COBRANCAS[a.c.situacao] - ORDEM_DAS_COBRANCAS[b.c.situacao] || (a.c.dia < b.c.dia ? 1 : a.c.dia > b.c.dia ? -1 : 0) || ordem.get(a.c.lojaId)! - ordem.get(b.c.lojaId)! || a.i - b.i)
        .map(({ c }) => c),
    };
  }

  /** As cobranças de uma loja sem a pessoa: o Mister (fase ST5) lê daqui. */
  async paraMostrar(ex: Executor, tenantId: string, loja: { id: string; nome: string; fuso: string | null }): Promise<Cobranca[]> {
    const [lida] = await lerCobrancas(ex, tenantId, [await this.base.uma(ex, tenantId, loja)]);
    return lida?.cobrancas ?? [];
  }

  /** "Já resolvi" e "Não era erro". A decisão vale para as contas que a pessoa viu: se entrou outra no meio, ela confere de novo. */
  async decidir(u: AuthUser, unidade: string | null, d: DecisaoDto) {
    exigirDisponivel();
    exigirQueGrave(u);
    const motivo = d.motivo?.trim().replace(/\s+/g, ' ') || null;
    if (d.situacao === 'naoera' && !motivo) recusar('Diga o que aconteceu.', 'FALTA_O_MOTIVO');
    const vista = await aLojaDaGravacao(this.db, u, unidade, d.lojaId);
    const quem = quemFaz(u);
    await naVezDoSalao(this.db, u.tenantId, async (tx) => {
      const [ja] = linhas(await tx.execute(sql`select tenant_id::text as t, unidade_id::text as loja, tipo, chave, situacao, motivo from salao_cobranca where id = ${d.id}::uuid`));
      if (ja) {
        if (JSON.stringify([ja.t, ja.loja, ja.tipo, ja.chave, ja.situacao, ja.motivo]) !== JSON.stringify([u.tenantId, vista.id, d.tipo, d.chave, d.situacao, motivo])) throw pedidoUsado();
        return;
      }
      const loja = await this.base.uma(tx, u.tenantId, vista);
      const [lida] = await lerCobrancas(tx, u.tenantId, [loja]);
      const caso = lida?.cobrancas.find((c) => c.tipo === d.tipo && c.chave === d.chave && !c.decisao);
      if (!caso || caso.ate !== d.ate) throw mudouNoMeio();
      const [nova] = linhas(
        await tx.execute(sql`
          insert into salao_cobranca (id, tenant_id, unidade_id, tipo, chave, nome, situacao, motivo, ate, contas, por, por_nome)
          values (${d.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${d.tipo}, ${d.chave}, ${caso.nome.slice(0, 300)}, ${d.situacao}, ${motivo}, ${caso.ate ?? instanteDoApp(this.base.agora())}::timestamptz,
                  ${caso.contas.length}, ${quem.id}::uuid, ${quem.nome})
          on conflict do nothing returning id::text as id`),
      );
      if (!nova) throw pedidoUsado();
      await anotar(this.auditoria, tx, u, 'cobranca', { tipo: d.tipo, caso: caso.nome, situacao: d.situacao, motivo, contas: caso.contas.length }, { unidadeId: loja.id, tipo: 'salao_cobranca', id: d.id });
    });
    return this.aba(u, unidade);
  }

  /** Volta ao que era antes da decisão. Desfazer de novo é o mesmo toque. */
  async desfazer(u: AuthUser, unidade: string | null, lojaId: string, id: string) {
    exigirDisponivel();
    exigirQueGrave(u);
    const loja = await aLojaDaGravacao(this.db, u, unidade, lojaId);
    const quem = quemFaz(u);
    await naVezDoSalao(this.db, u.tenantId, async (tx) => {
      const [l] = linhas(
        await tx.execute(sql`select tipo, nome, (desfeita_em is not null) as desfeita from salao_cobranca where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid`),
      );
      if (!l) throw naoAchei('Esta decisão não está mais aqui.', 'DECISAO_NAO_ENCONTRADA');
      if (l.desfeita) return;
      await tx.execute(sql`
        update salao_cobranca set desfeita_em = clock_timestamp(), desfeita_por = ${quem.id}::uuid, desfeita_por_nome = ${quem.nome} where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and desfeita_em is null`);
      await anotar(this.auditoria, tx, u, 'cobranca_desfeita', { tipo: l.tipo, caso: l.nome }, { unidadeId: loja.id, tipo: 'salao_cobranca', id });
    });
    return this.aba(u, unidade);
  }

  /** "Dizer o que é": o couvert, a consumação mínima, a multa, ou nada disso. É daqui que a comanda sabe de que avisar. */
  async marcar(u: AuthUser, unidade: string | null, d: ItensDto) {
    exigirDisponivel();
    exigirQueGrave(u);
    const pedidos = new Map(cadaItem(d).map((i) => [i.id.toLowerCase(), i.tipo]));
    const vista = await aLojaDaGravacao(this.db, u, unidade, d.lojaId);
    const quem = quemFaz(u);
    await naVezDoSalao(this.db, u.tenantId, async (tx) => {
      const { config } = await this.base.uma(tx, u.tenantId, vista);
      if (!config.respostas) recusar('Conte primeiro o que a loja faz.', 'CONTE_PRIMEIRO');
      const antes = new Map(config.itens.map((i) => [i.id, i.tipo]));
      const mudam = [...pedidos].filter(([id, tipo]) => (antes.get(id) ?? null) !== tipo);
      if (!mudam.length) return;
      if (config.versao !== d.versao) throw mudouNoMeio();
      const daLoja = new Map(
        linhas(
          await tx.execute(sql`
            select p.id::text as id, p.nome from produto p
             where p.tenant_id = ${u.tenantId}::uuid and p.id = any(${listaPg(mudam.map(([id]) => id))}::uuid[]) and p.deleted_at is null and (p.unidade_id is null or p.unidade_id = ${vista.id}::uuid)`),
        ).map((p) => [String(p.id), String(p.nome)]),
      );
      // Tirar a marca do item que já saiu do cardápio também vale.
      if (mudam.some(([id, tipo]) => tipo !== null && !daLoja.has(id))) throw naoAchei('Um destes itens não está mais no cardápio da loja. Abra a lista de novo.', 'ITEM_NAO_ENCONTRADO');
      for (const [id, tipo] of mudam) if (tipo === null) antes.delete(id); else antes.set(id, tipo);
      await tx.execute(sql`
        update salao_config set itens = ${JSON.stringify([...antes].map(([id, tipo]) => ({ id, tipo })))}::jsonb, versao = versao + 1, mudado_por = ${quem.id}::uuid, mudado_por_nome = ${quem.nome}, updated_at = clock_timestamp()
         where unidade_id = ${vista.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await this.naConta.derivar(tx, u.tenantId, [vista]);
      await anotar(this.auditoria, tx, u, 'itens', { itens: mudam.map(([id, tipo]) => ({ id, nome: daLoja.get(id) ?? null, tipo })) }, { unidadeId: vista.id, tipo: 'salao_config', id: vista.id });
    });
    return this.aba(u, unidade);
  }

  /** Os itens marcados de cada loja, com o nome de agora, e os que o nome lembra uma cobrança. */
  private async itensDasLojas(ex: Executor, tenantId: string, lojas: readonly LojaNoSalao[]): Promise<Map<string, Pick<LojaNasCobrancas, 'itens' | 'parecem'>>> {
    const marcados = [...new Set(lojas.flatMap((l) => l.config.itens.map((i) => i.id)))];
    const lidos = linhas(
      await ex.execute(sql`
        select p.id::text as id, p.nome, p.unidade_id::text as loja, (p.deleted_at is null and coalesce(p.ativo, true)) as "aVenda"
          from produto p where p.tenant_id = ${tenantId}::uuid and (p.id = any(${listaPg(marcados)}::uuid[]) or (p.deleted_at is null and coalesce(p.ativo, true) and p.nome ~* '(couvert|cover|consum|multa|comanda)'))
         order by lower(p.nome) collate "C", p.id`),
    );
    return new Map(
      lojas.map((l) => {
        const tipo = new Map(l.config.itens.map((i) => [i.id, i.tipo]));
        const dela = l.config.respostas ? lidos.filter((p) => !p.loja || p.loja === l.id) : [];
        return [l.id, {
          itens: dela.flatMap((p) => (tipo.has(p.id) ? [{ id: String(p.id), nome: String(p.nome), tipo: tipo.get(p.id)! }] : [])),
          parecem: dela.flatMap((p) => {
            const parece = p.aVenda && !tipo.has(p.id) ? oQueONomeParece(String(p.nome)) : null;
            return parece ? [{ id: String(p.id), nome: String(p.nome), parece }] : [];
          }).slice(0, ITENS_QUE_PARECEM),
        }];
      }),
    );
  }
}

/** O valor e os dois preços só saem para o presidente. */
export function cobrancaNaTela({ loja, contas }: Pick<CobrancasLidas, 'contas'> & { loja: Pick<LojaNoSalao, 'id' | 'nome' | 'regra'> }, c: Cobranca, valores: boolean, perguntada: RecadoDado | null): CobrancaNaTela {
  const regra = loja.regra(regraDaCobranca(c.tipo));
  const novas = c.contas.map((id) => contas.get(id)!).sort((a, b) => (a.fechadaEm < b.fechadaEm ? 1 : -1));
  return {
    id: c.id, lojaId: loja.id, loja: loja.nome, tipo: c.tipo, chave: c.chave, situacao: c.situacao, nome: c.nome, dia: c.dia, quantas: quantas(c), totalDeContas: c.contas.length,
    contas: novas.slice(0, CONTAS_NA_GAVETA).map((x) => ({ id: x.id, dia: x.dia, hora: x.hora, mesa: x.mesa })),
    aMais: valores ? c.aMais : null, precos: valores ? c.precos : null, oque: c.oque, faz: c.faz, item: c.item, ate: c.ate, decisao: c.decisao,
    regra: ehCerta(regra) ? { lei: regra.lei, norma: regra.norma, normaUrl: regra.normaUrl } : null,
    pergunta: perguntaDaCobranca(c), perguntada,
  };
}
