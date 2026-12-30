import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { PONTO_OFICIAL_LEITURA, PONTO_SEM_RELOGIO, type PontoOficialLeitura } from '../../common/ponto-oficial-leitura';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { PacoteAvulsoService } from '../pacote-contador/pacote-avulso.service';
import { casoNaTela, oAcidentePede, type CasoNaTela } from './acidente-na-tela';
import { lerCasos, lerOCaso, type CasoLido } from './acidentes.leitura';
import type { PedeVoce } from './frases-da-saude';
import { conflito, linhas, naoAchei, naVezDaEmpresa, oQueVe, oQueVeDaPessoa, podeGravar, proibido, UUID, type Executor, type Visao } from './saude-trabalho.comum';
import { lerAjustes } from './saude-trabalho.leitura';

// UM ACIDENTE, para ler e para gravar: quem vê, e o caminho que toda gravação faz, na mesma ordem. A vez da empresa; o caso como está agora,
// no recorte de quem pede (404); o toque que a rede repetiu; a versão do que a tela mostrou (409, com o caso de agora); as recusas; a linha e
// a trilha. Só então, fora da transação, o que vai ao contador e o caso como ficou.

/**
 * O gerente vê os acidentes da loja dele enquanto o presidente deixar. É a mesma pergunta em toda porta, no aviso do prazo e no Mister: com o
 * ajuste desligado, nem a contagem sai.
 */
export const veOsAcidentes = async (ex: Executor, v: Visao): Promise<boolean> => v.presidente || (await lerAjustes(ex, v.tenantId)).gerenteVeAcidentes;
export async function quemVeOsAcidentes(ex: Executor, v: Visao): Promise<Visao> {
  if (!(await veOsAcidentes(ex, v)))
    throw proibido('O presidente deixou os acidentes só com ele. Se alguém se machucou, fale com ele agora: o prazo para comunicar é o dia útil seguinte.', 'ACIDENTES_FECHADOS');
  return v;
}

const naoAcheiOCaso = () => naoAchei('Este caso não está na sua lista. Abra de novo.', 'CASO_NAO_ENCONTRADO');
/** O caso aberto por engano não recebe mais nada. */
export function exigirNaLista(x: CasoLido): void {
  if (x.desfeito) throw conflito('Este caso saiu da lista: foi aberto por engano.', 'CASO_DESFEITO');
}

/** A ficha mudou entre a tela e o toque. Vira o 409 com o caso de agora fora da transação, que é onde ele se lê inteiro. */
class MudouNoMeio extends Error {}

/** O que toda gravação do caso devolve. */
export interface AnotadoNoCaso {
  /** A frase do aviso na tela. */
  feito: string;
  /** Já estava assim: nada foi gravado de novo. */
  repetido: boolean;
  /** Ainda não acabou (o papel que está saindo, ou que não saiu): o aviso na tela não comemora. */
  pendente: boolean;
  /** Como ficou. Nulo: quem pediu não o vê mais (o gerente que tirou da lista o que abriu errado). */
  caso: CasoNaTela | null;
}
export type FeitoNoCaso = Pick<AnotadoNoCaso, 'feito'> & Partial<Pick<AnotadoNoCaso, 'repetido' | 'pendente'>> & {
  /** Os recados ao contador, que saem depois do commit. */
  levar?: string[];
};

@Injectable()
export class SaudeCasoService {
  private readonly ponto: PontoOficialLeitura;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly avulso: PacoteAvulsoService,
    @Optional() @Inject(PONTO_OFICIAL_LEITURA) ponto?: PontoOficialLeitura,
  ) {
    this.ponto = ponto ?? PONTO_SEM_RELOGIO;
  }

  /** O caso como está, no recorte de quem pede. De outra loja, de outra empresa ou inexistente: a mesma resposta (V130). */
  async ler(ex: Executor, u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<{ v: Visao; x: CasoLido }> {
    const v = await quemVeOsAcidentes(ex, oQueVeDaPessoa(u, unidade));
    const [x] = UUID.test(id) ? await lerCasos(ex, this.avulso, v, agora, { id: id.toLowerCase() }) : [];
    if (!x) throw naoAcheiOCaso();
    return { v, x };
  }

  /** O que os casos abertos pedem, o prazo mais perto primeiro. Quem não os vê recebe uma lista vazia, que não diz se há algum. */
  async pedem(u: AuthUser, unidade: string | null, agora: Date): Promise<PedeVoce[]> {
    const v = oQueVe(u, unidade);
    if (!(await veOsAcidentes(this.db, v))) return [];
    const abertos = await lerCasos(this.db, this.avulso, v, agora, { abertos: true });
    return abertos.sort((a, b) => a.prazos.comunicar.localeCompare(b.prazos.comunicar)).map(oAcidentePede);
  }

  async naTela(u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<CasoNaTela> {
    const { v, x } = await this.ler(this.db, u, unidade, id, agora);
    return casoNaTela(await lerOCaso(this.db, { avulso: this.avulso, ponto: this.ponto }, v, x, agora), { presidente: v.presidente, grava: podeGravar(u), agora });
  }

  /** Mudou depois que a pessoa abriu: nada é gravado, e ela recebe como está agora. Só vale dentro de `comVersao`. */
  conferirVersao(x: CasoLido, versao: string): void {
    if (x.versao !== versao) throw new MudouNoMeio();
  }
  async comVersao<T>(u: AuthUser, unidade: string | null, id: string, agora: Date, fazer: () => Promise<T>): Promise<T> {
    try {
      return await fazer();
    } catch (e) {
      if (!(e instanceof MudouNoMeio)) throw e;
      throw conflito('Este caso mudou depois que você abriu. Nada foi gravado: confira de novo.', 'CASO_MUDOU', { caso: await this.naTela(u, unidade, id, agora) });
    }
  }

  /**
   * A gravação, e o que sai para o contador depois do commit. `fazer` só mexe no banco, e só pelo `tx`: num impasse, tudo se repete do começo.
   * O caso aberto por engano não recebe mais nada: quem o tira de novo recebe `seJaSaiu`.
   */
  async naVez<T extends { levar?: string[] }>(
    u: AuthUser, unidade: string | null, id: string, agora: Date, fazer: (tx: Executor, x: CasoLido, v: Visao) => Promise<T>, seJaSaiu?: T,
  ): Promise<T> {
    const r = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      if (seJaSaiu && (await this.jaSaiu(tx, u, unidade, id))) return seJaSaiu;
      const { v, x } = await this.ler(tx, u, unidade, id, agora);
      exigirNaLista(x);
      return fazer(tx, x, v);
    });
    if (r.levar?.length) await this.avulso.levar(r.levar);
    return r;
  }

  async noCaso(
    u: AuthUser, unidade: string | null, id: string, agora: Date, fazer: (tx: Executor, x: CasoLido, v: Visao) => Promise<FeitoNoCaso>, seJaSaiu?: FeitoNoCaso,
  ): Promise<AnotadoNoCaso> {
    const { feito, repetido = false, pendente = false } = await this.comVersao(u, unidade, id, agora, () => this.naVez(u, unidade, id, agora, fazer, seJaSaiu));
    return { feito, repetido, pendente, caso: await this.comoFicou(u, unidade, id, agora) };
  }

  /** Alguém já o tirou da lista? No recorte de quem pede. */
  private async jaSaiu(ex: Executor, u: AuthUser, unidade: string | null, id: string): Promise<boolean> {
    const v = await quemVeOsAcidentes(ex, oQueVeDaPessoa(u, unidade));
    if (!UUID.test(id) || (!v.presidente && !v.unidade)) return false;
    const [l] = linhas(
      await ex.execute(sql`
        select 1 from sst_acidente where id = ${id}::uuid and tenant_id = ${v.tenantId}::uuid ${v.unidade ? sql`and unidade_id = ${v.unidade}::uuid` : sql``} and desfeito_em is not null`),
    );
    return !!l;
  }
  /** O caso depois da gravação. O que saiu da lista, só o presidente continua vendo. */
  async comoFicou(u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<CasoNaTela | null> {
    const some = !oQueVeDaPessoa(u, unidade).presidente && (await this.jaSaiu(this.db, u, unidade, id));
    return some ? null : this.naTela(u, unidade, id, agora);
  }
}
