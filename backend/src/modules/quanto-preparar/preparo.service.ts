import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { quantoPrepararLigado } from '../../common/quanto-preparar';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { somarDias } from '../perfil-cliente/calendario-regra';
import type { ContaDaLoja, ContaDoItem } from './conta-do-preparo';
import { ContaDoPreparoService, type LojaDeAgora } from './conta-do-preparo.service';
import { arredondar, type DataMedida } from './dias-parecidos';
import { LinhaDto } from './dto/preparo.dto';
import { exemploDaData, linhaDoPreparo, montarLista, naoAbreHoje, oQueTem, type LinhaDoPreparo } from './lista-do-preparo';
import { ehPresidente, exigirLigado, exigirLojas, hojeNaLoja, naoAchei, semOsDados, type Loja } from './preparo.comum';
import { lerDiasContados } from './preparo.leitura';
import { porOrdemDeComecar } from './quanto-fazer';
import { diaNaTela, erroMedio, linhasDoAcerto, ontemNaTela, piorDiaDeCadaLoja, provaNaTela, type Contada } from './previsto-e-real';

/** Lojas lidas ao mesmo tempo em "Todas as lojas". */
const LOJAS_JUNTAS = 3;

export type LinhaDaTela = LinhaDoPreparo & { loja: string };

/** O QUE A TELA LÊ: o preparo de hoje, a conta de um item e o previsto com o real. Nada aqui grava o que a pessoa disse. */
@Injectable()
export class PreparoService {
  private readonly log = new Logger('QuantoPreparar');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly contas: ContaDoPreparoService,
  ) {}

  /** Sem banco: a tela pergunta antes de mostrar qualquer coisa daqui. Desligada, quem responde é o 404 das outras. */
  disponivel(): { ligado: boolean } {
    return { ligado: quantoPrepararLigado() };
  }

  /** O PREPARO DE HOJE. A loja que falhar não esconde as outras: ela vem na lista `falharam`, e a tela diz. */
  async lista(u: AuthUser, unidade: string | null, agora = new Date()) {
    exigirLigado();
    const lojas = await exigirLojas(this.db, u, unidade);
    const { lidas, falharam } = await this.deCadaLoja(u.tenantId, lojas, agora);
    return { eu: { presidente: ehPresidente(u), gestao: u.categoria === 'presidente' || u.categoria === 'gerente' }, ...listaNaTela(lidas), falharam };
  }

  /** Uma loja de cada vez dentro do limite; a que quebra vai para o log e para `falharam`. */
  async deCadaLoja(tenantId: string, lojas: readonly Loja[], agora: Date): Promise<{ lidas: LojaDeAgora[]; falharam: { id: string; nome: string }[] }> {
    const saiu = new Map<string, LojaDeAgora>();
    const fila = [...lojas];
    const trabalhar = async () => {
      for (let loja = fila.shift(); loja; loja = fila.shift()) {
        try {
          saiu.set(loja.id, await this.contas.deAgora(tenantId, loja, agora));
        } catch (e) {
          this.log.error(`a conta do preparo da loja ${loja.id} falhou: ${semOsDados(e)}`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(LOJAS_JUNTAS, lojas.length) }, trabalhar));
    return { lidas: lojas.flatMap((l) => saiu.get(l.id) ?? []), falharam: lojas.filter((l) => !saiu.has(l.id)).map(({ id, nome }) => ({ id, nome })) };
  }

  /** A CONTA DE UM ITEM, linha por linha, e o que ela errou. */
  async item(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()) {
    exigirLigado();
    const pedido = lerPelaPorta(LinhaDto, consulta);
    const loja = (await exigirLojas(this.db, u, unidade)).find((l) => l.id === pedido.loja);
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    const de = await this.contas.deAgora(u.tenantId, loja, agora);
    const i = de.conta.itens.find((x) => x.id === pedido.item);
    if (!i) throw naoAchei('Este item não saiu nas últimas 8 semanas nesta loja.', 'ITEM_FORA_DA_LISTA');
    return itemNaTela(de, i);
  }

  /** O PREVISTO E O REAL: ontem, os 60 dias contra repetir a semana passada, e os dias em que mais errou. */
  async acertos(u: AuthUser, unidade: string | null, agora = new Date()) {
    exigirLigado();
    const lojas = await exigirLojas(this.db, u, unidade);
    const { lidas, falharam } = await this.deCadaLoja(u.tenantId, lojas, agora);
    const contas: Contada[] = lidas.map(({ loja, conta }) => ({ loja: { id: loja.id, nome: loja.nome }, conta }));
    const dasLojas = await Promise.all(
      lidas.map(async ({ loja }) => {
        const ontem = somarDias(hojeNaLoja(loja, agora).dia, -1);
        const contados = await lerDiasContados(this.db, u.tenantId, loja.id, ontem);
        const houve = contados.filter((d) => d.dia === ontem && d.tipo !== 'contar');
        const fora = houve.find((d) => d.tipo === 'fora' && d.itemId === null);
        return { id: loja.id, nome: loja.nome, ontem, motivo: fora ? { id: fora.id, motivo: fora.motivo, em: fora.em } : null };
      }),
    );
    return { lojas: dasLojas, ontem: ontemNaTela(contas), erro: erroMedio(contas), piores: piorDiaDeCadaLoja(contas), itens: linhasDoAcerto(contas), falharam };
  }
}

/** A conta de um item do jeito que a tela a recebe. Sem banco: a conversa com o Mister usa a mesma. */
export function itemNaTela({ loja, conta, vivo }: Pick<LojaDeAgora, 'loja' | 'conta' | 'vivo'>, i: ContaDoItem) {
  const { exato, ...linha } = linhaDoPreparo(i, vivo);
  const pronto = oQueTem(i, vivo);
  const na = (q: number) => arredondar(q, i.unidade);
  const ajuste = (a: NonNullable<typeof i.previsao>['chuva']) => a && { nome: a.nome, vezes: a.vezes, variacao: a.variacao, soma: na(a.soma) };
  return {
    loja: { id: loja.id, nome: loja.nome }, hoje: conta.hoje, linha: { ...linha, loja: loja.id }, ficha: { nome: i.ficha, rendeEm: i.rendeEm, validadeDias: i.validadeDias },
    conta: i.previsao && {
      dias: i.previsao.n, media: na(i.previsao.media), chuva: ajuste(i.previsao.chuva), data: ajuste(i.previsao.data), folga: linha.folga, custaCaro: i.custaCaro,
      folgaDoItem: vivo.dito.get(i.id)?.folga ?? null, folgaDeFabrica: i.folgaDeFabrica, folgaEmTudo: vivo.ajuste.folga !== null,
      tem: linha.tem, temDeQuem: linha.temDeQuem, saiuHoje: linha.saiuHoje, aCaminho: na(pronto.aCaminho),
      sobra: exato !== null && exato.falta <= 0,
    },
    pelaReceita: i.pelaReceita, chuvaEDatas: vivo.ajuste.chuvaEDatas,
    parecidos: i.parecidos.map((p) => ({ dia: p.dia, saiu: na(p.saiu), acabouAs: p.acabouAs, parte: p.parte, precisou: p.precisou === null ? null : na(p.precisou), fora: p.fora })),
    quemUsa: i.quemUsa, tempo: i.tempo && { minutos: Math.round(i.tempo.base + i.tempo.cada * (linha.fazer || i.passo || 1)), ordens: i.tempo.ordens },
    prova: provaNaTela(i), provaDe4: i.provaDe4.n ? i.provaDe4.conta : null, aoVivo: { dias: i.aoVivo.n, conta: i.aoVivo.conta, semana: i.aoVivo.semana }, ritmo: i.ritmo,
    ultimos: i.ultimos.map((d) => diaNaTela(d, i.unidade)),
  };
}

/** A lista do jeito que a tela a recebe: a de quem abre a página e a que volta junto com a recusa de uma lista velha. */
export function listaNaTela(lidas: readonly LojaDeAgora[]) {
  // Com várias lojas a ordem é uma só: o que falta abrir vem antes, de qualquer uma delas.
  const itens: LinhaDaTela[] = lidas
    .flatMap(({ loja, conta, vivo }) => montarLista(conta, vivo).map((l) => ({ ...l, loja: loja.id })))
    .sort((x, y) => porOrdemDeComecar({ ...x, id: `${x.item}${x.loja}` }, { ...y, id: `${y.item}${y.loja}` }));
  return {
    lojas: lidas.map(({ loja, conta, vivo, freezer }) => ({
      id: loja.id, nome: loja.nome, hoje: conta.hoje, fechada: naoAbreHoje(conta, vivo) ? conta.fechada!.motivo : null,
      // Com nenhum item na conta, a tela mostra o que já sabe desta loja, dia da semana por dia da semana.
      nova: conta.itens.every((i) => i.previsao === null), semItens: !conta.itens.length, primeiroDia: conta.primeiroDia, sei: conta.sei,
      semana: conta.semana, chuva: conta.chuva, chuvaDeSempre: conta.chuvaDeSempre && vivo.ajuste.chuvaEDatas, dataDeHoje: conta.dataDeHoje && dataNaTela(conta.dataDeHoje, conta.hoje, conta),
      dataDeAmanha: conta.dataDeAmanha && { ...dataNaTela(conta.dataDeAmanha, somarDias(conta.hoje, 1), conta), exemplo: exemploDaData(conta) },
      chuvaEDatas: vivo.ajuste.chuvaEDatas, freezer,
    })),
    itens,
  };
}
/** `mandou`: a pessoa mandou contar a data mesmo assim, e pode desfazer. */
const dataNaTela = (d: DataMedida, dia: string, conta: ContaDaLoja) => ({
  dia, nome: d.nome, vezes: d.vezes, variacao: d.variacao, vale: d.vale, podeContar: d.podeContar, mandou: conta.mandouContar.find((m) => m.dia === dia)?.id ?? null,
});
