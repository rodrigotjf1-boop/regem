import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { dataNoFuso, somarDias } from '../../common/data';
import { asMarcas, asRepetidas, DIAS_DA_REPETIDA, type MarcaDaFoto } from '../../common/foto-repetida';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { ErroMcp } from '../../dms/integracao-dms';
import { GraphFotoService, type LigacaoDoGraph } from '../graph/graph-foto.service';
import { lerConfigGraph, MOTIVO_ARGUMENTO_RECUSADO } from '../graph/graph.regras';
import { PADRAO_DA_MIDIA_LOCAL } from '../midia/midia-reconcile.processor';
import { MidiaService } from '../midia/midia.service';
import { podeLer, TIPOS_DA_FOTO, type FranquiaDoMes, type TipoDaFoto } from './contas-das-fotos';
import { instante, lerAjuste, linhas, naVez, oErro, RelogioDaPeca, type Executor, type SituacaoDaLeitura } from './foto.comum';
import { lerFranquia } from './fotos.leitura';
import { franquiaDasCapacidades, lerConferencia, sabeConferir } from './leitura-da-foto';
import { asOutras, impressaoDoArquivo, valeParaATarefa } from './marcas-da-tarefa';

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
/** A foto que o servidor da loja só conseguiu mandar depois ainda é comparada. */
export const DIAS_PARA_COLHER = 3;
/** Depois disto esperando, ninguém mais lê a foto: o prato já é outro. */
export const HORAS_ESPERANDO = 48;
/** Quantas fotos de cada empresa por volta de um minuto. */
export const FOTOS_POR_VOLTA = 5;
/** Quanto uma leitura pode demorar, e até quando ela segura a vez da empresa se o servidor cair no meio. */
const PRAZO_MS = 45_000;
const VEZ_MS = 5 * MINUTO;
/** A espera depois de cada falha. Na quarta, a leitura desiste. */
const ESPERAS_MS = [5 * MINUTO, 30 * MINUTO, 2 * HORA];
export const TENTATIVAS = ESPERAS_MS.length + 1;
/** O que se sabe da leitura vale um dia; quando ela não estava lá, pergunta-se de novo em uma hora. */
const PERGUNTAR_DE_NOVO_MS = { pronta: 24 * HORA, sem_ligacao: HORA, nao_chegou: HORA } as const;
/** O tamanho que o DMS Graph aceita. O que a mídia guarda vai até 8 MB. */
const MAIOR_NA_LEITURA = 5 * 1024 * 1024;
const MAIOR_NA_MIDIA = 8 * 1024 * 1024;

/**
 * Por que a foto ainda não foi lida, em código: a tela diz com as palavras dela. `sem_foto`: ela saiu da tarefa ou do armazenamento. `acabando` e
 * `acabou`: as fotos do mês. `falhou`: a leitura não saiu em quatro tentativas.
 */
export type MotivoDaEspera = 'sem_ligacao' | 'nao_chegou' | 'desligada' | 'acabando' | 'acabou' | 'falhou' | 'sem_foto' | 'grande' | 'formato';

interface Pega {
  id: string;
  vez: string;
  certaId: string;
  tarefaDefId: string;
  tarefaId: string;
  foto: string;
  dia: string;
  em: number;
  tentativas: number;
  pontos: string[];
  marcas: MarcaDaFoto[];
}

/**
 * A LEITURA DE CADA FOTO (fase OL1): uma por foto e por versão da certa, pelo DMS Graph, com as fotos do mês conferidas ANTES de gastar. Os pontos
 * vão como dado, num campo próprio, e só entram os três valores combinados: nada do que a leitura escreva a mais é lido.
 *
 * Uma empresa lê uma foto por vez: a conta do mês é sempre a que a leitura de antes deixou, e duas voltas juntas não gastam duas.
 */
@Injectable()
export class LerFotosService {
  private readonly log = new Logger('PadraoPorFoto');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
    private readonly graph: GraphFotoService,
    private readonly midia: MidiaService,
  ) {}

  /** As fotos das tarefas com foto certa entram na fila, com a versão que valia quando a tarefa fechou. A que a pessoa já disse que é a mesma nem espera. */
  async colher(soDaEmpresa?: string): Promise<number> {
    const agora = this.relogio.agora();
    const novas = linhas(
      await this.db.execute(sql`
        insert into foto_conferida (tenant_id, unidade_id, foto_certa_id, tarefa_def_id, tarefa_instancia_id, foto, dia, tirada_em, arquivo, situacao, repetida_de, proxima_em, criado_em, updated_at)
        select distinct on (i.id, f.u) i.tenant_id, i.unidade_id, c.id, c.tarefa_def_id, i.id, f.u, i.data, i.concluido_em, m.arquivo, case when m.repetida is null then 'espera' else 'repetida' end, m.repetida::date,
               ${instante(agora)}, ${instante(agora)}, ${instante(agora)}
          from foto_certa c
          left join camera_foto_ajuste a on a.tenant_id = c.tenant_id
          join tarefa_instancia i on i.tenant_id = c.tenant_id and i.unidade_id = c.unidade_id and i.data >= ${somarDias(dataNoFuso(new Date(agora)), -DIAS_PARA_COLHER)}::date
                                 and i.estado in ('feita', 'parcial') and i.deleted_at is null and i.concluido_em >= c.vale_desde and (c.saiu_em is null or i.concluido_em < c.saiu_em)
                                 and jsonb_typeof(i.fotos) = 'array' and i.fotos <> '[]'::jsonb
          join tarefa_def d on d.id = i.tarefa_def_id and d.tenant_id = i.tenant_id and ${valeParaATarefa(sql`c`, sql`d`)}
          cross join lateral jsonb_array_elements_text(i.fotos) f(u)
          left join lateral (select x.v->>'arquivo' as arquivo, x.v->>'repetida' as repetida from jsonb_array_elements(case when jsonb_typeof(i.fotos_marcas) = 'array' then i.fotos_marcas else '[]'::jsonb end) x(v)
                              where x.v->>'foto' = f.u limit 1) m on true
         where coalesce(a.comparar_foto, true) and (f.u !~ ${PADRAO_DA_MIDIA_LOCAL} or f.u like '%/storage/v1/object/public/%')
           and not exists (select 1 from foto_conferida x where x.tarefa_instancia_id = i.id and x.foto = f.u) ${soDaEmpresa ? sql`and c.tenant_id = ${soDaEmpresa}::uuid` : sql``}
         order by i.id, f.u, c.tarefa_def_id = d.id desc, c.versao desc, c.id
        on conflict (tarefa_instancia_id, foto) do nothing returning id::text as id`),
    );
    return novas.length;
  }

  /** A que esperou demais não vai mais: fica "sem leitura", com o motivo da última espera. */
  async desistir(soDaEmpresa?: string): Promise<void> {
    const agora = this.relogio.agora();
    await this.db.execute(sql`
      update foto_conferida set situacao = 'sem_leitura', motivo = coalesce(motivo, 'falhou'), pega = null, pega_ate = null, updated_at = ${instante(agora)}
       where situacao = 'espera' and criado_em < ${instante(agora - HORAS_ESPERANDO * HORA)} and (pega_ate is null or pega_ate <= ${instante(agora)}) ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}`);
  }

  /** As empresas com foto na vez, e as que têm foto certa e ainda não sabem se a leitura está lá. */
  async asEmpresas(soDaEmpresa?: string): Promise<string[]> {
    const agora = this.relogio.agora();
    const so = (t: SQL): SQL => (soDaEmpresa ? sql`and ${t} = ${soDaEmpresa}::uuid` : sql``);
    return linhas(
      await this.db.execute(sql`
        select f.tenant_id::text as id from foto_conferida f where f.situacao = 'espera' and f.proxima_em <= ${instante(agora)} ${so(sql`f.tenant_id`)}
        union
        select c.tenant_id::text from foto_certa c left join camera_foto_ajuste a on a.tenant_id = c.tenant_id
         where c.saiu_em is null and c.compara ${so(sql`c.tenant_id`)}
           and (a.leitura is null or a.leitura_em < ${instante(agora)} - case when a.leitura = 'pronta' then interval '24 hours' else interval '1 hour' end)
        order by 1`),
    ).map((l) => String(l.id));
  }

  /** Uma volta numa empresa. Devolve quantas foram lidas. */
  async lerDaEmpresa(tenantId: string): Promise<number> {
    const lig = await this.graph.ligacaoParaFoto(tenantId);
    if (!lig) {
      await this.guardarSituacao(tenantId, 'sem_ligacao');
      await this.adiar(tenantId, 'sem_ligacao', HORA);
      return 0;
    }
    const ajuste = await lerAjuste(this.db, tenantId);
    let doGraph: FranquiaDoMes | null = null;
    const vence = ajuste.leitura && ajuste.leituraEm !== null ? ajuste.leituraEm + PERGUNTAR_DE_NOVO_MS[ajuste.leitura] : 0;
    if (ajuste.leitura !== 'pronta' || vence <= this.relogio.agora() || !(await lerFranquia(this.db, tenantId))) {
      const dito = await this.perguntar(tenantId, lig);
      if (!dito) {
        await this.adiar(tenantId, null, ESPERAS_MS[0]); // sem resposta: ninguém gastou tentativa
        return 0;
      }
      await this.guardarSituacao(tenantId, dito.situacao);
      if (dito.situacao !== 'pronta') {
        await this.adiar(tenantId, dito.situacao, HORA);
        return 0;
      }
      doGraph = dito.franquia;
      if (!doGraph && !(await lerFranquia(this.db, tenantId))) {
        await this.adiar(tenantId, null, HORA); // sem saber quantas restam no mês, nenhuma se gasta
        return 0;
      }
    }
    if (!ajuste.compararFoto) {
      await this.adiar(tenantId, 'desligada', HORA);
      return 0;
    }
    let lidas = 0;
    for (let n = 0; n < FOTOS_POR_VOLTA; n++) {
      const pega = await this.pegar(tenantId, doGraph);
      if (!pega) break;
      const fim = await this.lerUma(tenantId, lig, pega);
      if (fim === 'lida') lidas++;
      if (fim === 'parar') break;
    }
    return lidas;
  }

  /** O DMS Graph que está no ar sabe conferir pontos? Só lê, e não gasta foto. Nulo: não respondeu. */
  private async perguntar(tenantId: string, lig: LigacaoDoGraph): Promise<{ situacao: SituacaoDaLeitura; franquia: FranquiaDoMes | null } | null> {
    try {
      const dito = await this.graph.cliente(lerConfigGraph(), lig.segredo, 8_000).chamar('capacidades', {}, { leitura: true });
      return { situacao: sabeConferir(dito) ? 'pronta' : 'nao_chegou', franquia: franquiaDasCapacidades(dito) };
    } catch (e) {
      if (e instanceof ErroMcp && e.tipo === 'ligacao') {
        await this.graph.marcarDesligadaPeloGraph(tenantId, lig.id).catch(() => undefined);
        return { situacao: 'sem_ligacao', franquia: null };
      }
      this.log.warn(`a leitura das fotos não respondeu se sabe conferir (${oErro(e)}); pergunto de novo na próxima volta`);
      return null;
    }
  }

  /** A situação é da rotina, e não muda a versão dos ajustes: ninguém perde o que está mudando na tela por causa dela. */
  private async guardarSituacao(tenantId: string, situacao: SituacaoDaLeitura): Promise<void> {
    const agora = instante(this.relogio.agora());
    await this.db.execute(sql`
      insert into camera_foto_ajuste (tenant_id, leitura, leitura_em, versao) values (${tenantId}::uuid, ${situacao}, ${agora}, 0)
      on conflict (tenant_id) do update set leitura = excluded.leitura, leitura_em = excluded.leitura_em`);
  }

  /** As que esperam ficam para depois, com o motivo. Não é falha delas: nenhuma tentativa se gasta. */
  private async adiar(tenantId: string, motivo: MotivoDaEspera | null, por: number, ex: Executor = this.db, tipos: readonly TipoDaFoto[] = TIPOS_DA_FOTO): Promise<void> {
    const agora = this.relogio.agora();
    await ex.execute(sql`
      update foto_conferida f set motivo = coalesce(${motivo}::text, f.motivo), proxima_em = ${instante(agora + por)}, updated_at = ${instante(agora)}
        from foto_certa c
       where c.id = f.foto_certa_id and f.tenant_id = ${tenantId}::uuid and f.situacao = 'espera' and f.proxima_em <= ${instante(agora)} and (f.pega_ate is null or f.pega_ate <= ${instante(agora)})
         and c.tipo in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)})`);
  }

  /**
   * A próxima foto desta empresa, com a conta do mês feita na mesma vez: ninguém mais lê enquanto esta não acaba. A tentativa se conta aqui, e o
   * servidor que cai no meio não ganha uma de graça.
   */
  private async pegar(tenantId: string, doGraph: FranquiaDoMes | null): Promise<Pega | null> {
    return naVez(this.db, 'foto', tenantId, async (tx) => {
      const agora = this.relogio.agora();
      const [lendo] = linhas(await tx.execute(sql`select 1 from foto_conferida where tenant_id = ${tenantId}::uuid and situacao = 'espera' and pega_ate > ${instante(agora)} limit 1`));
      if (lendo) return null;
      const guardada = await lerFranquia(tx, tenantId);
      const franquia = !guardada || (doGraph && (doGraph.mes > guardada.mes || (doGraph.mes === guardada.mes && doGraph.usados > guardada.usados))) ? doGraph : guardada;
      if (!franquia) return null;
      const { quandoAcabando } = await lerAjuste(tx, tenantId);
      const hoje = dataNoFuso(new Date(agora));
      const pode = TIPOS_DA_FOTO.map((t) => ({ t, r: podeLer(t, franquia, hoje, quandoAcabando) }));
      const agoraNao = pode.filter((x) => x.r !== 'pode');
      if (agoraNao.length) await this.adiar(tenantId, agoraNao.length === pode.length ? 'acabou' : 'acabando', 6 * HORA, tx, agoraNao.map((x) => x.t));
      if (agoraNao.length === pode.length) return null;
      const vez = randomUUID();
      const [l] = linhas(
        await tx.execute(sql`
          with proxima as (
            select f.id, c.pontos from foto_conferida f join foto_certa c on c.id = f.foto_certa_id and c.tenant_id = f.tenant_id
             where f.tenant_id = ${tenantId}::uuid and f.situacao = 'espera' and f.proxima_em <= ${instante(agora)}
             order by c.tipo in ('prato', 'vitrine') desc, f.tirada_em, f.id limit 1 for update of f skip locked)
          update foto_conferida f set pega = ${vez}::uuid, pega_ate = ${instante(agora + VEZ_MS)}, tentativas = f.tentativas + 1, updated_at = ${instante(agora)}
            from proxima p where f.id = p.id
          returning f.id::text as id, f.foto_certa_id::text as "certaId", f.tarefa_def_id::text as "tarefaDefId", f.tarefa_instancia_id::text as "tarefaId", f.foto, f.dia::text as dia,
                    (extract(epoch from f.tirada_em) * 1000)::bigint as em, f.tentativas, p.pontos,
                    (select i.fotos_marcas from tarefa_instancia i where i.id = f.tarefa_instancia_id and i.fotos @> to_jsonb(f.foto) and i.deleted_at is null) as marcas,
                    exists (select 1 from tarefa_instancia i where i.id = f.tarefa_instancia_id and i.fotos @> to_jsonb(f.foto) and i.deleted_at is null) as "naTarefa"`),
      );
      if (!l) return null;
      const pega: Pega = {
        id: l.id, vez, certaId: l.certaId, tarefaDefId: l.tarefaDefId, tarefaId: l.tarefaId, foto: l.foto, dia: l.dia, em: Number(l.em), tentativas: Number(l.tentativas),
        pontos: (l.pontos as unknown[]).map(String), marcas: asMarcas(l.marcas, [l.foto]),
      };
      if (l.naTarefa !== true) pega.foto = ''; // alguém trocou a foto: não há mais o que ler
      return pega;
    });
  }

  private async lerUma(tenantId: string, lig: LigacaoDoGraph, p: Pega): Promise<'lida' | 'segue' | 'parar'> {
    try {
      if (!p.foto) return await this.semLeitura(tenantId, p, 'sem_foto');
      const arquivo = await this.midia.abrirDaEmpresa(tenantId, p.foto, MAIOR_NA_MIDIA);
      if (!arquivo) return await this.semLeitura(tenantId, p, 'sem_foto');
      const marca = impressaoDoArquivo(arquivo.buffer);
      const repetida = await this.repetidaDe(tenantId, p, marca);
      if (repetida) {
        await this.fechar(tenantId, p, sql`situacao = 'repetida', repetida_de = ${repetida}::date, arquivo = ${marca}, motivo = null`);
        return 'segue';
      }
      if (arquivo.buffer.length > MAIOR_NA_LEITURA) return await this.semLeitura(tenantId, p, 'grande');
      let motivo = '';
      const lida = await this.graph.analisar(tenantId, lig, { buffer: arquivo.buffer, mime: arquivo.mime, mensagemId: `${marca}:${p.certaId}` }, PRAZO_MS, (d) => lerConferencia(d, p.pontos.length), {
        prefixoDaChave: 'regem-padrao-por-foto', aoFalhar: (m) => (motivo = m), extras: { conferir: { pontos: p.pontos } },
      });
      if (lida) {
        await this.fechar(
          tenantId, p, sql`situacao = 'lida', respostas = ${JSON.stringify(lida.respostas)}::jsonb, tem_gente = ${lida.temGente}, arquivo = ${marca}, motivo = null, lida_em = ${instante(this.relogio.agora())}`,
        );
        return 'lida';
      }
      return await this.naoLeu(tenantId, p, motivo);
    } catch (e) {
      this.log.warn(`uma foto ficou para depois (${oErro(e)})`);
      return this.falhou(tenantId, p);
    }
  }

  private async naoLeu(tenantId: string, p: Pega, motivo: string): Promise<'segue' | 'parar'> {
    if (motivo === 'tipo-nao-aceito') return this.semLeitura(tenantId, p, 'formato');
    if (motivo === MOTIVO_ARGUMENTO_RECUSADO) {
      await this.guardarSituacao(tenantId, 'nao_chegou');
      return this.devolver(tenantId, p, 'nao_chegou', HORA);
    }
    if (motivo === 'ligacao-desfeita' || motivo === 'desligado') {
      await this.guardarSituacao(tenantId, 'sem_ligacao');
      return this.devolver(tenantId, p, 'sem_ligacao', HORA);
    }
    if (motivo === 'franquia-esgotada') return this.devolver(tenantId, p, 'acabou', 6 * HORA);
    return this.falhou(tenantId, p);
  }

  /** O dia da outra: o mesmo arquivo, ou a mesma imagem, numa tarefa igual de até 30 dias antes. É o que a tela de antes, que não manda a impressão, deixa passar. */
  private async repetidaDe(tenantId: string, p: Pega, arquivo: string): Promise<string | null> {
    const minha: MarcaDaFoto = { foto: p.foto, arquivo, imagem: p.marcas[0]?.imagem ?? null };
    const antes = (await asOutras(this.db, { tenantId, certaId: p.certaId, tarefaId: p.tarefaId, dia: p.dia })).filter((o) => o.em < p.em);
    const lidas = linhas(
      await this.db.execute(sql`
        select dia::text as dia from foto_conferida
         where tenant_id = ${tenantId}::uuid and tarefa_def_id = ${p.tarefaDefId}::uuid and arquivo = ${arquivo} and tarefa_instancia_id <> ${p.tarefaId}::uuid and tirada_em < ${instante(p.em)}
           and dia >= ${p.dia}::date - ${DIAS_DA_REPETIDA}::int order by dia desc limit 1`),
    );
    return [...asRepetidas([minha], antes).values(), ...lidas.map((l) => String(l.dia))].sort().pop() ?? null;
  }

  /** Só quem está com a vez fecha a foto: a volta que passou do prazo não grava por cima. */
  private async fechar(tenantId: string, p: Pega, como: SQL): Promise<void> {
    await this.db.execute(sql`
      update foto_conferida set ${como}, pega = null, pega_ate = null, updated_at = ${instante(this.relogio.agora())}
       where id = ${p.id}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'espera' and pega = ${p.vez}::uuid`);
  }
  private async semLeitura(tenantId: string, p: Pega, motivo: MotivoDaEspera): Promise<'segue'> {
    await this.fechar(tenantId, p, sql`situacao = 'sem_leitura', motivo = ${motivo}`);
    return 'segue';
  }
  /** Não foi culpa da foto: ela e as outras esperam, e a tentativa volta. */
  private async devolver(tenantId: string, p: Pega, motivo: MotivoDaEspera, por: number): Promise<'parar'> {
    await this.fechar(tenantId, p, sql`motivo = ${motivo}, tentativas = greatest(tentativas - 1, 0), proxima_em = ${instante(this.relogio.agora() + por)}`);
    await this.adiar(tenantId, motivo, por);
    return 'parar';
  }
  private async falhou(tenantId: string, p: Pega): Promise<'parar'> {
    if (p.tentativas >= TENTATIVAS) await this.semLeitura(tenantId, p, 'falhou');
    else await this.fechar(tenantId, p, sql`motivo = 'falhou', proxima_em = ${instante(this.relogio.agora() + ESPERAS_MS[p.tentativas - 1])}`);
    return 'parar';
  }
}
