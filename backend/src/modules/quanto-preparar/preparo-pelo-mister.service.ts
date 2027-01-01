import { HttpException, Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import type { AreaPeloMister, FeitoPeloMister, LidoPeloMister, ProntoPeloMister, SemPronto, VistaDoMister } from '../../common/pelo-mister';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { emLista, quanto } from '../compras-prontas/quanto-pedir.textos';
import type { LojaDeAgora } from './conta-do-preparo.service';
import { asOrdensDitas, naLista, oDiaDito, respostaDoPreparo, type OrdensDitadas } from './preparo-ditado';
import { PreparoDitoService } from './preparo-dito.service';
import { diaDaLoja, errosNaConversa, lerPerguntaDoPreparo, nome } from './preparo-na-conversa';
import { PreparoOrdensService, type OrdemAberta } from './preparo-ordens.service';
import { exigirLigado, exigirLojas, hojeNaLoja, type Loja } from './preparo.comum';
import { ASSUNTOS_DO_PREPARO, ONDE_FICA_O_PREPARO, ROTA_DO_PREPARO } from './preparo.nomes';
import { PreparoService } from './preparo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUANTO PREPARAR PELO MISTER (QP4): a lista, a conta aberta, o que ele errou, e as ordens. Quem pode é quem abre Pedidos de produção; a loja é a
// que a pessoa vê na tela; a ordem nasce pela mesma porta, com a mesma recusa da lista que mudou. Aqui não há valor em reais.
//
// O que se propõe leva escrito quanto fazer de cada item. Se a conta mudar até o toque, nada se abre, e a resposta diz como está agora.

export const ACOES_DO_PREPARO = ['preparo_abrir', 'preparo_dia'] as const;
const SEM_ACESSO: SemPronto = { erro: 'Este perfil não abre Pedidos de produção no Regem.', porque: 'perfil', quemPode: 'o presidente, ou quem tem Produção & KDS no perfil' };
const NA_TELA = { rota: ROTA_DO_PREPARO };

@Injectable()
export class PreparoPeloMisterService implements AreaPeloMister {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly tela: PreparoService,
    private readonly ordens: PreparoOrdensService,
    private readonly dito: PreparoDitoService,
  ) {}

  async consultar(u: AuthUser, unidade: string | null, pedido: Record<string, unknown>, _vista: VistaDoMister, agora = new Date()): Promise<LidoPeloMister | SemPronto> {
    exigirLigado();
    if (!podeVer(u)) return SEM_ACESSO;
    if (lerPerguntaDoPreparo(pedido).assunto === 'erros')
      return { dados: { assunto: ASSUNTOS_DO_PREPARO[2], ...errosNaConversa(await this.tela.acertos(u, unidade, agora)), onde: `${ONDE_FICA_O_PREPARO}, em Previsto e real` }, ...NA_TELA };
    const { lidas, falharam } = await this.ler(u, unidade, agora);
    return respostaDoPreparo(lidas, falharam, pedido);
  }

  async preparar(u: AuthUser, unidade: string | null, acao: string, pedido: Record<string, unknown>, _vista: VistaDoMister, agora = new Date()): Promise<ProntoPeloMister | SemPronto> {
    exigirLigado();
    if (!podeVer(u)) return SEM_ACESSO;
    const lojas = await exigirLojas(this.db, u, unidade);
    if (lojas.length > 1) return { erro: `Falta a loja: ${emLista(lojas.map((l) => nome(l.nome)))}. Pergunte qual.` };
    const [loja] = lojas;
    if (acao === 'preparo_dia' && !ehGestao(u)) return { erro: 'Dizer o que houve num dia é do presidente e do gerente.', porque: 'perfil', quemPode: 'o presidente ou o gerente' };
    const de: LojaDeAgora | null = (await this.ler(u, loja.id, agora)).lidas[0] ?? null;
    if (acao === 'preparo_dia') return oDiaDito(loja, hojeNaLoja(loja, agora).dia, pedido.doPreparo, de);
    return de ? asOrdensDitas(de, pedido.doPreparo) : { erro: 'Não consegui fazer a conta agora, e nada foi aberto. Peça de novo em instantes, ou abra na tela.', ...NA_TELA };
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  async fazer(u: AuthUser, acao: string, p: { lojaId: string | null; ditado: Record<string, unknown> }, _chave: string, agora = new Date()): Promise<FeitoPeloMister> {
    exigirLigado();
    if (!podeVer(u) || !p.lojaId) return { feito: false, texto: 'o seu perfil não faz mais isso. Nada foi feito.' };
    const [loja] = await exigirLojas(this.db, u, p.lojaId);
    return acao === 'preparo_dia' ? this.anotarODia(u, loja, p.ditado as any, agora) : this.abrirAsOrdens(u, loja, p.ditado as unknown as OrdensDitadas, agora);
  }

  /** A lista inteira primeiro: se ela mudou, nada se abre. As que a pessoa mudou vão depois, uma a uma, cada uma com o seu resultado. */
  private async abrirAsOrdens(u: AuthUser, loja: Loja, d: OrdensDitadas, agora: Date): Promise<FeitoPeloMister> {
    const { dia } = hojeNaLoja(loja, agora);
    if (dia !== d.dia) return { feito: false, texto: `esta lista era de ${diaDaLoja(d.dia)}, e o dia já virou. Nada foi aberto.` };
    const abertas: OrdemAberta[] = [];
    const jaEstavam: OrdemAberta[] = [];
    const naoDeu: string[] = [];
    if (d.lista.length) {
      try {
        const r = await this.ordens.abrir(u, loja.id, { itens: d.lista.map((l) => ({ loja: loja.id, item: l.item, fazer: l.fazer, quantidade: l.fazer })) }, agora);
        abertas.push(...r.abertas);
        jaEstavam.push(...r.jaEstavam);
        naoDeu.push(...r.naoAbriu.map((n) => `${nome(n.nome)}: ${nome(n.motivo)}`));
      } catch (e) {
        const r: any = e instanceof HttpException ? e.getResponse() : null;
        if (r?.code !== 'LISTA_MUDOU' && r?.code !== 'SO_MOSTRA') throw e;
        return { feito: false, texto: `${await this.comoEstaAgora(u, loja, d, agora)} Nada foi aberto: peça de novo, se ainda quiser.` };
      }
    }
    for (const m of d.mudadas) {
      try {
        if (m.vistas) abertas.push(await this.ordens.abrirMais(u, loja.id, { loja: loja.id, item: m.item, quantidade: m.quantidade, vistas: m.vistas }, agora));
        else abertas.push((await this.ordens.abrirUma(u, loja.id, { loja: loja.id, item: m.item, quantidade: m.quantidade, motivo: m.motivo, soHoje: m.soHoje }, agora)).aberta);
      } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        const r: any = e.getResponse();
        naoDeu.push(r?.code === 'JA_ABERTA' ? `${m.nome}: a ordem de hoje já tinha sido aberta por outra pessoa` : `${m.nome}: ${nome(String(r?.message ?? '')).replace(/\.$/, '')}`);
      }
    }
    // Na unidade do item, a da mensagem: a ordem grava o nome da unidade por extenso.
    const unidade = new Map([...d.lista, ...d.mudadas].map((x) => [x.item, x.unidade]));
    const ditas = (l: readonly OrdemAberta[]) => emLista(l.map((o) => `${nome(o.nome)} (${quanto(o.quantidade, unidade.get(o.item) ?? o.unidade)})`));
    return {
      feito: abertas.length + jaEstavam.length > 0,
      texto: [
        abertas.length ? `${abertas.length === 1 ? 'Ordem aberta' : `${abertas.length} ordens abertas`}: ${ditas(abertas)}. A cozinha já vê em ${ONDE_FICA_O_PREPARO}.` : '',
        jaEstavam.length ? `${jaEstavam.length === 1 ? 'Esta já estava aberta' : 'Estas já estavam abertas'}: ${ditas(jaEstavam)}.` : '',
        naoDeu.length ? `${abertas.length + jaEstavam.length ? 'Não abri ' : 'não abri '}${naoDeu.join('; ')}.` : '',
      ].filter(Boolean).join(' '),
    };
  }

  /** O que mudou desde a mensagem, item por item. */
  private async comoEstaAgora(u: AuthUser, loja: Loja, d: OrdensDitadas, agora: Date): Promise<string> {
    const { lidas } = await this.ler(u, loja.id, agora);
    if (!lidas.length) return 'a lista mudou desde a mensagem.';
    const linhas = new Map(naLista(lidas[0]).linhas.map(({ linha }) => [linha.item, linha]));
    const mudou = d.lista.flatMap((p) => {
      const l = linhas.get(p.item);
      if (l?.situacao === 'abrir' && l.fazer === p.fazer) return [];
      const q = (v: number) => quanto(v, p.unidade);
      if (!l) return [`${p.nome} saiu da lista`];
      if (l.situacao === 'aberta') return [`${p.nome} já tem ordem aberta`];
      if (l.situacao === 'tem') return [`${p.nome} já tem o que precisa`];
      return [l.situacao === 'abrir' ? `${p.nome} eram ${q(p.fazer)}, e agora são ${q(l.fazer!)}` : `em ${p.nome} agora eu só mostro a conta`];
    });
    return `a lista mudou desde a mensagem${mudou.length ? `: ${emLista(mudou)}` : ''}.`;
  }

  private async anotarODia(u: AuthUser, loja: Loja, d: any, agora: Date): Promise<FeitoPeloMister> {
    await this.dito.anotar(u, loja.id, { loja: loja.id, dia: d.dia, tipo: d.tipo, ...(d.tipo === 'fora' ? { motivo: d.motivo } : d.tipo === 'acabou' ? { item: d.item, hora: d.hora } : {}) }, agora);
    const texto =
      d.tipo === 'fora'
        ? `Anotado. ${diaDaLoja(d.dia).replace(/^./, (c) => c.toUpperCase())} não entra mais na conta dos próximos dias parecidos.`
        : d.tipo === 'acabou'
          ? `Anotado: ${nome(d.nome)} acabou às ${d.hora}. A conta passa a saber que faltou.`
          : `Feito. ${nome(d.nome)} entra na conta de ${diaDaLoja(d.dia)}.`;
    return { feito: true, texto: `${texto} Dá para desfazer em ${ONDE_FICA_O_PREPARO}, em Previsto e real.` };
  }

  private async ler(u: AuthUser, unidade: string | null, agora: Date) {
    return this.tela.deCadaLoja(u.tenantId, await exigirLojas(this.db, u, unidade), agora);
  }
}

const podeVer = (u: AuthUser): boolean => u.categoria === 'presidente' || podeAcessar(u.permissoes, 'producao_kds');
const ehGestao = (u: AuthUser): boolean => u.categoria === 'presidente' || u.categoria === 'gerente';
