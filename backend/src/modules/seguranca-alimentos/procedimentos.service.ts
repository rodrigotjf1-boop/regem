import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { AlimentosPinService } from './alimentos-pin.service';
import {
  aLojaDaGravacao, aLojaDaTela, anotar, conflito, ehPresidente, exigirDisponivel, exigirQueGrave, instante, linhas, listaPg, naoAchei, naVezDaEmpresa, pedidoUsado, podeGravar, quemFaz, recusar,
  type Executor, type LojaDaCozinha,
} from './alimentos.comum';
import type { AssinarDto, RespostasDto, TextoDto } from './dto/equipe.dto';
import { plural } from './equipe-contas';
import { lerEquipeDaLoja, type EquipeDaLoja } from './equipe.leitura';
import { ehPeca, lerRespostas, lerTextoMudado, rascunhoDe, type Peca, type Secao } from './procedimentos';
import { gavetaDoProcedimento, textoCorrido, type GavetaDoProcedimento } from './procedimentos-tela';
import { aPeca, lerProcedimentos, proximoTurno, type PecaLida, type ProcedimentosDaLoja } from './procedimentos.leitura';

export interface ProcedimentoGravado {
  feito: string;
  repetido: boolean;
  gaveta: GavetaDoProcedimento;
}
interface Aberto {
  e: EquipeDaLoja;
  p: ProcedimentosDaLoja;
  x: PecaLida;
}
/** O tipo do documento controlado, dos que a tela Documentos já tem. O que diz que ele é um procedimento é `conteudo.procedimento`. */
const TIPO_DO_DOCUMENTO = 'outro';
const PARA_QUEM = 'Equipe da cozinha';

/**
 * O MANUAL E OS PROCEDIMENTOS (fase S3; SA-8; protótipo `mockups/regem-seguranca-dos-alimentos.html`, "Equipe e papéis"; mig 637).
 *
 *  · O Regem escreve o rascunho com o que já sabe da loja e pergunta o resto. Sem resposta, não há texto: ninguém assina uma frase que a loja
 *    não disse. Nenhuma IA entra aqui: o texto é fixo.
 *  · Assinar pede o PIN de aprovação e publica a versão no documento controlado, o mesmo de Documentos, que também desce para o servidor da
 *    loja. Cada texto novo sobe uma versão, e a leitura recomeça. A versão assinada vale até a próxima.
 *  · O que foi assinado fica inteiro em `alimentos_assinatura`, e não muda: é o que a pasta do fiscal leva.
 */
@Injectable()
export class ProcedimentosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly pin: AlimentosPinService,
  ) {}

  async abrir(u: AuthUser, unidade: string | null, qual: string, lojaId?: string, agora = new Date()): Promise<GavetaDoProcedimento> {
    exigirDisponivel();
    const peca = pecaDaRota(qual);
    const { loja } = await aLojaDaTela(this.db, u, unidade, lojaId);
    return this.gaveta(u, await this.ler(this.db, u, loja, peca, agora));
  }

  /** As respostas que o Regem não sabe sozinho. Do que a loja disser, sai o rascunho. */
  async responder(u: AuthUser, unidade: string | null, qual: string, d: RespostasDto, agora = new Date()): Promise<ProcedimentoGravado> {
    return this.guardar(u, unidade, qual, d, agora, (a) => {
      const lido = lerRespostas(a.x.peca, a.p.dados, d.respostas);
      if ('recusa' in lido) return recusar(lido.recusa, 'RESPOSTA_INVALIDA');
      const respostas = { ...a.x.respostas, ...lido.respostas };
      const pronto = rascunhoDe(a.x.peca, a.p.dados, respostas) !== null;
      return {
        respostas, texto: a.x.mudado ? a.x.texto : null, acao: 'respondido',
        feito: pronto ? (a.x.mudado ? 'Guardado. O texto continua o que a loja escreveu.' : 'Guardado. O texto está pronto para você ler.') : 'Guardado. Ainda falta responder.',
      };
    });
  }

  /** O texto que a loja mudou à mão, ou a volta ao pronto. */
  async mudarTexto(u: AuthUser, unidade: string | null, qual: string, d: TextoDto, agora = new Date()): Promise<ProcedimentoGravado> {
    return this.guardar(u, unidade, qual, d, agora, (a) => {
      if (d.texto === null) return { respostas: a.x.respostas, texto: null, acao: 'texto_pronto', feito: 'Voltou o texto pronto.' };
      if (!a.x.texto) throw faltaResponder();
      const lido = lerTextoMudado(d.texto);
      if ('recusa' in lido) return recusar(lido.recusa, 'TEXTO_INVALIDO');
      return { respostas: a.x.respostas, texto: lido.texto, acao: 'texto', feito: 'Guardado. Falta assinar.' };
    });
  }

  async assinar(u: AuthUser, unidade: string | null, qual: string, d: AssinarDto, agora = new Date()): Promise<ProcedimentoGravado> {
    exigirDisponivel();
    exigirQueGrave(u);
    const peca = pecaDaRota(qual);
    const loja = await aLojaDaGravacao(this.db, u, unidade, d.lojaId);
    // Tudo o que já impede vem antes do PIN: a pessoa não gasta uma tentativa à toa.
    const antes = await this.ler(this.db, u, loja, peca, agora);
    if (await this.jaAssinou(this.db, u, loja, peca, d.pedido)) return { feito: fraseDaAssinatura(antes.e, quemFaz(u).id), repetido: true, gaveta: this.gaveta(u, antes) };
    this.exigirQueSirva(u, antes, d.versao);
    await this.pin.conferir(u, 'assinar', d.pin);

    const { e, repetido } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const a = await this.ler(tx, u, loja, peca, agora);
      if (await this.jaAssinou(tx, u, loja, peca, d.pedido)) return { e: a.e, repetido: true };
      this.exigirQueSirva(u, a, d.versao);
      const texto = a.x.texto!;
      const quando = instante(Date.now());
      const documento = await this.publicar(tx, u.tenantId, a, texto, quando);
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into alimentos_assinatura (tenant_id, unidade_id, peca, versao, regra, texto, vale_desde, documento_id, pedido, assinado_por, assinado_por_nome, assinado_em)
        values (${u.tenantId}::uuid, ${loja.id}::uuid, ${peca}, ${a.x.proxima}, ${a.p.regra}, ${JSON.stringify(texto)}::jsonb, ${a.e.hoje}::date, ${documento}::uuid, ${d.pedido}::uuid,
                ${quem.id}::uuid, ${quem.nome ?? 'Sem nome'}, ${quando})`);
      // Quem assinou leu: conta como lido, e não vai para as Tarefas dela ou dele.
      if (a.e.pessoas.some((p) => p.id === quem.id))
        await tx.execute(sql`
          insert into ciencia (tenant_id, colaborador_id, documento_id, versao, data) values (${u.tenantId}::uuid, ${quem.id}::uuid, ${documento}::uuid, ${a.x.proxima}, ${quando}) on conflict do nothing`);
      await this.paraLer(tx, u, a.e, a.e.pessoas.map((p) => p.id).filter((id) => id !== quem.id), { peca, versao: a.x.proxima, pedido: d.pedido, quando });
      await anotar(this.auditoria, tx, u, 'procedimento_assinado', { procedimento: a.x.nome, versao: a.x.proxima, regra: a.p.regra }, { unidadeId: loja.id, tipo: 'documento_controlado', id: documento });
      return { e: a.e, repetido: false };
    });
    return { feito: fraseDaAssinatura(e, quemFaz(u).id), repetido, gaveta: this.gaveta(u, await this.ler(this.db, u, loja, peca, agora)) };
  }

  /** "Mandar para quem falta": quem não leu a versão que vale, também quem entrou depois que ela foi assinada. */
  async mandar(u: AuthUser, unidade: string | null, qual: string, d: { lojaId: string; pedido: string }, agora = new Date()): Promise<ProcedimentoGravado> {
    exigirDisponivel();
    exigirQueGrave(u);
    const peca = pecaDaRota(qual);
    const loja = await aLojaDaGravacao(this.db, u, unidade, d.lojaId);
    const { feito, repetido } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const { e, x } = await this.ler(tx, u, loja, peca, agora);
      const usados = linhas(await tx.execute(sql`select o_que, unidade_id::text as loja, mandado_por::text as por from alimentos_mandado where tenant_id = ${u.tenantId}::uuid and pedido = ${d.pedido}::uuid`));
      if (usados.some((l) => l.o_que !== peca || l.loja !== loja.id || l.por !== quemFaz(u).id)) throw pedidoUsado();
      if (usados.length) return { feito: fraseDoMandado(usados.length), repetido: true };
      if (!x.assinatura) throw conflito('Assine antes: a equipe só lê o que está assinado.', 'NAO_ASSINADO');
      const faltam = e.pessoas.filter((p) => !x.leram.includes(p.id));
      if (!faltam.length) return { feito: e.pessoas.length ? 'Todos já leram.' : 'Diga antes quem mexe com a comida.', repetido: true };
      await this.paraLer(tx, u, e, faltam.map((p) => p.id), { peca, versao: x.assinatura.versao, pedido: d.pedido, quando: instante(Date.now()) });
      await anotar(this.auditoria, tx, u, 'procedimento_mandado', { procedimento: x.nome, versao: x.assinatura.versao, pessoas: faltam.map((p) => p.nome) }, { unidadeId: loja.id, tipo: 'documento_controlado', id: x.assinatura.documentoId });
      return { feito: fraseDoMandado(faltam.length), repetido: false };
    });
    return { feito, repetido, gaveta: this.gaveta(u, await this.ler(this.db, u, loja, peca, agora)) };
  }

  // ─── Por dentro ──────────────────────────────────────────────────────────────

  private async ler(ex: Executor, u: AuthUser, loja: LojaDaCozinha, peca: Peca, agora: Date): Promise<Aberto> {
    const e = await lerEquipeDaLoja(ex, { tenantId: u.tenantId, presidente: ehPresidente(u) }, loja, agora);
    const p = await lerProcedimentos(ex, u.tenantId, e, agora);
    const x = aPeca(p, peca);
    if (!x) throw naoAchei('A regra desta loja não pede este procedimento.', 'PROCEDIMENTO_NAO_ENCONTRADO');
    return { e, p, x };
  }
  private gaveta(u: AuthUser, { e, p, x }: Aberto): GavetaDoProcedimento {
    return gavetaDoProcedimento(p, x, e, relogioDaLoja(e.loja.fuso), podeGravar(u), quemFaz(u).id);
  }

  /** O texto que a pessoa leu tem de ser o que ela assina. */
  private exigirQueSirva(u: AuthUser, a: Aberto, versao: string): void {
    if (a.x.versao !== versao) throw mudou(this.gaveta(u, a));
    if (!a.x.texto) throw faltaResponder();
    if (a.x.assinatura && !a.x.novo) throw conflito('Este texto já está assinado.', 'JA_ASSINADO', { gaveta: this.gaveta(u, a) });
  }
  private async jaAssinou(ex: Executor, u: AuthUser, loja: LojaDaCozinha, peca: Peca, pedido: string): Promise<boolean> {
    const [l] = linhas(
      await ex.execute(sql`select peca, unidade_id::text as loja, assinado_por::text as por from alimentos_assinatura where tenant_id = ${u.tenantId}::uuid and pedido = ${pedido}::uuid limit 1`),
    );
    if (l && (l.peca !== peca || l.loja !== loja.id || l.por !== quemFaz(u).id)) throw pedidoUsado();
    return !!l;
  }

  private async guardar(
    u: AuthUser, unidade: string | null, qual: string, d: { lojaId: string; versao: string }, agora: Date,
    mudar: (a: Aberto) => { respostas: Record<string, string> | Readonly<Record<string, string>>; texto: Secao[] | null; acao: string; feito: string },
  ): Promise<ProcedimentoGravado> {
    exigirDisponivel();
    exigirQueGrave(u);
    const peca = pecaDaRota(qual);
    const loja = await aLojaDaGravacao(this.db, u, unidade, d.lojaId);
    const { feito, repetido } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const a = await this.ler(tx, u, loja, peca, agora);
      const fica = mudar(a);
      const igual = JSON.stringify([fica.respostas, fica.texto]) === JSON.stringify([a.x.respostas, a.x.mudado ? a.x.texto : null]);
      if (igual) return { feito: 'Já estava assim.', repetido: true };
      if (a.x.versao !== d.versao) throw mudou(this.gaveta(u, a));
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into alimentos_procedimento (unidade_id, peca, tenant_id, respostas, texto, regra, atualizado_em, atualizado_por, atualizado_por_nome)
        values (${loja.id}::uuid, ${peca}, ${u.tenantId}::uuid, ${JSON.stringify(fica.respostas)}::jsonb, ${fica.texto ? JSON.stringify(fica.texto) : null}::jsonb, ${fica.texto ? a.p.regra : null},
                ${instante(Date.now())}, ${quem.id}::uuid, ${quem.nome})
        on conflict (unidade_id, peca) do update set respostas = excluded.respostas, texto = excluded.texto, regra = excluded.regra, atualizado_em = excluded.atualizado_em,
               atualizado_por = excluded.atualizado_por, atualizado_por_nome = excluded.atualizado_por_nome
         where alimentos_procedimento.tenant_id = excluded.tenant_id`);
      await anotar(this.auditoria, tx, u, `procedimento_${fica.acao}`, { procedimento: a.x.nome }, { unidadeId: loja.id, tipo: 'unidade', id: loja.id });
      return { feito: fica.feito, repetido: false };
    });
    return { feito, repetido, gaveta: this.gaveta(u, await this.ler(this.db, u, loja, peca, agora)) };
  }

  /** O documento da peça recebe a versão nova. O que foi excluído (por uma versão antiga do servidor da loja, por exemplo) não volta: nasce outro. */
  private async publicar(tx: Executor, tenantId: string, a: Aberto, texto: readonly Secao[], quando: SQL): Promise<string> {
    const [{ lojas }] = linhas(await tx.execute(sql`select count(*)::int as lojas from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null`));
    const titulo = Number(lojas) > 1 ? `${a.x.nome} (${a.e.loja.nome})` : a.x.nome;
    const conteudo = JSON.stringify({ procedimento: a.x.peca, texto: textoCorrido(texto) });
    const [ja] = a.x.documentoId
      ? linhas(
          await tx.execute(sql`
            update documento_controlado set titulo = ${titulo}, conteudo = ${conteudo}::jsonb, versao = ${a.x.proxima}, estado = 'vigente', publicado_em = ${quando}, updated_at = ${quando}
             where id = ${a.x.documentoId}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null returning id::text as id`),
        )
      : [];
    if (ja) return String(ja.id);
    const [novo] = linhas(
      await tx.execute(sql`
        insert into documento_controlado (tenant_id, unidade_id, tipo, titulo, escopo, versao, estado, conteudo, publicado_em)
        values (${tenantId}::uuid, ${a.e.loja.id}::uuid, ${TIPO_DO_DOCUMENTO}, ${titulo}, ${PARA_QUEM}, ${a.x.proxima}, 'vigente', ${conteudo}::jsonb, ${quando}) returning id::text as id`),
    );
    return String(novo.id);
  }

  private async paraLer(tx: Executor, u: AuthUser, e: EquipeDaLoja, pessoas: readonly string[], d: { peca: Peca; versao: number; pedido: string; quando: SQL }): Promise<void> {
    if (!pessoas.length) return;
    const turnos = await proximoTurno(tx, u.tenantId, pessoas, e.hoje);
    const quem = quemFaz(u);
    await tx.execute(sql`
      insert into alimentos_mandado (tenant_id, unidade_id, colaborador_id, o_que, versao, para_o_dia, pedido, mandado_por, mandado_por_nome, mandado_em)
      select ${u.tenantId}::uuid, ${e.loja.id}::uuid, x.pessoa, ${d.peca}, ${d.versao}, x.dia, ${d.pedido}::uuid, ${quem.id}::uuid, ${quem.nome}, ${d.quando}
        from unnest(${listaPg(pessoas)}::uuid[], ${listaPg(pessoas.map((p) => turnos.get(p) ?? e.hoje))}::date[]) as x(pessoa, dia)`);
  }
}

export function pecaDaRota(v: string): Peca {
  if (!ehPeca(v)) throw naoAchei('Este procedimento não existe.', 'PROCEDIMENTO_NAO_ENCONTRADO');
  return v;
}
const mudou = (gaveta: GavetaDoProcedimento) => conflito('O texto mudou depois que você abriu. Nada foi gravado: leia de novo.', 'MUDOU', { gaveta });
const faltaResponder = () => conflito('Falta responder as perguntas: sem elas não há texto.', 'FALTA_RESPONDER');
const fraseDaAssinatura = (e: Pick<EquipeDaLoja, 'pessoas'>, eu: string | null): string =>
  e.pessoas.some((p) => p.id !== eu) ? 'Assinado. A equipe recebe para ler no próximo turno.' : e.pessoas.length ? 'Assinado.' : 'Assinado. Diga quem mexe com a comida, para a equipe receber.';
const fraseDoMandado = (n: number): string => `Mandado para ${plural(n, 'pessoa', 'pessoas')}. Aparece em Tarefas, no próximo turno de cada uma.`;
