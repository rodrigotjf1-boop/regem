import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { chaveSegredosDisponivel } from '../../common/cifra-segredo';
import { somarDias } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { reservarChamada } from './cota';
import { abrirCredencial, abrirToken, cifrarToken, CredencialQueNaoAbre } from './credencial';
import { fusoDaEmpresa, hojeEOntem, linhas, lojaAberta, lojasLigadas, turnosEscalados, type LojaLigada } from './dados';
import { competenciaDe, fimDoMes } from './regras';
import { ErroDaSecullum, PAGINA_DA_FONTE, SecullumCliente, semSegredo, type CartaoDaSecullum } from './secullum-cliente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LEITURA DA SECULLUM (ponto oficial, fase P1, mig 588). A cada minuto a rotina pega as empresas com a leitura vencida e, para
// cada uma (no máximo 3 empresas por vez, uma leitura por empresa), faz uma volta:
//   1. o token (o guardado, se vale; senão entra com a credencial guardada). Recusa da senha (ou do banco): "Precisa religar"
//      na hora, uma tentativa a cada 30 minutos e a leitura SUSPENSA na 3ª recusa, para não bloquear o usuário na Secullum (PS-6);
//   2. as empresas e as pessoas (a cada 30 minutos; só as das empresas ligadas — o resto da conta da Secullum nem é guardado);
//   3. as batidas brutas pelo cursor (FonteDados, páginas de 5.000, relendo os últimos 200 Ids): a batida e o cursor gravados
//      na MESMA transação; uma linha por Id — a página relida nunca vira batida em dobro;
//   4. os cartões tratados de ontem e de hoje (a cada 15 minutos) — o cartão que mudou pede o cálculo do mês;
//   5. à noite (depois das 2 h da loja), os cartões do mês e o pedido do cálculo do mês de cada pessoa; no dia 1º, o fechamento
//      do mês anterior (PS-7);
//   6. a fila do cálculo, dentro do teto de 100 chamadas por hora do banco, reservado ANTES de cada chamada (V98);
//   7. a próxima leitura: em 5 minutos com a loja aberta, em 30 com ela fechada (PS-6).
// Cada leitura grava uma linha em `secullum_leitura` (ok ou não): "não li" nunca se confunde com "ninguém bateu". Nada de rede
// dentro de transação (V167). A vez da empresa é reservada numa gravação condicional (V151): duas réplicas não leem juntas.

const MINUTO = 60_000;
export const INTERVALO_COM_A_LOJA_ABERTA_MIN = 5;
export const INTERVALO_COM_A_LOJA_FECHADA_MIN = 30;
export const ESPERA_DEPOIS_DA_RECUSA_MIN = 30;
export const RECUSAS_PARA_SUSPENDER = 3;
const RELER_PESSOAS_MIN = 30;
const RELER_EMPRESAS_MIN = 30;
const RELER_CARTOES_MIN = 15;
export const JANELA_DE_RELEITURA = 200;
const PAGINAS_POR_VOLTA = 20;
const CALCULOS_POR_VOLTA = 40;
const TENTATIVAS_DO_CALCULO = 8;
const PRAZO_DA_VOLTA_MS = 4 * MINUTO;
const DIAS_GUARDADOS = 70;
const HORA_DA_NOITE = 2;
const DIAS_DO_FECHAMENTO = 5;
/** As cópias de um banco da Secullum (nomes fixos: o `sql.raw` só recebe estes). */
const TABELAS_DO_BANCO = ['secullum_pessoa', 'secullum_marcacao', 'secullum_cartao', 'secullum_cartao_lido', 'secullum_calculo', 'secullum_calculo_fila'] as const;
/** Tudo o que a leitura copiou de uma empresa (a limpeza depois de desligar). */
const TABELAS_DA_COPIA = [...TABELAS_DO_BANCO, 'secullum_leitura', 'secullum_chamada'] as const;

export interface ResumoDaVolta {
  empresas: number;
  batidas: number;
  cartoes: number;
  calculos: number;
  recusas: number;
  falhas: number;
}

interface Volta {
  tenantId: string;
  bancoId: number;
  marca: string;
  inicio: number;
  token: string | null;
  reentrou: boolean;
  lojas: LojaLigada[];
  resumo: ResumoDaVolta;
}

/** Sai da volta sem marcar mais nada (a recusa já foi gravada, ou a vez foi perdida). */
class Parar extends Error {}

@Injectable()
export class PontoOficialLeitorService {
  private readonly log = new Logger('PontoOficialLeitor');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly cliente: SecullumCliente,
  ) {}

  // ONDE RODA: só na nuvem (a ligação com a Secullum e as tabelas são só nuvem, mig 588; a guarda abaixo sai cedo no servidor da
  // loja). A cada minuto pelo relógio; quem decide se a empresa lê agora é a `proxima_leitura_em` GRAVADA (o deploy não recomeça
  // a cadência — V104).
  @Cron('20 * * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      const r = await this.umaVolta();
      if (r.batidas || r.calculos || r.recusas || r.falhas)
        this.log.log(`Ponto oficial: ${r.empresas} empresa(s), ${r.batidas} batida(s), ${r.cartoes} cartão(ões), ${r.calculos} cálculo(s), ${r.recusas} recusa(s), ${r.falhas} falha(s).`);
    } catch (e: any) {
      const code = e?.code ?? e?.cause?.code;
      if (code === '42P01' || code === '42703') return; // o banco sem a 588 ainda
      this.log.error(`A leitura da Secullum falhou: ${e?.code ? `[${e.code}] ` : ''}${String(e?.message ?? e).slice(0, 200)}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 588; a guarda abaixo sai cedo no servidor da loja). Uma vez por dia,
  // às 03:40: as cópias da Secullum das empresas que desligaram há mais de 70 dias saem (a credencial já saiu no desligar), e
  // as marcações do terminal recusadas no envio (PS-4, `ponto_marcacao_recusada`) com mais de 70 dias, de toda empresa — o
  // mesmo prazo das cópias.
  @Cron('0 40 3 * * *', { timeZone: 'America/Sao_Paulo' })
  async limparDesligadas(soDaEmpresa?: string): Promise<number> {
    if (ehServidorLocal()) return 0;
    try {
      const alvo = sql`(select tenant_id from secullum_ligacao
                         where estado = 'desligado' and desligado_em < now() - make_interval(days => ${DIAS_GUARDADOS}::int)
                         ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``})`;
      let n = 0;
      for (const tabela of TABELAS_DA_COPIA) {
        const r: any = await this.db.execute(sql`delete from ${sql.raw(tabela)} where tenant_id in ${alvo}`);
        n += Number(r?.rowCount ?? 0);
      }
      const recusadas: any = await this.db.execute(sql`
        delete from ponto_marcacao_recusada
         where marcado_em < now() - make_interval(days => ${DIAS_GUARDADOS}::int)
           ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}`);
      n += Number(recusadas?.rowCount ?? 0);
      return n;
    } catch (e: any) {
      const code = e?.code ?? e?.cause?.code;
      if (code === '42P01' || code === '42703') return 0;
      this.log.error(`A limpeza das cópias da Secullum falhou: ${String(e?.message ?? e).slice(0, 200)}`);
      return 0;
    }
  }

  /** Uma volta por todas as empresas com a leitura vencida. `soDaEmpresa` é só do teste (V32). */
  async umaVolta(soDaEmpresa?: string): Promise<ResumoDaVolta> {
    const devidas = linhas(
      await this.db.execute(sql`
        select tenant_id::text as "tenantId" from secullum_ligacao
         where (
                 (estado = 'ligado' and (proxima_leitura_em is null or proxima_leitura_em <= now()))
              or (estado = 'precisa_religar' and recusas < ${RECUSAS_PARA_SUSPENDER} and proxima_tentativa_em <= now())
               )
           and (vez_ate is null or vez_ate < now()) and pausada_em is null
           ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}
         order by proxima_leitura_em nulls first, tenant_id
         limit 60`),
    );
    const total: ResumoDaVolta = { empresas: 0, batidas: 0, cartoes: 0, calculos: 0, recusas: 0, falhas: 0 };
    await porEmpresaComLimite(devidas, 3, async ({ tenantId }) => {
      const r = await this.lerEmpresa(tenantId);
      if (!r) return;
      total.empresas++;
      total.batidas += r.batidas;
      total.cartoes += r.cartoes;
      total.calculos += r.calculos;
      total.recusas += r.recusas;
      total.falhas += r.falhas;
    });
    return total;
  }

  /** A leitura de uma empresa, com a vez reservada (nulo = outra réplica está lendo ou não é a hora). */
  async lerEmpresa(tenantId: string): Promise<ResumoDaVolta | null> {
    const marca = `${process.pid}:${randomUUID()}`;
    const [lig] = linhas(
      await this.db.execute(sql`
        update secullum_ligacao set vez_por = ${marca}, vez_ate = now() + interval '10 minutes'
         where tenant_id = ${tenantId}::uuid and banco_id is not null
           and (
                 (estado = 'ligado' and (proxima_leitura_em is null or proxima_leitura_em <= now()))
              or (estado = 'precisa_religar' and recusas < ${RECUSAS_PARA_SUSPENDER} and proxima_tentativa_em <= now())
               )
           and (vez_ate is null or vez_ate < now()) and pausada_em is null
        returning estado, banco_id::text as "bancoId", credencial_cifrada as credencial, token_cifrado as token,
                  (token_vence_em > now() + interval '2 minutes') as "tokenVale", recusas, cursor_fonte::text as cursor,
                  funcionarios_lidos_em as "pessoasEm", empresas_lidas_em as "empresasEm", cartoes_lidos_em as "cartoesEm",
                  ultima_noite::text as "ultimaNoite", funcionarios_de_fora as "deFora", funcionarios_reler as "reler"`),
    );
    if (!lig) return null;
    const v: Volta = {
      tenantId,
      bancoId: Number(lig.bancoId),
      marca,
      inicio: Date.now(),
      token: lig.tokenVale ? abrirToken(tenantId, lig.token) : null,
      reentrou: false,
      lojas: [],
      resumo: { empresas: 1, batidas: 0, cartoes: 0, calculos: 0, recusas: 0, falhas: 0 },
    };
    try {
      await this.volta(v, lig);
    } catch (e: any) {
      if (!(e instanceof Parar)) {
        v.resumo.falhas++;
        await this.anotarFalha(v, 'interno', `${e?.code ? `[${e.code}] ` : ''}${String(e?.message ?? e)}`).catch(() => {});
        this.log.error(`A volta da Secullum de uma empresa falhou: ${String(e?.message ?? e).slice(0, 200)}`);
      }
    } finally {
      await this.db
        .execute(sql`update secullum_ligacao set vez_por = null, vez_ate = null where tenant_id = ${tenantId}::uuid and vez_por = ${marca}`)
        .catch(() => {});
    }
    return v.resumo;
  }

  private tempoAcabou(v: Volta): boolean {
    return Date.now() - v.inicio > PRAZO_DA_VOLTA_MS;
  }

  private async volta(v: Volta, lig: any): Promise<void> {
    if (!chaveSegredosDisponivel()) {
      // Sem a chave de segredos neste servidor: é da DMS, não da loja. Tenta de novo em 30 minutos, sem mexer no estado.
      await this.anotarFalha(v, 'sem_chave', 'A chave de segredos (SEGREDOS_CHAVE) não está configurada neste servidor.', INTERVALO_COM_A_LOJA_FECHADA_MIN);
      throw new Parar();
    }
    v.lojas = await lojasLigadas(this.db, v.tenantId);
    if (!v.token) await this.entrar(v, lig.credencial);
    else if (lig.estado === 'precisa_religar') await this.voltouATer(v);

    const agora = Date.now();
    const venceu = (em: any, min: number) => !em || agora - new Date(em).getTime() >= min * MINUTO;
    if (venceu(lig.empresasEm, RELER_EMPRESAS_MIN)) await this.lerEmpresas(v);
    let deFora: number[] = Array.isArray(lig.deFora) ? lig.deFora.map(Number) : [];
    let pessoasLidas = !!lig.pessoasEm;
    let pessoasFrescas = false;
    if (lig.reler || venceu(lig.pessoasEm, RELER_PESSOAS_MIN)) {
      const r = await this.lerPessoas(v);
      if (r) deFora = r.deFora;
      pessoasFrescas = !!r;
      pessoasLidas = pessoasFrescas || pessoasLidas;
    }
    // Sem a lista de pessoas, o cursor não anda: a batida de quem não se sabe de qual empresa é não pode ser pulada.
    if (pessoasLidas) {
      const f = await this.lerFonte(v, Number(lig.cursor), new Set(deFora), pessoasFrescas);
      // A batida de alguém que entrou na Secullum depois da última lista: relê as pessoas e continua da mesma volta.
      if (f.pediuPessoas && !this.tempoAcabou(v)) {
        const r = await this.lerPessoas(v);
        if (r) await this.lerFonte(v, f.cursor, new Set(r.deFora), true);
      }
    }
    const fuso = fusoDaEmpresa(v.lojas);
    const { hoje, ontem } = hojeEOntem(fuso);
    if (venceu(lig.cartoesEm, RELER_CARTOES_MIN) && !this.tempoAcabou(v)) {
      const ok = await this.lerCartoes(v, ontem, hoje);
      if (ok) await this.gravarNaLigacao(v, sql`cartoes_lidos_em = now()`);
    }
    if (lig.ultimaNoite !== hoje && Number(new Intl.DateTimeFormat('en-US', { timeZone: fuso, hour: 'numeric', hourCycle: 'h23' }).format(new Date())) >= HORA_DA_NOITE)
      await this.noite(v, hoje);
    await this.processarFila(v, hoje);

    const turnos = await turnosEscalados(this.db, v.tenantId, v.lojas.map((l) => l.unidadeId), ontem, hoje);
    const aberta = v.lojas.some((l) => lojaAberta(turnos.filter((t) => t.unidadeId === l.unidadeId), l.fuso, new Date()));
    const min = aberta ? INTERVALO_COM_A_LOJA_ABERTA_MIN : INTERVALO_COM_A_LOJA_FECHADA_MIN;
    await this.gravarNaLigacao(v, sql`proxima_leitura_em = now() + make_interval(mins => ${min}::int)`);
  }

  /** Grava na ligação só se a vez ainda é desta volta e a ligação segue viva; senão para a volta. */
  private async gravarNaLigacao(v: Volta, campos: any, exec: any = this.db): Promise<void> {
    const r = linhas(
      await exec.execute(sql`
        update secullum_ligacao set ${campos}
         where tenant_id = ${v.tenantId}::uuid and vez_por = ${v.marca} and estado in ('ligado', 'precisa_religar')
        returning 1 as ok`),
    );
    if (!r.length) throw new Parar();
  }

  private async anotarLeitura(
    v: Volta,
    tipo: string,
    p: { ok: boolean; registros?: number; de?: string | null; ate?: string | null; cursorDe?: number | null; cursorAte?: number | null; erroTipo?: string | null; erro?: string | null },
    exec: any = this.db,
  ): Promise<void> {
    await exec.execute(sql`
      insert into secullum_leitura (tenant_id, tipo, ok, registros, de, ate, cursor_de, cursor_ate, erro_tipo, erro)
      values (${v.tenantId}::uuid, ${tipo}, ${p.ok}, ${p.registros ?? 0}::int, ${p.de ?? null}::date, ${p.ate ?? null}::date,
              ${p.cursorDe ?? null}::bigint, ${p.cursorAte ?? null}::bigint, ${p.erroTipo ?? null}, ${p.erro ? p.erro.slice(0, 300) : null})`);
  }

  /** A falha técnica (a loja não vê; o console conta) e a próxima tentativa. */
  private async anotarFalha(v: Volta, tipo: string, motivo: string, esperaMin = INTERVALO_COM_A_LOJA_ABERTA_MIN): Promise<void> {
    v.resumo.falhas++;
    await this.db.execute(sql`
      update secullum_ligacao
         set erro_tipo = ${tipo}, erro_tecnico = ${semSegredo(motivo).slice(0, 300)}, erro_em = now(),
             proxima_leitura_em = now() + make_interval(mins => ${esperaMin}::int),
             proxima_tentativa_em = case when estado = 'precisa_religar' then now() + make_interval(mins => ${esperaMin}::int)
                                         else proxima_tentativa_em end
       where tenant_id = ${v.tenantId}::uuid and vez_por = ${v.marca}`);
  }

  /**
   * A recusa da senha (ou do banco): "Precisa religar" na hora, o token apagado, a próxima tentativa em 30 minutos; na 3ª recusa
   * seguida a leitura fica suspensa até o presidente religar (PS-6).
   */
  private async recusar(v: Volta, e: ErroDaSecullum): Promise<never> {
    v.resumo.recusas++;
    await this.db.execute(sql`
      update secullum_ligacao
         set recusas = least(recusas + 1, ${RECUSAS_PARA_SUSPENDER}::int), estado = 'precisa_religar',
             senha_recusada_desde = coalesce(senha_recusada_desde, now()),
             token_cifrado = null, token_vence_em = null,
             proxima_tentativa_em = now() + make_interval(mins => ${ESPERA_DEPOIS_DA_RECUSA_MIN}::int),
             proxima_leitura_em = now() + make_interval(mins => ${ESPERA_DEPOIS_DA_RECUSA_MIN}::int),
             erro_tipo = ${e.tipo}, erro_tecnico = ${e.motivo.slice(0, 300)}, erro_em = now()
       where tenant_id = ${v.tenantId}::uuid and vez_por = ${v.marca} and estado in ('ligado', 'precisa_religar')`);
    await this.anotarLeitura(v, 'entrar', { ok: false, erroTipo: e.tipo, erro: e.motivo });
    throw new Parar();
  }

  /** O token novo com a credencial guardada. Recusa → `recusar`; Secullum fora do ar → a próxima em 5 minutos. */
  private async entrar(v: Volta, credencial: string): Promise<void> {
    let cred: { usuario: string; senha: string };
    try {
      cred = abrirCredencial(v.tenantId, credencial);
    } catch (e) {
      if (!(e instanceof CredencialQueNaoAbre)) throw e;
      // A chave de segredos mudou (ou a linha foi mexida): só o presidente religando grava a credencial de novo.
      await this.db.execute(sql`
        update secullum_ligacao set estado = 'precisa_religar', recusas = ${RECUSAS_PARA_SUSPENDER}::int, token_cifrado = null,
               senha_recusada_desde = coalesce(senha_recusada_desde, now()),
               token_vence_em = null, erro_tipo = 'credencial_nao_abre', erro_tecnico = 'A credencial guardada não abre com a chave deste servidor.',
               erro_em = now(), proxima_tentativa_em = null
         where tenant_id = ${v.tenantId}::uuid and vez_por = ${v.marca} and estado in ('ligado', 'precisa_religar')`);
      v.resumo.recusas++;
      throw new Parar();
    }
    try {
      const t = await this.cliente.entrar(cred.usuario, cred.senha);
      v.token = t.token;
      v.reentrou = true;
      await this.gravarNaLigacao(
        v,
        sql`token_cifrado = ${cifrarToken(v.tenantId, t.token)}, token_vence_em = ${t.venceEm.toISOString()}::timestamptz,
            recusas = 0, estado = 'ligado', proxima_tentativa_em = null, erro_tipo = null, erro_tecnico = null, erro_em = null,
            senha_recusada_desde = null`,
      );
    } catch (e: any) {
      if (e instanceof Parar) throw e;
      if (e instanceof ErroDaSecullum && (e.tipo === 'senha' || e.tipo === 'banco')) await this.recusar(v, e);
      await this.anotarLeitura(v, 'entrar', { ok: false, erroTipo: e?.tipo ?? 'interno', erro: e?.motivo ?? String(e?.message ?? e) });
      await this.anotarFalha(v, e?.tipo ?? 'interno', e?.motivo ?? String(e?.message ?? e));
      throw new Parar();
    }
  }

  /** A ligação em "Precisa religar" com um token que ainda vale (a Secullum voltou a aceitar): volta a "Ligado". */
  private async voltouATer(v: Volta): Promise<void> {
    await this.gravarNaLigacao(
      v,
      sql`recusas = 0, estado = 'ligado', proxima_tentativa_em = null, erro_tipo = null, erro_tecnico = null, erro_em = null, senha_recusada_desde = null`,
    );
  }

  /**
   * Chama a Secullum com o token; o 401 com o token guardado entra de novo UMA vez e repete (o token pode ter vencido do lado da
   * Secullum). A recusa com o token novo é recusa de verdade.
   */
  private async chamar<T>(v: Volta, fn: (token: string) => Promise<T>, credencial?: string): Promise<T> {
    try {
      return await fn(v.token as string);
    } catch (e: any) {
      if (!(e instanceof ErroDaSecullum) || e.tipo !== 'banco') throw e;
      if (v.reentrou) await this.recusar(v, e);
      const [lig] = linhas(await this.db.execute(sql`select credencial_cifrada as c from secullum_ligacao where tenant_id = ${v.tenantId}::uuid`));
      await this.entrar(v, credencial ?? lig?.c);
      try {
        return await fn(v.token as string);
      } catch (e2: any) {
        if (e2 instanceof ErroDaSecullum && e2.tipo === 'banco') await this.recusar(v, e2);
        throw e2;
      }
    }
  }

  /** A falha de uma etapa: anota a leitura e, com a Secullum fora do ar, para a volta (a próxima em 5 minutos). */
  private async falhaDaEtapa(v: Volta, tipo: string, e: any, extra: { de?: string; ate?: string; cursorDe?: number } = {}): Promise<void> {
    if (e instanceof Parar) throw e;
    const erroTipo = e instanceof ErroDaSecullum ? e.tipo : 'interno';
    const motivo = e instanceof ErroDaSecullum ? e.motivo : `${e?.code ? `[${e.code}] ` : ''}${String(e?.message ?? e)}`;
    await this.anotarLeitura(v, tipo, { ok: false, erroTipo, erro: semSegredo(motivo), ...extra });
    if (erroTipo === 'sem_resposta' || erroTipo === 'limite') {
      await this.anotarFalha(v, erroTipo, motivo);
      throw new Parar();
    }
    await this.anotarFalha(v, erroTipo, motivo);
  }

  /** As empresas da Secullum (o CNPJ, o nome e o uso de REP): o casamento das lojas e o nome que a tela mostra. */
  private async lerEmpresas(v: Volta): Promise<void> {
    try {
      const empresas = await this.chamar(v, (t) => this.cliente.empresas(t, v.bancoId));
      await this.db.transaction(async (tx: any) => {
        await this.gravarNaLigacao(v, sql`empresas = ${JSON.stringify(empresas)}::jsonb, empresas_lidas_em = now()`, tx);
        await tx.execute(sql`
          update secullum_loja l set empresa_nome = e.nome
            from jsonb_to_recordset(${JSON.stringify(empresas)}::jsonb) as e(documento text, nome text)
           where l.tenant_id = ${v.tenantId}::uuid and l.empresa_documento = e.documento and l.empresa_nome is distinct from e.nome`);
        await this.anotarLeitura(v, 'empresas', { ok: true, registros: empresas.length }, tx);
      });
    } catch (e) {
      await this.falhaDaEtapa(v, 'empresas', e);
    }
  }

  /**
   * As pessoas da Secullum: só as das empresas ligadas (a que vem sem a empresa também, para não perder ninguém). Quem não veio
   * na lista completa sai — mas a lista VAZIA não apaga ninguém (leitura vazia não é conclusiva, V153).
   */
  private async lerPessoas(v: Volta): Promise<{ deFora: number[] } | null> {
    try {
      const todas = await this.chamar(v, (t) => this.cliente.pessoas(t, v.bancoId));
      const docs = new Set(v.lojas.map((l) => l.empresaDocumento));
      const vistas = new Map<number, (typeof todas)[number]>();
      const deFora = new Set<number>();
      for (const p of todas) {
        if (!p.empresaDocumento || docs.has(p.empresaDocumento)) vistas.set(p.funcionarioId, p);
        else deFora.add(p.funcionarioId);
      }
      for (const id of vistas.keys()) deFora.delete(id);
      const lista = [...vistas.values()].map((p) => ({
        funcionario_id: p.funcionarioId,
        nome: p.nome,
        cpf: p.cpf,
        tem_pis: p.temPis,
        empresa_documento: p.empresaDocumento,
        admissao: p.admissao,
        demissao: p.demissao,
      }));
      await this.db.transaction(async (tx: any) => {
        const [{ t0 }] = linhas(await tx.execute(sql`select clock_timestamp() as t0`));
        if (lista.length)
          await tx.execute(sql`
            insert into secullum_pessoa (tenant_id, banco_id, funcionario_id, nome, cpf, tem_pis, empresa_documento, admissao, demissao, visto_em)
            select ${v.tenantId}::uuid, ${v.bancoId}::bigint, x.funcionario_id, x.nome, x.cpf, x.tem_pis, x.empresa_documento, x.admissao, x.demissao,
                   clock_timestamp()
              from jsonb_to_recordset(${JSON.stringify(lista)}::jsonb)
                   as x(funcionario_id bigint, nome text, cpf text, tem_pis boolean, empresa_documento text, admissao date, demissao date)
            on conflict (tenant_id, banco_id, funcionario_id) do update
               set nome = excluded.nome, cpf = excluded.cpf, tem_pis = excluded.tem_pis, empresa_documento = excluded.empresa_documento,
                   admissao = excluded.admissao, demissao = excluded.demissao, visto_em = excluded.visto_em`);
        if (todas.length)
          await tx.execute(sql`
            delete from secullum_pessoa where tenant_id = ${v.tenantId}::uuid and banco_id = ${v.bancoId}::bigint and visto_em < ${t0}::timestamptz`);
        // Parte 4 (a gaveta da pessoa: "Pelo CPF, em …"): o casamento pelo CPF com um colaborador do Regem — marca na primeira
        // vez que aparece e limpa quando some (o CPF mudou de um lado). Duas instruções para o banco inteiro da empresa.
        await tx.execute(sql`
          update secullum_pessoa p set casado_em = clock_timestamp()
           where p.tenant_id = ${v.tenantId}::uuid and p.banco_id = ${v.bancoId}::bigint and p.casado_em is null and p.cpf is not null
             and exists (select 1 from colaborador_dados_pessoais dp
                           join colaborador c on c.id = dp.colaborador_id and c.tenant_id = dp.tenant_id and c.deleted_at is null
                          where dp.tenant_id = p.tenant_id and dp.cpf = p.cpf)`);
        await tx.execute(sql`
          update secullum_pessoa p set casado_em = null
           where p.tenant_id = ${v.tenantId}::uuid and p.banco_id = ${v.bancoId}::bigint and p.casado_em is not null
             and (p.cpf is null or not exists (select 1 from colaborador_dados_pessoais dp
                           join colaborador c on c.id = dp.colaborador_id and c.tenant_id = dp.tenant_id and c.deleted_at is null
                          where dp.tenant_id = p.tenant_id and dp.cpf = p.cpf))`);
        await this.gravarNaLigacao(
          v,
          sql`funcionarios_lidos_em = now(), funcionarios_reler = false, funcionarios_de_fora = ${JSON.stringify([...deFora])}::jsonb`,
          tx,
        );
        await this.anotarLeitura(v, 'funcionarios', { ok: true, registros: lista.length }, tx);
      });
      return { deFora: [...deFora] };
    } catch (e) {
      await this.falhaDaEtapa(v, 'funcionarios', e);
      return null;
    }
  }

  /**
   * As batidas brutas pelo cursor: de `cursor − 200` (a batida que a Secullum gravou atrasada entra na próxima leitura), página a
   * página enquanto a página vem cheia. Só as batidas de quem é das empresas ligadas (ou de um colaborador do Regem pelo CPF) e
   * dos últimos 70 dias. A batida e o cursor numa transação só. A batida de um Id que não está nem na lista das pessoas nem na
   * dos de fora é de alguém novo na Secullum: com a lista antiga, o cursor para ANTES dela e a lista é relida na próxima volta
   * (a batida volta na página seguinte); com a lista lida nesta volta, é alguém que não está na lista — pulada como as de fora
   * (senão o cursor ficaria preso nela para sempre).
   */
  private async lerFonte(v: Volta, cursor: number, deFora: Set<number>, pessoasFrescas: boolean): Promise<{ cursor: number; pediuPessoas: boolean }> {
    const pessoas = new Set(
      linhas(await this.db.execute(sql`select funcionario_id::text as id from secullum_pessoa where tenant_id = ${v.tenantId}::uuid and banco_id = ${v.bancoId}::bigint`)).map(
        (r) => Number(r.id),
      ),
    );
    const cpfs = new Set(linhas(await this.db.execute(sql`select cpf from colaborador_dados_pessoais where tenant_id = ${v.tenantId}::uuid`)).map((r) => r.cpf));
    const corte = somarDias(hojeEOntem(fusoDaEmpresa(v.lojas)).hoje, -DIAS_GUARDADOS);
    let desde = Math.max(0, cursor - JANELA_DE_RELEITURA);
    for (let pagina = 0; pagina < PAGINAS_POR_VOLTA && !this.tempoAcabou(v); pagina++) {
      let r: Awaited<ReturnType<SecullumCliente['fonte']>>;
      try {
        r = await this.chamar(v, (t) => this.cliente.fonte(t, v.bancoId, desde));
      } catch (e) {
        await this.falhaDaEtapa(v, 'fonte', e, { cursorDe: desde });
        return { cursor, pediuPessoas: false };
      }
      // O 1º Id de alguém novo (com a lista de pessoas antiga): o cursor para antes dele.
      let menorNovo: number | null = null;
      for (const b of r.batidas)
        if (!pessoasFrescas && b.data >= corte && b.funcionarioId !== null && !pessoas.has(b.funcionarioId) && !deFora.has(b.funcionarioId))
          if (!(b.cpf && cpfs.has(b.cpf)) && (menorNovo === null || b.fonteId < menorNovo)) menorNovo = b.fonteId;
      const porId = new Map<number, (typeof r.batidas)[number]>();
      for (const b of r.batidas) {
        if (b.data < corte || (menorNovo !== null && b.fonteId >= menorNovo)) continue;
        if ((b.funcionarioId !== null && pessoas.has(b.funcionarioId)) || (b.cpf && cpfs.has(b.cpf))) porId.set(b.fonteId, b);
      }
      const lista = [...porId.values()].map((b) => ({
        fonte_id: b.fonteId,
        funcionario_id: b.funcionarioId,
        cpf: b.cpf,
        equipamento_id: b.equipamentoId,
        data: b.data,
        hora: b.hora,
        tipo: b.tipo,
        origem: b.origem,
      }));
      const novoCursor = Math.max(cursor, menorNovo !== null ? menorNovo - 1 : (r.maiorId ?? 0));
      await repetirNoImpasse(() =>
        this.db.transaction(async (tx: any) => {
          if (lista.length)
            await tx.execute(sql`
              insert into secullum_marcacao (tenant_id, banco_id, fonte_id, funcionario_id, cpf, equipamento_id, data, hora, tipo, origem)
              select ${v.tenantId}::uuid, ${v.bancoId}::bigint, x.fonte_id, x.funcionario_id, x.cpf, x.equipamento_id, x.data, x.hora, x.tipo, x.origem
                from jsonb_to_recordset(${JSON.stringify(lista)}::jsonb)
                     as x(fonte_id bigint, funcionario_id bigint, cpf text, equipamento_id bigint, data date, hora text, tipo smallint, origem smallint)
              on conflict (tenant_id, banco_id, fonte_id) do update
                 set funcionario_id = excluded.funcionario_id, cpf = excluded.cpf, equipamento_id = excluded.equipamento_id,
                     data = excluded.data, hora = excluded.hora, tipo = excluded.tipo, origem = excluded.origem,
                     lida_em = clock_timestamp(), mudou_em = clock_timestamp()
               where (secullum_marcacao.funcionario_id, secullum_marcacao.cpf, secullum_marcacao.equipamento_id, secullum_marcacao.data,
                      secullum_marcacao.hora, secullum_marcacao.tipo, secullum_marcacao.origem)
                     is distinct from (excluded.funcionario_id, excluded.cpf, excluded.equipamento_id, excluded.data, excluded.hora,
                                       excluded.tipo, excluded.origem)`);
          await this.gravarNaLigacao(
            v,
            menorNovo !== null
              ? sql`cursor_fonte = greatest(cursor_fonte, ${novoCursor}::bigint), fonte_lida_em = now(), funcionarios_reler = true`
              : sql`cursor_fonte = greatest(cursor_fonte, ${novoCursor}::bigint), fonte_lida_em = now()`,
            tx,
          );
          await this.anotarLeitura(v, 'fonte', { ok: true, registros: lista.length, cursorDe: desde, cursorAte: novoCursor }, tx);
        }),
      );
      v.resumo.batidas += lista.length;
      cursor = novoCursor;
      if (menorNovo !== null) return { cursor, pediuPessoas: true };
      if (r.recebidas < PAGINA_DA_FONTE || r.maiorId === null || r.maiorId < desde) break;
      desde = r.maiorId + 1;
    }
    return { cursor, pediuPessoas: false };
  }

  /**
   * Os cartões tratados das empresas ligadas num período. O cartão que mudou (ou chegou) pede o cálculo do mês da pessoa; os dias
   * lidos de cada empresa ficam marcados ("não li" ≠ "sem batida"). Devolve se TODAS as empresas foram lidas.
   */
  private async lerCartoes(v: Volta, de: string, ate: string): Promise<boolean> {
    const docs = [...new Set(v.lojas.map((l) => l.empresaDocumento))];
    const cpfParaId = new Map<string, number>(
      linhas(
        await this.db.execute(sql`
          select distinct on (cpf) cpf, funcionario_id::text as id from secullum_pessoa
           where tenant_id = ${v.tenantId}::uuid and banco_id = ${v.bancoId}::bigint and cpf is not null
           order by cpf, demissao nulls first, admissao desc nulls last, funcionario_id desc`),
      ).map((r) => [r.cpf, Number(r.id)]),
    );
    let todas = true;
    for (const doc of docs) {
      if (this.tempoAcabou(v)) return false;
      let cartoes: CartaoDaSecullum[];
      try {
        cartoes = await this.chamar(v, (t) => this.cliente.cartoes(t, v.bancoId, { de, ate, empresaDocumento: doc }));
      } catch (e) {
        await this.falhaDaEtapa(v, 'cartoes', e, { de, ate });
        todas = false;
        continue;
      }
      const porChave = new Map<string, any>();
      for (const c of cartoes) {
        const id = c.funcionarioId ?? (c.cpf ? (cpfParaId.get(c.cpf) ?? null) : null);
        if (id === null || c.data < de || c.data > ate) continue;
        porChave.set(`${id}|${c.data}`, { funcionario_id: id, data: c.data, horas: c.horas, outros: c.outros });
      }
      const lista = [...porChave.values()];
      const dias: string[] = [];
      for (let d = de; d <= ate; d = somarDias(d, 1)) dias.push(d);
      await repetirNoImpasse(() =>
        this.db.transaction(async (tx: any) => {
          // Um carimbo só para a leitura inteira: o cartão novo (ou mudado) sai com `mudou_em = lido_em`.
          const [{ t0 }] = linhas(await tx.execute(sql`select clock_timestamp() as t0`));
          let mudaram: any[] = [];
          if (lista.length)
            mudaram = linhas(
              await tx.execute(sql`
                insert into secullum_cartao (tenant_id, banco_id, funcionario_id, data, horas, outros, lido_em, mudou_em)
                select ${v.tenantId}::uuid, ${v.bancoId}::bigint, x.funcionario_id, x.data, x.horas, x.outros, ${t0}::timestamptz, ${t0}::timestamptz
                  from jsonb_to_recordset(${JSON.stringify(lista)}::jsonb) as x(funcionario_id bigint, data date, horas jsonb, outros jsonb)
                on conflict (tenant_id, banco_id, funcionario_id, data) do update
                   set horas = excluded.horas, outros = excluded.outros, lido_em = excluded.lido_em,
                       mudou_em = case when (secullum_cartao.horas, secullum_cartao.outros) is distinct from (excluded.horas, excluded.outros)
                                       then excluded.mudou_em else secullum_cartao.mudou_em end
                returning funcionario_id::text as id, data::text as data, (mudou_em = lido_em) as mudou`),
            );
          // O dia lido, mesmo sem cartão nenhum: "a Secullum respondeu e ninguém bateu".
          await tx.execute(sql`
            insert into secullum_cartao_lido (tenant_id, banco_id, empresa_documento, data, lido_em)
            select ${v.tenantId}::uuid, ${v.bancoId}::bigint, ${doc}, d::date, ${t0}::timestamptz
              from unnest(${`{${dias.join(',')}}`}::date[]) as d
            on conflict (tenant_id, banco_id, empresa_documento, data) do update set lido_em = excluded.lido_em`);
          // O cartão que estava guardado e não veio nesta leitura (a Secullum tirou as batidas do dia) sai — só das pessoas desta
          // empresa, e só com a resposta trazendo cartões (a resposta vazia não apaga nada: leitura vazia não é conclusiva, V153).
          if (lista.length)
            await tx.execute(sql`
              delete from secullum_cartao c
               using secullum_pessoa p
               where c.tenant_id = ${v.tenantId}::uuid and c.banco_id = ${v.bancoId}::bigint and c.data between ${de}::date and ${ate}::date
                 and p.tenant_id = c.tenant_id and p.banco_id = c.banco_id and p.funcionario_id = c.funcionario_id
                 and p.empresa_documento = ${doc} and c.lido_em < ${t0}::timestamptz`);
          const pedir = new Map<string, { id: number; competencia: string }>();
          for (const m of mudaram)
            if (m.mudou) pedir.set(`${m.id}|${competenciaDe(m.data)}`, { id: Number(m.id), competencia: competenciaDe(m.data) });
          await this.pedirCalculo(tx, v, [...pedir.values()], 'cartao');
          await this.anotarLeitura(v, 'cartoes', { ok: true, registros: lista.length, de, ate }, tx);
        }),
      );
      v.resumo.cartoes += lista.length;
    }
    return todas;
  }

  /** Pede o cálculo (uma pendência só por pessoa e mês: pedir de novo não duplica). */
  private async pedirCalculo(exec: any, v: Volta, itens: Array<{ id: number; competencia: string }>, motivo: 'noite' | 'fechamento' | 'cartao'): Promise<void> {
    if (!itens.length) return;
    await exec.execute(sql`
      insert into secullum_calculo_fila (tenant_id, banco_id, funcionario_id, competencia, motivo)
      select ${v.tenantId}::uuid, ${v.bancoId}::bigint, x.id, x.competencia, ${motivo}
        from jsonb_to_recordset(${JSON.stringify(itens)}::jsonb) as x(id bigint, competencia date)
      on conflict (tenant_id, banco_id, funcionario_id, competencia) where situacao = 'pendente' do nothing`);
  }

  /**
   * A noite (PS-7): o cálculo do mês de cada pessoa ativa com CPF (no dia 1º, o fechamento do mês anterior) — pedido UMA vez por
   * noite, com a marca `ultima_noite` na mesma transação; depois os cartões do mês até hoje (e do mês anterior nos 5 primeiros
   * dias, quando a loja ainda acerta o fechamento): o dia acertado pelo gerente na Secullum chega à cópia e pede o cálculo de novo.
   * A leitura dos cartões que falha fica anotada (o console conta) e a próxima noite relê. Por fim, a limpeza do que passou do prazo.
   */
  private async noite(v: Volta, hoje: string): Promise<void> {
    const comp = competenciaDe(hoje);
    const anterior = competenciaDe(somarDias(comp, -1));
    const dia = Number(hoje.slice(8, 10));
    const ativas = linhas(
      await this.db.execute(sql`
        select funcionario_id::text as id, demissao::text as demissao from secullum_pessoa
         where tenant_id = ${v.tenantId}::uuid and banco_id = ${v.bancoId}::bigint and cpf is not null
           and (demissao is null or demissao >= ${anterior}::date)`),
    );
    await this.db.transaction(async (tx: any) => {
      if (dia > 1)
        await this.pedirCalculo(tx, v, ativas.filter((p) => !p.demissao || p.demissao >= comp).map((p) => ({ id: Number(p.id), competencia: comp })), 'noite');
      if (dia === 1) await this.pedirCalculo(tx, v, ativas.map((p) => ({ id: Number(p.id), competencia: anterior })), 'fechamento');
      await this.gravarNaLigacao(v, sql`ultima_noite = ${hoje}::date`, tx);
    });
    await this.lerCartoes(v, comp, hoje);
    if (dia <= DIAS_DO_FECHAMENTO) await this.lerCartoes(v, anterior, fimDoMes(anterior));
    await this.limpar(v, hoje);
  }

  /**
   * O que passou do prazo: as cópias com mais de 70 dias, os cálculos com mais de 13 meses, o registro das leituras — e tudo o
   * que veio de OUTRO banco (a empresa religou com outro banco da Secullum: o antigo não é mais lido nem mostrado).
   */
  private async limpar(v: Volta, hoje: string): Promise<void> {
    const corte = somarDias(hoje, -DIAS_GUARDADOS);
    const t = sql`${v.tenantId}::uuid`;
    for (const tabela of TABELAS_DO_BANCO)
      await this.db.execute(sql`delete from ${sql.raw(tabela)} where tenant_id = ${t} and banco_id <> ${v.bancoId}::bigint`);
    await this.db.execute(sql`delete from secullum_marcacao where tenant_id = ${t} and data < ${corte}::date`);
    await this.db.execute(sql`delete from secullum_cartao where tenant_id = ${t} and data < ${corte}::date`);
    await this.db.execute(sql`delete from secullum_cartao_lido where tenant_id = ${t} and data < ${corte}::date`);
    await this.db.execute(sql`delete from secullum_calculo where tenant_id = ${t} and competencia < (${hoje}::date - interval '13 months')`);
    await this.db.execute(sql`delete from secullum_calculo_fila where tenant_id = ${t} and situacao <> 'pendente' and criado_em < now() - interval '35 days'`);
    await this.db.execute(sql`delete from secullum_leitura where tenant_id = ${t} and ((ok and em < now() - interval '2 days') or em < now() - interval '35 days')`);
    await this.db.execute(sql`delete from secullum_chamada where tenant_id = ${t} and em < now() - interval '2 hours'`);
  }

  /**
   * A fila do cálculo: a pendência vencida de cada vez (o fechamento primeiro), com a vaga da hora RESERVADA antes da chamada e a
   * tentativa marcada antes também (V147). Sem vaga, a fila espera inteira (nada é marcado). A pendência que falha 8 vezes desiste
   * (o console conta).
   */
  private async processarFila(v: Volta, hoje: string): Promise<void> {
    for (let n = 0; n < CALCULOS_POR_VOLTA && !this.tempoAcabou(v); n++) {
      const [item] = linhas(
        await this.db.execute(sql`
          select f.id::text as id, f.funcionario_id::text as "funcionarioId", f.competencia::text as competencia, f.tentativas, p.cpf
            from secullum_calculo_fila f
            left join secullum_pessoa p on p.tenant_id = f.tenant_id and p.banco_id = f.banco_id and p.funcionario_id = f.funcionario_id
           where f.tenant_id = ${v.tenantId}::uuid and f.banco_id = ${v.bancoId}::bigint and f.situacao = 'pendente'
             and f.proxima_tentativa_em <= now()
           order by (f.motivo = 'fechamento') desc, f.proxima_tentativa_em, f.id
           limit 1`),
      );
      if (!item) return;
      if (!item.cpf) {
        await this.db.execute(sql`
          update secullum_calculo_fila set situacao = 'desistiu', ultimo_erro = 'A pessoa não tem CPF na Secullum (ou saiu da lista).', feito_em = now()
           where id = ${item.id}::bigint and situacao = 'pendente'`);
        continue;
      }
      if (!(await reservarChamada(this.db, { bancoId: v.bancoId, rota: 'Calcular', tenantId: v.tenantId }))) return;
      const tentativa = Number(item.tentativas) + 1;
      await this.db.execute(sql`
        update secullum_calculo_fila
           set tentativas = ${tentativa}::int, proxima_tentativa_em = now() + make_interval(mins => ${15 * tentativa}::int)
         where id = ${item.id}::bigint and situacao = 'pendente'`);
      const ate = item.competencia === competenciaDe(hoje) ? hoje : fimDoMes(item.competencia);
      try {
        const calc = await this.chamar(v, (t) => this.cliente.calcular(t, v.bancoId, { cpf: item.cpf, de: item.competencia, ate }));
        await this.db.transaction(async (tx: any) => {
          await tx.execute(sql`
            insert into secullum_calculo (tenant_id, banco_id, funcionario_id, competencia, ate, colunas, linhas, totais, calculado_em)
            values (${v.tenantId}::uuid, ${v.bancoId}::bigint, ${item.funcionarioId}::bigint, ${item.competencia}::date, ${ate}::date,
                    ${JSON.stringify(calc.colunas)}::jsonb, ${JSON.stringify(calc.linhas)}::jsonb, ${JSON.stringify(calc.totais)}::jsonb, clock_timestamp())
            on conflict (tenant_id, banco_id, funcionario_id, competencia) do update
               set ate = excluded.ate, colunas = excluded.colunas, linhas = excluded.linhas, totais = excluded.totais, calculado_em = excluded.calculado_em`);
          await tx.execute(sql`update secullum_calculo_fila set situacao = 'feito', feito_em = now(), ultimo_erro = null where id = ${item.id}::bigint and situacao = 'pendente'`);
          await this.anotarLeitura(v, 'calculo', { ok: true, registros: calc.linhas.length, de: item.competencia, ate }, tx);
        });
        v.resumo.calculos++;
      } catch (e: any) {
        if (e instanceof Parar) throw e;
        const motivo = e instanceof ErroDaSecullum ? e.motivo : String(e?.message ?? e);
        await this.db.execute(sql`
          update secullum_calculo_fila
             set ultimo_erro = ${semSegredo(motivo).slice(0, 300)},
                 situacao = case when ${tentativa >= TENTATIVAS_DO_CALCULO}::boolean then 'desistiu' else situacao end,
                 feito_em = case when ${tentativa >= TENTATIVAS_DO_CALCULO}::boolean then now() else feito_em end
           where id = ${item.id}::bigint and situacao = 'pendente'`);
        await this.falhaDaEtapa(v, 'calculo', e, { de: item.competencia, ate });
      }
    }
  }
}
