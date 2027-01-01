import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { perfilPadrao, podeAcessar } from '../../../auth/permissoes';
import { uuidDeChave } from '../../../common/id-deterministico';
import type { AreaPeloMister, FeitoPeloMister, LidoPeloMister, ProntoPeloMister, SemPronto, VistaDoMister } from '../../../common/pelo-mister';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { sugestoesDeForaLigadas } from '../../../common/sugestoes-de-fora';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { ehPresidente, linhas, listaPg, lojasVisiveis, semOsDados, UUID, type Executor, type Loja } from '../../compras-prontas/compras-prontas.comum';
import { PedidoManutencaoService } from '../../pedido-manutencao/pedido-manutencao.service';
import { ABERTA, COM_ACESSO_VIVO, fechar, lerLinhas, ultimoSinal, type Linha } from './banco';
import { ACOES_DE_FORA, ehTipoDeFora, ONDE_FICAM_AS_SUGESTOES, ROTA_DAS_SUGESTOES, type AcaoDeFora, type EfeitoDeFora, type TipoDeFora } from './catalogo';
import { fecharAsRespondidas, oQueAFilaDiz, type NaFila } from './conferir.service';
import {
  comOPorque, daParaReligar, JA_MUDOU, jaPedido, junta, mudouDesde, nomeDito, pedidoDoAparelho, PERDEU, ROTA_DO_CATALOGO, semLigacaoDoIfood, textoDaManutencao, textoDoDeixar, textoDoReligar, type Dita, type Ditado, type Onde,
} from './falas';
import { lerAssunto, oQueContaram, oQueProporDe, sistemaDoTipo, tiposDaAcao, tiposDoAssunto, type DitaNaConversa, type SinalDaLoja } from './na-conversa';
import { aparelhosEmManutencao, jaSeCuida, jaSeSabe, oAparelho, oQueSeSabe, refDoAparelho, type OQueSeSabe } from './o-que-o-regem-sabe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS SUGESTÕES DE FORA PELO MISTER — conta o que há, e faz o que a pessoa autorizou, pelos caminhos que o Regem já tem.
//
//  • Depois do toque, tudo se confere de novo, com as linhas travadas: quem pode agora, a loja, o prazo, o acesso do sistema, e se o conteúdo ainda é o que a
//    mensagem mostrou. O "sim" dado ao conteúdo de antes não faz nada: a pessoa vê o de agora, e o toque seguinte dela vale para ele.
//  • Quem chega depois encontra `pedida_em`: a mesma situação é pedida uma vez só, venha o toque de quem vier.
//  • "Feito" só com o resultado relido: a resposta do iFood na fila, ou o pedido de manutenção no banco.

const TELA: Record<TipoDeFora, 'loja' | 'manutencao' | null> = { 'cardapio.item_fora_do_ar': 'loja', 'totem.parado': 'manutencao', 'tv.parada': 'manutencao', 'campanha.espera_aprovacao': null };
/** O perfil de agora, como a tela de cada uma pede. */
const podeVer = (u: AuthUser, t: TipoDeFora): boolean => {
  const tela = TELA[t];
  return ehPresidente(u) || (tela !== null && u.categoria === 'gerente' && podeAcessar(u.permissoes ?? perfilPadrao('gerente').permissoes, tela));
};
const QUEM_VE: Record<TipoDeFora, string> = {
  'cardapio.item_fora_do_ar': 'o presidente, ou um gerente com Loja (perfil) no perfil', 'totem.parado': 'o presidente, ou um gerente com Manutenção no perfil',
  'tv.parada': 'o presidente, ou um gerente com Manutenção no perfil', 'campanha.espera_aprovacao': 'o presidente',
};
const DESLIGADA: SemPronto = { erro: 'O que os outros sistemas avisam ainda não está disponível neste servidor.', porque: 'nao_tem' };
/** O segundo toque da mesma pessoa vale para o que ela acabou de ver. */
const MOSTRADA_VALE_MIN = 10;
const HORAS_DA_RECUSA = 12;

const ehAcao = (a: string): a is AcaoDeFora => (ACOES_DE_FORA as readonly string[]).includes(a);
function lerDitado(acao: AcaoDeFora, x: unknown): Ditado | null {
  const d = (x ?? {}) as Partial<Ditado>;
  if (!ehTipoDeFora(d.tipo) || !tiposDaAcao(acao).includes(d.tipo) || !Array.isArray(d.itens) || !d.itens.length) return null;
  return d.itens.every((i) => UUID.test(String(i?.id)) && typeof i.marca === 'string') ? { tipo: d.tipo, itens: d.itens } : null;
}

/** O que a transação do toque decidiu: a resposta pronta, ou as que vão ser pedidas fora dela. */
type Decidido = { responde: FeitoPeloMister } | { vao: Dita[]; deFora: string | null; o: Onde };

@Injectable()
export class ForaPeloMisterService implements AreaPeloMister {
  private readonly log = new Logger('SugestoesDeFora');
  /** Quanto o toque espera o iFood antes de dizer que ele ainda não respondeu. O teste encurta. */
  protected esperaDoIfood = { ateMs: 15_000, cadaMs: 700 };

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly manutencao: PedidoManutencaoService,
  ) {}

  // ─── Consultar ─────────────────────────────────────────────────────────────

  async consultar(u: AuthUser, unidade: string | null, pedido: Record<string, unknown>, vista: VistaDoMister, agora = new Date()): Promise<LidoPeloMister | SemPronto> {
    if (!sugestoesDeForaLigadas()) return DESLIGADA;
    const pedidos = tiposDoAssunto(lerAssunto(pedido.assuntoDeFora));
    const tipos = pedidos.filter((t) => podeVer(u, t));
    if (!tipos.length) return { erro: 'Este perfil não vê isso no Regem.', porque: 'perfil', quemPode: QUEM_VE[pedidos[0]] };
    const lojas = await lojasVisiveis(this.db, u, unidade);
    if (!lojas.length) return { erro: 'O seu acesso não está ligado a uma loja. Peça ao presidente para ligar.', porque: 'perfil', quemPode: 'o presidente' };
    const ds = await this.asDaConversa(
      u, lojas, tipos, sql`((${ABERTA(agora)}) or (s.situacao = 'nao_deu' and s.motivo like 'ifood%' and s.fechada_em > ${agora.toISOString()}::timestamptz - make_interval(hours => ${HORAS_DA_RECUSA}::int)))`, agora,
    );
    return { dados: oQueContaram(ds, await this.sinais(u, lojas, tipos, ds), { valores: vista.valores, agora }), rota: tipos.every((t) => t === 'cardapio.item_fora_do_ar') ? ROTA_DO_CATALOGO : ROTA_DAS_SUGESTOES };
  }

  /** As que esta pessoa vê, com o nome e com o que o Regem já sabe. A campanha da empresa inteira não tem loja. */
  private async asDaConversa(u: AuthUser, lojas: readonly Loja[], tipos: readonly TipoDeFora[], quais: ReturnType<typeof sql>, agora: Date): Promise<DitaNaConversa[]> {
    const ls = await lerLinhas(
      this.db,
      sql`s.tenant_id = ${u.tenantId}::uuid and s.tipo = any(${`{${tipos.join(',')}}`}::text[]) and (s.unidade_id is null or s.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[])) and (${quais}) and ${COM_ACESSO_VIVO}`,
    );
    const ds: DitaNaConversa[] = [];
    for (const lojaId of [...new Set(ls.map((l) => l.lojaId))]) {
      const loja = lojas.find((l) => l.id === lojaId) ?? null;
      const dela = ls.filter((l) => l.lojaId === lojaId);
      const sabe = await oQueSeSabe(this.db, u.tenantId, lojaId, dela, agora);
      ds.push(...dela.map((linha) => ({ ...aDita(linha, sabe), loja: loja && !loja.sozinha ? loja.nome : null, fuso: loja?.fuso ?? null, sabe: linha.situacao === 'aberta' ? jaSeSabe(linha, sabe) : null })));
    }
    return ds.sort((a, b) => a.linha.abertaEm.localeCompare(b.linha.abertaEm) || (a.linha.id < b.linha.id ? -1 : 1));
  }

  private async sinais(u: AuthUser, lojas: readonly Loja[], tipos: readonly TipoDeFora[], ds: readonly DitaNaConversa[]): Promise<SinalDaLoja[]> {
    const lidos = await ultimoSinal(this.db, u.tenantId, lojas.map((l) => l.id));
    return tipos.flatMap((tipo) => {
      const sistema = sistemaDoTipo(tipo);
      const dele = lidos.filter((s) => s.sistema === sistema);
      const um = (l: Loja | null): SinalDaLoja => {
        const servem = l ? dele.filter((s) => s.lojaId === null || s.lojaId === l.id) : dele;
        return {
          sistema, loja: l && !l.sozinha ? l.nome : null, fuso: (l ?? lojas[0]).fuso, ligado: servem.length > 0,
          falou: servem.map((s) => s.falou).filter((x): x is string => !!x).sort().pop() ?? null,
          abertas: ds.filter((d) => d.linha.tipo === tipo && (!l || d.linha.lojaId === l.id)).length,
        };
      };
      // A campanha é da empresa; e com nenhuma loja ligada, uma linha basta.
      return tipo === 'campanha.espera_aprovacao' || !dele.length ? [um(null)] : lojas.map(um);
    });
  }

  // ─── Propor ────────────────────────────────────────────────────────────────

  async preparar(u: AuthUser, unidade: string | null, acao: string, pedido: Record<string, unknown>, _vista: VistaDoMister, agora = new Date()): Promise<ProntoPeloMister | SemPronto> {
    if (!sugestoesDeForaLigadas() || !ehAcao(acao)) return DESLIGADA;
    const tipos = tiposDaAcao(acao).filter((t) => podeVer(u, t));
    if (!tipos.length) return { erro: 'Este perfil não faz isso no Regem.', porque: 'perfil', quemPode: QUEM_VE[tiposDaAcao(acao)[0]] };
    const dito = (pedido.naSugestao ?? {}) as Record<string, unknown>;
    const qual = typeof dito.qual === 'string' ? dito.qual.trim().slice(0, 80) : '';
    return oQueProporDe(acao, await this.asDaConversa(u, await lojasVisiveis(this.db, u, unidade), tipos, ABERTA(agora), agora), qual, { agora });
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  async fazer(u: AuthUser, acao: string, p: { lojaId: string | null; ditado: Record<string, unknown> }, _chave: string, agora = new Date()): Promise<FeitoPeloMister> {
    const d = ehAcao(acao) ? lerDitado(acao, p.ditado) : null;
    if (!ehAcao(acao) || !d || !sugestoesDeForaLigadas()) return JA_MUDOU;
    if (!podeVer(u, d.tipo) || !u.colaboradorId) return PERDEU;
    const lojas = await lojasVisiveis(this.db, u, p.lojaId);
    const loja = p.lojaId ? (lojas[0] ?? null) : null;
    if (p.lojaId ? !loja : !ehPresidente(u)) return PERDEU;
    const r = await repetirNoImpasse(() => this.db.transaction((tx) => this.conferirEMarcar(tx, { ...u, colaboradorId: u.colaboradorId! }, acao, d, loja, agora)));
    if ('responde' in r) return r.responde;
    return acao === 'sugestao_manutencao' ? this.abrirOsPedidos(u, loja!, r) : this.esperarOIfood(r, agora);
  }

  /** Com as linhas travadas: o que ainda vale, e a marca de que alguém pediu. Nada sai daqui para outro sistema. */
  private async conferirEMarcar(tx: Executor, u: AuthUser & { colaboradorId: string }, acao: AcaoDeFora, d: Ditado, loja: Loja | null, agora: Date): Promise<Decidido> {
    const o: Onde = { loja: loja && !loja.sozinha ? loja.nome : null, fuso: loja?.fuso ?? null, agora };
    const marcas = new Map(d.itens.map((i) => [i.id, i.marca]));
    const ls = await lerLinhas(
      tx,
      sql`s.tenant_id = ${u.tenantId}::uuid and s.unidade_id is not distinct from ${loja?.id ?? null}::uuid and s.tipo = ${d.tipo} and s.id = any(${listaPg([...marcas.keys()])}::uuid[]) and ${ABERTA(agora)} and ${COM_ACESSO_VIVO}`,
      true,
    );
    if (!ls.length) return { responde: JA_MUDOU };
    const sabe = await oQueSeSabe(tx, u.tenantId, loja?.id ?? null, ls, agora);
    const ds = ls.map((l) => aDita(l, sabe));
    const livres = ds.filter((x) => !x.linha.pedidaEm);
    if (!livres.length) return { responde: jaPedido(ds.map((x) => x.nome), ds[0].linha.pedidaEm!, o) };

    const mudaram = livres.filter((x) => x.linha.marca !== marcas.get(x.linha.id) && !viuAgora(x.linha, u.colaboradorId, agora));
    if (mudaram.length) {
      await tx.execute(sql`
        update sugestao_de_fora s set mostrada_marca = s.marca, mostrada_a = ${u.colaboradorId}::uuid, mostrada_em = ${agora.toISOString()}::timestamptz
         where s.id = any(${listaPg(mudaram.map((x) => x.linha.id))}::uuid[])`);
      return { responde: mudouDesde(mudaram, o) };
    }
    if (acao === 'sugestao_deixar') {
      await fechar(tx, livres.map((x) => x.linha.id), { situacao: 'recusada', por: u.colaboradorId }, agora);
      return { responde: textoDoDeixar(livres.map((x) => x.nome)) };
    }
    if (acao === 'sugestao_manutencao') {
      await this.marcarPedidas(tx, livres, u.colaboradorId, 'pedir_manutencao');
      return { vao: livres, deFora: null, o };
    }
    return this.marcarReligar(tx, u, loja!, ds, sabe, o, agora);
  }

  /** Na mesma transação, a marca e o pedido na fila do iFood: uma não existe sem o outro. */
  private async marcarReligar(tx: Executor, u: AuthUser & { colaboradorId: string }, loja: Loja, ds: readonly Dita[], sabe: OQueSeSabe, o: Onde, agora: Date): Promise<Decidido> {
    const livres = ds.filter((x) => !x.linha.pedidaEm);
    const sabidas = livres.flatMap((x) => { const s = jaSeSabe(x.linha, sabe); return s ? [{ ...x, sabe: s }] : []; });
    await fechar(tx, sabidas.map((x) => x.linha.id), { situacao: 'encerrada', motivo: 'ja_se_sabia' }, agora);
    const vao = livres.filter((x) => !sabidas.some((s) => s.linha.id === x.linha.id) && daParaReligar(x.linha));
    const noIfood = livres.filter((x) => !sabidas.some((s) => s.linha.id === x.linha.id) && !daParaReligar(x.linha));
    const jaPedidas = ds.filter((x) => x.linha.pedidaEm);
    const deFora = [
      sabidas.length ? comOPorque(sabidas) : null,
      noIfood.length ? `${junta(noIfood.map((x) => x.nome))} (acerta-se no iFood)` : null,
      jaPedidas.length ? `${junta(jaPedidas.map((x) => x.nome))} (já estava pedido)` : null,
    ].filter(Boolean).join('; ') || null;
    if (!vao.length) return { responde: { feito: false, texto: `nada foi pedido ao iFood: ${deFora}.` } };
    await this.marcarPedidas(tx, vao, u.colaboradorId, 'religar_no_ifood');
    for (const x of vao) await tx.execute(sql`select orzuni_marcar(${u.tenantId}::uuid, ${loja.id}::uuid, 'status_item', ${String(x.linha.conteudo.produtoId)}::uuid)`);
    const [n] = linhas(
      await tx.execute(sql`
        select count(*)::int as n from sugestao_de_fora s
          join orzuni_envio e on e.tenant_id = s.tenant_id and e.unidade_id = s.unidade_id and e.tipo = 'status_item' and e.ref_id = (s.conteudo->>'produtoId')::uuid and e.marcado_em >= s.pedida_em
         where s.id = any(${listaPg(vao.map((x) => x.linha.id))}::uuid[])`),
    );
    if (Number(n.n) === vao.length) return { vao, deFora, o };
    // A loja saiu do iFood pelo Orzuni: a fila não guardou nada, e a marca volta.
    await this.desmarcar(tx, vao.map((x) => x.linha.id));
    return { responde: semLigacaoDoIfood };
  }

  /** `now()`, e não o relógio do servidor: a fila do iFood marca a hora pelo banco, e as duas se comparam. */
  private marcarPedidas(tx: Executor, ds: readonly Dita[], por: string, efeito: EfeitoDeFora): Promise<unknown> {
    return tx.execute(sql`
      update sugestao_de_fora s set pedida_em = now(), pedida_por = ${por}::uuid, efeito = ${efeito}, mexida_em = now()
       where s.id = any(${listaPg(ds.map((x) => x.linha.id))}::uuid[]) and s.situacao = 'aberta' and s.pedida_em is null`);
  }
  private desmarcar(ex: Executor, ids: readonly string[]): Promise<unknown> {
    return ex.execute(sql`update sugestao_de_fora s set pedida_em = null, pedida_por = null, efeito = null where s.id = any(${listaPg(ids)}::uuid[]) and s.situacao = 'aberta'`);
  }

  // ─── Fora da transação: esperar e reler ────────────────────────────────────

  private async esperarOIfood({ vao, deFora }: { vao: Dita[]; deFora: string | null }, agora: Date): Promise<FeitoPeloMister> {
    const ids = vao.map((x) => x.linha.id);
    const ate = performance.now() + this.esperaDoIfood.ateMs;
    let diz = new Map<string, NaFila>();
    try {
      for (;;) {
        diz = await oQueAFilaDiz(this.db, ids);
        if (![...diz.values()].includes('esperando') || performance.now() >= ate) break;
        await new Promise((ok) => setTimeout(ok, this.esperaDoIfood.cadaMs));
      }
      await repetirNoImpasse(() => this.db.transaction((tx) => fecharAsRespondidas(tx, ids, diz, false, agora)));
    } catch (e) {
      // O pedido está na fila: a conferência de cada minuto lê a resposta e, se o iFood não aceitar, avisa.
      this.log.warn(`a resposta do iFood não foi lida depois do toque (${semOsDados(e)})`);
      diz = new Map();
    }
    const com = (...r: (NaFila | undefined)[]): string[] => vao.filter((x) => r.includes(diz.get(x.linha.id))).map((x) => x.nome);
    return textoDoReligar({ religados: com('confirmou'), recusados: com('recusou', 'nao_respondeu'), esperando: com('esperando', undefined), deFora });
  }

  /** Um pedido por aparelho. O id é o da parada: a repetição, e outra pessoa que toque, caem no mesmo. */
  private async abrirOsPedidos(u: AuthUser, loja: Loja, { vao, o }: { vao: Dita[]; o: Onde }): Promise<FeitoPeloMister> {
    const abertos: string[] = [];
    const jaTinham: string[] = [];
    const falharam: Dita[] = [];
    for (const x of vao) {
      const { linha } = x;
      try {
        const antes = await aparelhosEmManutencao(this.db, u.tenantId, loja.id);
        if (antes.has(refDoAparelho(oAparelho(linha)))) {
          jaTinham.push(x.nome);
          continue;
        }
        await this.manutencao.criar(u.tenantId, u.colaboradorId ?? null, { id: uuidDeChave('sugestao-de-fora:manutencao:', linha.id, ':', linha.grupo ?? linha.abertaEm), ...pedidoDoAparelho(linha, o) }, loja.id);
        // Relido: "Feito" é o pedido no banco, e não a chamada que voltou.
        if (!(await aparelhosEmManutencao(this.db, u.tenantId, loja.id)).has(refDoAparelho(oAparelho(linha)))) falharam.push(x);
        else abertos.push(x.nome);
      } catch (e) {
        this.log.warn(`um pedido de manutenção não abriu (${semOsDados(e)})`);
        falharam.push(x);
      }
    }
    if (!falharam.length) return textoDaManutencao({ abertos, jaTinham });
    await this.desmarcar(this.db, falharam.map((x) => x.linha.id)).catch((e) => this.log.warn(`a marca do pedido ficou para a conferência soltar (${semOsDados(e)})`));
    const deu = [...abertos, ...jaTinham];
    return { feito: false, texto: `o pedido de ${junta(falharam.map((x) => x.nome))} não abriu${deu.length ? `, e o de ${junta(deu)} abriu` : ''}. Tente de novo em ${ONDE_FICAM_AS_SUGESTOES}.` };
  }
}

const aDita = (linha: Linha, sabe: OQueSeSabe): Dita => ({ linha, nome: nomeDito(linha, sabe.itens.get(String(linha.conteudo.produtoId ?? ''))?.nome) });
/** O conteúdo de agora já foi mostrado a esta pessoa, há pouco. */
const viuAgora = (l: Linha, quem: string, agora: Date): boolean =>
  l.mostradaMarca === l.marca && l.mostradaA === quem && l.mostradaEm !== null && Math.abs(agora.getTime() - Date.parse(l.mostradaEm)) <= MOSTRADA_VALE_MIN * 60_000;
