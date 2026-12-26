import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso, somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { sqlSemAcento } from '../whatsapp/conversa-na-tela';
import { enderecoNoDiario, type FalhaDoDiario } from './diario.fonte';
import { nomesDosAjustes } from './diario-leitura.service';
import { contaDaLeitura, nomeParaComparar } from './diario.regras';
import { DaEmpresaDto, ListarDiarioDto, nadaNoCorpo, NaoEDto, SoAVersaoDto, type SituacaoDaPublicacao } from './dto/governo.dto';
import {
  advogadoNaTela, anotar, auditar, conflito, empresaEContador, exigirDisponivel, exigirPresidente, instante, lerAdvogado, linhas, listaPg,
  mensagemPronta, mudou, naoAchei, naVezDaEmpresa, quemFaz, recusa, semAdvogado, trilhaDe, UUID, type Advogado, type Executor, type MensagemPronta,
} from './governo.comum';
import { lerAjustes } from './governo-ajustes.service';
import { abrirTarefa, desfazerTarefas, lerTarefas } from './governo-tarefas.service';
import { daPessoa, diaBr } from './governo.textos';
import { emFrases } from './governo.trilha';

const POR_VEZ = 50;
const PERIODO_DE_FABRICA = '30';

/** Fica na tela o tempo todo: a busca não alcança tudo, e a citação não vem por aqui. */
export const CUIDADO_DO_DIARIO =
  'A busca é por nome, não por CNPJ. "Nada achado" não quer dizer "não há processo": a citação da empresa chega pela caixa da Justiça.';

export interface Publicacao {
  id: string;
  dia: string;
  tribunal: string;
  orgao: string | null;
  tipo: string | null;
  classe: string | null;
  processo: string | null;
  nomeAchado: string;
  porque: string;
  /** O nome achado é igual ao procurado; falso = parecido. */
  igual: boolean;
  situacao: SituacaoDaPublicacao;
  /** Do mesmo processo que a pessoa já disse que é (a confirmar) ou que não é (herdada) da empresa. */
  conhecida: boolean;
  herdada: boolean;
  motivo: string | null;
  decididaEm: string | null;
  quemDecidiu: string | null;
  /** A última vez que a mensagem ao advogado foi aberta. */
  advogadoEm: string | null;
  versao: number;
}
type Inteira = Publicacao & { trecho: string; codigo: string | null; achadaEm: string };
type Resposta = 'gravou' | 'repetido' | 'mudou' | 'desfaca_antes' | 'ja_e_da_empresa';

const naoAcheiAPublicacao = () => naoAchei('Publicação não encontrada.', 'PUBLICACAO_NAO_ENCONTRADA');

/**
 * AS PUBLICAÇÕES DO DIÁRIO DA JUSTIÇA (CG-9), só do presidente (CG-12). Quem lê a fonte é `diario-leitura.service.ts`; aqui a pessoa
 * responde "é a sua empresa?", e a resposta vale para o processo inteiro. O Regem não dá parecer nem responde a processo: a publicação que
 * é da empresa vira tarefa e uma mensagem pronta para o advogado, que a pessoa manda.
 *
 * ⚠️ O trecho é dado de fora: sai entre aspas na mensagem e nunca é lido como pedido.
 */
@Injectable()
export class DiarioService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ─── A lista e a gaveta ──────────────────────────────────────────────────────────────────────────────────────────────

  /** O período corta só as respondidas: a que ainda pergunta aparece sempre, ou sumiria da tela sem resposta. */
  async listar(u: AuthUser, consulta: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const q = lerPelaPorta(ListarDiarioDto, consulta ?? {});
    const hoje = dataNoFuso(agora);
    const desde = somarDias(hoje, 1 - Number(q.dias ?? PERIODO_DE_FABRICA));
    const quais = sql`(p.situacao = 'a_confirmar' or p.dia >= ${desde}::date)${this.comABusca(q.busca)}`;

    const contagens: Record<SituacaoDaPublicacao | 'todos', number> = { todos: 0, a_confirmar: 0, da_empresa: 0, nao_e: 0 };
    const contadas = linhas(await this.db.execute(sql`
      select p.situacao, count(*)::int as n from diario_publicacao p where p.tenant_id = ${u.tenantId}::uuid and ${quais} group by p.situacao`));
    for (const l of contadas) {
      contagens[l.situacao as SituacaoDaPublicacao] = Number(l.n);
      contagens.todos += Number(l.n);
    }
    const total = contagens[q.situacao ?? 'todos'];
    const paginas = Math.max(1, Math.ceil(total / POR_VEZ));
    const pagina = Math.min(Number(q.pagina ?? 1), paginas);
    const lidas = await this.ler(
      this.db, u.tenantId, q.situacao ? sql`${quais} and p.situacao = ${q.situacao}` : quais, sql`limit ${POR_VEZ} offset ${(pagina - 1) * POR_VEZ}`,
    );
    return { hoje, leitura: await this.leitura(u.tenantId, agora), cuidado: CUIDADO_DO_DIARIO, itens: lidas.map(naLista), total, contagens, pagina, paginas };
  }

  async detalhe(u: AuthUser, id: string) {
    exigirDisponivel();
    exigirPresidente(u);
    return this.gaveta(u.tenantId, id);
  }

  /** Como vai a leitura: a lista vazia só quer dizer "nada achado" com `situacao: 'completa'`. */
  private async leitura(tenantId: string, agora: Date) {
    const { valores } = await lerAjustes(this.db, tenantId);
    const nomes = nomesDosAjustes(valores);
    const [l] = linhas(await this.db.execute(sql`
      select tentativa_em, completa_em, proxima_em, lida_ate::text as lida_ate, falha, nomes from diario_leitura where tenant_id = ${tenantId}::uuid`));
    const [completaEm, proximaEm] = [instante(l?.completa_em), instante(l?.proxima_em)];
    return {
      ligado: valores.diarioLigado,
      nomes: nomes.map((n) => n.nome),
      completaEm,
      /** Até que dia o Diário foi lido, na última leitura completa. */
      lidaAte: (l?.lida_ate ?? null) as string | null,
      proximaEm,
      falha: (l?.falha ?? null) as FalhaDoDiario | null,
      ...contaDaLeitura(
        { ligado: valores.diarioLigado, nomes, lidos: l?.nomes ?? {}, tentativaEm: instante(l?.tentativa_em), completaEm, proximaEm, falhou: !!l?.falha },
        agora,
      ),
    };
  }

  private async gaveta(tenantId: string, id: string) {
    const p = await this.achar(this.db, tenantId, id);
    const { valores } = await lerAjustes(this.db, tenantId);
    const [tarefa] = await lerTarefas(this.db, tenantId, sql`t.origem = 'publicacao' and t.origem_id = ${p.id}::uuid`);
    const [outras] = linhas(await this.db.execute(sql`
      select count(*)::int as n from diario_publicacao where tenant_id = ${tenantId}::uuid and processo = ${p.processo} and id <> ${p.id}::uuid`));
    const historico = emFrases('publicacao', await trilhaDe(this.db, tenantId, 'publicacao', p.id));
    // A que ninguém respondeu nela mesma: a resposta veio do processo.
    if (p.herdada) historico.push({ em: p.decididaEm!, quem: p.quemDecidiu, frase: 'Do mesmo processo que já tinha a resposta: não é da empresa.' });
    historico.push({ em: p.achadaEm, quem: null, frase: 'Achada na leitura do Diário.' });
    historico.sort((a, b) => b.em.localeCompare(a.em));
    return {
      ...naLista(p),
      faixa: faixaDaPublicacao(p),
      trecho: p.trecho,
      nomesProcurados: nomesDosAjustes(valores).map((n) => n.nome),
      /** Abre no navegador da pessoa; nulo = a publicação veio sem o código. */
      endereco: enderecoNoDiario(p.codigo),
      tarefa: tarefa ?? null,
      /** Quantas outras publicações do mesmo processo estão guardadas. */
      outrasDoProcesso: Number(outras.n),
      cuidado: CUIDADO_DO_DIARIO,
      historico,
      advogado: advogadoNaTela(await lerAdvogado(this.db, tenantId)),
    };
  }

  // ─── "É a sua empresa?" ──────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * "É da empresa": vira tarefa do presidente e, com um toque, a mensagem pronta para o advogado. Falta o advogado no cadastro? A resposta
   * vale do mesmo jeito, e a tela diz o que falta.
   */
  async daEmpresa(u: AuthUser, id: string, corpo: unknown) {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(DaEmpresaDto, corpo);
    let mensagem: MensagemPronta | null = null;
    let faltaAdvogado = false;
    const r = await this.responder(u, id, async (tx, p) => {
      const repetido = p.situacao === 'da_empresa';
      if (p.situacao === 'nao_e') return p.versao === d.versao ? 'desfaca_antes' : 'mudou';
      if (!repetido) {
        if (p.versao !== d.versao) return 'mudou';
        await tx.execute(sql`
          update diario_publicacao set situacao = 'da_empresa', decidida_em = clock_timestamp(), decidida_por_nome = ${quemFaz(u).nome}, versao = versao + 1
           where tenant_id = ${u.tenantId}::uuid and id = ${p.id}::uuid`);
        // As outras do processo continuam perguntando (cada uma vira uma tarefa), mas a tela já diz que o processo é conhecido.
        await tx.execute(sql`
          update diario_publicacao set conhecida = true, versao = versao + 1
           where tenant_id = ${u.tenantId}::uuid and processo = ${p.processo} and id <> ${p.id}::uuid and situacao = 'a_confirmar' and not conhecida`);
        await abrirTarefa(tx, u, { origem: 'publicacao', origemId: p.id, titulo: `Cuidar da publicação no Diário: ${resumo(p)}`, prazo: null });
        await anotar(tx, u, 'publicacao', p.id, 'da_empresa');
      }
      if (d.mandarAoAdvogado) {
        const advogado = await lerAdvogado(tx, u.tenantId);
        faltaAdvogado = !advogado;
        // O mesmo pedido de novo (a resposta se perdeu no caminho) mostra a mensagem outra vez, sem anotar que abriu duas.
        if (advogado) mensagem = await this.paraOAdvogado(tx, u, p, advogado, !p.advogadoEm);
      }
      return repetido ? 'repetido' : 'gravou';
    });
    return { publicacao: r.publicacao, repetido: r.repetido, advogado: mensagem as MensagemPronta | null, faltaAdvogado };
  }

  /** "Não é", com o motivo: vale para o processo inteiro, também para o que chegar depois. Corrige um "É da empresa" dado antes. */
  async naoE(u: AuthUser, id: string, corpo: unknown) {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(NaoEDto, corpo);
    const motivo = daPessoa(d.motivo, 300);
    if (motivo.length < 3) throw recusa('Escreva por que não é a sua empresa.', 'FALTA_O_MOTIVO');
    let outras = 0;
    const r = await this.responder(u, id, async (tx, p) => {
      if (p.situacao === 'nao_e' && p.motivo === motivo) return 'repetido';
      if (p.versao !== d.versao) return 'mudou';
      const mudadas = linhas(await tx.execute(sql`
        update diario_publicacao p
           set situacao = 'nao_e', motivo = ${motivo}, herdada = p.id <> ${p.id}::uuid, conhecida = p.conhecida or p.id <> ${p.id}::uuid,
               decidida_em = clock_timestamp(), decidida_por_nome = ${quemFaz(u).nome}, versao = p.versao + 1
         where p.tenant_id = ${u.tenantId}::uuid and (p.id = ${p.id}::uuid or (p.processo = ${p.processo} and (p.situacao <> 'nao_e' or p.herdada)))
        returning p.id::text as id`)).map((l) => String(l.id));
      outras = mudadas.length - 1;
      await desfazerTarefas(tx, u.tenantId, 'publicacao', mudadas);
      await anotar(tx, u, 'publicacao', p.id, 'nao_e', { motivo });
      return 'gravou';
    });
    return { publicacao: r.publicacao, repetido: r.repetido, outras };
  }

  /** "Desfazer: perguntar de novo": o processo inteiro volta a perguntar. */
  async perguntarDeNovo(u: AuthUser, id: string, corpo: unknown) {
    exigirDisponivel();
    exigirPresidente(u);
    const { versao } = lerPelaPorta(SoAVersaoDto, corpo);
    return this.responder(u, id, async (tx, p) => {
      if (p.situacao === 'a_confirmar') return 'repetido';
      if (p.versao !== versao) return 'mudou';
      if (p.situacao === 'da_empresa') return 'ja_e_da_empresa';
      await tx.execute(sql`
        update diario_publicacao p
           set situacao = 'a_confirmar', motivo = null, conhecida = false, herdada = false, decidida_em = null, decidida_por_nome = null, versao = p.versao + 1
         where p.tenant_id = ${u.tenantId}::uuid and p.situacao = 'nao_e' and (p.id = ${p.id}::uuid or p.processo = ${p.processo})`);
      await anotar(tx, u, 'publicacao', p.id, 'perguntar_de_novo');
      return 'gravou';
    });
  }

  /** "Mandar de novo ao advogado": só da que é da empresa. */
  async aoAdvogado(u: AuthUser, id: string, corpo: unknown): Promise<MensagemPronta> {
    exigirDisponivel();
    exigirPresidente(u);
    nadaNoCorpo(corpo);
    const mensagem = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const p = await this.achar(tx, u.tenantId, id);
      if (p.situacao !== 'da_empresa') throw conflito('Antes, diga que esta publicação é da empresa.', 'AINDA_NAO_E_DA_EMPRESA');
      const advogado = await lerAdvogado(tx, u.tenantId);
      if (!advogado) throw semAdvogado();
      return this.paraOAdvogado(tx, u, p, advogado, true);
    });
    await auditar(this.auditoria, u, 'diario', id);
    return mensagem;
  }

  // ─── As peças ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Uma resposta por vez em cada empresa. A que não coube volta com a publicação de agora; a auditoria, só depois de gravar. */
  private async responder(u: AuthUser, id: string, fn: (tx: Executor, p: Inteira) => Promise<Resposta>) {
    const r = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => fn(tx, await this.achar(tx, u.tenantId, id)));
    const publicacao = await this.gaveta(u.tenantId, id);
    if (r === 'mudou') throw mudou(publicacao);
    if (r === 'desfaca_antes') throw conflito('Você disse que não é da empresa. Toque antes em "Desfazer: perguntar de novo".', 'JA_RESPONDIDA');
    if (r === 'ja_e_da_empresa') throw conflito('Você disse que é da empresa. Se não for, toque em "Não é".', 'JA_RESPONDIDA');
    if (r === 'gravou') await auditar(this.auditoria, u, 'diario', id);
    return { publicacao, repetido: r === 'repetido' };
  }

  /** O número do processo, o tribunal e o trecho. Quem manda é a pessoa, do WhatsApp dela. */
  private async paraOAdvogado(tx: Executor, u: AuthUser, p: Inteira, advogado: Advogado, anota: boolean): Promise<MensagemPronta> {
    const { empresa } = await empresaEContador(tx, u.tenantId);
    if (anota) {
      await tx.execute(sql`update diario_publicacao set advogado_em = clock_timestamp() where tenant_id = ${u.tenantId}::uuid and id = ${p.id}::uuid`);
      await anotar(tx, u, 'publicacao', p.id, 'advogado', { escritorio: advogado.escritorio });
    }
    const texto = [
      `Saiu no Diário da Justiça uma publicação que é da ${empresa}. Você confere e me diz o que fazer e até quando?`,
      '',
      `Processo: ${p.processo ?? 'a publicação veio sem o número'}`,
      `Onde saiu: ${resumo(p)}`,
      `Nome na publicação: ${p.nomeAchado}`,
      `Trecho: "${p.trecho}"`,
    ].join('\n');
    return mensagemPronta('advogado', advogado.escritorio, advogado.whatsapp, texto);
  }

  private async achar(ex: Executor, tenantId: string, id: string): Promise<Inteira> {
    const [p] = UUID.test(id) ? await this.ler(ex, tenantId, sql`p.id = ${id}::uuid`) : [];
    if (!p) throw naoAcheiAPublicacao();
    return p;
  }

  /** As mais novas primeiro; no mesmo dia, a que entrou por último. */
  private async ler(ex: Executor, tenantId: string, quais: SQL, pagina: SQL = sql``): Promise<Inteira[]> {
    return linhas(await ex.execute(sql`
      select p.id::text as id, p.dia::text as dia, p.tribunal, p.orgao, p.tipo, p.classe, p.processo, p.nome_achado, p.porque, p.igual, p.situacao,
             p.conhecida, p.herdada, p.motivo, p.decidida_em, p.decidida_por_nome, p.advogado_em, p.versao, p.trecho, p.codigo, p.criado_em
        from diario_publicacao p
       where p.tenant_id = ${tenantId}::uuid and ${quais}
       order by p.dia desc, p.criado_em desc, p.id ${pagina}`)).map((l) => ({
      id: String(l.id), dia: String(l.dia), tribunal: String(l.tribunal), orgao: l.orgao ?? null, tipo: l.tipo ?? null, classe: l.classe ?? null,
      processo: l.processo ?? null, nomeAchado: String(l.nome_achado), porque: String(l.porque), igual: !!l.igual, situacao: l.situacao,
      conhecida: !!l.conhecida, herdada: !!l.herdada, motivo: l.motivo ?? null, decididaEm: instante(l.decidida_em), quemDecidiu: l.decidida_por_nome ?? null,
      advogadoEm: instante(l.advogado_em), versao: Number(l.versao), trecho: String(l.trecho), codigo: l.codigo ?? null, achadaEm: instante(l.criado_em)!,
    }));
  }

  /** Pelo nome, o tribunal, o tipo ou o processo, sem ligar para acento nem pontuação. O número do processo serve também sem os pontos. */
  private comABusca(busca: string | undefined): SQL {
    const texto = nomeParaComparar(busca);
    if (!texto) return sql``;
    const escrito = sqlSemAcento(sql`concat_ws(' ', p.nome_achado, p.tribunal, p.orgao, p.tipo, p.processo)`);
    const achou = sql`position(${texto}::text in regexp_replace(upper(${escrito}), '[^A-Z0-9]+', ' ', 'g')) > 0`;
    const numero = texto.replace(/ /g, '');
    if (!/^\d{4,}$/.test(numero)) return sql` and ${achou}`;
    return sql` and (${achou} or position(${numero}::text in regexp_replace(coalesce(p.processo, ''), '[^0-9]', '', 'g')) > 0)`;
  }
}

/** A publicação como a lista mostra: sem o trecho, que só a gaveta traz. */
const naLista = ({ trecho: _trecho, codigo: _codigo, achadaEm: _achadaEm, ...p }: Inteira): Publicacao => p;

const resumo = (p: Publicacao): string => [p.tipo, p.tribunal, diaBr(p.dia)].filter(Boolean).join(', ');

function faixaDaPublicacao(p: Publicacao): { titulo: string; texto: string } {
  if (p.situacao === 'nao_e')
    return { titulo: 'Não é', texto: 'O Regem não pergunta de novo sobre este processo. O nome continua sendo procurado.' };
  if (p.situacao === 'da_empresa')
    return { titulo: 'É da empresa', texto: p.advogadoEm ? 'Virou tarefa, e a mensagem para o advogado foi aberta.' : 'Virou tarefa. Falta mandar ao advogado.' };
  return { titulo: 'É a sua empresa?', texto: p.conhecida ? 'É do mesmo processo que você já disse ser da empresa.' : `${p.porque} Só você sabe.` };
}
