/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { exigirBooleano } from '../../common/exigir';
import { FOTO_RECENTE_MIN } from '../../common/prazo-do-pedido';
import {
  CHUVA_VALE_MIN,
  TIPOS_COM_CAUSA,
  ajustesDaLinha,
  conferirCausa,
  type AjustesDoTempo,
  type FonteDaChuva,
} from '../../common/tempo-estimado-ajustes';
import { medidaPronta } from '../../common/tempo-estimado-niveis';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { horarioDaUltimaHora } from './tempo-estimado.regras';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { chamarANuvem, type Transporte } from '../edge/chamada-a-nuvem';

// O "TEMPO AGORA" DO PAINEL DO DELIVERY, O "ESTÁ CHOVENDO" E A CAUSA DO EPISÓDIO — F2b do `docs/plano-tempo-estimado.md` (mig 561;
// as telas esperam o protótipo). Carregado nos DOIS lados (como os Avisos na tela): na NUVEM lê e grava as tabelas (só de lá —
// a rotina e o atendente moram lá); no SERVIDOR DA LOJA pede à nuvem com o token do sincronismo, pelo agente único (V37, V121 —
// `chamarANuvem`, prazo total). A tela separa "sem dados" de "sem conexão" (`semConexao`, V37).
//
// • O "tempo agora": a última foto da loja (até 12 min — a mesma régua do motivo do atraso), a chuva valendo, os episódios abertos
//   e os ajustes que entram na conta. Nada é publicado nesta fase (`publicado: false` — modo sombra, D4).
// • "Está chovendo" vale 2 h (apertar de novo estende a MESMA marca — o índice único parcial, V24); "Parou de chover" fecha.
// • "Anotar a causa": supervisão para cima (T5), só nos tipos que pedem causa, só na loja do episódio (V130).

export type FotoAgora = {
  instante: string;
  nivel: number;
  regime: string;
  motivo: string | null;
  carga: number;
  emAndamento: number;
  atrasados: number;
  /** O preparo que ENTROU na conta (na cozinha cheia, o maior entre o medido e a curva). */
  preparoMin: number | null;
  /** O preparo medido agora (a mediana dos que saíram nos últimos 45 min) e o normal (sem a curva; com ela, o esperado). */
  preparoMedidoMin: number | null;
  preparoNormalMin: number | null;
  preparoEsperadoMin: number | null;
  trajetoMin: number | null;
  trajetoFonte: string | null;
  /** sim | nao | nao_sei — o que a conta usou. */
  chuva: string;
  /** Pedidos na última hora (o padrão da semana). */
  ultimaHora: number;
  /** A margem e o extra da chuva que entraram na conta (mig 561; null nas fotos de antes dela ou sem conta). */
  margemMin: number | null;
  chuvaExtraMin: number | null;
  prazoConfiguradoMin: number | null;
  prazoCalculadoMin: number | null;
  prazoSombraMin: number | null;
  prazoSombraDesde: string | null;
};

export type ChuvaAgora = { id: string; desde: string; ate: string; fonte: FonteDaChuva };

export type EpisodioAberto = {
  id: string;
  tipo: string;
  canal: string;
  inicio: string;
  pedeCausa: boolean;
  causa: string | null;
  causaTexto: string | null;
  /** O pico do episódio (a maior carga e o maior preparo medido), o esperado quando abriu, e os pedidos e atrasados dele. */
  picoCarga: number | null;
  picoPreparoMin: number | null;
  esperadoMin: number | null;
  pedidos: number;
  atrasados: number;
};

/** O que a loja já aprendeu, para a faixa: a curva da carga pronta (libera o aviso no início) e o que falta para ela. */
export type AprendizadoAgora = { nivel: number; curvaPronta: boolean; faltaCurva: string | null };

/** Os pedidos da última hora e o normal do horário (p10 a p90 do padrão da semana) — a faixa do pouco pedido. */
export type DemandaAgora = { ultimaHora: number; normalDe: number; normalAte: number };

export type TempoAgoraDaLoja = {
  /** null = "todas as lojas" com mais de uma loja: a tela pede para escolher a loja (o tempo é de cada loja). */
  unidadeId: string | null;
  escolhaALoja?: true;
  /** O servidor da loja não conseguiu falar com a nuvem: a tela diz "sem conexão", não "sem dados" (V37). */
  semConexao?: true;
  foto: FotoAgora | null;
  chuva: ChuvaAgora | null;
  episodios: EpisodioAberto[];
  ajustes: AjustesDoTempo | null;
  aprendizado?: AprendizadoAgora | null;
  demanda?: DemandaAgora | null;
  /** F2b: nada é publicado ainda — o Regem só calcula (modo sombra, D4). */
  publicado: false;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const num = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const iso = (v: unknown): string => (v instanceof Date ? v : new Date(String(v))).toISOString();
/** O prazo total de cada chamada à nuvem (V106): o painel não fica parado esperando. */
const PRAZO_DA_NUVEM_MS = 8_000;

const vazio = (unidadeId: string | null): TempoAgoraDaLoja => ({
  unidadeId,
  foto: null,
  chuva: null,
  episodios: [],
  ajustes: null,
  aprendizado: null,
  demanda: null,
  publicado: false,
});

@Injectable()
export class TempoAgoraService {
  private readonly logger = new Logger('TempoAgora');
  /** Quem leva o pedido à nuvem (o spec troca por um falso). */
  transporteDaNuvem?: Transporte;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ── a loja ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * A loja do tempo estimado (V86): a escolhida no topo (conferida na empresa); sem loja escolhida, a única loja da empresa;
   * com mais de uma, null — quem lê mostra "escolha a loja", quem grava recusa.
   */
  async lojaDoTempo(tenantId: string, unidadeAtual: string | null): Promise<string | null> {
    conferirLojaDaSessao(unidadeAtual);
    if (unidadeAtual) {
      const [u] = linhas(await this.db.execute(sql`
        select id from unidade where id = ${unidadeAtual}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`));
      if (!u) throw new BadRequestException('Essa loja não é desta empresa.');
      return unidadeAtual;
    }
    const lojas = linhas(await this.db.execute(sql`
      select id::text as id from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null order by id limit 2`));
    return lojas.length === 1 ? String(lojas[0].id) : null;
  }

  private async lojaParaGravar(tenantId: string, unidadeAtual: string | null): Promise<string> {
    const loja = await this.lojaDoTempo(tenantId, unidadeAtual);
    if (!loja) throw new BadRequestException('Escolha a loja no topo da tela: o tempo estimado é de cada loja.');
    return loja;
  }

  // ── o painel (os dois lados) ───────────────────────────────────────────────────────────────────────────────────────────

  /** O "tempo agora" da loja em uso. No servidor da loja, da nuvem (falhou: `semConexao`). */
  async agora(tenantId: string, unidadeAtual: string | null): Promise<TempoAgoraDaLoja> {
    conferirLojaDaSessao(unidadeAtual);
    if (!ehServidorLocal()) {
      const loja = await this.lojaDoTempo(tenantId, unidadeAtual);
      if (!loja) return { ...vazio(null), escolhaALoja: true };
      return this.lerAgora(tenantId, loja);
    }
    const r = await this.naNuvem('GET', `/tempo-estimado/agora/loja${unidadeAtual ? `?unidadeId=${encodeURIComponent(unidadeAtual)}` : ''}`);
    if ('motivo' in r) {
      this.logger.warn(`tempo agora sem a nuvem (${r.motivo}) — o painel mostra "sem conexão".`);
      return { ...vazio(unidadeAtual), semConexao: true };
    }
    if (r.j?.tenantId !== tenantId) {
      this.logger.warn('tempo agora: a nuvem respondeu por outra empresa — o painel mostra "sem conexão".');
      return { ...vazio(unidadeAtual), semConexao: true };
    }
    return r.j.agora as TempoAgoraDaLoja;
  }

  /** "Está chovendo" (true) ou "Parou de chover" (false), de quem está logado. Devolve o "tempo agora" de depois. */
  async marcarChuva(
    user: { tenantId: string; colaboradorId: string; categoria?: string | null },
    unidadeAtual: string | null,
    dto: any,
  ): Promise<TempoAgoraDaLoja> {
    const chovendo = conferirCorpoDaChuva(dto);
    conferirLojaDaSessao(unidadeAtual);
    if (!ehServidorLocal()) {
      const loja = await this.lojaParaGravar(user.tenantId, unidadeAtual);
      await this.gravarChuva(user.tenantId, loja, user.colaboradorId, user.categoria ?? null, chovendo);
      return this.lerAgora(user.tenantId, loja);
    }
    const r = await this.naNuvem('POST', '/tempo-estimado/chuva/loja', {
      chovendo,
      colaboradorId: user.colaboradorId,
      categoria: user.categoria ?? null,
      unidadeId: unidadeAtual,
    });
    if ('motivo' in r) {
      if (r.status === 400 || r.status === 404) throw new BadRequestException(r.mensagem ?? 'A nuvem recusou a marca da chuva.');
      this.logger.warn(`"Está chovendo" sem a nuvem (${r.motivo}) — a pessoa tenta de novo.`);
      throw new ServiceUnavailableException('Sem conexão com a nuvem agora: tente de novo daqui a pouco.');
    }
    return r.j.agora as TempoAgoraDaLoja;
  }

  /** "Anotar a causa" de um episódio (supervisão para cima — o controlador confere). */
  async anotarCausa(
    user: { tenantId: string; colaboradorId: string; categoria?: string | null },
    unidadeAtual: string | null,
    episodioId: string,
    dto: any,
  ): Promise<{ ok: true; causa: string; causaTexto: string | null }> {
    if (!UUID.test(String(episodioId ?? ''))) throw new BadRequestException('Episódio inválido.');
    conferirLojaDaSessao(unidadeAtual);
    conferirCorpoDaCausa(dto);
    if (!ehServidorLocal()) return this.gravarCausa(user.tenantId, unidadeAtual, episodioId, user.colaboradorId, user.categoria ?? null, dto);
    const r = await this.naNuvem('POST', `/tempo-estimado/episodios/${episodioId}/causa/loja`, {
      causa: dto?.causa,
      texto: dto?.texto,
      colaboradorId: user.colaboradorId,
      categoria: user.categoria ?? null,
      unidadeId: unidadeAtual,
    });
    if ('motivo' in r) {
      if (r.status === 404) throw new NotFoundException(r.mensagem ?? 'Esse episódio não é desta loja.');
      if (r.status === 400) throw new BadRequestException(r.mensagem ?? 'A nuvem recusou a causa.');
      this.logger.warn(`"Anotar a causa" sem a nuvem (${r.motivo}) — a pessoa tenta de novo.`);
      throw new ServiceUnavailableException('Sem conexão com a nuvem agora: tente de novo daqui a pouco.');
    }
    return r.j as { ok: true; causa: string; causaTexto: string | null };
  }

  // ── a nuvem, para o servidor da loja (token do sincronismo) ────────────────────────────────────────────────────────────

  /**
   * A loja do pedido que veio do servidor da loja: a do token, quando o servidor é de uma loja (a do corpo, se veio, tem de ser
   * ela); senão, a do corpo conferida na empresa, ou a única loja da empresa.
   */
  async lojaDoServidor(tenantId: string, lojaDoToken: string | null, pedida: unknown): Promise<string | null> {
    const p = pedida == null || pedida === '' ? null : String(pedida);
    if (lojaDoToken) {
      if (p && p !== lojaDoToken) throw new BadRequestException('Essa loja não é a deste servidor.');
      return lojaDoToken;
    }
    return this.lojaDoTempo(tenantId, p);
  }

  async agoraParaOServidor(tenantId: string, lojaDoToken: string | null, pedida: unknown): Promise<{ tenantId: string; agora: TempoAgoraDaLoja }> {
    const loja = await this.lojaDoServidor(tenantId, lojaDoToken, pedida);
    return { tenantId, agora: loja ? await this.lerAgora(tenantId, loja) : { ...vazio(null), escolhaALoja: true } };
  }

  async chuvaDoServidor(tenantId: string, lojaDoToken: string | null, dto: any): Promise<{ tenantId: string; agora: TempoAgoraDaLoja }> {
    const chovendo = exigirBooleano(dto?.chovendo, 'chovendo');
    const loja = await this.lojaDoServidor(tenantId, lojaDoToken, dto?.unidadeId);
    if (!loja) throw new BadRequestException('Escolha a loja no topo da tela: o tempo estimado é de cada loja.');
    const pessoa = await this.pessoaDaLoja(tenantId, loja, dto?.colaboradorId);
    await this.gravarChuva(tenantId, loja, pessoa, textoCurto(dto?.categoria), chovendo);
    return { tenantId, agora: await this.lerAgora(tenantId, loja) };
  }

  async causaDoServidor(tenantId: string, lojaDoToken: string | null, episodioId: string, dto: any) {
    if (!UUID.test(String(episodioId ?? ''))) throw new BadRequestException('Episódio inválido.');
    const loja = await this.lojaDoServidor(tenantId, lojaDoToken, dto?.unidadeId);
    const pessoa = await this.pessoaDaLoja(tenantId, loja, dto?.colaboradorId);
    return this.gravarCausa(tenantId, loja, episodioId, pessoa, textoCurto(dto?.categoria), { causa: dto?.causa, texto: dto?.texto });
  }

  /**
   * A pessoa que o servidor da loja diz que apertou: desta empresa e, com a loja definida, desta loja (ou sem loja fixa, como o
   * presidente) — a mesma régua do "Ciente" dos Avisos na tela (ERR-661).
   */
  private async pessoaDaLoja(tenantId: string, loja: string | null, colaboradorId: unknown): Promise<string> {
    const colab = String(colaboradorId ?? '');
    if (!UUID.test(colab)) throw new BadRequestException('Pessoa inválida.');
    const [p] = linhas(await this.db.execute(sql`
      select coalesce(c.unidade_id, s.unidade_id)::text as loja
        from colaborador c left join funcao f on f.id = c.funcao_id left join setor s on s.id = f.setor_id
       where c.id = ${colab}::uuid and c.tenant_id = ${tenantId}::uuid and c.deleted_at is null`));
    if (!p) throw new BadRequestException('Essa pessoa não é desta empresa.');
    if (loja && p.loja && p.loja !== loja) throw new BadRequestException('Essa pessoa não é desta loja.');
    return colab;
  }

  // ── as leituras e as gravações (na nuvem) ──────────────────────────────────────────────────────────────────────────────

  /** O "tempo agora" de uma loja: quatro leituras pequenas, por índice (a foto por `(unidade_id, instante)`). */
  async lerAgora(tenantId: string, unidadeId: string, agora?: Date): Promise<TempoAgoraDaLoja> {
    // Sem `agora`, a hora do BANCO: a marca grava em microssegundos e a hora do Node vem cortada em milissegundos — o "Parou
    // de chover" lido no mesmo milissegundo ainda parecia aberto (ERR-1505). `now()` (o início da transação da leitura, que
    // começa depois de a marca gravada) e não `clock_timestamp()`: a volátil sai da condição do índice da foto e vira filtro.
    const t = agora ? agora.toISOString() : null;
    const tAgora = sql`coalesce(${t}::timestamptz, now())`;
    const [fotos, chuvas, episodios, ajustes, aprendizado] = await Promise.all([
      this.db.execute(sql`
        select instante, nivel, regime, motivo, carga, em_andamento, atrasados, preparo_usado_min, preparo_min, preparo_normal_min,
               preparo_esperado_min, trajeto_min, trajeto_fonte, chuva, ultima_hora, margem_min, chuva_extra_min,
               prazo_configurado_min, prazo_calculado_min, prazo_sombra_min, prazo_sombra_desde
          from tempo_loja_foto
         where unidade_id = ${unidadeId}::uuid and tenant_id = ${tenantId}::uuid
           and instante > ${tAgora} - make_interval(mins => ${FOTO_RECENTE_MIN}::int) and instante <= ${tAgora}
         order by instante desc
         limit 1`),
      this.db.execute(sql`
        select id::text as id, inicio, ate, fonte
          from tempo_chuva
         where unidade_id = ${unidadeId}::uuid and tenant_id = ${tenantId}::uuid
           and inicio <= ${tAgora} and ate > ${tAgora} and (fim is null or fim > ${tAgora})
         order by inicio desc
         limit 1`),
      this.db.execute(sql`
        select id::text as id, tipo, canal, inicio, causa, causa_texto, pico_carga, pico_preparo_min, esperado_min, pedidos, atrasados
          from tempo_episodio
         where unidade_id = ${unidadeId}::uuid and tenant_id = ${tenantId}::uuid and fim is null
         order by inicio desc, id
         limit 20`),
      this.db.execute(sql`
        select margem_min, minimo_min, maximo_min, extra_chuva_min, aviso_no_inicio
          from tempo_loja_ajuste
         where unidade_id = ${unidadeId}::uuid and tenant_id = ${tenantId}::uuid`),
      // O que a loja aprendeu (a curva pronta e o padrão da semana) e o fuso dela — a junção confere a empresa nas duas pontas.
      this.db.execute(sql`
        select u.timezone, ap.nivel, ap.medidas, ap.padrao
          from unidade u
          left join tempo_loja_aprendizado ap on ap.unidade_id = u.id and ap.tenant_id = u.tenant_id
         where u.id = ${unidadeId}::uuid and u.tenant_id = ${tenantId}::uuid`),
    ]);
    const f = linhas(fotos)[0];
    const c = linhas(chuvas)[0];
    const ap = linhas(aprendizado)[0];
    const foto: FotoAgora | null = f
      ? {
          instante: iso(f.instante),
          nivel: Number(f.nivel ?? 0),
          regime: String(f.regime),
          motivo: f.motivo ?? null,
          carga: Number(f.carga ?? 0),
          emAndamento: Number(f.em_andamento ?? 0),
          atrasados: Number(f.atrasados ?? 0),
          preparoMin: num(f.preparo_usado_min),
          preparoMedidoMin: num(f.preparo_min),
          preparoNormalMin: num(f.preparo_normal_min),
          preparoEsperadoMin: num(f.preparo_esperado_min),
          trajetoMin: num(f.trajeto_min),
          trajetoFonte: f.trajeto_fonte ?? null,
          chuva: String(f.chuva ?? 'nao_sei'),
          ultimaHora: Number(f.ultima_hora ?? 0),
          margemMin: num(f.margem_min),
          chuvaExtraMin: num(f.chuva_extra_min),
          prazoConfiguradoMin: num(f.prazo_configurado_min),
          prazoCalculadoMin: num(f.prazo_calculado_min),
          prazoSombraMin: num(f.prazo_sombra_min),
          prazoSombraDesde: f.prazo_sombra_desde ? iso(f.prazo_sombra_desde) : null,
        }
      : null;
    return {
      unidadeId,
      foto,
      chuva: c ? { id: String(c.id), desde: iso(c.inicio), ate: iso(c.ate), fonte: c.fonte as FonteDaChuva } : null,
      episodios: linhas(episodios).map((e) => ({
        id: String(e.id),
        tipo: String(e.tipo),
        canal: String(e.canal ?? ''),
        inicio: iso(e.inicio),
        pedeCausa: (TIPOS_COM_CAUSA as readonly string[]).includes(String(e.tipo)),
        causa: e.causa ?? null,
        causaTexto: e.causa_texto ?? null,
        picoCarga: num(e.pico_carga),
        picoPreparoMin: num(e.pico_preparo_min),
        esperadoMin: num(e.esperado_min),
        pedidos: Number(e.pedidos ?? 0),
        atrasados: Number(e.atrasados ?? 0),
      })),
      ajustes: ajustesDaLinha(linhas(ajustes)[0] ?? null),
      aprendizado: ap ? aprendizadoDaLinha(ap) : null,
      demanda: foto && ap ? demandaDaFoto(foto, ap) : null,
      publicado: false,
    };
  }

  /**
   * Grava a chuva da loja. Ligar: fecha a marca vencida (`venceu`) e cria a nova ou ESTENDE a aberta por mais 2 h, numa instrução
   * (`on conflict` no índice único parcial — dois toques ao mesmo tempo estendem a mesma, V24). Desligar: fecha a aberta
   * (`parou`); sem marca aberta, nada (idempotente). Auditado depois do commit.
   */
  async gravarChuva(tenantId: string, unidadeId: string, colaboradorId: string, categoria: string | null, chovendo: boolean): Promise<void> {
    const mudou = await this.db.transaction(async (tx) => {
      await tx.execute(sql`
        update tempo_chuva set fim = ate, fim_motivo = 'venceu', atualizado_em = clock_timestamp()
         where unidade_id = ${unidadeId}::uuid and tenant_id = ${tenantId}::uuid and fim is null and ate <= clock_timestamp()`);
      if (chovendo) {
        const r: any = await tx.execute(sql`
          insert into tempo_chuva (tenant_id, unidade_id, inicio, ate, fonte, por)
          values (${tenantId}::uuid, ${unidadeId}::uuid, clock_timestamp(),
                  clock_timestamp() + make_interval(mins => ${CHUVA_VALE_MIN}::int), 'botao', ${colaboradorId}::uuid)
          on conflict (unidade_id) where fim is null
          do update set ate = greatest(tempo_chuva.ate, excluded.ate), por = excluded.por, atualizado_em = clock_timestamp()
          returning id::text as id, (xmax = 0) as nova`);
        const x = linhas(r)[0];
        return x ? { acao: x.nova ? 'chuva_marcada' : 'chuva_estendida', id: String(x.id) } : null;
      }
      const r: any = await tx.execute(sql`
        update tempo_chuva set fim = clock_timestamp(), fim_motivo = 'parou', fim_por = ${colaboradorId}::uuid, atualizado_em = clock_timestamp()
         where unidade_id = ${unidadeId}::uuid and tenant_id = ${tenantId}::uuid and fim is null
        returning id::text as id`);
      const x = linhas(r)[0];
      return x ? { acao: 'chuva_parou', id: String(x.id) } : null;
    });
    if (mudou) {
      await this.auditoria.registrar({
        tenantId,
        atorId: colaboradorId,
        atorPerfil: categoria ?? '',
        tipo: 'delivery',
        acao: mudou.acao,
        unidadeId,
        entidadeTipo: 'tempo_chuva',
        entidadeId: mudou.id,
        detalhe: { valeMin: chovendo ? CHUVA_VALE_MIN : null },
      });
    }
  }

  /** Grava a causa do episódio da loja (a loja em uso ou, sem loja escolhida, qualquer loja da empresa — V130). */
  async gravarCausa(
    tenantId: string,
    unidadeAtual: string | null,
    episodioId: string,
    colaboradorId: string,
    categoria: string | null,
    dto: any,
  ): Promise<{ ok: true; causa: string; causaTexto: string | null }> {
    const [ep] = linhas(await this.db.execute(sql`
      select id::text as id, tipo, unidade_id::text as unidade_id from tempo_episodio
       where id = ${episodioId}::uuid and tenant_id = ${tenantId}::uuid
         and (${unidadeAtual}::uuid is null or unidade_id = ${unidadeAtual}::uuid)`));
    if (!ep) throw new NotFoundException('Esse episódio não é desta loja.');
    const { causa, texto } = conferirCausa(dto, String(ep.tipo));
    await this.db.execute(sql`
      update tempo_episodio
         set causa = ${causa}, causa_texto = ${texto}, causa_por = ${colaboradorId}::uuid, causa_em = clock_timestamp(),
             atualizado_em = clock_timestamp()
       where id = ${episodioId}::uuid and tenant_id = ${tenantId}::uuid`);
    await this.auditoria.registrar({
      tenantId,
      atorId: colaboradorId,
      atorPerfil: categoria ?? '',
      tipo: 'delivery',
      acao: 'tempo_causa_anotada',
      unidadeId: String(ep.unidade_id),
      entidadeTipo: 'tempo_episodio',
      entidadeId: episodioId,
      detalhe: { tipo: ep.tipo, causa },
    });
    return { ok: true, causa, causaTexto: texto };
  }

  // ── a chamada à nuvem (servidor da loja) ───────────────────────────────────────────────────────────────────────────────

  /** Pela política de rede do servidor da loja (V121). Nunca rejeita: a falha vira o motivo (loja sem internet é esperado). */
  protected async naNuvem(
    metodo: 'GET' | 'POST',
    caminho: string,
    corpo?: unknown,
  ): Promise<{ j: any } | { motivo: string; status?: number; mensagem?: string }> {
    const nuvem = String(process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    if (!nuvem || !token) return { motivo: 'sem CLOUD_API/SYNC_TOKEN no servidor da loja' };
    try {
      const { resposta } = await chamarANuvem(`${nuvem}${caminho}`, {
        metodo,
        headers: { 'x-sync-token': token, ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}) },
        corpo: corpo !== undefined ? JSON.stringify(corpo) : undefined,
        prazoTotalMs: PRAZO_DA_NUVEM_MS,
        transporte: this.transporteDaNuvem,
      });
      if (!resposta.ok) {
        let mensagem: string | undefined;
        try {
          const j = await resposta.json();
          mensagem = typeof j?.message === 'string' ? j.message.slice(0, 300) : undefined;
        } catch {
          /* sem corpo */
        }
        return { motivo: `HTTP ${resposta.status}`, status: resposta.status, mensagem };
      }
      return { j: await resposta.json() };
    } catch (e: any) {
      return { motivo: e?.message ?? String(e) };
    }
  }
}

/** A loja da sessão: a conta sem loja (NIL, fail-closed) e o id que não é de loja recusam antes de qualquer leitura. */
export function conferirLojaDaSessao(unidadeAtual: string | null): void {
  if (unidadeAtual === NIL_UUID) throw new BadRequestException('Sua conta não tem loja: peça ao presidente para ligar você a uma loja.');
  if (unidadeAtual && !UUID.test(unidadeAtual)) throw new BadRequestException('Loja inválida.');
}

/** O corpo do "Está chovendo": `{ chovendo: true | false }` e nada mais (V15, V158). */
export function conferirCorpoDaChuva(dto: unknown): boolean {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Informe "chovendo" (true ou false).');
  for (const k of Object.keys(dto)) if (k !== 'chovendo') throw new BadRequestException(`Campo desconhecido: "${k}".`);
  return exigirBooleano((dto as any).chovendo, 'chovendo');
}

/**
 * O corpo do "Anotar a causa" antes de qualquer gravação ou envio à nuvem (V158): `{ causa, texto? }` e nada mais. A causa e o texto
 * se conferem pelo tipo do episódio (`conferirCausa`), na nuvem, que conhece o episódio; no servidor da loja o campo a mais seria
 * perdido no repasse — por isso a forma se confere aqui, nos dois lados.
 */
export function conferirCorpoDaCausa(dto: unknown): void {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Escolha o que aconteceu.');
  for (const k of Object.keys(dto)) if (k !== 'causa' && k !== 'texto') throw new BadRequestException(`Campo desconhecido: "${k}".`);
}

const textoCurto = (v: unknown): string | null => (typeof v === 'string' && v ? v.slice(0, 40) : null);

/** O aprendizado da loja para a faixa (a linha de `tempo_loja_aprendizado`; sem ela, nível 0 e a curva não pronta). */
export function aprendizadoDaLinha(ap: { nivel?: unknown; medidas?: unknown }): AprendizadoAgora {
  const medidas = Array.isArray(ap?.medidas) ? (ap.medidas as any[]) : [];
  const curva = medidas.find((m) => m && m.chave === 'curva');
  return {
    nivel: Number(ap?.nivel ?? 0) || 0,
    curvaPronta: medidaPronta(medidas, 'curva'),
    faltaCurva: curva && curva.pronta !== true && typeof curva.falta === 'string' ? curva.falta : null,
  };
}

/**
 * Os pedidos da última hora e o normal do horário — a MESMA chave do padrão que a regra usou na foto (`horarioDaUltimaHora` no
 * instante da foto, no fuso da loja), para a faixa do "pouco pedido" dizer os números que acenderam o sinal. Sem o padrão da
 * semana pronto (nível 4) ou sem o horário no padrão, nada.
 */
export function demandaDaFoto(foto: Pick<FotoAgora, 'instante' | 'ultimaHora'>, ap: { timezone?: unknown; medidas?: unknown; padrao?: unknown }): DemandaAgora | null {
  if (!medidaPronta(ap?.medidas, 'padrao') || !ap?.padrao || typeof ap.padrao !== 'object') return null;
  const chave = horarioDaUltimaHora(new Date(foto.instante), String(ap.timezone || 'America/Sao_Paulo'));
  const pd = (ap.padrao as Record<string, unknown>)[chave];
  if (!Array.isArray(pd) || pd.length < 3) return null;
  const de = Number(pd[0]);
  const ate = Number(pd[2]);
  if (!Number.isFinite(de) || !Number.isFinite(ate)) return null;
  return { ultimaHora: foto.ultimaHora, normalDe: Math.round(de), normalAte: Math.round(ate) };
}
