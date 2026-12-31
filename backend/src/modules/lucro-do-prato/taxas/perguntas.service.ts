import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { cnpjComMascara } from '../../../common/cnpj';
import { comprasProntasLigada } from '../../../common/compras-prontas';
import { dataNoFuso, somarDias } from '../../../common/data';
import { feriadosDaLoja } from '../../../common/dia-util';
import { chaveTelefone } from '../../../common/telefone-chave';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { ComprasPinService, faltaPin } from '../../compras-prontas/compras-pin.service';
import { naVezDaLoja } from '../../compras-prontas/compras-prontas.comum';
import { MandarDto } from '../../compras-prontas/dto/envio.dto';
import { DesfechoService } from '../../compras-prontas/envio/desfecho.service';
import { EntregaService, type Entregue, type ParaEntregar } from '../../compras-prontas/envio/entrega.service';
import { digitouEnviar, situacaoDoEnvio } from '../../compras-prontas/envio/envio';
import { lerEnvio, lerTentativa, lerUltimos, reservar, type EnvioLido } from '../../compras-prontas/envio/envio.banco';
import { previaNaTela, type MensagemNaTela } from '../../compras-prontas/envio/envio.telas';
import { conferiuQueNaoChegou, fraseDeEnviar } from '../../compras-prontas/envio/envio.textos';
import type { Mandado } from '../../compras-prontas/envio/envios.service';
import { lerQuemPede, type Mensagem } from '../../compras-prontas/envio/mensagens';
import { lerOQueSai, type OQueSai } from '../../compras-prontas/envio/o-que-sai.leitura';
import { quemE, reservarNumeros } from '../../compras-prontas/rascunhos.banco';
import { mesPedido } from '../../conciliacao/conciliacao.mes';
import { conciliacaoDisponivel } from '../../conciliacao/conciliacao.regras';
import { dma, mesEscrito } from '../../conciliacao/conciliacao.textos';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { idDaRota, semCampos } from '../../cozinha/dto/cozinha.dto';
import { DaOperadoraDto, DesfechoDaPerguntaDto, ResolverDaPerguntaDto } from '../dto/taxas.dto';
import { conflito, exigirLigado, exigirLojas, exigirPresidente, linhas, listaPg, naAuditoria, naoAchei, recusa, type Executor, type Loja } from '../lucro.comum';
import { nomeIgual, responderAte, valesDoMes, type ValeDoMes } from '../vale-da-lei';
import { lerNormaDoVale, nomeCurto, type NormaDoVale } from './norma-do-vale';
import {
  acharNoCadastro, conferirAPergunta, mesmosNumerosDaPergunta, numerosDaPergunta, perguntaAOperadora, type MensagemDaPergunta, type NumerosDaPergunta,
} from './pergunta-a-operadora';
import { abrirPergunta, lerCnpj, lerFornecedores, lerPergunta, type PerguntaLida } from './perguntas.leitura';
import { lerPerguntaConfirmada } from './proposta-da-pergunta';
import { daEscolhida } from './taxas.service';
import { envioDaPergunta, JA_MANDADA, perguntaNaTela, PODE_PERGUNTAR, situacaoDaPergunta, foiPorFora, temOsNumeros, type PerguntaNaTela } from './tela-das-taxas';
import { lerLotesDoVale } from './vales.leitura';

/**
 * A marca no rascunho numerado das compras (`compra_rascunho.dados`): o id da linha de `lucro_reclamacao`. O número é um só para todas as
 * mensagens da empresa; quem acha um rascunho pelo número sabe por aqui que é uma pergunta à operadora do vale, e as compras não a mostram.
 */
export const MARCA_DA_PERGUNTA = 'perguntaDoVale';

const ONDE_CADASTRAR = 'Cadastros › Fornecedores';

/** Ninguém da DMS leu a norma hoje: a mensagem não fica pronta. */
export interface EsperaDaLeitura {
  tipo: 'espera';
  id: string;
  norma: string | null;
  lidaEm: string | null;
  frase: string;
}
/** O Regem não tem para quem mandar, ou o envio está desligado: o texto pronto, e quem manda é a pessoa. */
export interface ParaCopiar {
  tipo: 'copiar';
  id: string;
  porque: 'COMPRAS_DESLIGADAS' | 'SEM_CADASTRO';
  frase: string;
  assunto: string;
  texto: string;
}
/** O diálogo de mandar, no formato da prévia das compras: a tela usa as mesmas peças. A pergunta não compra nada: sem valor e sem teto. */
export interface ParaMandar {
  tipo: 'mandar';
  id: string;
  /** O que a pessoa digita: "enviar 12". */
  frase: string;
  acao: 'mandar';
  porque: null;
  mensagens: MensagemNaTela[];
  valorCentavos: null;
  teto: null;
  pin: boolean;
  avisosDoPin: string[];
}
export type PreviaDaPergunta = EsperaDaLeitura | ParaCopiar | ParaMandar;
export type PerguntaMandada = Mandado & { pergunta: PerguntaNaTela };
/** Um número que a pessoa disse. `daqui` nulo: é de outra mensagem da empresa (das compras, da manutenção). */
export interface NumeroDaPergunta {
  numero: number;
  daqui: { perguntaId: string; loja: string; mes: string; operadora: string } | null;
}

interface Rascunho {
  id: string;
  numero: number;
  fornecedorId: string | null;
}
/** A mensagem com quem a recebe e por onde, e por que entra o PIN. */
interface Montada {
  o: OQueSai;
  porqueDoPin: string[];
}

/**
 * A PERGUNTA À OPERADORA DO VALE (LP3): os números do relatório dela, o limite da norma e uma pergunta. Só o presidente manda, digitando
 * "enviar" e o número; ao contato que nunca recebeu nada daqui, ou que mudou, também com o PIN de aprovação. Uma por operadora em cada mês.
 *
 * Sem a leitura da norma feita HOJE por alguém da DMS, a mensagem não fica pronta nem sai: a tela pede a leitura, e o Console da distribuição
 * mostra quem espera. Os números se releem na hora de sair; se mudaram, a pessoa vê a mensagem de novo.
 *
 * Vai pelo mesmo envio numerado das compras (`compras-prontas/envio`), na mesma ordem: o que ela viu, se já foi, o que impede, o PIN e a RESERVA
 * na vez da loja; a rede vem depois do commit (V167). Dois toques, ou a rede repetindo, não mandam duas vezes (V141, V149).
 */
@Injectable()
export class PerguntasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly entrega: EntregaService,
    private readonly desfechoDoEnvio: DesfechoService,
    private readonly pin: ComprasPinService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Que PIN esta pessoa digita aqui, com a frase secreta dela. */
  pagina(u: AuthUser): ReturnType<ComprasPinService['pagina']> {
    exigirLigado();
    exigirPresidente(u);
    return this.pin.pagina(u);
  }

  /** A mensagem pronta, ou o que falta para ela. Nada sai. É aqui que ela ganha o número, e que o pedido de leitura da norma fica anotado. */
  async previa(u: AuthUser, unidade: string | null, corpo: unknown, agora = Date.now()): Promise<PreviaDaPergunta> {
    this.exigir(u);
    const pedido = lerPelaPorta(DaOperadoraDto, corpo);
    const hoje = dataNoFuso(new Date(agora));
    const mes = mesPedido(pedido.mes, hoje);
    const [loja] = daEscolhida(await exigirLojas(this.db, u, unidade), pedido.loja);
    return naVezDaLoja(this.db, loja.id, async (tx) => {
      const norma = await this.exigirNorma(tx, hoje);
      const v = await this.oVale(tx, u.tenantId, loja, mes, pedido.operadora, norma, hoje);
      const p = await abrirPergunta(tx, u.tenantId, loja.id, mes, v.operadora);
      await this.exigirQueNaoFoi(tx, u.tenantId, p, loja, norma, agora);
      if (norma.situacao !== 'hoje') {
        await tx.execute(sql`update lucro_reclamacao set espera_leitura_em = ${instante(agora)} where id = ${p.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        return {
          tipo: 'espera' as const, id: p.id, norma: nomeCurto(norma.norma) || null, lidaEm: norma.lidaEm,
          frase: `A mensagem só fica pronta no dia em que alguém da DMS lê a norma. ${norma.lidaEm ? `A última leitura foi em ${dma(norma.lidaEm)}. ` : ''}O pedido de leitura já foi feito: abra de novo mais tarde.`,
        };
      }
      const numeros = numerosDaPergunta(v, mes, norma.limite!, norma.norma);
      const q = await this.guardarNumeros(tx, u.tenantId, p, numeros);
      const m = await this.escrever(tx, u.tenantId, loja, numeros);
      const copiar = (porque: ParaCopiar['porque'], frase: string): ParaCopiar => ({ tipo: 'copiar', id: q.id, porque, frase, assunto: m.assunto, texto: m.texto });
      if (!comprasProntasLigada()) return copiar('COMPRAS_DESLIGADAS', 'O envio pelo Regem ainda não está ligado nesta empresa. Copie o texto e mande você.');
      const fornecedor = acharNoCadastro(v.operadora, await lerFornecedores(tx, u.tenantId));
      if (!fornecedor) return copiar('SEM_CADASTRO', `A ${v.operadora} não está em ${ONDE_CADASTRAR}. Cadastre com o e-mail do contrato, ou copie o texto e mande você.`);
      const r = await this.numerar(tx, u, q, fornecedor.id, agora);
      const { o, porqueDoPin } = await this.montar(tx, u, loja, { ...q, rascunhoId: r.id }, r, m, agora);
      const { frase, mensagens } = previaNaTela(o, true);
      return {
        tipo: 'mandar' as const, id: q.id, frase, acao: 'mandar' as const, porque: null, mensagens, valorCentavos: null, teto: null, pin: porqueDoPin.length > 0, avisosDoPin: porqueDoPin,
      };
    });
  }

  async mandar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = Date.now()): Promise<PerguntaMandada> {
    this.exigirEnvio(u);
    return this.fazer(u, unidade, id, lerPelaPorta(MandarDto, corpo), false, agora);
  }

  /**
   * A mensagem que o Mister mostrou e a pessoa confirmou na conversa, digitando "enviar" e o número (LP5). O perfil, a loja e a confirmação se conferem
   * aqui dentro, e não na conversa (V169); vai o que ficou guardado quando ela viu, e o resto do caminho é o da tela. A que passou pelo PIN de
   * aprovação não o pede de novo; a que passou só pela frase, e agora pede o PIN, não vai.
   */
  async mandarPelaProposta(u: AuthUser, propostaId: string, agora = Date.now()): Promise<PerguntaMandada> {
    this.exigirEnvio(u);
    const p = await lerPerguntaConfirmada(this.db, u.tenantId, u.colaboradorId, propostaId);
    if (!p) throw conflito('Esta pergunta à operadora não está confirmada por você.', 'NAO_CONFIRMADA');
    return this.fazer(u, p.loja, p.perguntaId, lerPelaPorta(MandarDto, { enviar: p.frase, itens: p.itens, tentativa: p.tentativa }), p.comPin, agora);
  }

  /** "Enviar 71": estes números, nas lojas desta pessoa. O número é um só para todas as mensagens da empresa. Nada é gravado. */
  async pelosNumeros(u: AuthUser, unidade: string | null, numeros: readonly number[]): Promise<NumeroDaPergunta[]> {
    const lojas = await exigirLojas(this.db, u, unidade);
    if (!numeros.length) return [];
    return linhas(
      await this.db.execute(sql`
        select r.numero, p.id::text as pergunta, p.unidade_id::text as loja, to_char(p.mes, 'YYYY-MM') as mes, p.operadora
          from compra_rascunho r left join lucro_reclamacao p on p.rascunho_id = r.id and p.tenant_id = r.tenant_id
         where r.tenant_id = ${u.tenantId}::uuid and r.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and r.numero = any(${listaPg(numeros.map(String))}::int[])
         order by r.numero`),
    ).map((r) => ({ numero: Number(r.numero), daqui: r.pergunta ? { perguntaId: String(r.pergunta), loja: String(r.loja), mes: String(r.mes), operadora: String(r.operadora) } : null }));
  }

  /** `comOPin`: o PIN de aprovação já foi conferido na página do Mister. */
  private async fazer(u: AuthUser, unidade: string | null, id: string, dto: MandarDto, comOPin: boolean, agora: number): Promise<PerguntaMandada> {
    if (dto.itens.length !== 1) throw recusa('itens: uma operadora de cada vez.', 'UMA_DE_CADA_VEZ');
    if (dto.itens[0].marcas) throw recusa('itens: a pergunta à operadora não tem marcas.', 'SEM_MARCAS');
    const { p: antes, loja } = await this.aPergunta(this.db, u, unidade, id);
    const naTela = (envios: readonly EnvioLido[]) => envios.map((e) => envioDaPergunta(e, loja, new Date(agora)));

    const jaTinhaIdo = await this.jaFoi(this.db, u.tenantId, antes, dto);
    if (jaTinhaIdo) return { repetido: true, envios: naTela(jaTinhaIdo), avisos: [], pergunta: await this.comoFicou(u, loja, antes.id, agora) };
    const r = await this.oRascunho(this.db, u.tenantId, antes, dto.itens[0].id);
    if (!digitouEnviar(dto.enviar, [r.numero])) throw recusa(`Para mandar, digite ${fraseDeEnviar([r.numero])}.`, 'FRASE_ERRADA');

    // Tudo o que impede vem antes do PIN: a tentativa só se gasta com o resto certo.
    const { porqueDoPin } = await this.conferir(this.db, u, loja, antes, r, dto, agora);
    const comPin = comOPin || porqueDoPin.length > 0;
    if (comPin && !comOPin) {
      if (!dto.pin) throw faltaPin('Este envio pede o seu PIN de aprovação.');
      await this.pin.conferir(u, 'mandar', dto.pin, ['presidente']);
    }
    const mandado = await naVezDaLoja(this.db, loja.id, async (tx) => {
      const p = (await lerPergunta(tx, u.tenantId, [loja.id], antes.id, true))!;
      const chegouAntes = await this.jaFoi(tx, u.tenantId, p, dto);
      if (chegouAntes) return { repetido: chegouAntes, vai: null };
      const agoraE = await this.conferir(tx, u, loja, p, r, dto, agora);
      // O contato mudou enquanto ela digitava, e este envio passou a pedir o PIN.
      if (agoraE.porqueDoPin.length && !comPin) throw faltaPin('Este envio pede o seu PIN de aprovação.');
      return { repetido: null, vai: await this.reservar(tx, u, loja, p, dto, agoraE.o, agora) };
    });
    if (mandado.repetido) return { repetido: true, envios: naTela(mandado.repetido), avisos: [], pergunta: await this.comoFicou(u, loja, antes.id, agora) };

    const [entregue] = await this.entrega.entregarTodas([mandado.vai!]);
    const avisos = await this.desfechoDoEnvio.aoMandar(u.tenantId, comoAsCompras(loja), mandado.vai!.id, entregue, new Date(agora));
    const envios = await lerTentativa(this.db, u.tenantId, dto.tentativa);
    for (const e of envios) await this.anotar(u, 'perguntou_a_operadora_do_vale', antes, loja, { numero: e.numero, por: e.canal, situacao: e.situacao });
    return { repetido: false, envios: naTela(envios), avisos, pergunta: await this.comoFicou(u, loja, antes.id, agora) };
  }

  /** "Não sei se foi": a pessoa conferiu com a operadora, e diz se ela recebeu. Vale também com o envio desligado depois. */
  async resolver(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = Date.now()): Promise<PerguntaNaTela> {
    exigirLigado();
    exigirPresidente(u);
    const dto = lerPelaPorta(ResolverDaPerguntaDto, corpo);
    const { p, loja } = await this.aPergunta(this.db, u, unidade, id);
    const e = await lerEnvio(this.db, u.tenantId, dto.envioId.toLowerCase());
    if (!e || e.rascunhoId !== p.rascunhoId) throw naoAchei('Mensagem não encontrada.', 'ENVIO_NAO_ENCONTRADO');
    const deu: Entregue = dto.recebeu ? { situacao: 'mandado', provedorId: null } : { situacao: 'nao_saiu', motivo: conferiuQueNaoChegou(u.nome ?? null) };
    const { andou } =
      situacaoDoEnvio(e, new Date(agora)) === 'nao_sei' ? await this.desfechoDoEnvio.gravar(u.tenantId, comoAsCompras(loja), e.id, deu, ['mandando', 'nao_sei'], new Date(agora)) : { andou: false };
    const depois = (await lerEnvio(this.db, u.tenantId, e.id)) ?? e;
    if (!andou && depois.situacao !== deu.situacao) throw conflito('Já se sabe no que deu esta mensagem. Confira a situação de agora.', 'ENVIO_RESOLVIDO');
    if (andou) await this.anotar(u, 'conferiu_pergunta_a_operadora', p, loja, { recebeu: dto.recebeu });
    return this.comoFicou(u, loja, p.id, agora);
  }

  /** "Já mandei por fora": conta o prazo da resposta, e a pergunta deixa de pedir. */
  async porFora(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = Date.now()): Promise<PerguntaNaTela> {
    exigirLigado();
    exigirPresidente(u);
    semCampos(corpo);
    const { p: antes, loja } = await this.aPergunta(this.db, u, unidade, id);
    const hoje = dataNoFuso(new Date(agora));
    const andou = await naVezDaLoja(this.db, loja.id, async (tx) => {
      const p = (await lerPergunta(tx, u.tenantId, [loja.id], antes.id, true))!;
      const envio = await this.oEnvio(tx, u.tenantId, p);
      // O mesmo toque de novo: já está anotado.
      if (foiPorFora(p, envio)) return false;
      if (!temOsNumeros(p)) throw conflito('Abra a mensagem antes: é o texto dela que conta.', 'SEM_A_MENSAGEM');
      await this.exigirQueNaoFoi(tx, u.tenantId, p, loja, null, agora);
      await this.gravarMandada(tx, u, p, hoje, agora);
      return true;
    });
    if (andou) await this.anotar(u, 'perguntou_a_operadora_do_vale', antes, loja, { por: 'fora' });
    return this.comoFicou(u, loja, antes.id, agora);
  }

  /** No que deu, na palavra da pessoa. Nulo desfaz. */
  async desfecho(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = Date.now()): Promise<PerguntaNaTela> {
    exigirLigado();
    exigirPresidente(u);
    const { desfecho } = lerPelaPorta(DesfechoDaPerguntaDto, corpo);
    const { p: antes, loja } = await this.aPergunta(this.db, u, unidade, id);
    const mudou = await naVezDaLoja(this.db, loja.id, async (tx) => {
      const p = (await lerPergunta(tx, u.tenantId, [loja.id], antes.id, true))!;
      if (p.desfecho === desfecho) return false;
      const situacao = situacaoDaPergunta({ ...p, desfecho: null }, await this.oEnvio(tx, u.tenantId, p), 'hoje', dataNoFuso(new Date(agora)), new Date(agora));
      if (desfecho && !JA_MANDADA.includes(situacao)) throw conflito('A mensagem ainda não foi mandada. Mande antes de dizer no que deu.', 'NAO_MANDADA');
      await tx.execute(sql`
        update lucro_reclamacao
           set desfecho = ${desfecho}::text, desfecho_em = ${desfecho ? instante(agora) : null}, desfecho_por = ${desfecho ? (u.colaboradorId ?? null) : null}::uuid,
               desfecho_por_nome = ${desfecho ? (u.nome ?? null) : null}::text
         where id = ${p.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      return true;
    });
    if (mudou) await this.anotar(u, 'disse_no_que_deu_a_operadora', antes, loja, { desfecho });
    return this.comoFicou(u, loja, antes.id, agora);
  }

  // ───────────────────────────────────────────── as peças ───────────────────────────────

  /** A chave, quem pede e a conciliação, antes de ler o corpo e o banco. */
  private exigir(u: AuthUser): void {
    exigirLigado();
    exigirPresidente(u);
    if (!conciliacaoDisponivel()) throw conflito('A conciliação está desligada, e é ela que lê o relatório da operadora.', 'CONCILIACAO_DESLIGADA');
  }

  private exigirEnvio(u: AuthUser): void {
    this.exigir(u);
    if (!comprasProntasLigada()) throw conflito('O envio pelo Regem ainda não está ligado nesta empresa. Copie o texto e mande você.', 'COMPRAS_DESLIGADAS');
  }

  private async exigirNorma(ex: Executor, hoje: string): Promise<NormaDoVale> {
    const norma = await lerNormaDoVale(ex, hoje);
    if (norma.situacao === 'desligada') throw conflito('A DMS parou de usar o limite do vale, e não há com o que comparar. Nada foi mandado.', 'NORMA_DESLIGADA');
    return norma;
  }

  private async aPergunta(ex: Executor, u: AuthUser, unidade: string | null, id: string): Promise<{ p: PerguntaLida; loja: Loja }> {
    const lojas = await exigirLojas(ex, u, unidade);
    const p = await lerPergunta(ex, u.tenantId, lojas.map((l) => l.id), idDaRota(id));
    if (!p) throw naoAchei('Mensagem não encontrada.', 'PERGUNTA_NAO_ENCONTRADA');
    return { p, loja: lojas.find((l) => l.id === p.unidadeId)! };
  }

  /** O vale do mês como ele está agora. O que está certo não tem o que perguntar; sem a norma lida, ainda não se sabe. */
  private async oVale(ex: Executor, tenantId: string, loja: Loja, mes: string, operadora: string, norma: NormaDoVale, hoje: string): Promise<ValeDoMes> {
    const qual = nomeIgual(operadora);
    const lotes = (await lerLotesDoVale(ex, tenantId, [loja.id], mes)).filter((l) => nomeIgual(l.quemCobra) === qual);
    const [v] = valesDoMes(lotes, mes, norma.limite ?? { tetoCentesimos: 0, prazoDias: 0 }, hoje);
    if (!v) throw naoAchei('Não há relatório desta operadora neste mês. Abra a tela de novo.', 'VALE_NAO_ENCONTRADO');
    if (norma.limite && v.situacao === 'certo') throw conflito(`A taxa e o prazo da ${v.operadora} estão dentro do limite neste mês. Não há o que perguntar.`, 'NADA_A_PERGUNTAR');
    return v;
  }

  private async oEnvio(ex: Executor, tenantId: string, p: PerguntaLida): Promise<EnvioLido | null> {
    return (p.rascunhoId && (await lerUltimos(ex, tenantId, [p.rascunhoId])).get(p.rascunhoId)) || null;
  }

  /** Uma por operadora em cada mês: quem chegou depois vê o que já foi. `norma` nula: não importa para o que se pergunta. */
  private async exigirQueNaoFoi(ex: Executor, tenantId: string, p: PerguntaLida, loja: Loja, norma: NormaDoVale | null, agora: number): Promise<void> {
    const envio = await this.oEnvio(ex, tenantId, p);
    const situacao = situacaoDaPergunta(p, envio, norma?.situacao ?? 'hoje', dataNoFuso(new Date(agora)), new Date(agora));
    if (PODE_PERGUNTAR.includes(situacao)) return;
    const naTela = envio && envioDaPergunta(envio, loja, new Date(agora));
    throw conflito(`A pergunta à ${p.operadora} sobre ${mesEscrito(p.mes)} já foi feita. Confira a situação dela.`, 'JA_MANDADO', {
      ...(naTela ? { envios: [naTela] } : {}), pergunta: perguntaNaTela(p, situacao, naTela, foiPorFora(p, envio)),
    });
  }

  /** Os números que a pessoa vai ler. Mudaram desde a última vez: a versão sobe, e o "mandar" da tela antiga é recusado. */
  private async guardarNumeros(tx: Executor, tenantId: string, p: PerguntaLida, numeros: NumerosDaPergunta): Promise<PerguntaLida> {
    if (mesmosNumerosDaPergunta(p.numeros, numeros)) return p;
    const versao = temOsNumeros(p) ? p.versao + 1 : p.versao;
    await tx.execute(sql`
      update lucro_reclamacao set numeros = ${JSON.stringify(numeros)}::jsonb, versao = ${versao}::int where id = ${p.id}::uuid and tenant_id = ${tenantId}::uuid`);
    return { ...p, numeros, versao };
  }

  private async escrever(ex: Executor, tenantId: string, loja: Loja, numeros: NumerosDaPergunta): Promise<MensagemDaPergunta> {
    return perguntaAOperadora(numeros, await lerQuemPede(ex, tenantId, loja.nome), cnpjComMascara(await lerCnpj(ex, tenantId, loja.id)) || null);
  }

  /** O rascunho numerado da pergunta: nasce na primeira vez que ela fica pronta. A operadora virou outra linha no cadastro: número novo. */
  private async numerar(tx: Executor, u: AuthUser, p: PerguntaLida, fornecedorId: string, agora: number): Promise<Rascunho> {
    const ja = p.rascunhoId ? await this.lerRascunho(tx, u.tenantId, p.rascunhoId) : null;
    if (ja?.fornecedorId === fornecedorId) return ja;
    const numero = await reservarNumeros(tx, u.tenantId, 1);
    const id = randomUUID();
    await tx.execute(sql`
      insert into compra_rascunho (id, tenant_id, unidade_id, fornecedor_id, tipo, numero, dados, conta_em, criado_em)
      values (${id}::uuid, ${u.tenantId}::uuid, ${p.unidadeId}::uuid, ${fornecedorId}::uuid, 'cotacao', ${numero}::int, ${JSON.stringify({ [MARCA_DA_PERGUNTA]: p.id })}::jsonb, ${instante(agora)}, ${instante(agora)})`);
    await tx.execute(sql`update lucro_reclamacao set rascunho_id = ${id}::uuid where id = ${p.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
    return { id, numero, fornecedorId };
  }

  private async lerRascunho(ex: Executor, tenantId: string, id: string): Promise<Rascunho | null> {
    const [r] = linhas(await ex.execute(sql`select id::text as id, numero, fornecedor_id::text as fornecedor from compra_rascunho where tenant_id = ${tenantId}::uuid and id = ${id}::uuid`));
    return r ? { id: r.id, numero: Number(r.numero), fornecedorId: r.fornecedor ?? null } : null;
  }

  /** O rascunho que veio no corpo, se for o desta pergunta. */
  private async oRascunho(ex: Executor, tenantId: string, p: PerguntaLida, id: string): Promise<Rascunho & { fornecedorId: string }> {
    const r = p.rascunhoId === id.toLowerCase() ? await this.lerRascunho(ex, tenantId, p.rascunhoId) : null;
    if (!r?.fornecedorId) throw conflito('A mensagem mudou enquanto você olhava. Confira antes de mandar.', 'NUMEROS_MUDARAM');
    return { ...r, fornecedorId: r.fornecedorId };
  }

  private async montar(ex: Executor, u: AuthUser, loja: Loja, p: PerguntaLida, r: Rascunho, m: MensagemDaPergunta, agora: number): Promise<Montada> {
    const de = await lerQuemPede(ex, u.tenantId, loja.nome);
    const mensagem: Mensagem = {
      tipo: 'cotacao', rascunhoId: r.id, numero: r.numero, versao: p.versao, fornecedor: { id: r.fornecedorId!, nome: p.operadora }, assunto: m.assunto, texto: m.texto,
      arquivo: `pergunta-do-vale-${r.numero}.pdf`, variaveis: [p.operadora, de, `a pergunta nº ${r.numero}, sobre o vale de ${mesEscrito(p.mes)}`], valorCentavos: null, semPreco: [],
      marcas: new Map(), semMarca: [], conferir: (escrito) => conferirAPergunta(m, escrito),
    };
    const o = await lerOQueSai(ex, u, comoAsCompras(loja), [mensagem], new Date(agora));
    const [{ recebe, mudou }] = o.saem;
    // Quem o Regem nunca escreveu e nunca vendeu nada: é a primeira vez, e a pessoa confere o contato com o PIN.
    const novo = !recebe.antes && recebe.vendeu === 0;
    return {
      o,
      porqueDoPin: [
        ...(novo ? [`O PIN entra porque é a primeira mensagem à ${p.operadora}. Confira se o contato é o do contrato.`] : []),
        ...(mudou ? [`O contato da ${p.operadora} mudou desde o último envio. Se a mudança chegou por mensagem, telefone antes, no número que você já tinha.`] : []),
      ],
    };
  }

  /** O que a pessoa manda contra o que vale agora, na ordem em que ela resolve. Nada é gravado aqui. */
  private async conferir(ex: Executor, u: AuthUser, loja: Loja, p: PerguntaLida, r: Rascunho, dto: MandarDto, agora: number): Promise<Montada> {
    const hoje = dataNoFuso(new Date(agora));
    const norma = await this.exigirNorma(ex, hoje);
    await this.exigirQueNaoFoi(ex, u.tenantId, p, loja, norma, agora);
    if (norma.situacao !== 'hoje') throw conflito('Ninguém da DMS leu a norma hoje, e sem isso a mensagem não sai. Abra de novo: o pedido de leitura vai junto.', 'NORMA_SEM_LEITURA');
    const [item] = dto.itens;
    const numeros = numerosDaPergunta(await this.oVale(ex, u.tenantId, loja, p.mes, p.operadora, norma, hoje), p.mes, norma.limite!, norma.norma);
    if (p.rascunhoId !== r.id || item.versao !== p.versao || !mesmosNumerosDaPergunta(p.numeros, numeros))
      throw conflito('Os números mudaram enquanto você olhava. Confira a mensagem antes de mandar.', 'NUMEROS_MUDARAM');
    const m = await this.montar(ex, u, loja, p, r, await this.escrever(ex, u.tenantId, loja, numeros), agora);
    const [s] = m.o.saem;
    if (!s.via) throw conflito(`O Regem não tem por onde mandar à ${p.operadora}. ${s.impede.join(' ')}`, 'SEM_CANAL', { impede: s.impede });
    if (s.via.canal !== item.canal || s.via.para !== item.para) throw conflito(`O contato da ${p.operadora} mudou enquanto você olhava. Confira para quem vai.`, 'CONTATO_MUDOU');
    const porque = s.mensagem.conferir(item.texto);
    if (porque) throw recusa(porque, 'TEXTO_MUDOU');
    return m;
  }

  /** O mesmo toque de novo devolve no que deu o primeiro; o mesmo toque com outra mensagem é recusado. */
  private async jaFoi(ex: Executor, tenantId: string, p: PerguntaLida, dto: MandarDto): Promise<EnvioLido[] | null> {
    const dela = await lerTentativa(ex, tenantId, dto.tentativa);
    if (!dela.length) return null;
    const [i] = dto.itens;
    const [e] = dela;
    if (dela.length === 1 && e.lojaId === p.unidadeId && e.rascunhoId === i.id.toLowerCase() && e.versao === i.versao && e.canal === i.canal && e.para === i.para && e.texto === i.texto) return dela;
    throw conflito('Este toque já mandou outra mensagem. Feche, abra de novo e confira.', 'TENTATIVA_DIFERENTE');
  }

  /** A linha do envio, com o que a pessoa leu, e a data que conta o prazo da resposta: as duas juntas, antes da rede. */
  private async reservar(tx: Executor, u: AuthUser, loja: Loja, p: PerguntaLida, dto: MandarDto, o: OQueSai, agora: number): Promise<ParaEntregar> {
    const [{ mensagem: m, recebe, via, naConversa }] = o.saem;
    const { canal, para } = via!;
    const [{ texto }] = dto.itens;
    const hoje = dataNoFuso(new Date(agora));
    const id = await reservar(
      tx, u.tenantId, loja.id, dto.tentativa, hoje,
      { rascunhoId: m.rascunhoId, fornecedor: recebe, versao: m.versao, canal, para, paraChave: canal === 'whatsapp' ? chaveTelefone(para) : null, assunto: m.assunto, texto, valorCentavos: null },
      new Date(agora), quemE(u),
    );
    await this.gravarMandada(tx, u, p, hoje, agora);
    return {
      id, tenantId: u.tenantId, canal, para, assunto: m.assunto, texto, arquivo: m.arquivo, responderPara: canal === 'email' ? o.canais.meuEmail : null,
      loja: canal === 'whatsapp' ? { tipo: o.canais.loja.tipo === 'cloud' ? 'cloud' : 'qr', naConversa, variaveis: m.variaveis } : null,
    };
  }

  private async gravarMandada(tx: Executor, u: AuthUser, p: PerguntaLida, hoje: string, agora: number): Promise<void> {
    const ate = responderAte(hoje, await feriadosDaLoja(tx, u.tenantId, p.unidadeId, hoje, somarDias(hoje, 30)));
    await tx.execute(sql`
      update lucro_reclamacao set enviada_em = ${instante(agora)}, enviada_por = ${u.colaboradorId ?? null}::uuid, enviada_por_nome = ${u.nome ?? null}::text, responder_ate = ${ate}::date
       where id = ${p.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
  }

  /** A pergunta como a tela a mostra, relida depois do que se fez. */
  private async comoFicou(u: AuthUser, loja: Loja, id: string, agora: number): Promise<PerguntaNaTela> {
    const p = (await lerPergunta(this.db, u.tenantId, [loja.id], id))!;
    const envio = await this.oEnvio(this.db, u.tenantId, p);
    const hoje = dataNoFuso(new Date(agora));
    const { situacao } = await lerNormaDoVale(this.db, hoje);
    return perguntaNaTela(p, situacaoDaPergunta(p, envio, situacao, hoje, new Date(agora)), envio && envioDaPergunta(envio, loja, new Date(agora)), foiPorFora(p, envio));
  }

  /** Depois do commit e da rede: a trilha nunca derruba a resposta. Sem o endereço, sem o texto e sem os valores. */
  private anotar(u: AuthUser, acao: string, p: PerguntaLida, loja: Loja, detalhe: Record<string, unknown>): Promise<void> {
    return this.auditoria.registrar({ ...naAuditoria(u, acao, { operadora: p.operadora, mes: p.mes, ...detalhe }, 'lucro_reclamacao', p.id), unidadeId: loja.id });
  }
}

const instante = (ms: number) => sql`${new Date(ms).toISOString()}::timestamptz`;
/** Para as compras, a loja nunca é "a única": o que não tem loja não entra nesta mensagem. */
const comoAsCompras = (l: Loja): Loja => ({ ...l, sozinha: false });
