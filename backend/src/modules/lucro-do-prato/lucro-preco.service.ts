import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { noFuso } from '../../common/fuso-sql';
import { ifoodPeloOrzuniLigado } from '../../common/ifood-pelo-orzuni';
import { recusaDaPromocaoNoCardapio } from '../../common/preco-do-canal';
import { precosNa99Ligado } from '../../common/precos-na-99';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import type { CanalDePreco } from '../produto/produto-canais';
import { ProdutoService, type PedidoDePrecos } from '../produto/produto.service';
import { LUGARES, TEXTO_DO_LUGAR, type Lugar, type PorLugar } from './conta-do-prato';
import { ListaDeMudancasDto, MudarDto, PreviaDaVoltaDto, PreviaDto } from './dto/lucro.dto';
import { LucroPinService } from './lucro-pin.service';
import { conflito, exigirLigado, exigirLojas, exigirPresidente, linhas, naoAchei, naVezDaEmpresa, sqlInstante, UUID, type Executor } from './lucro.comum';
import {
  conferirAFrase, conferirOVisto, DIAS_PARA_VOLTAR, emOrdem, fraseDe, planejar, planoDoPrato, planoSemConta, precoMudou, quantosPratos, type Gravacao, type PlanoDoPrato,
  type PrecoDeAgora, type Verbo,
} from './mudanca-de-preco';
import { lerEnvios, resultadoNoAplicativo, type Aplicativo, type NoAplicativo } from './preco-nos-aplicativos';
import { QuadroDoLucroService } from './quadro-do-lucro.service';
import { camposDe, type Campos } from './quadro-do-lucro';
import type { QueVolta } from './tela-do-lucro';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O nome de cada lugar no catálogo: o "Preço no balcão" da Gestão é o canal `regem`. */
const CANAL: PorLugar<CanalDePreco> = { balcao: 'regem', cardapio: 'cardapio', ifood: 'ifood', '99food': '99food' };
export const LUGAR = Object.fromEntries(Object.entries(CANAL).map(([lugar, canal]) => [canal, lugar])) as Record<CanalDePreco, Lugar>;
/** Na trilha de cada preço, para se saber que mudou por aqui e não pela Gestão. */
const ORIGEM = 'lucro_do_prato';
/** Quantas mudanças a lista traz de cada vez. */
export const MUDANCAS_POR_VEZ = 20;
/** Até quantas mudanças se olham para dizer o que cada prato ainda pode desfazer: as dos 30 dias de uma loja cabem com folga. */
const MUDANCAS_DOS_30_DIAS = 200;
/** A mudança `m` ainda está nos 30 dias? O dia é o do banco: o prazo não depende do relógio de quem pergunta. */
const NO_PRAZO = sql`${noFuso('m.feita_em')}::date + ${DIAS_PARA_VOLTAR}::int >= ${noFuso('now()')}::date`;

// ─── O que a tela lê de uma mudança ──────────────────────────────────────────

/** Por que um preço não volta mais. */
export type NaoVolta = 'voltou' | 'mudou_depois' | 'saiu' | 'sem_o_aplicativo' | 'promocao' | 'prazo' | 'e_volta';
export type PrecoDaMudanca = Gravacao & { nome: string; volta: 'da' | NaoVolta; porque: string | null };
export type Mudanca = {
  id: string;
  em: string;
  quem: string | null;
  /** Esta mudança é a volta de outra. */
  voltaDe: string | null;
  /** O último dia em que dá para voltar. */
  voltaAte: string;
  /** Quantos pratos ainda podem voltar. */
  podemVoltar: number;
  precos: PrecoDaMudanca[];
};
type NoCadastro = { campos: Campos; promocao: number | null; marcado: Record<Aplicativo, boolean>; temCodigo: boolean };
type Lida = Mudanca & { cadastro: Map<string, NoCadastro> };

type DaPrevia = { pratos: PlanoDoPrato[]; quantos: number; volta: number | null; frase: string; voltaAte: string };
const previaDe = (verbo: Verbo, pratos: PlanoDoPrato[], voltaAte: string): DaPrevia => {
  const voltas = pratos.map((p) => p.volta).filter((v): v is number => v !== null);
  return { pratos, quantos: pratos.length, volta: voltas.length ? voltas.reduce((a, b) => a + b, 0) : null, frase: fraseDe(verbo, pratos.length), voltaAte };
};

/**
 * MUDAR O PREÇO PELO LUCRO DO PRATO, um ou vários, e VOLTAR ao de antes por 30 dias (LP-5 e LP-6). Só o presidente, com a prévia vista e o PIN
 * de aprovação. Quem grava é o caminho que já muda o preço (`ProdutoService`): as mesmas recusas, a loja avisada na hora e o iFood e a 99 pelas
 * filas de sempre. No Regem é tudo ou nada; em cada aplicativo, o resultado dele aparece depois, com o motivo quando não deu.
 *
 * A volta é uma mudança como as outras, com a lista que o Regem sabe devolver: o preço GRAVADO de cada lugar, também o que estava em branco. O
 * que mudou de novo depois fica como está.
 */
@Injectable()
export class LucroPrecoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly quadro: QuadroDoLucroService,
    private readonly produto: ProdutoService,
    private readonly pin: LucroPinService,
  ) {}

  /** O que muda em cada lugar com estes preços, e a lista exata do que se grava. Nada é gravado. */
  async previa(u: AuthUser, unidade: string | null, corpo: unknown): Promise<DaPrevia> {
    exigirLigado();
    exigirPresidente(u);
    const { mudancas } = lerPelaPorta(PreviaDto, corpo);
    const { pratos, hoje } = await this.quadro.ler(u.tenantId, await exigirLojas(this.db, u, unidade));
    return previaDe('mudar', planejar(pratos, mudancas), somarDias(hoje, DIAS_PARA_VOLTAR));
  }

  async mudar(u: AuthUser, unidade: string | null, corpo: unknown) {
    exigirLigado();
    exigirPresidente(u);
    const d = lerPelaPorta(MudarDto, corpo);
    // A repetição do mesmo toque vem antes de qualquer conferência (V149): ela já valeu, e o preço de agora é o dela.
    const repetida = await this.daChave(this.db, u.tenantId, d.chave, d.mudancas, null);
    if (repetida) return this.ver(u, repetida);
    const { pratos } = await this.quadro.ler(u.tenantId, await exigirLojas(this.db, u, unidade));
    conferirOVisto(pratos, d.mudancas);
    const gravar = emOrdem(planejar(pratos, d.mudancas).flatMap((p) => p.gravar));
    conferirAFrase('mudar', quantosPratos(gravar), d.frase);
    return this.gravar(u, 'mudar', d, gravar, null);
  }

  /**
   * O preço que a pessoa autorizou na página do PIN do Mister (`mudar_preco`): a mesma gravação da tela, para ele também voltar por 30 dias. Quem chama já
   * conferiu o PIN e o que a mensagem mostrou; o preço que mudou no meio é recusado aqui, com nada gravado. `chave`: uma por confirmação.
   */
  async pelaConversa(u: AuthUser, chave: string, gravacoes: readonly Gravacao[]): Promise<{ voltaAte: string }> {
    exigirLigado();
    exigirPresidente(u);
    const gravar = emOrdem(gravacoes);
    const repetida = await this.daChave(this.db, u.tenantId, chave, gravar, null);
    const { voltaAte } = repetida ? await this.ver(u, repetida) : await this.gravar(u, 'mudar', { chave }, gravar, null, true);
    return { voltaAte };
  }

  /** O que volta, o que fica como está e por quê. `pratos`: só alguns dos que mudaram juntos. */
  async previaDaVolta(u: AuthUser, unidade: string | null, id: string, corpo: unknown) {
    exigirLigado();
    exigirPresidente(u);
    const { pratos } = lerPelaPorta(PreviaDaVoltaDto, corpo);
    const { mudanca, planos } = await this.planoDaVolta(u, unidade, id, pratos);
    const ficam = mudanca.precos.filter((p) => p.volta !== 'da' && (!pratos || pratos.includes(p.prato)));
    return { ...previaDe('voltar', planos, mudanca.voltaAte), em: mudanca.em, quem: mudanca.quem, ficam };
  }

  async voltar(u: AuthUser, unidade: string | null, id: string, corpo: unknown) {
    exigirLigado();
    exigirPresidente(u);
    const d = lerPelaPorta(MudarDto, corpo);
    const repetida = await this.daChave(this.db, u.tenantId, d.chave, d.mudancas, id);
    if (repetida) return this.ver(u, repetida);
    const { mudanca, planos } = await this.planoDaVolta(u, unidade, id);
    // Só volta o que ainda dá, e exatamente como a prévia mostrou.
    const texto = (g: Gravacao) => JSON.stringify([g.prato, g.lugar, g.de, g.para]);
    const daVolta = new Set(planos.flatMap((p) => p.gravar).map(texto));
    const gravar = emOrdem(d.mudancas);
    const fora = gravar.filter((g) => !daVolta.has(texto(g)));
    if (fora.length || !gravar.length) {
      const deles = mudanca.precos.filter((p) => fora.some((g) => g.prato === p.prato && g.lugar === p.lugar));
      throw conflito('Um destes preços não volta mais como a tela mostrou. Nada foi mudado: confira a lista de agora.', 'VOLTA_MUDOU',
        deles.map(({ prato, nome, lugar, porque }) => ({ prato, nome, lugar, agora: mudanca.cadastro.get(prato)?.campos[lugar] ?? null, porque })));
    }
    conferirAFrase('voltar', quantosPratos(gravar), d.frase);
    return this.gravar(u, 'voltar', d, gravar, id);
  }

  /** Os preços mudados por aqui nos últimos 30 dias, do mais novo ao mais antigo. */
  async listar(u: AuthUser, consulta: unknown): Promise<{ mudancas: Mudanca[]; haMais: boolean }> {
    exigirLigado();
    exigirPresidente(u);
    const { antes } = lerPelaPorta(ListaDeMudancasDto, consulta);
    const lidas = await this.lerMudancas(
      this.db, u.tenantId,
      sql`${NO_PRAZO} ${
        antes ? sql`and (m.feita_em, m.id) < (select x.feita_em, x.id from lucro_mudanca x where x.id = ${antes}::uuid and x.tenant_id = m.tenant_id)` : sql``}`,
      MUDANCAS_POR_VEZ + 1,
    );
    return { mudancas: lidas.slice(0, MUDANCAS_POR_VEZ).map((m) => this.semOCadastro(m)), haMais: lidas.length > MUDANCAS_POR_VEZ };
  }

  /** Prato → a mudança mais nova que ainda dá para desfazer: o "Voltar ao preço de antes" da gaveta. Quem chama já conferiu o presidente. */
  async queVoltam(tenantId: string): Promise<Map<string, QueVolta>> {
    const de = new Map<string, QueVolta>();
    for (const m of await this.lerMudancas(this.db, tenantId, NO_PRAZO, MUDANCAS_DOS_30_DIAS))
      for (const p of m.precos) if (p.volta === 'da' && !de.has(p.prato)) de.set(p.prato, { mudanca: m.id, ate: m.voltaAte });
    return de;
  }

  /** Uma mudança, com o que cada aplicativo fez com o preço novo. A tela relê até não haver nada `indo`. */
  async ver(u: AuthUser, id: string) {
    exigirLigado();
    exigirPresidente(u);
    const mudanca = await this.umaMudanca(this.db, u.tenantId, id);
    const desde = sql`(select x.feita_em from lucro_mudanca x where x.id = ${mudanca.id}::uuid)`;
    const noApp = new Map<Aplicativo, Awaited<ReturnType<typeof lerEnvios>>>();
    for (const app of ['ifood', '99food'] as const)
      noApp.set(app, await lerEnvios(this.db, u.tenantId, app, mudanca.precos.filter((p) => p.lugar === app).map((p) => p.prato), desde));
    return {
      ...this.semOCadastro(mudanca),
      precos: mudanca.precos.map((p) => {
        const app = p.lugar === 'ifood' || p.lugar === '99food' ? p.lugar : null;
        const c = mudanca.cadastro.get(p.prato)!;
        const aplicativo: NoAplicativo | null =
          app && resultadoNoAplicativo(app, { mudouDepois: c.campos[app] !== p.para, marcado: c.marcado[app], temCodigo: c.temCodigo }, noApp.get(app)!.get(p.prato) ?? []);
        return { ...p, aplicativo };
      }),
    };
  }

  // ─── A gravação ────────────────────────────────────────────────────────────

  /** `comOPin`: o PIN de aprovação já foi conferido na página do Mister. */
  private async gravar(u: AuthUser, verbo: Verbo, d: { chave: string; pin?: string }, gravar: readonly Gravacao[], voltaDe: string | null, comOPin = false) {
    const { tenantId } = u;
    const pedidos = new Map<string, { id: string; precos: { canal: CanalDePreco; valor: string; visto: number | null }[] }>();
    for (const g of gravar) {
      if (!pedidos.has(g.prato)) pedidos.set(g.prato, { id: g.prato, precos: [] });
      pedidos.get(g.prato)!.precos.push({ canal: CANAL[g.lugar], valor: g.para === null ? '' : (g.para / 100).toFixed(2), visto: g.de });
    }
    const conferidos = await this.produto.conferirPrecos(tenantId, [...pedidos.values()] satisfies PedidoDePrecos[]);
    if (!comOPin) await this.pin.conferir(u, verbo === 'mudar' ? 'preco' : 'volta', d.pin);

    const naTransacao = naVezDaEmpresa(this.db, tenantId, async (tx) => {
      const repetida = await this.daChave(tx, tenantId, d.chave, gravar, voltaDe);
      if (repetida) return { id: repetida, mudados: [] };
      // A mudança nasce antes dos preços: o envio a um aplicativo marcado daqui em diante é dela.
      const [{ id }] = linhas(await tx.execute(sql`
        insert into lucro_mudanca (tenant_id, chave, volta_de, quem_id, quem_nome)
        values (${tenantId}::uuid, ${d.chave}::uuid, ${voltaDe}::uuid, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}) returning id::text as id`));
      const mudados = await this.produto.gravarPrecos(tx, tenantId, conferidos);
      const novos = sql`jsonb_to_recordset(${JSON.stringify(gravar)}::jsonb) as n(prato uuid, lugar text, de integer, para integer)`;
      await tx.execute(sql`
        insert into lucro_mudanca_item (mudanca_id, tenant_id, produto_id, lugar, de_centavos, para_centavos)
        select ${id}::uuid, ${tenantId}::uuid, n.prato, n.lugar, n.de, n.para from ${novos}`);
      if (voltaDe) {
        const voltaram = linhas(await tx.execute(sql`
          update lucro_mudanca_item i set volta_id = ${id}::uuid from ${novos}
           where i.mudanca_id = ${voltaDe}::uuid and i.tenant_id = ${tenantId}::uuid and i.produto_id = n.prato and i.lugar = n.lugar and i.volta_id is null returning i.lugar`));
        if (voltaram.length !== gravar.length) throw conflito('Um destes preços já voltou. Nada foi mudado: confira a lista de agora.', 'VOLTA_MUDOU');
      }
      return { id, mudados };
    });
    const { id, mudados } = await naTransacao.catch((e: unknown) => {
      throw comOsLugares(e);
    });
    await this.produto.avisarPrecos(tenantId, mudados, { id: u.colaboradorId ?? null, perfil: u.categoria ?? null }, ORIGEM);
    return this.ver(u, id);
  }

  /** A mudança que este toque já fez. O mesmo toque com outra lista é recusado: ninguém descobre depois qual das duas valeu. */
  private async daChave(ex: Executor, tenantId: string, chave: string, pedidas: readonly Gravacao[], voltaDe: string | null): Promise<string | null> {
    const lidas = linhas(await ex.execute(sql`
      select m.id::text as id, m.volta_de::text as volta_de, i.produto_id::text as prato, i.lugar, i.de_centavos as de, i.para_centavos as para
        from lucro_mudanca m left join lucro_mudanca_item i on i.mudanca_id = m.id
       where m.tenant_id = ${tenantId}::uuid and m.chave = ${chave}::uuid`));
    if (!lidas.length) return null;
    const feitas = lidas.filter((l) => l.prato);
    if ((lidas[0].volta_de ?? null) !== voltaDe || JSON.stringify(emOrdem(feitas as Gravacao[])) !== JSON.stringify(emOrdem(pedidas)))
      throw conflito('Este toque já foi usado para mudar outros preços. Abra de novo e confira.', 'CHAVE_USADA');
    return lidas[0].id;
  }

  // ─── A volta ───────────────────────────────────────────────────────────────

  /** O plano de devolver cada preço que ainda dá para voltar. Quem está na tela vai com a conta; quem saiu dela, só com o preço. */
  private async planoDaVolta(u: AuthUser, unidade: string | null, id: string, so?: readonly string[]): Promise<{ mudanca: Lida; planos: PlanoDoPrato[] }> {
    const [mudanca, { pratos }] = await Promise.all([this.umaMudanca(this.db, u.tenantId, id), this.quadro.ler(u.tenantId, await exigirLojas(this.db, u, unidade))]);
    const doQuadro = new Map(pratos.map((p) => [p.id, p]));
    const voltam = new Map<string, { nome: string; novos: Partial<Campos> }>();
    for (const p of mudanca.precos.filter((x) => x.volta === 'da' && (!so || so.includes(x.prato))))
      voltam.set(p.prato, { nome: p.nome, novos: { ...voltam.get(p.prato)?.novos, [p.lugar]: p.de } });
    const planos = [...voltam].map(([prato, { nome, novos }]) => {
      const p = doQuadro.get(prato);
      const c = mudanca.cadastro.get(prato)!;
      if (p) return planoDoPrato(p, novos);
      return planoSemConta({ prato, nome, campos: c.campos, promocao: c.promocao, vaiAoIfood: c.marcado.ifood && c.temCodigo, vaiA99: c.marcado['99food'] && c.temCodigo }, novos);
    });
    return { mudanca, planos };
  }

  private async umaMudanca(ex: Executor, tenantId: string, id: string): Promise<Lida> {
    const [m] = UUID.test(id) ? await this.lerMudancas(ex, tenantId, sql`m.id = ${id}::uuid`, 1) : [];
    if (!m) throw naoAchei('Não achei esta mudança de preço.', 'MUDANCA_NAO_ENCONTRADA');
    return m;
  }

  /** O cadastro de agora diz, preço a preço, se ainda dá para voltar. */
  private async lerMudancas(ex: Executor, tenantId: string, onde: SQL, limite: number): Promise<Lida[]> {
    const [lidas, ifood, na99] = await Promise.all([
      ex.execute(sql`
        select m.id::text as id, ${sqlInstante(sql`m.feita_em`)} as em, m.quem_nome as quem, m.volta_de::text as volta_de, (${noFuso('m.feita_em')}::date + ${DIAS_PARA_VOLTAR}::int)::text as volta_ate,
               ${NO_PRAZO} as no_prazo,
               coalesce((select jsonb_agg(jsonb_build_object('prato', i.produto_id, 'lugar', i.lugar, 'de', i.de_centavos, 'para', i.para_centavos, 'voltou', i.volta_id is not null,
                                  'nome', p.nome, 'vivo', p.deleted_at is null, 'venda', p.preco_venda, 'cardapio', p.preco_cardapio, 'preco_ifood', p.preco_ifood, 'preco_99', p.preco_99,
                                  'promocao', p.preco_promocional, 'no_ifood', p.no_ifood, 'na_99', p.na_99, 'tem_codigo', coalesce(p.codigo, '') <> '')
                                  order by lower(p.nome), p.id)
                           from lucro_mudanca_item i join produto p on p.id = i.produto_id and p.tenant_id = i.tenant_id
                          where i.mudanca_id = m.id and i.tenant_id = m.tenant_id), '[]'::jsonb) as precos
          from lucro_mudanca m
         where m.tenant_id = ${tenantId}::uuid and ${onde}
         order by m.feita_em desc, m.id desc limit ${limite}`),
      ifoodPeloOrzuniLigado(this.db, tenantId),
      precosNa99Ligado(this.db, tenantId),
    ]);
    const ligado: PorLugar<boolean> = { balcao: true, cardapio: true, ifood, '99food': na99 };
    return linhas(lidas).map((m): Lida => {
      const cadastro = new Map<string, NoCadastro>();
      for (const p of m.precos)
        cadastro.set(p.prato, {
          campos: camposDe({ venda: Number(p.venda ?? 0), cardapio: p.cardapio, precoIfood: p.preco_ifood, preco99: p.preco_99 }), promocao: p.promocao,
          marcado: { ifood: !!p.no_ifood, '99food': !!p.na_99 }, temCodigo: !!p.tem_codigo,
        });
      const precos = m.precos
        .map((p: any): PrecoDaMudanca => {
          const lugar = p.lugar as Lugar;
          const volta: PrecoDaMudanca['volta'] = m.volta_de ? 'e_volta' : p.voltou ? 'voltou' : !p.vivo ? 'saiu' : cadastro.get(p.prato)!.campos[lugar] !== p.para ? 'mudou_depois'
            : !ligado[lugar] ? 'sem_o_aplicativo' : !m.no_prazo ? 'prazo' : 'da';
          return { prato: p.prato, lugar, de: p.de, para: p.para, nome: p.nome, volta, porque: volta === 'da' ? null : PORQUE_NAO_VOLTA[volta](lugar) };
        })
        .sort((a: PrecoDaMudanca, b: PrecoDaMudanca) => (a.prato === b.prato ? LUGARES.indexOf(a.lugar) - LUGARES.indexOf(b.lugar) : 0));
      naPromocaoDeHoje(precos, cadastro);
      const podemVoltar = quantosPratos(precos.filter((p: PrecoDaMudanca) => p.volta === 'da'));
      return { id: m.id, em: m.em, quem: m.quem ?? null, voltaDe: m.volta_de ?? null, voltaAte: m.volta_ate, podemVoltar, precos, cadastro };
    });
  }

  private semOCadastro({ cadastro: _cadastro, ...m }: Lida): Mudanca {
    return m;
  }
}

const PORQUE_NAO_VOLTA: Record<NaoVolta, (lugar: Lugar) => string> = {
  voltou: () => 'Já voltou ao preço de antes.',
  mudou_depois: () => 'O preço mudou de novo depois.',
  saiu: () => 'O produto não está mais no cardápio.',
  sem_o_aplicativo: (lugar) => `O preço ${TEXTO_DO_LUGAR[lugar].onde} não está ligado nesta empresa agora.`,
  promocao: () => 'Com a promoção de hoje, o preço de antes não vale.',
  prazo: () => `Passou dos ${DIAS_PARA_VOLTAR} dias.`,
  e_volta: () => 'Esta mudança já é a volta de outra.',
};

/** O preço de antes que a promoção de hoje não deixa valer: o balcão e o cardápio digital do prato ficam como estão, os dois. */
function naPromocaoDeHoje(precos: PrecoDaMudanca[], cadastro: Map<string, NoCadastro>): void {
  const doRegem = (p: PrecoDaMudanca) => p.volta === 'da' && (p.lugar === 'balcao' || p.lugar === 'cardapio');
  for (const prato of new Set(precos.filter(doRegem).map((p) => p.prato))) {
    const deles = precos.filter((p) => p.prato === prato && doRegem(p));
    const c = cadastro.get(prato)!;
    const depois: Campos = { ...c.campos, ...Object.fromEntries(deles.map((p) => [p.lugar, p.de])) };
    const recusa = recusaDaPromocaoNoCardapio(depois.balcao / 100, depois.cardapio === null ? null : depois.cardapio / 100, c.promocao);
    if (recusa) for (const p of deles) Object.assign(p, { volta: 'promocao', porque: PORQUE_NAO_VOLTA.promocao(p.lugar) });
  }
}

/** O preço que mudou no meio volta do serviço do produto com o nome do canal de lá: aqui ele sai com o do lugar. */
function comOsLugares(e: unknown): unknown {
  const r = e instanceof ConflictException ? (e.getResponse() as { code?: string; details?: unknown }) : null;
  if (r?.code !== 'PRECO_MUDOU' || !Array.isArray(r.details)) return e;
  return precoMudou(r.details.map(({ id, nome, canal, agora }): PrecoDeAgora => ({ prato: id, nome, lugar: LUGAR[canal as CanalDePreco], agora })));
}
