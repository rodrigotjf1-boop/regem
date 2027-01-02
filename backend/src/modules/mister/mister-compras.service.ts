import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { horaNoFuso } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { agoraNaLoja, instanteNaLoja, linhas, listaPg, semOsDados, UUID } from '../compras-prontas/compras-prontas.comum';
import { ComprasPinService } from '../compras-prontas/compras-pin.service';
import { CotacoesService } from '../compras-prontas/cotacao/cotacoes.service';
import { DiferencasService } from '../compras-prontas/entregas/diferencas.service';
import { FornecedoresDasComprasService } from '../compras-prontas/entregas/fornecedores.service';
import { mesmosNumeros } from '../compras-prontas/envio/envio';
import type { PreviaDoEnvio } from '../compras-prontas/envio/envio.telas';
import { EnviosService } from '../compras-prontas/envio/envios.service';
import { PedidosProntosService } from '../compras-prontas/pedidos-prontos.service';
import { PrecosService } from '../compras-prontas/precos.service';
import { quandoPorExtenso } from '../compras-prontas/quanto-pedir.textos';
import { ModuloService } from '../modulo/modulo.service';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { enderecoDoApp } from './link-de-conferencia';
import {
  aContaDoPedido, avisoDasComprasLigado, botoesDasCompras, comprasPodeIrA, ehAvisoDasCompras, ehAvisoDoPrato, leitorDoEscopo, lerBotaoDoAviso, TEXTOS_DO_AVISO_DAS_COMPRAS as A,
  type AcaoDoAviso, type AssuntoDasCompras as AssuntoDoAviso, type TipoDasCompras,
} from './mister-avisos-compras';
import {
  comONomeTodo, dito, ficaComOPresidente, mostrada, oQueDisse, osNumeros, peloNome, qualCobranca, qualCotacao, qualDeles, qualDiferenca, qualFornecedor, qualPedido, qualPreco, umaCotacao, umaDiferenca,
  umFornecedor, umPedido, umPreco, type Dito, type Onde,
} from './mister-compras-conversa';
import {
  ASSUNTOS_DAS_COMPRAS, FERRAMENTA_DAS_COMPRAS, TIPOS_DE_MENSAGEM, type AssuntoDasCompras, type FerramentaDasCompras, type TipoDeMensagem,
} from './mister-compras-ferramentas';
import {
  botaoDePedir, desfechoDeMandar, lerEnviar, mensagemMostrada, minuscula, mostreiOMesmo, oAvisoMostrou, oQueMostrei, osRascunhos, oUltimoPedido, podeMandarAoFornecedor, podeVerAsCompras,
  porQueNaoVai, porQueOPinNaConversa, PRAZO_DA_FRASE_MIN, PRAZO_DO_PIN_MIN, PREFIXO_DAS_COMPRAS, PROCEDIMENTO_DE_MANDAR, quantoFoiDito, QUEM_MANDA_AO_FORNECEDOR,
  QUEM_VE_AS_COMPRAS, QUEM_VE_VALORES, resumoDeMandar, TEXTOS_DAS_COMPRAS as T, type PropostaDeMandar,
} from './mister-compras';
import { motivoDaTela, usuarioDaTela } from './mister-contas.service';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { comMotivo, motivoDoPerfil, MOTIVO_DO_PIN } from './mister-motivo';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';
import { gerenciaRecebe, presidenteRecebe } from './presidente-recebe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS COMPRAS E OS FORNECEDORES PELO MISTER (fase F5; os textos e as regras em `mister-compras.ts`, a forma dos dados em `mister-compras-conversa.ts`).
// Fala com os mesmos serviços da tela, como a pessoa: a loja dela, o papel dela, os valores que ela vê e as mesmas recusas.
//
//  • Só na nuvem e com `COMPRAS_PRONTAS` ligada. A IA consulta e prepara; quem manda é a pessoa, digitando "enviar" e o número, e quem lê a
//    frase é o código, antes da IA.
//  • O que a pessoa viu fica na proposta, e só isso vai: `EnviosService.mandarPelaProposta` confere a chave, o perfil, a loja e a confirmação.
//  • O que o fornecedor escreveu é dado (CF-9): não muda cadastro, não fecha preço e não manda nada.
//  • Cada chamada tem um instante só, `agora`: o que se leu, a hora dita e o que se mandou falam do mesmo momento.

type Dados = Record<string, unknown>;
type Loja = { atual: string | null; nome: string };
type Vinculo = QuemTocou['vinculos'][number];
type Procedimento = { id: string; tenantId: string; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null };
type Desfecho = { feita: boolean; texto: string };
/** Os rascunhos que a mensagem leva, ou o que a IA precisa saber antes. */
type Quais = { ids: string[]; unidade: string | null } | { dados: Dados };
/** A proposta que espera a frase ou o PIN, ou que já anda. */
type Aberta = { id: string; nivel: string; situacao: string; venceEm: string; parametros: PropostaDeMandar };
/** O aviso em que a pessoa tocou, como está agora. */
type AvisoTocado = { id: string; tenantId: string; unidadeId: string; tipo: string; chave: string; aberto: boolean; dados: any };
/** Calar o aviso e abrir a tela não mostram nem mudam nada: não esperam o PIN da sessão. */
const SEM_O_PIN: readonly AcaoDoAviso[] = ['agoranao', 'abrir'];

const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
const nao = (texto: string): Desfecho => ({ feita: false, texto });
const nomes = (lista: readonly { nome: string }[]): string[] => lista.slice(0, 20).map((f) => f.nome);
/** A mensagem mudou depois que a pessoa a viu: nada saiu, e ela vê de novo. */
const MUDOU = ['FALTA_PIN', 'RASCUNHO_MUDOU', 'MENSAGEM_MUDOU', 'COTACAO_MUDOU', 'CONTATO_MUDOU', 'TEXTO_MUDOU'];

@Injectable()
export class MisterComprasService implements OnModuleInit {
  private readonly logger = new Logger('MisterCompras');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly entrada: MisterEntradaService,
    private readonly numero: MisterNumeroService,
    private readonly pedidos: PedidosProntosService,
    private readonly precos: PrecosService,
    private readonly cotacoes: CotacoesService,
    private readonly diferencas: DiferencasService,
    private readonly fornecedores: FornecedoresDasComprasService,
    private readonly envios: EnviosService,
    private readonly pin: ComprasPinService,
    private readonly modulos: ModuloService,
    private readonly preferencia: MisterPreferenciaService,
  ) {}

  onModuleInit(): void {
    this.entrada.registrarBotao(PREFIXO_DAS_COMPRAS, (botaoId, quem) => this.tocar(botaoId, quem));
    this.entrada.registrarEnviar('compras', (texto, quem) => this.enviar(texto, quem));
    this.propostas.registrarCompras((p) => this.executar(p));
    this.ferramentas.registrarCompras((nome, e, en, loja) => this.atender(nome, e, en, loja));
  }

  // ── o que a IA chama ─────────────────────────────────────────────────────────────────

  /** A chave, a sessão com PIN e o perfil, nesta ordem; depois, a consulta ou a mensagem. A recusa da tela é dita como ela é. */
  async atender(nome: FerramentaDasCompras, e: EscopoDoMister, en: Dados, loja: Loja, agora = new Date()): Promise<ResultadoDaFerramenta> {
    const consulta = nome === FERRAMENTA_DAS_COMPRAS;
    if (!comprasProntasLigada()) return recusa(T.desligadas);
    if (e.pinPendente) return comMotivo(T.pedeOPin, MOTIVO_DO_PIN);
    if (consulta ? !podeVerAsCompras(e) : !podeMandarAoFornecedor(e))
      return consulta ? comMotivo(T.semVer, motivoDoPerfil(QUEM_VE_AS_COMPRAS)) : comMotivo(T.semMandar, motivoDoPerfil(QUEM_MANDA_AO_FORNECEDOR));
    try {
      return await (consulta ? this.consultar(e, en, loja, agora) : this.mostrar(e, en, loja, agora));
    } catch (err) {
      const motivo = motivoDaTela(err);
      // O erro do banco traz a consulta com os dados: nem o log nem a IA os recebem.
      if (!motivo) this.logger.error(`${nome} não respondeu: ${semOsDados(err)}`);
      return recusa(motivo?.frase ?? T.naoLi);
    }
  }

  private async consultar(e: EscopoDoMister, en: Dados, loja: Loja, agora: Date): Promise<ResultadoDaFerramenta> {
    const assunto = ASSUNTOS_DAS_COMPRAS.find((a) => a === en.assunto);
    if (!assunto) return recusa(`Diga o assunto: ${ASSUNTOS_DAS_COMPRAS.join(', ')}.`);
    if (!e.verValores && (assunto === 'precos' || assunto === 'cotacoes')) return comMotivo(T.semValores, motivoDoPerfil(QUEM_VE_VALORES));
    return { ok: true, dados: await this.ler(assunto, e, en, loja, agora) };
  }

  private onde = (loja: Loja, agora: Date): Onde => ({ loja: loja.nome, lidoAs: horaNoFuso(agora) });
  private varias = (e: EscopoDoMister, loja: Loja): boolean => !loja.atual && e.lojas.length > 1;

  private async ler(assunto: AssuntoDasCompras, e: EscopoDoMister, en: Dados, loja: Loja, agora: Date): Promise<Dados> {
    const u = usuarioDaTela(e);
    const onde = this.onde(loja, agora);
    const varias = this.varias(e, loja);
    const d = oQueDisse(en);
    switch (assunto) {
      case 'pedidos': {
        const q = qualPedido(await this.pedidos.listar(u, loja.atual, agora), d, onde, varias);
        return 'um' in q ? umPedido(await this.pedidos.ver(u, loja.atual, q.um.id, agora), onde, d.insumo) : q.dados;
      }
      case 'precos': {
        const q = qualPreco(await this.precos.listar(u, loja.atual, agora), d, onde);
        return 'um' in q ? umPreco(await this.precos.ver(u, loja.atual, q.um.itemId, agora), onde) : q.dados;
      }
      case 'cotacoes': {
        const q = qualCotacao((await this.cotacoes.listar(u, loja.atual, agora)).cotacoes, d, onde, varias);
        return 'um' in q ? umaCotacao(await this.cotacoes.ver(u, loja.atual, q.um.id, agora), onde) : q.dados;
      }
      case 'diferencas': {
        const q = qualDiferenca(await this.diferencas.listar(u, loja.atual, agora), d, onde, varias);
        return 'um' in q ? umaDiferenca(await this.diferencas.ver(u, loja.atual, q.um.id, agora), onde) : q.dados;
      }
      default: {
        const q = qualFornecedor(await this.fornecedores.listar(u, loja.atual, agora), d, onde);
        return 'um' in q ? umFornecedor(await this.fornecedores.ver(u, loja.atual, q.um.id, agora), onde) : q.dados;
      }
    }
  }

  // ── a mensagem: preparar e mostrar ────────────────────────────────────────────────────

  private async mostrar(e: EscopoDoMister, en: Dados, loja: Loja, agora: Date): Promise<ResultadoDaFerramenta> {
    const tipo = TIPOS_DE_MENSAGEM.find((t) => t === en.tipo);
    if (!tipo) return recusa(`Diga o tipo da mensagem: ${TIPOS_DE_MENSAGEM.join(', ')}.`);
    const u = usuarioDaTela(e);
    const numeros = osNumeros(en.numeros);
    const quais = numeros.length ? await this.pelosNumeros(u, loja.atual, numeros) : await this.peloQueDisse(e, u, tipo, en, loja, agora);
    return 'dados' in quais ? { ok: !('erro' in quais.dados), dados: quais.dados } : this.mostrarEstes(e, u, quais.ids, quais.unidade, null, agora);
  }

  /** Na ordem em que a pessoa disse. O que ela não vê é como o que não existe; o de lojas diferentes, a porta recusa. */
  private async pelosNumeros(u: AuthUser, unidade: string | null, numeros: readonly number[]): Promise<Quais> {
    const achados = await this.envios.acharPelosNumeros(u, unidade, numeros);
    const deles = numeros.flatMap((n) => achados.find((r) => r.numero === n) ?? []);
    if (deles.length < numeros.length) return { dados: { erro: T.naoAchei(numeros.filter((n) => !deles.some((r) => r.numero === n))) } };
    return { ids: deles.map((r) => r.id), unidade: deles.every((r) => r.lojaId === deles[0].lojaId) ? deles[0].lojaId : unidade };
  }

  private async peloQueDisse(e: EscopoDoMister, u: AuthUser, tipo: TipoDeMensagem, en: Dados, loja: Loja, agora: Date): Promise<Quais> {
    const onde = this.onde(loja, agora);
    const varias = this.varias(e, loja);
    const d: Dito = { ...oQueDisse(en), numero: null };
    switch (tipo) {
      case 'pedido': {
        const q = qualPedido(await this.pedidos.listar(u, loja.atual, agora), d, onde, varias, true);
        return 'um' in q ? { ids: [q.um.id], unidade: q.um.loja.id } : q;
      }
      case 'cobranca':
        return this.aCobranca(u, loja, onde, varias, d, agora);
      case 'cotacao':
        // A cotação é de uma loja: a quantidade, a entrega e quem vende mudam de uma para a outra.
        return varias ? { dados: { erro: T.qualLoja(nomes(e.lojas)) } } : this.aCotacao(e, u, loja, onde, d.insumo, dito(en.quantidade), en.aQuem, agora);
      default: {
        if (!d.fornecedor) return { dados: { erro: 'Diga de qual fornecedor.' } };
        const q = qualFornecedor(await this.fornecedores.listar(u, loja.atual, agora), d, onde, true);
        return 'um' in q ? this.oRecado(u, loja.atual, q.um.id, tipo, dito(en.hora), agora) : q;
      }
    }
  }

  /** O recado escrito pelo Regem, como o botão da gaveta do fornecedor o escreve. Sem a hora, a que a tela propõe. */
  private async oRecado(u: AuthUser, unidade: string | null, id: string, tipo: 'licenca' | 'outra_hora', hora: string | null, agora: Date): Promise<Quais> {
    if (tipo === 'licenca') return { ids: [(await this.fornecedores.prepararRecado(u, unidade, id, { recado: 'licenca' }, agora)).id], unidade };
    const pede = hora ?? (await this.fornecedores.ver(u, unidade, id, agora)).outraHora?.proposta;
    if (!pede) return { dados: { erro: 'Este fornecedor não tem hora combinada, ou não costuma atrasar. A hora se diz em Cadastros › Fornecedores, em "Quando entrega".' } };
    return { ids: [(await this.fornecedores.prepararRecado(u, unidade, id, { recado: 'hora', pede }, agora)).id], unidade };
  }

  private async aCobranca(u: AuthUser, loja: Loja, onde: Onde, varias: boolean, d: Dito, agora: Date): Promise<Quais> {
    const q = qualCobranca(await this.diferencas.listar(u, loja.atual, agora), d, onde, varias);
    if ('dados' in q) return q;
    for (const x of q.um) {
      const { rascunho } = await this.diferencas.ver(u, x.loja.id, x.id, agora);
      if (rascunho) return { ids: [rascunho.id], unidade: x.loja.id };
    }
    return { dados: { erro: T.semCobranca } };
  }

  /** A cotação deste insumo: a que está aberta, com o que falta mandar, ou uma nova, como o "Pedir cotação" da tela. */
  private async aCotacao(e: EscopoDoMister, u: AuthUser, loja: Loja, onde: Onde, insumo: string | null, quantidade: string | null, para: unknown, agora: Date): Promise<Quais> {
    if (!e.verValores) return { dados: { erro: T.semValores } };
    if (!insumo) return { dados: { erro: 'Diga qual insumo cotar.' } };
    const l = await this.precos.listar(u, loja.atual, agora);
    const deles = peloNome(l.precos, (p) => p.nome, insumo);
    if (deles.length > 1) return { dados: qualDeles(nomes(deles), onde) };
    if (!deles.length) return { dados: { erro: T.semInsumo(insumo) } };
    return this.cotar(u, loja.atual, deles[0].itemId, onde, quantidade, para, agora);
  }

  private async cotar(u: AuthUser, unidade: string | null, itemId: string, onde: Onde, quantidade: string | null, para: unknown, agora: Date): Promise<Quais> {
    const p = await this.cotacoes.preparar(u, unidade, itemId, agora);
    if (p.aberta) {
      const c = await this.cotacoes.ver(u, unidade, p.aberta, agora);
      return c.porMandar ? { ids: c.porMandar.ids, unidade: c.loja.id } : { dados: { jaMandada: 'As mensagens desta cotação já foram.', ...umaCotacao(c, onde) } };
    }
    const quanto = quantidade === null ? p.quantidade : quantoFoiDito(quantidade, p.unidade);
    if (quanto === null)
      return { dados: { erro: `Pergunte quanto cotar de ${p.produto.nome}, em ${p.embalagem}${p.inteira ? ' (número inteiro)' : ''}, e chame de novo com a quantidade.` } };

    const todos = [...p.fornecedores, ...p.outros];
    const pedidos = (Array.isArray(para) ? para : []).flatMap((x) => dito(x) ?? []).map((nome) => ({ nome, achados: comONomeTodo(todos, (f) => f.nome, nome) }));
    const deSempre = p.fornecedores.filter((f) => f.marcado);
    const errado = pedidos.find((q) => q.achados.length !== 1);
    if (errado) return { dados: errado.achados.length ? qualDeles(nomes(errado.achados), onde) : { erro: `Não achei um fornecedor com o nome "${errado.nome}".`, fornecedores: nomes(todos) } };
    const aQuem = [...new Set(pedidos.length ? pedidos.map((q) => q.achados[0].id) : deSempre.map((f) => f.id))];
    // O preço só de quem já vende não se compara com nada: havendo outros no cadastro, a pessoa diz a quem mais pedir.
    if (!aQuem.length || (!pedidos.length && aQuem.length === 1 && todos.length > 1))
      return {
        dados: {
          erro: `${aQuem.length ? `Só ${deSempre[0].nome} vende ${p.produto.nome} para a loja. ` : ''}Pergunte a quais fornecedores pedir o preço de ${p.produto.nome} (até ${p.ate}) e chame de novo com os nomes.`,
          fornecedores: nomes(todos),
        },
      };
    if (aQuem.length > p.ate) return { dados: { erro: `A loja cota com até ${p.ate} fornecedores por vez. O presidente muda isso em Configurações › Compras.` } };
    const c = await this.cotacoes.criar(u, unidade, { itemId: p.produto.id, quantidade: quanto, unidade: p.unidade, fornecedores: aQuem, chave: randomUUID() }, agora);
    return { ids: c.porMandar?.ids ?? [], unidade: c.loja.id };
  }

  /** Mostra a mensagem como ela vai sair, e guarda o que a pessoa viu. `antes`: por que ela está vendo de novo. */
  private async mostrarEstes(e: EscopoDoMister, u: AuthUser, ids: readonly string[], unidade: string | null, antes: string | null, agora: Date): Promise<ResultadoDaFerramenta> {
    const previa = await this.envios.previa(u, unidade, { itens: ids.map((id) => ({ id })) }, agora);
    if (previa.acao === 'pedir') return this.oferecerOPresidente(e, previa);
    const porque = porQueNaoVai(previa);
    if (porque) return recusa(porque);
    const numeros = previa.mensagens.map((m) => m.numero);
    const [{ lojaId }] = await this.envios.acharPelosNumeros(u, unidade, numeros);
    if (!(await this.guardar(e, this.oQueFica(e, lojaId, previa), 'botao'))) return recusa(T.emAndamento);
    const loja = e.lojas.length > 1 ? (e.lojas.find((l) => l.id === lojaId)?.nome ?? null) : null;
    return {
      ok: true, dados: mostrada(numeros, previa.mensagens.map((m) => m.fornecedor.nome)),
      mensagens: [{ ...mensagemMostrada(previa, loja, antes), chave: `compras:${ids.join()}` }],
    };
  }

  /** O pedido que o gerente não manda: o motivo, e o botão de pedir ao presidente. Pela conexão por QR Code não há botão. */
  private async oferecerOPresidente(e: EscopoDoMister, p: PreviaDoEnvio): Promise<ResultadoDaFerramenta> {
    const [m] = p.mensagens;
    const porque = p.porque ?? 'Quem manda é o presidente.';
    if (!e.naTela && (await this.numero.semJanela())) return recusa(`${porque} ${T.pedirPelaTela}`);
    return {
      ok: true, dados: ficaComOPresidente(porque),
      mensagens: [{ texto: `${osRascunhos([m.numero], true)}, para ${m.fornecedor.nome}: ${minuscula(porque)}`, botoes: [botaoDePedir(m.rascunhoId, m.versao)], chave: `compras:${m.rascunhoId}` }],
    };
  }

  /** O que a pessoa viu: é isto, e só isto, que a proposta autoriza. */
  private oQueFica = (e: EscopoDoMister, loja: string, p: PreviaDoEnvio): PropostaDeMandar => ({
    colaboradorId: e.colaboradorId, nivel: e.nivel, loja, tipo: p.tipo, numeros: p.mensagens.map((m) => m.numero), frase: p.frase, itens: oQueMostrei(p), resumo: resumoDeMandar(p),
    valorCentavos: p.valorCentavos,
  });

  /** Uma proposta por pessoa e por conjunto de rascunhos: mostrar o que mudou troca a que esperava. Nula: a mensagem já está saindo. */
  private guardar(e: Pick<EscopoDoMister, 'tenantId'>, par: PropostaDeMandar, nivel: 'botao' | 'pin'): Promise<{ id: string; venceEm: string | Date } | null> {
    const chave = uuidDeChave('mister:compras:', e.tenantId, ':', par.colaboradorId, ':', par.itens.map((i) => i.id).sort().join());
    return this.propostas.gravarDaConversa(e.tenantId, par.loja, chave, PROCEDIMENTO_DE_MANDAR, nivel, par as unknown as Dados, nivel === 'pin' ? PRAZO_DO_PIN_MIN : PRAZO_DA_FRASE_MIN);
  }

  // ── "enviar 4", digitado ─────────────────────────────────────────────────────────────

  /** A frase digitada, antes da IA. Falso: não é resposta às compras, e a mensagem segue o caminho de sempre. */
  async enviar(textoDela: string, quem: QuemTocou, agora = new Date()): Promise<boolean> {
    const numeros = lerEnviar(textoDela);
    const [v] = quem.vinculos;
    if (!numeros || !v || !comprasProntasLigada()) return false;
    const pedi = oUltimoPedido(await this.oQuePediParaDigitar(v), numeros);
    if (!pedi) return false;
    try {
      const r = await this.aoEnviar(numeros, pedi, v, quem, agora);
      return r === null || this.dizer(quem.telefone, r);
    } catch (err) {
      return this.dizer(quem.telefone, this.oQueDeuErrado(err, 'o "enviar" digitado'));
    }
  }

  /** `pedi`: a mensagem que pediu a frase. Nulo: a resposta já saiu (o link do PIN, a mensagem mostrada de novo, o que deu). */
  private async aoEnviar(numeros: readonly number[], pedi: string, v: Vinculo, quem: QuemTocou, agora: Date): Promise<string | null> {
    const p = await this.aberta(v, numeros);
    if (p && p.situacao !== 'proposta') return T.emAndamento;
    if (p?.nivel === 'pin') return T.faltaSoOPin(horaNoFuso(new Date(p.venceEm)));
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || !podeMandarAoFornecedor(e)) return T.semMandar;
    // No WhatsApp, espera o PIN da sessão. A tela já é a pessoa dentro do Regem.
    if (quem.wamid && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return null;

    const u = usuarioDaTela(e);
    const quais = await this.pelosNumeros(u, e.presa, numeros);
    if ('dados' in quais) return String(quais.dados.erro);
    const previa = await this.envios.previa(u, quais.unidade, { itens: quais.ids.map((id) => ({ id })) }, agora);
    const viu = p ? mostreiOMesmo(p.parametros.itens, oQueMostrei(previa)) : oAvisoMostrou(pedi, previa);
    if (previa.acao !== 'mandar' || porQueNaoVai(previa) || !viu || !quais.unidade)
      return this.mostrarDeNovo({ ...e, naTela: !quem.wamid }, u, quais, p ? T.mudou : T.confira, v, quem.telefone, agora);

    const par = p?.parametros ?? this.oQueFica(e, quais.unidade, previa);
    if (previa.pin && (await this.pin.pagina(e)).tipo === 'criar') return T.semPin(par.frase);
    const pronta = await this.guardar(e, par, previa.pin ? 'pin' : 'botao');
    if (!pronta) return T.emAndamento;
    if (previa.pin) {
      await this.propostas.enviarLink(pronta.id, e.colaboradorId, quem.telefone, T.link(par.resumo, porQueOPinNaConversa(previa), horaNoFuso(new Date(pronta.venceEm))));
      return null;
    }
    const foi = await this.propostas.autorizarPelaFrase(pronta.id, { tenantId: e.tenantId, colaboradorId: e.colaboradorId, nivel: e.nivel, telefone: quem.telefone, naTela: !quem.wamid });
    return foi ? null : T.emAndamento;
  }

  /** A mensagem inteira, como está agora, ou por que ela não sai. */
  private async mostrarDeNovo(e: EscopoDoMister, u: AuthUser, q: { ids: string[]; unidade: string | null }, antes: string | null, v: Vinculo, telefone: string, agora: Date): Promise<string | null> {
    const r = await this.mostrarEstes(e, u, q.ids, q.unidade, antes, agora);
    if (!r.mensagens?.length) return String(r.dados.erro ?? T.falhou);
    const deQuem = { tenantId: v.tenantId, unidadeId: v.unidadeId, colaboradorId: v.colaboradorId, tipo: 'resposta' as const };
    for (const { texto, botoes, memoria } of r.mensagens) await this.numero.enviar(telefone, { texto, ...(botoes ? { botoes } : {}) }, { ...deQuem, ...(memoria ? { texto: memoria } : {}) });
    return null;
  }

  /** A proposta mais nova desta pessoa com estes números, que espera ou que já anda. */
  private async aberta(v: Vinculo, numeros: readonly number[]): Promise<Aberta | null> {
    const abertas = linhas(
      await this.db.execute(sql`
        select id::text as id, nivel, situacao, to_char(vence_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "venceEm", parametros
          from mister_proposta
         where tenant_id = ${v.tenantId}::uuid and procedimento = ${PROCEDIMENTO_DE_MANDAR} and parametros ->> 'colaboradorId' = ${v.colaboradorId}
           and (situacao in ('autorizada', 'executando') or (situacao = 'proposta' and vence_em > now()))
         order by criada_em desc, id limit 50`),
    ) as Aberta[];
    return abertas.find((p) => mesmosNumeros(numeros, p.parametros?.numeros ?? [])) ?? null;
  }

  /** O que o Mister disse a esta pessoa com a palavra "enviar", no WhatsApp e na tela, da mais nova para a mais antiga. */
  private async oQuePediParaDigitar(v: Vinculo): Promise<string[]> {
    return linhas(
      await this.db.execute(sql`
        select texto from (
          select texto, enviada_em as em from mister_enviada
           where tenant_id = ${v.tenantId}::uuid and colaborador_id = ${v.colaboradorId}::uuid and enviada_em > now() - interval '24 hours' and texto ~* '\\menviar\\M'
          union all
          select texto, em from mister_tela
           where tenant_id = ${v.tenantId}::uuid and colaborador_id = ${v.colaboradorId}::uuid and de = 'mister' and em > now() - interval '24 hours' and texto ~* '\\menviar\\M') x
         order by em desc limit 20`),
    ).map((l) => String(l.texto ?? ''));
  }

  // ── depois da frase, ou do PIN ────────────────────────────────────────────────────────

  async executar(p: Procedimento, agora = new Date()): Promise<Desfecho> {
    const par = (p.parametros ?? {}) as Partial<PropostaDeMandar>;
    if (!p.autorizadaPor || p.autorizadaPor !== String(par.colaboradorId ?? '')) return nao(T.soDeQuemPediu);
    const e = await this.ferramentas.escopoDaTela(p.tenantId, p.autorizadaPor);
    if (!e || !podeMandarAoFornecedor(e)) return nao(T.mudouOAcesso);
    try {
      const r = await this.envios.mandarPelaProposta(usuarioDaTela(e), p.id, agora);
      const avisa = !!r.responderAte && (await this.recebem(e, par.loja ?? null, 'compra_resposta'));
      return desfechoDeMandar(r.envios, r.avisos, { avisa, ate: r.responderAte, porEmail: r.porEmail });
    } catch (err) {
      const motivo = motivoDaTela(err);
      if (motivo) return nao(MUDOU.includes(motivo.codigo ?? '') ? T.mudouNoMeio : minuscula(motivo.frase));
      this.logger.error(`a mensagem da proposta ${p.id} não se confirmou: ${semOsDados(err)}`);
      return nao(T.naoConfirmado);
    }
  }

  /** Este aviso sai agora para alguém do nível desta pessoa? É a régua da entrega. Sem conseguir ler, o Mister não promete. */
  private recebem(e: EscopoDoMister, loja: string | null, tipo: TipoDasCompras): Promise<boolean> {
    const recebe = e.nivel === 'presidente' ? presidenteRecebe : gerenciaRecebe;
    return recebe(this.db, this.modulos, e.tenantId, loja, tipo).catch(() => false);
  }

  // ── os botões ───────────────────────────────────────────────────────────────────────

  /** A pessoa, a loja e o que o botão aponta se conferem de novo a cada toque: a mensagem pode ter dias. */
  async tocar(botaoId: string, quem: QuemTocou, agora = new Date()): Promise<boolean> {
    const doAviso = lerBotaoDoAviso(botaoId);
    return doAviso ? this.tocarNoAviso(botaoId, doAviso, quem, agora) : this.pedirAoPresidente(botaoId, quem, agora);
  }

  private async pedirAoPresidente(botaoId: string, quem: QuemTocou, agora: Date): Promise<boolean> {
    const m = /^cfo:pedir:([0-9a-f-]{36}):(\d{1,9})$/i.exec(String(botaoId));
    if (!m || !UUID.test(m[1])) return false;
    if (!comprasProntasLigada()) return this.dizer(quem.telefone, T.desligadas);
    const [dela] = linhas(
      await this.db.execute(sql`
        select tenant_id::text as t, unidade_id::text as loja from compra_rascunho where id = ${m[1]}::uuid and tenant_id = any(${listaPg(quem.vinculos.map((v) => v.tenantId))}::uuid[])`),
    );
    const v = quem.vinculos.find((x) => x.tenantId === dela?.t);
    if (!v) return false;
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || !podeMandarAoFornecedor(e)) return this.dizer(quem.telefone, T.semMandar);
    if (quem.wamid && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return true;
    try {
      await this.envios.pedir(usuarioDaTela(e), e.presa ?? dela.loja, m[1], { versao: Number(m[2]) }, agora);
      return this.dizer(quem.telefone, T.pediuAoPresidente);
    } catch (err) {
      return this.dizer(quem.telefone, this.oQueDeuErrado(err, 'o pedido ao presidente'));
    }
  }

  /** Vale o acesso de agora, e só o botão que o aviso ainda mostra a esta pessoa. */
  private async tocarNoAviso(botaoId: string, { acao, aviso }: { acao: AcaoDoAviso; aviso: string }, quem: QuemTocou, agora: Date): Promise<boolean> {
    const [a] = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao = 'aberto' as aberto, coalesce(dados, '{}'::jsonb) as dados
          from mister_aviso where id = ${aviso}::uuid and tenant_id = any(${listaPg(quem.vinculos.map((v) => v.tenantId))}::uuid[])`),
    ) as AvisoTocado[];
    const v = quem.vinculos.find((x) => x.tenantId === a?.tenantId);
    if (!v || !ehAvisoDasCompras(a.tipo)) return false;
    const { telefone } = quem;
    if (!avisoDasComprasLigado(a.tipo)) return this.dizer(telefone, ehAvisoDoPrato(a.tipo) ? A.semOLucro : T.desligadas);
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || !comprasPodeIrA(a, leitorDoEscopo(e))) return this.dizer(telefone, ehAvisoDoPrato(a.tipo) ? A.soOPresidente : A.naoESeu);
    if (!a.aberto) return this.dizer(telefone, A.fechou(a));
    if (!botoesDasCompras(a, leitorDoEscopo(e)).some((b) => b.id === botaoId)) return this.dizer(telefone, A.mudou(a));
    if (quem.wamid && !SEM_O_PIN.includes(acao) && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, telefone))) return true;
    try {
      const r = await this.responderAoAviso(acao, a, { ...e, naTela: !quem.wamid }, v, telefone, agora);
      return r === null || this.dizer(telefone, r);
    } catch (err) {
      return this.dizer(telefone, this.oQueDeuErrado(err, `o botão "${acao}" do aviso`, A.falhou));
    }
  }

  /** O que dizer. Nula: a resposta já saiu. Nenhum botão manda mensagem ao fornecedor: o que ele escreve espera o "enviar" digitado. */
  private async responderAoAviso(acao: AcaoDoAviso, a: AvisoTocado, e: EscopoDoMister, v: Vinculo, telefone: string, agora: Date): Promise<string | null> {
    const { unidadeId: loja, dados: d } = a;
    const u = usuarioDaTela(e);
    const mostrar = (ids: string[]) => this.mostrarDeNovo(e, u, { ids, unidade: loja }, null, v, telefone, agora);
    switch (acao) {
      case 'conta':
        return aContaDoPedido(await this.pedidos.ver(u, loja, d.rascunho, agora));
      case 'abrir':
        await this.dizer(telefone, A.abra(a), this.oLink(d.rota));
        return null;
      case 'mostrar':
        return mostrar([d.rascunho]);
      case 'cotar': {
        const onde = this.onde({ atual: loja, nome: e.lojas.find((l) => l.id === loja)?.nome ?? '' }, agora);
        const q = await this.cotar(u, loja, d.item, onde, null, [], agora);
        if ('ids' in q) return this.fechar(a, v, acao, await mostrar(q.ids));
        if ('jaMandada' in q.dados) return A.cotacaoJaFoi;
        await this.dizer(telefone, A.cotarComQuem(d.insumo), this.oLink(d.rota));
        return null;
      }
      case 'hora': {
        const { id } = await this.fornecedores.prepararRecado(u, loja, d.fornecedor, { recado: 'hora', pede: d.pede }, agora);
        return this.fechar(a, v, acao, await mostrar([id]));
      }
      case 'licenca': {
        const { id } = await this.fornecedores.prepararRecado(u, loja, d.fornecedor, { recado: 'licenca' }, agora);
        return this.fechar(a, v, acao, await mostrar([id]));
      }
      case 'falo': {
        for (const id of d.diferencas as string[]) await this.diferencas.falo(u, loja, id, { versao: (await this.diferencas.ver(u, loja, id, agora)).versao }, agora);
        return this.fechar(a, v, acao, A.falo(await this.recebem(e, loja, 'compra_diferenca')));
      }
      case 'veio': {
        const [id] = d.diferencas as string[];
        await this.diferencas.acertar(u, loja, id, { versao: (await this.diferencas.ver(u, loja, id, agora)).versao, texto: 'O crédito veio.' }, agora);
        return this.fechar(a, v, acao, A.veio);
      }
      case 'respondeu':
        await this.envios.responder(u, loja, d.envio, {}, agora);
        return this.fechar(a, v, acao, A.respondeu(a));
      default:
        return this.depois(a, e, agora);
    }
  }

  private oLink = (rota: string): { titulo: string; url: string } => ({ titulo: 'Abrir no Regem', url: `${enderecoDoApp()}${rota}` });

  /** A pessoa respondeu: o aviso fecha para todos, calado, e não volta. */
  private async fechar<R>(a: AvisoTocado, v: Vinculo, resposta: AcaoDoAviso, dito: R): Promise<R> {
    await this.db.execute(sql`
      update mister_aviso
         set situacao = 'resolvido', resolvido_em = clock_timestamp(),
             dados = coalesce(dados, '{}'::jsonb) || ${JSON.stringify({ resposta, respondidoPor: v.colaboradorId })}::jsonb || jsonb_build_object('respondidoEm', clock_timestamp())
       where id = ${a.id}::uuid and tenant_id = ${a.tenantId}::uuid and situacao = 'aberto'`);
    return dito;
  }

  /** "Agora não" cala o aviso só para esta pessoa, até a manhã seguinte. A entrega de quem atrasa e a licença não voltam. */
  private async depois(a: AvisoTocado, e: EscopoDoMister, agora: Date): Promise<string> {
    const { dia, hora } = agoraNaLoja(a.dados.fuso ?? null, agora);
    const fica = A.naoVolta[a.dados.assunto as AssuntoDoAviso];
    const volta = fica ? null : { dia: hora < '05:00' ? dia : somarDias(dia, 1), hora: '09:00' };
    await this.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: volta && instanteNaLoja(volta.dia, volta.hora, a.dados.fuso ?? null) });
    await this.preferencia.anotar(e, { sinal: 'adiou', onde: e.naTela ? 'tela' : 'whatsapp', assunto: a.tipo, ref: a.id });
    return volta ? A.depois(quandoPorExtenso(volta, dia)) : (fica as string);
  }

  private oQueDeuErrado(err: unknown, oQue: string, falhou: string = T.falhou): string {
    const motivo = motivoDaTela(err);
    if (!motivo) this.logger.error(`${oQue} falhou: ${semOsDados(err)}`);
    return motivo?.frase ?? falhou;
  }

  private async dizer(telefone: string, texto: string, link?: { titulo: string; url: string }): Promise<true> {
    try {
      await this.numero.enviar(telefone, { texto, ...(link ? { link } : {}) });
    } catch (err) {
      this.logger.warn(`a resposta das compras não saiu: ${err instanceof FalhaDoEnvioDoMister ? err.motivo : semOsDados(err)}`);
    }
    return true;
  }
}
