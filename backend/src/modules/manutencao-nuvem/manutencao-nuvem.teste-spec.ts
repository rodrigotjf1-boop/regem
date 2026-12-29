// SÓ PARA SPECS — a parte da manutenção que é só da nuvem num Postgres de teste, em cima do apoio da M1 (que é o da cozinha) e da bancada do
// envio das compras. Toda chamada passa pela ROTA (`pelaRota`), com a loja do seletor e o corpo pela porta, como na API. O relógio é parado
// onde o teste quer, e nenhuma mensagem sai daqui: o que sairia fica em `correio.saidas`.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNaCorridaDeCatalogo, TRAVA_DA_EMPRESA } from '../../common/corrida-de-catalogo';
import { pelaRota, type PedidoDeTeste } from '../../common/pela-rota.teste-spec';
import { ComprasPinService } from '../compras-prontas/compras-pin.service';
import { abrirABancada } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { montarOsServicos, RedeDeMentira } from '../compras-prontas/envio/envio.bancada.teste-spec';
import { ManutencaoAgendaService } from '../manutencao/manutencao-agenda.service';
import { ManutencaoAparelhosService } from '../manutencao/manutencao-aparelhos.service';
import { ManutencaoEtiquetaService } from '../manutencao/manutencao-etiqueta.service';
import { ManutencaoLeituraService } from '../manutencao/manutencao-leitura.service';
import { abrirAManutencao } from '../manutencao/manutencao.teste-spec';
import { MidiaService } from '../midia/midia.service';
import { PedidoManutencaoService } from '../pedido-manutencao/pedido-manutencao.service';
import { AjustesDaNuvemService } from './ajustes/ajustes-da-nuvem.service';
import { ConsertosService } from './consertos/consertos.service';
import { CasosService } from './luz/casos.service';
import { QuedaRotina } from './luz/queda.rotina';
import { ManutencaoNuvemController } from './manutencao-nuvem.controller';
import { ManutencaoPeloMisterService } from './mister/manutencao-pelo-mister.service';
import { OrcamentoPeloMisterService } from './mister/orcamento-pelo-mister.service';
import { OrcamentosEnvioService } from './orcamentos/orcamentos-envio.service';
import { OrcamentosService } from './orcamentos/orcamentos.service';
import { PedeService } from './pede/pede.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export { recusa } from '../cozinha/cozinha.teste-spec';

/** As sete, na ordem em que a limpeza as esvazia. */
export const TABELAS_DA_NUVEM = [
  'caso_de_luz_passo', 'caso_de_luz', 'queda_de_luz', 'manutencao_orcamento_empresa', 'manutencao_orcamento', 'aparelho_anotacao', 'manutencao_ajuste',
] as const;
export const lerMigration = (arquivo: string): string => readFileSync(join(__dirname, '../../../../database/migrations', arquivo), 'utf8');
export const MIGRATION_641 = lerMigration('641_manutencao_orcamento_e_luz.sql');
/** Os incidentes do servidor da loja, que também são só da nuvem: é onde o caso novo procura quando a luz caiu. */
const MIGRATION_DO_VIGIA = lerMigration('414_vigia_incidente.sql');

/**
 * As migrations que faltarem, numa transação só. No banco que todas as provas dividem, quem desiste da espera é a migration, e bem antes de 1 segundo:
 * acima disso o Postgres procura o impasse e derruba a prova vizinha, que não repete (ERR-2083).
 */
export async function aplicarMigrations(pool: Pool, quais: (c: PoolClient) => Promise<string[]>): Promise<void> {
  const esperaCurta = `set local lock_timeout = '300ms'`;
  await repetirNaCorridaDeCatalogo(
    async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(TRAVA_DA_EMPRESA);
        await c.query(esperaCurta);
        for (const texto of await quais(c)) await c.query(texto.replace(/^set local lock_timeout = '\d+s'/m, esperaCurta));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    },
    15,
    100,
  );
}

/** O PIN de aprovação e a frase secreta de quem o criou nestas provas. */
export const PIN = '482913';
const FRASE = 'girassol na varanda';

/** Nenhum número em reais, nem porcentagem, em nada do que veio: é o que recebe quem não vê valores ("quem vê os valores em R$" pode). */
export const semDinheiro = (veio: unknown): void => {
  const texto = JSON.stringify(veio);
  expect(texto).not.toMatch(/R\$\s*-?\d|\d\s?%|[Cc]entavos|"pct"/);
};

/** "2027-01-26 21:32", no relógio de Brasília. */
export const ms = (quando: string): number => Date.parse(`${quando.replace(' ', 'T')}:00-03:00`);

export async function abrirANuvem(url: string) {
  // As migrations das compras (o rascunho numerado, o envio e o PIN de aprovação) e a chave delas ligada; e, por cima, a desta parte.
  const banca = await abrirABancada('manutencao-nuvem', { envio: true });
  process.env.RESEND_API_KEY = 're_de_mentira';
  await aplicarMigrations(banca.pool, async (c) => {
    const { rows } = await c.query(`select to_regclass('manutencao_foto_da_conversa') is not null as existe, to_regclass('vigia_incidente') is not null as vigia`);
    return [...(rows[0].vigia ? [] : [MIGRATION_DO_VIGIA]), ...(rows[0].existe ? [] : [MIGRATION_641])];
  });
  const m = await abrirAManutencao(url);
  // O serviço que deixa laudo olha os papéis de Vencimentos, que também são só da nuvem.
  await m.comOsPapeis();

  // A rede de mentira: os serviços do envio são os de verdade, e só o e-mail e o WhatsApp não saem.
  const correio = new RedeDeMentira();
  const registros: string[] = [];
  const espioes = [
    jest.spyOn(global, 'fetch').mockImplementation(correio.fetch as any),
    ...(['log', 'warn', 'error'] as const).map((nivel) => jest.spyOn(Logger.prototype, nivel).mockImplementation((t: unknown) => void registros.push(String(t)))),
  ];
  const compras = montarOsServicos(m.db, correio);
  const consertos = new ConsertosService(m.db, m.auditoria);
  const orcamentos = new OrcamentosService(m.db, m.auditoria);
  const envio = new OrcamentosEnvioService(m.db, compras.entrega, compras.desfecho, new ComprasPinService(m.db, m.auditoria), m.auditoria);
  const casos = new CasosService(m.db, m.auditoria);
  const pede = new PedeService(m.db);
  const ajustes = new AjustesDaNuvemService(m.db, m.auditoria);
  /** O que a conversa com o Mister acha na hora, por estar em módulos que não sabem deste (`moduleRef.get(…, { strict: false })`). */
  const deFora = new Map<unknown, unknown>([
    [ManutencaoLeituraService, new ManutencaoLeituraService(m.db, m.prazos)],
    [ManutencaoAgendaService, new ManutencaoAgendaService(m.db, m.auditoria, m.prazos)],
    [ManutencaoAparelhosService, new ManutencaoAparelhosService(m.db, m.auditoria, m.eventos, m.prazos)],
    [ManutencaoEtiquetaService, new ManutencaoEtiquetaService(m.db, m.midia)],
    [PedidoManutencaoService, new PedidoManutencaoService(m.db, m.eventos, m.auditoria)],
    [MidiaService, m.midia],
  ]);
  const moduleRef: any = {
    get: (peca: { name: string }) => {
      if (!deFora.has(peca)) throw new Error(`a prova não montou ${peca.name}`);
      return deFora.get(peca);
    },
  };
  const peloMister = new ManutencaoPeloMisterService(pede, consertos, orcamentos, casos, moduleRef, m.db);
  const orcamentoPeloMister = new OrcamentoPeloMisterService(orcamentos, envio, moduleRef);
  /** A rotina que olha a batida dos servidores: cada volta das provas é só da empresa que a chama. */
  const novaRotina = (): QuedaRotina => new QuedaRotina(m.db);

  /** As rotas daqui, chamadas por uma pessoa. `olhando` = a loja do seletor do alto (só o presidente troca). */
  const daNuvem = (u: AuthUser) => {
    const ctl = new ManutencaoNuvemController(consertos, orcamentos, envio, casos, pede, ajustes);
    const pedir = (metodo: string, req: Partial<PedidoDeTeste>, olhando?: string): Promise<any> => pelaRota(ctl, metodo, { user: u, headers: olhando ? { 'x-unidade-id': olhando } : {}, ...req });
    const comId = (corpo: any) => ({ id: randomUUID(), ...corpo });
    /** A versão da história que a ficha mostra agora, como quem acabou de abrir. */
    const naFicha = async (id: string, corpo: any) => comId({ versao: corpo.versao ?? (await pedir('ficha', { params: { id } })).versao, ...corpo });
    const orcamento = (id: string, olhando?: string) => pedir('verOrcamento', { params: { id } }, olhando);
    const noOrcamento = async (metodo: string, id: string, corpo: any) => pedir(metodo, { params: { id }, body: { versao: corpo.versao ?? (await orcamento(id)).versao, ...corpo } });
    const caso = (id: string, olhando?: string) => pedir('verCaso', { params: { id } }, olhando);
    const noCaso = async (corpo: any, id: string) => ({ versao: corpo.versao ?? (await caso(id)).versao, ...corpo });
    return {
      u,
      pedir,
      lista: (olhando?: string) => pedir('listar', {}, olhando),
      ficha: (id: string, olhando?: string) => pedir('ficha', { params: { id } }, olhando),
      conserto: async (id: string, corpo: any) => pedir('anotarConserto', { params: { id }, body: await naFicha(id, corpo) }),
      precoDeUmNovo: async (id: string, corpo: any) => pedir('precoDeUmNovo', { params: { id }, body: await naFicha(id, corpo) }),
      decidir: async (id: string, corpo: any) => pedir('decidir', { params: { id }, body: await naFicha(id, corpo) }),
      desfazer: async (id: string, corpo: any) => pedir('desfazerAnotacao', { params: { id }, body: await naFicha(id, corpo) }),
      novoOrcamento: (query: any, olhando?: string) => pedir('novoOrcamento', { query }, olhando),
      empresas: (busca?: string) => pedir('empresas', { query: busca === undefined ? {} : { busca } }),
      doServico: (id: string, olhando?: string) => pedir('orcamentoDoServico', { params: { id } }, olhando),
      orcamento,
      /** `empresas` sem o id ganham um, como a tela faz. */
      pedirOrcamento: (corpo: any, olhando?: string) => pedir('pedirOrcamento', { body: comId({ ate: null, ...corpo, empresas: corpo.empresas.map(comId) }) }, olhando),
      previa: (id: string, empresas: string[], olhando?: string) => pedir('previaDoOrcamento', { params: { id }, body: { empresas } }, olhando),
      mandar: (id: string, body: any, olhando?: string) => pedir('mandarOrcamento', { params: { id }, body }, olhando),
      resolver: (id: string, body: any, olhando?: string) => pedir('resolverEnvio', { params: { id }, body }, olhando),
      /** O que a tela manda: tudo o que ela não disse vai nulo. */
      responder: (id: string, corpo: any) => noOrcamento('anotarResposta', id, { precoCentavos: null, vemEm: null, inclui: null, naoFaz: false, ...corpo }),
      escolher: (id: string, corpo: any) => noOrcamento('escolher', id, corpo),
      encerrar: (id: string, corpo: any = {}) => noOrcamento('encerrarOrcamento', id, corpo),
      pede: (olhando?: string) => pedir('pede', {}, olhando),
      luz: (olhando?: string) => pedir('luz', {}, olhando),
      casoNovo: (aparelhoId: string, olhando?: string) => pedir('casoNovo', { query: { aparelhoId } }, olhando),
      responderDaQueda: (id: string, body: any, olhando?: string) => pedir('responderDaQueda', { params: { id }, body }, olhando),
      abrirCaso: (corpo: any, olhando?: string) => pedir('abrirCaso', { body: comId(corpo) }, olhando),
      caso,
      mudarCaso: async (id: string, corpo: any) => pedir('mudarCaso', { params: { id }, body: await noCaso(corpo, id) }),
      passo: async (id: string, corpo: any) => pedir('anotarPasso', { params: { id }, body: comId(await noCaso(corpo, id)) }),
      desfazerPasso: async (id: string, corpo: any) => pedir('desfazerPasso', { params: { id }, body: comId(await noCaso(corpo, id)) }),
      ajustes: (query: any = {}, olhando?: string) => pedir('lerAjustes', { query }, olhando),
      mudarAjustes: (body: any, olhando?: string) => pedir('mudarAjustes', { body }, olhando),
    };
  };

  const empresas: string[] = [];
  /** A rede da M1 (duas lojas, a presidente, dois gerentes e alguém da equipe), cada pessoa também com as rotas daqui em `nuvem`. */
  async function rede() {
    const r = await m.rede();
    empresas.push(r.t);
    const com = <P extends { u: AuthUser }>(p: P) => ({ ...p, nuvem: daNuvem(p.u) });
    return { ...r, ana: com(r.ana), marina: com(r.marina), rafael: com(r.rafael), paulo: com(r.paulo), com };
  }
  const mudarOsDaNuvem = async (p: { nuvem: ReturnType<typeof daNuvem> }, corpo: any) =>
    p.nuvem.mudarAjustes({ versao: (await p.nuvem.ajustes(corpo.lojaId ? { lojaId: corpo.lojaId } : {})).ajustes.versao, ...corpo });
  /** O presidente deixa o gerente desta loja ver quanto custou, e o perfil dele já vê valores em R$. */
  const deixarVer = async (r: Awaited<ReturnType<typeof rede>>, loja: string) => {
    await m.mudarOsAjustes(r.ana, { lojaId: loja, gerenteVeValor: true });
    const gerente = loja === r.centro ? r.marina : r.paulo;
    return r.com(await r.pessoa('Gerente que vê', 'gerente', loja, { ver_financeiro: true })) as unknown as typeof gerente;
  };
  /** Um pedido de conserto do aparelho, como a tela de Tarefas › Manutenção o grava. */
  const pedidoDeConserto = async (t: string, loja: string, aparelho: string | null, p: { titulo?: string; status?: string; em?: string } = {}): Promise<string> =>
    m.id(
      `insert into pedido_manutencao (tenant_id, unidade_id, titulo, aparelho_id, status, resolvido_em) values ($1, $2, $3, $4, $5, $6) returning id`,
      [t, loja, p.titulo ?? 'Não gela', aparelho, p.status ?? 'concluido', p.em ?? null],
    );

  /** Um fornecedor do cadastro. `vendeu`: já entregou uma compra a esta empresa. */
  const fornecedor = async (t: string, nome: string, p: { contato?: string | null; telefone?: string | null; email?: string | null; vendeu?: boolean } = {}): Promise<string> => {
    const caixa = `${nome.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}@exemplo.test`;
    const id = await m.id(`insert into fornecedor (tenant_id, nome, contato, telefone, email) values ($1, $2, $3, $4, $5) returning id`, [
      t, nome, p.contato ?? null, p.telefone ?? null, p.email === undefined ? caixa : p.email,
    ]);
    if (p.vendeu) await m.q(`insert into compra_lista (tenant_id, nome, fornecedor_id, status) values ($1, 'Pedido antigo', $2, 'recebida')`, [t, id]);
    return id;
  };
  /**
   * O que falta para esta pessoa mandar mensagem: o e-mail em que a resposta chega e, com `pin`, o PIN de aprovação. O e-mail do colaborador é
   * único no banco inteiro: leva a empresa dentro.
   */
  const prontaParaMandar = async (p: { u: AuthUser }, { pin = true } = {}): Promise<string> => {
    const email = `${String(p.u.nome).split(' ')[0].toLowerCase()}.${p.u.tenantId.slice(0, 8)}@loja.test`;
    // Quem autoriza com o PIN é conferido no banco, pela função que tem lá.
    const [{ id: funcao }] = await m.q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [p.u.tenantId, `${p.u.categoria} · ${p.u.nome}`, p.u.categoria]);
    await m.q(`update colaborador set email = $2, funcao_id = $3 where id = $1`, [p.u.colaboradorId, email, funcao]);
    if (pin) await banca.comPin(p.u, PIN, FRASE);
    return email;
  };

  // ─── A luz: a batida do servidor, o que diz se a loja estava aberta e o Desperdício ───
  const data = (em: number | null): Date | null => (em === null ? null : new Date(em));
  /** O computador que dá o sinal desta loja. `integrador` = a credencial de outro programa, que não é servidor de loja. */
  const servidorDa = (t: string, loja: string, integrador: string | null = null): Promise<string> =>
    m.id(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, integrador) values ($1, $2, 'servidor_local', 'Servidor da loja', $3, $4) returning id`, [t, loja, randomUUID(), integrador]);
  /** A batida dele chegou à nuvem neste instante. */
  const sinal = (servidor: string, em: number): Promise<any[]> =>
    m.q(
      `insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em) select id, tenant_id, unidade_id, $2::timestamptz from equipamento where id = $1
       on conflict (equipamento_id) do update set recebido_em = excluded.recebido_em`,
      [servidor, data(em)],
    );
  /** O horário da loja no cardápio, igual todos os dias. */
  const abreDas = (t: string, loja: string, abre: string, fecha: string): Promise<any[]> =>
    m.q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico, horarios) values ($1, $2, $3, true, 'Loja de teste', $4::jsonb)`, [
      t, loja, `tok-${randomUUID()}`, JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre, fecha, ativo: true }))),
    ]);
  const caixa = (t: string, loja: string, abriu: number, fechou: number | null = null): Promise<string> =>
    m.id(`insert into caixa_sessao (tenant_id, unidade_id, origem, status, aberta_em, fechada_em) values ($1, $2, 'pdv', $3, $4, $5) returning id`, [
      t, loja, fechou === null ? 'aberta' : 'fechada', data(abriu), data(fechou),
    ]);
  /** Uma queda que a rotina já viu, sem resposta. */
  const quedaDoServidor = (t: string, loja: string, caiu: number, voltou: number | null, servidor: string | null = null): Promise<string> =>
    m.id(`insert into queda_de_luz (id, tenant_id, unidade_id, servidor_id, origem, caiu_em, voltou_em) values ($1, $2, $3, $4, 'servidor', $5, $6) returning id`, [
      randomUUID(), t, loja, servidor, data(caiu), data(voltou),
    ]);
  /** Uma perda em Estoque › Desperdício. `custo` = em reais, por quilo. */
  const perda = (t: string, loja: string | null, p: { dia: string; nome: string; kg?: number | null; custo?: number | null; foto?: string | null }): Promise<string> =>
    m.id(
      `insert into desperdicio (tenant_id, unidade_id, descricao, quantidade, unidade_medida, custo_unitario, motivo, foto_ref, data) values ($1, $2, $3, $4, 'kg', $5, 'Outro', $6, $7) returning id`,
      [t, loja, p.nome, p.kg ?? null, p.custo ?? null, p.foto ?? null, p.dia],
    );

  const linhasDe = async (t: string): Promise<Record<string, number>> => {
    const n: Record<string, number> = {};
    for (const tabela of TABELAS_DA_NUVEM) n[tabela] = (await m.q(`select count(*)::int as n from ${tabela} where tenant_id = $1`, [t]))[0].n;
    return n;
  };

  return {
    ...m,
    banca,
    compras,
    correio,
    registros,
    casos,
    peloMister,
    orcamentoPeloMister,
    deFora,
    novaRotina,
    daNuvem,
    rede,
    mudarOsDaNuvem,
    deixarVer,
    pedidoDeConserto,
    fornecedor,
    prontaParaMandar,
    servidorDa,
    sinal,
    abreDas,
    caixa,
    quedaDoServidor,
    perda,
    linhasDe,
    fechar: async () => {
      for (const e of espioes) e.mockRestore();
      for (const t of empresas)
        for (const tabela of [...TABELAS_DA_NUVEM, 'vigia_incidente', 'desperdicio', 'caixa_sessao', 'horario_especial', 'cardapio_config'])
          await m.q(`delete from ${tabela} where tenant_id = $1`, [t]).catch(() => undefined);
      await m.fechar();
      await banca.fechar(empresas);
    },
  };
}
export type NuvemDeTeste = Awaited<ReturnType<typeof abrirANuvem>>;
