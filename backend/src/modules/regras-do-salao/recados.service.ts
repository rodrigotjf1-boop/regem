import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor } from '../../common/autor-da-acao';
import { somarDias } from '../../common/data';
import { regrasDoSalaoDisponivel } from '../../common/regras-do-salao';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { digitouEnviar } from '../compras-prontas/envio/envio';
import { fraseDeEnviar } from '../compras-prontas/envio/envio.textos';
import { reservarNumeros } from '../compras-prontas/rascunhos.banco';
import { chegouNoTurno, semanaDe } from '../treino-equipe/contas-do-treino';
import { BaseDoSalaoService, type LojaNoSalao } from './base-do-salao.service';
import { lerCobrancas } from './cobrancas.leitura';
import { situacaoDaPlaca, type Cobranca } from './contas-do-salao';
import type { AvisarDoCursoDto, EnviarRecadoDto, PerguntarDto, RecadoNovoDto } from './dto/salao.dto';
import { lerEquipe, lerTurnos } from './equipe-e-turnos';
import { contarAsNoites, cursosDe, umaNoite, type NoiteGuardada } from './noite.leitura';
import { lerPlacas } from './placas.leitura';
import { recadosPara, recadosPelosNumeros, umRecado, type RecadoGuardado } from './recados.leitura';
import { listaDaNoite, marcaDe, resumoDasCobrancas, sobreACobranca, sobreANoite, sobreASemana, sobreOCurso, TITULO_DO_RECADO, type Escrito, type TipoDeRecado } from './recados.textos';
import { ehCerta } from './regra-daqui';
import {
  aLojaDaGravacao, anotar, conflito, exigirDisponivel, exigirQueGrave, instanteDoApp, linhas, mudouNoMeio, naoAchei, naVezDoSalao, pedidoUsado, quemFaz, recusar, type Executor, type LojaVista,
} from './salao.comum';

/** O recado que ninguém abriu some da tela da pessoa depois disto. */
const DIAS_NA_TELA = 14;
/** A lista volta ao celular de quem a recebeu este tanto antes de a casa abrir, com o que ainda falta. */
export const HORAS_ANTES_DE_ABRIR = 2;
const HORA_MS = 3_600_000;

export interface RecadoNaTela {
  id: string;
  numero: number;
  tipo: TipoDeRecado;
  para: { id: string; nome: string };
  texto: string;
  /** O que a pessoa digita para ele sair: "enviar 12". */
  frase: string;
  mandadoEm: string | null;
  visto: boolean;
}
export interface RecadoParaMim {
  id: string;
  tipo: TipoDeRecado;
  titulo: string;
  loja: string;
  /** Quem mandou. */
  de: string | null;
  em: string;
  texto: string;
}

const recadoNaoAchado = () => naoAchei('Este recado não está mais aqui. Abra de novo.', 'RECADO_NAO_ENCONTRADO');
const nadaAMandar = () => conflito('Agora não há cobrança para conferir nesta loja.', 'NADA_A_MANDAR');
const limpo = (t: string): string => t.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

/**
 * O RECADO A UM COLEGA (fases ST4 e ST5; mig 663). A lista da noite e as cobranças para conferir o Regem escreve, e elas só saem depois de a pessoa
 * digitar "enviar" e o número: o texto é refeito na hora de sair, e se mudou, ela lê de novo. A pergunta de uma cobrança e o aviso do curso a pessoa
 * escreve e manda pelo botão. Quem recebe lê em Tarefas. Nada sai do Regem: nem WhatsApp, nem e-mail.
 */
@Injectable()
export class RecadosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ─── A lista da noite e as cobranças: "enviar" e o número ────────────────────

  /** O texto de agora, com o número. Nada sai. A mesma tentativa é um recado só, e enquanto ele não sai o texto é o de agora. */
  async preparar(u: AuthUser, unidade: string | null, d: RecadoNovoDto): Promise<RecadoNaTela> {
    const vista = await this.deQuemGrava(u, unidade, d.lojaId);
    const [id, paraId] = [d.id.toLowerCase(), d.paraId.toLowerCase()];
    if (d.tipo === 'lista' && !d.noiteId) recusar('noiteId: de que noite é a lista.', 'FALTA_A_NOITE');
    await naVezDoSalao(this.db, u.tenantId, async (tx) => {
      const loja = await this.base.uma(tx, u.tenantId, vista);
      const sobre = d.tipo === 'lista' ? sobreANoite(d.noiteId!.toLowerCase()) : sobreASemana(semanaDe(loja.hoje));
      if (await this.jaExiste(tx, u.tenantId, id, { lojaId: loja.id, tipo: d.tipo, sobre, paraId })) {
        const ja = await umRecado(tx, u.tenantId, id);
        if (!ja || ja.mandadoEm) return;
        const { texto, marca } = await this.escrever(tx, u.tenantId, loja, d.tipo, sobre);
        await tx.execute(sql`update salao_recado set texto = ${texto}, marca = ${marca} where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and mandado_em is null and (texto, marca) is distinct from (${texto}, ${marca})`);
        return;
      }
      const para = await this.quemRecebe(tx, u.tenantId, loja, paraId);
      const escrito = await this.escrever(tx, u.tenantId, loja, d.tipo, sobre);
      await this.gravar(tx, u, loja.id, { id, tipo: d.tipo, sobre, paraId: para.id, ...escrito }, null);
    });
    return this.naTela(u.tenantId, id);
  }

  /** `escrito`: o que a pessoa digitou. O que a loja está vendo agora vale mais do que o texto guardado: mudou, volta o novo e nada sai. */
  async enviar(u: AuthUser, unidade: string | null, id: string, d: EnviarRecadoDto): Promise<RecadoNaTela> {
    const vista = await this.deQuemGrava(u, unidade, d.lojaId);
    const mudou = await naVezDoSalao(this.db, u.tenantId, async (tx): Promise<boolean> => {
      const r = await umRecado(tx, u.tenantId, id);
      if (!r || r.lojaId !== vista.id || (r.tipo !== 'lista' && r.tipo !== 'cobrancas')) throw recadoNaoAchado();
      if (!digitouEnviar(d.escrito, [r.numero])) recusar(`Para mandar, digite ${fraseDeEnviar([r.numero])}.`, 'FRASE_ERRADA');
      if (r.mandadoEm) return false;
      const loja = await this.base.uma(tx, u.tenantId, vista);
      await this.quemRecebe(tx, u.tenantId, loja, r.paraId);
      const agora = await this.escrever(tx, u.tenantId, loja, r.tipo, r.sobre);
      if (agora.marca !== r.marca) {
        await tx.execute(sql`update salao_recado set texto = ${agora.texto}, marca = ${agora.marca} where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and mandado_em is null`);
        return true;
      }
      const quem = quemFaz(u);
      await tx.execute(sql`
        update salao_recado set mandado_em = ${instanteDoApp(this.base.agora())}::timestamptz, mandado_por = ${quem.id}::uuid, mandado_por_nome = ${quem.nome}, texto = ${agora.texto}
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and mandado_em is null`);
      await anotar(this.auditoria, tx, u, 'recado_mandado', { numero: r.numero, tipo: r.tipo, para: r.paraNome }, { unidadeId: loja.id, tipo: 'salao_recado', id });
      return false;
    });
    const recado = await this.naTela(u.tenantId, id);
    if (mudou) throw conflito('Mudou alguma coisa depois que você abriu. Leia o texto novo e digite de novo.', 'MUDOU', { recado });
    return recado;
  }

  // ─── A pergunta e o aviso: a pessoa escreve ─────────────────────────────────────

  /** "Perguntar à Marina": sobre um caso que a lista mostra. */
  async perguntar(u: AuthUser, unidade: string | null, d: PerguntarDto): Promise<RecadoNaTela> {
    return this.mandarJa(u, unidade, d.lojaId, { id: d.id, tipo: 'pergunta', sobre: sobreACobranca(d.tipo, d.chave), paraId: d.paraId, texto: d.texto }, async (tx, loja) => {
      const [lida] = await lerCobrancas(tx, u.tenantId, [loja]);
      const caso = lida?.cobrancas.find((c: Cobranca) => c.tipo === d.tipo && c.chave === d.chave && !c.decisao);
      if (!caso) throw mudouNoMeio();
    });
  }

  /** "Avisar Caio": o curso que falta, venceu ou vence logo. `cursoId`: o que a tela mostrava. */
  async avisarDoCurso(u: AuthUser, unidade: string | null, pessoaId: string, d: AvisarDoCursoDto): Promise<RecadoNaTela> {
    const cursoId = d.cursoId?.toLowerCase() ?? null;
    return this.mandarJa(u, unidade, d.lojaId, { id: d.id, tipo: 'curso', sobre: sobreOCurso(cursoId), paraId: pessoaId, texto: d.texto }, async (tx, loja) => {
      if (!ehCerta(loja.regra('salao_curso'))) throw conflito('A DMS está conferindo a regra do curso nesta cidade. Espere a conferência para avisar.', 'REGRA_EM_CONFERENCIA');
      if (((await cursosDe(tx, u.tenantId, [pessoaId])).get(pessoaId)?.id ?? null) !== cursoId) throw mudouNoMeio();
    });
  }

  // ─── No Mister ──────────────────────────────────────────────────────────────

  /** Os recados com estes números que esta pessoa pode mandar. O que não é dela é como o que não existe. */
  async pelosNumeros(u: AuthUser, unidade: string | null, numeros: readonly number[]): Promise<(RecadoNaTela & { lojaId: string })[]> {
    exigirDisponivel();
    exigirQueGrave(u);
    const dela: (RecadoNaTela & { lojaId: string })[] = [];
    for (const r of await recadosPelosNumeros(this.db, u.tenantId, numeros)) {
      const vista = await aLojaDaGravacao(this.db, u, unidade, r.lojaId).catch(() => null);
      if (vista) dela.push({ ...naTela(r), lojaId: r.lojaId });
    }
    return dela;
  }

  // ─── Para quem recebe ─────────────────────────────────────────────────────────

  /** Só o que é de quem abriu, e só o que ainda serve. Desligada, nada é lido. */
  async paraMim(u: AuthUser): Promise<{ recados: RecadoParaMim[] }> {
    const eu = idDoAutor(u);
    if (!regrasDoSalaoDisponivel() || !eu) return { recados: [] };
    const agora = this.base.agora();
    const lidos = await recadosPara(this.db, u.tenantId, eu, instanteDoApp(agora - DIAS_NA_TELA * 24 * HORA_MS));
    if (!lidos.length) return { recados: [] };
    const lojas = new Map(
      (await this.base.lojas(this.db, u.tenantId, [...new Map(lidos.map((r) => [r.lojaId, { id: r.lojaId, nome: r.loja, fuso: r.fuso }])).values()])).map((l) => [l.id, l]),
    );
    const vistos = new Set<string>();
    const recados: RecadoParaMim[] = [];
    for (const r of lidos) {
      // Do mesmo assunto, só o último: a lista mandada duas vezes é uma.
      const assunto = `${r.lojaId}|${r.tipo}|${r.sobre}`;
      if (vistos.has(assunto)) continue;
      vistos.add(assunto);
      const texto = await this.textoDeAgora(u.tenantId, lojas.get(r.lojaId)!, r, agora);
      if (texto) recados.push({ id: r.id, tipo: r.tipo, titulo: TITULO_DO_RECADO[r.tipo], loja: r.loja, de: r.mandadoPor, em: r.mandadoEm!, texto });
    }
    return { recados };
  }

  /** "Vi". Ver de novo é o mesmo toque. */
  async vi(u: AuthUser, id: string): Promise<{ recados: RecadoParaMim[] }> {
    exigirDisponivel();
    const eu = idDoAutor(u);
    if (!eu) throw recadoNaoAchado();
    const agora = instanteDoApp(this.base.agora());
    const [l] = linhas(
      await this.db.execute(sql`
        update salao_recado set visto_em = ${agora}::timestamptz where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and para_id = ${eu}::uuid and mandado_em is not null returning id::text as id`),
    );
    if (!l) throw recadoNaoAchado();
    return this.paraMim(u);
  }

  // ─── Por dentro ──────────────────────────────────────────────────────────────

  /** O que a pessoa lê agora. Nulo: já viu, o assunto acabou, ou não é a hora. */
  private async textoDeAgora(tenantId: string, loja: LojaNoSalao, r: RecadoGuardado, agora: number): Promise<string | null> {
    if (r.tipo === 'lista') {
      const noite = await this.aNoite(this.db, tenantId, loja, r.sobre);
      if (!noite || noite.dia < loja.noite) return null;
      const abre = loja.relogio.instante(noite.dia, noite.abre);
      const deNovo = instanteDoApp(abre - HORAS_ANTES_DE_ABRIR * HORA_MS);
      if (r.vistoEm && (r.vistoEm >= deNovo || instanteDoApp(agora) < deNovo)) return null;
      return (await this.aLista(this.db, tenantId, loja, noite)).texto;
    }
    if (r.vistoEm) return null;
    if (r.tipo === 'curso') {
      if (sobreOCurso((await cursosDe(this.db, tenantId, [r.paraId])).get(r.paraId)?.id ?? null) !== r.sobre) return null;
      // O recado do curso chega como a aula: dentro do turno, nunca na folga.
      const turnos = await lerTurnos(this.db, tenantId, [{ id: loja.id, de: somarDias(loja.hoje, -1), ate: loja.hoje }], [r.paraId]);
      const [h, m] = loja.relogio.hora(agora).split(':').map(Number);
      if (!turnos.de(loja.id, r.paraId).some((t) => chegouNoTurno(t, { dia: loja.hoje, min: h * 60 + m }))) return null;
    }
    return r.texto;
  }

  private async escrever(ex: Executor, tenantId: string, loja: LojaNoSalao, tipo: 'lista' | 'cobrancas', sobre: string): Promise<Escrito> {
    if (tipo === 'cobrancas') {
      const [lida] = await lerCobrancas(ex, tenantId, [loja]);
      const escrito = resumoDasCobrancas(loja.nome, lida?.cobrancas ?? []);
      if (!escrito) throw nadaAMandar();
      return escrito;
    }
    const noite = await this.aNoite(ex, tenantId, loja, sobre);
    if (!noite) throw naoAchei('Esta noite não está mais marcada.', 'NOITE_NAO_ENCONTRADA');
    if (noite.dia < loja.noite) throw conflito('Esta noite já passou.', 'NOITE_PASSOU');
    return this.aLista(ex, tenantId, loja, noite);
  }
  private async aNoite(ex: Executor, tenantId: string, loja: LojaNoSalao, sobre: string): Promise<NoiteGuardada | null> {
    const noite = await umaNoite(ex, tenantId, loja.id, sobre.slice(sobreANoite('').length));
    return noite && !noite.desmarcada ? noite : null;
  }
  private async aLista(ex: Executor, tenantId: string, loja: LojaNoSalao, noite: NoiteGuardada): Promise<Escrito> {
    const placa = (await lerPlacas(ex, tenantId, [loja])).find((x) => x.p.id === 'couvert');
    const [contada] = await contarAsNoites(ex, tenantId, [loja], [noite], new Map(placa ? [[loja.id, situacaoDaPlaca(placa.naLoja, loja.hoje)]] : []));
    const [porta] = noite.naPortaId ? linhas(await ex.execute(sql`select btrim(nome) as nome from colaborador where id = ${noite.naPortaId}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`)) : [];
    const { config } = loja;
    return listaDaNoite(
      contada,
      { nome: loja.nome, lotacao: config.lotacao, baixarSom: config.baixarSom, recolherVaranda: config.respostas?.varanda ? config.recolherVaranda : null, naPorta: (porta?.nome as string | undefined) ?? null },
      loja.hoje,
    );
  }

  private async deQuemGrava(u: AuthUser, unidade: string | null, lojaId: string): Promise<LojaVista> {
    exigirDisponivel();
    exigirQueGrave(u);
    return aLojaDaGravacao(this.db, u, unidade, lojaId);
  }
  private async quemRecebe(ex: Executor, tenantId: string, loja: LojaNoSalao, id: string): Promise<{ id: string; nome: string }> {
    const p = (await lerEquipe(ex, tenantId, [loja])).get(loja.id)!.find((x) => x.id === id);
    if (!p) throw naoAchei('Esta pessoa não está na equipe desta loja.', 'PESSOA_NAO_ENCONTRADA');
    return p;
  }

  private async mandarJa(
    u: AuthUser, unidade: string | null, lojaId: string, r: { id: string; tipo: 'pergunta' | 'curso'; sobre: string; paraId: string; texto: string }, conferir: (tx: Executor, loja: LojaNoSalao) => Promise<void>,
  ): Promise<RecadoNaTela> {
    const vista = await this.deQuemGrava(u, unidade, lojaId);
    const novo = { ...r, id: r.id.toLowerCase(), paraId: r.paraId.toLowerCase(), texto: limpo(r.texto) };
    await naVezDoSalao(this.db, u.tenantId, async (tx) => {
      const loja = await this.base.uma(tx, u.tenantId, vista);
      if (await this.jaExiste(tx, u.tenantId, novo.id, { lojaId: loja.id, ...novo })) return;
      const para = await this.quemRecebe(tx, u.tenantId, loja, novo.paraId);
      await conferir(tx, loja);
      const numero = await this.gravar(tx, u, loja.id, { ...novo, marca: marcaDe(novo.sobre) }, instanteDoApp(this.base.agora()));
      await anotar(this.auditoria, tx, u, 'recado_mandado', { numero, tipo: novo.tipo, para: para.nome }, { unidadeId: loja.id, tipo: 'salao_recado', id: novo.id });
    });
    return this.naTela(u.tenantId, novo.id);
  }

  /** A mesma tentativa de novo. Com outro conteúdo, é outra: a tela pede de novo com outro código. */
  private async jaExiste(ex: Executor, tenantId: string, id: string, d: { lojaId: string; tipo: string; sobre: string; paraId: string; texto?: string }): Promise<boolean> {
    const [ja] = linhas(await ex.execute(sql`select tenant_id::text as t, unidade_id::text as loja, tipo, sobre, para_id::text as para, texto from salao_recado where id = ${id}::uuid`));
    if (!ja) return false;
    if (ja.t !== tenantId || ja.loja !== d.lojaId || ja.tipo !== d.tipo || ja.sobre !== d.sobre || ja.para !== d.paraId || (d.texto !== undefined && ja.texto !== d.texto)) throw pedidoUsado();
    return true;
  }
  private async gravar(
    tx: Executor, u: AuthUser, lojaId: string, r: { id: string; tipo: TipoDeRecado; sobre: string; paraId: string; texto: string; marca: string }, mandadoEm: string | null,
  ): Promise<number> {
    const quem = quemFaz(u);
    const numero = await reservarNumeros(tx, u.tenantId, 1);
    const [novo] = linhas(
      await tx.execute(sql`
        insert into salao_recado (id, tenant_id, unidade_id, numero, tipo, sobre, para_id, texto, marca, criado_por, criado_por_nome, mandado_em, mandado_por, mandado_por_nome)
        values (${r.id}::uuid, ${u.tenantId}::uuid, ${lojaId}::uuid, ${numero}, ${r.tipo}, ${r.sobre}, ${r.paraId}::uuid, ${r.texto}, ${r.marca}, ${quem.id}::uuid, ${quem.nome},
                ${mandadoEm}::timestamptz, ${mandadoEm ? quem.id : null}::uuid, ${mandadoEm ? quem.nome : null})
        on conflict do nothing returning id::text as id`),
    );
    if (!novo) throw pedidoUsado();
    return numero;
  }
  private async naTela(tenantId: string, id: string): Promise<RecadoNaTela> {
    const r = await umRecado(this.db, tenantId, id);
    if (!r) throw recadoNaoAchado();
    return naTela(r);
  }
}

const naTela = (r: RecadoGuardado): RecadoNaTela => ({
  id: r.id, numero: r.numero, tipo: r.tipo, para: { id: r.paraId, nome: r.paraNome }, texto: r.texto, frase: fraseDeEnviar([r.numero]), mandadoEm: r.mandadoEm, visto: !!r.vistoEm,
});
