import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { CardapioService } from '../cardapio/cardapio.service';
import { relogioDaLoja, type TipoDeEquipamento } from '../cozinha/cozinha-contas';
import { CozinhaLeituraService } from '../cozinha/cozinha-leitura.service';
import { CozinhaMedidasService } from '../cozinha/cozinha-medidas.service';
import { PrazosDaEtiquetaService } from '../etiqueta-validade/prazos-da-etiqueta.service';
import { FichasService } from '../fichas/fichas.service';
import { ProdutoService } from '../produto/produto.service';
import { AlimentosMisterService } from '../seguranca-alimentos/alimentos-mister.service';
import { AlimentosPinService } from '../seguranca-alimentos/alimentos-pin.service';
import { AnvisaRotina } from '../seguranca-alimentos/anvisa.rotina';
import { BancoDosAlimentos, type LojaDoTeste } from '../seguranca-alimentos/banco-dos-alimentos.teste-spec';
import { CasoService } from '../seguranca-alimentos/caso.service';
import { servicosDaEquipe } from '../seguranca-alimentos/equipe-da-cozinha.teste-spec';
import { ForaDeVendaService } from '../seguranca-alimentos/fora-de-venda.service';
import { comALista, foraDoAr, lista, SiteDaAnvisa } from '../seguranca-alimentos/lista-da-anvisa.teste-spec';
import { OQueFaltaService } from '../seguranca-alimentos/o-que-falta.service';
import { AlimentosParaAvisarService } from '../seguranca-alimentos/para-avisar.service';
import { RecolhidosService } from '../seguranca-alimentos/recolhidos.service';
import { TarefaDefService } from '../tarefa/tarefa-def.service';
import { TarefaInstanciaService } from '../tarefa/tarefa-instancia.service';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { MisterAcoesService } from './mister-acoes.service';
import { MisterCozinhaService } from './mister-cozinha.service';
import type { QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A COZINHA NA CONVERSA, contra o Postgres de verdade: o banco da segurança dos alimentos com as tabelas do Mister por cima, e os serviços de
// verdade dos dois lados. De mentira, só o que sai do Regem: o WhatsApp (guarda o que sairia), o site da Anvisa, a impressora e os canais de
// venda. A IA não entra: o teste chama a ferramenta que ela chamaria, com o que a pessoa disse.
//
// O relógio do Regem para em 22/12/2026, às 10:40 no Rio, antes da hora de verdade do banco: o Regem recusa a autorização parada há mais de 10
// minutos pela hora que o BANCO gravou, e com o relógio parado no futuro a prova dependeria do dia em que roda.

export const HOJE = '2026-12-22';
export const AGORA = new Date('2026-12-22T13:40:00Z');
const relogio = relogioDaLoja('America/Sao_Paulo');

/** Na ordem em que a nuvem as recebeu; o número, os avisos e o PIN de aprovação já vêm com a base. */
const DO_MISTER = [
  '415_ia_por_empresa', '418_mister_perguntas', '424_mister_avaliacao', '428_mister_proposta', '433_mister_proposta_link', '440_mister_conversa_config', '472_mister_regra',
  '476_mister_sessao_pin', '478_mister_padrao', '484_mister_aparelho', '507_mister_pin_falado', '592_mister_diario', '595_mister_para_voce',
];
const ENTRE_UM_E_OUTRO = ['mister_proposta', 'mister_calado', 'mister_sinal', 'mister_preferencia', 'mister_tela', 'mister_decisao', 'mister_diario', 'mister_conversa_config'];

export class BancoDaConversa extends BancoDosAlimentos {
  override async montar(): Promise<void> {
    await super.montar();
    for (const nome of DO_MISTER) await this.aplicar(nome);
  }
  override async limpar(): Promise<void> {
    const delas = [[this.T, this.T2]];
    for (const t of ENTRE_UM_E_OUTRO) await this.q(`delete from ${t} where tenant_id = any($1::uuid[])`, delas);
    await super.limpar();
    await this.q(`delete from perfil_acesso where tenant_id = any($1::uuid[])`, delas);
  }
}

export type Botao = { id: string; titulo: string };
export type Dita = { para: string; texto: string; botoes?: Botao[]; link?: { titulo: string; url: string }; documento?: { nome: string }; memoria?: string };
export const titulos = (d: { botoes?: readonly Botao[] } | undefined): string[] => (d?.botoes ?? []).map((b) => b.titulo);
export const textos = (l: readonly Dita[]): string[] => l.map((d) => d.texto);
export const botao = (d: { botoes?: readonly Botao[] } | undefined, titulo: string): string => {
  const achado = d?.botoes?.find((b) => b.titulo === titulo);
  if (!achado) throw new Error(`a mensagem não tem o botão "${titulo}": ${titulos(d).join(', ') || 'nenhum'}`);
  return achado.id;
};

export function montarAConversa(banco: BancoDaConversa) {
  const { db, auditoria, q, T } = banco;
  const ditas: Dita[] = [];
  const calado = { log: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined };

  // ── a cozinha, como o módulo dela a monta ──
  const site = new SiteDaAnvisa([foraDoAr]);
  const rotina = new AnvisaRotina(db);
  rotina.buscar = site.buscar;
  (rotina as any).log = calado;
  const etiquetas: any = { imprimirAvulsas: async () => true };
  const eventos: any = { emit: () => true };
  const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined };
  const publicar: any = { filaDoIfood: async () => null, totemLigado: async () => false, tvLigada: async () => false, publicarNoTotem: async () => ({ publicado: true, frase: '', semConexao: false }) };
  const cardapio = new (CardapioService as any)(db, ...Array(5).fill(undefined), eventos, flash, auditoria);
  cardapio.logger = calado;
  const daEquipe = servicosDaEquipe(banco);
  const prazos = new PrazosDaEtiquetaService(db, auditoria);
  const alimentos = new AlimentosMisterService(
    db, new CozinhaLeituraService(db), new CozinhaMedidasService(db, auditoria, {} as any, etiquetas, eventos), prazos, daEquipe.equipe, daEquipe.ajustes,
    new RecolhidosService(db, auditoria, rotina, etiquetas), new CasoService(db, auditoria, etiquetas, new VencimentoRegrasService(db)),
    new ForaDeVendaService(db, auditoria, cardapio, publicar, new AlimentosPinService(db, auditoria)),
  );
  const produto = new ProdutoService(db, auditoria, flash as any, new FichasService(db));
  const paraAvisar = new AlimentosParaAvisarService(db, alimentos, new OQueFaltaService(db, produto, prazos), produto);
  const pecas = new Map<unknown, unknown>([[AlimentosMisterService, alimentos], [AlimentosParaAvisarService, paraAvisar]]);
  const moduleRef: any = {
    get: (peca: unknown) => {
      if (!pecas.has(peca)) throw new Error('fora do teste');
      return pecas.get(peca);
    },
  };

  // ── o WhatsApp de mentira ──
  const guarda = (guardar?: { texto: string }) => (guardar ? { memoria: guardar.texto } : {});
  const numero: any = {
    semJanela: async () => false,
    ler: async () => ({ ligado: true, provedor: 'oficial' }),
    enviar: async (para: string, m: Omit<Dita, 'para'>, guardar?: { texto: string }) => void ditas.push({ para, ...m, ...guarda(guardar) }),
    enviarModelo: async (para: string, _modelo: unknown, partes: string[]) => void ditas.push({ para, texto: partes.join(' · ') }),
    /** Em Mister › Para você, o que responderia no WhatsApp fica na tela. */
    comEco: async (_para: string, faz: () => Promise<unknown>) => {
      const antes = ditas.length;
      const valor = await faz();
      return { valor, respostas: ditas.slice(antes) };
    },
  };
  const donos = new Map<string, (id: string, quem: QuemTocou) => Promise<boolean>>();
  const donoDe = (botao: string) => [...donos.entries()].find(([prefixo]) => botao.startsWith(prefixo))?.[1];
  const entrada: any = {
    ehBotaoDaTela: (botao: string) => !!donoDe(botao),
    tocarPelaTela: async (botao: string, quem: QuemTocou) => (await donoDe(botao)?.(botao, quem)) ?? false,
    registrarBotao: (prefixo: string, f: (id: string, quem: QuemTocou) => Promise<boolean>) => void donos.set(prefixo, f),
    registrarDocumento: () => undefined, registrarMidia: () => undefined, registrarToque: () => undefined, dizerFotosParadas: async () => undefined, misterParado: async () => false,
  };
  const modulos: any = { ativo: async () => true };

  // ── o Mister ──
  const ferramentas: MisterFerramentasService = new (MisterFerramentasService as any)(db, modulos, ...Array(9).fill({}));
  const propostas = new MisterPropostasService(db, numero, entrada, undefined, auditoria, modulos);
  /** Tudo o que a proposta autorizada faz depois da resposta ao toque. */
  const executando = new Set<Promise<unknown>>();
  const executar = propostas.executar.bind(propostas);
  propostas.executar = (id) => {
    const tarefa = executar(id);
    executando.add(tarefa);
    void tarefa.catch(() => undefined).finally(() => executando.delete(tarefa));
    return tarefa;
  };
  const cozinha = new MisterCozinhaService(db, ferramentas, propostas, numero, entrada, new TarefaInstanciaService(db), new TarefaDefService(db), moduleRef, new MisterPreferenciaService(db));
  // A cozinha é a 31ª peça das ações; aqui, só as que esta parte usa.
  const acoes: MisterAcoesService = new (MisterAcoesService as any)(db, ferramentas, propostas, numero, undefined, undefined, auditoria, ...Array(23).fill(undefined), cozinha);
  for (const s of [propostas, cozinha, acoes]) s.onModuleInit();

  // ── o que a pessoa faz ──
  const telefones = new Map<string, string>();
  /** Liga o WhatsApp dela ao Mister. */
  const liga = async (u: AuthUser): Promise<string> => {
    const tel = `55000${String(telefones.size + 1).padStart(8, '0')}`;
    telefones.set(u.colaboradorId, tel);
    await q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em) values ($1, $2, $3, now() - interval '1 minute', $4)`, [u.tenantId, u.colaboradorId, tel, AGORA]);
    return tel;
  };
  const telefoneDe = (u: AuthUser): string => telefones.get(u.colaboradorId) ?? 'sem telefone';
  const escopo = async (u: AuthUser): Promise<EscopoDoMister> => {
    const e = await ferramentas.escopo(u.tenantId, u.colaboradorId, telefoneDe(u));
    if (!e) throw new Error(`${u.nome} não fala com o Mister`);
    return e;
  };
  /** O que o Mister disse enquanto `fazer` corria, e até acabar o que começou. */
  const dizendo = async (fazer: () => Promise<unknown>): Promise<Dita[]> => {
    const antes = ditas.length;
    await fazer();
    while (executando.size) await Promise.allSettled([...executando]);
    return ditas.slice(antes);
  };
  const toca = (u: AuthUser, id: string): Promise<Dita[]> =>
    dizendo(async () => {
      const dono = donoDe(id);
      const quem: QuemTocou = {
        telefone: telefoneDe(u), vinculos: [{ tenantId: u.tenantId, colaboradorId: u.colaboradorId, unidadeId: u.unidadeId ?? null, nivel: u.categoria as any, empresa: 'Exemplo' }],
        wamid: `wamid.${randomUUID()}`,
      };
      if (!(await dono?.(id, quem))) throw new Error('ninguém cuidou do botão');
    });
  /** A IA chama uma ferramenta. `falas`: o que a pessoa disse nesta conversa, a de agora primeiro. */
  const chama = async (u: AuthUser, ferramenta: string, en: Record<string, unknown>, falas: string[] = [], e?: EscopoDoMister): Promise<any> =>
    ferramentas.executar(e ?? (await escopo(u)), ferramenta, { loja: '', ...en, __origem: { resultados: [], falas, deAgora: falas.slice(0, 1) } });
  /** O que a IA recebe de um assunto; na recusa, a frase dela. */
  const consulta = async (u: AuthUser, assunto: string, en: Record<string, unknown> = {}, falas: string[] = []): Promise<any> => {
    const r = await chama(u, 'cozinha_e_alimentos', { assuntoDaCozinha: assunto, ...en }, falas);
    return r.ok ? r.dados : r.dados.erro;
  };
  /** O pedido que virou mensagem com botão; na recusa, a frase que a IA recebe. */
  const pede = async (u: AuthUser, acao: string, en: Record<string, unknown>, ...falas: string[]): Promise<Dita> => {
    const r = await chama(u, 'propor_acao', { acao, ...en }, falas);
    return r.ok ? { para: telefoneDe(u), ...r.mensagens[0] } : { para: '', texto: r.dados.erro };
  };

  // ── o que existe na loja ──
  const equipamento = async (nome: string, tipo: TipoDeEquipamento, limite: number, o: { loja?: LojaDoTeste; t?: string; medidas?: [hora: string, valor: number, fora?: boolean][] } = {}): Promise<string> => {
    const dele = { tenant_id: o.t ?? T, unidade_id: (o.loja ?? banco.centro).id };
    if (!(await q(`select 1 from cozinha_config where unidade_id = $1`, [dele.unidade_id])).length) await banco.novo('cozinha_config', { id: randomUUID(), ...dele, ligada: true });
    const id = await banco.novo('aparelho', { id: randomUUID(), ...dele, nome, tipo });
    await banco.novo('cozinha_rotina', { id: randomUUID(), ...dele, aparelho_id: id, desde: '2026-12-22T08:00:00Z', horas: JSON.stringify(['10:00', '17:00']), limite });
    for (const [hora, valor, fora] of o.medidas ?? [])
      await banco.novo('cozinha_medida', { id: randomUUID(), ...dele, aparelho_id: id, valor, limite, fora: fora ?? false, medido_em: new Date(relogio.instante(HOJE, hora)).toISOString(), origem: 'tela', por_nome: 'Téo' });
    return id;
  };
  /** A lista da Anvisa chega e se compara com as compras da empresa. */
  const chegaALista = async (...linhas: string[]): Promise<void> => {
    site.passaAResponder(comALista(lista(...linhas)));
    await rotina.volta(Date.now(), T);
  };

  // ── o que ficou no banco ──
  const medidas = (): Promise<any[]> =>
    q(
      `select a.nome as equipamento, m.valor::float8 as valor, m.fora, m.origem, m.por::text as por, (extract(epoch from m.medido_em) * 1000)::float8 as em
         from cozinha_medida m join aparelho a on a.id = m.aparelho_id where m.tenant_id = $1 and m.origem = 'mister' order by m.created_at, m.id`,
      [T],
    );
  const decisoes = (): Promise<any[]> => q(`select destino, nota, por::text as por from cozinha_decisao where tenant_id = $1 order by em, id`, [T]);
  const pedidos = (): Promise<any[]> => q(`select id::text as id, procedimento, situacao, resultado, parametros from mister_proposta where tenant_id = $1 order by criada_em, id`, [T]);

  return {
    ditas, donos, numero, entrada, modulos, moduleRef, alimentos, paraAvisar, ferramentas, propostas, cozinha, acoes, daEquipe, rotina, liga, telefoneDe, escopo, dizendo, toca, chama, consulta, pede,
    equipamento, chegaALista, medidas, decisoes, pedidos,
  };
}
export type Conversa = ReturnType<typeof montarAConversa>;
