import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { micros } from './conta-agora';
import { conflito, cortar, exigirLigada, exigirPresidente, linhas, naoAchei, proibido, quemFaz, recusar, repetiuChave, UUID, type Executor, type QuemFaz } from './contas.comum';
import { pessoaNaTela } from './contas-na-tela';
import { diaBr } from './contas.regras';
import { MudarQuemCobraDto, QuemCobraDto } from './dto/contas-a-pagar.dto';
import { GravacaoDasContas } from './gravacao-das-contas.service';
import { PinDasContasService } from './pin-das-contas.service';
import { nomeDoBanco, normalizarNome, type CaminhoQueNaoUsa, type CanalDaCobranca } from './quem-recebe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "QUEM COBRA DE VERDADE" (CB-14; Financeiro › Contas a pagar › Ajustes) — quem cobra a empresa sem ser fornecedor do cadastro, e por
// onde. As linhas da DMS (`tenant_id` nulo) valem para todas as lojas, têm a fonte escrita e só mudam por migration: nenhuma porta
// daqui as altera. As da loja, só o presidente inclui e muda, com o PIN de aprovação — é com elas que a cobrança falsa é barrada.

/** O que a loja diz de quem cobra. */
interface Pedido { nome: string; banco: string | null; canal: CanalDaCobranca; nunca: string | null; comoSabe: string | null }
interface LinhaDaLoja extends Pedido { id: string; daDms: boolean; versao: string; criadoPor: string | null; mudadoPor: string | null }

const MUDOU = 'Esta linha mudou enquanto você olhava. Veja como ela está agora e tente de novo.';

@Injectable()
export class QuemCobraService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly gravacao: GravacaoDasContas,
    private readonly pin: PinDasContasService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async listar(user: AuthUser) {
    exigirLigada();
    exigirPresidente(user);
    const lidas = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id is null as "daDms", nome, como_cobra as "comoCobra", banco, canal, nunca, nunca_por as "nuncaPor", fontes, como_sabe as "comoSabe",
               to_char(conferida_em, 'YYYY-MM-DD') as "conferidaEm", coalesce(mudado_por, criado_por)::text as por, case when mudado_por is not null then mudado_por_nome else criado_por_nome end as "porNome",
               to_char(updated_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as dia, ${micros(sql`updated_at`)} || '.0' as versao
          from quem_cobra where tenant_id is null or tenant_id = ${user.tenantId}::uuid
         order by (tenant_id is not null), nome, id`),
    );
    return {
      linhas: lidas.map((l) => ({
        id: String(l.id),
        nome: String(l.nome),
        daDms: !!l.daDms,
        comoCobra: l.daDms ? String(l.comoCobra ?? '') : comoEleCobra(l),
        // O que o Regem entendeu da frase: por estes caminhos, a cobrança dele fica segurada.
        seguraSeVierPor: ((l.nuncaPor ?? []) as CaminhoQueNaoUsa[]).map((c) => PALAVRA[c]),
        fontes: (l.fontes ?? []) as { codigo: string; texto: string; url: string | null }[],
        deOnde: l.daDms ? `Conferida em ${diaBr(l.conferidaEm)}` : `Por ${pessoaNaTela({ por: l.por, nome: l.porNome }, user.colaboradorId)}, em ${diaBr(l.dia)}${l.comoSabe ? `: "${l.comoSabe}"` : ''}`,
        versao: l.daDms ? null : String(l.versao),
        formulario: l.daDms ? null : { nome: String(l.nome), banco: l.banco ?? '', canal: l.canal ?? null, nunca: l.nunca ?? '', comoSabe: l.comoSabe ?? '' },
      })),
    };
  }

  async incluir(user: AuthUser, corpo: unknown): Promise<{ ok: true; id: string; repetido?: true }> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(QuemCobraDto, corpo);
    const p = lerOPedido(d);
    const quem = quemFaz(user);
    const ja = await this.comEsteNome(this.db, user.tenantId, p.nome);
    if (ja) return this.jaTem(user, ja, p);
    await this.pin.conferir(user, 'quem_cobra:nova', d.pin, ['presidente']);
    return this.gravacao.emTransacao(async (tx, depois) => {
      const [nova] = linhas(
        await tx.execute(sql`
          insert into quem_cobra (tenant_id, nome, termos, banco, canal, nunca, nunca_por, como_sabe, criado_por, criado_por_nome)
          values (${user.tenantId}::uuid, ${p.nome}, array[${normalizarNome(p.nome)}]::text[], ${p.banco}, ${p.canal}, ${p.nunca}, ${paraOBanco(p.nunca)}::text[], ${p.comoSabe},
                  ${quem.colaboradorId}::uuid, ${nomeDe(quem)})
          on conflict do nothing
          returning id::text as id`),
      );
      if (nova) {
        depois(() => this.auditar(quem, 'quem_cobra_incluida', nova.id, { nome: p.nome, canal: p.canal, banco: p.banco }));
        return { ok: true as const, id: String(nova.id) };
      }
      // Dois pedidos juntos: o outro incluiu primeiro.
      const outra = await this.comEsteNome(tx, user.tenantId, p.nome);
      if (!outra) throw conflito(MUDOU, 'LINHA_MUDOU');
      return this.jaTem(user, outra, p);
    });
  }

  async mudar(user: AuthUser, id: string, corpo: unknown): Promise<{ ok: true; id: string; repetido?: true }> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(MudarQuemCobraDto, corpo);
    const p = lerOPedido(d);
    const quem = quemFaz(user);
    const jaMudei = (l: LinhaDaLoja) => igual(l, p) && l.versao !== d.versao && l.mudadoPor === user.colaboradorId;
    const antes = await this.daLinha(this.db, user.tenantId, id);
    if (jaMudei(antes)) return { ok: true, id, repetido: true };
    if (antes.versao !== d.versao) throw conflito(MUDOU, 'LINHA_MUDOU');
    const outra = await this.comEsteNome(this.db, user.tenantId, p.nome);
    if (outra && outra.id !== antes.id) throw jaHaUma(outra);
    await this.pin.conferir(user, `quem_cobra:${antes.id}`, d.pin, ['presidente']);
    try {
      return await this.gravacao.emTransacao(async (tx, depois) => {
        const agora = await this.daLinha(tx, user.tenantId, id, true);
        if (jaMudei(agora)) return { ok: true as const, id: agora.id, repetido: true as const };
        if (agora.versao !== d.versao) throw conflito(MUDOU, 'LINHA_MUDOU');
        await tx.execute(sql`
          update quem_cobra
             set nome = ${p.nome}, termos = array[${normalizarNome(p.nome)}]::text[], banco = ${p.banco}, canal = ${p.canal}, nunca = ${p.nunca}, nunca_por = ${paraOBanco(p.nunca)}::text[],
                 como_sabe = ${p.comoSabe}, mudado_por = ${quem.colaboradorId}::uuid, mudado_por_nome = ${nomeDe(quem)}, updated_at = clock_timestamp()
           where id = ${agora.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
        const campos = (['nome', 'banco', 'canal', 'nunca', 'comoSabe'] as const).filter((c) => (agora[c] ?? null) !== (p[c] ?? null));
        depois(() => this.auditar(quem, 'quem_cobra_mudou', agora.id, { nome: p.nome, campos }));
        return { ok: true as const, id: agora.id };
      });
    } catch (e) {
      if (repetiuChave(e, 'uq_quem_cobra_loja')) throw jaHaUma({ id: null, nome: p.nome });
      throw e;
    }
  }

  // ── as peças ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

  private async ler(ex: Executor, onde: ReturnType<typeof sql>, travar = false): Promise<LinhaDaLoja | null> {
    const [l] = linhas(
      await ex.execute(sql`
        select id::text as id, tenant_id is null as "daDms", nome, banco, canal, nunca, como_sabe as "comoSabe", criado_por::text as "criadoPor", mudado_por::text as "mudadoPor",
               ${micros(sql`updated_at`)} || '.0' as versao
          from quem_cobra where ${onde} limit 1 ${travar ? sql`for update` : sql``}`),
    );
    return (l as LinhaDaLoja) ?? null;
  }
  private comEsteNome(ex: Executor, tenantId: string, nome: string): Promise<LinhaDaLoja | null> {
    return this.ler(ex, sql`tenant_id = ${tenantId}::uuid and lower(btrim(nome)) = lower(btrim(${nome}::text))`);
  }
  /** A linha DESTA empresa. A da DMS existe para todas, e ninguém da loja a muda. */
  private async daLinha(ex: Executor, tenantId: string, id: string, travar = false): Promise<LinhaDaLoja> {
    const l = UUID.test(id) ? await this.ler(ex, sql`id = ${id}::uuid and (tenant_id is null or tenant_id = ${tenantId}::uuid)`, travar) : null;
    if (!l) throw naoAchei('Não achei esta linha.', 'LINHA_NAO_ENCONTRADA');
    if (l.daDms) throw proibido('Esta linha quem mantém é a DMS.', 'LINHA_DA_DMS');
    return l;
  }
  /** O mesmo nome já está na lista: igual, e fui eu que incluí → é a repetição do mesmo pedido. */
  private jaTem(user: AuthUser, ja: LinhaDaLoja, p: Pedido): { ok: true; id: string; repetido: true } {
    if (igual(ja, p) && ja.criadoPor === user.colaboradorId) return { ok: true, id: ja.id, repetido: true };
    throw jaHaUma(ja);
  }
  private auditar(quem: QuemFaz, acao: 'quem_cobra_incluida' | 'quem_cobra_mudou', id: string, detalhe: Record<string, unknown>): Promise<unknown> {
    return this.auditoria.registrar({
      tenantId: quem.tenantId, atorId: quem.colaboradorId, atorPerfil: quem.categoria, tipo: 'financeiro', acao, entidadeTipo: 'quem_cobra', entidadeId: id, detalhe,
    } as any);
  }
}

const nomeDe = (q: QuemFaz) => sql`coalesce(${q.nome}::text, (select nome from colaborador where id = ${q.colaboradorId}::uuid and tenant_id = ${q.tenantId}::uuid))`;
const paraOBanco = (nunca: string | null): string => `{${caminhosDaFrase(nunca).join(',')}}`;
const jaHaUma = (l: { id: string | null; nome: string }) => conflito(`Já há uma linha com o nome "${l.nome}". Toque em "Mudar" nela.`, 'JA_TEM', l.id ? { id: l.id } : undefined);
const igual = (l: Pedido, p: Pedido): boolean => l.nome === p.nome && l.banco === p.banco && l.canal === p.canal && l.nunca === p.nunca && l.comoSabe === p.comoSabe;

function lerOPedido(d: QuemCobraDto): Pedido {
  const nome = cortar(d.nome, 80);
  // Uma ou duas letras apareceriam em qualquer cobrança.
  if (normalizarNome(nome).replace(/ /g, '').length < 3) recusar('nome: de 3 a 80 letras.', 'CORPO_INVALIDO');
  return { nome, banco: d.banco || null, canal: d.canal, nunca: cortar(d.nunca, 200) || null, comoSabe: cortar(d.comoSabe, 200) || null };
}

// ─────────────────────────────── a frase da pessoa ───────────────────────────────

const PALAVRA: Record<CaminhoQueNaoUsa, string> = { mensagem: 'mensagem', telefone: 'telefone', email: 'e-mail', pix: 'Pix', correio: 'correio' };
const CAMINHO_NA_FRASE: readonly [CaminhoQueNaoUsa, RegExp][] = [
  ['mensagem', /\b(mensagem|mensagens|whatsapp|whats|zap|sms|telegram)\b/],
  ['telefone', /\b(telefone|telefonema|telefonemas|ligacao|ligacoes|liga|ligar)\b/],
  ['email', /\be ?mails?\b/],
  ['pix', /\bpix\b/],
  ['correio', /\b(correio|correios|carta|cartas)\b/],
];

/**
 * "O que ele nunca faz", em caminhos que a conferência entende: "nunca cobra por Pix nem por mensagem" → pix e mensagem. O pedaço que
 * diz como ele SEMPRE cobra ("só por Pix") não é proibição.
 */
export function caminhosDaFrase(frase: string | null | undefined): CaminhoQueNaoUsa[] {
  const partes = String(frase ?? '').split(/[,.;:\n]|\smas\s|\se sim\s/i).map(normalizarNome)
    .filter((p) => !/\b(so|somente|apenas|sempre)\b/.test(p) || /\b(nunca|nao|jamais)\b/.test(p));
  return CAMINHO_NA_FRASE.filter(([, palavra]) => partes.some((p) => palavra.test(p))).map(([caminho]) => caminho);
}

const CANAL_NA_TELA: Record<CanalDaCobranca, string> = {
  boleto_papel: 'Boleto em papel', boleto_portal: 'Boleto no portal dele', debito_automatico: 'Débito automático', boleto_email: 'Boleto por e-mail',
};

/** "Boleto em papel, do banco 341 (Itaú). Nunca cobra por Pix." */
export function comoEleCobra(q: { canal: CanalDaCobranca | null; banco: string | null; nunca: string | null }): string {
  const nome = nomeDoBanco(q.banco);
  const banco = q.banco ? `${q.canal === 'debito_automatico' ? ' no' : ', do'} banco ${q.banco}${nome ? ` (${nome})` : ''}` : '';
  const nunca = (q.nunca ?? '').trim().replace(/[.\s]+$/, '');
  const frase = !nunca ? '' : /\b(nunca|nao|jamais)\b/.test(normalizarNome(nunca)) ? ` ${nunca.slice(0, 1).toUpperCase()}${nunca.slice(1)}.` : ` Nunca: ${nunca}.`;
  return `${q.canal ? CANAL_NA_TELA[q.canal] : 'Boleto'}${banco}.${frase}`;
}
