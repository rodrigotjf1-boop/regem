import { Inject, Injectable, Logger } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { uuidDeChave } from '../../common/id-deterministico';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { lojasComARotina } from '../cozinha/cozinha.comum';
import { naLoja, quandoFoi } from '../dados-da-loja/dados.frases';
import { mensagemPronta, type MensagemPronta } from '../governo/governo.comum';
import { AVISO_DA_VISITA, chaveDaVisita } from '../mister/mister-avisos-fiscalizacao';
import { presidenteRecebe } from '../mister/presidente-recebe';
import { ModuloService } from '../modulo/modulo.service';
import { LojaNaTela, lojaNaTela } from './casos-leitura.service';
import type { ComecarVisitaDto, CorrigirVisitaDto, FiscalDto, OrientouDto, PerguntaDto, SaiuDto } from './dto/fiscalizacao.dto';
import {
  DetalheDoEvento, TEXTOS, TipoDoEvento, UUID, anotar, conflito, cortar, ehPresidente, emUmaLinha, exigirDaLoja, exigirLigada, linhas, listaPg, lojaDaEscrita, lojasVisiveis, naoAchei, nomeDoAutor,
  recusar, repetiuChave, type Loja,
} from './fiscalizacao.comum';
import type { Faixa } from './fiscalizacao.frases';
import { NOME_DO_ORGAO, Orgao } from './fiscalizacao.regras';
import { Enviada, fotoConferida, guardarFoto } from './fotos.service';
import { oQueEntrou, pontosDoTexto, porNaLista } from './na-lista-da-loja';
import { lerAjustes } from './os-ajustes';
import { lerQuemResponde, type QuemResponde } from './quem-responde';
import { Guardado, VezDoCasoService } from './vez-do-caso.service';
import { ComoVaiOAviso, EntregaDoAviso, EstadoDoAviso, MomentoDaVisita, comoVaiOAviso, faixasDaVisita, ficouAberta, quemVeio, recadoAoAdvogado } from './visita.frases';
import { DaVisita, VisitaLida, acabarAVisita, comoSeDiz, lerAbertas, lerDasVisitas, lerVisitas } from './visitas.banco';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "O FISCAL ESTÁ AQUI" (fase QF2; QF-1, QF-2, QF-12): quem abre é o gerente, com o fiscal ao lado. A visita começa num toque, e o que ele olhou, o que ele perguntou e a
// hora em que ele saiu ficam anotados na hora de verdade. Ela acaba de três jeitos: ele deixou papel (`papeis.service.ts`), só orientou, ou foi engano.
//
// Quem avisa o presidente é a volta do Mister, que acha a visita aberta a cada minuto. O aviso nasce ligado, e ele pode desligar ou pausar os dele: por isso a tela mostra o
// que de fato saiu, e manda ligar para ele quando não saiu.

/** Quantas fotos e quantas perguntas cabem numa visita. */
export const MAX_NA_VISITA = 40;

export interface VisitaNaTela {
  id: string;
  versao: number;
  lojaId: string;
  loja: string;
  orgao: Orgao;
  nome: string;
  /** "O fiscal da Vigilância". */
  quem: string;
  deHoje: boolean;
  /** A hora em que ele foi embora. Nulo: ninguém disse ainda. */
  saiu: string | null;
  faixas: Record<MomentoDaVisita, Faixa>;
  aviso: EstadoDoAviso;
  fiscal: { nome: string | null; matricula: string | null } | null;
  fotos: { id: string; nome: string }[];
  perguntas: { texto: string; quando: string }[];
  /** O recado ao advogado, pronto. Só vem no corpo do presidente, e só com o ajuste ligado: quem manda é ele. */
  advogado?: MensagemPronta;
}
export interface VisitasNaTela {
  papel: 'presidente' | 'gerente';
  lojas: LojaNaTela[];
  visitas: VisitaNaTela[];
  lembrarFotos: boolean;
  /** As lojas que medem a cozinha pelo Regem: é nelas que "Meça de novo" tem onde anotar. */
  medir: string[];
}

@Injectable()
export class VisitasService {
  private readonly log = new Logger('Fiscalizacao');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoCasoService,
    private readonly modulos: ModuloService,
  ) {}

  // ── ver ────────────────────────────────────────────────────────────────────────────────────────────────

  /** As visitas que ainda não acabaram, nas lojas de quem olha. */
  async ver(u: AuthUser, unidade: string | null, agora = new Date()): Promise<VisitasNaTela> {
    exigirLigada();
    exigirDaLoja(u);
    const presidente = ehPresidente(u);
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const porId = new Map(lojas.map((l) => [l.id, l]));
    const ajustes = await lerAjustes(this.db, u.tenantId);
    const abertas = await lerAbertas(this.db, u.tenantId, lojas);
    const doQueTem = await lerDasVisitas(this.db, u.tenantId, abertas.map((v) => v.id));
    const avisos = await this.osAvisos(u.tenantId, abertas, agora);
    const responde = presidente && ajustes.avisarAdvogado && abertas.length ? await lerQuemResponde(this.db, u.tenantId) : null;
    return {
      papel: presidente ? 'presidente' : 'gerente', lojas: lojas.map((l) => lojaNaTela(l, agora)),
      visitas: abertas.map((v) => this.naTela(v, porId.get(v.lojaId)!, doQueTem.get(v.id)!, avisos.get(v.id)!, responde, u, agora)),
      lembrarFotos: ajustes.lembrarFotos, medir: await this.quemMede(u.tenantId, lojas),
    };
  }

  private naTela(v: VisitaLida, loja: Loja, tem: DaVisita, aviso: ComoVaiOAviso, responde: QuemResponde | null, u: AuthUser, agora: Date): VisitaNaTela {
    const dita = comoSeDiz(v, loja, u.colaboradorId, agora);
    const avisado = aviso.em ? naLoja(aviso.em, loja.fuso) : null;
    const quando = (em: Date): string => (naLoja(em, loja.fuso).dia === dita.hoje ? naLoja(em, loja.fuso).hora : quandoFoi(em, loja.fuso, dita.hoje));
    return {
      id: v.id, versao: v.versao, lojaId: v.lojaId, loja: loja.nome, orgao: v.orgao, nome: NOME_DO_ORGAO[v.orgao], quem: quemVeio(v.orgao), deHoje: !ficouAberta(dita),
      saiu: v.saiuEm ? quando(v.saiuEm) : null, faixas: faixasDaVisita(dita, { presidente: ehPresidente(u), aviso: aviso.estado, avisado }), aviso: aviso.estado,
      fiscal: v.fiscalNome || v.fiscalMatricula ? { nome: v.fiscalNome, matricula: v.fiscalMatricula } : null,
      fotos: tem.fotos.map((f) => ({ id: f.id, nome: `Foto, ${quando(f.em)}` })), perguntas: tem.perguntas.map((p) => ({ texto: p.texto, quando: quando(p.em) })),
      // O recado diz que ele está na loja agora: depois que ele saiu, não vale mais.
      ...(responde && !v.saiuEm && !ficouAberta(dita) ? { advogado: mensagemPronta('advogado', responde.advogado, responde.whatsapp.advogado, recadoAoAdvogado(dita)) } : {}),
    };
  }

  /** O que aconteceu com o aviso de cada visita, lido do que o Mister gravou ao entregar. */
  private async osAvisos(tenantId: string, visitas: readonly VisitaLida[], agora: Date): Promise<Map<string, ComoVaiOAviso>> {
    if (!visitas.length) return new Map();
    const sai = new Map(await Promise.all([...new Set(visitas.map((v) => v.lojaId))].map(async (id) => [id, await this.oPresidenteRecebe(tenantId, id)] as const)));
    const chaveDe = (v: VisitaLida): string => chaveDaVisita(v.id, v.correcoes);
    const chaves = sql.join(visitas.map((v) => sql`${chaveDe(v)}`), sql`, `);
    const lidos = linhas(await this.db.execute(sql`select m.chave, m.entregas from mister_aviso m where m.tenant_id = ${tenantId}::uuid and m.tipo = ${AVISO_DA_VISITA} and m.chave in (${chaves}) order by m.aberto_em`));
    return new Map(
      visitas.map((v) => {
        const entregas = lidos.filter((l) => l.chave === chaveDe(v)).flatMap((l): EntregaDoAviso[] => (Array.isArray(l.entregas) ? l.entregas : []));
        return [v.id, comoVaiOAviso({ desde: v.sabidaEm, agora, sai: sai.get(v.lojaId) === true, entregas })];
      }),
    );
  }

  /** O Mister leva este aviso a algum presidente agora? Sem conseguir ler, a tela não promete: manda ligar. */
  private async oPresidenteRecebe(tenantId: string, lojaId: string): Promise<boolean> {
    try {
      return await presidenteRecebe(this.db, this.modulos, tenantId, lojaId, AVISO_DA_VISITA);
    } catch (e) {
      this.log.error(`Não li se o presidente recebe o aviso da visita: ${emUmaLinha(e)}`);
      return false;
    }
  }

  /** É só um atalho da tela: se a cozinha não responder, a visita abre do mesmo jeito, sem ele. */
  private async quemMede(tenantId: string, lojas: Loja[]): Promise<string[]> {
    try {
      return (await lojasComARotina(this.db, tenantId, lojas)).map((l) => l.id);
    } catch (e) {
      this.log.error(`Não li quais lojas medem a cozinha: ${emUmaLinha(e)}`);
      return [];
    }
  }

  // ── começar ────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * "Quem veio?": o toque abre a visita, com a hora do banco. O mesmo toque de novo devolve a mesma visita, e o mesmo órgão já na loja é o mesmo fiscal: outra pessoa que
   * toque entra na que está aberta.
   */
  async comecar(u: AuthUser, unidade: string | null, d: ComecarVisitaDto): Promise<Guardado & { jaEstava: boolean }> {
    exigirLigada();
    exigirDaLoja(u);
    const loja = await lojaDaEscrita(this.db, u, unidade, d.lojaId ?? null);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        // Duas pessoas juntas: a segunda não grava, e acha a visita da primeira na volta seguinte.
        for (let volta = 0; volta < 3; volta++) {
          const ja = await this.aQueJaEstava(tx, u.tenantId, loja.id, d);
          if (ja) return { ...ja, jaEstava: true };
          const [nova] = linhas(
            await tx.execute(sql`
              insert into fiscalizacao_visita (tenant_id, unidade_id, chave, orgao, comecou_por, comecou_por_nome)
              values (${u.tenantId}::uuid, ${loja.id}::uuid, ${d.chave}::uuid, ${d.orgao}, ${u.colaboradorId}::uuid, ${nomeDoAutor(u)})
              on conflict do nothing returning id::text as id, versao`),
          );
          if (!nova) continue;
          await this.escrever(tx, u, { id: nova.id, lojaId: loja.id }, 'visita_comecou', { orgao: d.orgao });
          return { id: nova.id as string, versao: Number(nova.versao), jaEstava: false };
        }
        throw conflito(TEXTOS.visitaMudou, 'MUDOU');
      }),
    );
  }
  private async aQueJaEstava(tx: any, tenantId: string, lojaId: string, d: ComecarVisitaDto): Promise<Guardado | null> {
    const [minha] = linhas(
      await tx.execute(sql`
        select v.id::text as id, v.versao, v.unidade_id::text as "lojaId",
               (select e.detalhe->>'orgao' from fiscalizacao_evento e where e.visita_id = v.id and e.tipo = 'visita_comecou' order by e.ordem limit 1) as orgao
          from fiscalizacao_visita v where v.tenant_id = ${tenantId}::uuid and v.chave = ${d.chave}::uuid`),
    );
    // Vale o órgão que foi pedido no toque: alguém pode ter corrigido depois.
    if (minha && (minha.lojaId !== lojaId || minha.orgao !== d.orgao)) throw conflito(TEXTOS.jaComecou, 'JA_COMECOU');
    if (minha) return { id: minha.id, versao: Number(minha.versao) };
    const [aberta] = await lerVisitas(tx, tenantId, sql`v.unidade_id = ${lojaId}::uuid and v.orgao = ${d.orgao} and v.terminou_em is null`);
    return aberta ? { id: aberta.id, versao: aberta.versao } : null;
  }

  // ── durante ────────────────────────────────────────────────────────────────────────────────────────────

  /** "Era outro órgão": o toque errado se corrige, e o aviso do presidente vai de novo com o certo. */
  async corrigir(u: AuthUser, unidade: string | null, id: string, d: CorrigirVisitaDto): Promise<Guardado> {
    try {
      return await this.naVez(u, unidade, id, async (tx, v) => {
        if (v.orgao === d.orgao) return guardada(v);
        this.exigirAberta(v, d.versao);
        const outras = await lerVisitas(tx, u.tenantId, sql`v.unidade_id = ${v.lojaId}::uuid and v.orgao = ${d.orgao} and v.terminou_em is null and v.id <> ${v.id}::uuid`);
        if (outras.length) throw conflito(TEXTOS.jaAberta, 'JA_ABERTA');
        return this.mudar(tx, u, v, [sql`orgao = ${d.orgao}`], 'visita_mudou', { orgao: d.orgao });
      });
    } catch (e) {
      // A outra visita nasceu entre a conferência e a gravação.
      if (repetiuChave(e, 'uq_fiscalizacao_visita_aberta')) throw conflito(TEXTOS.jaAberta, 'JA_ABERTA');
      throw e;
    }
  }

  /** O nome e a matrícula. O que não veio fica como está. Só a visita guarda: nem a trilha da empresa, nem o aviso levam o nome dele. */
  fiscal(u: AuthUser, unidade: string | null, id: string, d: FiscalDto): Promise<Guardado> {
    const limpo = (t: string | null | undefined): string | null => String(t ?? '').replace(/\s+/g, ' ').trim() || null;
    return this.naVez(u, unidade, id, async (tx, v) => {
      const nome = d.nome === undefined ? v.fiscalNome : limpo(d.nome);
      const matricula = d.matricula === undefined ? v.fiscalMatricula : limpo(d.matricula);
      if (!nome && !matricula) recusar(TEXTOS.digaQuemE, 'DIGA_QUEM_E');
      if (nome === v.fiscalNome && matricula === v.fiscalMatricula) return guardada(v);
      this.exigirAberta(v, d.versao);
      return this.mudar(tx, u, v, [sql`fiscal_nome = ${nome}`, sql`fiscal_matricula = ${matricula}`, sql`fiscal_em = clock_timestamp()`], 'fiscal_anotado');
    });
  }

  /** "Diga que vai confirmar e anote a pergunta". Só acrescenta: a versão da visita não muda, e o que outra pessoa está escrevendo não cai. */
  pergunta(u: AuthUser, unidade: string | null, id: string, d: PerguntaDto): Promise<{ ok: true }> {
    const texto = d.texto.replace(/\s+/g, ' ').trim();
    return this.naVez(u, unidade, id, async (tx, v) => {
      if (!texto) recusar(TEXTOS.escrevaAPergunta, 'SEM_NADA');
      const eventoId = uuidDeChave('fiscalizacao-pergunta:', u.tenantId, ':', v.id, ':', d.chave.toLowerCase());
      const daqui = linhas(await tx.execute(sql`select id::text as id, texto from fiscalizacao_evento where visita_id = ${v.id}::uuid and tenant_id = ${u.tenantId}::uuid and tipo = 'pergunta'`));
      const ja = daqui.find((e) => e.id === eventoId);
      if (ja && ja.texto !== texto) throw conflito(TEXTOS.perguntaJaAnotada, 'JA_ANOTADA');
      if (ja) return { ok: true as const };
      this.exigirAberta(v);
      if (daqui.length >= MAX_NA_VISITA) recusar(TEXTOS.muitasPerguntas, 'MUITAS_COISAS');
      await anotar(tx, u, { visitaId: v.id }, 'pergunta', { id: eventoId, texto });
      await this.trilha(tx, u, v, 'pergunta');
      return { ok: true as const };
    });
  }

  /** "Fotografe o que ele olhar". A mesma foto de novo é uma só. */
  async foto(u: AuthUser, unidade: string | null, id: string, arquivo: Enviada | undefined): Promise<{ ok: true }> {
    exigirLigada();
    exigirDaLoja(u);
    const foto = fotoConferida(arquivo) ?? recusar(TEXTOS.semFotoDaVisita, 'SEM_FOTO');
    return this.naVez(u, unidade, id, async (tx, v) => {
      const daqui = linhas(await tx.execute(sql`select sha256 from fiscalizacao_foto where visita_id = ${v.id}::uuid and tenant_id = ${u.tenantId}::uuid and tipo = 'visita'`));
      if (daqui.some((f) => f.sha256 === foto.hash)) return { ok: true as const };
      this.exigirAberta(v);
      if (daqui.length >= MAX_NA_VISITA) recusar(TEXTOS.muitasFotos, 'MUITAS_FOTOS');
      await guardarFoto(tx, u, 'visita', v.lojaId, { visitaId: v.id }, foto);
      await this.escrever(tx, u, v, 'foto');
      return { ok: true as const };
    });
  }

  /** "Ele saiu agora", e o engano deste toque. */
  saiu(u: AuthUser, unidade: string | null, id: string, d: SaiuDto): Promise<Guardado> {
    return this.naVez(u, unidade, id, async (tx, v) => {
      if (d.saiu === !!v.saiuEm) return guardada(v);
      this.exigirAberta(v, d.versao);
      return d.saiu ? this.mudar(tx, u, v, [sql`saiu_em = clock_timestamp()`], 'saiu') : this.mudar(tx, u, v, [sql`saiu_em = null`], 'visita_mudou', { saiu: false });
    });
  }

  // ── acabar sem papel ───────────────────────────────────────────────────────────────────────────────────

  /**
   * "Não deixou papel" (QF-12): conta como a visita que só orienta, e o que ele pediu vira tarefa da loja. O caso nasce com o endereço da visita, sem papel e sem prazo
   * da lei: só o presidente o abre.
   */
  async orientou(u: AuthUser, unidade: string | null, id: string, d: OrientouDto, agora = new Date()): Promise<Guardado> {
    exigirLigada();
    exigirDaLoja(u);
    const textos = pontosDoTexto(d.texto);
    if (d.ate && !textos.length) recusar(TEXTOS.semNada, 'SEM_NADA');
    return this.naVez(u, unidade, id, async (tx, v, loja) => {
      if (v.acabou === 'orientou') {
        // O mesmo toque de novo traz as mesmas coisas, com a mesma data. Com outras, a pessoa precisa saber que a primeira valeu (V149).
        const entrou = await oQueEntrou(tx, u.tenantId, v.id, v.id);
        if (entrou.length === textos.length && entrou.every((p, i) => p.texto === textos[i] && p.ate === (d.ate ?? null))) return guardada(v);
      }
      this.exigirAberta(v, d.versao);
      const hoje = naLoja(agora, loja.fuso).dia;
      if (d.ate && d.ate < hoje) recusar(TEXTOS.ateAntes, 'ATE_ANTES');
      const comecou = naLoja(v.comecouEm, loja.fuso);
      await acabarAVisita(tx, u, v.id, 'orientou');
      await tx.execute(sql`
        insert into fiscalizacao_caso (id, tenant_id, unidade_id, visita_id, sem_papel, orgao, assunto, recebido_dia, recebido_hora, criado_por, criado_por_nome)
        values (${v.id}::uuid, ${u.tenantId}::uuid, ${v.lojaId}::uuid, ${v.id}::uuid, true, ${v.orgao}, ${textos.length ? cortar(textos.join('; '), 160) : null}, ${comecou.dia}::date, ${comecou.hora}::time,
                ${u.colaboradorId}::uuid, ${nomeDoAutor(u)})`);
      await anotar(tx, u, { casoId: v.id, visitaId: v.id }, 'orientou');
      await porNaLista(tx, u, { casoId: v.id, visitaId: v.id, lojaId: v.lojaId, chave: v.id, textos, ate: d.ate ?? null, hoje });
      await this.trilha(tx, u, v, 'orientou', { quantos: textos.length });
      return { id: v.id, versao: v.versao + 1 };
    });
  }

  /** "Foi engano": ninguém veio. A visita some das listas, e não conta para nada. */
  engano(u: AuthUser, unidade: string | null, id: string, versao: number): Promise<Guardado> {
    return this.naVez(u, unidade, id, async (tx, v) => {
      if (v.acabou === 'engano') return guardada(v);
      this.exigirAberta(v, versao);
      await acabarAVisita(tx, u, v.id, 'engano');
      await this.escrever(tx, u, v, 'engano');
      return { id: v.id, versao: v.versao + 1 };
    });
  }

  // ── a vez da visita ────────────────────────────────────────────────────────────────────────────────────

  /** A visita, segura, de uma loja que a pessoa vê. A de outra loja não existe. */
  private async naVez<T>(u: AuthUser, unidade: string | null, id: string, fn: (tx: any, v: VisitaLida, loja: Loja) => Promise<T>): Promise<T> {
    exigirLigada();
    exigirDaLoja(u);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const lojas = UUID.test(id) ? await lojasVisiveis(tx, u, unidade) : [];
        const [v] = lojas.length ? await lerVisitas(tx, u.tenantId, sql`v.id = ${id}::uuid and v.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[])`, true) : [];
        if (!v) throw naoAchei(TEXTOS.naoAcheiVisita, 'VISITA_NAO_ENCONTRADA');
        return fn(tx, v, lojas.find((l) => l.id === v.lojaId)!);
      }),
    );
  }
  /** Ainda está aberta e, quando a pessoa muda algo que viu, está como ela viu? */
  private exigirAberta(v: VisitaLida, versao?: number): void {
    if (v.acabou) throw conflito(TEXTOS.visitaAcabou, 'VISITA_ACABOU');
    if (versao !== undefined && versao !== v.versao) throw conflito(TEXTOS.visitaMudou, 'MUDOU', { versao: v.versao });
  }
  private async mudar(tx: any, u: AuthUser, v: VisitaLida, colunas: readonly SQL[], tipo: TipoDoEvento, detalhe: DetalheDoEvento = {}): Promise<Guardado> {
    await tx.execute(sql`
      update fiscalizacao_visita set ${sql.join([...colunas, sql`versao = ${v.versao + 1}`], sql`, `)} where id = ${v.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
    await this.escrever(tx, u, v, tipo, detalhe);
    return { id: v.id, versao: v.versao + 1 };
  }
  private async escrever(tx: any, u: AuthUser, v: Pick<VisitaLida, 'id' | 'lojaId'>, tipo: TipoDoEvento, detalhe: DetalheDoEvento = {}): Promise<void> {
    await anotar(tx, u, { visitaId: v.id }, tipo, { detalhe });
    await this.trilha(tx, u, v, tipo, detalhe);
  }
  /** A gerência lê a trilha de todas as lojas, e a visita é só da loja dela (QF-11): aqui, quem lê é o presidente. */
  private trilha(tx: any, u: AuthUser, v: Pick<VisitaLida, 'id' | 'lojaId'>, tipo: TipoDoEvento, detalhe: Record<string, unknown> = {}): Promise<void> {
    return this.vez.trilha(tx, u, tipo, { lojaId: v.lojaId, id: v.id, oQue: 'fiscalizacao_visita' }, detalhe);
  }
}

const guardada = (v: VisitaLida): Guardado => ({ id: v.id, versao: v.versao });
