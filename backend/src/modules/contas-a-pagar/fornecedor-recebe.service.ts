import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { chaveSegredosDisponivel, cifrar } from '../../common/cifra-segredo';
import { cnpjComMascara, cnpjLimpo, cnpjValido } from '../../common/cnpj';
import { sqlCnpjLimpo } from '../../common/cnpj-sql';
import { comprasProntasLigada, CONTATO_PELAS_COMPRAS } from '../../common/compras-prontas';
import { hojeISO } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { lojaOuUnica, micros, STATUS_DO_TITULO } from './conta-agora';
import { conflito, cortar, ehPresidente, exigirLigada, exigirPresidente, linhas, naoAchei, quemFaz, recusar, retratar, UUID, type Executor, type QuemFaz } from './contas.comum';
import { pessoaNaTela, quandoFoi } from './contas-na-tela';
import { ComoRecebeDto, ContatoDoFornecedorDto } from './dto/contas-a-pagar.dto';
import { GravacaoDasContas } from './gravacao-das-contas.service';
import { PinDasContasService } from './pin-das-contas.service';
import { agenciaDoBanco, chaveDoCadastro, contaDoBanco, mascaraDaConta, mascaraDoPix, type PixNoCadastro } from './quem-recebe';
import { abrir, QuemRecebeService, type Lugar } from './quem-recebe.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// COMO CADA FORNECEDOR RECEBE (CB-7; Cadastros › Fornecedores › "Como ele recebe") — é com isto que cada cobrança é comparada, e é no
// telefone daqui que a pessoa liga para conferir. Só muda por aqui, na tela, com o PIN de aprovação:
//   · o CNPJ, a conta e o Pix: só o presidente, com a marca de que ligou no número que já estava aqui e com quem falou;
//   · o telefone e o e-mail: o presidente ou o gerente. Com as compras prontas ligadas, só o presidente, por "Mudar o contato" (CF-14): é
//     para lá que vão os pedidos, e o contato antigo recebe um aviso (`compras-prontas/entregas/fornecedores.service.ts`).
// Nenhuma mensagem, documento, foto ou IA chega a estas portas. A conta do banco e a chave Pix entram cifradas, e a tela, a trilha e a
// auditoria só veem a máscara; o gerente vê só que estão cadastradas.

export type CampoDoCadastro = 'cnpj' | 'banco' | 'agencia' | 'conta' | 'pix' | 'telefone' | 'email';
/** Uma linha da trilha: a conta e a chave Pix sempre mascaradas. */
export interface MudancaDoCadastro { campo: CampoDoCadastro; de: string | null; para: string | null }

interface Cadastro {
  id: string;
  nome: string;
  quemAtende: string | null;
  desde: string;
  versao: string;
  /** O que VALE: o confirmado com o PIN, ou o retrato do cadastro. */
  cnpj: string | null;
  telefone: string | null;
  email: string | null;
  banco: string | null;
  agencia: string | null;
  conta: string | null;
  contaMascara: string | null;
  pixTipo: PixNoCadastro | null;
  pix: string | null;
  pixMascara: string | null;
  /** O que está hoje no cadastro e não é o que vale: mudou sem o PIN (no computador da loja, ou antes). */
  semPin: { campo: 'cnpj' | 'telefone' | 'email'; hoje: string | null }[];
}
type ComoFica = Pick<Cadastro, 'cnpj' | 'banco' | 'agencia' | 'conta' | 'contaMascara' | 'pixTipo' | 'pix' | 'pixMascara'>;
type Contato = Pick<Cadastro, 'telefone' | 'email'>;

interface Pedido { cnpj: string | null; banco: string | null; agencia: string | null; conta: string | null; pixTipo: PixNoCadastro | null; pix: string | null }

const digitos = (v: unknown): string => String(v ?? '').replace(/\D/g, '');
const minusculo = (v: unknown): string => String(v ?? '').trim().toLowerCase();
const mudou = 'O cadastro deste fornecedor mudou enquanto você olhava. Veja como ele está agora e tente de novo.';

@Injectable()
export class FornecedorRecebeService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly quemRecebe: QuemRecebeService,
    private readonly gravacao: GravacaoDasContas,
    private readonly pin: PinDasContasService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ── ler ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Que PIN esta pessoa digita aqui. Nunca o PIN. */
  paginaDoPin(user: AuthUser) {
    exigirLigada();
    return this.pin.pagina(user);
  }

  /** O cadastro como vale agora. `travar` = na transação que vai mudar: quem muda o mesmo fornecedor espera. */
  private async doCadastro(ex: Executor, tenantId: string, id: string, travar = false): Promise<Cadastro> {
    const [l] = UUID.test(id)
      ? linhas(
          await ex.execute(sql`
            select f.id::text as id, f.nome, nullif(btrim(f.contato), '') as contato, to_char(f.created_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as desde,
                   ${sqlCnpjLimpo(sql`f.cnpj`)} as "cnpjHoje", nullif(btrim(f.telefone), '') as "telefoneHoje", nullif(btrim(f.email), '') as "emailHoje",
                   r.fornecedor_id is not null as retrato, r.cnpj, r.telefone, r.email, r.banco, r.agencia, r.conta, r.conta_mascara as "contaMascara",
                   r.pix_tipo as "pixTipo", r.pix, r.pix_mascara as "pixMascara",
                   case when r.fornecedor_id is null or r.criado_em = r.updated_at then '0' else ${micros(sql`r.updated_at`)} end || '.' || ${micros(sql`f.updated_at`)} as versao
              from fornecedor f left join fornecedor_recebe r on r.fornecedor_id = f.id and r.tenant_id = f.tenant_id
             where f.id = ${id}::uuid and f.tenant_id = ${tenantId}::uuid and f.deleted_at is null
             ${travar ? sql`for no key update of f` : sql``}`),
        )
      : [];
    if (!l) throw naoAchei('Fornecedor não encontrado.', 'FORNECEDOR_NAO_ENCONTRADO');
    const hoje = { cnpj: cnpjValido(l.cnpjHoje) ? cnpjLimpo(l.cnpjHoje) : null, telefone: (l.telefoneHoje ?? null) as string | null, email: (l.emailHoje ?? null) as string | null };
    const vale = l.retrato ? { cnpj: l.cnpj ?? null, telefone: l.telefone ?? null, email: l.email ?? null } : hoje;
    const semPin: Cadastro['semPin'] = [];
    if (hoje.cnpj !== vale.cnpj) semPin.push({ campo: 'cnpj', hoje: hoje.cnpj });
    if (digitos(hoje.telefone) !== digitos(vale.telefone)) semPin.push({ campo: 'telefone', hoje: hoje.telefone });
    if (minusculo(hoje.email) !== minusculo(vale.email)) semPin.push({ campo: 'email', hoje: hoje.email });
    return {
      id: String(l.id), nome: String(l.nome ?? ''), quemAtende: l.contato ?? null, desde: String(l.desde), versao: String(l.versao), ...vale, semPin,
      banco: l.banco ?? null, agencia: l.agencia ?? null, conta: l.conta ?? null, contaMascara: l.contaMascara ?? null,
      pixTipo: (l.pixTipo ?? null) as PixNoCadastro | null, pix: l.pix ?? null, pixMascara: l.pixMascara ?? null,
    };
  }

  /**
   * A parte "Como ele recebe" da gaveta do fornecedor. O gerente vê o CNPJ e que a conta e o Pix estão cadastrados, sem os números.
   * `unidade`: a loja em uso, para o presidente abrir daqui a cobrança segurada dele.
   */
  async ver(user: AuthUser, id: string, unidade: string | null = null) {
    exigirLigada();
    const { tenantId, colaboradorId: eu } = user;
    const f = await this.doCadastro(this.db, tenantId, id);
    const presidente = ehPresidente(user);
    const bancos = await this.quemRecebe.bancosUsados(this.db, tenantId, f.id);
    const mudancas = presidente ? await this.trilha(tenantId, f.id, eu) : [];
    const temConta = !!(f.banco || f.contaMascara);
    return {
      id: f.id,
      nome: f.nome,
      versao: f.versao,
      sobre: `Fornecedor desde ${mesAno(f.desde)} · ${bancos.boletos === 1 ? '1 boleto pago' : `${bancos.boletos} boletos pagos`}`,
      contato: { quemAtende: f.quemAtende, telefone: f.telefone, email: f.email },
      recebe: {
        cnpj: f.cnpj ? cnpjComMascara(f.cnpj) : null,
        conta: presidente ? contaEscrita(f) : temConta ? 'Cadastrada' : null,
        contaDeAntes: presidente ? (mudancas.find((m) => m.contaDeAntes)?.contaDeAntes ?? null) : null,
        pix: presidente ? pixEscrito(f.pixTipo, f.pixMascara) : f.pixTipo === 'nao_tem' ? 'Não tem' : f.pixTipo ? 'Cadastrada' : null,
        bancosDosBoletos: presidente && bancos.usados.length ? enumerar(bancos.usados) : null,
        bancosVistos: presidente && bancos.usados.length && bancos.desde ? `Visto ${bancos.boletos === 1 ? 'no boleto pago' : `nos ${bancos.boletos} boletos pagos`} desde ${mesAno(bancos.desde)}` : null,
      },
      // O que mudou no cadastro por outro caminho: não vale enquanto ninguém confirmar com o PIN.
      mudouSemPin: f.semPin.map((s) => ({ campo: s.campo, texto: mudouSemOPin(s) })),
      oQueMudou: presidente ? [...mudancas.map(({ contaDeAntes: _, ...m }) => m), { quando: `em ${mesAno(f.desde)}`, quem: null, texto: 'O fornecedor foi cadastrado.' }] : [],
      // "A conta mudou" por mensagem costuma chegar junto com uma cobrança que não confere: a gaveta diz o que fazer e leva até ela.
      segurada: presidente ? await this.segurada(tenantId, f.id, unidade) : null,
      acoes: presidente ? ['mudar', 'contato'] : [...(comprasProntasLigada() ? [] : ['contato']), 'avisar_presidente'],
      // O formulário de "Mudar como ele recebe": a conta e a chave nunca voltam inteiras (em branco, ficam as de antes).
      formulario: presidente
        ? { cnpj: f.cnpj ? cnpjComMascara(f.cnpj) : '', banco: f.banco ?? '', agencia: f.agencia ?? '', conta: f.contaMascara, pixTipo: f.pixTipo ?? '', pix: f.pixTipo === 'cnpj' ? null : f.pixMascara, marca: marcaDaMudanca(f.telefone) }
        : null,
    };
  }

  /** A cobrança mais nova dele que está segurada, na loja em uso (ou em qualquer uma): o id que a tela das contas abre. */
  private async segurada(tenantId: string, id: string, unidade: string | null): Promise<string | null> {
    const daLoja = unidade ? sql`and ${lojaOuUnica(sql`c.unidade_id`, tenantId)} = ${UUID.test(unidade) ? unidade : null}::uuid` : sql``;
    const [c] = linhas(
      await this.db.execute(sql`
        select c.id::text as id from conta_pagar c left join titulo_financeiro t on t.id = c.titulo_id and t.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.fornecedor_id = ${id}::uuid and c.situacao = 'segurada' and t.status is distinct from 'cancelado' ${daLoja}
         order by c.criado_em desc, c.id desc limit 1`),
    );
    return c ? String(c.id) : null;
  }

  private async trilha(tenantId: string, id: string, eu: string) {
    const hoje = hojeISO();
    return linhas(
      await this.db.execute(sql`
        select o_que as "oQue", mudancas, telefone_usado as "telefoneUsado", falou_com as "falouCom", quem_id::text as por, quem_nome as nome, perfil, criado_em as em
          from fornecedor_recebe_historico where fornecedor_id = ${id}::uuid and tenant_id = ${tenantId}::uuid
         order by criado_em desc, id desc limit 50`),
    ).map((h) => mudancaNaTela({ ...h, em: new Date(h.em).toISOString() }, eu, hoje));
  }

  // ── mudar como ele recebe: só o presidente ────────────────────────────────────────────────────────────────────────────────

  /**
   * O CNPJ, a conta e o Pix (portão da AG8). Os boletos abertos com os dados de antes voltam para "A conferir", já comparados com o
   * cadastro novo — e o que não confere com ele fica segurado. `voltaram` conta os dois.
   */
  async mudar(user: AuthUser, id: string, corpo: unknown, unidade: string | null = null) {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(ComoRecebeDto, corpo);
    const { tenantId } = user;
    const quem = quemFaz(user);
    const falouCom = cortar(d.falouCom, 80);
    if (falouCom.length < 3) recusar('falouCom: com quem você falou (de 3 a 80 letras).', 'CORPO_INVALIDO');
    const pedido = lerOPedido(d);
    const antes = await this.doCadastro(this.db, tenantId, id);
    if (await this.jaMudei(this.db, user, antes, d.versao, 'recebe', igualAoPedido(antes, pedido), falouCom)) return { ...(await this.ver(user, id, unidade)), voltaram: 0, repetido: true };
    exigirAMesma(antes, d.versao);
    comoFica(antes, pedido);
    await this.pin.conferir(user, `fornecedor:${antes.id}`, d.pin, ['presidente']);
    const lugares = await this.lugaresDasContas(tenantId, antes.id);
    const voltaram = await this.gravacao.emTransacao(async (tx, depois): Promise<number | null> => {
      const agora = await this.doCadastro(tx, tenantId, id, true);
      if (await this.jaMudei(tx, user, agora, d.versao, 'recebe', igualAoPedido(agora, pedido), falouCom)) return null;
      exigirAMesma(agora, d.versao);
      const { novo, mudancas } = comoFica(agora, pedido);
      await retratar(tx, tenantId, agora.id);
      await tx.execute(sql`
        update fornecedor_recebe
           set cnpj = ${novo.cnpj}, banco = ${novo.banco}, agencia = ${novo.agencia}, conta = ${novo.conta}, conta_mascara = ${novo.contaMascara}, pix_tipo = ${novo.pixTipo}, pix = ${novo.pix},
               pix_mascara = ${novo.pixMascara}, confirmado_em = clock_timestamp(), confirmado_por = ${quem.colaboradorId}::uuid,
               confirmado_por_nome = coalesce(${quem.nome}::text, (select nome from colaborador where id = ${quem.colaboradorId}::uuid and tenant_id = ${tenantId}::uuid)), updated_at = clock_timestamp()
         where fornecedor_id = ${agora.id}::uuid and tenant_id = ${tenantId}::uuid`);
      await tx.execute(sql`update fornecedor set cnpj = ${novo.cnpj} where id = ${agora.id}::uuid and tenant_id = ${tenantId}::uuid and cnpj is distinct from ${novo.cnpj}`);
      await this.escrever(tx, quem, agora.id, 'recebe', mudancas, { liguei: true, telefone: agora.telefone, falouCom });
      const n = await this.gravacao.voltarPeloCadastro(tx, quem, await this.comparadasComODeAntes(tx, tenantId, agora, mudancas), lugares, depois);
      depois(() => this.auditoria.registrar({
        tenantId, atorId: quem.colaboradorId, atorPerfil: quem.categoria, tipo: 'financeiro', acao: 'fornecedor_recebe_mudou', entidadeTipo: 'fornecedor', entidadeId: agora.id,
        detalhe: { campos: mudancas.map((m) => m.campo), contasParaConferir: n },
      } as any));
      return n;
    });
    return { ...(await this.ver(user, id, unidade)), voltaram: voltaram ?? 0, ...(voltaram === null ? { repetido: true } : {}) };
  }

  /** As contas abertas dele que foram comparadas com o que acabou de mudar, com o título travado (sempre na mesma ordem). */
  private async comparadasComODeAntes(tx: Executor, tenantId: string, antes: Cadastro, mudancas: readonly MudancaDoCadastro[]): Promise<string[]> {
    const mexeu = (...campos: CampoDoCadastro[]) => mudancas.some((m) => campos.includes(m.campo));
    const comOsDeAntes = [
      ...(antes.banco && mexeu('banco', 'agencia', 'conta') ? [sql`c.banco = ${antes.banco}`] : []),
      ...(antes.cnpj && mexeu('cnpj') ? [sql`c.recebe_cnpj = ${antes.cnpj}`] : []),
      ...(antes.pixTipo && antes.pixMascara && mexeu('pix') ? [sql`(c.recebe_pix_tipo = ${antes.pixTipo} and c.recebe_pix_mascara = ${antes.pixMascara})`] : []),
    ];
    if (!comOsDeAntes.length) return [];
    return linhas(
      await tx.execute(sql`
        select c.id::text as id from conta_pagar c join titulo_financeiro t on t.id = c.titulo_id and t.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.fornecedor_id = ${antes.id}::uuid and c.situacao = 'lancada' and ${STATUS_DO_TITULO} = 'aberto' and (${sql.join(comOsDeAntes, sql` or `)})
         order by t.id for update of t`),
    ).map((c) => String(c.id));
  }

  /** A cidade da loja de cada conta lançada dele: lida antes da transação (`lugarDaLoja`), para a conferência de novo. */
  private async lugaresDasContas(tenantId: string, fornecedorId: string): Promise<Map<string | null, Lugar | null>> {
    const lojas = linhas(
      await this.db.execute(sql`
        select distinct ${lojaOuUnica(sql`c.unidade_id`, tenantId)}::text as id from conta_pagar c
         where c.tenant_id = ${tenantId}::uuid and c.fornecedor_id = ${fornecedorId}::uuid and c.situacao = 'lancada'`),
    );
    const lugares = new Map<string | null, Lugar | null>();
    for (const { id } of lojas) lugares.set(id ?? null, await this.quemRecebe.lugarDaLoja(tenantId, id ?? null));
    return lugares;
  }

  // ── mudar o telefone e o e-mail: o presidente ou o gerente ────────────────────────────────────────────────────────────────

  /** Quem troca o telefone por um falso faz a conferência cair no golpista: por isso ele também pede o PIN de aprovação. */
  async mudarContato(user: AuthUser, id: string, corpo: unknown, unidade: string | null = null) {
    exigirLigada();
    if (comprasProntasLigada()) throw conflito(CONTATO_PELAS_COMPRAS.message, CONTATO_PELAS_COMPRAS.code);
    const d = lerPelaPorta(ContatoDoFornecedorDto, corpo);
    const { tenantId } = user;
    const quem = quemFaz(user);
    const pedido = { telefone: d.telefone.trim() || null, email: d.email.trim() || null };
    const igual = (f: Cadastro) => digitos(f.telefone) === digitos(pedido.telefone) && minusculo(f.email) === minusculo(pedido.email) && !f.semPin.some((s) => s.campo !== 'cnpj');
    const antes = await this.doCadastro(this.db, tenantId, id);
    if (await this.jaMudei(this.db, user, antes, d.versao, 'contato', igual(antes), null)) return { ...(await this.ver(user, id, unidade)), repetido: true };
    exigirAMesma(antes, d.versao);
    await this.pin.conferir(user, `fornecedor:${antes.id}`, d.pin, ['presidente', 'gerente']);
    const feito = await this.gravacao.emTransacao(async (tx, depois): Promise<boolean> => {
      const agora = await this.doCadastro(tx, tenantId, id, true);
      if (await this.jaMudei(tx, user, agora, d.versao, 'contato', igual(agora), null)) return false;
      exigirAMesma(agora, d.versao);
      const mudancas = await this.guardar(tx, quem, agora, pedido);
      await tx.execute(sql`
        update fornecedor set telefone = ${pedido.telefone}, email = ${pedido.email}
         where id = ${agora.id}::uuid and tenant_id = ${tenantId}::uuid and (telefone is distinct from ${pedido.telefone} or email is distinct from ${pedido.email})`);
      depois(() => this.auditoria.registrar({
        tenantId, atorId: quem.colaboradorId, atorPerfil: quem.categoria, tipo: 'financeiro', acao: 'fornecedor_contato_mudou', entidadeTipo: 'fornecedor', entidadeId: agora.id,
        detalhe: { campos: mudancas.map((m) => m.campo) },
      } as any));
      return true;
    });
    return { ...(await this.ver(user, id, unidade)), ...(feito ? {} : { repetido: true }) };
  }

  // ── o mesmo, pela porta das compras (CF-14) ─────────────────────────────────────────────────

  /** O contato que VALE para conferir uma cobrança. `semPin`: o do cadastro mudou por outro caminho, e ninguém confirmou. */
  async contatoQueVale(ex: Executor, tenantId: string, id: string): Promise<Contato & { semPin: boolean }> {
    const f = await this.doCadastro(ex, tenantId, id);
    return { telefone: f.telefone, email: f.email, semPin: f.semPin.some((s) => s.campo !== 'cnpj') };
  }
  /** O contato novo passa a valer, e a história guarda o de antes. Na transação de quem já conferiu o PIN, ANTES de mudar o cadastro: o retrato nasce dele. */
  async guardarContato(tx: Executor, quem: QuemFaz, id: string, novo: Contato): Promise<MudancaDoCadastro[]> {
    return this.guardar(tx, quem, await this.doCadastro(tx, quem.tenantId, id, true), novo);
  }

  // ── as peças das duas portas ──────────────────────────────────────────────────────────────────────────────────────────────

  private async guardar(tx: Executor, quem: QuemFaz, antes: Cadastro, novo: Contato): Promise<MudancaDoCadastro[]> {
    const mudancas: MudancaDoCadastro[] = [
      ...(digitos(antes.telefone) !== digitos(novo.telefone) ? [{ campo: 'telefone' as const, de: antes.telefone, para: novo.telefone }] : []),
      ...(minusculo(antes.email) !== minusculo(novo.email) ? [{ campo: 'email' as const, de: antes.email, para: novo.email }] : []),
    ];
    await retratar(tx, quem.tenantId, antes.id);
    await tx.execute(sql`
      update fornecedor_recebe set telefone = ${novo.telefone}, email = ${novo.email}, updated_at = clock_timestamp()
       where fornecedor_id = ${antes.id}::uuid and tenant_id = ${quem.tenantId}::uuid`);
    await this.escrever(tx, quem, antes.id, 'contato', mudancas, {});
    return mudancas;
  }

  /** O mesmo pedido outra vez (a resposta não chegou): já está como a pessoa pediu, e foi ela quem mudou por último. */
  private async jaMudei(ex: Executor, user: AuthUser, f: Cadastro, vista: string, oQue: 'recebe' | 'contato', igual: boolean, falouCom: string | null): Promise<boolean> {
    if (!igual || f.versao === vista) return false;
    const [h] = linhas(
      await ex.execute(sql`
        select quem_id::text as por, falou_com as "falouCom" from fornecedor_recebe_historico
         where fornecedor_id = ${f.id}::uuid and tenant_id = ${user.tenantId}::uuid and o_que = ${oQue} order by criado_em desc, id desc limit 1`),
    );
    return h?.por === user.colaboradorId && (h.falouCom ?? null) === falouCom;
  }

  private async escrever(tx: Executor, quem: { tenantId: string; colaboradorId: string; categoria: string; nome: string | null }, id: string, oQue: 'recebe' | 'contato', mudancas: readonly MudancaDoCadastro[], o: { liguei?: boolean; telefone?: string | null; falouCom?: string }): Promise<void> {
    await tx.execute(sql`
      insert into fornecedor_recebe_historico (tenant_id, fornecedor_id, o_que, mudancas, liguei, telefone_usado, falou_com, quem_id, quem_nome, perfil)
      values (${quem.tenantId}::uuid, ${id}::uuid, ${oQue}, ${JSON.stringify(mudancas)}::jsonb, ${!!o.liguei}, ${o.telefone ?? null}, ${o.falouCom ?? null}, ${quem.colaboradorId}::uuid,
              coalesce(${quem.nome}::text, (select nome from colaborador where id = ${quem.colaboradorId}::uuid and tenant_id = ${quem.tenantId}::uuid)), ${quem.categoria})`);
  }
}

function exigirAMesma(f: Cadastro, vista: string): void {
  if (f.versao !== vista) throw conflito(mudou, 'FORNECEDOR_MUDOU');
}

// ─────────────────────────────── o pedido, conferido ───────────────────────────────

/** O formulário lido: cada campo no formato que se guarda. O que não serve é recusado aqui, com o motivo. */
export function lerOPedido(d: Pick<ComoRecebeDto, 'cnpj' | 'banco' | 'agencia' | 'conta' | 'pixTipo' | 'pix'>): Pedido {
  const cnpj = cnpjLimpo(d.cnpj) || null;
  const banco = d.banco || null;
  const agencia = d.agencia.trim() ? agenciaDoBanco(d.agencia) : null;
  if (d.agencia.trim() && !agencia) recusar('Confira a agência: só os números, com o dígito se ela tiver.', 'CORPO_INVALIDO');
  const conta = d.conta?.trim() ? contaDoBanco(d.conta) : null;
  if (d.conta?.trim() && !conta) recusar('Confira a conta: os números, com o dígito depois do hífen.', 'CORPO_INVALIDO');
  if (!banco && (agencia || conta)) recusar('Falta o banco desta conta.', 'FALTA_O_BANCO');
  const pixTipo = d.pixTipo || null;
  const escrito = d.pix?.trim() ?? '';
  if (escrito && !pixTipo) recusar('Escolha o tipo da chave Pix.', 'FALTA_O_TIPO_DO_PIX');
  if (escrito && pixTipo === 'nao_tem') recusar('Se ele não recebe por Pix, deixe a chave em branco.', 'PIX_NAO_E_DO_TIPO');
  const pix = escrito && pixTipo ? chaveDoCadastro(pixTipo, escrito) : null;
  if (escrito && !pix) recusar('Confira a chave Pix: ela não é do tipo escolhido.', 'PIX_NAO_E_DO_TIPO');
  if (pixTipo === 'cnpj' && !cnpj) recusar('Para a chave Pix ser o CNPJ, preencha o CNPJ.', 'FALTA_O_CNPJ');
  if (pixTipo === 'cnpj' && pix && pix !== cnpj) recusar('A chave Pix do tipo CNPJ é o CNPJ do próprio fornecedor.', 'PIX_NAO_E_DO_TIPO');
  return { cnpj, banco, agencia, conta, pixTipo, pix: pixTipo === 'cnpj' ? cnpj : pix };
}

const chaveDeAgora = (f: Pick<Cadastro, 'pixTipo' | 'pix' | 'cnpj'>): string | null => (f.pixTipo === 'cnpj' ? f.cnpj : abrir(f.pix));

/** O cadastro já está como o pedido diz? Em branco, a conta e a chave ficam as de antes — então servem as que estão lá. */
function igualAoPedido(f: Cadastro, p: Pedido): boolean {
  return f.cnpj === p.cnpj && f.banco === p.banco && f.agencia === p.agencia && (!p.conta || p.conta === abrir(f.conta)) && f.pixTipo === p.pixTipo && (!p.pix || p.pix === chaveDeAgora(f));
}

/** Como o cadastro fica com o pedido, e o que muda (mascarado). Nada é gravado aqui: serve também para recusar antes do PIN. */
export function comoFica(f: Pick<Cadastro, keyof ComoFica>, p: Pedido): { novo: ComoFica; mudancas: MudancaDoCadastro[] } {
  const outroLugar = p.banco !== f.banco || p.agencia !== f.agencia;
  if (p.banco && !p.conta && f.contaMascara && outroLugar) recusar('O banco ou a agência mudou: digite a conta nova, com o dígito.', 'FALTA_A_CONTA');
  const temChave = p.pixTipo === 'nao_tem' || p.pixTipo === null || !!p.pix || (p.pixTipo === f.pixTipo && !!f.pixMascara);
  if (!temChave) recusar('Digite a chave Pix do tipo escolhido.', 'FALTA_A_CHAVE');
  const contaMudou = p.banco ? !!p.conta && p.conta !== abrir(f.conta) : !!f.contaMascara;
  const pixMudou = p.pixTipo !== f.pixTipo || (!!p.pix && p.pix !== chaveDeAgora(f));
  const guardaPix = pixMudou && !!p.pix && p.pixTipo !== 'cnpj';
  if (((contaMudou && p.conta) || guardaPix) && !chaveSegredosDisponivel())
    recusar('Não dá para guardar a conta e o Pix agora: falta uma configuração do servidor. Fale com o suporte da DMS.', 'SEM_CHAVE_DOS_SEGREDOS', HttpStatus.SERVICE_UNAVAILABLE);
  const novo: ComoFica = {
    cnpj: p.cnpj,
    banco: p.banco,
    agencia: p.agencia,
    conta: !contaMudou ? f.conta : p.conta ? cifrar(p.conta) : null,
    contaMascara: !contaMudou ? f.contaMascara : mascaraDaConta(p.conta),
    pixTipo: p.pixTipo,
    pix: !pixMudou ? f.pix : guardaPix ? cifrar(p.pix as string) : null,
    pixMascara: !pixMudou && p.pixTipo !== 'cnpj' ? f.pixMascara : mascaraDoPix(p.pixTipo, p.pix),
  };
  const troca = (campo: CampoDoCadastro, de: string | null, para: string | null, sim = de !== para): MudancaDoCadastro[] => (sim ? [{ campo, de, para }] : []);
  return {
    novo,
    mudancas: [
      ...troca('cnpj', f.cnpj && cnpjComMascara(f.cnpj), p.cnpj && cnpjComMascara(p.cnpj)),
      ...troca('banco', f.banco, p.banco),
      ...troca('agencia', f.agencia, p.agencia),
      ...troca('conta', f.contaMascara, novo.contaMascara, contaMudou),
      ...troca('pix', pixEscrito(f.pixTipo, f.pixMascara), pixEscrito(p.pixTipo, novo.pixMascara), pixMudou),
    ],
  };
}

// ─────────────────────────────── os textos ───────────────────────────────

const mesAno = (dia: string): string => `${dia.slice(5, 7)}/${dia.slice(0, 4)}`;
const enumerar = (L: readonly string[]): string => (L.length < 2 ? L.join('') : `${L.slice(0, -1).join(', ')} e ${L[L.length - 1]}`);
const maiuscula = (s: string): string => s.slice(0, 1).toUpperCase() + s.slice(1);
const minuscula = (s: string): string => s.slice(0, 1).toLowerCase() + s.slice(1);

/** "Banco 341 · agência 0001 · conta terminada em 45-6" */
export function contaEscrita(f: Pick<Cadastro, 'banco' | 'agencia' | 'contaMascara'>): string | null {
  if (!f.banco) return null;
  return [`Banco ${f.banco}`, f.agencia && `agência ${f.agencia}`, f.contaMascara && `conta ${f.contaMascara}`].filter(Boolean).join(' · ');
}
/** "O CNPJ", "O e-mail f***@boacarne.exemplo", "Não tem" */
export function pixEscrito(tipo: PixNoCadastro | null, mascara: string | null): string | null {
  if (!tipo) return null;
  if (tipo === 'nao_tem') return 'Não tem';
  if (tipo === 'cnpj') return 'O CNPJ';
  return `${{ email: 'O e-mail', telefone: 'O telefone', aleatoria: 'A chave aleatória' }[tipo]}${mascara ? ` ${mascara}` : ''}`;
}

/** A marca do diálogo: o telefone é o que já estava aqui, nunca o de quem pediu a mudança. */
export const marcaDaMudanca = (telefone: string | null): string =>
  telefone ? `Liguei para o fornecedor no ${telefone}, e ele confirmou a mudança` : 'Falei com o fornecedor por um contato que eu já tinha, e ele confirmou a mudança';

function mudouSemOPin(s: { campo: 'cnpj' | 'telefone' | 'email'; hoje: string | null }): string {
  const nome = { cnpj: 'O CNPJ', telefone: 'O telefone', email: 'O e-mail' }[s.campo];
  const hoje = s.campo === 'cnpj' && s.hoje ? cnpjComMascara(s.hoje) : s.hoje;
  const como = hoje ? `mudou no cadastro sem o PIN de aprovação: está ${hoje}` : 'saiu do cadastro sem o PIN de aprovação';
  return `${nome} ${como}. ${s.campo === 'telefone' && hoje ? 'Não ligue nesse número: v' : 'V'}ale o de antes, até alguém confirmar com o PIN.`;
}

/** Uma linha de "O que mudou". `contaDeAntes` = o que a gaveta mostra embaixo da conta nova. */
export function mudancaNaTela(
  h: { oQue: 'recebe' | 'contato'; mudancas: MudancaDoCadastro[]; telefoneUsado?: string | null; falouCom?: string | null; por: string | null; nome: string | null; perfil: string | null; em: string },
  eu: string, hoje: string,
): { quando: string; quem: string | null; texto: string; contaDeAntes: string | null } {
  const de = (campo: CampoDoCadastro) => h.mudancas.find((m) => m.campo === campo);
  const [banco, agencia, conta] = [de('banco'), de('agencia'), de('conta')];
  const nova = [banco?.para && `banco ${banco.para}`, agencia?.para && `agência ${agencia.para}`, conta?.para && `conta ${conta.para}`].filter(Boolean).join(', ');
  const passou = (nome: string, m: MudancaDoCadastro | undefined) => (m ? [m.para ? `${nome} passou a ser ${nome === 'a chave Pix' ? minuscula(m.para) : m.para}` : `${nome} saiu do cadastro`] : []);
  const pix = de('pix');
  const frases = [
    ...passou('o CNPJ', de('cnpj')),
    ...(banco || agencia || conta ? [nova ? `a conta mudou para ${nova}` : 'a conta do banco saiu do cadastro'] : []),
    ...(pix?.para === 'Não tem' ? ['ele não recebe mais por Pix'] : passou('a chave Pix', pix)),
    ...passou('o telefone', de('telefone')),
    ...passou('o e-mail', de('email')),
  ];
  if (!frases.length) frases.push(h.oQue === 'recebe' ? 'como ele recebe foi confirmado, sem mudar nada' : 'o telefone e o e-mail foram confirmados');
  const minha = !!h.por && h.por === eu;
  const falou = h.falouCom ? ` ${minha ? 'Você marcou' : 'Marcou'} que falou com ${h.falouCom}${h.telefoneUsado ? ` no ${h.telefoneUsado}` : ''}.` : '';
  const antiga = banco?.de || conta?.de ? [banco?.de && `banco ${banco.de}`, conta?.de && `conta ${conta.de}`].filter(Boolean).join(', ') : null;
  return { quando: quandoFoi(h.em, hoje), quem: `${pessoaNaTela(h, eu)}, com o PIN`, texto: `${maiuscula(frases.join('; '))}.${falou}`, contaDeAntes: antiga ? `Antes: ${antiga}` : null };
}
