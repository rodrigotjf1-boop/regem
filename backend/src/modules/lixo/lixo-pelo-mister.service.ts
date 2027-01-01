import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import type { AreaPeloMister, FeitoPeloMister, LidoPeloMister, ProntoPeloMister, SemPronto, VistaDoMister } from '../../common/pelo-mister';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { veValores } from '../compras-prontas/compras-prontas.comum';
import { emLista, quanto } from '../compras-prontas/quanto-pedir.textos';
import { comPonto, diaCurto } from '../cozinha/cozinha-textos';
import { acharPeloNome } from '../manutencao-nuvem/mister/na-conversa';
import { diaDaLoja, nome } from '../quanto-preparar/preparo-na-conversa';
import { exigirLigado, exigirLojas, semOsDados, type Loja } from '../quanto-preparar/preparo.comum';
import { lerAjusteDoLixo } from '../sobra-do-dia/lixo-ajuste';
import { SobraDoDiaService, type SobraDaLoja } from '../sobra-do-dia/sobra-do-dia.service';
import { LixoAcoesService } from './lixo-acoes.service';
import { aSobraDita, lerMandadoDoLixo, oLoteDito, oTesteDito, type Destino, type LoteDitado, type SobraDitada, type TesteDitado } from './lixo-ditado';
import { acharNoLixo, ANOTAR_NA_TELA, FALADOS, itemNaConversa, lerPerguntaDoLixo, mesNaConversa, palpiteDe, paraAbrir, sobraNaConversa, venceNaConversa, type Falado, type VenceNaLoja } from './lixo-na-conversa';
import { linhasDe, semLojaTambem, type LixoLido } from './lixo-na-tela';
import { LixoVencendoService, type PratosDoItem } from './lixo-vencendo.service';
import { ONDE_FICA_O_LIXO, ROTA_DO_LIXO } from './lixo.nomes';
import { LixoService } from './lixo.service';
import type { LinhaDoLixo } from './o-que-se-repete';

/* eslint-disable @typescript-eslint/no-explicit-any */

const QUEM_PODE = 'o presidente, ou um gerente com Desperdício no perfil';
const SEM_ACESSO: SemPronto = { erro: 'Este perfil não abre o Desperdício no Regem.', porque: 'perfil', quemPode: QUEM_PODE };
const NA_TELA = { rota: ROTA_DO_LIXO };
const podeVer = (u: AuthUser): boolean => u.categoria === 'presidente' || (u.categoria === 'gerente' && podeAcessar(u.permissoes, 'desperdicio'));
const iguais = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * O LIXO PELO MISTER: o que foi no mês e o que se repete, o que vence antes de ser usado, o que sobrou hoje, e as três coisas que um toque resolve.
 * Quem pode é quem abre Estoque › Desperdício como presidente ou gerente; a loja é a que a pessoa vê na tela; tudo se grava pela porta da tela. Os
 * reais só saem para quem vê os valores, e nenhuma resposta diz quem anotou.
 */
@Injectable()
export class LixoPeloMisterService implements AreaPeloMister {
  private readonly log = new Logger('Lixo');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly lixo: LixoService,
    private readonly vencendo: LixoVencendoService,
    private readonly acoes: LixoAcoesService,
    private readonly sobra: SobraDoDiaService,
  ) {}

  async consultar(u: AuthUser, unidade: string | null, pedido: Record<string, unknown>, vista: VistaDoMister, agora = new Date()): Promise<LidoPeloMister | SemPronto> {
    exigirLigado();
    if (!podeVer(u)) return SEM_ACESSO;
    const p = lerPerguntaDoLixo(pedido);
    if (p.assunto === 'sobra') return sobraNaConversa(await this.sobra.tela(u, unidade, agora));
    const lojas = await exigirLojas(this.db, u, unidade);
    const valores = vista.valores && veValores(u);
    return p.assunto === 'vence' ? this.oQueVence(u, unidade, lojas, p.item, valores, agora) : this.oMes(u, unidade, lojas, p.item, valores, agora);
  }

  private async oMes(u: AuthUser, unidade: string | null, lojas: readonly Loja[], item: string, valores: boolean, agora: Date): Promise<LidoPeloMister | SemPronto> {
    const lido = await this.lixo.ler(u.tenantId, lojas, semLojaTambem(u, unidade, lojas), agora);
    const [tela, linhas] = [await this.lixo.naTela(u.tenantId, lido, valores), linhasDe(lido, valores)];
    if (!item) return { dados: mesNaConversa(lido, tela, linhas, await this.abertas(u.tenantId, lido, paraAbrir(linhas).slice(0, FALADOS))), ...NA_TELA };
    const achadas = acharNoLixo(linhas, item, tela.periodo);
    if ('erro' in achadas) return achadas;
    return { dados: { itens: (await this.abertas(u.tenantId, lido, achadas)).map((f) => itemNaConversa(lido, tela, f)) }, ...NA_TELA };
  }
  private async abertas(tenantId: string, lido: LixoLido, linhas: readonly (LinhaDoLixo & { loja: string; item: string })[]): Promise<Falado[]> {
    const abertas: Falado[] = [];
    for (const linha of linhas) abertas.push({ linha, ...(await this.lixo.abrir(tenantId, lido.lojas.find((l) => l.loja.id === linha.loja)!.loja, linha.item, lido, linha)) });
    return abertas;
  }

  /** A loja que falhar não esconde as outras: a resposta diz qual não foi lida. */
  private async oQueVence(u: AuthUser, unidade: string | null, lojas: readonly Loja[], item: string, valores: boolean, agora: Date): Promise<LidoPeloMister | SemPronto> {
    const { diasAntes, doar } = await lerAjusteDoLixo(this.db, u.tenantId);
    const lidas: (VenceNaLoja & { id: string })[] = [];
    const naoLidas: string[] = [];
    for (const loja of lojas)
      try {
        lidas.push({ id: loja.id, nome: loja.nome, lido: await this.vencendo.daLoja(u.tenantId, loja, diasAntes, agora) });
      } catch (e) {
        this.log.error(`o que vence na loja ${loja.id} não foi lido para a conversa: ${semOsDados(e)}`);
        naoLidas.push(loja.nome);
      }
    const doItem = item ? lidas.flatMap((l) => acharPeloNome(l.lido.lotes, item, (x) => [x.nome])) : [];
    let pratos: PratosDoItem | null = null;
    if (new Set(doItem.map((l) => l.item)).size === 1) pratos = await this.vencendo.pratos(u, unidade, { loja: doItem[0].loja, item: doItem[0].item });
    return venceNaConversa(lidas, { dias: diasAntes, doar, valores, item, pratos, naoLidas });
  }

  // ─── Preparar ──────────────────────────────────────────────────────────────

  async preparar(u: AuthUser, unidade: string | null, acao: string, pedido: Record<string, unknown>, _vista: VistaDoMister, agora = new Date()): Promise<ProntoPeloMister | SemPronto> {
    exigirLigado();
    if (!podeVer(u)) return SEM_ACESSO;
    const lojas = await exigirLojas(this.db, u, unidade);
    if (lojas.length > 1) return { erro: `Falta a loja: ${emLista(lojas.map((l) => nome(l.nome)))}. Pergunte qual.` };
    const [loja] = lojas;
    const naLoja = loja.sozinha ? null : loja.nome;
    const m = lerMandadoDoLixo(pedido.doLixo);
    if ('erro' in m) return m;
    if (acao === 'lixo_primeiro') {
      const { hoje, lotes } = await this.vencendo.lotesDaLoja(u.tenantId, loja, agora);
      return oLoteDito(loja.id, hoje, lotes, m, naLoja);
    }
    if (acao === 'lixo_testar') return this.prepararOTeste(u, loja, m, agora);
    const t = await this.sobra.tela(u, loja.id, agora);
    if (!t.perguntar) return { erro: String((sobraNaConversa(t).dados as { desligada: string }).desligada), porque: 'so_na_tela', ...NA_TELA };
    return aSobraDita(t.lojas[0], !loja.sozinha, m);
  }
  private async prepararOTeste(u: AuthUser, loja: Loja, m: Exclude<ReturnType<typeof lerMandadoDoLixo>, SemPronto>, agora: Date): Promise<ProntoPeloMister | SemPronto> {
    if (!m.item) return { erro: 'Falta o item. Pergunte de qual.' };
    const lido = await this.lixo.ler(u.tenantId, [loja], loja.sozinha, agora);
    const achadas = acharNoLixo(linhasDe(lido, veValores(u)), m.item, lido.lojas[0].periodo);
    if ('erro' in achadas) return achadas;
    const [{ linha, proposta, acho }] = await this.abertas(u.tenantId, lido, achadas.slice(0, 1));
    return oTesteDito(loja.id, linha, proposta, acho, m, loja.sozinha ? null : loja.nome);
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  async fazer(u: AuthUser, acao: string, p: { lojaId: string | null; ditado: Record<string, unknown> }, _chave: string, agora = new Date()): Promise<FeitoPeloMister> {
    exigirLigado();
    if (!podeVer(u) || !p.lojaId) return { feito: false, texto: 'o seu perfil não faz mais isso. Nada foi feito.' };
    const [loja] = await exigirLojas(this.db, u, p.lojaId);
    if (acao === 'lixo_primeiro') return this.usarPrimeiro(u, loja, p.ditado as unknown as LoteDitado, agora);
    if (acao === 'lixo_testar') return this.testar(u, loja, p.ditado as unknown as TesteDitado, agora);
    return this.anotarASobra(u, loja, p.ditado as unknown as SobraDitada, agora);
  }

  /** Tudo se confere antes da primeira anotação. Depois, cada item com o seu resultado: um que não deu não desfaz os outros. */
  private async anotarASobra(u: AuthUser, loja: Loja, d: SobraDitada, agora: Date): Promise<FeitoPeloMister> {
    const t = await this.sobra.tela(u, loja.id, agora);
    if (!t.perguntar) return { feito: false, texto: 'a pergunta do fim do dia foi desligada. Nada foi anotado.' };
    const [l] = t.lojas;
    if (l.dia !== d.dia) return { feito: false, texto: `esta sobra era de ${diaDaLoja(d.dia)}, e o dia já virou. Nada foi anotado. O que foi para o lixo se anota em ${ANOTAR_NA_TELA}.` };
    const mudou = mudaramDaConta(l, d);
    if (mudou.length) return { feito: false, texto: `a conta mudou desde a mensagem: ${emLista(mudou)}. Nada foi anotado: diga quanto sobrou.` };
    const feitas: Record<Destino, string[]> = { lixo: [], guardado: [], nada: [] };
    const naoDeu: string[] = [];
    for (const r of d.respostas)
      try {
        await this.sobra.responder(u, loja.id, { loja: loja.id, dia: d.dia, item: r.item, fim: r.fim, ...(r.fim === 'nada' ? {} : { quanto: r.quanto }) }, agora);
        feitas[r.fim].push(r.quanto === null ? r.nome : `${r.nome} (${quanto(r.quanto, r.unidade)})`);
      } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        naoDeu.push(motivoDe(e, r.nome));
      }
    if (d.nada) await this.sobra.nadaSobrou(u, loja.id, { loja: loja.id, dia: d.dia }, agora);
    const algo = d.nada || feitas.lixo.length + feitas.guardado.length + feitas.nada.length > 0;
    return {
      feito: algo,
      texto: [
        algo ? 'Anotado.' : '', feitas.lixo.length ? `Para o lixo, e fora do estoque: ${emLista(feitas.lixo)}.` : '',
        feitas.guardado.length ? `Guardado com etiqueta: ${emLista(feitas.guardado)}. Desconto da lista de amanhã, enquanto a etiqueta estiver valendo.` : '',
        feitas.nada.length ? `Não sobrou: ${emLista(feitas.nada)}.` : '', d.nada ? (d.respostas.length ? 'Dos outros, não sobrou nada.' : 'Não sobrou nada.') : '',
        naoDeu.length ? `${algo ? 'Não anotei' : 'não anotei'}: ${naoDeu.join('; ')}.` : '',
      ].filter(Boolean).join(' '),
    };
  }

  private async usarPrimeiro(u: AuthUser, loja: Loja, d: LoteDitado, agora: Date): Promise<FeitoPeloMister> {
    const r = await this.acoes.usarPrimeiro(u, loja.id, { loja: loja.id, lote: d.lote, naoPreparar: d.naoPreparar, vale: true }, agora);
    const naLista = d.naoPreparar ? ' A lista do preparo para de pedir este item até o lote acabar ou vencer.' : '';
    if (r.repetida) return { feito: true, texto: `Este lote de ${d.nome} já estava marcado para usar primeiro.${naLista}` };
    return { feito: true, texto: r.avisou ? `Feito. A cozinha recebeu o recado de usar ${d.nome} primeiro.${naLista}` : `Marquei ${d.nome} para usar primeiro, mas o recado não chegou à tela da cozinha: avise de viva voz.${naLista}` };
  }

  /** A quantidade e as datas são as da mensagem, ou nada começa. O segundo toque encontra o teste do primeiro. */
  private async testar(u: AuthUser, loja: Loja, d: TesteDitado, agora: Date): Promise<FeitoPeloMister> {
    const { linha, proposta } = await this.lixo.doItem(u.tenantId, loja, d.item, agora);
    if (!linha.teste && (!proposta || Math.abs(proposta.menos - d.menos) > 1e-6 || !iguais(proposta.datas, d.datas)))
      return { feito: false, texto: `a conta mudou desde a mensagem.${proposta ? ` Agora é: ${comPonto(proposta.dita)}` : ` Em ${d.nome} não há mais o que testar.`} Nada mudou: peça de novo, se ainda quiser.` };
    const r = await this.acoes.testar(u, loja.id, { loja: loja.id, item: d.item, menos: d.menos }, agora);
    return { feito: true, texto: `${r.repetida ? 'Este teste já tinha começado' : 'Começou o teste'}: ${d.nome}, ${quanto(r.menos, d.unidade)} a menos em ${emLista(r.datas.map(diaCurto))}. O antes e o depois ficam em ${ONDE_FICA_O_LIXO}, e quem decide se fica assim é você.` };
  }
}

/** Onde a quantidade era a da conta, e agora a conta diz menos: alguém anotou, vendeu ou doou no meio. O que já foi respondido igual não conta. */
function mudaramDaConta(l: SobraDaLoja, d: SobraDitada): string[] {
  return d.respostas.flatMap((r) => {
    const i = l.itens.find((x) => x.item === r.item);
    if (!r.daConta || (i?.resposta && i.resposta.fim === r.fim && Math.abs((i.resposta.quanto ?? 0) - (r.quanto ?? 0)) < 1e-6)) return [];
    const agora = i ? palpiteDe(i) : 0;
    return agora < r.quanto! - 1e-6 ? [`de ${r.nome} eram ${quanto(r.quanto!, r.unidade)}, e agora ${agora ? `são ${quanto(agora, r.unidade)}` : 'não sobra nada'}`] : [];
  });
}
function motivoDe(e: HttpException, item: string): string {
  const r = e.getResponse() as any;
  if (r?.code === 'JA_ANOTADO') return `${item}, que já foi anotado hoje de outro jeito. O que foi a mais se anota em ${ANOTAR_NA_TELA}`;
  return `${item}: ${nome(String(r?.message ?? '')).replace(/\.$/, '')}`;
}
