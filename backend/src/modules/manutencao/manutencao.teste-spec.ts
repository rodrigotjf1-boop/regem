// SÓ PARA SPECS — a manutenção de verdade num Postgres de teste, em cima do apoio da cozinha: o cadastro de aparelhos é um só. Toda chamada
// passa pela ROTA (`pelaRota`): a loja sai do `@UnidadeAtual()` e o corpo passa pela porta, como na API. O relógio é parado onde o teste quer.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNaCorridaDeCatalogo, TRAVA_DA_EMPRESA } from '../../common/corrida-de-catalogo';
import { pelaRota, type PedidoDeTeste } from '../../common/pela-rota.teste-spec';
import { abrirACozinha } from '../cozinha/cozinha.teste-spec';
import { type CozinhaMudou, EVENTO_DA_COZINHA } from '../cozinha/cozinha.comum';
import type { LugarDaLoja, Regra } from '../vencimento-regras/vencimento-regras';
import { ManutencaoAgendaService } from './manutencao-agenda.service';
import { ManutencaoAjustesService } from './manutencao-ajustes.service';
import { ManutencaoAparelhosService } from './manutencao-aparelhos.service';
import { ManutencaoEtiquetaService } from './manutencao-etiqueta.service';
import { ManutencaoLeituraService } from './manutencao-leitura.service';
import { ManutencaoPrazosService } from './manutencao-prazos.service';
import { ManutencaoController } from './manutencao.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

export { recusa } from '../cozinha/cozinha.teste-spec';

export const TABELAS_DA_MANUTENCAO = ['manutencao_registro', 'aparelho_parada', 'manutencao_servico', 'manutencao_config'] as const;

/** Uma regra da distribuição, como o console a escreve. */
export const regra = (r: Partial<Regra> & Pick<Regra, 'tipo' | 'abrangencia'>): Regra => ({
  id: randomUUID(),
  uf: null,
  codigoMunicipio: null,
  municipio: null,
  prazoTipo: 'meses',
  prazoMeses: 12,
  prazoDia: null,
  prazoMes: null,
  prazoTexto: null,
  folgaDias: null,
  norma: 'Lei 1/2020, art. 1º',
  normaUrl: 'https://leis.exemplo/1-2020',
  observacao: null,
  conferidaEm: '2027-01-02',
  ativa: true,
  ...r,
});

export async function abrirAManutencao(url: string) {
  const c = await abrirACozinha(url);
  /** A regra por cidade é da distribuição, numa tabela só da nuvem: aqui valem as linhas e o lugar de cada loja que o teste disser. */
  const cidades = { regras: [] as Regra[], lugares: new Map<string, LugarDaLoja>() };
  const dasCidades: any = {
    ligadas: async () => cidades.regras,
    lugaresDasLojas: async (_t: string, lojas: string[]) => new Map(lojas.map((l) => [l, { lugar: cidades.lugares.get(l) ?? null }])),
  };
  const prazos = new ManutencaoPrazosService(dasCidades);
  const leitura = new ManutencaoLeituraService(c.db, prazos);
  const servicos = new ManutencaoAgendaService(c.db, c.auditoria, prazos);
  const cadastro = new ManutencaoAparelhosService(c.db, c.auditoria, c.eventos, prazos);
  const etiqueta = new ManutencaoEtiquetaService(c.db, c.midia);
  const ajustes = new ManutencaoAjustesService(c.db, c.auditoria);
  /** As lojas cuja cozinha foi avisada de que o cadastro mudou. */
  const cozinhas: string[] = [];
  c.eventos.on(EVENTO_DA_COZINHA, (e: CozinhaMudou) => cozinhas.push(e.unidadeId));

  /** As rotas, chamadas por uma pessoa. `olhando` = a loja do seletor do alto (só o presidente troca). */
  const portasDe = (u: AuthUser, daEtiqueta: ManutencaoEtiquetaService = etiqueta) => {
    const ctl = new ManutencaoController(leitura, servicos, cadastro, daEtiqueta, ajustes);
    const pedir = (metodo: string, req: Partial<PedidoDeTeste>, olhando?: string): Promise<any> => pelaRota(ctl, metodo, { user: u, headers: olhando ? { 'x-unidade-id': olhando } : {}, ...req });
    const comId = (corpo: any) => ({ id: randomUUID(), ...corpo });
    return {
      u,
      agenda: (olhando?: string) => pedir('agenda', {}, olhando),
      turno: (olhando?: string) => pedir('turno', {}, olhando),
      opcoes: (query: any = {}, olhando?: string) => pedir('opcoes', { query }, olhando),
      servico: (id: string, olhando?: string) => pedir('servico', { params: { id } }, olhando),
      incluir: (corpo: any, olhando?: string) => pedir('incluirServico', { body: comId(corpo) }, olhando),
      mudar: (id: string, body: any, olhando?: string) => pedir('mudarServico', { params: { id }, body }, olhando),
      feito: (id: string, corpo: any, olhando?: string) => pedir('feito', { params: { id }, body: comId(corpo) }, olhando),
      falha: (id: string, corpo: any, olhando?: string) => pedir('falha', { params: { id }, body: comId(corpo) }, olhando),
      desfazer: (id: string, corpo: any, olhando?: string) => pedir('desfazer', { params: { id }, body: comId(corpo) }, olhando),
      aparelhos: (olhando?: string) => pedir('aparelhos', {}, olhando),
      aparelho: (id: string, olhando?: string) => pedir('aparelho', { params: { id } }, olhando),
      cadastrar: (corpo: any, olhando?: string) => pedir('incluirAparelho', { body: comId(corpo) }, olhando),
      ficha: (id: string, body: any, olhando?: string) => pedir('mudarAparelho', { params: { id }, body }, olhando),
      parada: (id: string, corpo: any, olhando?: string) => pedir('parada', { params: { id }, body: comId(corpo) }, olhando),
      mudarDeLoja: (id: string, corpo: any, olhando?: string) => pedir('mudarDeLoja', { params: { id }, body: comId(corpo) }, olhando),
      fotoDaEtiqueta: (file: any, olhando?: string) => pedir('lerAEtiqueta', { file }, olhando),
      ajustes: (query: any = {}, olhando?: string) => pedir('lerAjustes', { query }, olhando),
      procurar: (query: any = {}, olhando?: string) => pedir('procurar', { query }, olhando),
      mudarAjustes: (body: any, olhando?: string) => pedir('mudarAjustes', { body }, olhando),
      /** Qualquer rota, com o pedido como vier: para as portas. */
      pedir,
    };
  };
  type Portas = ReturnType<typeof portasDe>;

  const empresas: string[] = [];
  async function empresa(nomes: string[]) {
    const e = await c.empresa(nomes.map((nome) => ({ nome })));
    empresas.push(e.t);
    /** Uma pessoa da empresa. `naCozinha` = as rotas da cozinha chamadas por ela. */
    const pessoa = async (nome: string, categoria: string, loja: string | null, permissoes: Record<string, boolean> = {}) => {
      const naCozinha = await e.pessoa(nome, categoria, loja);
      return { ...portasDe({ ...naCozinha.u, permissoes: { manutencao: true, checklist: true, ...permissoes } } as AuthUser), naCozinha };
    };
    return { t: e.t, lojas: e.lojas, pessoa };
  }
  /** Uma rede de duas lojas: a gerente e alguém da equipe em uma, o gerente da outra e a presidente. */
  async function rede() {
    const { t, lojas, pessoa } = await empresa(['Loja Centro', 'Loja Norte']);
    const [centro, norte] = lojas;
    return {
      t,
      centro,
      norte,
      pessoa,
      ana: await pessoa('Ana Prado', 'presidente', null),
      marina: await pessoa('Marina Lopes', 'gerente', centro),
      rafael: await pessoa('Rafael Souza', 'execucao', centro),
      paulo: await pessoa('Paulo Reis', 'gerente', norte),
    };
  }

  /** Cadastra e devolve o id. */
  const novoAparelho = async (p: Portas, corpo: any, olhando?: string): Promise<string> => (await p.cadastrar(corpo, olhando)).id;
  const novoServico = async (p: Portas, corpo: any, olhando?: string): Promise<string> => (await p.incluir({ empresa: false, ...corpo }, olhando)).id;
  /** A versão que a gaveta desta pessoa mostra agora. */
  const versaoDoAparelho = async (p: Portas, id: string): Promise<string> => (await p.aparelho(id)).versao;
  const versaoDoServico = async (p: Portas, id: string): Promise<string> => (await p.servico(id)).versao;
  /** Anota com a versão de agora, como quem acabou de abrir a gaveta. */
  const anotar = async (p: Portas, que: 'feito' | 'falha' | 'desfazer', id: string, corpo: any) => p[que](id, { versao: await versaoDoServico(p, id), ...corpo });
  const mudarOsAjustes = async (p: Portas, corpo: any) => p.mudarAjustes({ versao: (await p.ajustes(corpo.lojaId ? { lojaId: corpo.lojaId } : {})).ajustes.versao, ...corpo });

  /** Os papéis de Vencimentos são só da nuvem, e o banco do CI é montado como o de uma loja: quem testa como nuvem cria a tabela (ERR-329). */
  const comOsPapeis = () =>
    repetirNaCorridaDeCatalogo(async () => {
      const cliente = await c.pool.connect();
      try {
        await cliente.query('begin');
        await cliente.query(TRAVA_DA_EMPRESA);
        const { rows } = await cliente.query(`select to_regclass('vencimento_papel') is not null as existe`);
        if (!rows[0].existe) await cliente.query(readFileSync(join(__dirname, '../../../../database/migrations/602_vencimentos.sql'), 'utf8'));
        await cliente.query('commit');
      } catch (e) {
        await cliente.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        cliente.release();
      }
    });

  /** Quantas linhas cada tabela da manutenção, e a do cadastro, tem nesta empresa. */
  const quantas = async (t: string): Promise<Record<string, number>> => {
    const achadas: Record<string, number> = {};
    for (const tabela of [...TABELAS_DA_MANUTENCAO, 'aparelho']) achadas[tabela] = (await c.q(`select count(*)::int as n from ${tabela} where tenant_id = $1`, [t]))[0].n;
    return achadas;
  };

  return {
    ...c,
    cidades,
    cozinhas,
    prazos,
    portasDe,
    empresa,
    rede,
    novoAparelho,
    novoServico,
    versaoDoAparelho,
    versaoDoServico,
    anotar,
    mudarOsAjustes,
    comOsPapeis,
    quantas,
    fechar: async () => {
      for (const t of empresas)
        for (const tabela of [...TABELAS_DA_MANUTENCAO, 'pedido_manutencao', 'tarefa_instancia', 'tarefa_def', 'vencimento_papel']) await c.q(`delete from ${tabela} where tenant_id = $1`, [t]).catch(() => undefined);
      await c.fechar();
    },
  };
}

export type ManutencaoDeTeste = Awaited<ReturnType<typeof abrirAManutencao>>;
export type PessoaDaManutencao = Awaited<ReturnType<ManutencaoDeTeste['rede']>>['ana'];
