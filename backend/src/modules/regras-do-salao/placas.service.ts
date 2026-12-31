import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { reais } from '../cardapio-papel/folha';
import { MidiaService } from '../midia/midia.service';
import { AJUDA_DA_CIDADE } from '../vencimento-regras/vencimento-regras';
import { pdfDaArte } from './arte-pdf';
import { BaseDoSalaoService, type LojaNoSalao } from './base-do-salao.service';
import { placaPorId, type Placa, type SituacaoDaPlaca } from './contas-do-salao';
import type { FotoDaPlacaDto, FotoVelhaDto, RespostasDaLojaDto } from './dto/salao.dto';
import { NaContaService } from './na-conta.service';
import { contarAsNoites, noitesEntre, type FaltaNaNoite, type NoiteGuardada } from './noite.leitura';
import { fotosDaPlaca, lerPlacas, oQueNaoVale, placaNaTela, placasDasLojas, type FotoGuardada, type PlacaNaTela } from './placas.leitura';
import { arteDaRegra, ehCerta, type ArteDaPlaca } from './regra-daqui';
import { lerSons } from './som.service';
import {
  aLojaDaGravacao, anotar, asLojasDe, ehPresidente, exigirDisponivel, exigirQueGrave, fotoDaEmpresa, linhas, mudouNoMeio, naoAchei, naVezDoSalao, pedidoUsado, podeGravar, quemFaz, recusar,
  type Executor, type Quem,
} from './salao.comum';

/** Até quantos dias à frente a aba mostra os shows marcados, e quantos atrás. */
export const NOITES_A_FRENTE = 60;
export const NOITES_ATRAS = 30;
const NOITES_NO_MAXIMO = 12;
/** As fotos que a gaveta mostra. */
const FOTOS_NA_GAVETA = 4;

export interface NoiteNaAba {
  id: string;
  lojaId: string;
  loja: string;
  dia: string;
  tocaDe: string;
  tocaAte: string;
  abre: string;
  fecha: string;
  couvert: number | null;
  lotacao: number | null;
  /** Chegou a hora de conferir: na véspera, ou dois dias antes, como a loja escolheu. */
  chegando: boolean;
  faltam: FaltaNaNoite[];
}
export interface LojaNaAba {
  id: string;
  nome: string;
  /** Nulo: o Regem não sabe onde a loja fica. */
  onde: string | null;
  hoje: string;
  /** A pessoa já contou o que a loja faz. */
  contou: boolean;
  respostas: { bebida: boolean; musica: boolean; varanda: boolean; quilo: boolean; ingresso: boolean } | null;
  lotacao: number | null;
  reformaEm: string | null;
  versao: number;
}

/** AS PLACAS (fase ST1): o que a cidade da loja pede, a foto de cada uma, quando refazer e a arte pronta para imprimir. */
@Injectable()
export class PlacasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly naConta: NaContaService,
    private readonly auditoria: AuditoriaService,
    private readonly midia: MidiaService,
  ) {}

  async aba(u: AuthUser, unidade: string | null) {
    exigirDisponivel();
    const lojas = await this.base.lojas(this.db, u.tenantId, await asLojasDe(this.db, u, unidade));
    const ids = lojas.map((l) => l.id);
    const placas = await placasDasLojas(this.db, u.tenantId, lojas);
    const menor = lojas.reduce((d, l) => (l.noite < d ? l.noite : d), lojas[0].noite);
    const maior = lojas.reduce((d, l) => (l.noite > d ? l.noite : d), lojas[0].noite);
    const noites = await noitesEntre(this.db, u.tenantId, ids, somarDias(menor, -NOITES_ATRAS), somarDias(maior, NOITES_A_FRENTE), true);
    const daLoja = new Map(lojas.map((l) => [l.id, l]));
    const proximas = noites.filter((n) => !n.desmarcada && n.dia >= daLoja.get(n.lojaId)!.noite);
    const contadas = await contarAsNoites(this.db, u.tenantId, lojas, proximas.slice(0, NOITES_NO_MAXIMO), this.doCouvert(placas));
    return {
      presidente: ehPresidente(u), podeGravar: podeGravar(u),
      lojas: lojas.map((l): LojaNaAba => ({
        id: l.id, nome: l.nome, onde: l.onde, hoje: l.hoje, contou: !!l.config.respostas, respostas: l.config.respostas, lotacao: l.config.lotacao, reformaEm: l.config.reformaEm, versao: l.config.versao,
      })),
      semCidade: lojas.some((l) => !l.lugar) ? AJUDA_DA_CIDADE : null,
      placas,
      naoVale: oQueNaoVale(lojas),
      noites: contadas.map((c): NoiteNaAba => this.noiteNaAba(c.noite, daLoja.get(c.noite.lojaId)!, c.faltam)),
      outrasNoites: Math.max(0, proximas.length - NOITES_NO_MAXIMO),
      /** As reclamações de som dos últimos 30 dias, da mais nova à mais velha. */
      sons: await lerSons(this.db, u.tenantId, lojas),
      passadas: noites.filter((n) => n.dia < daLoja.get(n.lojaId)!.noite).reverse().map((n) => ({ id: n.id, lojaId: n.lojaId, loja: daLoja.get(n.lojaId)!.nome, dia: n.dia, naoTeve: n.naoTeve })),
    };
  }
  /** As placas prontas, sem a pessoa: a pasta do fiscal e o Mister leem daqui. */
  async paraMostrar(ex: Executor, tenantId: string, loja: { id: string; nome: string; fuso: string | null }): Promise<PlacaNaTela[]> {
    return placasDasLojas(ex, tenantId, [await this.base.uma(ex, tenantId, loja)]);
  }

  async uma(u: AuthUser, unidade: string | null, lojaId: string, placa: string) {
    exigirDisponivel();
    const p = this.aPlaca(placa);
    const loja = await this.base.uma(this.db, u.tenantId, await aLojaDaGravacao(this.db, u, unidade, lojaId));
    return this.gaveta(this.db, u, loja, p);
  }

  /** O PDF da arte. A lista de preços e o braile saem do Cardápio de papel, que já os faz. */
  async arte(u: AuthUser, unidade: string | null, lojaId: string, placa: string): Promise<{ bytes: Buffer; nome: string }> {
    exigirDisponivel();
    const p = this.aPlaca(placa);
    const loja = await this.base.uma(this.db, u.tenantId, await aLojaDaGravacao(this.db, u, unidade, lojaId));
    const regra = loja.regra(p.regra);
    const arte = await this.arteDaPlaca(this.db, u.tenantId, loja, p);
    if (!ehCerta(regra) || !arte?.linhas) return recusar(FALTA_NA_ARTE[arte?.falta ?? 'nada'], 'SEM_ARTE');
    return { bytes: await pdfDaArte({ nome: p.nome, linhas: arte.linhas, norma: regra.norma }), nome: `placa-${p.id}.pdf` };
  }

  /** "O que a loja faz": as cinco respostas, a lotação da licença e a última pintura ou reforma. */
  async responder(u: AuthUser, unidade: string | null, d: RespostasDaLojaDto) {
    exigirDisponivel();
    exigirQueGrave(u);
    const loja = await aLojaDaGravacao(this.db, u, unidade, d.lojaId);
    if (d.reformaEm && d.reformaEm > (await this.base.uma(this.db, u.tenantId, loja)).hoje) recusar('A reforma é um dia que já passou.', 'DIA_NO_FUTURO');
    const quem = quemFaz(u);
    await naVezDoSalao(this.db, u.tenantId, async (tx) => {
      const antes = (await this.base.uma(tx, u.tenantId, loja)).config;
      const novo = { bebida: d.bebida, musica: d.musica, varanda: d.varanda, quilo: d.quilo, ingresso: d.ingresso };
      const igual = JSON.stringify([antes.respostas, antes.lotacao, antes.reformaEm]) === JSON.stringify([novo, d.lotacao, d.reformaEm]);
      if (igual) return;
      if (antes.versao !== d.versao) throw mudouNoMeio();
      await tx.execute(sql`
        insert into salao_config (unidade_id, tenant_id, bebida, musica, varanda, quilo, ingresso, lotacao, reforma_em, mudado_por, mudado_por_nome)
        values (${loja.id}::uuid, ${u.tenantId}::uuid, ${d.bebida}, ${d.musica}, ${d.varanda}, ${d.quilo}, ${d.ingresso}, ${d.lotacao}, ${d.reformaEm}::date, ${quem.id}::uuid, ${quem.nome})
        on conflict (unidade_id) do update set bebida = excluded.bebida, musica = excluded.musica, varanda = excluded.varanda, quilo = excluded.quilo, ingresso = excluded.ingresso, lotacao = excluded.lotacao,
          reforma_em = excluded.reforma_em, versao = salao_config.versao + 1, mudado_por = excluded.mudado_por, mudado_por_nome = excluded.mudado_por_nome, updated_at = clock_timestamp()`);
      await this.naConta.derivar(tx, u.tenantId, [loja]);
      await anotar(this.auditoria, tx, u, 'respostas', { ...novo, lotacao: d.lotacao, reformaEm: d.reformaEm }, { unidadeId: loja.id, tipo: 'salao_config', id: loja.id });
    });
    return this.aba(u, unidade);
  }

  /** O id nasce na tela: a mesma tentativa é uma foto só. O arquivo já subiu pela rota de mídia de sempre. */
  async porFoto(u: AuthUser, unidade: string | null, placa: string, d: FotoDaPlacaDto) {
    exigirDisponivel();
    exigirQueGrave(u);
    const p = this.aPlaca(placa);
    const ref = fotoDaEmpresa(d.fotoRef, u.tenantId);
    if (!ref) recusar('Tire a foto primeiro.', 'SEM_FOTO');
    const quem = quemFaz(u);
    return this.naLoja(u, unidade, d.lojaId, p, async (tx, loja) => {
      const [ja] = linhas(await tx.execute(sql`select tenant_id::text as t, unidade_id::text as loja, placa, foto_ref as ref from salao_placa_foto where id = ${d.id}::uuid`));
      if (ja) {
        if (ja.t !== u.tenantId || ja.loja !== loja.id || ja.placa !== p.id || ja.ref !== ref) throw pedidoUsado();
        return;
      }
      if (!loja.config.respostas) recusar('Conte primeiro o que a loja faz.', 'CONTE_PRIMEIRO');
      if (!loja.regra(p.regra)) recusar('Esta placa não é pedida na cidade da loja.', 'PLACA_DE_FORA');
      const [nova] = linhas(
        await tx.execute(sql`
          insert into salao_placa_foto (id, tenant_id, unidade_id, placa, foto_ref, dia, por, por_nome)
          values (${d.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${p.id}, ${ref}, ${loja.hoje}::date, ${quem.id}::uuid, ${quem.nome})
          on conflict do nothing returning id::text as id`),
      );
      if (!nova) throw pedidoUsado();
      await anotar(this.auditoria, tx, u, 'foto', { placa: p.id }, { unidadeId: loja.id, tipo: 'salao_placa_foto', id: d.id });
    });
  }

  /** "A foto ficou velha": o que ela mostra mudou, e só quem está na loja viu. */
  async ficouVelha(u: AuthUser, unidade: string | null, id: string, d: FotoVelhaDto) {
    return this.naFoto(u, unidade, d.lojaId, id, async (tx, loja, foto, quem) => {
      if (foto.tirada) throw mudouNoMeio();
      if (foto.velhaMotivo) return;
      const motivo = d.motivo.trim().replace(/\s+/g, ' ');
      await tx.execute(sql`
        update salao_placa_foto set velha_em = clock_timestamp(), velha_motivo = ${motivo}, velha_por = ${quem.id}::uuid, velha_por_nome = ${quem.nome}
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and velha_em is null`);
      await anotar(this.auditoria, tx, u, 'foto_velha', { placa: foto.placa, motivo }, { unidadeId: loja.id, tipo: 'salao_placa_foto', id });
    });
  }

  /** "Tirar a foto": apareceu alguém, ou é de outra placa. A linha fica, sem o arquivo. */
  async tirarFoto(u: AuthUser, unidade: string | null, lojaId: string, id: string) {
    const gaveta = await this.naFoto(u, unidade, lojaId, id, async (tx, loja, foto, quem) => {
      if (foto.tirada) return;
      await tx.execute(sql`
        update salao_placa_foto set tirada_em = clock_timestamp(), tirada_por = ${quem.id}::uuid, tirada_por_nome = ${quem.nome} where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and tirada_em is null`);
      await anotar(this.auditoria, tx, u, 'foto_tirada', { placa: foto.placa }, { unidadeId: loja.id, tipo: 'salao_placa_foto', id });
    });
    // O arquivo sai agora; se não sair, a rotina da madrugada tenta de novo (a referência fica).
    await this.apagarOArquivo(u.tenantId, id).catch(() => false);
    return gaveta;
  }

  /** O arquivo de uma foto que já saiu da tela. Verdadeiro: não sobrou nada guardado. */
  async apagarOArquivo(tenantId: string, id: string): Promise<boolean> {
    const [l] = linhas(await this.db.execute(sql`select foto_ref as ref from salao_placa_foto where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`));
    if (!l?.ref) return true;
    if (!(await this.midia.remover(l.ref))) return false;
    await this.db.execute(sql`update salao_placa_foto set foto_ref = null where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
    return true;
  }

  // ─── Por dentro ──────────────────────────────────────────────────────────────

  private aPlaca(id: string): Placa {
    const p = placaPorId(id);
    if (!p) throw naoAchei('Placa não encontrada.', 'PLACA_NAO_ENCONTRADA');
    return p;
  }
  private doCouvert(placas: readonly PlacaNaTela[]): Map<string, SituacaoDaPlaca> {
    return new Map(placas.filter((x) => x.placa === 'couvert').map((x) => [x.lojaId, x.situacao]));
  }
  private noiteNaAba(n: NoiteGuardada, loja: LojaNoSalao, faltam: FaltaNaNoite[]): NoiteNaAba {
    return {
      id: n.id, lojaId: n.lojaId, loja: loja.nome, dia: n.dia, tocaDe: n.tocaDe, tocaAte: n.tocaAte, abre: n.abre, fecha: n.fecha, couvert: n.couvert, lotacao: loja.config.lotacao,
      chegando: n.dia <= somarDias(loja.noite, loja.config.listaDaNoite === 'dois_dias' ? 2 : 1), faltam,
    };
  }

  /** A arte com os números da loja: a lotação da licença e o próximo show marcado. Nula: a regra não é certa, ou a folha é do Cardápio de papel. */
  private async arteDaPlaca(ex: Executor, tenantId: string, loja: LojaNoSalao, p: Placa): Promise<ArteDaPlaca | null> {
    const regra = loja.regra(p.regra);
    if (!ehCerta(regra) || p.folha) return null;
    const proximo = p.id === 'couvert' ? (await noitesEntre(ex, tenantId, [loja.id], loja.noite, somarDias(loja.noite, NOITES_A_FRENTE))).find((n) => n.couvert !== null) : undefined;
    return arteDaRegra(regra.observacao, { lotacao: loja.config.lotacao, couvert: proximo ? reais(proximo.couvert!) : null, de: proximo?.tocaDe, ate: proximo?.tocaAte });
  }

  private async gaveta(ex: Executor, u: AuthUser, loja: LojaNoSalao, p: Placa) {
    const lida = (await lerPlacas(ex, u.tenantId, [loja])).find((x) => x.p.id === p.id);
    if (!lida) throw naoAchei('Esta placa não está na lista da loja.', 'PLACA_NAO_ENCONTRADA');
    const regra = loja.regra(p.regra);
    const arte = await this.arteDaPlaca(ex, u.tenantId, loja, p);
    const fotos = await fotosDaPlaca(ex, u.tenantId, loja.id, p.id, FOTOS_NA_GAVETA);
    return {
      ...placaNaTela(lida),
      podeGravar: podeGravar(u),
      meses: loja.config.fotoMeses,
      regra: ehCerta(regra) ? { lei: regra.lei, norma: regra.norma, normaUrl: regra.normaUrl, conferidaEm: regra.conferidaEm } : null,
      arte: arte ? { linhas: arte.linhas, falta: arte.falta, dica: arte.dica } : null,
      /** A lista de preços e o braile saem de Cadastros › Cardápio › "Cardápio de papel". */
      folha: p.folha ?? null,
      fotos: fotos.map((f) => ({ id: f.id, ref: f.tirada ? null : f.ref, dia: f.dia, porNome: f.porNome, velhaMotivo: f.velhaMotivo, tirada: f.tirada, vale: f.id === lida.foto?.id })),
    };
  }

  private async naLoja(u: AuthUser, unidade: string | null, lojaId: string, p: Placa, fazer: (tx: Executor, loja: LojaNoSalao) => Promise<void>) {
    const vista = await aLojaDaGravacao(this.db, u, unidade, lojaId);
    await naVezDoSalao(this.db, u.tenantId, async (tx) => fazer(tx, await this.base.uma(tx, u.tenantId, vista)));
    return this.gaveta(this.db, u, await this.base.uma(this.db, u.tenantId, vista), p);
  }

  private async naFoto(u: AuthUser, unidade: string | null, lojaId: string, id: string, fazer: (tx: Executor, loja: LojaNoSalao, foto: FotoGuardada, quem: Quem) => Promise<void>) {
    exigirDisponivel();
    exigirQueGrave(u);
    const vista = await aLojaDaGravacao(this.db, u, unidade, lojaId);
    const [l] = linhas(await this.db.execute(sql`select placa from salao_placa_foto where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and unidade_id = ${vista.id}::uuid`));
    if (!l) throw naoAchei('Foto não encontrada.', 'FOTO_NAO_ENCONTRADA');
    const p = this.aPlaca(l.placa);
    return this.naLoja(u, unidade, lojaId, p, async (tx, loja) => {
      const foto = (await fotosDaPlaca(tx, u.tenantId, loja.id, p.id, 1_000)).find((f) => f.id === id);
      if (!foto) throw naoAchei('Foto não encontrada.', 'FOTO_NAO_ENCONTRADA');
      await fazer(tx, loja, foto, quemFaz(u));
    });
  }
}

const FALTA_NA_ARTE = {
  lotacao: 'Diga primeiro quantas pessoas a licença permite, em "O que a loja faz".',
  show: 'Marque primeiro o show, com o valor do couvert.',
  nada: 'Esta placa ainda não tem arte pronta.',
} as const;
