import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { AGORA, HOJE, onde, type BancoDaFoto, type LojaDoTeste, type QuemMexe } from './banco-da-foto.teste-spec';
import { CaixaController } from './caixa.controller';
import { CaixaRotina } from './caixa.rotina';
import { CaixaService } from './caixa.service';
import { CamerasDoFarolController } from './cameras-do-farol.controller';
import { CamerasDoFarolService } from './cameras-do-farol.service';
import { CasosDoCaixaService, idDoCaso } from './casos-do-caixa.service';
import type { TipoDoCaso } from './contas-do-caixa';
import { FarolRecorteCliente } from './farol-recorte.cliente';
import { RelogioDaPeca } from './foto.comum';
import { AVISO_A_EQUIPE, LigarOCaixaService } from './ligar-o-caixa.service';
import { OFarol } from './o-farol.teste-spec';
import { RecortesRotina } from './recortes.rotina';
import { RecortesService } from './recortes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS do caixa com Postgres (não roda sozinho: o jest pega só `.spec.ts`): os serviços de verdade em cima do banco da peça, e a loja
// que vende, cancela, tira item e faz sangria como os serviços da venda gravam. Tudo inventado.

/** A hora da loja (São Paulo) em UTC. */
export const naLoja = (dia: string, hora: string): string => new Date(`${dia}T${hora.length === 5 ? `${hora}:00` : hora}-03:00`).toISOString();

export interface TurnoDoTeste {
  id: string;
  loja: LojaDoTeste;
  terminal: string | null;
  dia: string;
}
export type ItemDoTeste = string | { nome: string; quantidade?: number; preco?: number; semCadastro?: boolean };
interface VendaDoTeste {
  itens?: ItemDoTeste[];
  numero?: number | null;
  mesa?: string | null;
  /** Nulo: paga fora do caixa, ou nem chegou a ser paga. */
  paga?: boolean;
  /** O pedido de delivery, do cardápio, do aplicativo ou do totem que virou esta venda. */
  pedido?: { canal?: string; tipo?: string; numero?: number } | null;
  por?: string | null;
  terminal?: string | null;
  total?: number;
}

export class MidiaDoCaixa {
  guardados: { tenantId: string; bytes: string }[] = [];
  cai = false;
  uploadDocumento = async (tenantId: string, buffer: Buffer): Promise<{ url: string }> => {
    if (this.cai) throw new Error('sem rede');
    this.guardados.push({ tenantId, bytes: buffer.toString() });
    return { url: `https://midia.exemplo.com/storage/v1/object/public/regem/${tenantId}/${randomUUID()}.pdf` };
  };
}
export const RELATORIO = { originalname: 'Relatório de impacto.pdf', mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.4 o relatório de impacto, de teste'), size: 41 };

export class OCaixa {
  readonly relogio = new RelogioDaPeca();
  readonly midia = new MidiaDoCaixa();
  /** O Farol da loja, de mentira, pelo mesmo contrato do de verdade. */
  readonly farol = new OFarol(() => this.relogio.agora());
  porta!: CaixaController;
  cameras!: CamerasDoFarolController;
  /** O que a conversa e os avisos leem das câmeras: o mesmo serviço da tela. */
  doFarol!: CamerasDoFarolService;
  recortes!: RecortesService;
  doRecorte!: RecortesRotina;
  rotina!: CaixaRotina;
  casos!: CasosDoCaixaService;
  private readonly produtos = new Map<string, string>();
  /** Quem fica no caixa: a pessoa que nunca pode aparecer. */
  noCaixa: string | null = null;

  constructor(readonly banco: BancoDaFoto) {}
  ligar(): void {
    const { db, auditoria } = this.banco;
    const ligar = new LigarOCaixaService(db, this.relogio, this.midia as any, auditoria);
    this.casos = new CasosDoCaixaService(db, this.relogio);
    this.rotina = new CaixaRotina(this.casos);
    const cliente = new FarolRecorteCliente();
    cliente.rede = this.farol.rede;
    this.recortes = new RecortesService(db, this.relogio, ligar, auditoria, cliente);
    this.doRecorte = new RecortesRotina(this.recortes);
    this.doFarol = new CamerasDoFarolService(db, this.relogio, cliente);
    this.cameras = new CamerasDoFarolController(this.doFarol);
    this.porta = new CaixaController(new CaixaService(db, this.relogio, ligar, auditoria, this.recortes), ligar, this.recortes);
  }
  /** Cada teste começa às 10:00 de segunda, 12/07/2027, com a rotina que ainda não olhou nada. */
  limpar(): void {
    this.produtos.clear();
    this.noCaixa = null;
    this.midia.guardados.length = 0;
    this.midia.cai = false;
    this.farol.limpar();
    this.em(AGORA.toISOString());
    this.ligar();
  }
  em(instante: string): void {
    const ms = Date.parse(instante);
    this.relogio.agora = () => ms;
  }
  passam(minutos: number): void {
    const agora = this.relogio.agora() + minutos * 60_000;
    this.relogio.agora = () => agora;
  }
  volta = (): Promise<{ novos: number; falharam: number }> => this.rotina.umaVolta(this.banco.T);

  // ─── Pela porta ──────────────────────────────────────────────────────────

  aba = async (u: AuthUser, loja: string | null = onde(u)): Promise<any> => this.porta.aba(u, loja, {});
  caso = async (u: AuthUser, id: string, loja: string | null = onde(u)): Promise<any> => this.porta.um(u, loja, id, {});
  ajustes = async (u: AuthUser): Promise<any> => this.porta.lerAjustes(u, {});
  explicar = async (u: AuthUser, c: { id: string; versao: number }, linhas: string[], o: object = {}): Promise<any> =>
    this.porta.explicar(u, onde(u), c.id, { id: randomUUID(), versao: c.versao, linhas, motivo: 'desistiu', ...o });
  conversa = async (u: AuthUser, c: { id: string; versao: number }, resultado: string, o: object = {}): Promise<any> =>
    this.porta.conversa(u, onde(u), c.id, { id: randomUUID(), versao: c.versao, resultado, ...o });

  // ─── O recorte e as câmeras ──────────────────────────────────────────────

  pedir = async (u: AuthUser, caso: string, linha: string, loja: string | null = onde(u)): Promise<any> => this.porta.pedirRecorte(u, loja, caso, linha, {});
  recorte = async (u: AuthUser, caso: string, linha: string, loja: string | null = onde(u)): Promise<any> => this.porta.verRecorte(u, loja, caso, linha, {});
  imagem = async (u: AuthUser, caso: string, linha: string, loja: string | null = onde(u)): Promise<{ bytes: Buffer; tipo: string }> => {
    const f = await this.porta.imagemDoRecorte(u, loja, caso, linha, {});
    const partes: Buffer[] = [];
    for await (const p of f.getStream()) partes.push(Buffer.from(p));
    return { bytes: Buffer.concat(partes), tipo: f.getHeaders().type as string };
  };
  asCameras = async (u: AuthUser, lojaId?: string, loja: string | null = onde(u)): Promise<any> => this.cameras.ver(u, loja, lojaId ? { lojaId } : {});
  osRecortes = (t = this.banco.T): Promise<any[]> =>
    this.banco.q(
      `select id::text as id, caso_id::text as caso, linha_id::text as linha, situacao, motivo, tentativa, farol_id::text as farol, no_farol, camera, canal, relogio_s, mime, bytes, largura, altura, conteudo,
              no_maximo::text as no_maximo, aberto_por::text as abriu, sozinho_em is not null as sozinho from caixa_recorte where tenant_id = $1 order by em, id`,
      [t],
    );
  /** A loja que o presidente ligou ao Farol; sem loja, a empresa inteira. */
  ligadaAoFarol = (loja: LojaDoTeste | null, o: Record<string, unknown> = {}, t = this.banco.T): Promise<string> =>
    this.banco.novo('integracao_token_loja', {
      id: randomUUID(), tenant_id: t, unidade_id: loja?.id ?? null, cliente: 'farol', prefixo: 'rgm_it_teste', token_hash: `hash-${randomUUID()}`, escopos: ['producao.ler'], autorizado_por: randomUUID(),
      autorizado_por_nome: 'Presidente do teste', autorizado_via: 'autorizacao_loja', ...o,
    });
  placa = (loja: LojaDoTeste, lugar = 'caixa', t = this.banco.T): Promise<string> =>
    this.banco.novo('dados_camera_placa', { id: randomUUID(), tenant_id: t, unidade_id: loja.id, lugar, posta_em: '2027-06-20' });
  /** O que a loja respondeu em Dados e câmeras: tem câmera, e por quantos dias o gravador guarda. */
  respondeu = async (loja: LojaDoTeste, guardaDias: number | null = 30, t = this.banco.T): Promise<void> => {
    await this.banco.q(`insert into dados_camera_loja (tenant_id, unidade_id, tem_camera, guarda_dias) values ($1, $2, true, $3)`, [t, loja.id, guardaDias]);
  };
  /** O aviso que a equipe confirmou, falando da câmera, lido por todos. */
  async avisoDaCamera(q: QuemMexe, texto = 'O presidente pode pedir a imagem da câmera, só da área do caixa, com o rosto apagado.', t = this.banco.T): Promise<string> {
    const id = await this.documento('A conferência do caixa', { conteudo: JSON.stringify({ texto }) }, t);
    for (const u of this.aEquipe(q)) await this.leu(u, id, 1, t);
    return id;
  }
  /** Tudo em ordem para pedir: a conferência ligada, a equipe ciente, o relatório, a placa no caixa e a loja no Farol. */
  async prontoParaORecorte(q: QuemMexe, loja: LojaDoTeste, t = this.banco.T): Promise<void> {
    await this.ligada({ ciencia_documento_id: await this.avisoDaCamera(q, undefined, t) }, t);
    await this.placa(loja, 'caixa', t);
    await this.ligadaAoFarol(loja, {}, t);
  }

  /** Tudo em ordem, com o aviso que conta disto, e "Pedir o recorte quando o caso nasce" ligado (desde o dia 1º, ou desde quando a prova disser). */
  async nasceComOCaso(q: QuemMexe, loja: LojaDoTeste, o: { desde?: string; texto?: string } = {}, t = this.banco.T): Promise<void> {
    await this.ligada({ ciencia_documento_id: await this.avisoDaCamera(q, o.texto ?? AVISO_A_EQUIPE.texto, t) }, t);
    await this.placa(loja, 'caixa', t);
    await this.ligadaAoFarol(loja, {}, t);
    await this.banco.q('insert into caixa_recorte_ajuste (tenant_id, pede_sozinho, pede_sozinho_em) values ($1, true, $2)', [t, o.desde ?? naLoja('2027-07-01', '00:00')]);
  }

  /** A conferência já ligada, com as duas partes prontas, desde o dia 1º. */
  async ligada(o: Record<string, unknown> = {}, t = this.banco.T): Promise<void> {
    await this.banco.q('delete from camera_foto_ajuste where tenant_id = $1', [t]);
    const campos = { tenant_id: t, caixa_ligado: true, caixa_ligado_em: naLoja('2027-07-01', '00:00'), impacto_ref: 'https://midia.exemplo.com/relatorio.pdf', impacto_nome: 'Relatório de impacto.pdf', impacto_em: naLoja('2027-06-30', '10:00'), ...o };
    const nomes = Object.keys(campos);
    await this.banco.q(`insert into camera_foto_ajuste (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(campos));
  }
  gravados = (t = this.banco.T): Promise<any[]> =>
    this.banco.q(
      `select id::text as id, sessao_id::text as turno, tipo, caixa, dia::text as dia, iguais, linhas, conversa, versao, total, fechado_em is not null as fechado, unidade_id::text as loja
         from caixa_caso where tenant_id = $1 order by dia, tipo, id`,
      [t],
    );
  doTurno = async (t: TurnoDoTeste, tipo: TipoDoCaso = 'cancela'): Promise<any> => (await this.gravados()).find((c) => c.id === idDoCaso(t.id, tipo)) ?? null;

  // ─── A loja ──────────────────────────────────────────────────────────────

  terminal(loja: LojaDoTeste, nome: string, o: Record<string, unknown> = {}, t = this.banco.T): Promise<string> {
    return this.banco.novo('equipamento', { tenant_id: t, unidade_id: loja.id, tipo: 'pdv', nome, token: randomUUID(), ...o });
  }
  /** O turno do caixa, já fechado: das 18:00 às 23:55. */
  async turno(loja: LojaDoTeste, terminal: string | null, dia: string, o: { de?: string; ate?: string | null; origem?: string; semLoja?: boolean; fechaEm?: string } = {}, t = this.banco.T): Promise<TurnoDoTeste> {
    const fecha = o.fechaEm ?? (o.ate === null ? null : naLoja(dia, o.ate ?? '23:55'));
    const id = await this.banco.novo('caixa_sessao', {
      tenant_id: t, unidade_id: o.semLoja ? null : loja.id, terminal_id: terminal, origem: o.origem ?? 'pdv', status: fecha ? 'fechada' : 'aberta', aberta_em: naLoja(dia, o.de ?? '18:00'), fechada_em: fecha,
      aberta_por_id: this.noCaixa, fechada_por_id: fecha ? this.noCaixa : null, turno_numero: 1,
    });
    return { id, loja, terminal, dia };
  }
  async produto(nome: string, t = this.banco.T): Promise<string> {
    const chave = `${t} ${nome}`;
    if (!this.produtos.has(chave)) this.produtos.set(chave, await this.banco.novo('produto', { tenant_id: t, nome, codigo: `C${this.produtos.size + 1}`, preco_venda: '10' }));
    return this.produtos.get(chave)!;
  }
  /** Uma venda do turno, como o balcão grava: a comanda, os itens e o que entrou no caixa. */
  async venda(turno: TurnoDoTeste, hora: string, o: VendaDoTeste = {}, t = this.banco.T): Promise<string> {
    const em = naLoja(turno.dia, hora);
    const itens = (o.itens ?? ['Burger da Casa']).map((i) => (typeof i === 'string' ? { nome: i } : i));
    const total = o.total ?? itens.reduce((s, i) => s + (i.preco ?? 10) * (i.quantidade ?? 1), 0);
    const paga = o.paga ?? true;
    const id = await this.banco.novo('comanda', {
      tenant_id: t, unidade_id: turno.loja.id, status: paga ? 'fechada' : 'aberta', aberta_em: em, fechada_em: paga ? em : null, aberta_por_id: o.por === undefined ? this.noCaixa : o.por, senha: o.pedido ? null : (o.numero ?? null),
      mesa: o.mesa ?? null, cliente: 'Cliente do teste', total: String(total), origem_equipamento_id: o.terminal === undefined ? turno.terminal : o.terminal, created_at: em, updated_at: em,
    });
    for (const i of itens)
      await this.banco.novo('comanda_item', {
        tenant_id: t, comanda_id: id, descricao: i.nome, quantidade: String(i.quantidade ?? 1), preco_unitario: String(i.preco ?? 10), produto_id: i.semCadastro ? null : await this.produto(i.nome, t),
        criado_por_id: this.noCaixa, created_at: em, updated_at: em,
      });
    if (o.pedido)
      await this.banco.novo('pedido_externo', {
        tenant_id: t, unidade_id: turno.loja.id, canal: o.pedido.canal ?? 'proprio', tipo: o.pedido.tipo ?? 'retirada', numero: o.pedido.numero ?? o.numero ?? null, comanda_id: id, status: 'confirmado', total: String(total),
        criado_em: em, updated_at: em,
      });
    if (paga)
      await this.banco.novo('lancamento_caixa', {
        tenant_id: t, unidade_id: turno.loja.id, tipo: 'entrada', categoria: 'venda', valor: String(total), forma: 'dinheiro', data: turno.dia, sessao_id: turno.id, comanda_id: id, criado_por_id: this.noCaixa, created_at: em,
      });
    return id;
  }
  pedidoDe = async (venda: string): Promise<string> => (await this.banco.q('select id::text as id from pedido_externo where comanda_id = $1', [venda]))[0].id;
  /** Cancela a venda, com o estorno no turno que recebeu (ou em outro, o de quem devolveu). */
  async cancela(venda: string, turno: TurnoDoTeste, hora: string, o: { por?: string | null; motivo?: string; estorno?: TurnoDoTeste | null } = {}, t = this.banco.T): Promise<string> {
    const em = naLoja(turno.dia, hora);
    const estorno = o.estorno === undefined ? turno : o.estorno;
    for (const l of await this.banco.q(`select id::text as id, valor from lancamento_caixa where comanda_id = $1 and estorno_de is null`, [venda]))
      if (estorno)
        await this.banco.novo('lancamento_caixa', {
          tenant_id: t, unidade_id: turno.loja.id, tipo: 'saida', categoria: 'estorno', valor: l.valor, forma: 'dinheiro', data: turno.dia, sessao_id: estorno.id, comanda_id: venda, estorno_de: l.id, criado_por_id: this.noCaixa, created_at: em,
        });
    await this.banco.q(`update comanda set status = 'cancelada', cancelada_em = $2, cancelada_por_id = $3, motivo_cancelamento = $4 where id = $1`, [
      venda, em, o.por === undefined ? this.noCaixa : o.por, o.motivo ?? 'Engano da Célia no balcão',
    ]);
    return venda;
  }
  /** Vende e cancela, sem nada que explique. */
  semMotivo = async (turno: TurnoDoTeste, hora: string, o: VendaDoTeste = {}, t = this.banco.T): Promise<string> => this.cancela(await this.venda(turno, hora, o, t), turno, hora, {}, t);
  /** `n` cancelamentos no turno, um por minuto, sem nada que explique. */
  async cancelamentos(turno: TurnoDoTeste, n: number, desde = 20, t = this.banco.T): Promise<string[]> {
    const saida: string[] = [];
    for (let i = 0; i < n; i++) saida.push(await this.semMotivo(turno, `${desde}:${String(i).padStart(2, '0')}`, { itens: [`Item ${i + 1}`], numero: 100 + i }, t));
    return saida;
  }
  /** O item tirado da comanda, como `VendasService.removerItem` escreve na trilha. */
  async tira(venda: string, nome: string, turno: TurnoDoTeste, hora: string, o: { antigo?: boolean; por?: string | null } = {}, t = this.banco.T): Promise<string> {
    const [i] = await this.banco.q('select id::text as id, produto_id::text as produto, quantidade, preco_unitario as preco from comanda_item where comanda_id = $1 and descricao = $2 order by created_at, id limit 1', [venda, nome]);
    await this.banco.q('delete from comanda_item where id = $1', [i.id]);
    const detalhe = { descricao: nome, comandaId: venda, justificativa: 'A Célia digitou errado', ...(o.antigo ? {} : { produtoId: i.produto, variacaoId: null, quantidade: Number(i.quantidade), precoUnitario: Number(i.preco) }) };
    await this.banco.novo('audit_log', {
      tenant_id: t, unidade_id: turno.loja.id, actor_id: o.por ?? this.noCaixa, actor_perfil: 'execucao', acao: 'removeu_item_comanda', entidade_tipo: 'comanda_item', entidade_id: i.id, detalhe: JSON.stringify(detalhe),
      created_at: naLoja(turno.dia, hora),
    });
    return i.id;
  }
  /** Põe um item numa comanda que já existe, na hora dita. */
  async poe(venda: string, item: ItemDoTeste, turno: TurnoDoTeste, hora: string, t = this.banco.T): Promise<void> {
    const i = typeof item === 'string' ? { nome: item } : item;
    const em = naLoja(turno.dia, hora);
    await this.banco.novo('comanda_item', {
      tenant_id: t, comanda_id: venda, descricao: i.nome, quantidade: String(i.quantidade ?? 1), preco_unitario: String(i.preco ?? 10), produto_id: i.semCadastro ? null : await this.produto(i.nome, t), created_at: em, updated_at: em,
    });
  }
  tipoDeSangria = (nome = 'Fornecedor', o: Record<string, unknown> = {}, t = this.banco.T): Promise<string> =>
    this.banco.novo('tipo_sangria', { id: randomUUID(), tenant_id: t, nome, grupo: 'outros', created_at: naLoja('2027-01-01', '00:00'), ...o });
  sangria(turno: TurnoDoTeste, hora: string, valor: number, o: Record<string, unknown> = {}, t = this.banco.T): Promise<string> {
    return this.banco.novo('lancamento_caixa', {
      tenant_id: t, unidade_id: turno.loja.id, tipo: 'saida', categoria: 'sangria', valor: String(valor), forma: 'dinheiro', data: turno.dia, sessao_id: turno.id, descricao: 'Diária da Célia', criado_por_id: this.noCaixa,
      created_at: naLoja(turno.dia, hora), ...o,
    });
  }
  chamado(pedido: string, tipo: string, dia: string, hora: string, t = this.banco.T): Promise<string> {
    const em = naLoja(dia, hora);
    return this.banco.novo('atendimento_chamado', { tenant_id: t, tipo, pedido_id: pedido, cliente: 'Cliente do teste', mensagem: 'veio errado', criado_em: em, atualizado_em: em });
  }
  impressoraParou(loja: LojaDoTeste, dia: string, de: string, ate: string | null, o: Record<string, unknown> = {}, t = this.banco.T): Promise<string> {
    return this.banco.novo('vigia_incidente', {
      tenant_id: t, unidade_id: loja.id, regra: 'impressora_parada', chave: `srv:x:impressora:${randomUUID()}`, gravidade: 'atencao', publico: 'loja', situacao: ate ? 'recuperado' : 'aberto', primeira_em: naLoja(dia, de),
      ultima_em: naLoja(dia, ate ?? '23:59'), fechado_em: ate ? naLoja(dia, ate) : null, ...o,
    });
  }
  /** A história daquele caixa: os turnos iguais, uma semana antes do outro, com tantos cancelamentos em cada um (o primeiro é o mais recente). */
  async historia(antes: TurnoDoTeste, quantos: readonly number[], t = this.banco.T): Promise<void> {
    for (const [i, n] of quantos.entries()) {
      const turno = await this.turno(antes.loja, antes.terminal, somarDias(antes.dia, -7 * (i + 1)), {}, t);
      await this.cancelamentos(turno, n, 20, t);
    }
  }

  // ─── A ciência da equipe ─────────────────────────────────────────────────

  documento = (titulo: string, o: Record<string, unknown> = {}, t = this.banco.T): Promise<string> =>
    this.banco.novo('documento_controlado', { tenant_id: t, tipo: 'comunicado', titulo, estado: 'vigente', versao: 1, conteudo: JSON.stringify({ texto: 'O que a equipe lê.' }), publicado_em: naLoja(HOJE, '08:00'), ...o });
  leu = (quem: AuthUser | string, documento: string, versao = 1, t = this.banco.T): Promise<string> =>
    this.banco.novo('ciencia', { tenant_id: t, colaborador_id: typeof quem === 'string' ? quem : quem.colaboradorId, documento_id: documento, versao, data: naLoja(HOJE, '09:00') });
  /** Todo mundo que tem de ler, menos o presidente. */
  aEquipe = (q: QuemMexe): AuthUser[] => [q.gerente, q.gerenteDoNorte, q.supervisora, q.cozinheira];
}
