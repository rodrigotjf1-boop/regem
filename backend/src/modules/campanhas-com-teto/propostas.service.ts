import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { asLojasDe, diaDe, ehPresidente, horaDe, naoAcheiAProposta, type Loja } from './campanhas.comum';
import { custoEmCentavos, emCentavos, paraSePagar } from './campanhas.contas';
import { ofertasQueMudaram, type OfertaMudou } from './oferta-de-agora';
import type { Parou } from './parar-campanha';
import type { Contagem } from './proposta.leitura';
import type { Porque } from './proposta.montagem';
import { lerAvulsas, lerPropostas, situacaoNaTela, type CampanhaAvulsa, type CampanhaFeita, type Proposta, type Situacao } from './propostas.leitura';
import { QuemRecebeService, type Contexto } from './quem-recebe.service';
import { contaAte, medirCampanhas } from './resultado.leitura';
import { mesDe, mesSeguinte, TetoService, type MesDoTeto } from './teto.service';

// DELIVERY › MARKETING › PROPOSTAS (fase CV1): o teto do mês, o que pede o presidente e a lista das campanhas. O gerente vê as da loja dele, o
// motivo e quantas pessoas; o teto, o custo e o que vem da venda (as médias do dia fraco, a conta do pedido) não saem daqui para ele.

/** Quando ela sai, no relógio da loja. */
export type Quando = { dia: string; hora: string };
export type ItemDaLista = {
  id: string; de: 'proposta' | 'campanha'; numero: number | null; sit: Situacao; motivo: Proposta['motivo'] | null; nome: string; lojaId: string | null; loja: string | null;
  quando: Quando; quantos: number | null; escritaPor: string | null; pedidaPor: string | null; porque: Porque; sorteia: boolean;
  /** O que a mensagem anuncia já não vale: o preço mudou, ou o prato não está à venda. A marcada não sai assim. */
  mudou: OfertaMudou | null;
  /** Por que ela não saiu, ou parou no meio. */
  parou: Parou | null;
  /** Em centavos, só para o presidente. */
  custo?: number | null;
};

/** De quais ainda importa saber se o preço e o prato valem: das que ainda podem sair. */
const PODE_SAIR: readonly (Situacao | null)[] = ['pedir', 'marcada', 'nao_saiu'];

/** As médias de venda são receita: o gerente fica com a queda e desde quando. */
const semReceita = (p: Porque): Porque => (p.fraco ? { ...p, fraco: { diaDaSemana: p.fraco.diaDaSemana, queda: p.fraco.queda, semanas: p.fraco.semanas } as Porque['fraco'] } : p);

/** A mensagem que sai pelo QR Code não é cobrada pela Meta. */
export const custoDe = (c: Pick<Contexto, 'envio'>, mensagens: number): number => (c.envio.caminho === 'qrcode' ? 0 : custoEmCentavos(mensagens));

@Injectable()
export class PropostasService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB, private readonly quem: QuemRecebeService, private readonly teto: TetoService) {}

  async tela(u: AuthUser, unidade: string | null, agora = Date.now()) {
    const lojas = await asLojasDe(this.db, u, unidade);
    const c = await this.quem.contexto(u.tenantId, agora);
    const mes = mesDe(new Date(agora));
    const presidente = ehPresidente(u);
    const [propostas, avulsas, doMes] = await Promise.all([
      lerPropostas(this.db, { tenantId: u.tenantId, lojas: lojas.map((l) => l.id), agora }), lerAvulsas(this.db, u.tenantId, agora), this.teto.lerMes(this.db, u.tenantId, mes),
    ]);
    const mudaram = await ofertasQueMudaram(this.db, u.tenantId, propostas.filter((p) => PODE_SAIR.includes(situacaoNaTela(p))).map((p) => p.id));
    const itens: ItemDaLista[] = [];
    for (const p of propostas) {
      const sit = situacaoNaTela(p);
      // A que passou da hora sai da lista já, mesmo antes de a rotina a fechar.
      if (!sit || (sit === 'pedir' && p.saiEm <= agora)) continue;
      itens.push(this.item(c, p, sit, presidente, sit === 'pedir' ? (await this.quem.contar(c, this.paraQuem(p))).recebem : null, mudaram.get(p.id) ?? null));
    }
    for (const a of avulsas) itens.push(this.itemAvulso(c, a, presidente));
    return {
      hoje: dataNoFuso(new Date(agora)), mes, mudaOTeto: presidente, lojas: lojas.map((l) => ({ id: l.id, nome: l.nome })), semTeto: c.ajustes.tetoCentavos === null,
      chegou: !!doMes && (doMes.quadro.chegou || doMes.chegouEm !== null), volta: mesSeguinte(mes), whatsapp: c.envio,
      olhou: c.ajustes.olhouEm ? { em: c.ajustes.olhouEm, falhou: c.ajustes.olharFalhou } : null,
      ajustes: { versao: c.ajustes.versao, porSemana: c.ajustes.porSemana, pctSemReceber: c.ajustes.pctSemReceber, diasEntreOfertas: c.diasEntreOfertas },
      ...(presidente ? { teto: doMes && this.oTeto(doMes, itens, propostas, mes) } : {}),
      campanhas: itens,
    };
  }

  private oTeto(m: MesDoTeto, itens: ItemDaLista[], propostas: Proposta[], mes: string) {
    // Só as que saem neste mês: a do mês que vem entra no teto dele.
    const daqui = new Set(propostas.filter((p) => mesDe(new Date(p.saiEm)) === mes).map((p) => p.id));
    const esperam = itens.filter((i) => i.sit === 'pedir' && daqui.has(i.id));
    const centavos = esperam.reduce((t, i) => t + (i.custo ?? 0), 0);
    return {
      centavos: m.quadro.teto, saiu: m.quadro.saiu, marcado: m.quadro.marcado, cabe: m.quadro.cabe,
      partes: [...m.saiu.map((p) => ({ nome: p.nome, mensagens: p.mensagens, centavos: p.centavos, marcada: false })), ...m.marcado.map((p) => ({ nome: p.nome, mensagens: p.mensagens, centavos: p.centavos, marcada: true }))],
      comAsPropostas: esperam.length ? { quantas: esperam.length, centavos, sobra: m.quadro.cabe - centavos } : null,
    };
  }

  paraQuem = (p: Pick<Proposta, 'id' | 'lojaId' | 'publico' | 'soMaiores' | 'saiEm'>) => ({ id: p.id, unidadeId: p.lojaId, publico: p.publico, soMaiores: p.soMaiores, saiEm: p.saiEm });
  private daLoja = (c: Contexto, id: string | null): Pick<Loja, 'nome' | 'fuso'> | null => c.lojas.find((l) => l.id === id) ?? null;
  private quando(c: Contexto, lojaId: string | null, ms: number): Quando {
    const fuso = (this.daLoja(c, lojaId) ?? c.lojas[0])?.fuso ?? null;
    return { dia: diaDe(ms, fuso), hora: horaDe(ms, fuso) };
  }

  private item(c: Contexto, p: Proposta, sit: Situacao, presidente: boolean, recebem: number | null, mudou: OfertaMudou | null): ItemDaLista {
    const feita = p.campanha;
    return {
      id: p.id, de: 'proposta', numero: p.numero, sit, motivo: p.motivo, nome: p.nome, lojaId: p.lojaId, loja: this.daLoja(c, p.lojaId)?.nome ?? null,
      // Da segurada, o que interessa é quando alguém a escreveu.
      quando: this.quando(c, p.lojaId, sit === 'segurada' ? p.criadaEm : (feita?.primeiraEm ?? p.saiEm)), quantos: sit === 'pedir' ? recebem : feita ? quantosDe(feita) : (p.parou?.faltavam ?? null),
      escritaPor: p.criadaPor, pedidaPor: p.pedidaPor, porque: presidente ? p.porque : semReceita(p.porque), sorteia: true, mudou, parou: p.parou,
      ...(presidente ? { custo: sit === 'pedir' ? custoDe(c, recebem ?? 0) : feita ? custoDaFeita(feita) : null } : {}),
    };
  }
  private itemAvulso(c: Contexto, a: CampanhaAvulsa, presidente: boolean): ItemDaLista {
    const sit: Situacao = a.feita.enviadas > 0 || a.feita.status === 'concluida' ? 'mandada' : 'marcada';
    return {
      id: a.id, de: 'campanha', numero: null, sit, motivo: null, nome: a.nome, lojaId: null, loja: null, quando: this.quando(c, null, a.feita.primeiraEm ?? a.feita.comecaEm), quantos: quantosDe(a.feita),
      escritaPor: a.criadaPor, pedidaPor: null, porque: {}, sorteia: a.feita.controle > 0, mudou: null, parou: null, ...(presidente ? { custo: custoDaFeita(a.feita) } : {}),
    };
  }

  // ─── uma só ────────────────────────────────────────────────────────────

  /** A proposta que esta pessoa pode ver, em qualquer situação. Fora da loja dela, a resposta é a de quem não existe. */
  async achar(u: AuthUser, unidade: string | null, id: string, agora: number): Promise<Proposta> {
    const lojas = await asLojasDe(this.db, u, unidade);
    const [p] = await lerPropostas(this.db, { tenantId: u.tenantId, lojas: lojas.map((l) => l.id), agora }, id);
    if (!p) throw naoAcheiAProposta();
    return p;
  }

  async uma(u: AuthUser, unidade: string | null, id: string, agora = Date.now()) {
    const lojas = await asLojasDe(this.db, u, unidade);
    const c = await this.quem.contexto(u.tenantId, agora);
    const presidente = ehPresidente(u);
    const [p] = await lerPropostas(this.db, { tenantId: u.tenantId, lojas: lojas.map((l) => l.id), agora }, id);
    if (!p) {
      const [a] = await lerAvulsas(this.db, u.tenantId, agora, { id });
      if (!a) throw naoAcheiAProposta();
      return { ...this.itemAvulso(c, a, presidente), mensagem: a.mensagem, versao: null, medida: await this.medida(u.tenantId, a.feita, agora), podeDesistir: false };
    }
    const sit = situacaoNaTela(p);
    if (!sit) throw naoAcheiAProposta();
    const quem = sit === 'pedir' ? await this.quem.contar(c, this.paraQuem(p)) : null;
    const mudou = PODE_SAIR.includes(sit) ? ((await ofertasQueMudaram(this.db, u.tenantId, [p.id])).get(p.id) ?? null) : null;
    const comum = {
      ...this.item(c, p, sit, presidente, quem?.recebem ?? null, mudou), mensagem: p.mensagem, versao: p.versao, publico: p.publico.nome, publicoDias: p.publico.dias, soMaiores: p.soMaiores, whatsapp: c.envio,
      lei: p.lei, passou: sit === 'pedir' && p.saiEm <= agora, decididaPor: p.decididaPor, podeDesistir: sit === 'marcada' && p.campanha!.comecaEm > agora,
      medida: p.campanha ? await this.medida(u.tenantId, p.campanha, agora) : null, idade: p.lei?.regra === 'bebida' || p.soMaiores ? await this.idade(c, p) : null,
    };
    if (!quem) return { ...comum, quem: null };
    return { ...comum, quem: { ...quem, diasEntreOfertas: c.diasEntreOfertas }, ...(presidente ? { conta: await this.aConta(c, p, quem) } : {}) };
  }

  /** Quanto custa e com quantos pedidos a mais ela se paga. Só o presidente recebe. */
  private async aConta(c: Contexto, p: Proposta, quem: Contagem) {
    const mes = mesDe(new Date(p.saiEm));
    // O que ainda cabe sai do mesmo quadro que a tela mostra: outra conta do mesmo número diferia em um centavo.
    const doMes = await this.teto.lerMes(this.db, c.tenantId, mes);
    const custo = custoDe(c, quem.recebem);
    return {
      mensagens: custo, mes, outroMes: mes !== mesDe(new Date(c.agora)), cabe: doMes?.quadro.cabe ?? null, pedido: p.conta,
      desconto: p.conta ? p.conta.cheio - p.conta.preco : null, sePagaCom: paraSePagar(custo, p.conta?.sobra ?? null),
    };
  }

  /** De quem combina com a oferta de bebida, quem disse ter 18 anos ou mais. */
  private async idade(c: Contexto, p: Proposta) {
    const x = await this.quem.contar(c, { ...this.paraQuem(p), soMaiores: true });
    const combinam = x.combinam - x.sairam;
    return { combinam, disseram: combinam - x.semIdade };
  }

  private async medida(tenantId: string, feita: CampanhaFeita, agora: number) {
    const m = (await medirCampanhas(this.db, tenantId, [feita.id])).get(feita.id);
    return m ? { r: m.r, p: m.p, c: m.c, q: m.q, contaAte: contaAte(m, agora) } : null;
  }
}

/** Quem já recebeu, mais quem ainda está na fila. */
const quantosDe = (f: CampanhaFeita): number => f.enviadas + f.pendentes;
const custoDaFeita = (f: CampanhaFeita): number => emCentavos(f.gastouDm + f.vaiGastarDm);
