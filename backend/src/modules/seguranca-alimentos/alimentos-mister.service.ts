import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { textoCompletoDoAviso } from '../../common/avisos-do-prato';
import { sqlTemOSinal } from '../../common/passou-mal';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerAlergenosDoCardapio } from '../cardapio/alergenos-do-cardapio';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { CozinhaLeituraService } from '../cozinha/cozinha-leitura.service';
import { CozinhaMedidasService } from '../cozinha/cozinha-medidas.service';
import { PrazosDaEtiquetaService } from '../etiqueta-validade/prazos-da-etiqueta.service';
import { AjustesDosAlimentosService } from './ajustes.service';
import { ehPresidente, emMs, linhas, listaPg, type LojaDaCozinha } from './alimentos.comum';
import { CasoService } from './caso.service';
import { lerAjustesDaLoja, lerCandidatos, lerEquipeDaLoja } from './equipe.leitura';
import { EquipeDaCozinhaService } from './equipe.service';
import { ForaDeVendaService } from './fora-de-venda.service';
import { proximoTurno } from './procedimentos.leitura';
import { RecolhidosService } from './recolhidos.service';

/** Quantos casos abertos a conversa mostra de uma vez, do mais novo ao mais antigo. */
const CASOS_NA_CONVERSA = 5;

export interface CasoAberto {
  id: string;
  loja: string | null;
  /** Quando o cliente escreveu. */
  em: number;
}
export interface PratoDoCardapio {
  id: string;
  nome: string;
}
/** Quem pode receber uma tarefa da cozinha: `funcaoId` é o que a tarefa pede. */
export interface PessoaDaTarefa {
  id: string;
  nome: string;
  funcaoId: string | null;
  responde: boolean;
  /** Está na escala desta loja hoje. `null` = a escala de hoje não tem ninguém: não dá para dizer. */
  hoje: boolean | null;
}
/** O curso de cada pessoa da cozinha, para saber a quem mandar. */
export interface CursoDaLoja {
  hoje: string;
  /** O endereço do curso, dos ajustes da loja. */
  onde: string | null;
  pessoas: {
    id: string;
    nome: string;
    curso: 'falta' | 'vence' | 'ok';
    /** Até quando a pessoa tem para fazer o que já foi mandado; nulo = nada mandado. */
    mandadoAte: string | null;
  }[];
}
/** O que o cadastro diz de um prato, no mesmo texto do cardápio. "Não informado" é ninguém ter respondido, nunca "não tem". */
export interface PratoLido {
  id: string;
  nome: string;
  /** `parcial`: parte dos ingredientes ninguém conferiu. */
  situacao: 'informado' | 'parcial' | 'nao_informado';
  texto: string;
  alcool: 'sim' | 'nao' | null;
  cru: boolean;
  /** Os ingredientes que ninguém conferiu. */
  falta: string[];
}

/**
 * A PORTA DO MISTER para a cozinha e a segurança dos alimentos (fase S5). Ele acha este serviço na hora, pelo `ModuleRef`: o módulo é só da
 * nuvem e nenhum outro o importa. O que a conversa lê e grava é o que a tela lê e grava, pelos mesmos serviços, com o papel e a loja de quem
 * fala.
 *
 * ⚠️ Aqui não existe função que volte um prato à venda, assine um procedimento, aumente um prazo, preencha uma medida que faltou ou fale com
 * a Vigilância. Quem faz isso é a pessoa, na tela.
 */
@Injectable()
export class AlimentosMisterService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    readonly cozinha: CozinhaLeituraService,
    readonly medidas: CozinhaMedidasService,
    readonly prazos: PrazosDaEtiquetaService,
    readonly equipe: EquipeDaCozinhaService,
    readonly ajustes: AjustesDosAlimentosService,
    readonly recolhidos: RecolhidosService,
    readonly casos: CasoService,
    readonly foraDeVenda: ForaDeVendaService,
  ) {}

  /** Os casos "passei mal" abertos das lojas dadas, e os que ainda não têm loja. `lojas` nula = todas as da empresa. */
  async casosAbertos(tenantId: string, lojas: readonly string[] | null): Promise<CasoAberto[]> {
    return linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.unidade_id::text as loja, ${emMs(sql`c.criado_em`)} as em
          from atendimento_chamado c
         where c.tenant_id = ${tenantId}::uuid and c.status = 'aberto' and ${sqlTemOSinal(sql`c.sinais`)}
           ${lojas ? sql`and (c.unidade_id is null or c.unidade_id = any(${listaPg(lojas)}::uuid[]))` : sql``}
         order by c.criado_em desc, c.id limit ${CASOS_NA_CONVERSA}`),
    ).map((l) => ({ id: String(l.id), loja: l.loja ?? null, em: Number(l.em) }));
  }

  /** O cardápio, para achar o prato pelo nome que a pessoa disse. `lojaId` nula = o de todas as lojas. */
  async pratos(tenantId: string, lojaId: string | null): Promise<PratoDoCardapio[]> {
    return linhas(
      await this.db.execute(sql`
        select p.id::text as id, btrim(p.nome) as nome from produto p
         where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and p.ativo ${lojaId ? sql`and (p.unidade_id = ${lojaId}::uuid or p.unidade_id is null)` : sql``}
         order by lower(p.nome), p.id`),
    ).map((l) => ({ id: String(l.id), nome: String(l.nome ?? '') }));
  }

  /** O que o cadastro diz de um prato: a mesma leitura do cardápio e do atendente. `null` = saiu do cardápio no meio. */
  async prato(tenantId: string, p: PratoDoCardapio): Promise<PratoLido | null> {
    const a = (await lerAlergenosDoCardapio(this.db, tenantId, { produtoIds: [p.id], sempre: true })).get(p.id);
    return a ? { id: p.id, nome: p.nome, situacao: a.situacao, texto: textoCompletoDoAviso(a), alcool: a.alcool, cru: a.cru === true, falta: a.faltaConferir } : null;
  }

  /** Quem pode conferir um lote ou receber outra tarefa da cozinha nesta loja; quem responde por ela vem primeiro. */
  async quemRecebeTarefa(tenantId: string, loja: LojaDaCozinha, agora: number): Promise<PessoaDaTarefa[]> {
    const hoje = relogioDaLoja(loja.fuso).dia(agora);
    const candidatos = await lerCandidatos(this.db, tenantId, loja.id, hoje);
    if (!candidatos.length) return [];
    const naEscala = await proximoTurno(this.db, tenantId, candidatos.map((c) => c.id), hoje, hoje);
    const { responsavelId } = await lerAjustesDaLoja(this.db, tenantId, loja.id);
    const funcoes = new Map(
      linhas(
        await this.db.execute(sql`
          select c.id::text as id, c.funcao_id::text as funcao from colaborador c
           where c.tenant_id = ${tenantId}::uuid and c.id = any(${listaPg(candidatos.map((c) => c.id))}::uuid[])`),
      ).map((l) => [String(l.id), (l.funcao as string | null) ?? null]),
    );
    return candidatos
      .map((c) => ({ id: c.id, nome: c.nome, funcaoId: funcoes.get(c.id) ?? null, responde: c.id === responsavelId, hoje: naEscala.size ? naEscala.has(c.id) : null }))
      .sort((a, b) => Number(b.responde) - Number(a.responde));
  }

  /** A tarefa de hoje com este título que ainda espera alguém nesta loja, e de quem ela é. `null` = nenhuma. */
  async tarefaDeHoje(tenantId: string, loja: LojaDaCozinha, titulo: string, agora: number): Promise<{ quemId: string | null; quem: string | null } | null> {
    const [t] = linhas(
      await this.db.execute(sql`
        select c.id::text as "quemId", btrim(c.nome) as quem
          from tarefa_instancia i
          join tarefa_def d on d.id = i.tarefa_def_id and d.tenant_id = i.tenant_id
          left join colaborador c on c.id = i.colaborador_resolvido_id and c.tenant_id = i.tenant_id
         where i.tenant_id = ${tenantId}::uuid and i.unidade_id = ${loja.id}::uuid and i.data = ${relogioDaLoja(loja.fuso).dia(agora)}::date
           and i.estado in ('pendente', 'em_execucao') and i.deleted_at is null and d.deleted_at is null and d.titulo = ${titulo}
         order by i.id limit 1`),
    );
    return t ? { quemId: t.quemId ?? null, quem: t.quem ? String(t.quem) : null } : null;
  }

  /** O curso de cada pessoa da cozinha, com o que já foi mandado: a mesma leitura da aba e de quem grava. */
  async cursoDaLoja(u: Pick<AuthUser, 'tenantId' | 'categoria'>, loja: LojaDaCozinha, agora: Date): Promise<CursoDaLoja> {
    const e = await lerEquipeDaLoja(this.db, { tenantId: u.tenantId, presidente: ehPresidente(u) }, loja, agora);
    return { hoje: e.hoje, onde: e.ajustes.cursoOnde, pessoas: e.pessoas.map((p) => ({ id: p.id, nome: p.nome, curso: p.conta.curso.situacao, mandadoAte: p.mandado?.prazo ?? null })) };
  }

  /** A loja com o fuso dela. `null` = não é desta empresa, ou saiu do ar. */
  async loja(tenantId: string, id: string): Promise<LojaDaCozinha | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        select u.id::text as id, u.nome, u.timezone as fuso from unidade u where u.tenant_id = ${tenantId}::uuid and u.id = ${id}::uuid and u.deleted_at is null`),
    );
    return l ? { id: String(l.id), nome: String(l.nome ?? ''), fuso: l.fuso ?? null } : null;
  }
}
