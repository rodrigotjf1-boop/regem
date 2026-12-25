import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { lerBoleto, type BoletoLido } from '../../common/boleto';
import { reais } from '../../common/documento-por-foto';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { paraCentavos } from '../../util/dinheiro';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { contaDaPessoa, exigirAcao, exigirVersao, lerConta, procurarConta, type ContaAgora } from './conta-agora';
import {
  anotar, conflito, cortar, ehPresidente, exigirLigada, exigirPresidente, fotoDaEmpresa, inteiro, linhas, lojaDaEscrita, naoAchei, proibido, quemFaz, recusar,
  telefoneDoCadastro, TEXTOS_DAS_CONTAS, veValores, type Executor,
} from './contas.comum';
import { diaBr, situacaoDaConta, soDoPresidente, type Acao, type Categoria, type Situacao } from './contas.regras';
import {
  AbrirFotoDto, BaixaComPinDto, BaixaPeloExtratoDto, ContaAMaoDto, DescartarContaDto, LancarAMaoDto, LancarContaDto, LiberarContaDto, VersaoDto,
} from './dto/contas-a-pagar.dto';
import { hojeNaLoja, janelaDaConta, procurarNoExtrato } from './extrato-das-contas';
import { cobrancaDe, GravacaoDasContas } from './gravacao-das-contas.service';
import { PinDasContasService, type AlvoDoPin } from './pin-das-contas.service';
import { textoDoMotivo } from './quem-recebe';
import { QuemRecebeService, type Cobranca, type Conferida } from './quem-recebe.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PORTAS DA TELA (Financeiro › Contas a pagar) — cada escrita na MESMA ordem:
//   1. a chave ligada e o papel;  2. o corpo pela porta (`lerPelaPorta`);  3. a conta que a pessoa vê;
//   4. é a repetição do que ela já fez? devolve o que foi feito (V149);  5. ela pode, e é a conta que ela viu?;
//   6. as outras recusas;  7. o PIN de aprovação;  8. a transação que trava, pergunta 4 e 5 de novo e grava.
// O PIN vem depois de tudo o que já impede, para a tentativa não se gastar à toa. Nenhuma porta paga nada.

/** O que a tela recebe de volta: como a conta ficou. */
export interface Saida {
  ok: true;
  id: string;
  situacao: Situacao | 'descartada' | 'desfeita' | 'fora';
  tituloId: string | null;
  /** O mesmo pedido outra vez: nada foi feito de novo. */
  repetido?: true;
  /** O boleto entrou na conta que o recebimento já tinha criado. */
  juntou?: true;
  /** Por que ficou segurada. */
  motivos?: string[];
}

/** Só o que chegou como fornecedor novo, com o nome de quem recebe escrito, pode ser cadastrado junto. */
export const podeCadastrar = (c: Pick<ContaAgora, 'base' | 'porque' | 'fornecedorId' | 'recebeNome'>): boolean =>
  c.base === 'conferir' && c.porque === 'fornecedor_novo' && !c.fornecedorId && !!c.recebeNome;
/** E só quem mexe nos cadastros. A mesma régua na gaveta (que botão mostrar) e na gravação. */
export const cadastraFornecedor = (u: Pick<AuthUser, 'categoria' | 'permissoes'>): boolean => ehPresidente(u) || podeAcessar(u.permissoes, 'cadastros');

const JA_CHEGOU = 'Esta cobrança já está nas contas a pagar.';

/**
 * O passo 7. A gaveta manda o PIN digitado, e ele é conferido aqui. Na conversa com o Mister, a pessoa digita o PIN na página dele, que
 * confere ANTES de a proposta ser feita: quem executa a proposta entra por `…ComOPinConferido`, e nenhum controlador chama esses quatro
 * (`nada-paga.spec.ts`).
 */
type PassoDoPin = (alvo: AlvoDoPin, niveis: readonly ('presidente' | 'gerente')[], lojaId: string | null) => Promise<void>;
const JA_CONFERIDO: PassoDoPin = async () => undefined;
type SemPin<T> = Omit<T, 'pin'>;

@Injectable()
export class ContasAPagarService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly gravacao: GravacaoDasContas,
    private readonly quemRecebe: QuemRecebeService,
    private readonly pin: PinDasContasService,
  ) {}

  /** Como a conta ficou, lida depois de confirmar. */
  private async saida(tenantId: string, id: string, mais: Partial<Saida> = {}): Promise<Saida> {
    const c = await lerConta(this.db, tenantId, id);
    const hoje = await hojeNaLoja(this.db, tenantId, c?.lojaId ?? null);
    const fora = c?.gravada === 'descartada' || c?.gravada === 'desfeita' ? c.gravada : 'fora';
    return { ok: true, id: c?.id ?? id, situacao: c && c.base !== 'fora' ? situacaoDaConta(c.base, c.vencimento, hoje) : fora, tituloId: c?.tituloId ?? null, ...mais };
  }

  private digitado(user: AuthUser, pin: string): PassoDoPin {
    return (alvo, niveis, lojaId) => this.pin.conferir(user, alvo, pin, niveis, lojaId);
  }

  private textos(user: AuthUser, k: Conferida): string[] {
    return k.resultado.motivos.map((m) => textoDoMotivo(m, veValores(user)));
  }

  // ── lançar ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * A conta digitada: o código (se houver) é conferido pelos dígitos, e quem recebe, pela mesma régua de todo mundo. O que não confere
   * fica segurado, e a resposta diz por quê — nada é lançado.
   */
  async lancarAMao(user: AuthUser, unidade: string | null, corpo: unknown): Promise<Saida> {
    exigirLigada();
    const d = lerPelaPorta(LancarAMaoDto, corpo);
    return this.lancarAMaoCom(user, unidade, d, this.digitado(user, d.pin));
  }
  /** A conta que a pessoa ditou ao Mister, com o PIN conferido na página dele. Os campos passam pela mesma porta. */
  async lancarAMaoComOPinConferido(user: AuthUser, unidade: string | null, conta: unknown): Promise<Saida> {
    exigirLigada();
    return this.lancarAMaoCom(user, unidade, lerPelaPorta(ContaAMaoDto, conta), JA_CONFERIDO);
  }
  private async lancarAMaoCom(user: AuthUser, unidade: string | null, d: ContaAMaoDto, conferirOPin: PassoDoPin): Promise<Saida> {
    const { tenantId } = user;
    const quem = quemFaz(user);
    const loja = await lojaDaEscrita(this.db, user, unidade, d.lojaId);
    this.exigirCategoria(user, d.categoria);
    const id = uuidDeChave('conta-a-mao', tenantId, d.chave);
    const lido = codigoDigitado(d);
    const c: Cobranca = {
      origem: 'digitada',
      lojaId: loja.id,
      tipo: !lido.boleto ? 'sem_codigo' : lido.boleto.tipo === 'bancario' ? 'boleto' : 'arrecadacao',
      codigoDeBarras: lido.boleto?.codigoDeBarras ?? null,
      linhaDigitavel: lido.boleto?.linhaDigitavel ?? null,
      segmento: lido.boleto?.segmento ?? null,
      nome: null, documento: null, pix: null,
      valorCentavos: paraCentavos(d.valor),
      vencimento: lido.vencimento,
      descricao: cortar(d.descricao, 200),
      categoria: d.categoria,
      fornecedorId: d.fornecedorId ?? null,
    };
    if ((c.descricao ?? '').length < 2) recusar('Escreva o que é a conta.', 'CORPO_INVALIDO');
    const fotoRef = d.fotoRef ?? null;
    const recorrencia = d.recorrencia ?? 'nenhuma';
    if (await this.jaFoiLancadaAMao(this.db, tenantId, id, c, fotoRef, recorrencia)) return this.saida(tenantId, id, { repetido: true });
    fotoDaEmpresa(fotoRef, tenantId);
    if (c.fornecedorId && !linhas(await this.db.execute(sql`select 1 from fornecedor where id = ${c.fornecedorId}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`)).length)
      recusar('Fornecedor não encontrado.', 'FORNECEDOR_NAO_ENCONTRADO');
    await this.exigirQueNaoChegou(user, unidade, c.codigoDeBarras);
    await conferirOPin('lancar_a_mao', ['presidente', 'gerente'], loja.id);
    const lugar = await this.quemRecebe.lugarDaLoja(tenantId, loja.id);
    const feito = await this.gravacao.emTransacao(async (tx, depois): Promise<{ id: string; mais: Partial<Saida> }> => {
      // Dois pedidos da mesma gaveta, juntos: o segundo espera o primeiro e devolve o que ele fez.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`conta-a-mao|${id}`}, 0))`);
      if (await this.jaFoiLancadaAMao(tx, tenantId, id, c, fotoRef, recorrencia)) return { id, mais: { repetido: true } };
      const g = await this.gravacao.guardar(tx, quem, c, lugar, { id, fotoRef, recorrencia }, depois);
      if (g.jaEstava) throw conflito(JA_CHEGOU, 'CONTA_JA_CHEGOU');
      if (g.situacao === 'segurada') return { id: g.id, mais: { motivos: this.textos(user, g.conferida) } };
      const conta = await this.gravacao.travar(tx, tenantId, { id: g.id, contaId: g.id, tituloId: null });
      const { juntou } = await this.gravacao.porNasContas(tx, quem, conta, { como: 'pin', categoria: d.categoria, fornecedorId: g.conferida.fornecedor?.id ?? null }, depois);
      if (g.conferida.todoMesId && c.codigoDeBarras) await this.quemRecebe.aprenderDeQuemE(tx, tenantId, g.conferida.todoMesId, { nome: null, cnpj: null, codigoDeBarras: c.codigoDeBarras });
      return { id: g.id, mais: juntou ? { juntou } : {} };
    });
    return this.saida(tenantId, feito.id, feito.mais);
  }

  /**
   * O mesmo pedido outra vez? A comparação é com o que ficou gravado na COBRANÇA (o título pode ter sido corrigido depois) e olha todo
   * campo que a gaveta tem (V149). Igual → é a repetição; diferente → 409: a gaveta mudou depois de lançar.
   */
  private async jaFoiLancadaAMao(ex: Executor, tenantId: string, id: string, c: Cobranca, fotoRef: string | null, recorrencia: string): Promise<boolean> {
    const [l] = linhas(
      await ex.execute(sql`
        select descricao, categoria, valor_centavos as valor, to_char(vencimento, 'YYYY-MM-DD') as vencimento, recorrencia, unidade_id::text as loja,
               case when achado_por = 'escolhido' then fornecedor_id::text end as fornecedor, foto_ref as foto, codigo_barras as codigo
          from conta_pagar where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`),
    );
    if (!l) return false;
    const gravada = [l.descricao, l.categoria, inteiro(l.valor), l.vencimento, l.recorrencia, l.loja, l.fornecedor, l.foto, l.codigo];
    const pedida = [c.descricao, c.categoria, c.valorCentavos, c.vencimento, recorrencia, c.lojaId, c.fornecedorId, fotoRef, c.codigoDeBarras];
    if (gravada.every((v, i) => (v ?? null) === (pedida[i] ?? null))) return true;
    throw conflito(`Esta conta já foi lançada, como "${l.descricao}". Para lançar outra, feche e abra de novo.`, 'CONTA_JA_CADASTRADA', { id });
  }

  /** O código que já está nas contas (conferido por aqui, ou lançado antes pelo Mister): não se lança de novo, e o PIN não se gasta. */
  private async exigirQueNaoChegou(user: AuthUser, unidade: string | null, codigo: string | null): Promise<void> {
    if (!codigo) return;
    const { tenantId } = user;
    const [l] = linhas(
      await this.db.execute(sql`
        select c.id::text as id from conta_pagar c left join titulo_financeiro t on t.id = c.titulo_id and t.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.identidade = ${`cod:${codigo}`} and (c.situacao in ('segurada', 'conferir') or (c.situacao = 'lancada' and t.status <> 'cancelado'))
        union all
        select t.id::text from mister_documento d join titulo_financeiro t on t.id = d.titulo_id and t.tenant_id = d.tenant_id and t.status <> 'cancelado'
         where d.tenant_id = ${tenantId}::uuid and d.codigo_barras = ${codigo} and d.situacao = 'lancado'
        limit 1`),
    );
    if (!l) return;
    // A tela abre a que já existe — se a pessoa a vê. A de outra loja só é dita que existe (V130).
    const vista = await procurarConta(this.db, user, unidade, l.id);
    throw conflito(JA_CHEGOU, 'CONTA_JA_CHEGOU', vista ? { id: vista.id } : undefined);
  }

  /** Aluguel e seguro são do presidente (o contrato não é do gerente). */
  private exigirCategoria(user: AuthUser, categoria: Categoria): void {
    if (!ehPresidente(user) && soDoPresidente(categoria)) throw proibido('Aluguel e seguro quem lança é o presidente.', 'SO_PRESIDENTE');
  }

  /**
   * "Lançar" o que está a conferir (CB-4: presidente e gerente, cada um com o PIN dele). Na hora de gravar, tudo é conferido de novo:
   * se alguma coisa deixou de bater, a conta fica segurada e nada é lançado.
   */
  async lancar(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Saida> {
    exigirLigada();
    const d = lerPelaPorta(LancarContaDto, corpo);
    return this.lancarCom(user, unidade, id, d, this.digitado(user, d.pin));
  }
  async lancarComOPinConferido(user: AuthUser, unidade: string | null, id: string, d: SemPin<LancarContaDto>): Promise<Saida> {
    exigirLigada();
    return this.lancarCom(user, unidade, id, d, JA_CONFERIDO);
  }
  private async lancarCom(user: AuthUser, unidade: string | null, id: string, d: SemPin<LancarContaDto>, conferirOPin: PassoDoPin): Promise<Saida> {
    const { tenantId } = user;
    const quem = quemFaz(user);
    const c = await contaDaPessoa(this.db, user, unidade, id);
    const jaLancei = (a: ContaAgora) => a.gravada === 'lancada' && a.lancada.como === 'pin' && a.lancada.por === user.colaboradorId;
    if (jaLancei(c)) return this.saida(tenantId, c.id, { repetido: true });
    const pode = (a: ContaAgora) => { exigirAcao(a, user, 'lancar'); exigirVersao(a, d.versao); };
    pode(c);
    this.exigirCategoria(user, d.categoria);
    if (!c.valorCentavos) recusar('Falta o valor desta conta. Descarte e lance à mão, com o valor do papel.', 'SEM_VALOR');
    if (d.cadastrarFornecedor && !podeCadastrar(c)) recusar('Não há o nome de quem recebe para cadastrar. Cadastre em Cadastros › Fornecedores.', 'SEM_NOME_PARA_CADASTRAR');
    if (d.cadastrarFornecedor && !cadastraFornecedor(user)) throw proibido('Cadastrar fornecedor pede a permissão de cadastros.', 'SEM_CADASTROS');
    await conferirOPin(`conta:${c.id}`, ['presidente', 'gerente'], c.lojaId);
    const lugar = await this.quemRecebe.lugarDaLoja(tenantId, c.lojaId);
    const feito = await this.gravacao.emTransacao(async (tx, depois): Promise<{ mais?: Partial<Saida>; segurou?: Conferida }> => {
      const agora = await this.gravacao.travar(tx, tenantId, c);
      if (jaLancei(agora)) return { mais: { repetido: true } };
      pode(agora);
      const k = await this.quemRecebe.conferir(tx, tenantId, cobrancaDe(agora, d.categoria), lugar, { contaId: agora.contaId, tituloId: agora.tituloId });
      if (k.resultado.veredito === 'segurar') {
        await this.gravacao.segurar(tx, quem, agora, k, depois);
        return { segurou: k };
      }
      const cadastra = !!d.cadastrarFornecedor && !k.fornecedor && podeCadastrar(agora);
      const fornecedorId = cadastra
        ? await this.gravacao.cadastrarFornecedor(tx, tenantId, { nome: agora.recebeNome as string, cnpj: agora.recebeCnpj })
        : (k.fornecedor?.id ?? agora.fornecedorId);
      const { juntou } = await this.gravacao.porNasContas(tx, quem, agora, { como: 'pin', categoria: d.categoria, fornecedorId, conferida: k }, depois);
      if (k.todoMesId) await this.quemRecebe.aprenderDeQuemE(tx, tenantId, k.todoMesId, { nome: agora.recebeNome, cnpj: agora.recebeCnpj, codigoDeBarras: agora.codigoDeBarras });
      return { mais: juntou ? { juntou } : {} };
    });
    if (feito.segurou) throw conflito('Antes de lançar, conferi de novo, e alguma coisa não bate. A conta ficou segurada por suspeita.', 'CONTA_SEGURADA', { motivos: this.textos(user, feito.segurou) });
    return this.saida(tenantId, c.id, feito.mais);
  }

  /**
   * "Liberar e lançar" (CB-3): só o presidente, com o PIN, o motivo e a marca de que ligou no número do cadastro. O "sim" vale para
   * ESTA conta: o cadastro, os bancos e a média não aprendem nada com ela.
   */
  async liberar(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Saida> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(LiberarContaDto, corpo);
    return this.liberarCom(user, unidade, id, d, this.digitado(user, d.pin));
  }
  /** Quem chama prova que a pessoa disse ter ligado (o botão "Liguei: é dele" da conversa). */
  async liberarComOPinConferido(user: AuthUser, unidade: string | null, id: string, d: SemPin<LiberarContaDto>): Promise<Saida> {
    exigirLigada();
    exigirPresidente(user);
    return this.liberarCom(user, unidade, id, d, JA_CONFERIDO);
  }
  private async liberarCom(user: AuthUser, unidade: string | null, id: string, d: SemPin<LiberarContaDto>, conferirOPin: PassoDoPin): Promise<Saida> {
    const { tenantId } = user;
    const quem = quemFaz(user);
    const motivo = cortar(d.motivo, 255);
    if (motivo.length < 10) recusar('motivo: de 10 a 255 letras.', 'CORPO_INVALIDO');
    const c = await contaDaPessoa(this.db, user, unidade, id);
    const jaLiberei = (a: ContaAgora) => a.gravada === 'lancada' && a.liberada?.por === user.colaboradorId;
    if (jaLiberei(c)) return this.saida(tenantId, c.id, { repetido: true });
    const pode = (a: ContaAgora) => { exigirAcao(a, user, 'liberar'); exigirVersao(a, d.versao); };
    pode(c);
    if (!c.valorCentavos) recusar('Falta o valor desta conta. Descarte e lance à mão, com o valor do papel.', 'SEM_VALOR');
    await conferirOPin(`conta:${c.id}`, ['presidente'], c.lojaId);
    const mais = await this.gravacao.emTransacao(async (tx, depois): Promise<Partial<Saida>> => {
      const agora = await this.gravacao.travar(tx, tenantId, c);
      if (jaLiberei(agora)) return { repetido: true };
      pode(agora);
      const liguei = (await telefoneDoCadastro(tx, tenantId, agora.fornecedorId)) ?? 'caminho_oficial';
      const { juntou } = await this.gravacao.porNasContas(tx, quem, agora, { como: 'liberada', categoria: agora.categoria, fornecedorId: agora.fornecedorId, motivo, liguei }, depois);
      return juntou ? { juntou } : {};
    });
    return this.saida(tenantId, c.id, mais);
  }

  // ── tirar das contas ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /** "Descartar": não é conta. Sem PIN (nada sai da empresa), e a cobrança fica guardada: se voltar, a tela conta o que houve. */
  async descartar(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Saida> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(DescartarContaDto, corpo);
    const c = await contaDaPessoa(this.db, user, unidade, id);
    if (c.gravada === 'descartada' && c.saiu?.por === user.colaboradorId && c.saiu.motivo === d.motivo) return this.saida(user.tenantId, c.id, { repetido: true });
    const podeAgora = this.pode(user, 'descartar', d.versao);
    podeAgora(c);
    await this.gravacao.tirar(quemFaz(user), c, { situacao: 'descartada', motivo: d.motivo, podeAgora });
    return this.saida(user.tenantId, c.id);
  }

  /** "Desfazer o lançamento": a conta sai das contas a pagar (sem baixa nenhuma: a baixa se desfaz antes). */
  async desfazerLancamento(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Saida> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(VersaoDto, corpo);
    const c = await contaDaPessoa(this.db, user, unidade, id);
    if (c.gravada === 'desfeita' && c.saiu?.por === user.colaboradorId) return this.saida(user.tenantId, c.id, { repetido: true });
    const podeAgora = this.pode(user, 'desfazer_lancamento', d.versao);
    podeAgora(c);
    await this.gravacao.tirar(quemFaz(user), c, { situacao: 'desfeita', motivo: 'pela_tela', podeAgora });
    return this.saida(user.tenantId, c.id);
  }

  private pode(user: AuthUser, acao: Acao, versao: string): (a: ContaAgora) => void {
    return (a) => { exigirAcao(a, user, acao); exigirVersao(a, versao); };
  }

  // ── "Já paguei" e a baixa ─────────────────────────────────────────────────────────────────────────────────────────────────

  /** "Já paguei" (CB-6): a conta para de avisar e espera a prova. Não é baixa: nada entra no livro. */
  async jaPaguei(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Saida> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(VersaoDto, corpo);
    const c = await contaDaPessoa(this.db, user, unidade, id);
    if (c.base === 'esperando') return this.saida(user.tenantId, c.id, { repetido: true });
    const podeAgora = this.pode(user, 'ja_paguei', d.versao);
    podeAgora(c);
    const novo = await this.gravacao.jaPaguei(quemFaz(user), c, 'tela', podeAgora);
    return this.saida(user.tenantId, c.tituloId as string, novo ? {} : { repetido: true });
  }

  async desfazerJaPaguei(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Saida> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(VersaoDto, corpo);
    const c = await contaDaPessoa(this.db, user, unidade, id);
    const podeAgora = this.pode(user, 'desfazer_ja_paguei', d.versao);
    podeAgora(c);
    await this.gravacao.desfazerJaPaguei(quemFaz(user), c, podeAgora);
    return this.saida(user.tenantId, c.id);
  }

  /**
   * "Dar baixa pelo extrato" (CB-5): um toque, sem PIN — a prova é a linha do banco. A que a pessoa viu é procurada de novo aqui, com a
   * mesma régua: a linha que já fechou outra conta, que o banco trocou ou que não é mais do mesmo valor não serve.
   */
  async baixaPeloExtrato(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Saida> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(BaixaPeloExtratoDto, corpo);
    const { tenantId } = user;
    const c = await contaDaPessoa(this.db, user, unidade, id);
    const [antes] = linhas(
      await this.db.execute(sql`
        select count(*) filter (where situacao = 'feita')::int as feitas, count(*) filter (where situacao = 'desfeita')::int as desfeitas
          from conta_pagar_baixa where tenant_id = ${tenantId}::uuid and titulo_id = ${c.tituloId}::uuid and banco_lancamento_id = ${d.linhaId}::uuid`),
    );
    if (Number(antes?.feitas)) return this.saida(tenantId, c.id, { repetido: true });
    const pode = this.pode(user, 'baixa_pelo_extrato', d.versao);
    pode(c);
    const hoje = await hojeNaLoja(this.db, tenantId, c.lojaId);
    const linha = (await procurarNoExtrato(this.db, tenantId, [janelaDaConta(c, hoje)], d.linhaId)).get(c.id);
    if (!linha) throw conflito('Este pagamento do extrato não serve mais para esta conta. Veja como ela está agora.', 'LINHA_NAO_SERVE', { situacao: c.base });
    const r = await this.gravacao.darBaixa(quemFaz(user), c, {
      // A mesma linha depois de a baixa ser desfeita é outra intenção: a chave conta as desfeitas.
      chave: `baixa-extrato-${linha.id}-${Number(antes?.desfeitas ?? 0)}`,
      valorCentavos: linha.centavos,
      pagoEm: linha.data,
      forma: /\bpix\b/i.test(linha.descricao) ? 'pix' : 'transferencia',
      prova: 'extrato',
      linha,
      podeAgora: (a) => { pode(a); mesmoSaldo(c, a); },
    });
    return this.saida(tenantId, c.tituloId as string, r.repetido ? { repetido: true } : {});
  }

  /** "Dar baixa com o PIN" (CB-5): sem o pagamento no extrato, a pessoa declara que pagou, com o dia e, se houver, a foto do comprovante. */
  async baixaComPin(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Saida> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(BaixaComPinDto, corpo);
    return this.baixaCom(user, unidade, id, d, this.digitado(user, d.pin));
  }
  async baixaComOPinConferido(user: AuthUser, unidade: string | null, id: string, d: SemPin<BaixaComPinDto>): Promise<Saida> {
    exigirLigada();
    exigirPresidente(user);
    return this.baixaCom(user, unidade, id, d, JA_CONFERIDO);
  }
  private async baixaCom(user: AuthUser, unidade: string | null, id: string, d: SemPin<BaixaComPinDto>, conferirOPin: PassoDoPin): Promise<Saida> {
    const { tenantId } = user;
    const c = await contaDaPessoa(this.db, user, unidade, id);
    const comprovanteRef = d.comprovanteRef ?? null;
    if (c.tituloId) {
      const [ja] = linhas(
        await this.db.execute(sql`
          select to_char(pago_em, 'YYYY-MM-DD') as "pagoEm", comprovante_ref as "comprovanteRef", situacao from conta_pagar_baixa
           where tenant_id = ${tenantId}::uuid and lancamento_id = ${uuidDeChave('baixa-titulo', tenantId, c.tituloId, d.chave)}::uuid`),
      );
      if (ja?.situacao === 'desfeita') throw conflito('Esta baixa já foi desfeita. Abra de novo para dar outra.', 'CONTA_MUDOU', { situacao: c.base });
      if (ja && (ja.pagoEm !== d.pagoEm || (ja.comprovanteRef ?? null) !== comprovanteRef))
        throw conflito(`A baixa já foi registrada, com o dia ${diaBr(ja.pagoEm)}. Para mudar, desfaça a baixa e dê outra.`, 'BAIXA_JA_REGISTRADA');
      if (ja) return this.saida(tenantId, c.id, { repetido: true });
    }
    const pode = this.pode(user, 'baixa_com_pin', d.versao);
    pode(c);
    if (d.pagoEm > (await hojeNaLoja(this.db, tenantId, c.lojaId))) recusar('O dia do pagamento não pode ser depois de hoje.', 'DIA_NO_FUTURO');
    fotoDaEmpresa(comprovanteRef, tenantId);
    await conferirOPin(`conta:${c.id}`, ['presidente'], c.lojaId);
    const r = await this.gravacao.darBaixa(quemFaz(user), c, { chave: d.chave, valorCentavos: c.saldoCentavos, pagoEm: d.pagoEm, prova: 'pin', comprovanteRef, podeAgora: (a) => { pode(a); mesmoSaldo(c, a); } });
    return this.saida(tenantId, c.tituloId as string, r.repetido ? { repetido: true } : {});
  }

  /** Desfaz a última baixa que ainda vale — a de hoje, a de antes da conferência e a que veio do servidor da loja. */
  async desfazerBaixa(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Saida> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(VersaoDto, corpo);
    const c = await contaDaPessoa(this.db, user, unidade, id);
    const podeAgora = this.pode(user, 'desfazer_baixa', d.versao);
    podeAgora(c);
    await this.gravacao.desfazerBaixa(quemFaz(user), c, podeAgora);
    return this.saida(user.tenantId, c.tituloId as string);
  }

  // ── ver a foto ────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** O papel mostra o valor e quem recebe: só para quem vê valores, e quem abriu fica anotado. */
  async abrirFoto(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<{ url: string }> {
    exigirLigada();
    const { qual = 'conta' } = lerPelaPorta(AbrirFotoDto, corpo ?? {});
    if (!veValores(user)) throw proibido('A foto mostra o valor da conta, e o seu perfil não vê valores.', 'SEM_VALORES');
    const c = await contaDaPessoa(this.db, user, unidade, id);
    const url = qual === 'conta' ? c.fotoRef : await this.comprovante(user.tenantId, c.tituloId);
    if (!url) throw naoAchei('Esta conta não tem foto.', 'SEM_FOTO');
    await this.gravacao.emTransacao(async (tx) => {
      const agora = await this.gravacao.travar(tx, user.tenantId, c);
      await anotar(tx, agora.contaId ?? (await this.gravacao.adotar(tx, user.tenantId, agora)), quemFaz(user), 'abriu_a_foto', qual === 'conta' ? {} : { qual });
    });
    return { url };
  }
  private async comprovante(tenantId: string, tituloId: string | null): Promise<string | null> {
    if (!tituloId) return null;
    const [l] = linhas(
      await this.db.execute(sql`
        select comprovante_ref as ref from conta_pagar_baixa
         where tenant_id = ${tenantId}::uuid and titulo_id = ${tituloId}::uuid and situacao = 'feita' and comprovante_ref is not null order by feita_em desc limit 1`),
    );
    return l?.ref ?? null;
  }

  /** Que PIN a pessoa digita aqui (a tela mostra a frase secreta dela, ou como criar o PIN). */
  pagina(user: AuthUser) {
    exigirLigada();
    return this.pin.pagina(user);
  }
}

/** Entrou uma baixa no meio (a parcial do servidor da loja não muda a conta, só o que falta): a pessoa precisa ver o valor novo. */
function mesmoSaldo(vista: ContaAgora, agora: ContaAgora): void {
  if (vista.saldoCentavos !== agora.saldoCentavos) throw conflito(TEXTOS_DAS_CONTAS.mudou, 'CONTA_MUDOU', { situacao: agora.base });
}

/** O código digitado: os dígitos verificadores têm de fechar, e o valor e o vencimento que ele traz têm de ser os da gaveta. */
function codigoDigitado(d: ContaAMaoDto): { boleto: BoletoLido | null; vencimento: string | null } {
  if (!d.linhaDigitavel) return { boleto: null, vencimento: d.vencimento ?? null };
  const b = lerBoleto(d.linhaDigitavel);
  if (!b.ok) recusar(`Confira os números do código. ${b.explicacao}`, 'CODIGO_NAO_CONFERE');
  const centavos = paraCentavos(d.valor);
  if (b.valorCentavos != null && b.valorCentavos !== centavos) recusar(`O código é de R$ ${reais(b.valorCentavos)}, e a conta está com R$ ${reais(centavos)}.`, 'VALOR_DIFERENTE_DO_CODIGO');
  if (b.vencimento && d.vencimento && b.vencimento !== d.vencimento) recusar(`O código vence em ${diaBr(b.vencimento)}, e a conta está com ${diaBr(d.vencimento)}.`, 'VENCIMENTO_DIFERENTE_DO_CODIGO');
  return { boleto: b, vencimento: d.vencimento ?? b.vencimento };
}
