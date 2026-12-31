import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { pelaRota } from '../../common/pela-rota.teste-spec';
import type { Caixa90DiasService, CompraDeOutroDia } from '../caixa-90-dias/caixa-90-dias.service';
import { montarOsServicos, RedeDeMentira } from '../compras-prontas/envio/envio.bancada.teste-spec';
import { abrirALoja, codigo, insere } from '../fiscalizacao/a-loja-do-fiscal.teste-spec';
import type { MidiaService } from '../midia/midia.service';
import { ALUGUEL, pdfDeTeste, type PapelDeTeste, SEGURO } from '../vencimentos/leitor/papeis.teste-spec';
import { ContratosAjustesService } from './contratos-ajustes.service';
import { ContratosDaLojaController } from './contratos-da-loja.controller';
import { ContratosGravacaoService } from './contratos-gravacao.service';
import { ContratosPastaService } from './contratos-pasta.service';
import { ContratosPeloMisterService } from './contratos-pelo-mister.service';
import { ContratosPinService } from './contratos-pin.service';
import { ContratosRecadosService } from './contratos-recados.service';
import { ContratosDaLojaService } from './contratos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS dos contratos com Postgres: a empresa com a Loja Centro e a Loja Norte (a da Fiscalização, que já traz Vencimentos, o leitor de
// documentos, o advogado e o contador) e as rotas daqui, chamadas como o Nest chama. O relógio do Regem para na manhã do desenho. Todo nome,
// telefone e número é inventado, e nada sai para fora.

export { codigo, insere };
/** Sexta, 29/01/2027, às 10h da loja. */
export const HOJE = new Date('2027-01-29T13:00:00Z');
export const DIA = '2027-01-29';
const SO_O_RELOGIO: any[] = ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'];

type Servicos = Pick<Awaited<ReturnType<typeof abrirALoja>>, 'db' | 'leitor' | 'vencimentos' | 'auditoria' | 'avulso'>;
/** As fotos do Financeiro. `falta`: a que não abre. */
export class FotosDaLoja {
  falta: string | null = null;
  readonly abrirDaEmpresa = async (_tenantId: string, ref: string) => (ref === this.falta ? null : { buffer: Buffer.from(`foto de ${ref}`), mime: 'image/jpeg' });
}
/** O caixa dos próximos dias tem as provas dele: aqui, só a compra que ele sugere entregar outro dia. */
export class CaixaDeMentira {
  compra: CompraDeOutroDia | null = null;
  readonly compraDeOutroDia = async (): Promise<CompraDeOutroDia | null> => this.compra;
  /** O que a conversa lê do caixa: a saída que pede outra data, com o recado dela. */
  readonly ler = async (): Promise<any> => {
    const { texto, ...mudanca } = this.compra ?? { texto: null };
    return { ligada: true, conta: { opcoes: this.compra ? [{ chave: 'compra-1', nome: `Receber ${this.compra.nome} noutro dia`, recado: texto, mudanca }] : [] } };
  };
}
/** `rede`: o e-mail e o WhatsApp de mentira do envio das compras. Os serviços do envio são os de verdade. */
export function montarContratos(s: Servicos, rede = new RedeDeMentira(), caixa = new CaixaDeMentira()) {
  const contratos = new ContratosDaLojaService(s.db, s.leitor);
  const gravacao = new ContratosGravacaoService(s.db, contratos, s.vencimentos, s.auditoria);
  const ajustes = new ContratosAjustesService(s.db, s.auditoria);
  const compras = montarOsServicos(s.db, rede);
  const recados = new ContratosRecadosService(s.db, contratos, gravacao, caixa as unknown as Caixa90DiasService, compras.entrega, compras.desfecho, compras.pin, s.auditoria);
  const pinDosContratos = new ContratosPinService(s.db, s.auditoria);
  const fotos = new FotosDaLoja();
  const pastaDoContrato = new ContratosPastaService(s.db, contratos, gravacao, s.vencimentos, fotos as unknown as MidiaService, s.avulso, pinDosContratos);
  const naConversa = new ContratosPeloMisterService(s.db, contratos, recados, caixa as unknown as Caixa90DiasService, pinDosContratos);
  return {
    rede, caixaDosDias: caixa, contratos, gravacao, ajustes, recados, pinDosContratos, fotos, pastaDoContrato, naConversa,
    rotas: new ContratosDaLojaController(contratos, gravacao, ajustes, recados, pinDosContratos, pastaDoContrato),
  };
}

/** Um papel de uma folha que muda só o que a ficha traz. */
export function aditivoDe(base: PapelDeTeste, linhas: string[], ficha: Record<string, unknown>, segunda: Record<string, unknown> = {}): PapelDeTeste {
  const naoEsta = (campo: any) => (Array.isArray(campo) ? [] : { ...Object.fromEntries(Object.keys(campo).map((k) => [k, ''])), leitura: 'nao_tem' });
  return { ...base, paginas: [linhas], ficha: { ...Object.fromEntries(Object.entries(base.ficha).map(([k, v]) => [k, naoEsta(v)])), ...ficha }, segunda };
}
export const MAIS_CINCO_ANOS = aditivoDe(
  ALUGUEL,
  ['Aditivo ao contrato de locação', 'O prazo passa a ser de 120 meses, de 01/07/2023 a 30/06/2033.'],
  { prazo: { leitura: 'lido', pagina: '1', clausula: '', trecho: 'O prazo passa a ser de 120 meses, de 01/07/2023 a 30/06/2033.', meses: '120', inicio: '2023-07-01', fim: '2033-06-30' } },
  { prazo: { leitura: 'lido', meses: '120', inicio: '2023-07-01', fim: '2033-06-30' } },
);
/** A segunda leitura viu outro dia: a data entra como pergunta em aberto. */
export const ALUGUEL_EM_DUVIDA: PapelDeTeste = { ...ALUGUEL, segunda: { prazo: { leitura: 'lido', meses: '60', inicio: '2023-07-01', fim: '2028-06-20' } } };
export { ALUGUEL, SEGURO };

export async function abrirOsContratos(url: string) {
  jest.useFakeTimers({ now: HOJE, doNotFake: SO_O_RELOGIO });
  const deAntes = process.env.CONTRATOS_DA_LOJA;
  process.env.CONTRATOS_DA_LOJA = '1';
  const l = await abrirALoja(url);
  const s = montarContratos(l);
  const { CENTRO, NORTE, sergio, marina, q } = l;

  /** Chama a rota como a tela chama: quem entrou, a loja do alto, o endereço e o corpo. */
  const rota = (metodo: keyof ContratosDaLojaController & string, user: AuthUser, o: { loja?: string | null; id?: string; params?: Record<string, string>; query?: any; body?: any; file?: any } = {}): Promise<any> =>
    pelaRota(s.rotas, metodo, {
      user, headers: o.loja ? { 'x-unidade-id': o.loja } : {}, params: { ...(o.id ? { id: o.id } : {}), ...o.params }, query: o.query, body: o.body, file: o.file,
    });
  const listar = async (user: AuthUser = sergio, loja: string | null = null): Promise<any> => rota('listar', user, { loja });
  const abrir = (id: string, user: AuthUser = sergio): Promise<any> => rota('detalhe', user, { id });
  /** Guarda um contrato pela rota, com o que a tela manda. */
  const guardar = async (o: Record<string, unknown>, user: AuthUser = sergio): Promise<any> => {
    const id = (o.id as string) ?? randomUUID();
    return { ...(await rota('guardar', user, { body: { id, lojaId: NORTE, ...o } })), id };
  };
  const internet = (o: Record<string, unknown> = {}) =>
    guardar({ tipo: 'servico', ramo: 'internet', nome: 'Internet da Loja Norte', comQuem: 'Provedor Exemplo', valorCentavos: 18_990, diaDoMes: 12, acabaEm: '2027-03-06', sobre: '500 mega', ...o });
  const aluguel = (o: Record<string, unknown> = {}) =>
    guardar({ tipo: 'aluguel', nome: 'Aluguel da Loja Norte', comQuem: 'Imobiliária Vila Nova', valorCentavos: 1_100_000, diaDoMes: 5, comecaEm: '2021-11-01', acabaEm: '2026-10-31', indice: 'IGP-M', mesDoReajuste: 1, garantias: ['fianca'], ...o });
  /** Guarda um papel pelo leitor de documentos, como a pessoa faz em Vencimentos: lê, confere e guarda. */
  const peloLeitor = (papel: PapelDeTeste, o: { loja?: string; aditivoDe?: string; quem?: AuthUser } = {}): Promise<{ id: string; [k: string]: any }> =>
    l.comLeitor(async () => {
      l.ia.papel = papel;
      const buffer = pdfDeTeste([...papel.paginas.slice(0, -1), [...papel.paginas[papel.paginas.length - 1], `Via ${randomUUID()}`]]);
      const arquivo = { buffer, originalname: 'papel.pdf' };
      const mais = { unidadeId: o.loja ?? CENTRO, ...(o.aditivoDe ? { aditivoDe: o.aditivoDe } : {}) };
      const lida: any = await l.leitor.ler(o.quem ?? sergio, null, { ...mais, ...(papel.paginas.length > 10 ? { confirmo: String(papel.paginas.length) } : {}) }, arquivo as any);
      if (!lida.leitura) throw new Error(`O papel de prova não foi lido: ${JSON.stringify(lida).slice(0, 300)}`);
      return l.leitor.guardar(o.quem ?? sergio, null, { ...mais, tipo: lida.tipo, ficha: JSON.stringify(lida.leitura.ficha) }, arquivo as any) as any;
    });
  const linhaDe = async (id: string): Promise<any> => (await q(`select *, acaba_em::text, comeca_em::text, papel_fim::text, certificado_ate::text from contrato_loja where id = $1`, [id]))[0];
  const historiaDe = (id: string): Promise<any[]> => q(`select acao, detalhe, por_nome from contrato_loja_evento where contrato_id = $1 order by ordem`, [id]);
  /** Segura a vez do contrato até todas as chamadas estarem esperando por ela. */
  const naMesmaHora = <R>(id: string, ...fns: (() => Promise<R>)[]) => l.juntas([`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`contrato-loja:${l.T}:${id}`]], ...fns);
  const desligada = async <R>(fn: () => Promise<R>): Promise<R> => {
    delete process.env.CONTRATOS_DA_LOJA;
    try {
      return await fn();
    } finally {
      process.env.CONTRATOS_DA_LOJA = '1';
    }
  };
  return {
    ...l, ...s, rota, listar, abrir, guardar, internet, aluguel, peloLeitor, linhaDe, historiaDe, naMesmaHora, desligada, marina,
    /** O nome de cada contrato na lista de quem pergunta. */
    nomes: async (user: AuthUser = sergio, loja: string | null = null): Promise<string[]> => (await listar(user, loja)).contratos.map((c: any) => c.nome),
    limpar: async () => {
      for (const t of ['contrato_loja', 'vencimento_papel', 'contrato_loja_ajuste']) await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[l.T, l.OUTRA]]);
    },
    fechar: async () => {
      if (deAntes === undefined) delete process.env.CONTRATOS_DA_LOJA;
      else process.env.CONTRATOS_DA_LOJA = deAntes;
      await l.fechar();
      jest.useRealTimers();
    },
  };
}
export type LojaDosContratos = Awaited<ReturnType<typeof abrirOsContratos>>;
