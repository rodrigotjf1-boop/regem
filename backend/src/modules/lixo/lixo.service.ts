import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { veValores } from '../compras-prontas/compras-prontas.comum';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { SEMANAS } from '../quanto-preparar/dias-parecidos';
import { exigirGestao, exigirLigado, exigirLojas, hojeNaLoja, naoAchei, type Loja } from '../quanto-preparar/preparo.comum';
import { lerDiasContados, lerItens, lerPedidosPorDia, lerSaidas, type DiaContado } from '../quanto-preparar/preparo.leitura';
import { DoItemDto } from './dto/lixo.dto';
import { linhasDe, oItemAberto, semLojaTambem, telaDoLixo, valeuNaTela, type LixoLido, type LixoNaTela, type LojaLida, type MudancaNaTela, type Proposta } from './lixo-na-tela';
import { topoDito } from './lixo-textos';
import { lerAnotacoes, lerDiasComRegistro, lerFeitos, lerMudancas, type MudancaLida } from './lixo.leitura';
import { emTeste, JANELA_DE_REPETIR, periodoDoMes, type LinhaDoLixo } from './o-que-se-repete';

const SEMANAS_DE_ANTES = 28;

/**
 * O QUE VAI PARA O LIXO: quanto foi no mês, o que se repete, o que se mudou e se valeu. Só lê. As anotações são as de Estoque › Desperdício, e o
 * total daqui é o de lá. Quem vê os valores recebe os reais; os outros, só as quantidades, e quem tira é o servidor.
 */
@Injectable()
export class LixoService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async tela(u: AuthUser, unidade: string | null, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const lojas = await exigirLojas(this.db, u, unidade);
    return this.naTela(u.tenantId, await this.ler(u.tenantId, lojas, semLojaTambem(u, unidade, lojas), agora), veValores(u));
  }

  /** O que a tela e a conversa recebem de uma leitura. `valores` falso: nenhum real sai daqui. */
  async naTela(tenantId: string, lido: LixoLido, valores: boolean): Promise<LixoNaTela> {
    return telaDoLixo(lido, await Promise.all(lido.mudancas.filter((m) => m.tipo === 'teste').map((m) => this.valeu(tenantId, lido, m, valores))), valores);
  }

  /** As anotações, os dias em branco e as mudanças das lojas: a tela, a conversa e os avisos partem daqui. */
  async ler(tenantId: string, lojas: readonly Loja[], comSemLoja: boolean, agora: Date): Promise<LixoLido> {
    const dasLojas = lojas.map((loja) => ({ loja, hoje: hojeNaLoja(loja, agora).dia })).map((l) => ({ ...l, periodo: periodoDoMes(l.hoje) }));
    const ids = lojas.map((l) => l.id);
    const hoje = dasLojas.map((l) => l.hoje).sort();
    const mudancas = await lerMudancas(this.db, tenantId, ids, hoje[0]);
    const de = [
      ...dasLojas.flatMap((l) => [l.periodo.antes.de, somarDias(l.hoje, -JANELA_DE_REPETIR)]), ...mudancas.filter(emTeste).map((m) => somarDias(m.desde, -SEMANAS_DE_ANTES)),
    ].sort()[0];
    const [anotadas, registros] = await Promise.all([
      lerAnotacoes(this.db, tenantId, lojas, comSemLoja, de, hoje[hoje.length - 1]), lerDiasComRegistro(this.db, tenantId, lojas, de, hoje[hoje.length - 1]),
    ]);
    const lidas: LojaLida[] = [];
    for (const l of dasLojas) {
      const pedidos = await lerPedidosPorDia(this.db, tenantId, l.loja, l.periodo.de, l.periodo.ate);
      lidas.push({ ...l, registrados: registros.get(l.loja.id)!, abertos: pedidos.size ? new Set(pedidos.keys()) : null });
    }
    return { lojas: lidas, anotadas, mudancas };
  }

  /** Um item aberto: quando foi, o que eu acho e a mudança que se pode testar. */
  async item(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const p = lerPelaPorta(DoItemDto, consulta);
    const loja = (await exigirLojas(this.db, u, unidade)).find((l) => l.id === p.loja);
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    const valores = veValores(u);
    const { linha, lido, proposta, acho, preparado } = await this.doItem(u.tenantId, loja, p.item, agora);
    const desde = [somarDias(lido.lojas[0].hoje, -JANELA_DE_REPETIR), lido.lojas[0].periodo.de].sort()[0];
    const mudanca = lido.mudancas.find((m) => m.item === p.item && m.tipo === 'teste') ?? null;
    return {
      loja: loja.id, item: p.item, nome: linha.nome, unidade: linha.unidade, motivo: linha.motivo, situacao: linha.situacao, topo: topoDito(linha), acho, valores,
      dias: lido.anotadas
        .filter((a) => a.item === p.item && a.dia >= desde)
        .map((a) => ({ dia: a.dia, quanto: a.quanto, motivo: a.motivo, centavos: valores && a.centavos !== null ? Math.round(a.centavos) : null }))
        .reverse(),
      semanas: linha.repete && linha.repete.toda !== null ? linha.repete.dias : [],
      proposta: proposta && { ...proposta, evitaCentavos: valores ? proposta.evitaCentavos : null },
      mudanca: mudanca && (await this.valeu(u.tenantId, lido, mudanca, valores)),
      sabe: linha.sabeAte && { ate: linha.sabeAte, texto: lido.mudancas.find((m) => m.item === p.item && m.tipo === 'motivo')?.texto ?? null },
      podeMudarPedido: linha.repete?.motivo === 'Validade' && !preparado, podeDizerOMotivo: linha.repete !== null,
    };
  }

  /** A linha de um item e a proposta de agora: a gaveta mostra, e quem grava o teste confere de novo por aqui. */
  async doItem(tenantId: string, loja: Loja, item: string, agora: Date): Promise<{ lido: LixoLido; linha: LinhaDoLixo; proposta: Proposta | null; acho: string[]; preparado: boolean }> {
    const lido = await this.ler(tenantId, [loja], loja.sozinha, agora);
    const linha = linhasDe(lido, true).find((l) => l.item === item);
    if (!linha) throw naoAchei('Este produto não está mais no que foi para o lixo nesta loja.', 'ITEM_FORA_DA_LISTA');
    return { lido, linha, ...(await this.abrir(tenantId, loja, item, lido, linha)) };
  }

  /** O mesmo, de uma leitura que já se fez: a conversa abre vários itens sem ler tudo de novo. */
  async abrir(tenantId: string, loja: Loja, item: string, lido: LixoLido, linha: LinhaDoLixo): Promise<{ proposta: Proposta | null; acho: string[]; preparado: boolean }> {
    const { hoje } = lido.lojas.find((l) => l.loja.id === loja.id)!;
    const preparado = (await lerItens(this.db, tenantId, loja)).some((i) => i.id === item);
    const r = linha.repete;
    const toda = r?.toda ?? null;
    const feitos = preparado && toda !== null ? [...(await lerFeitos(this.db, tenantId, loja, item, r!.dias.map((d) => d.dia))).values()] : [];
    const fazia = feitos.length ? Number((feitos.reduce((s, x) => s + x, 0) / feitos.length).toPrecision(6)) : null;
    const saiu = preparado && toda !== null ? ((await lerSaidas(this.db, tenantId, loja, [item], somarDias(hoje, -7 * SEMANAS), somarDias(hoje, -1))).get(item) ?? null) : null;
    return { preparado, ...oItemAberto(lido, linha, { preparado, fazia, saiu }) };
  }

  /** "Valeu a mudança?": com os dias em que o item acabou antes de a loja fechar. */
  private async valeu(tenantId: string, lido: LixoLido, m: MudancaLida, valores: boolean): Promise<MudancaNaTela> {
    const { hoje } = lido.lojas.find((l) => l.loja.id === m.loja)!;
    const contados: DiaContado[] = m.situacao !== 'ficou' && m.desde < hoje ? await lerDiasContados(this.db, tenantId, m.loja, m.desde) : [];
    return valeuNaTela(lido, m, new Set(contados.filter((x) => x.tipo === 'acabou' && x.itemId === m.item).map((x) => x.dia)), valores);
  }
}
