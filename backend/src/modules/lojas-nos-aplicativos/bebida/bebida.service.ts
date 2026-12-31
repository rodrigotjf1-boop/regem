import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import {
  aRegraDaBebidaVale,
  AVISO_DA_BEBIDA,
  AVISO_DA_BEBIDA_NA_RETIRADA,
  BEBIDA_SO_NA_LOJA,
  bebidaNoCardapio,
  DIA_DA_REGRA_DA_BEBIDA,
  diasAteOUltimoDia,
  ehBebidaAlcoolica,
  ESCOLHAS_DA_BEBIDA,
  PEDIR_DOCUMENTO,
  respostaGravada,
  ULTIMO_DIA_DA_BEBIDA,
  ULTIMO_DIA_ESCRITO,
  type BebidaNoCardapio,
  type EscolhaDaBebida,
  type RespostaDaBebida,
} from '../../../common/bebida-pela-internet';
import { dataNoFusoDaLoja } from '../../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { lerAlergenosDoCardapio } from '../../cardapio/alergenos-do-cardapio';
import { lerBebidas, type Bebida } from '../../cardapio/bebida-do-cardapio';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { DeliveryService } from '../../delivery/delivery.service';
import type { PinDaPagina } from '../../mister/mister-aprovacao';
import { pinDaPagina } from '../../mister/mister-aprovacao.service';
import { ProdutoService } from '../../produto/produto.service';
import { atorDe, conflito, ehPresidente, exigirLojas, exigirPresidente, linhas, lojasDaEmpresa, naAuditoria, naoAchei, naVezDaEmpresa, type Loja } from '../comum';
import { AplicativosPinService } from '../pin.service';
import { PresidenteRecebeService } from '../presidente-recebe.service';
import { EscolhaDto, MarcarBebidaDto, ViaDto } from './bebida.dto';
import { contarPelaInternet, lerEscolhaGuardada, lerOndeVende, lerOpcoesSoltas, lerVia, type EscolhaGuardada, type OndeVende } from './fatos-da-bebida';

/** 'falta': ninguém disse se tem álcool. 'net' e 'loja': é bebida com álcool, vendida ou não pela internet. 'comida': leva álcool e é de comer. */
export type SituacaoDaBebida = 'falta' | 'net' | 'loja' | 'comida' | 'sem';
export type LugarDaVenda = 'loja' | 'cardapio' | 'ifood' | '99food';

export interface BebidaNaTela {
  id: string;
  nome: string;
  grupo: string | null;
  situacao: SituacaoDaBebida;
  /** Onde ela é vendida agora: sai o cardápio digital quando a regra já a tirou de lá. */
  onde: LugarDaVenda[];
  /** O cadastro a tem no cardápio digital: é o que a escolha tira de lá. */
  noDigital: boolean;
  /** Quantas saíram pela internet em 30 dias. */
  vendeu: number;
  resposta: RespostaDaBebida | null;
  /** O combo que leva bebida, com o nome delas: quem se marca é cada uma. */
  leva: string[];
  podeMarcar: boolean;
}

/** O que falta decidir antes da data. Mister e tela leem daqui. */
export interface ResumoDaBebida {
  ultimoDia: string;
  aPartirDe: string;
  /** Dias até o último dia, no relógio da loja que vira primeiro; zero no próprio dia. */
  faltam: number;
  /** A data já passou em alguma loja da empresa. */
  valendo: boolean;
  escolha: EscolhaGuardada | null;
  /** Como o cardápio digital trata a bebida agora. */
  como: BebidaNoCardapio;
  bebidas: BebidaNaTela[];
}

/** O que a aba "Bebida alcoólica" recebe, ao abrir e depois de cada gravação. */
export type QuadroDaBebida = ResumoDaBebida & {
  presidente: boolean;
  /** Nulo: a leitura é de todas as lojas da empresa. */
  loja: string | null;
  /** A versão da escolha que a tela mostrou. Zero: ninguém escolheu. */
  versao: number;
  /** Depois da data, só o que aperta. Vazio para o gerente. */
  podeEscolher: EscolhaDaBebida[];
  /** O que o cliente lê agora no cardápio digital: a mesma frase que ele recebe. */
  cliente: string;
  via: { pedeDocumento: boolean; texto: string };
  opcoesSoltas: { total: number; primeiras: { nome: string; produto: string }[] };
  /** O Mister ainda lembra o presidente da data. Sem quem receba, a tela não promete. */
  lembro: boolean;
};

const O_CLIENTE_LE: Readonly<Record<BebidaNoCardapio, string>> = { vende: AVISO_DA_BEBIDA, so_retirada: AVISO_DA_BEBIDA_NA_RETIRADA, fora: BEBIDA_SO_NA_LOJA };
const ORDEM: Readonly<Record<SituacaoDaBebida, number>> = { falta: 0, net: 1, loja: 2, comida: 3, sem: 4 };
const MAX_OPCOES = 20;
const FRASE_DA_VOLTA = `Depois de ${ULTIMO_DIA_ESCRITO}, a bebida só volta ao cardápio digital com um serviço de conferência de idade.`;
const MUDOU = 'Alguém mudou a escolha agora há pouco. Olhe de novo antes de guardar.';
/** Depois da data, só dá para apertar: de "continuar" para "só retirar" ou "tirar", nunca o contrário. Sem escolha, qualquer uma. */
const quantoAperta = (e: EscolhaDaBebida): number => (['seguir', 'retirada', 'tirar'] as const).indexOf(e);
const podeIrPara = (de: EscolhaDaBebida | null, para: EscolhaDaBebida, valendo: boolean): boolean => !valendo || !de || quantoAperta(para) >= quantoAperta(de);

/**
 * A BEBIDA ALCOÓLICA PELA INTERNET (AP-12 e AP-13): Cadastros › Cardápio › "Bebida alcoólica". O presidente escolhe, com o PIN, o que o cardápio
 * digital faz a partir de 18/03/2027; ele e o gerente dizem que produto é bebida com álcool. Sem escolha, nada sai sozinho. Quem aplica a escolha
 * é o cardápio digital (`cardapio/bebida-do-cardapio.ts`): aqui nada é tirado de venda, e nenhum aplicativo é avisado, porque lá nada muda.
 */
@Injectable()
export class BebidaPelaInternetService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly produtos: ProdutoService,
    private readonly delivery: DeliveryService,
    private readonly pin: AplicativosPinService,
    private readonly doPresidente: PresidenteRecebeService,
  ) {}

  async ler(u: AuthUser, unidade: string | null): Promise<QuadroDaBebida> {
    const lojas = await exigirLojas(this.db, u, unidade);
    const [resumo, soltas, pedeDocumento] = await Promise.all([this.resumo(u.tenantId, lojas), lerOpcoesSoltas(this.db, u.tenantId, lojas.map((l) => l.id)), lerVia(this.db, u.tenantId)]);
    const nomes = soltas.filter((o) => ehBebidaAlcoolica({ nome: o.nome, alcool: null, resposta: null }) === 'falta');
    const presidente = ehPresidente(u);
    return {
      ...resumo,
      presidente,
      loja: lojas.length === 1 ? lojas[0].nome : null,
      versao: resumo.escolha?.versao ?? 0,
      podeEscolher: presidente ? ESCOLHAS_DA_BEBIDA.filter((e) => podeIrPara(resumo.escolha?.qual ?? null, e, resumo.valendo)) : [],
      cliente: O_CLIENTE_LE[resumo.como],
      via: { pedeDocumento, texto: PEDIR_DOCUMENTO.join(' ') },
      opcoesSoltas: { total: nomes.length, primeiras: nomes.slice(0, MAX_OPCOES) },
      lembro: presidente && !resumo.valendo && (await this.doPresidente.recebe(u.tenantId, null, 'bebida_pela_internet')),
    };
  }

  /** A mesma conta para a tela e para o Mister. */
  async resumo(tenantId: string, lojas: readonly Loja[], agora: Date = new Date(Date.now())): Promise<ResumoDaBebida> {
    const todas = await lojasDaEmpresa(this.db, tenantId);
    const [escolha, onde, vendas, bebidas, avisos] = await Promise.all([
      lerEscolhaGuardada(this.db, tenantId),
      lerOndeVende(this.db, tenantId, lojas.map((l) => l.id)),
      contarPelaInternet(this.db, tenantId, lojas.length === 1 && !lojas[0].sozinha ? lojas[0].id : null, dataNoFusoDaLoja(agora, lojas[0]?.fuso ?? null)),
      lerBebidas(this.db, tenantId),
      lerAlergenosDoCardapio(this.db, tenantId),
    ]);
    const fusos = todas.length ? todas.map((l) => l.fuso) : [null];
    const adiantado = fusos.reduce((a, b) => (diasAteOUltimoDia(agora, b) < diasAteOUltimoDia(agora, a) ? b : a));
    const como = bebidaNoCardapio(escolha?.qual ?? null, agora, adiantado);
    return {
      ultimoDia: ULTIMO_DIA_DA_BEBIDA,
      aPartirDe: DIA_DA_REGRA_DA_BEBIDA,
      faltam: diasAteOUltimoDia(agora, adiantado),
      valendo: aRegraDaBebidaVale(agora, adiantado),
      escolha,
      como,
      bebidas: [...bebidas.values()]
        .map((b) => naTela(b, onde.get(b.id), vendas.get(b.id) ?? 0, avisos.get(b.id)?.alcool ?? null, como))
        .filter((b): b is BebidaNaTela => b !== null)
        .sort((a, b) => ORDEM[a.situacao] - ORDEM[b.situacao] || b.vendeu - a.vendeu || a.nome.localeCompare(b.nome, 'pt-BR') || (a.id < b.id ? -1 : 1)),
    };
  }

  /** Que PIN o presidente digita aqui. Não depende da chave da frente. */
  async paginaDoPin(u: AuthUser): Promise<PinDaPagina> {
    exigirPresidente(u);
    return pinDaPagina(this.db, u.tenantId, u.colaboradorId, 'tela');
  }

  async escolher(u: AuthUser, unidade: string | null, corpo: unknown) {
    exigirPresidente(u);
    const { escolha, versao, pin } = lerPelaPorta(EscolhaDto, corpo);
    // O relógio de quem virou primeiro: com uma loja já na regra, a empresa inteira só aperta.
    const conferir = async (ex: Pick<DrizzleDB, 'execute'>) => {
      const atual = await lerEscolhaGuardada(ex, u.tenantId);
      if ((atual?.versao ?? 0) !== versao) throw conflito(MUDOU, 'MUDOU');
      const agora = new Date(Date.now());
      const lojas = await lojasDaEmpresa(ex, u.tenantId);
      if (!podeIrPara(atual?.qual ?? null, escolha, lojas.some((l) => aRegraDaBebidaVale(agora, l.fuso)))) throw conflito(FRASE_DA_VOLTA, 'SO_COM_CONFERENCIA');
      return atual;
    };
    await conferir(this.db);
    await this.pin.conferir(u, 'bebida', pin);
    const de = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const atual = await conferir(tx);
      if (atual?.qual === escolha) return undefined;
      const gravada = linhas(
        await tx.execute(sql`
          insert into bebida_internet as b (tenant_id, escolha, quem_id, quem_nome)
          values (${u.tenantId}::uuid, ${escolha}, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null})
          on conflict (tenant_id) do update
             set escolha = excluded.escolha, escolhida_em = clock_timestamp(), versao = b.versao + 1, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = clock_timestamp()
           where b.versao = ${versao}
          returning b.versao`),
      );
      if (!gravada.length) throw conflito(MUDOU, 'MUDOU');
      return atual?.qual ?? null;
    });
    if (de !== undefined) await this.auditoria.registrar(naAuditoria(u, 'escolheu_bebida_pela_internet', { de, para: escolha }));
    return this.ler(u, unidade);
  }

  async marcar(u: AuthUser, unidade: string | null, id: string, corpo: unknown) {
    const { resposta, visto } = lerPelaPorta(MarcarBebidaDto, corpo);
    const lojas = await exigirLojas(this.db, u, unidade);
    // Só o que a tela mostra: o produto de outra loja não é de quem pede.
    if (!(await lerOndeVende(this.db, u.tenantId, lojas.map((l) => l.id))).has(id)) throw naoAchei('Não achei esse produto nesta loja.', 'PRODUTO_NAO_ENCONTRADO');
    await this.produtos.marcarBebida(u.tenantId, id, resposta, visto ?? null, atorDe(u));
    return this.ler(u, unidade);
  }

  async via(u: AuthUser, unidade: string | null, corpo: unknown) {
    exigirPresidente(u);
    const { ligado } = lerPelaPorta(ViaDto, corpo);
    const era = await lerVia(this.db, u.tenantId);
    await this.delivery.pedirDocumentoNaVia(u.tenantId, ligado);
    if (era !== ligado) await this.auditoria.registrar(naAuditoria(u, 'mudou_documento_na_via', { de: era, para: ligado }));
    return this.ler(u, unidade);
  }
}

/** A linha da tela; nulo no que não é assunto daqui: a comida, o refrigerante e o combo em que só falta marcar uma parte, que tem a linha dela. */
function naTela(b: Bebida, v: OndeVende | undefined, vendeu: number, alcool: 'sim' | 'nao' | null, como: BebidaNoCardapio): BebidaNaTela | null {
  if (!v) return null;
  const resposta = respostaGravada(b.resposta, alcool);
  const pelaInternet = v.cardapio || v.ifood || v.n99;
  const situacao: SituacaoDaBebida | null =
    b.eh === 'sim' ? (pelaInternet ? 'net' : 'loja') : b.proprio === 'falta' ? 'falta' : b.eh === 'nao' && b.lembra ? (resposta === 'comida' ? 'comida' : 'sem') : null;
  if (!situacao) return null;
  const saiu = b.eh === 'sim' && como === 'fora';
  const onde = ([['loja', v.loja], ['cardapio', v.cardapio && !saiu], ['ifood', v.ifood], ['99food', v.n99]] as const).filter(([, sim]) => sim).map(([lugar]) => lugar);
  return { id: b.id, nome: b.nome, grupo: b.grupo, situacao, onde, noDigital: v.cardapio, vendeu, resposta, leva: b.leva, podeMarcar: !b.leva.length || b.proprio === 'sim' };
}
