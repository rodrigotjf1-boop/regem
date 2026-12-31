import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { hashDoCodigo, novoCodigo } from '../admissao/link-da-admissao';
import { linkWaMe, mandarAoTrabalhador, type ParteDaMensagem } from '../admissao/comum/mensagem-ao-trabalhador';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { baseDoApp } from '../vagas/pagina-para-o-robo';
import { VagasService } from '../vagas/vagas.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { soltarOConvite } from './ganchos-das-vagas';
import { convitePronto, respostaPronta, TelaDasVagasService } from './tela-das-vagas.service';
import {
  conflito, DE_DA_RESPOSTA, exigirDisponivel, instante, lerAjustes, linhas, listaPg, mudouAVaga, naoAchei, naoAcheiAFicha, naTrilha, noHistorico, pedidoUsado, quemFaz, UUID, type Executor,
} from './vagas-em-ordem.comum';
import { aConta, fichasDas, horariosDas, type FichaLida, type VagaViva } from './vagas-em-ordem.leitura';
import { podeConvidar, type ContaDaFicha } from './vagas.contas';

/** Quantos dias o link do convite vale. */
export const DIAS_DO_CONVITE = 7;
export const LETRAS_DO_RECADO = 600;
export { MAIS_CONVITES_POR_VEZ } from './vagas.contas';
const DIA_MS = 86_400_000;

/** O endereço da página em que a pessoa escolhe o horário. */
export const linkDoConvite = (codigo: string): string => `${baseDoApp()}/h/${codigo}`;
const comOLink = (texto: string, codigo: string): ParteDaMensagem => ({ texto, link: { url: linkDoConvite(codigo), rotulo: 'Escolher o horário' } });

/** As linhas do histórico que nascem do mesmo toque levam a hora de uma depois da outra: na mesma hora, a ordem delas seria sorteada (ERR-379). */
const maisUmPouco = (agora: Date, ms: number): Date => new Date(agora.getTime() + ms);

export interface ConviteFeito {
  id: string;
  candidatoId: string;
  nome: string;
  /** Saiu pelo número da loja. O que não saiu espera a pessoa mandar do WhatsApp dela. */
  saiu: boolean;
  waMe: string | null;
}
export interface Convidadas {
  convites: ConviteFeito[];
  /** Quem ficou de fora, e por quê. */
  fora: Array<{ candidatoId: string; nome: string; motivo: string }>;
  livres: number;
}
type Novo = { id: string; candidatoId: string; nome: string; telefone: string; codigo: string };

/** Por que esta ficha não recebe o convite agora. Nulo: recebe. A prévia da conversa e a gravação usam a mesma régua. */
export function porQueNaoConvidar(f: FichaLida, conta: Pick<ContaDaFicha, 'situacao' | 'trava'>, mudar: boolean, hoje: string): string | null {
  if (!podeConvidar(conta.situacao)) return conta.trava?.fora ?? 'Não pode no horário da vaga.';
  if (f.saiuDasMensagens) return 'Pediu para não receber mensagens. Ligue para a pessoa.';
  if (mudar) return null;
  if (f.entrevista && f.entrevista.dia >= hoje) return 'Já tem entrevista marcada.';
  return f.andamento === 'convidada' ? 'Já foi convidada e ainda está no prazo.' : null;
}

/**
 * O CONVITE PARA A ENTREVISTA E A RESPOSTA (CV4). Quem chama é a gerente da loja ou o presidente, com um toque: é essa pessoa que põe a ficha em
 * "Entrevista", e o Regem nunca muda a situação sozinho. O recado sai pelo número da loja quando a conversa com a pessoa está aberta; fora disso, a
 * tela oferece a mensagem pronta no WhatsApp de quem chamou. O convite é sobre a vaga em que a pessoa se inscreveu; quem pediu para não receber
 * mensagens não recebe nenhum.
 */
@Injectable()
export class ConvitesService {
  private readonly log = new Logger('ConvitesDaEntrevista');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly telas: TelaDasVagasService,
    private readonly paginas: VagasService,
    private readonly auditoria: AuditoriaService,
    private readonly cloud: WhatsappCloudService,
    private readonly whatsapp: WhatsappService,
  ) {}

  /** O texto do convite como a tela o mostra antes de mandar, com quantos horários vão junto. */
  async preparar(u: AuthUser, unidade: string | null, vagaId: string, mudar = false, agora = new Date()): Promise<{ mensagem: string; livres: number }> {
    exigirDisponivel();
    const vaga = await this.telas.vaga(u, unidade, vagaId);
    return { mensagem: convitePronto(await this.empresa(u.tenantId, vaga), vaga, mudar), livres: await this.livres(this.db, u.tenantId, vaga, agora) };
  }

  async convidar(
    u: AuthUser, unidade: string | null, vagaId: string, d: { pedido: string; candidatoIds: string[]; mudar?: boolean; mensagem?: string }, agora = new Date(),
  ): Promise<Convidadas> {
    exigirDisponivel();
    const vaga = await this.telas.vaga(u, unidade, vagaId);
    const ids = [...new Set(d.candidatoIds)].sort();
    const mensagem = d.mensagem?.trim() || convitePronto(await this.empresa(u.tenantId, vaga), vaga, !!d.mudar);
    const r = await repetirNoImpasse(() => this.db.transaction((tx) => this.gravarConvites(tx, u, vaga, ids, d.pedido, !!d.mudar, agora)));
    if (r.repetido) return { convites: r.repetido, fora: r.fora, livres: r.livres };

    await naTrilha(this.auditoria, u, 'convidou', { funcao: vaga.funcao, pessoas: r.novos.length, mudou: !!d.mudar }, { unidadeId: vaga.loja.id, tipo: 'vaga_aberta', id: vaga.id });
    // A rede fica fora da transação (V167), uma pessoa por vez. O convite que não sair fica como "falta mandar", e a tela oferece o link.
    const convites: ConviteFeito[] = [];
    for (const n of r.novos) {
      const { resultado, waMe } = await this.mandar(u.tenantId, n.telefone, comOLink(mensagem, n.codigo));
      const saiu = resultado === 'enviado';
      if (saiu) await this.saiuPor(u, n.id, n.candidatoId, 'regem', maisUmPouco(agora, 2));
      convites.push({ id: n.id, candidatoId: n.candidatoId, nome: n.nome, saiu, waMe });
    }
    return { convites, fora: r.fora, livres: r.livres };
  }

  /** Grava os convites, ou reconhece o toque que já os gravou. As fichas são travadas na mesma ordem por todo mundo. */
  private async gravarConvites(tx: Executor, u: AuthUser, vaga: VagaViva, ids: string[], pedido: string, mudar: boolean, agora: Date) {
    const { tenantId } = u;
    const viva = linhas(await tx.execute(sql`select 1 from vaga_aberta where id = ${vaga.id}::uuid and tenant_id = ${tenantId}::uuid and fechada_em is null for share`));
    if (!viva.length) throw mudouAVaga();
    const pessoas = linhas(await tx.execute(sql`
      select id::text as id, nome, telefone, situacao from candidato
       where tenant_id = ${tenantId}::uuid and unidade_id = ${vaga.loja.id}::uuid and id = any(${listaPg(ids)}::uuid[]) order by id for update`));
    const livres = await this.livres(tx, tenantId, vaga, agora);
    const fora: Convidadas['fora'] = [];

    const ja = linhas(await tx.execute(sql`
      select k.id::text as id, k.candidato_id::text as "candidatoId", k.vaga_id::text as "vagaId", k.saiu_por as "saiuPor", c.nome
        from entrevista_convite k join candidato c on c.id = k.candidato_id and c.tenant_id = k.tenant_id
       where k.tenant_id = ${tenantId}::uuid and k.pedido = ${pedido}::uuid order by k.criado_em, k.id`));
    if (ja.length) {
      if (ja.some((k) => k.vagaId !== vaga.id || !ids.includes(k.candidatoId))) throw pedidoUsado();
      const repetido: ConviteFeito[] = ja.map((k) => ({ id: k.id, candidatoId: k.candidatoId, nome: k.nome ?? '', saiu: !!k.saiuPor, waMe: null }));
      return { repetido, novos: [] as Novo[], fora, livres };
    }

    if (!livres) throw conflito('Abra antes um horário de entrevista. Sem ele, a pessoa não tem o que escolher.', 'SEM_HORARIO');
    const hoje = hojeISO();
    const ajustes = await lerAjustes(tx, tenantId);
    const fichas = new Map((await fichasDas(tx, tenantId, [vaga.loja], hoje, ajustes.diasSemResposta)).filter((f) => ids.includes(f.id) && f.funcoes.includes(vaga.funcao)).map((f) => [f.id, f]));
    const dentro: any[] = [];
    for (const p of pessoas) {
      const f = fichas.get(p.id);
      const motivo = f ? porQueNaoConvidar(f, aConta(f, vaga, ajustes.peso), mudar, hoje) : 'Não está mais entre as fichas desta vaga.';
      if (motivo) fora.push({ candidatoId: p.id, nome: p.nome ?? '', motivo });
      else dentro.push(p);
    }
    for (const id of ids) if (!pessoas.some((p) => p.id === id)) fora.push({ candidatoId: id, nome: '', motivo: 'Não está mais entre as fichas desta vaga.' });
    if (!dentro.length) throw conflito(fora.length === 1 ? fora[0].motivo : 'Ninguém desta lista pode ser convidado agora.', 'NINGUEM_PARA_CONVIDAR', { fora });

    await soltarOConvite(tx, tenantId, dentro.map((p) => p.id), agora);
    const quem = quemFaz(u);
    const novos: Novo[] = [];
    for (const p of dentro) {
      const codigo = novoCodigo();
      const [k] = linhas(await tx.execute(sql`
        insert into entrevista_convite (tenant_id, unidade_id, candidato_id, vaga_id, codigo_hash, vence_em, pedido, criado_em, criado_por, criado_por_nome)
        values (${tenantId}::uuid, ${vaga.loja.id}::uuid, ${p.id}::uuid, ${vaga.id}::uuid, ${hashDoCodigo(codigo)}, ${instante(agora.getTime() + DIAS_DO_CONVITE * DIA_MS)}, ${pedido}::uuid,
                ${instante(agora.getTime())}, ${quem.id}::uuid, ${quem.nome}) returning id::text as id`));
      // A situação muda porque uma pessoa da loja chamou, e o histórico diz quem foi.
      const muda = p.situacao === 'novo' || p.situacao === 'analise';
      await tx.execute(sql`
        update candidato set entrevista_em = null, situacao = ${muda ? 'entrevista' : p.situacao}, atualizado_em = clock_timestamp() where id = ${p.id}::uuid and tenant_id = ${tenantId}::uuid`);
      const c = { id: p.id, tenantId };
      if (muda) await noHistorico(tx, c, quem, { tipo: 'situacao', texto: 'Situação alterada', de: p.situacao, para: 'entrevista' }, agora);
      await noHistorico(tx, c, quem, { tipo: 'entrevista', texto: mudar ? 'Convidada para escolher outro horário de entrevista' : 'Convidada para escolher o horário da entrevista' }, maisUmPouco(agora, 1));
      novos.push({ id: k.id, candidatoId: p.id, nome: p.nome ?? '', telefone: String(p.telefone ?? ''), codigo });
    }
    return { repetido: null, novos, fora, livres };
  }

  /**
   * O link do convite que ainda não saiu, para a pessoa da loja mandar do WhatsApp dela. O código é outro a cada vez, porque o banco só guarda a
   * marca dele; o que nunca saiu deixa de valer, e o que saiu pelo número da loja não se troca.
   */
  async link(u: AuthUser, unidade: string | null, conviteId: string, agora = new Date()): Promise<{ waMe: string }> {
    const { convite, vaga } = await this.convite(u, unidade, conviteId);
    const codigo = novoCodigo();
    const [r] = linhas(await this.db.execute(sql`
      update entrevista_convite set codigo_hash = ${hashDoCodigo(codigo)}, vence_em = ${instante(agora.getTime() + DIAS_DO_CONVITE * DIA_MS)}
       where id = ${conviteId}::uuid and tenant_id = ${u.tenantId}::uuid and encerrado_em is null and escolheu_em is null and coalesce(saiu_por, 'a_mao') = 'a_mao' returning id`));
    if (!r) throw conflito('Este convite já saiu ou não vale mais. Atualize a tela.', 'CONVITE_MUDOU');
    const waMe = linkWaMe(convite.telefone, [comOLink(convitePronto(await this.empresa(u.tenantId, vaga), vaga), codigo)]);
    if (!waMe) throw conflito('A ficha não tem um telefone que dê para usar.', 'SEM_TELEFONE');
    return { waMe };
  }

  /** A pessoa da loja abriu a conversa pronta: o convite saiu, pelo WhatsApp dela. Repetir não muda nada. */
  async mandei(u: AuthUser, unidade: string | null, conviteId: string, agora = new Date()): Promise<{ ok: true }> {
    const { convite } = await this.convite(u, unidade, conviteId);
    await this.saiuPor(u, conviteId, convite.candidatoId, 'a_mao', agora);
    return { ok: true };
  }

  /** O recado para quem mandou a ficha. Não muda a situação dela nem promete a vaga. */
  async responder(
    u: AuthUser, unidade: string | null, vagaId: string, candidatoId: string, d: { pedido: string; texto?: string; aMao?: boolean }, agora = new Date(),
  ): Promise<{ saiu: boolean; waMe: string | null }> {
    exigirDisponivel();
    const { tenantId } = u;
    const vaga = await this.telas.vaga(u, unidade, vagaId);
    const { ficha, conta } = await this.telas.fichaDaVaga(tenantId, vaga, candidatoId);
    if (ficha.saiuDasMensagens) throw conflito('A pessoa pediu para não receber mensagens. Ligue para ela.', 'PEDIU_PARA_SAIR');
    const texto = d.texto?.trim() || respostaPronta(ficha, vaga, conta, hojeISO());
    const quem = quemFaz(u);
    // A vez deste toque se guarda antes de mandar (V141): o segundo, igual, não manda de novo.
    const vez = await this.db.transaction(async (tx) => {
      const [c] = linhas(await tx.execute(sql`select telefone from candidato where id = ${candidatoId}::uuid and tenant_id = ${tenantId}::uuid for update`));
      if (!c) throw naoAcheiAFicha();
      const deste = sql`candidato_id = ${candidatoId}::uuid and tenant_id = ${tenantId}::uuid and tipo = 'comunicacao' and de = ${DE_DA_RESPOSTA} and para = ${d.pedido}`;
      if (linhas(await tx.execute(sql`select 1 from candidato_evento where ${deste}`)).length) return null;
      await noHistorico(tx, { id: candidatoId, tenantId }, quem, { tipo: 'comunicacao', texto: d.aMao ? 'Respondida pelo WhatsApp de quem respondeu' : 'Respondida pelo WhatsApp da loja', de: DE_DA_RESPOSTA, para: d.pedido }, agora);
      if (ficha.pediuPessoa) await tx.execute(sql`update candidato set pessoa_respondida_em = ${instante(agora.getTime())} where id = ${candidatoId}::uuid and tenant_id = ${tenantId}::uuid`);
      return { telefone: String(c.telefone ?? ''), desfazer: deste };
    });
    if (!vez) return { saiu: true, waMe: null };
    const naoSaiu = async () => {
      await this.db.execute(sql`delete from candidato_evento where ${vez.desfazer}`);
      if (ficha.pediuPessoa) await this.db.execute(sql`update candidato set pessoa_respondida_em = null where id = ${candidatoId}::uuid and tenant_id = ${tenantId}::uuid and pessoa_respondida_em = ${instante(agora.getTime())}`);
    };
    if (!d.aMao) {
      const { resultado, waMe } = await this.mandar(tenantId, vez.telefone, { texto });
      if (resultado !== 'enviado') {
        await naoSaiu();
        return { saiu: false, waMe };
      }
    }
    // A loja falou com a pessoa: o aviso de que o lembrete da entrevista não saiu já não vale.
    if (ficha.convite?.lembreteAMao) await this.db.execute(sql`update entrevista_convite set lembrete_a_mao = false where id = ${ficha.convite.id}::uuid and tenant_id = ${tenantId}::uuid`);
    await naTrilha(this.auditoria, u, 'respondeu', { funcao: vaga.funcao, letras: texto.length, aMao: !!d.aMao }, { unidadeId: vaga.loja.id, tipo: 'candidato', id: candidatoId });
    return { saiu: true, waMe: null };
  }

  // ─── por dentro ─────────────────────────────────────────────────────────

  private empresa = async (tenantId: string, vaga: VagaViva): Promise<string> => (await this.paginas.lojaPublica(tenantId, vaga.loja.id)).nome;
  private livres = async (ex: Executor, tenantId: string, vaga: VagaViva, agora: Date): Promise<number> => (await horariosDas(ex, tenantId, [vaga.loja], agora)).filter((h) => !h.quem).length;
  private mandar = (tenantId: string, telefone: string, parte: ParteDaMensagem) =>
    mandarAoTrabalhador({ db: this.db, cloud: this.cloud, whatsapp: this.whatsapp, log: this.log }, tenantId, telefone, [parte]);

  private async saiuPor(u: AuthUser, conviteId: string, candidatoId: string, por: 'regem' | 'a_mao', agora: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      // A ficha antes do convite, como em todas as portas: a linha do histórico também a prende.
      await tx.execute(sql`select 1 from candidato where id = ${candidatoId}::uuid and tenant_id = ${u.tenantId}::uuid for update`);
      const [r] = linhas(await tx.execute(sql`
        update entrevista_convite set saiu_por = ${por} where id = ${conviteId}::uuid and tenant_id = ${u.tenantId}::uuid and saiu_por is null and encerrado_em is null returning id`));
      if (!r) return;
      const texto = por === 'regem' ? 'Convite da entrevista mandado pelo WhatsApp da loja' : 'Convite da entrevista mandado pelo WhatsApp de quem convidou';
      await noHistorico(tx, { id: candidatoId, tenantId: u.tenantId }, quemFaz(u), { tipo: 'comunicacao', texto, de: DE_DA_RESPOSTA, para: conviteId }, agora);
    });
  }

  private async convite(u: AuthUser, unidade: string | null, id: string): Promise<{ convite: { candidatoId: string; telefone: string }; vaga: VagaViva }> {
    exigirDisponivel();
    if (!UUID.test(id)) throw naoAcheiOConvite();
    const [k] = linhas(await this.db.execute(sql`
      select k.candidato_id::text as "candidatoId", k.vaga_id::text as "vagaId", c.telefone from entrevista_convite k join candidato c on c.id = k.candidato_id and c.tenant_id = k.tenant_id
       where k.id = ${id}::uuid and k.tenant_id = ${u.tenantId}::uuid and k.encerrado_em is null`));
    if (!k?.vagaId) throw naoAcheiOConvite();
    return { convite: { candidatoId: k.candidatoId, telefone: String(k.telefone ?? '') }, vaga: await this.telas.vaga(u, unidade, k.vagaId) };
  }
}

const naoAcheiOConvite = () => naoAchei('Este convite não vale mais.', 'CONVITE_NAO_ENCONTRADO');
