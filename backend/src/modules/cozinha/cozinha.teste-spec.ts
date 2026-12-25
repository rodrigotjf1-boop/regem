// SÓ PARA SPECS — a cozinha de verdade num Postgres de teste: empresas novas a cada teste, as pessoas delas e o relógio parado onde o teste
// quer. Quem age é sempre o CONTROLADOR, com o corpo que a tela manda: a porta (campo a campo) entra em toda prova. O pool tem só duas
// conexões: quem abrisse uma transação e pedisse outra por fora travaria aqui (V136).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { HttpException, StreamableFile } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import * as schema from '../../db/schema';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { EstoqueService } from '../estoque/estoque.service';
import { EtiquetaValidadeService } from '../etiqueta-validade/etiqueta-validade.service';
import { AlertaKdsService } from '../kds/alerta-kds.service';
import { ModuloService } from '../modulo/modulo.service';
import { CozinhaAjustesService } from './cozinha-ajustes.service';
import { CozinhaAparelhoController, CozinhaKdsController } from './cozinha-kds.controller';
import { CozinhaLeituraService } from './cozinha-leitura.service';
import { CozinhaMedidasService } from './cozinha-medidas.service';
import { CozinhaPedidosService } from './cozinha-pedidos.service';
import { CozinhaVisorService } from './cozinha-visor.service';
import { EVENTO_DA_MEDIDA, type MedidaAnotada } from './cozinha.comum';
import { CozinhaController } from './cozinha.controller';
import type { TipoDeEquipamento } from './cozinha-contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const TABELAS_DA_COZINHA = ['cozinha_decisao', 'cozinha_medida', 'cozinha_oleo', 'cozinha_esfriamento', 'cozinha_amostra', 'cozinha_rotina', 'cozinha_config', 'aparelho'] as const;

/** O que a recusa disse: `{ status, code, message, details }`. Se não recusou, o teste para aqui. */
export async function recusa(pedido: Promise<unknown>): Promise<{ status: number; code: string; message: string; details?: any }> {
  let respondeu: unknown;
  try {
    respondeu = await pedido;
  } catch (e) {
    if (e instanceof HttpException) return { status: e.getStatus(), ...(e.getResponse() as any) };
    throw e;
  }
  throw new Error(`era para recusar, e respondeu ${JSON.stringify(respondeu)?.slice(0, 200)}`);
}

export async function abrirACozinha(url: string) {
  const pool = new Pool({ connectionString: url, max: 2 });
  // O banco do CI é montado como o de uma loja: a batida do servidor, que a nuvem consulta antes de imprimir, não existe nele.
  await pool
    .query(
      `create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(), ativacao_id uuid, tenant_id uuid, unidade_id uuid,
         versao text, estado text, ultimo_sync timestamptz, disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
         recebido_em timestamptz not null default now())`,
    )
    .catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e; // outra spec criou no mesmo instante
    });
  let consultas = 0;
  let caida: string | null = null;
  const dialeto = new PgDialect();
  const cru: any = drizzle(pool, { schema });
  const db = new Proxy(cru, {
    get(alvo: any, nome) {
      if (nome !== 'execute') return alvo[nome];
      return (...a: any[]) => {
        consultas++;
        if (caida && dialeto.sqlToQuery(a[0].getSQL()).sql.includes(caida))
          return Promise.reject(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }));
        return alvo.execute(...a);
      };
    },
  });

  /** O que foi para a trilha, na ordem. `naTransacao` = entrou junto com a mudança. */
  const trilha: any[] = [];
  const auditoria: any = {
    registrar: async (e: any) => void trilha.push(e),
    registrarNaTransacao: async (_tx: any, e: any) => void trilha.push({ ...e, naTransacao: true }),
  };
  const eventos = new EventEmitter2();
  const avisos: MedidaAnotada[] = [];
  eventos.on(EVENTO_DA_MEDIDA, (m: MedidaAnotada) => avisos.push(m));

  /** A foto que "subiu": o endereço que o envio de mídia devolve. */
  const enderecoDaFoto = (tenantId: string) => `https://arquivos.exemplo/midia/${tenantId}/${randomUUID()}.jpg`;
  const midia: any = { upload: async (tenantId: string) => ({ url: enderecoDaFoto(tenantId), mime: 'image/jpeg' }) };
  const estoque = new EstoqueService(db, auditoria);
  const etiquetas = new EtiquetaValidadeService(db, auditoria, eventos, new DesperdicioService(db));
  const leitura = new CozinhaLeituraService(db);
  const ajustes = new CozinhaAjustesService(db, auditoria, eventos);
  const medidas = new CozinhaMedidasService(db, auditoria, estoque, etiquetas, eventos);

  const q = async (texto: string, params: unknown[] = []): Promise<any[]> => (await pool.query(texto, params)).rows;
  const id = async (texto: string, params: unknown[] = []): Promise<string> => (await q(texto, params))[0].id;

  const relogio = jest.spyOn(Date, 'now');
  /** Que horas são, no relógio de Brasília: "2027-01-19 10:40". */
  const agora = (quando: string): number => {
    const ms = Date.parse(`${quando.replace(' ', 'T')}:00-03:00`);
    relogio.mockReturnValue(ms);
    return ms;
  };

  /** As rotas, chamadas por uma pessoa. O que a porta recusa na hora volta como promessa recusada, igual ao resto. */
  const portasDe = (u: AuthUser, loja: string | null, visor: any = new CozinhaVisorService(db, midia)) => {
    const ctl = new CozinhaController(leitura, medidas, ajustes, visor);
    const comId = (corpo: any) => ({ id: randomUUID(), ...corpo });
    return {
      u,
      loja,
      aba: async (consulta: any = {}) => ctl.aba(u, loja, consulta),
      lojas: async (consulta: any = {}) => (await ctl.lojas(u, consulta)).lojas,
      turno: async (consulta: any = {}): Promise<any> => ctl.turno(u, loja, consulta),
      gaveta: async (equipamento: string) => ctl.equipamento(u, loja, equipamento),
      planilha: async (consulta: any = {}) => ctl.planilha(u, loja, consulta),
      pdf: async (consulta: any = {}): Promise<StreamableFile> => ctl.planilhaEmPdf(u, loja, consulta),
      anotar: async (corpo: any) => ctl.anotar(u, loja, comId(corpo)),
      corrigir: async (medida: string, corpo: any) => ctl.corrigir(u, loja, medida, comId(corpo)),
      decidir: async (corpo: any) => ctl.decidir(u, loja, comId(corpo)),
      esfriar: async (corpo: any) => ctl.esfriar(u, loja, comId(corpo)),
      cancelarEsfriamento: async (qual: string, corpo: any = {}) => ctl.cancelarEsfriamento(u, loja, qual, corpo),
      oleo: async (corpo: any) => ctl.anotarOleo(u, loja, comId(corpo)),
      amostra: async (corpo: any) => ctl.anotarAmostra(u, loja, comId(corpo)),
      descartarAmostra: async (qual: string, corpo: any = {}) => ctl.descartarAmostra(u, loja, qual, corpo),
      etiquetas: async (qual: string, corpo: any = {}) => ctl.etiquetasDaAmostra(u, loja, qual, corpo),
      foto: async (arquivo: any, corpo: any = {}) => ctl.lerOVisor(u, loja, corpo, arquivo),
      ajustes: async (consulta: any = {}) => ctl.lerAjustes(u, loja, consulta),
      procurar: async (consulta: any) => ctl.procurar(u, loja, consulta),
      mudarAjustes: async (corpo: any) => ctl.mudarAjustes(u, loja, corpo),
      incluir: async (corpo: any) => ctl.incluirEquipamento(u, loja, comId(corpo)),
      mudarEquipamento: async (qual: string, corpo: any) => ctl.mudarEquipamento(u, loja, qual, corpo),
    };
  };
  type Portas = ReturnType<typeof portasDe>;

  const empresas: string[] = [];
  async function empresa(lojas: { nome: string; uf?: string | null; fuso?: string }[]) {
    const t = await id(`insert into empresa (nome) values ('Rede de teste da cozinha') returning id`);
    empresas.push(t);
    const ids: string[] = [];
    for (const l of lojas) {
      const loja = await id(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, $3) returning id`, [t, l.nome, l.fuso ?? 'America/Sao_Paulo']);
      if (l.uf) await q(`insert into fiscal_config (tenant_id, unidade_id, uf) values ($1, $2, $3)`, [t, loja, l.uf]);
      ids.push(loja);
    }
    /** Uma pessoa da empresa. `loja` nula = a empresa inteira (o presidente). `olhando` = a loja do seletor do alto. */
    const pessoa = async (nome: string, categoria: string, loja: string | null, olhando: string | null = loja): Promise<Portas> => {
      const colaboradorId = await id(`insert into colaborador (tenant_id, unidade_id, nome, status) values ($1, $2, $3, 'ativo') returning id`, [t, loja, nome]);
      return portasDe({ tenantId: t, colaboradorId, categoria, nome, unidadeId: loja, permissoes: { checklist: true } } as unknown as AuthUser, olhando);
    };
    return { t, lojas: ids, pessoa };
  }

  /** Uma loja no Rio, a gerente e alguém da equipe. */
  async function lojaNoRio(uf: string | null = 'RJ') {
    const e = await empresa([{ nome: 'Loja Centro', uf }]);
    const [loja] = e.lojas;
    return { ...e, loja, marina: await e.pessoa('Marina Lopes', 'gerente', loja), rafael: await e.pessoa('Rafael Souza', 'execucao', loja) };
  }

  /** Cadastra um equipamento e devolve o id dele. */
  const equipar = async (p: Portas, nome: string, tipo: TipoDeEquipamento, mais: any = {}): Promise<string> => {
    const novo = randomUUID();
    await p.incluir({ id: novo, nome, tipo, ...mais });
    return novo;
  };
  const mudar = async (p: Portas, mudancas: any) => p.mudarAjustes({ versao: (await p.ajustes(mudancas.lojaId ? { lojaId: mudancas.lojaId } : {})).ajustes.versao, ...mudancas });
  const ligar = (p: Portas, mais: any = {}) => mudar(p, { ligada: true, ...mais });

  /**
   * As telas do KDS, com o serviço que abre e encerra os avisos ligado aos eventos pelos decoradores dele (como o Nest liga). `tocou` = o
   * que chegou às telas, na ordem, com o bipe ou sem ele; `saiu` = o que saiu delas, com o nome de quem respondeu.
   */
  const comOKds = () => {
    const avisosDoKds = new AlertaKdsService(db, eventos);
    const pedidos: any = new CozinhaPedidosService(db, avisosDoKds, new ModuloService(db, auditoria));
    const andando: Promise<unknown>[] = [];
    for (const nome of Object.getOwnPropertyNames(CozinhaPedidosService.prototype))
      for (const { event } of Reflect.getMetadata('EVENT_LISTENER_METADATA', pedidos[nome]) ?? []) eventos.on(event, (dado) => andando.push(pedidos[nome](dado)));
    const tocou: string[] = [];
    const saiu: { id: string; por: string | null }[] = [];
    eventos.on('kds.alerta.mostrar', (a: any) => tocou.push(`${a.som === false ? '' : '🔔 '}${a.titulo}`));
    eventos.on('kds.alerta.ciente', (a: any) => saiu.push({ id: a.id, por: a.por }));
    const ctl = new CozinhaKdsController(leitura, medidas);
    const doAparelho = new CozinhaAparelhoController(leitura, medidas);
    const comId = (corpo: any) => ({ id: randomUUID(), ...corpo });
    return {
      avisos: avisosDoKds,
      pedidos,
      /** O que os eventos puseram para andar e ainda não foi esperado (`quieto`). */
      andando,
      tocou,
      saiu,
      /** O que o evento da medida abriu ou encerrou já está gravado. */
      quieto: async () => {
        while (andando.length) await andando.shift();
      },
      /** A volta de cada minuto, só desta empresa. */
      girar: (t: string): Promise<void> => pedidos.girar(t),
      /** O que a tela recarregada mostra, na ordem do rodapé: os títulos. `inteiro` = os avisos como a tela recebe. */
      inteiro: async (t: string, loja: string) => (await avisosDoKds.pendentes(t, loja, { tipos: ['medida'] })).reverse(),
      nasTelas: async (t: string, loja: string): Promise<string[]> => (await avisosDoKds.pendentes(t, loja, { tipos: ['medida'] })).map((a) => a.titulo).sort(),
      /** A tela do KDS com uma pessoa que entrou nela. */
      daPessoa: (p: Portas) => ({
        lojas: async (consulta: any = {}) => (await ctl.lojas(p.u, consulta)).lojas,
        painel: async (alvo: string, qual: string): Promise<any> => ctl.painel(p.u, p.loja, alvo, qual, {}),
        anotar: async (corpo: any) => ctl.anotar(p.u, p.loja, comId(corpo)),
        decidir: async (corpo: any) => ctl.decidir(p.u, p.loja, comId(corpo)),
      }),
      /** A tela que entra só com o código do aparelho: a loja é a dele, e não há pessoa. */
      doAparelho: (t: string, loja: string | null) => {
        const kds = { tenantId: t, unidadeId: loja, equipamentoId: randomUUID(), nome: 'KDS da cozinha' };
        return {
          lojas: async (consulta: any = {}) => (await doAparelho.lojas(kds, consulta)).lojas,
          painel: async (alvo: string, qual: string): Promise<any> => doAparelho.painel(kds, alvo, qual, {}),
          anotar: async (corpo: any) => doAparelho.anotar(kds, comId(corpo)),
          decidir: async (corpo: any) => doAparelho.decidir(kds, comId(corpo)),
        };
      },
    };
  };
  /** Deste ponto em diante o processo é o servidor desta loja (`null` = a nuvem). */
  const noServidorDa = (loja: string | null): void => {
    delete process.env.EDGE_MODE;
    delete process.env.EDGE_UNIDADE_ID;
    if (loja) Object.assign(process.env, { EDGE_MODE: 'true', EDGE_UNIDADE_ID: loja });
  };
  /** O servidor da loja deu sinal à nuvem há tantos minutos. */
  const servidorDeuSinal = async (t: string, loja: string | null, minutosAtras = 0): Promise<void> => {
    await q(`delete from edge_status where tenant_id = $1 and unidade_id is not distinct from $2`, [t, loja]);
    await q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em) values ($1, $2, $3, now() - make_interval(mins => $4))`, [randomUUID(), t, loja, minutosAtras]);
  };

  /** Quantas linhas cada tabela da cozinha tem nesta empresa. */
  const quantas = async (t: string): Promise<Record<string, number>> => {
    const achadas: Record<string, number> = {};
    for (const tabela of TABELAS_DA_COZINHA) achadas[tabela] = (await q(`select count(*)::int as n from ${tabela} where tenant_id = $1`, [t]))[0].n;
    return achadas;
  };

  return {
    pool,
    db,
    q,
    id,
    agora,
    trilha,
    avisos,
    eventos,
    auditoria,
    midia,
    enderecoDaFoto,
    leitura,
    ajustes,
    medidas,
    portasDe,
    empresa,
    lojaNoRio,
    equipar,
    mudar,
    ligar,
    comOKds,
    noServidorDa,
    servidorDeuSinal,
    quantas,
    /** Quantas consultas o pedido fez. */
    contar: async (pedido: () => Promise<unknown>): Promise<number> => {
      consultas = 0;
      await pedido();
      return consultas;
    },
    /** Enquanto o pedido corre, a consulta que toca nesta tabela cai (as de dentro de uma transação, não). */
    semLer: async <T>(tabela: string, pedido: () => Promise<T>): Promise<T> => {
      caida = tabela;
      try {
        return await pedido();
      } finally {
        caida = null;
      }
    },
    fechar: async () => {
      relogio.mockRestore();
      noServidorDa(null);
      const filhas = [...TABELAS_DA_COZINHA, 'alerta_kds', 'modulo_ativacao', 'edge_status', 'edge_heartbeat', 'escala_alocacao', 'turno', 'etiqueta', 'funcao', 'setor', 'impressao_job', 'equipamento', 'movimento_lote', 'movimento_estoque', 'comanda_item', 'comanda', 'item_estoque', 'produto', 'horario_especial', 'cardapio_config', 'fiscal_config', 'colaborador', 'unidade'];
      for (const t of empresas) {
        for (const tabela of filhas) await q(`delete from ${tabela} where tenant_id = $1`, [t]).catch(() => {});
        await q(`delete from empresa where id = $1`, [t]).catch(() => {});
      }
      await pool.end();
    },
  };
}

export type CozinhaDeTeste = Awaited<ReturnType<typeof abrirACozinha>>;
