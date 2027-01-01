import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor } from '../../common/autor-da-acao';
import { somarDias } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { abrirArquivo, cifrarArquivo } from '../dados-da-loja/arquivo-guardado';
import { guardaDosGravadores } from '../dados-da-loja/cameras-lidas';
import { lerCasos, type CasoGravado } from './caixa.leitura';
import { cameraDoCaixa, type CameraDoFarol } from './cameras-do-farol';
import { situacaoDoCaso } from './contas-do-caixa';
import { FarolRecorteCliente } from './farol-recorte.cliente';
import { anotarCaixa, conflito, instante, linhas, listaPg, naoAchei, naVez, RelogioDaPeca, type Executor } from './foto.comum';
import { naHoraDela, type LojaNaFoto } from './fotos.leitura';
import { LigarOCaixaService } from './ligar-o-caixa.service';
import {
  apagaEm, casoAberto, DIAS_NO_MAXIMO, ehMotivo, MOTIVOS_DO_RECORTE, noDia, noGravador, nomeDaCameraDoFarol, O_QUE_FALTA_PARA_O_RECORTE, oRecorteQueVeio, oRelogio, venceu, type FaltaDoRecorte,
  type MotivoDoRecorte, type NoGravador, type RecorteLido, type RelogioDoGravador, type TipoDaImagem,
} from './recorte-do-caixa';
import { acharCaso, asLojasDoCaixa, lerGuarda, lerLeitura, lerRecortes, type RecorteGravado } from './recortes.leitura';

const MINUTO = 60_000;
/** O Farol desiste em 4 minutos. Passou disto sem ele responder, a tela para de esperar, e a pessoa pode pedir de novo. */
export const DESISTE_DEPOIS = 12 * MINUTO;
/** A cópia de lá morre sozinha em 24 horas: depois disto, não há mais o que mandar apagar. */
const VIDA_NO_FAROL = 24 * 60 * MINUTO;
/** O pedido que talvez não tenha chegado repete com a mesma chave: se chegou, o Farol devolve o mesmo recorte. */
const TALVEZ_NAO_CHEGOU: readonly string[] = ['farol_fora', 'limite'];

export type SituacaoDoRecorte = 'nenhum' | 'pedido' | 'pronto' | 'sem_recorte';
export interface RecorteNaTela {
  situacao: SituacaoDoRecorte;
  motivo: MotivoDoRecorte | null;
  /** Por que não veio, numa frase. */
  frase: string | null;
  deNovo: boolean;
  /** A hora do cancelamento, no relógio do caixa. */
  hora: string;
  imagem: { largura: number; altura: number } | null;
  /** Onde está o trecho inteiro. */
  gravador: NoGravador;
  relogio: RelogioDoGravador;
  apagaEm: string | null;
}
export interface RecorteDaLinha {
  situacao: SituacaoDoRecorte;
  /** A câmera deste caixa está parada desde antes desta hora: não há imagem para pedir. */
  semImagem: boolean;
}
export interface ImagensDoCaso {
  /** O que falta antes de pedir. Vazia: pode pedir. */
  falta: { o: FaltaDoRecorte; diz: string }[];
  /** Quantos recortes prontos este caso tem. */
  prontos: number;
  /** O dia em que eles saem, e se é o do caso ainda aberto. Nulo: não há nenhum. */
  apaga: { em: string; aberto: boolean } | null;
  noGravador: { ficaAte: string | null; jaSaiu: boolean };
  abriu: { voce: boolean; nome: string | null; em: string; hora: string } | null;
}

interface Contexto {
  c: CasoGravado;
  loja: LojaNaFoto;
  guarda: number;
  aberto: boolean;
  guardaDoGravador: number | null;
  camera: CameraDoFarol | null;
}
const chaveDe = (r: Pick<RecorteGravado, 'id' | 'tentativa'>): string => `regem:${r.id}:${r.tentativa}`;
const SAIU = () => naoAchei('Este recorte não está mais aqui.', 'RECORTE_NAO_ENCONTRADO');

/**
 * O RECORTE DO BALCÃO (fase OL3; OL-1, OL-5, OL-7 e OL-8): a hora de uma linha do caso, só a área do caixa, com a cabeça de todos apagada dentro da loja.
 * Só o presidente pede, vê e sabe que existe, e o servidor confere em cada porta. Nada é pedido ao Farol antes de a casa estar em ordem. A rede nunca
 * fica dentro de uma gravação (V167), e com o Farol fora o caso segue só com a hora.
 */
@Injectable()
export class RecortesService {
  private readonly log = new Logger('RecorteDoCaixa');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
    private readonly ligar: LigarOCaixaService,
    private readonly auditoria: AuditoriaService,
    private readonly farol: FarolRecorteCliente,
  ) {}

  // ── ler ──────────────────────────────────────────────────────────────────────────────────────────────

  private async contexto(ex: Executor, tenantId: string, c: CasoGravado, loja: LojaNaFoto): Promise<Contexto> {
    const leitura = await lerLeitura(ex, tenantId, c.lojaId);
    return {
      c, loja, guarda: await lerGuarda(ex, tenantId), aberto: casoAberto(situacaoDoCaso(c, loja.hoje)), guardaDoGravador: (await guardaDosGravadores(ex, tenantId, [c.lojaId])).get(c.lojaId) ?? null,
      camera: leitura ? cameraDoCaixa(leitura.cameras, c.caixa) : null,
    };
  }
  private async dosCaso(ex: Executor, tenantId: string, casoId: string, linhaId?: string): Promise<RecorteGravado[]> {
    return lerRecortes(ex, sql`r.tenant_id = ${tenantId}::uuid and r.caso_id = ${casoId}::uuid ${linhaId ? sql`and r.linha_id = ${linhaId}::uuid` : sql``}`);
  }
  /** O que falta antes de pedir, na ordem em que se resolve. O Farol entra por último, e só é dito quando a casa está em ordem. */
  private async oQueFalta(ex: Executor, u: AuthUser, lojaId: string): Promise<FaltaDoRecorte[]> {
    const s = await this.ligar.situacao(ex, u);
    const daLoja = s.recorte.lojas.find((l) => l.id === lojaId);
    const casa: FaltaDoRecorte[] = [
      ...(s.ligado ? [] : ['desligada' as const]), ...(s.ciencia.pronta ? [] : ['ciencia' as const]), ...(s.recorte.avisoFala || !s.ciencia.pronta ? [] : ['aviso' as const]),
      ...(s.impacto.pronto ? [] : ['impacto' as const]), ...(daLoja?.placa ? [] : ['placa' as const]),
    ];
    return casa.length ? casa : [...(s.recorte.chave ? [] : ['sem_chave' as const]), ...(daLoja?.farol ? [] : ['farol' as const])];
  }

  private naTela(x: Contexto, em: number, r: RecorteGravado | undefined): RecorteNaTela {
    const fora = !r || venceu(x.c.dia, x.aberto, x.guarda, x.loja.hoje);
    const motivo = !fora && r.situacao === 'sem_recorte' ? (ehMotivo(r.motivo) ? r.motivo : 'falhou') : null;
    // O relógio medido na hora do recorte vale mais do que o da última leitura das câmeras.
    const relogioS = r?.relogioS ?? x.camera?.relogioS ?? null;
    return {
      situacao: fora ? 'nenhum' : r.situacao, motivo, frase: motivo && MOTIVOS_DO_RECORTE[motivo].frase, deNovo: motivo !== null && MOTIVOS_DO_RECORTE[motivo].deNovo, hora: x.loja.relogio.hora(em),
      imagem: !fora && r.situacao === 'pronto' ? { largura: r.largura ?? 0, altura: r.altura ?? 0 } : null,
      gravador: noGravador(em, {
        relogio: x.loja.relogio, relogioS, guardaDias: x.guardaDoGravador, hoje: x.loja.hoje, camera: nomeDaCameraDoFarol(r?.camera ?? x.camera?.nome ?? null, r?.canal ?? x.camera?.canal ?? null),
      }),
      relogio: oRelogio(relogioS), apagaEm: fora ? null : noDia(apagaEm(x.c.dia, x.aberto, x.guarda), x.loja.hoje),
    };
  }

  /** As imagens de um caso, para a gaveta dele: a situação em cada linha, o prazo, o gravador e quem abriu. */
  async doCaso(ex: Executor, u: AuthUser, c: CasoGravado, loja: LojaNaFoto): Promise<{ porLinha: Map<string, RecorteDaLinha>; imagens: ImagensDoCaso }> {
    const x = await this.contexto(ex, u.tenantId, c, loja);
    const R = new Map((await this.dosCaso(ex, u.tenantId, c.id)).map((r) => [r.linhaId, r]));
    const telas = new Map(c.linhas.map((l) => [l.id, this.naTela(x, Date.parse(l.em), R.get(l.id))]));
    const prontos = [...telas].filter(([, t]) => t.situacao === 'pronto').map(([id]) => R.get(id) as RecorteGravado);
    const abriu = prontos.filter((r) => r.abertoEm !== null).sort((a, b) => (b.abertoEm as number) - (a.abertoEm as number))[0];
    const primeira = telas.get(c.linhas[0]?.id)?.gravador;
    const parada = x.camera?.semImagemDesde ?? null;
    return {
      porLinha: new Map(c.linhas.map((l) => [l.id, { situacao: telas.get(l.id)!.situacao, semImagem: parada !== null && Date.parse(l.em) >= parada }])),
      imagens: {
        falta: (await this.oQueFalta(ex, u, c.lojaId)).map((o) => ({ o, diz: O_QUE_FALTA_PARA_O_RECORTE[o] })), prontos: prontos.length,
        apaga: prontos.length ? { em: noDia(apagaEm(c.dia, x.aberto, x.guarda), loja.hoje), aberto: x.aberto } : null, noGravador: { ficaAte: primeira?.ficaAte ?? null, jaSaiu: primeira?.jaSaiu ?? false },
        abriu: abriu
          ? { voce: abriu.abertoPor !== null && abriu.abertoPor === idDoAutor(u), nome: abriu.abertoPorNome, em: noDia(loja.relogio.dia(abriu.abertoEm as number), loja.hoje), hora: loja.relogio.hora(abriu.abertoEm as number) }
          : null,
      },
    };
  }

  // ── as portas do presidente ──────────────────────────────────────────────────────────────────────────

  private async aLinha(ex: Executor, u: AuthUser, lojas: ReadonlyMap<string, LojaNaFoto>, casoId: string, linhaId: string) {
    const c = await acharCaso(ex, u, lojas, casoId);
    const l = c.linhas.find((k) => k.id === linhaId.toLowerCase());
    if (!l) throw naoAchei('Este registro não está mais no caso. Atualize a tela.', 'LINHA_NAO_ENCONTRADA');
    return { c, l, loja: lojas.get(c.lojaId) as LojaNaFoto };
  }

  /** Como está o recorte desta linha. O que ainda está no Farol é buscado na hora. */
  async um(u: AuthUser, unidade: string | null, casoId: string, linhaId: string): Promise<RecorteNaTela> {
    const lojas = await asLojasDoCaixa(this.db, u, unidade, this.relogio.agora());
    const { c, l, loja } = await this.aLinha(this.db, u, lojas, casoId, linhaId);
    let [r] = await this.dosCaso(this.db, u.tenantId, c.id, l.id);
    if (r?.situacao === 'pedido') {
      await this.andar(r);
      [r] = await this.dosCaso(this.db, u.tenantId, c.id, l.id);
    }
    return this.naTela(await this.contexto(this.db, u.tenantId, c, loja), Date.parse(l.em), r);
  }

  /** "Ver o recorte": pede ao Farol, uma vez por linha. Dois toques são o mesmo pedido. */
  async pedir(u: AuthUser, unidade: string | null, casoId: string, linhaId: string): Promise<RecorteNaTela> {
    const lojas = await asLojasDoCaixa(this.db, u, unidade, this.relogio.agora());
    await naVez(this.db, 'caixa', u.tenantId, async (tx) => {
      const { c, l, loja } = await this.aLinha(tx, u, lojas, casoId, linhaId);
      const [ja] = await this.dosCaso(tx, u.tenantId, c.id, l.id);
      const x = await this.contexto(tx, u.tenantId, c, loja);
      if (venceu(c.dia, x.aberto, x.guarda, loja.hoje)) throw conflito('O prazo do recorte deste turno já passou.', 'RECORTE_VENCIDO');
      if (ja?.situacao === 'pronto' || ja?.situacao === 'pedido') return;
      if (l.explica || l.dita) throw conflito('Este registro já está explicado: não há o que conferir na imagem.', 'LINHA_JA_EXPLICADA');
      // A casa em ordem vem antes de tudo, e antes do Farol: sem isto, nenhum pedido sai daqui (OL-8).
      const falta = await this.oQueFalta(tx, u, c.lojaId);
      if (falta.length) throw conflito(`Ainda não dá para pedir o recorte. ${O_QUE_FALTA_PARA_O_RECORTE[falta[0]]}`, 'FALTA_PARA_O_RECORTE', { falta: falta.map((o) => ({ o, diz: O_QUE_FALTA_PARA_O_RECORTE[o] })) });
      const motivo = ja && ehMotivo(ja.motivo) ? ja.motivo : null;
      if (motivo && !MOTIVOS_DO_RECORTE[motivo].deNovo) return;
      const agora = instante(this.relogio.agora());
      if (ja) {
        await tx.execute(sql`
          update caixa_recorte set situacao = 'pedido', motivo = null, tentativa = tentativa + ${TALVEZ_NAO_CHEGOU.includes(ja.motivo ?? '') && !ja.farolId ? 0 : 1}, farol_id = null, no_farol = false, camera = null,
                 canal = null, relogio_s = null, relogio_em = null, pedido_em = ${agora}, updated_at = clock_timestamp()
           where id = ${ja.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      } else {
        await tx.execute(sql`
          insert into caixa_recorte (id, tenant_id, unidade_id, caso_id, linha_id, em, pedido_em, no_maximo)
          values (${randomUUID()}::uuid, ${u.tenantId}::uuid, ${c.lojaId}::uuid, ${c.id}::uuid, ${l.id}::uuid, ${instante(Date.parse(l.em))}, ${agora}, ${somarDias(c.dia, DIAS_NO_MAXIMO)}::date)`);
      }
      await anotarCaixa(this.auditoria, tx, u, 'recorte_pediu', { deNovo: !!ja }, { unidadeId: c.lojaId, tipo: 'caixa_caso', id: c.id });
    });
    return this.um(u, unidade, casoId, linhaId);
  }

  /** A imagem. Cada vez que alguém abre fica gravado: quem, e quando. */
  async imagem(u: AuthUser, unidade: string | null, casoId: string, linhaId: string): Promise<{ bytes: Buffer; mime: TipoDaImagem }> {
    const lojas = await asLojasDoCaixa(this.db, u, unidade, this.relogio.agora());
    const { c, l, loja } = await this.aLinha(this.db, u, lojas, casoId, linhaId);
    const x = await this.contexto(this.db, u.tenantId, c, loja);
    if (venceu(c.dia, x.aberto, x.guarda, loja.hoje)) throw SAIU();
    const [r] = linhas(
      await this.db.execute(sql`
        select id::text as id, conteudo, mime from caixa_recorte where tenant_id = ${u.tenantId}::uuid and caso_id = ${c.id}::uuid and linha_id = ${l.id}::uuid and situacao = 'pronto'`),
    );
    if (!r) throw SAIU();
    const bytes = abrirArquivo(r.conteudo);
    await naVez(this.db, 'caixa', u.tenantId, async (tx) => {
      const [foi] = linhas(
        await tx.execute(sql`
          update caixa_recorte set aberto_em = ${instante(this.relogio.agora())}, aberto_por = ${idDoAutor(u)}::uuid, updated_at = clock_timestamp()
           where id = ${r.id}::uuid and tenant_id = ${u.tenantId}::uuid and situacao = 'pronto' returning 1 as um`),
      );
      if (!foi) throw SAIU();
      await anotarCaixa(this.auditoria, tx, u, 'recorte_abriu', {}, { unidadeId: c.lojaId, tipo: 'caixa_caso', id: c.id });
    });
    return { bytes, mime: r.mime };
  }

  // ── com o Farol ──────────────────────────────────────────────────────────────────────────────────────

  /** Um passo do pedido: manda, ou pergunta se já veio. A tela e a rotina chamam; quem gravar primeiro vale, e o outro não muda nada. */
  async andar(r: RecorteGravado): Promise<void> {
    const demorou = this.relogio.agora() - r.pedidoEm > DESISTE_DEPOIS;
    const veio = r.farolId ? await this.farol.buscar(r.lojaId, r.farolId) : await this.farol.pedir({ lojaId: r.lojaId, caixa: r.caixa, hora: new Date(r.em).toISOString() }, chaveDe(r));
    if (!veio.ok) {
      // O Farol já aceitou e só não deu para perguntar agora: espera a próxima.
      if (r.farolId && veio.falha !== 'nao_encontrado' && !demorou) return;
      const motivo: MotivoDoRecorte = veio.falha === 'nao_encontrado' ? 'falhou' : veio.falha === 'chave_usada' ? 'resposta_torta' : veio.falha;
      return this.semRecorte(r, { motivo, farolId: r.farolId });
    }
    const lido = oRecorteQueVeio(veio.corpo, { caixa: r.caixa, hora: r.em });
    if ('torta' in lido) {
      this.log.warn(`o Farol respondeu outra coisa no lugar do recorte (${lido.torta}).`);
      return this.semRecorte(r, { motivo: 'resposta_torta', farolId: r.farolId });
    }
    if (lido.situacao === 'sem_recorte') return this.semRecorte(r, lido);
    if (lido.situacao === 'pronto') return this.guardar(r, lido);
    if (demorou) return this.semRecorte(r, { ...lido, motivo: 'falhou' });
    await this.db.execute(sql`
      update caixa_recorte set farol_id = ${lido.farolId}::uuid, no_farol = true, camera = ${lido.camera}, canal = ${lido.canal}, updated_at = clock_timestamp()
       where id = ${r.id}::uuid and tenant_id = ${r.tenantId}::uuid and situacao = 'pedido' and tentativa = ${r.tentativa} and farol_id is null`);
  }

  private async semRecorte(r: RecorteGravado, o: { motivo: MotivoDoRecorte; farolId: string | null } & Partial<Pick<RecorteLido, 'camera' | 'canal' | 'relogioS' | 'relogioEm'>>): Promise<void> {
    await this.db.execute(sql`
      update caixa_recorte set situacao = 'sem_recorte', motivo = ${o.motivo}, farol_id = coalesce(${o.farolId}::uuid, farol_id), no_farol = ${o.farolId !== null}, camera = coalesce(${o.camera ?? null}, camera),
             canal = coalesce(${o.canal ?? null}::smallint, canal), relogio_s = ${o.relogioS ?? null}, relogio_em = ${o.relogioEm ? instante(o.relogioEm) : null}, updated_at = clock_timestamp()
       where id = ${r.id}::uuid and tenant_id = ${r.tenantId}::uuid and situacao = 'pedido' and tentativa = ${r.tentativa}`);
    if (o.farolId) await this.apagarLa(r, o.farolId);
  }
  private async guardar(r: RecorteGravado, v: Extract<RecorteLido, { situacao: 'pronto' }>): Promise<void> {
    // A cifra é conta de processador, e fica fora da gravação.
    const a = cifrarArquivo(v.imagem.bytes, v.imagem.tipo);
    await this.db.execute(sql`
      update caixa_recorte set situacao = 'pronto', motivo = null, farol_id = ${v.farolId}::uuid, no_farol = true, camera = ${v.camera}, canal = ${v.canal}, instante = ${instante(v.instante)}, relogio_s = ${v.relogioS},
             relogio_em = ${v.relogioEm ? instante(v.relogioEm) : null}, conteudo = ${a.conteudo}, mime = ${a.mime}, bytes = ${a.bytes}, sha256 = ${a.sha256}, largura = ${v.imagem.largura}, altura = ${v.imagem.altura},
             pronto_em = ${instante(this.relogio.agora())}, updated_at = clock_timestamp()
       where id = ${r.id}::uuid and tenant_id = ${r.tenantId}::uuid and situacao = 'pedido' and tentativa = ${r.tentativa}`);
    // Ele já está aqui (ou outra volta o guardou primeiro): a cópia de lá não serve para mais nada.
    await this.apagarLa(r, v.farolId);
  }
  /** Manda o Farol apagar a cópia dele. Sem resposta, a rotina tenta de novo até ele confirmar, ou até a cópia morrer sozinha. */
  async apagarLa(r: Pick<RecorteGravado, 'id' | 'tenantId' | 'lojaId'>, farolId: string): Promise<boolean> {
    const veio = await this.farol.apagar(r.lojaId, farolId);
    if (!veio.ok && veio.falha !== 'nao_encontrado') return false;
    await this.db.execute(sql`update caixa_recorte set no_farol = false, updated_at = clock_timestamp() where id = ${r.id}::uuid and tenant_id = ${r.tenantId}::uuid and farol_id = ${farolId}::uuid`);
    return true;
  }

  // ── o que anda sozinho ───────────────────────────────────────────────────────────────────────────────

  /** O que ainda depende do Farol: o pedido sem resposta e a cópia que ele ainda não confirmou ter apagado. */
  asPendencias(soDaEmpresa?: string): Promise<RecorteGravado[]> {
    return lerRecortes(this.db, sql`(r.no_farol or r.situacao = 'pedido') ${soDaEmpresa ? sql`and r.tenant_id = ${soDaEmpresa}::uuid` : sql``}`);
  }
  async umaPendencia(r: RecorteGravado, pergunta: boolean): Promise<void> {
    if (r.situacao === 'pedido') {
      if (pergunta) await this.andar(r);
      return;
    }
    if (this.relogio.agora() - r.pedidoEm > VIDA_NO_FAROL) {
      await this.db.execute(sql`update caixa_recorte set no_farol = false, updated_at = clock_timestamp() where id = ${r.id}::uuid and tenant_id = ${r.tenantId}::uuid and situacao <> 'pedido'`);
      return;
    }
    if (r.farolId) await this.apagarLa(r, r.farolId);
  }

  async asEmpresasComRecorte(soDaEmpresa?: string): Promise<string[]> {
    return linhas(await this.db.execute(sql`select distinct tenant_id::text as id from caixa_recorte ${soDaEmpresa ? sql`where tenant_id = ${soDaEmpresa}::uuid` : sql``} order by 1`)).map((l) => String(l.id));
  }
  /**
   * O prazo (OL-7): apaga o arquivo e a linha juntos, e confere que apagou. Sai o que passou dos dias do ajuste com o caso já explicado, o que chegou aos 90
   * de qualquer jeito, e o da linha que não está mais no caso. Quem falha fica para a próxima, e a tela já não mostra.
   */
  async apagarVencidos(tenantId: string): Promise<number> {
    const agora = this.relogio.agora();
    return naVez(this.db, 'caixa', tenantId, async (tx) => {
      const R = await lerRecortes(tx, sql`r.tenant_id = ${tenantId}::uuid`);
      if (!R.length) return 0;
      const guarda = await lerGuarda(tx, tenantId);
      const casos = new Map((await lerCasos(tx, tenantId, sql`k.id in (select x.caso_id from caixa_recorte x where x.tenant_id = ${tenantId}::uuid)`)).map((c) => [c.id, c]));
      const dias = await this.hojeDeCadaLoja(tx, tenantId, agora);
      const fora = R.filter((r) => {
        const [c, hoje] = [casos.get(r.casoId), dias.get(r.lojaId) as string];
        return !c || hoje >= r.noMaximo || !c.linhas.some((l) => l.id === r.linhaId) || venceu(c.dia, casoAberto(situacaoDoCaso(c, hoje)), guarda, hoje);
      }).map((r) => r.id);
      if (!fora.length) return 0;
      const quais = sql`tenant_id = ${tenantId}::uuid and id = any(${listaPg(fora)}::uuid[])`;
      await tx.execute(sql`delete from caixa_recorte where ${quais}`);
      const [ficou] = linhas(await tx.execute(sql`select count(*)::int as n from caixa_recorte where ${quais}`));
      if (Number(ficou.n)) throw new Error(`${ficou.n} recorte(s) vencido(s) não saíram do banco`);
      return fora.length;
    });
  }
  /** O dia de cada loja, também da que saiu do ar: o prazo dela vale do mesmo jeito. */
  private async hojeDeCadaLoja(tx: Executor, tenantId: string, agora: number): Promise<Map<string, string>> {
    const L = linhas(await tx.execute(sql`select id::text as id, '' as nome, timezone as fuso from unidade where tenant_id = ${tenantId}::uuid`));
    return new Map(naHoraDela(L as never, agora).map((l) => [l.id, l.hoje]));
  }
}
