import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { comprasProntasLigada } from '../../../common/compras-prontas';
import { chaveTelefone } from '../../../common/telefone-chave';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { ComprasPinService, faltaPin } from '../../compras-prontas/compras-pin.service';
import { type Loja as LojaDasCompras, naVezDaLoja } from '../../compras-prontas/compras-prontas.comum';
import { MandarDto } from '../../compras-prontas/dto/envio.dto';
import { DesfechoService } from '../../compras-prontas/envio/desfecho.service';
import { EntregaService, type Entregue, type ParaEntregar } from '../../compras-prontas/envio/entrega.service';
import { DE_PE, digitouEnviar, situacaoDoEnvio } from '../../compras-prontas/envio/envio';
import { type EnvioLido, lerEnvio, lerTentativa, lerUltimos, reservar } from '../../compras-prontas/envio/envio.banco';
import { envioNaTela, type MensagemNaTela, previaNaTela } from '../../compras-prontas/envio/envio.telas';
import { conferiuQueNaoChegou, fraseDeEnviar } from '../../compras-prontas/envio/envio.textos';
import type { Mandado } from '../../compras-prontas/envio/envios.service';
import { lerQuemPede, type Mensagem } from '../../compras-prontas/envio/mensagens';
import { lerOQueSai, type OQueSai } from '../../compras-prontas/envio/o-que-sai.leitura';
import { quemE, reservarNumeros } from '../../compras-prontas/rascunhos.banco';
import { conflito, type Executor, instante, linhas, listaPg, naoAchei, podeMudar, proibido, recusar } from '../../manutencao/manutencao.comum';
import { lerPelaPorta, type ResolverEnvioDto } from '../dto/manutencao-nuvem.dto';
import { linhaDaTrilha, type LojaNaNuvem, lojasNaNuvem, veValoresNa } from '../manutencao-nuvem.comum';
import { ehContatoNovo, type EmpresaDoCadastro, lerDoCadastro, lerQuemJaFez } from './empresas.leitura';
import type { EmpresaLida } from './orcamentos.leitura';
import { assuntoDoOrcamento, conferirTextoDoOrcamento, type ParaOPin, pedeOPin, porqueDoPin, porQueNaoPede, quantasDeCadaVez, textoDoOrcamento } from './orcamentos.regras';
import { COMPRAS_DESLIGADA, semResposta } from './orcamentos.tela';
import { acharOrcamento, type OrcamentoDePe } from './orcamentos-de-pe';
import { lerOrcamentoConfirmado } from './proposta-do-orcamento';

/**
 * A marca no rascunho numerado das compras (`compra_rascunho.dados`): o id da linha de `manutencao_orcamento_empresa`. O número é um só para
 * todas as mensagens da empresa; quem acha um rascunho pelo número sabe por aqui que é um orçamento da manutenção, e de qual empresa.
 */
export const MARCA_DO_ORCAMENTO = 'orcamentoDaManutencao';

const PEDE_O_PIN = 'Este envio pede o seu PIN de aprovação.';

interface Rascunho {
  id: string;
  numero: number;
  versao: number;
}
/** Uma empresa do orçamento com a mensagem numerada dela. */
interface Vai {
  empresa: EmpresaLida;
  rascunho: Rascunho;
}

/** O diálogo de mandar, no formato da prévia das compras: a tela usa as mesmas peças. O orçamento não compra nada: sem valor e sem teto. */
export interface PreviaDoOrcamento {
  tipo: 'orcamento';
  orcamentoId: string;
  /** O que a pessoa digita: "enviar 9". */
  frase: string;
  acao: 'mandar';
  porque: null;
  mensagens: MensagemNaTela[];
  valorCentavos: null;
  teto: null;
  pin: boolean;
  avisosDoPin: string[];
}

/** Um número que a pessoa disse, entre as mensagens das lojas dela. `daqui` nulo: é uma mensagem das compras. */
export interface NumeroAchado {
  numero: number;
  daqui: { orcamentoId: string; empresaId: string; lojaId: string } | null;
}

const comoAsCompras = (l: LojaNaNuvem): LojaDasCompras => ({ id: l.id, nome: l.nome, fuso: l.fuso, sozinha: false });

/**
 * MANDAR O PEDIDO DE ORÇAMENTO (M2; MT-6): pelo mesmo envio numerado das compras (`compras-prontas/envio`), como mais um tipo de mensagem. A
 * pessoa digita "enviar" e o número; para mais de uma empresa, para um contato novo ou que mudou, também o PIN de aprovação.
 *
 * A ordem é a de lá: o que ela viu, se já foi, o que impede, o PIN e a RESERVA do envio, na vez da loja; a rede vem depois do commit (V167), e
 * no que deu entra em seguida. Dois toques, ou a rede repetindo, não mandam duas vezes (V141, V149); resposta perdida é "não sei se foi", e
 * nada sai de novo sozinho (V142). Quem lê a resposta, repete a mensagem que falhou e conta os prazos também é o envio de lá.
 *
 * O que muda aqui é só de quem é a decisão: "Quem manda o pedido de orçamento" e "Quantas empresas de cada vez" são ajustes da manutenção.
 */
@Injectable()
export class OrcamentosEnvioService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly entrega: EntregaService,
    private readonly desfecho: DesfechoService,
    private readonly pin: ComprasPinService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Que PIN esta pessoa digita aqui, com a frase secreta dela. */
  pagina(u: AuthUser): ReturnType<ComprasPinService['pagina']> {
    return this.pin.pagina(u);
  }

  /** O diálogo de mandar: para quem vai, por onde, o texto e o que ela digita. Nada sai. É aqui que cada mensagem ganha o número dela. */
  async previa(u: AuthUser, unidade: string | null, id: string, empresas: readonly string[], agora = Date.now()): Promise<PreviaDoOrcamento> {
    this.exigirLigada();
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    const { loja } = (await acharOrcamento(this.db, u.tenantId, lojas, id)).de;
    const { o, para } = await naVezDaLoja(this.db, loja.id, async (tx) => {
      const x = await acharOrcamento(tx, u.tenantId, lojas, id, true);
      const vao = empresas.map((e) => this.aEmpresa(x, (l) => l.id === e.toLowerCase()));
      await this.exigirQueSai(tx, u, x, vao, agora);
      return this.montar(tx, u, x, await this.numerar(tx, u, x, vao, agora), agora);
    });
    const { frase, mensagens } = previaNaTela(o, true);
    return {
      tipo: 'orcamento',
      orcamentoId: id,
      frase,
      acao: 'mandar',
      porque: null,
      mensagens: mensagens.map(({ rascunhoId, numero, versao, fornecedor, canal, para: endereco, quem, onde, impede, emPdf, assunto, texto }) => ({
        rascunhoId, numero, versao, fornecedor, canal, para: endereco, quem, onde, impede, emPdf, assunto, texto, marcas: [],
      })),
      valorCentavos: null,
      teto: null,
      pin: pedeOPin(para),
      avisosDoPin: porqueDoPin(para),
    };
  }

  mandar(u: AuthUser, unidade: string | null, id: string, dto: MandarDto, agora = Date.now()): Promise<Mandado> {
    return this.fazer(u, unidade, id, dto, false, agora);
  }

  /**
   * A mensagem que o Mister mostrou e a pessoa confirmou na conversa, digitando "enviar" e o número (M4). O perfil, a loja e a confirmação se
   * conferem aqui dentro, e não na conversa (V169); vai o que ficou guardado quando ela viu, e o resto do caminho é o da tela. A que passou pelo
   * PIN de aprovação não o pede de novo; a que passou só pela frase, e agora pede o PIN, não vai.
   */
  async mandarPelaProposta(u: AuthUser, propostaId: string, agora = Date.now()): Promise<Mandado & { porEmail: boolean }> {
    const p = await lerOrcamentoConfirmado(this.db, u.tenantId, u.colaboradorId, propostaId);
    if (!p) throw conflito('Este pedido de orçamento não está confirmado por você.', 'NAO_CONFIRMADA');
    const feito = await this.fazer(u, p.loja, p.orcamentoId, lerPelaPorta(MandarDto, { enviar: p.frase, itens: p.itens, tentativa: p.tentativa }), p.comPin, agora);
    const sairam = await lerTentativa(this.db, u.tenantId, p.tentativa);
    return { ...feito, porEmail: sairam.some((e) => e.situacao === 'mandado' && e.canal === 'email') };
  }

  /** "Enviar 9", "o 9": estes números nas lojas desta pessoa. O número é um só para todas as mensagens da empresa. Nada é gravado. */
  async pelosNumeros(u: AuthUser, unidade: string | null, numeros: readonly number[], agora = Date.now()): Promise<NumeroAchado[]> {
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    if (!lojas.length || !numeros.length) return [];
    return linhas(
      await this.db.execute(sql`
        select r.numero, r.unidade_id::text as loja, e.id::text as empresa, e.orcamento_id::text as orcamento
          from compra_rascunho r left join manutencao_orcamento_empresa e on e.rascunho_id = r.id and e.tenant_id = r.tenant_id
         where r.tenant_id = ${u.tenantId}::uuid and r.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and r.numero = any(${listaPg(numeros.map(String))}::int[])
         order by r.numero`),
    ).map((r) => ({ numero: Number(r.numero), daqui: r.empresa ? { orcamentoId: String(r.orcamento), empresaId: String(r.empresa), lojaId: String(r.loja) } : null }));
  }

  /** `comOPin`: o PIN de aprovação já foi conferido na página do Mister. */
  private async fazer(u: AuthUser, unidade: string | null, id: string, dto: MandarDto, comOPin: boolean, agora: number): Promise<Mandado> {
    this.exigirLigada();
    if (dto.itens.some((i) => i.marcas)) recusar('itens: o pedido de orçamento não tem marcas.', 'SEM_MARCAS');
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    const antes = await acharOrcamento(this.db, u.tenantId, lojas, id);
    const { loja } = antes.de;
    const naTela = (envios: readonly EnvioLido[]) => envios.map((e) => envioNaTela(e, loja, new Date(agora), veValoresNa(u, loja)));

    const jaTinhaIdo = await this.jaFoi(this.db, u, loja, dto, agora);
    if (jaTinhaIdo) return { repetido: true, envios: naTela(jaTinhaIdo), avisos: [] };
    const rascunhos = await this.lerRascunhos(this.db, u.tenantId, dto.itens.map((i) => i.id));
    const numeros = this.oQueVai(antes, dto, rascunhos).map((v) => v.rascunho.numero);
    if (!digitouEnviar(dto.enviar, numeros)) recusar(`Para mandar, digite ${fraseDeEnviar(numeros)}.`, 'FRASE_ERRADA');

    // Tudo o que impede vem antes do PIN: a tentativa só se gasta com o resto certo.
    const { para: vaiPara } = await this.conferir(this.db, u, antes, dto, rascunhos, agora);
    const comPin = comOPin || pedeOPin(vaiPara);
    if (comPin && !comOPin) {
      if (!dto.pin) throw faltaPin(PEDE_O_PIN);
      await this.pin.conferir(u, 'mandar', dto.pin, ['presidente', 'gerente']);
    }
    const mandados = await naVezDaLoja(this.db, loja.id, async (tx) => {
      const x = await acharOrcamento(tx, u.tenantId, lojas, id, true);
      const chegouAntes = await this.jaFoi(tx, u, loja, dto, agora);
      if (chegouAntes) return { repetidos: chegouAntes, novos: [] };
      const { o, para } = await this.conferir(tx, u, x, dto, rascunhos, agora);
      // Outra mensagem saiu, ou o contato mudou, enquanto ela digitava, e este envio passou a pedir o PIN.
      if (pedeOPin(para) && !comPin) throw faltaPin(PEDE_O_PIN);
      const novos: { id: string; vai: ParaEntregar }[] = [];
      for (const [i, s] of o.saem.entries()) novos.push(await this.reservar(tx, u, loja, dto.tentativa, s, dto.itens[i].texto, o, agora));
      return { repetidos: null, novos };
    });
    if (mandados.repetidos) return { repetido: true, envios: naTela(mandados.repetidos), avisos: [] };

    const entregues = await this.entrega.entregarTodas(mandados.novos.map((n) => n.vai));
    const avisos = new Set<string>();
    for (const [i, n] of mandados.novos.entries())
      for (const a of await this.desfecho.aoMandar(u.tenantId, comoAsCompras(loja), n.id, entregues[i], new Date(agora))) avisos.add(a);
    const envios = await lerTentativa(this.db, u.tenantId, dto.tentativa);
    for (const e of envios) await this.anotar(u, 'mandou_pedido_de_orcamento', id, antes, e, { por: e.canal, situacao: e.situacao });
    return { repetido: false, envios: naTela(envios), avisos: [...avisos] };
  }

  /** "Não sei se foi": a pessoa conferiu com a empresa, e diz se ela recebeu. Vale também com o envio desligado depois. */
  async resolver(u: AuthUser, unidade: string | null, id: string, dto: ResolverEnvioDto, agora = Date.now()): Promise<Mandado> {
    if (!podeMudar(u)) throw proibido('Quem confere isto é o gerente da loja ou o presidente.', 'SEM_ACESSO');
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    const x = await acharOrcamento(this.db, u.tenantId, lojas, id);
    const { loja } = x.de;
    const e = await lerEnvio(this.db, u.tenantId, dto.envioId.toLowerCase());
    if (!e || !x.o.empresas.some((l) => l.rascunhoId === e.rascunhoId)) throw naoAchei('Mensagem não encontrada.', 'ENVIO_NAO_ENCONTRADO');
    const deu: Entregue = dto.recebeu ? { situacao: 'mandado', provedorId: null } : { situacao: 'nao_saiu', motivo: conferiuQueNaoChegou(u.nome ?? null) };
    const naDuvida = situacaoDoEnvio(e, new Date(agora)) === 'nao_sei';
    const { andou, avisos } = naDuvida
      ? await this.desfecho.gravar(u.tenantId, comoAsCompras(loja), e.id, deu, ['mandando', 'nao_sei'], new Date(agora))
      : { andou: false, avisos: [] };
    const depois = (await lerEnvio(this.db, u.tenantId, e.id)) ?? e;
    const envio = envioNaTela(depois, loja, new Date(agora), veValoresNa(u, loja));
    if (!andou && depois.situacao !== deu.situacao) throw conflito('Já se sabe no que deu esta mensagem. Confira a situação de agora.', 'ENVIO_RESOLVIDO', { envio });
    if (andou) await this.anotar(u, 'conferiu_pedido_de_orcamento', id, x, depois, { recebeu: dto.recebeu });
    return { repetido: !andou, envios: [envio], avisos };
  }

  // ───────────────────────────────────────────── as peças ───────────────────────────────

  private exigirLigada(): void {
    if (!comprasProntasLigada()) throw conflito(COMPRAS_DESLIGADA, 'COMPRAS_DESLIGADAS');
  }

  private aEmpresa(x: OrcamentoDePe, qual: (l: EmpresaLida) => boolean): EmpresaLida {
    const e = x.o.empresas.find(qual);
    if (!e) throw naoAchei('Esta empresa não está neste orçamento.', 'EMPRESA_NAO_ENCONTRADA');
    return e;
  }

  /** O mesmo toque de novo devolve no que deu o primeiro; o mesmo toque com outra mensagem é recusado. */
  private async jaFoi(ex: Executor, u: AuthUser, loja: LojaNaNuvem, dto: MandarDto, agora: number): Promise<EnvioLido[] | null> {
    const dela = await lerTentativa(ex, u.tenantId, dto.tentativa);
    if (!dela.length) {
      await this.exigirQueNaoFoi(ex, u, loja, dto.itens.map((i) => i.id), agora);
      return null;
    }
    const igual = (e: EnvioLido) =>
      e.lojaId === loja.id && dto.itens.some((i) => i.id.toLowerCase() === e.rascunhoId && i.versao === e.versao && i.canal === e.canal && i.para === e.para && i.texto === e.texto);
    if (dela.length === dto.itens.length && dela.every(igual)) return dela;
    throw conflito('Este toque já mandou outra mensagem. Feche, abra de novo e confira.', 'TENTATIVA_DIFERENTE');
  }

  /** Quem chegou depois vê o que já saiu. */
  private async exigirQueNaoFoi(ex: Executor, u: AuthUser, loja: LojaNaNuvem, rascunhos: readonly string[], agora: number): Promise<void> {
    const dePe = [...(await lerUltimos(ex, u.tenantId, rascunhos)).values()].filter((e) => DE_PE.includes(e.situacao));
    if (dePe.length)
      throw conflito('Esta mensagem já saiu, ou está saindo agora. Confira a situação dela.', 'JA_MANDADO', {
        envios: dePe.map((e) => envioNaTela(e, loja, new Date(agora), veValoresNa(u, loja))),
      });
  }

  /** O que impede de mandar, antes de olhar o texto e o contato: quem pede, o orçamento de pé, quantas de cada vez, e cada empresa. */
  private async exigirQueSai(ex: Executor, u: AuthUser, x: OrcamentoDePe, vao: readonly EmpresaLida[], agora: number): Promise<void> {
    const { loja } = x.de;
    const naoPede = porQueNaoPede(u, loja.nuvem.quemManda);
    if (naoPede) throw proibido(naoPede, 'NAO_MANDA');
    if (!x.vale) throw conflito('Este orçamento já acabou. Peça outro.', 'ORCAMENTO_ENCERRADO');
    const { quantasEmpresas } = loja.nuvem;
    if (vao.length > quantasEmpresas) recusar(quantasDeCadaVez(quantasEmpresas), 'EMPRESAS_DEMAIS');
    for (const e of vao) {
      if (!semResposta(e)) throw conflito(`${e.nome} já respondeu: a resposta está anotada aqui.`, 'JA_RESPONDEU');
      if (!e.fornecedorId) recusar(`${e.nome} não está em Cadastros › Fornecedores. Cadastre a empresa, ou copie o texto e mande você.`, 'SEM_CADASTRO');
    }
    await this.exigirQueNaoFoi(ex, u, loja, vao.flatMap((e) => e.rascunhoId ?? []), agora);
  }

  /** O rascunho numerado de cada empresa: nasce na primeira vez que alguém confere a mensagem, e fica sendo o dela. */
  private async numerar(tx: Executor, u: AuthUser, x: OrcamentoDePe, vao: readonly EmpresaLida[], agora: number): Promise<Vai[]> {
    const ja = await this.lerRascunhos(tx, u.tenantId, vao.flatMap((e) => e.rascunhoId ?? []));
    const sem = vao.filter((e) => !e.rascunhoId);
    if (sem.length) {
      const primeiro = await reservarNumeros(tx, u.tenantId, sem.length);
      const novos = sem.map((e, i) => ({ id: randomUUID(), numero: primeiro + i, fornecedor: e.fornecedorId, dados: { [MARCA_DO_ORCAMENTO]: e.id }, linha: e.id }));
      const lidos = sql`jsonb_to_recordset(${JSON.stringify(novos)}::jsonb) as n(id uuid, numero int, fornecedor uuid, dados jsonb, linha uuid)`;
      await tx.execute(sql`
        insert into compra_rascunho (id, tenant_id, unidade_id, fornecedor_id, tipo, numero, dados, conta_em, criado_em)
        select n.id, ${u.tenantId}::uuid, ${x.o.lojaId}::uuid, n.fornecedor, 'cotacao', n.numero, n.dados, ${instante(agora)}, ${instante(agora)} from ${lidos}`);
      await tx.execute(sql`
        update manutencao_orcamento_empresa e set rascunho_id = n.id from ${lidos}
         where e.id = n.linha and e.tenant_id = ${u.tenantId}::uuid and e.orcamento_id = ${x.o.id}::uuid`);
      for (const n of novos) ja.set(n.id, { id: n.id, numero: n.numero, versao: 1 });
      return vao.map((e) => ({ empresa: e, rascunho: ja.get(e.rascunhoId ?? novos.find((n) => n.linha === e.id)!.id)! }));
    }
    return vao.map((e) => ({ empresa: e, rascunho: ja.get(e.rascunhoId!)! }));
  }

  private async lerRascunhos(ex: Executor, tenantId: string, ids: readonly string[]): Promise<Map<string, Rascunho>> {
    if (!ids.length) return new Map();
    const lidos = linhas(
      await ex.execute(sql`select id::text as id, numero, versao from compra_rascunho where tenant_id = ${tenantId}::uuid and id = any(${listaPg(ids.map((i) => i.toLowerCase()))}::uuid[])`),
    );
    return new Map(lidos.map((r) => [String(r.id), { id: String(r.id), numero: Number(r.numero), versao: Number(r.versao) }]));
  }

  /** Cada item do corpo com a empresa dele, na ordem em que vieram. O rascunho que não é deste orçamento responde como o que não existe. */
  private oQueVai(x: OrcamentoDePe, dto: MandarDto, rascunhos: ReadonlyMap<string, Rascunho>): Vai[] {
    return dto.itens.map((i) => {
      const empresa = this.aEmpresa(x, (e) => e.rascunhoId === i.id.toLowerCase());
      const rascunho = rascunhos.get(i.id.toLowerCase());
      if (!rascunho) throw naoAchei('Esta empresa não está neste orçamento.', 'EMPRESA_NAO_ENCONTRADA');
      return { empresa, rascunho };
    });
  }

  /** Cada mensagem com quem a recebe e por onde, e o que decide se entra o PIN. */
  private async montar(ex: Executor, u: AuthUser, x: OrcamentoDePe, vao: readonly Vai[], agora: number): Promise<{ o: OQueSai; para: ParaOPin }> {
    const { loja } = x.de;
    const de = await lerQuemPede(ex, u.tenantId, loja.nome);
    const cadastro = await lerDoCadastro(ex, u.tenantId, vao.flatMap((v) => v.empresa.fornecedorId ?? []));
    const texto = textoDoOrcamento({ de, oQue: x.o.oQue, ate: x.o.ate, hoje: loja.hoje });
    const mensagens = vao.map(({ empresa, rascunho }): Mensagem => {
      const c: EmpresaDoCadastro | undefined = cadastro.get(empresa.fornecedorId!);
      return {
        tipo: 'cotacao',
        rascunhoId: rascunho.id,
        numero: rascunho.numero,
        versao: rascunho.versao,
        fornecedor: { id: empresa.fornecedorId!, nome: c?.nome ?? empresa.nome },
        assunto: assuntoDoOrcamento(de),
        texto,
        arquivo: `pedido-de-orcamento-${rascunho.numero}.pdf`,
        variaveis: [c?.contato || c?.nome || empresa.nome, de, `o pedido de orçamento nº ${rascunho.numero}`],
        valorCentavos: null,
        semPreco: [],
        marcas: new Map(),
        semMarca: [],
        conferir: (escrito) => conferirTextoDoOrcamento(x.o.oQue, escrito),
      };
    });
    const o = await lerOQueSai(ex, u, comoAsCompras(loja), mensagens, new Date(agora));
    const jaFez = await lerQuemJaFez(ex, u.tenantId);
    const nomes = (quais: (s: OQueSai['saem'][number]) => boolean): string[] => o.saem.filter(quais).map((s) => s.mensagem.fornecedor.nome);
    return { o, para: { quantas: o.saem.length, novos: nomes((s) => ehContatoNovo({ nome: s.recebe.nome, vendeu: s.recebe.vendeu > 0 }, jaFez)), mudaram: nomes((s) => s.mudou) } };
  }

  /** O que a pessoa manda contra o que vale agora, na ordem em que ela resolve. Nada é gravado aqui. */
  private async conferir(ex: Executor, u: AuthUser, x: OrcamentoDePe, dto: MandarDto, rascunhos: ReadonlyMap<string, Rascunho>, agora: number): Promise<{ o: OQueSai; para: ParaOPin }> {
    const vao = this.oQueVai(x, dto, rascunhos);
    await this.exigirQueSai(ex, u, x, vao.map((v) => v.empresa), agora);
    const { o, para } = await this.montar(ex, u, x, vao, agora);
    for (const [i, s] of o.saem.entries()) {
      const { nome } = s.mensagem.fornecedor;
      const pedido = dto.itens[i];
      if (s.mensagem.versao !== pedido.versao) throw conflito(`A mensagem a ${nome} mudou enquanto você olhava. Confira antes de mandar.`, 'ORCAMENTO_MUDOU');
      if (!s.via) throw conflito(`O Regem não tem por onde mandar a ${nome}. ${s.impede.join(' ')}`, 'SEM_CANAL', { impede: s.impede });
      if (s.via.canal !== pedido.canal || s.via.para !== pedido.para) throw conflito(`O contato de ${nome} mudou enquanto você olhava. Confira para quem vai.`, 'CONTATO_MUDOU');
      const porque = s.mensagem.conferir(pedido.texto);
      if (porque) recusar(porque, 'TEXTO_MUDOU');
    }
    return { o, para };
  }

  /** A linha do envio, com o que a pessoa leu: é ela que impede o segundo envio. */
  private async reservar(
    tx: Executor,
    u: AuthUser,
    loja: LojaNaNuvem,
    tentativa: string,
    s: OQueSai['saem'][number],
    texto: string,
    o: OQueSai,
    agora: number,
  ): Promise<{ id: string; vai: ParaEntregar }> {
    const { mensagem: m, recebe } = s;
    const { canal, para } = s.via!;
    const id = await reservar(
      tx,
      u.tenantId,
      loja.id,
      tentativa,
      loja.hoje,
      { rascunhoId: m.rascunhoId, fornecedor: recebe, versao: m.versao, canal, para, paraChave: canal === 'whatsapp' ? chaveTelefone(para) : null, assunto: m.assunto, texto, valorCentavos: null },
      new Date(agora),
      quemE(u),
    );
    return {
      id,
      vai: {
        id,
        tenantId: u.tenantId,
        canal,
        para,
        assunto: m.assunto,
        texto,
        arquivo: m.arquivo,
        responderPara: canal === 'email' ? o.canais.meuEmail : null,
        loja: canal === 'whatsapp' ? { tipo: o.canais.loja.tipo === 'cloud' ? 'cloud' : 'qr', naConversa: s.naConversa, variaveis: m.variaveis } : null,
      },
    };
  }

  /** Depois da rede: a mensagem já foi, e a trilha nunca derruba a resposta. Sem o endereço e sem o texto. */
  private anotar(u: AuthUser, acao: string, id: string, x: OrcamentoDePe, e: EnvioLido, detalhe: Record<string, unknown>): Promise<void> {
    return this.auditoria.registrar(
      linhaDaTrilha(u, { lojaId: e.lojaId, entidade: 'manutencao_orcamento', id, acao, detalhe: { [x.de.que]: x.de.nome, numero: e.numero, empresa: e.fornecedor.nome, ...detalhe } }),
    );
  }
}
