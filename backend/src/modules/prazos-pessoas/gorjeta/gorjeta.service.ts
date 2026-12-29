import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { NIL_UUID } from '../../../auth/unidade-atual.decorator';
import { dataNoFuso } from '../../../common/data';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { quandoFoi } from '../../contas-a-pagar/contas-na-tela';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { ehGerente } from '../../fiscal-conferencia/fiscal-conferencia.comum';
import type { Anexo } from '../../fiscal-conferencia/fiscal-conferencia.planilha';
import { lerCadastro } from '../../pacote-contador/fontes/cadastro';
import { lerRecorte, SEM_LOJA, type Recorte } from '../../pacote-contador/fontes/comum';
import { lerCartoes, type CartoesDoMes } from '../../pacote-contador/fontes/ponto';
import { mesSeguinte, primeiroDiaDoMes } from '../../pacote-contador/pacote.prazos';
import { mesComAno, mesEscrito } from '../../pacote-contador/pacote.textos';
import { PontoOficialConsultaService } from '../../ponto-oficial/ponto-oficial-consulta.service';
import { PontoService } from '../../ponto/ponto.service';
import { convencaoDaLoja, lerConvencoes } from '../convencao.leitura';
import {
  ConferiDto, ConfirmarRegraDto, FecharDto, FolhaDto, GorjetaDoMesDto, idsDeFora, lerFuncoesDitas, LojaDaRegraDto, PlanilhaDaGorjetaDto, ReabrirDto,
} from '../dto/gorjeta.dto';
import {
  anotar, conflito, ehPresidente, exigirDisponivel, exigirPresidente, exigirQueGrave, naoAchei, naVezDaEmpresa, oQueVe, podeGravar, proibido, recusa, versaoDe, type Executor,
  type Visao,
} from '../prazos-pessoas.comum';
import { lerLojas, type Lojas } from '../prazos-pessoas.leitura';
import { PrazosPessoasPinService } from '../prazos-pessoas-pin.service';
import type { Fonte } from '../regras-dos-prazos';
import { itemNaTela, type ItemNaTela } from '../sindicato';
import { comMaiuscula, diaBr } from '../textos';
import { avisoDaGorjeta, type AvisoDaGorjeta } from './aviso-da-gorjeta';
import type { FormaDeDividir } from './conta-da-gorjeta';
import { GorjetaEnvioService, idDoFechamento, planilhaDoFechado, type QuemRecebe } from './gorjeta-envio.service';
import {
  comoVai, lojaNaLista, lojaNaTela, mesDe, mesesDaGorjeta, podeConferir, regraEscrita, semLojaNaTela, situacaoDaLoja, versaoDasHoras, versaoDoMes, type LidoDaLoja,
  type LojaNaLista, type LojaNaTela, type SituacaoDaLoja,
} from './gorjeta-na-tela';
import { doMesmoToque, funcoesMudadas, gravarEvento, gravarFechamento, gravarFuncoes, gravarRegra, reabrirFechamento, toqueDe } from './gorjeta.gravacao';
import { lerFechados, lerFechamento, lerFuncoes, lerNoFisco, lerRegras, lerSemLoja, type FuncaoDaLoja, type RegraGravada } from './gorjeta.leitura';
import { lerLojaNoMes, type LojaNoMes, type OQueLer } from './loja-no-mes';
import { deFabrica, type RegraDaLoja } from './mes-da-gorjeta';
import { planilhaDaGorjeta } from './planilha-da-gorjeta';
import { FONTES_DA_GORJETA, opcoesDeReter, recadoDoImposto, type OrigemDaRegra, type RecadoDoImposto, type Teto } from './regras-da-gorjeta';
import { lerTaxaDoMes, type TaxaDaLoja } from './taxa-do-mes.leitura';

// PRAZOS E SINDICATO › GORJETA (fase D4; mig 636, só nuvem). A taxa de serviço é da equipe: o Regem soma o que entrou no mês, divide pela regra
// que o presidente confirmou e mostra a parte de cada um. Quem fecha é ele, com o PIN, e o mês fechado não muda mais: o ponto e a venda
// corrigidos depois viram aviso, e reabrir pede o motivo.
//
// O gerente vê as horas e os pontos da loja dele, e valores só com o ajuste ligado (DP-4). A parte de uma pessoa só vai ao presidente, ao
// gerente com o ajuste, e a ela mesma, em Meu ponto (`minha-gorjeta.service.ts`).

/** Um retrato só do banco, sem segurar quem está vendendo. */
const RETRATO = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;
const SEM_CARTOES: CartoesDoMes = { dias: new Map(), pessoas: new Map(), semLigacao: new Set(), vieram: new Set() };

export interface GorjetaNaTela {
  hoje: string;
  mes: string;
  nomeDoMes: string;
  meses: { mes: string; nome: string }[];
  ehPresidente: boolean;
  /** Quem olha vê quanto entrou e a parte de cada um. */
  comValores: boolean;
  /** O recado à contabilidade está ligado nos ajustes. */
  comRecado: boolean;
  lojas: LojaNaLista[];
  /** O que ficou sem loja no mês, numa empresa de várias: ninguém divide. */
  semLoja: string | null;
  loja: LojaNaTela | null;
}
export interface Feito {
  feito: true;
  repetido: boolean;
  mensagem: string;
  pagina: GorjetaNaTela;
}
export interface RegraNaTela {
  loja: string;
  nome: string;
  versao: string;
  forma: FormaDeDividir | null;
  origem: OrigemDaRegra | null;
  retem: number;
  /** "Confirmada por Daniel Duarte ontem às 10:05". Nula: a loja ainda não disse. */
  confirmada: string | null;
  reter: Teto & { opcoes: number[] };
  /** O que reter ou repassar muda na conta do imposto, com o número do último mês que acabou. Nulo: não há o que dizer desta loja. */
  imposto: Pick<RecadoDoImposto, 'texto' | 'onde' | 'fonte'> | null;
  /** A cláusula da gorjeta na ficha da convenção, nas palavras dela. */
  clausula: ItemNaTela | null;
  funcoes: { id: string; nome: string; pessoas: number; gerencia: boolean; entra: boolean; pontos: number | null }[];
  lei: { texto: string; fonte: Fonte };
}

const A_LEI = 'A lei não diz como dividir: manda seguir a convenção ou o acordo. Sem eles, quem define é a equipe, em assembleia.';

/** O que a página precisa para escolher a loja e o mês, já no recorte de quem olha. */
interface Aberta {
  v: Visao;
  lojas: Lojas;
  r: Recorte;
  hoje: string;
}
/** Mudou o que a pessoa via, ou o mês não está como ela pensava: a recusa leva a página de agora. */
class NaoDaMais extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}
/** As que pedem alguma coisa do presidente: a página abre na primeira. */
const PEDEM: readonly SituacaoDaLoja[] = ['aberta', 'reaberta', 'sem_regra'];
const COM_A_CONTA: readonly SituacaoDaLoja[] = ['aberta', 'reaberta', 'fechada'];

@Injectable()
export class GorjetaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly ponto: PontoService,
    private readonly oficial: PontoOficialConsultaService,
    private readonly pins: PrazosPessoasPinService,
    private readonly envio: GorjetaEnvioService,
  ) {}

  // ─── A página ───────────────────────────────────────────────────────────

  async ver(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()): Promise<GorjetaNaTela> {
    exigirDisponivel();
    const q = lerPelaPorta(GorjetaDoMesDto, consulta);
    const deFora = idsDeFora(q.fora);
    if (deFora.length && !ehPresidente(u)) throw proibido('Só o presidente deixa alguém de fora.', 'SO_PRESIDENTE');
    const a = await this.abrir(u, unidade, q.mes, agora);
    const { v, r, hoje } = a;
    const { tenantId, mes } = r;
    const { taxaDe, lista } = await this.lerCadaLoja(a);
    const pedida = q.loja?.toLowerCase();
    const escolhida = (pedida ? lista.find((l) => l.id === pedida) : (lista.find((l) => PEDEM.includes(l.situacao)) ?? lista[0])) ?? null;
    if (pedida && !escolhida) throw naoAchei('Esta loja não está aqui. Atualize a tela.', 'LOJA_NAO_ENCONTRADA');

    const ehDele = ehPresidente(u);
    const comValores = ehDele || (ehGerente(u) && v.ajustes.gorjetaGerenciaVe);
    const lido = escolhida && (await this.lerUmaLoja(u, a, escolhida, taxaDe(escolhida.id), deFora, agora));
    const loja = lido && lojaNaTela(lido, { eu: u.colaboradorId, ehPresidente: ehDele, comValores, podeGravar: podeGravar(u) });
    const varias = ehDele && !r.loja && r.lojas.length > 1;
    return {
      hoje, mes, nomeDoMes: mesComAno(mes), meses: mesesDaGorjeta(hoje), ehPresidente: ehDele, comValores, comRecado: ehDele && v.ajustes.prepararRecado, lojas: lista,
      semLoja: varias ? semLojaNaTela(taxaDe(SEM_LOJA.id)?.total ?? 0, await lerSemLoja(this.db, tenantId, mes)) : null, loja,
    };
  }

  /** O mês que acabou, em cada loja que ainda pede o presidente, como a tela o mostra a ele. Quem lê é a volta dos avisos do Mister. */
  async paraAvisar(tenantId: string, agora = new Date()): Promise<AvisoDaGorjeta[]> {
    exigirDisponivel();
    const u = { tenantId, colaboradorId: NIL_UUID, categoria: 'presidente', unidadeId: null } as AuthUser;
    const a = await this.abrir(u, null, undefined, agora);
    const { taxaDe, lista } = await this.lerCadaLoja(a);
    const avisos: AvisoDaGorjeta[] = [];
    for (const l of lista.filter((x) => PEDEM.includes(x.situacao))) {
      const lido = await this.lerUmaLoja(u, a, l, taxaDe(l.id), [], agora);
      const aviso = avisoDaGorjeta(lojaNaTela(lido, { eu: u.colaboradorId, ehPresidente: true, comValores: true, podeGravar: true }), { mes: a.r.mes, fuso: a.lojas.fusoDe(l.id) });
      if (aviso) avisos.push(aviso);
    }
    return avisos;
  }

  /** O gerente: as horas e os pontos conferidos. Mudou uma hora ou um ponto depois, a conferência deixa de valer e a tela diz. */
  async conferi(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Feito> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { loja, mes, versao, pedido } = lerPelaPorta(ConferiDto, corpo);
    if (ehPresidente(u)) throw proibido('Quem confere as horas é a gerência. Você fecha o mês.', 'SO_GERENCIA');
    const a = await this.abrir(u, unidade, mes, agora);
    const id = lojaDoMes(a, loja);
    const toque = toqueDe('conferiu', [id, mes, versao]);
    const o = await this.oQueLer(u, a, id, [], agora);
    return this.comAPagina(u, unidade, { mes, loja: id }, agora, async () => {
      const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
        if (await doMesmoToque(tx, u, pedido, toque)) return true;
        const { lido } = await this.lerDeNovo(tx, o);
        const d = daParaFechar(lido);
        if (versaoDasHoras(mes, d) !== versao) throw new NaoDaMais('As horas ou os pontos mudaram depois que você abriu. Confira de novo.', 'GORJETA_MUDOU');
        if (!podeConferir({ ehPresidente: false, podeGravar: true }, d)) throw new NaoDaMais(`Falta acertar antes de conferir. ${d.faltas.find((f) => f.chave !== 'reter')!.texto}`, 'FALTA_ACERTAR');
        await gravarEvento(tx, u, { loja: id, mes, acao: 'conferiu', detalhe: { versao }, pedido, toque }, agora);
        await anotar(this.auditoria, tx, u, 'gorjeta_conferiu', { mes }, { unidadeId: id });
        return false;
      });
      return { repetido, mensagem: 'Conferido. Quem fecha é o presidente.' };
    });
  }

  // ─── Fechar e reabrir ─────────────────────────────────────────────────────

  async fechar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Feito> {
    exigirDisponivel();
    exigirPresidente(u);
    const { pin, pedido, ...oQue } = lerPelaPorta(FecharDto, corpo);
    return this.fecharOMes(u, unidade, oQue, pedido, agora, (id) => this.pins.conferir(u, `gorjeta:${id}:${oQue.mes}`, pin));
  }

  /** O mesmo fechamento, venha pela tela ou pelo Mister, com as mesmas conferências (V169). `autorizar`: o PIN, pedido depois de tudo o que já impede. */
  async fecharOMes(
    u: AuthUser, unidade: string | null, { loja, mes, versao, fora }: Pick<FecharDto, 'loja' | 'mes' | 'versao' | 'fora'>, pedido: string, agora: Date, autorizar: (loja: string) => Promise<void>,
  ): Promise<Feito> {
    exigirDisponivel();
    exigirPresidente(u);
    const a = await this.abrir(u, unidade, mes, agora);
    const id = lojaDoMes(a, loja);
    const deFora = fora.map((x) => x.toLowerCase()).sort();
    const toque = toqueDe('fechou', [id, mes, versao, deFora]);
    return this.comAPagina(u, unidade, { mes, loja: id }, agora, async () => {
      const o = await this.oQueLer(u, a, id, deFora, agora);
      const conferir = async (ex: Executor): Promise<LojaNoMes> => {
        const lida = await this.lerDeNovo(ex, o);
        const d = daParaFechar(lida.lido);
        if (versaoDoMes(lida.lido, d) !== versao) throw new NaoDaMais('A conta mudou depois que você abriu. Nada foi fechado: confira de novo.', 'GORJETA_MUDOU');
        if (!d.conta) throw new NaoDaMais(`Falta acertar antes de fechar. ${d.faltas[0]?.texto ?? ''}`.trim(), 'FALTA_ACERTAR');
        return lida;
      };
      if (!(await doMesmoToque(this.db, u, pedido, toque))) {
        await conferir(this.db);
        await autorizar(id);
      }
      const feito = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
        if (await doMesmoToque(tx, u, pedido, toque)) return null;
        const lida = await conferir(tx);
        const { para, agora: d } = lida.lido;
        const fechamentoId = await gravarFechamento(tx, u, lida, pedido, agora);
        const base = { loja: id, mes, fechamentoId };
        await gravarEvento(tx, u, { ...base, acao: 'fechou', detalhe: { dividido: d!.conta!.dividido, pessoas: d!.dentro.length }, pedido, toque }, agora);
        const contador: QuemRecebe | null = comoVai(para) === 'whatsapp' ? { nome: para.contador!.nome, whatsapp: para.contador!.whatsapp! } : null;
        if (contador) await gravarEvento(tx, u, { ...base, acao: 'mandou', detalhe: { para: contador.nome, fase: 'comecou' } }, agora);
        await anotar(this.auditoria, tx, u, 'gorjeta_fechou', { mes, pessoas: d!.dentro.length }, { unidadeId: id });
        return { fechamentoId, contador, como: comoVai(para) };
      });
      const fechado = `${comMaiuscula(mesEscrito(mes))} fechado.`;
      if (!feito) return { repetido: true, mensagem: `${comMaiuscula(mesEscrito(mes))} já tinha sido fechado por este toque.` };
      if (!feito.contador) return { repetido: false, mensagem: `${fechado} ${feito.como === 'pacote' ? 'A parte de cada um vai no pacote do contador.' : 'A planilha fica aqui para baixar.'}` };
      const { fase, motivo } = await this.envio.entregar(u, feito.fechamentoId, feito.contador);
      const foi = {
        foi: 'A planilha foi à contabilidade.', nao_foi: `A planilha não foi. ${motivo ?? ''}`.trim(), incerto: 'O WhatsApp da loja não respondeu, e não dá para saber se a planilha foi.',
      }[fase];
      return { repetido: false, mensagem: `${fechado} ${foi}` };
    });
  }

  async reabrir(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    exigirDisponivel();
    exigirPresidente(u);
    const { motivo, pedido } = lerPelaPorta(ReabrirDto, corpo);
    const porque = motivo.replace(/\s+/g, ' ').trim();
    if (!porque) throw recusa('Escreva o motivo.', 'MOTIVO_FALTA');
    const { alvo, mes, loja } = await this.fechamentoAberto(u, unidade, id, agora);
    const toque = toqueDe('reabriu', [alvo, porque]);
    return this.comAPagina(u, unidade, { mes, loja }, agora, async () => {
      const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
        if (await doMesmoToque(tx, u, pedido, toque)) return true;
        if (!(await reabrirFechamento(tx, u, alvo, porque, agora))) throw new NaoDaMais(`${comMaiuscula(mesEscrito(mes))} já foi reaberto.`, 'JA_REABERTO');
        await gravarEvento(tx, u, { loja, mes, acao: 'reabriu', fechamentoId: alvo, detalhe: { motivo: porque }, pedido, toque }, agora);
        await anotar(this.auditoria, tx, u, 'gorjeta_reabriu', { mes }, { unidadeId: loja });
        return false;
      });
      return { repetido, mensagem: `${comMaiuscula(mesEscrito(mes))} reaberto. Confira e feche de novo.` };
    });
  }

  /** "A gorjeta foi para a folha?" O Regem não lê a folha: quem sabe é a pessoa. */
  async folha(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    exigirDisponivel();
    exigirPresidente(u);
    const { foi, pedido } = lerPelaPorta(FolhaDto, corpo);
    const { alvo, mes, loja } = await this.fechamentoAberto(u, unidade, id, agora);
    const toque = toqueDe('folha', [alvo, foi]);
    return this.comAPagina(u, unidade, { mes, loja }, agora, async () => {
      const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
        if (await doMesmoToque(tx, u, pedido, toque)) return true;
        if ((await lerFechamento(tx, u.tenantId, alvo))?.reaberto !== false) throw new NaoDaMais(`${comMaiuscula(mesEscrito(mes))} foi reaberto. Feche de novo antes.`, 'JA_REABERTO');
        await gravarEvento(tx, u, { loja, mes, acao: 'folha', fechamentoId: alvo, detalhe: { foi }, pedido, toque, soPresidente: true }, agora);
        await anotar(this.auditoria, tx, u, 'gorjeta_folha', { mes, foi }, { unidadeId: loja, soPresidente: true });
        return false;
      });
      return { repetido, mensagem: foi ? 'Anotado: foi para a folha.' : 'Anotado: ainda não foi. Pergunte à contabilidade.' };
    });
  }

  /** A planilha para baixar: a do mês fechado ou, antes disso, a prévia do que se vê. Leva o CPF e o valor de cada um: cada uma fica na trilha. */
  async baixar(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()): Promise<Anexo> {
    exigirDisponivel();
    exigirPresidente(u);
    const q = lerPelaPorta(PlanilhaDaGorjetaDto, consulta);
    const a = await this.abrir(u, unidade, q.mes, agora);
    const id = lojaDoMes(a, q.loja);
    const { mes, tenantId } = a.r;
    const fechado = (await lerFechados(this.db, tenantId, mes)).fechados.get(id);
    let anexo: Anexo;
    if (fechado) anexo = (await planilhaDoFechado(this.db, tenantId, fechado)).anexo;
    else {
      const o = await this.oQueLer(u, a, id, idsDeFora(q.fora), agora);
      const { lido } = await this.db.transaction((tx) => this.lerDeNovo(tx, o), RETRATO);
      const { regra, taxa, agora: d } = lido;
      if (!regra || !taxa || !d?.conta) throw conflito('A conta deste mês ainda não está pronta. Não há planilha para baixar.', 'NADA_A_BAIXAR');
      const cadastro = await lerCadastro(this.db, { tenantId }, d.dentro.map((p) => p.id));
      anexo = planilhaDaGorjeta({ loja: o.loja, mes, regra, entrou: taxa.formas, ...d.conta, dentro: d.dentro, cadastro, fechado: null });
    }
    await naVezDaEmpresa(this.db, tenantId, (tx) => anotar(this.auditoria, tx, u, 'gorjeta_baixou', { mes, previa: !fechado }, { unidadeId: id, soPresidente: true }));
    return anexo;
  }

  // ─── A regra ───────────────────────────────────────────────────────────

  async verRegra(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()): Promise<RegraNaTela> {
    exigirDisponivel();
    exigirPresidente(u);
    const { loja } = lerPelaPorta(LojaDaRegraDto, consulta);
    return (await this.lerRegra(this.db, u, unidade, loja, agora)).naTela;
  }

  /** A regra de uma loja: vale para os meses que ainda não fecharam. Não pede o PIN, porque não paga nem manda nada: fica na trilha, com a data. */
  async confirmarRegra(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<{ feito: true; repetido: boolean; mensagem: string; regra: RegraNaTela }> {
    exigirDisponivel();
    exigirPresidente(u);
    const { loja, versao, pedido, forma, origem, retem, funcoes } = lerPelaPorta(ConfirmarRegraDto, corpo);
    const ditas = lerFuncoesDitas(funcoes);
    if (forma === 'nenhuma' && (origem !== null || retem !== 0)) throw recusa('Sem a regra, não há de onde ela vem nem o que ficar na loja.', 'CORPO_INVALIDO');
    if (forma !== 'nenhuma' && !origem) throw recusa('Diga de onde vem a regra: da convenção, de um acordo da loja ou do contrato.', 'ORIGEM_FALTA');
    const nova: RegraDaLoja | null = forma === 'nenhuma' ? null : { forma, origem: origem!, retem };
    const toque = toqueDe('regra', [loja.toLowerCase(), versao, nova, ditas]);

    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      if (await doMesmoToque(tx, u, pedido, toque)) return true;
      const { id, regra, teto, valem, naTela } = await this.lerRegra(tx, u, unidade, loja, agora);
      if (naTela.versao !== versao) throw conflito('A regra mudou depois que você abriu. Nada foi gravado: confira de novo.', 'REGRA_MUDOU', { regra: naTela });
      if (retem > teto.ate) throw recusa(teto.porque ?? `A convenção deixa a loja ficar com até ${teto.ate}%.`, 'RETEM_ACIMA', { ate: teto.ate, onde: teto.onde });
      const mudadas = funcoesMudadas(valem, ditas);
      if (ditas.some((f) => !valem.some((x) => x.id === f.id))) throw conflito('Uma das funções não está mais nesta loja. Abra de novo.', 'FUNCAO_FORA');
      const de = regra && { forma: regra.forma, origem: regra.origem, retem: regra.retem };
      const mudouARegra = JSON.stringify(de) !== JSON.stringify(nova);
      if (!mudouARegra && !mudadas.length) return false;
      if (mudouARegra) await gravarRegra(tx, u, id, nova, agora);
      await gravarFuncoes(tx, u, id, mudadas, agora);
      const detalhe = { de, para: nova, funcoes: mudadas.map(({ nome, entra, pontos }) => ({ nome, entra, pontos })) };
      await gravarEvento(tx, u, { loja: id, mes: null, acao: 'regra', detalhe, pedido, toque }, agora);
      await anotar(this.auditoria, tx, u, 'gorjeta_regra', { regra: nova ? regraEscrita(nova) : 'nenhuma', retem: nova?.retem ?? 0, funcoes: detalhe.funcoes }, { unidadeId: id, soPresidente: true });
      return false;
    });
    const regra = (await this.lerRegra(this.db, u, unidade, loja, agora)).naTela;
    return { feito: true, repetido, mensagem: nova ? 'Regra confirmada. Vale para os meses que ainda não fecharam.' : 'Gravado. Sem a regra, o Regem só soma o que entrou.', regra };
  }

  private async lerRegra(ex: Executor, u: AuthUser, unidade: string | null, loja: string, agora: Date): Promise<{
    id: string; regra: RegraGravada | null; teto: Teto; valem: FuncaoDaLoja[]; naTela: RegraNaTela;
  }> {
    const id = loja.toLowerCase();
    const { tenantId } = u;
    const v = await oQueVe(ex, u, unidade);
    const lojas = await lerLojas(ex, tenantId, agora);
    const dela = lojas.todas.find((l) => l.id === id && (!v.unidade || v.unidade === id));
    if (!dela) throw naoAchei('Esta loja não está aqui. Atualize a tela.', 'LOJA_NAO_ENCONTRADA');
    const regra = (await lerRegras(ex, tenantId)).get(id) ?? null;
    // Também as de quem saiu nos meses que ainda dá para fechar.
    const hoje = dataNoFuso(agora);
    const oMaisAntigo = mesesDaGorjeta(hoje).at(-1)!.mes;
    const valem = await lerFuncoes(ex, tenantId, id, lojas.todas.length === 1, primeiroDiaDoMes(oMaisAntigo));
    const { teto, aliquota } = (await lerNoFisco(ex, tenantId, lojas, agora)).get(id)!;
    const mes = mesSeguinte(mesDe(hoje), -1);
    const recorte = aliquota && (await lerRecorte(ex, { tenantId, mes, hoje, loja: id }));
    const total = recorte ? ((await lerTaxaDoMes(ex, recorte)).find((t) => t.loja.id === id)?.total ?? 0) : 0;
    const imposto = recadoDoImposto({ hoje, total, retem: regra?.retem ?? 0, teto: teto.ate, simples: aliquota !== null, aliquota: aliquota?.efetiva ?? null, mes: mesEscrito(mes) });
    const convencao = convencaoDaLoja(await lerConvencoes(ex, { tenantId, comValores: true }, lojas), id, lojas);
    const clausula = convencao?.itens.find((i) => i.chave === 'gorj') ?? null;
    return {
      id, regra, teto, valem,
      naTela: {
        loja: id, nome: dela.nome, versao: versaoDe(['regra', id, regra, valem.map((f) => [f.id, f.gerencia, f.dito])]),
        forma: regra?.forma ?? null, origem: regra?.origem ?? null, retem: regra?.retem ?? 0,
        confirmada: regra && `Confirmada por ${regra.por ?? 'alguém da equipe'} ${quandoFoi(regra.em, dela.hoje)}`, reter: { ...teto, opcoes: opcoesDeReter(teto.ate) },
        imposto: imposto && { texto: imposto.texto, onde: imposto.onde, fonte: imposto.fonte }, clausula: clausula && itemNaTela(clausula),
        funcoes: valem.map(({ id: funcao, nome, pessoas, gerencia, dito }) => ({ id: funcao, nome, pessoas, gerencia, ...(dito ?? deFabrica(gerencia)) })),
        lei: { texto: A_LEI, fonte: FONTES_DA_GORJETA.lei },
      },
    };
  }

  // ─── Por dentro ────────────────────────────────────────────────────────

  private async abrir(u: AuthUser, unidade: string | null, mes: string | undefined, agora: Date): Promise<Aberta> {
    const v = await oQueVe(this.db, u, unidade);
    const lojas = await lerLojas(this.db, u.tenantId, agora);
    const hoje = dataNoFuso(agora);
    const meses = mesesDaGorjeta(hoje);
    const oMes = mes ?? meses[1].mes;
    if (!meses.some((m) => m.mes === oMes)) throw recusa(`Escolha um mês de ${meses.at(-1)!.nome.toLowerCase()} a ${meses[0].nome.toLowerCase()}.`, 'MES_FORA');
    // O gerente chega sem a loja quando a empresa tem uma só; a que fechou no meio do mês não é dele.
    const dele = ehGerente(u) ? (u.unidadeId ?? (lojas.todas.length === 1 ? lojas.todas[0].id! : NIL_UUID)) : null;
    const r = await lerRecorte(this.db, { tenantId: u.tenantId, mes: oMes, hoje, loja: v.unidade ?? dele });
    if (!r) throw naoAchei('Esta loja não está na empresa.', 'LOJA_NAO_ENCONTRADA');
    return { v, lojas, r, hoje };
  }

  /** Quanto cada loja teve de taxa no mês e em que pé está. */
  private async lerCadaLoja({ lojas, r }: Aberta): Promise<{ taxaDe: (id: string) => TaxaDaLoja | null; lista: LojaNaLista[] }> {
    const { tenantId, mes } = r;
    const taxas = await lerTaxaDoMes(this.db, r);
    const regras = await lerRegras(this.db, tenantId);
    const { fechados, reabertos } = await lerFechados(this.db, tenantId, mes);
    const taxaDe = (id: string): TaxaDaLoja | null => taxas.find((t) => t.loja.id === id) ?? null;
    const lista = r.lojas.map((l) => lojaNaLista(l, situacaoDaLoja({
      mes, hoje: lojas.de(l.id).hoje, temRegra: regras.has(l.id), taxa: taxaDe(l.id)?.total ?? 0, fechado: fechados.has(l.id), reaberto: reabertos.has(l.id),
    })));
    return { taxaDe, lista };
  }

  private async lerUmaLoja(u: AuthUser, a: Aberta, l: LojaNaLista, taxa: TaxaDaLoja | null, deFora: readonly string[], agora: Date): Promise<LidoDaLoja> {
    const o = await this.oQueLer(u, a, l.id, deFora, agora, COM_A_CONTA.includes(l.situacao));
    return (await this.db.transaction((tx) => lerLojaNoMes(tx, { ...o, taxa }), RETRATO)).lido;
  }

  /** O que a leitura de uma loja pede. A Secullum se lê pelo banco do serviço dela: por isso vem antes, fora da transação (V136). */
  private async oQueLer(u: AuthUser, { v, lojas, r }: Aberta, id: string, deFora: readonly string[], agora: Date, comPonto = true): Promise<Omit<OQueLer, 'taxa'>> {
    const loja = r.lojas.find((l) => l.id === id)!;
    const rDela: Recorte = r.lojas.length === 1 ? r : { ...r, lojas: [loja], loja: id };
    return {
      r: rDela, loja: { ...loja, hoje: lojas.de(id).hoje }, lojas, cartoes: comPonto ? await lerCartoes(this.db, this.oficial, rDela) : SEM_CARTOES, ponto: this.ponto,
      deFora: new Set(deFora), ehPresidente: ehPresidente(u), pessoaVe: v.ajustes.gorjetaPessoaVe, agora,
    };
  }

  /** A loja como está agora, com a taxa lida junto. */
  private async lerDeNovo(ex: Executor, o: Omit<OQueLer, 'taxa'>): Promise<LojaNoMes> {
    return lerLojaNoMes(ex, { ...o, taxa: (await lerTaxaDoMes(ex, o.r)).find((t) => t.loja.id === o.loja.id) ?? null });
  }

  /** Um fechamento que quem pede enxerga, num mês que a tela ainda mostra: conferido antes de qualquer gravação. */
  private async fechamentoAberto(u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<{ alvo: string; mes: string; loja: string }> {
    const alvo = idDoFechamento(id);
    const f = await lerFechamento(this.db, u.tenantId, alvo);
    if (!f) throw naoAchei('Este fechamento não está mais aqui. Atualize a tela.', 'FECHAMENTO_NAO_ENCONTRADO');
    return { alvo, mes: f.mes, loja: lojaDoMes(await this.abrir(u, unidade, f.mes, agora), f.loja) };
  }

  /** O resultado com a página de agora; a recusa de quem viu outra coisa também a leva. */
  private async comAPagina(
    u: AuthUser, unidade: string | null, onde: { mes: string; loja: string }, agora: Date, fn: () => Promise<Pick<Feito, 'repetido' | 'mensagem'>>,
  ): Promise<Feito> {
    try {
      const { repetido, mensagem } = await fn();
      return { feito: true, repetido, mensagem, pagina: await this.ver(u, unidade, onde, agora) };
    } catch (e) {
      if (!(e instanceof NaoDaMais)) throw e;
      throw conflito(e.message, e.code, { pagina: await this.ver(u, unidade, onde, agora) });
    }
  }
}

/** A loja pedida, entre as que quem olha enxerga no mês. */
function lojaDoMes({ r }: Aberta, loja: string): string {
  const id = loja.toLowerCase();
  if (!r.lojas.some((l) => l.id === id)) throw naoAchei('Esta loja não está aqui. Atualize a tela.', 'LOJA_NAO_ENCONTRADA');
  return id;
}

/** A divisão de um mês que ainda dá para fechar. Senão, o porquê. */
function daParaFechar(l: LojaNoMes['lido']): NonNullable<LojaNoMes['lido']['agora']> {
  const mes = comMaiuscula(mesEscrito(l.mes));
  if (l.fechado) throw new NaoDaMais(`${mes} já foi fechado${l.fechado.f.por ? ` por ${l.fechado.f.por}` : ''}, ${quandoFoi(l.fechado.f.em, l.loja.hoje)}.`, 'JA_FECHADO');
  if (l.mes >= mesDe(l.loja.hoje)) throw new NaoDaMais(`${mes} ainda não acabou. Dá para fechar a partir de ${diaBr(primeiroDiaDoMes(mesSeguinte(l.mes)))}.`, 'MES_EM_CURSO');
  if (!l.taxa?.total) throw new NaoDaMais(`${mes} não teve taxa de serviço nesta loja. Não há o que dividir.`, 'SEM_TAXA');
  if (!l.agora) throw new NaoDaMais('Falta a regra para dividir. Sem ela confirmada, o Regem só soma.', 'SEM_REGRA');
  return l.agora;
}
