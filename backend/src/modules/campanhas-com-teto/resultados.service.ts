import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerAnuncios, type AnunciosDaLoja } from './anuncio.leitura';
import { asLojasDe, diaDe, ehPresidente, exigirDisponivel, linhas, oErro, type Loja } from './campanhas.comum';
import { emCentavos, juntar, pediramAMais, sobrouDepois, veredito, type Juntas, type Veredito } from './campanhas.contas';
import { lerAvulsas, lerPropostas, type CampanhaFeita, type Proposta } from './propostas.leitura';
import { contaAte, medirCampanhas, type MedidaDaCampanha } from './resultado.leitura';

// DELIVERY › MARKETING › RESULTADOS (fase CV3): quem recebeu contra quem ficou sem receber, campanha por campanha e todas juntas, e o anúncio pago
// que o Liame mediu. O que sobrou é o que ficou dos pedidos a mais, já sem o custo das mensagens (CV-7). O gerente vê os pedidos das campanhas da
// loja dele; o que sobrou, o custo e o anúncio são só do presidente.

export const DIAS_DO_RESULTADO = 90;

export type ResultadoDaCampanha = {
  id: string; de: 'proposta' | 'campanha'; nome: string; lojaId: string | null; loja: string | null; dia: string;
  recebeu: { pessoas: number; pediram: number }; ficouSem: { pessoas: number; pediram: number } | null;
  aMais: number | null; veredito: Veredito; contaAte: string | null;
  /** Em centavos, só para o presidente. `sobrou` é nulo quando não se sabe quanto um pedido deixa. */
  custo?: number; sobrou?: number | null;
};
/** Quanto sobra de um pedido da última proposta que tem a conta: é com ele que se compara o que cada pedido do anúncio custou. */
export type QuantoDeixa = { produto: string; centavos: number };

@Injectable()
export class ResultadosService {
  private readonly log = new Logger('CampanhasComTeto');

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async tela(u: AuthUser, unidade: string | null, agora = Date.now()) {
    exigirDisponivel();
    const lojas = await asLojasDe(this.db, u, unidade);
    const presidente = ehPresidente(u);
    const [propostas, avulsas] = await Promise.all([
      lerPropostas(this.db, { tenantId: u.tenantId, lojas: lojas.map((l) => l.id), agora, dias: DIAS_DO_RESULTADO }), lerAvulsas(this.db, u.tenantId, agora, { dias: DIAS_DO_RESULTADO }),
    ]);
    const feitas = [
      ...propostas.flatMap((p) => (p.campanha ? [{ de: 'proposta' as const, id: p.id, nome: p.nome, lojaId: p.lojaId, feita: p.campanha, sobra: p.conta?.sobra ?? null }] : [])),
      ...avulsas.map((a) => ({ de: 'campanha' as const, id: a.id, nome: a.nome, lojaId: null, feita: a.feita, sobra: null })),
    ].filter((x) => x.feita.enviadas > 0);
    const medidas = await medirCampanhas(this.db, u.tenantId, feitas.map((x) => x.feita.id));
    const campanhas = feitas
      .flatMap((x) => {
        const m = medidas.get(x.feita.id);
        return m ? [{ m, linha: daCampanha(x, m, lojas, agora, presidente) }] : [];
      })
      .sort((a, b) => b.m.primeiraEm - a.m.primeiraEm || (a.linha.id < b.linha.id ? -1 : 1));
    // Só se somam as que tiveram gente sem receber: sem o outro lado, não há comparação.
    const comparadas = campanhas.filter((x) => x.m.c > 0).map((x) => x.m);
    const juntas: Juntas | null = comparadas.length ? juntar(comparadas) : null;
    return {
      hoje: dataNoFuso(new Date(agora)), veDinheiro: presidente, lojas: lojas.map((l) => ({ id: l.id, nome: l.nome })), desde: campanhas.at(-1)?.linha.dia ?? null, campanhas: campanhas.map((x) => x.linha), juntas,
      ...(presidente ? { anuncio: await this.oAnuncio(u.tenantId, lojas, propostas, agora) } : {}),
    };
  }

  /** Só o anúncio pago destas lojas, com o que um pedido deixa: o aviso da verba não precisa medir campanha nenhuma. */
  async soOAnuncio(tenantId: string, lojas: Loja[], agora = Date.now()): Promise<{ naoLi: boolean; lojas: AnunciosDaLoja[]; deixa: QuantoDeixa | null }> {
    return this.oAnuncio(tenantId, lojas, await lerPropostas(this.db, { tenantId, lojas: lojas.map((l) => l.id), agora, dias: DIAS_DO_RESULTADO }), agora);
  }

  /** O Liame que não respondeu não derruba o resultado das campanhas: a tela diz que não leu, e não que não há anúncio. */
  private async oAnuncio(tenantId: string, lojas: Loja[], propostas: Proposta[], agora: number): Promise<{ naoLi: boolean; lojas: AnunciosDaLoja[]; deixa: QuantoDeixa | null }> {
    try {
      const [doLiame, deixa] = await Promise.all([lerAnuncios(this.db, tenantId, lojas, agora), this.quantoDeixa(tenantId, propostas)]);
      return { naoLi: false, lojas: doLiame, deixa };
    } catch (e) {
      this.log.warn(`o anúncio do Liame não foi lido (empresa ${tenantId.slice(0, 8)}): ${oErro(e)}`);
      return { naoLi: true, lojas: [], deixa: null };
    }
  }

  private async quantoDeixa(tenantId: string, propostas: Proposta[]): Promise<QuantoDeixa | null> {
    const [p] = propostas.filter((x) => x.produtoId && (x.conta?.sobra ?? 0) > 0).sort((a, b) => b.criadaEm - a.criadaEm || b.numero - a.numero);
    if (!p) return null;
    const [produto] = linhas(await this.db.execute(sql`select nome from produto where id = ${p.produtoId}::uuid and tenant_id = ${tenantId}::uuid`));
    return produto ? { produto: String(produto.nome), centavos: p.conta!.sobra! } : null;
  }
}

function daCampanha(
  x: { de: 'proposta' | 'campanha'; id: string; nome: string; lojaId: string | null; feita: CampanhaFeita; sobra: number | null }, m: MedidaDaCampanha, lojas: Loja[], agora: number, presidente: boolean,
): ResultadoDaCampanha {
  const custo = emCentavos(x.feita.gastouDm);
  const loja = lojas.find((l) => l.id === x.lojaId) ?? null;
  return {
    id: x.id, de: x.de, nome: x.nome, lojaId: x.lojaId, loja: loja?.nome ?? null, dia: diaDe(m.primeiraEm, (loja ?? lojas[0])?.fuso ?? null),
    recebeu: { pessoas: m.r, pediram: m.p }, ficouSem: m.c > 0 ? { pessoas: m.c, pediram: m.q } : null, aMais: pediramAMais(m), veredito: veredito(m, x.sobra, custo), contaAte: contaAte(m, agora),
    ...(presidente ? { custo, sobrou: sobrouDepois(m, x.sobra, custo) } : {}),
  };
}
