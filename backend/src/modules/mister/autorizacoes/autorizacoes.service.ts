import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { ONDE_FICAM_AS_CORRIDAS } from '../../entregador-de-fora/entregador.nomes';
import { corridasDoMes } from '../../entregador-de-fora/para-a-frase';
import { diaBr } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import { ProdutoService } from '../../produto/produto.service';
import type { PinDaPagina } from '../mister-aprovacao';
import { MisterFerramentasService, type EscopoDoMister } from '../mister-ferramentas.service';
import { CAMPOS_DOS_AJUSTES, DE_FABRICA, gravarAjustes, lerAjustes, lerPedidoDeAjustes, type AjustesDasAutorizacoes } from './ajustes';
import { CATALOGO, ehDias, ehTipo, frase, marcaDaFrase, ondeVale, quandoAcabaDito, tiposDaInstalacao, type Dias, type Tipo } from './catalogo';
import {
  conflito, exigirLigado, hojeNa, lerCorpo, lerTexto, lerVersao, linhas, listaPg, lojasDaEmpresa, naAuditoria, naoAchei, naoEncontrada, naVezDasAutorizacoes, proibido, recusa, semOsDados, UUID,
  type Executor, type Loja, type Quem,
} from './comum';
import { comoAntes, valoresDosBoletos } from './boleto';
import { caiPelosUsos, DEU_LUGAR, estaViva, lojasSemEla, PORQUES, previaDoBoleto, previaDoDeFora, previaDoLimite, type PreviaDoLimite } from './contas';
import { encerrar } from './encerrar';
import { planosPorPedir } from './fatos';
import { porDiaNoHistorico } from './historico';
import { lerAutorizacoes, lerUsos, lojasDela, type Autorizacao } from './leitura';
import { lojasLigadas, PRECISA } from './ligacao';
import { AutorizacoesPinService } from './pin.service';
import { lerPortao, portaoFechado } from './portao';
import { lerAssinaturaConfirmada } from './proposta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER PODE FAZER SEM PERGUNTAR (AG12, fase SQ1; `mockups/regem-mister-autorizacoes.html`): dar, mudar, renovar, parar.
//
//  • O presidente assina com o PIN a frase que a tela mostrou, e só ela (`marca`). Mudar o limite, renovar ou fazer valer de novo é outra
//    frase, com o PIN de novo; a de antes fecha com o motivo.
//  • Parar é sem o PIN, vale na hora, e nunca responde "alguém mexeu antes": quem quer parar, para.
//  • O gerente só vê e para as da loja dele. Nenhuma recusa daqui diz que existe uma de outra loja.
//
// O uso de cada uma (o fato, o limite, o desfecho) mora em `uso.service.ts`.

export const ACOES_DA_ASSINATURA = ['nova', 'mudar', 'renovar', 'voltar'] as const;
export type AcaoDaAssinatura = (typeof ACOES_DA_ASSINATURA)[number];

/** O que a pessoa escolheu, já conferido campo a campo. */
interface Pedido {
  acao: AcaoDaAssinatura;
  tipo: Tipo | null;
  lojas: string[] | null;
  autorizacaoId: string | null;
  versao: number | null;
  limite: number | null;
  /** Até quanto cada um, em centavos. Só nos que têm valor. */
  valor: number | null;
  dias: number | null;
}
/** A frase pronta para assinar. */
interface Montada {
  tipo: Tipo;
  lojas: Loja[];
  limite: number;
  valor: number | null;
  dias: Dias;
  de: string;
  ate: string;
  frase: string;
  fica: string;
  marca: string;
  antiga: Autorizacao | null;
}
export interface FraseParaAssinar {
  acao: AcaoDaAssinatura;
  tipo: Tipo;
  nome: string;
  lojas: { id: string; nome: string }[];
  limite: number;
  valor: number | null;
  dias: number;
  ate: string;
  frase: string;
  fica: string;
  marca: string;
  acaba: string;
  previa: PreviaDoLimite;
  pin: PinDaPagina;
}
export interface Assinada {
  id: string;
  ate: string;
  texto: string;
}

const MUDOU = () => conflito('Esta autorização mudou enquanto você olhava. Confira como ela está agora.', 'MUDOU');

@Injectable()
export class AutorizacoesService {
  private readonly logger = new Logger('MisterAutorizacoes');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly pin: AutorizacoesPinService,
    private readonly auditoria: AuditoriaService,
    private readonly produtos: ProdutoService,
  ) {}

  // ─── quem pede ─────────────────────────────────────────────────────────────

  /** A pessoa, com o acesso de AGORA. */
  async escopo(u: Pick<Quem, 'tenantId' | 'colaboradorId'>): Promise<EscopoDoMister> {
    exigirLigado();
    const e = await this.ferramentas.escopoDaTela(u.tenantId, u.colaboradorId);
    if (!e) throw proibido('Só gerente ou presidente vê as autorizações.', 'SO_GESTOR');
    return e;
  }
  private async presidente(u: Quem): Promise<EscopoDoMister> {
    const e = await this.escopo(u);
    if (e.nivel !== 'presidente') throw proibido('Quem autoriza é o presidente.', 'SO_PRESIDENTE');
    return e;
  }

  /** Uma autorização à vista desta pessoa. A de outra empresa, a de outra loja e a que não existe respondem igual. */
  async aVista(ex: Executor, e: EscopoDoMister, id: unknown, agora: Date, travar = false): Promise<Autorizacao> {
    if (typeof id !== 'string' || !UUID.test(id)) throw naoEncontrada();
    const [a] = await lerAutorizacoes(ex, e.tenantId, await lojasDaEmpresa(ex, e.tenantId), agora, { ids: [id], travar });
    if (!a || !ve(e, a)) throw naoEncontrada();
    return a;
  }

  // ─── a frase ───────────────────────────────────────────────────────────────

  /** A frase com o que a pessoa escolheu, a impressão dela (é o que o PIN assina) e o que aconteceria com esse limite. Só lê. */
  async fraseParaAssinar(u: Quem, q: Record<string, unknown>, agora = new Date()): Promise<FraseParaAssinar> {
    const e = await this.presidente(u);
    const pedido = lerPedido(daConsulta(q));
    const m = await this.montar(this.db, e, pedido, agora);
    const [previa, pin] = await Promise.all([this.previaDe(e.tenantId, m, agora), this.pin.pagina(u)]);
    return {
      acao: pedido.acao, tipo: m.tipo, nome: CATALOGO[m.tipo].nome, lojas: m.lojas.map(({ id, nome }) => ({ id, nome })), limite: m.limite, valor: m.valor, dias: m.dias, ate: m.ate, frase: m.frase,
      fica: m.fica, marca: m.marca, acaba: quandoAcabaDito(m.ate, m.de), previa, pin,
    };
  }
  /** O que aconteceria com esse limite, pelo que aconteceu nos últimos 30 dias. */
  private async previaDe(tenantId: string, m: Montada, agora: Date): Promise<PreviaDoLimite> {
    if (m.tipo === 'de_fora') return previaDoDeFora(await corridasDoMes(this.db, tenantId, m.lojas, agora), m.limite, m.valor!);
    if (m.valor !== null) return previaDoBoleto(await valoresDosBoletos(this.db, tenantId, m.lojas, agora), m.limite, m.valor);
    return previaDoLimite(m.tipo, await porDiaNoHistorico(m.tipo, this.db, tenantId, m.lojas, agora), m.limite);
  }

  /** Monta a frase com o que vale agora, e recusa o que não dá para assinar. É a mesma conta da tela, da conferência antes do PIN e da gravação. */
  private async montar(ex: Executor, e: EscopoDoMister, p: Pedido, agora: Date, travar = false): Promise<Montada> {
    const todas = await lojasDaEmpresa(ex, e.tenantId);
    const minhas = todas.filter((l) => e.lojas.some((x) => x.id === l.id));
    const antiga = p.acao === 'nova' ? null : await this.aVista(ex, e, p.autorizacaoId, agora, travar);
    if (antiga) conferirAntiga(antiga, p);
    const tipo = antiga?.tipo ?? p.tipo!;
    const t = CATALOGO[tipo];
    const lojas = antiga ? daAntiga(antiga, minhas) : escolhidas(p.lojas!, todas, minhas);

    const limite = p.limite ?? antiga!.limite;
    const dias = p.dias ?? antiga!.dias;
    const valor = t.valores ? (p.valor ?? antiga?.valorCentavos ?? null) : null;
    if (!t.limites.includes(limite)) throw recusa('Escolha um dos limites da tela.', 'LIMITE_INVALIDO');
    if (t.valores ? !t.valores.includes(valor ?? 0) : p.valor !== null) throw recusa('Escolha até quanto cada um.', 'VALOR_INVALIDO');
    if (!ehDias(dias)) throw recusa('Uma autorização vale por 30, 60 ou 90 dias.', 'DIAS_INVALIDOS');
    // A que gasta só começa, ou volta, com o portão aberto. A que já vale continua: dá para renovar e para mudar o limite.
    if (t.soDepoisDaProva && (p.acao === 'nova' || p.acao === 'voltar')) {
      const portao = await lerPortao(ex, e.tenantId, agora);
      if (!portao.aberto) throw conflito(portaoFechado(portao), 'FALTA_A_PROVA');
    }

    const vivas = (await lerAutorizacoes(ex, e.tenantId, todas, agora, { tipo, semFim: true })).filter((a) => estaViva(a.situacao) && a.id !== antiga?.id);
    const livres = lojasSemEla(tipo, lojas.map((l) => l.id), vivas.map((a) => ({ tipo, lojas: lojasDela(a).map((l) => l.id) })));
    const jaVale = lojas.filter((l) => !livres.includes(l.id));
    if (jaVale.length) throw conflito(`"${t.nome}" já vale ${ondeVale(jaVale)}.`, 'JA_VALE');
    const ligadas = await lojasLigadas(tipo, ex, e.tenantId, lojas);
    // A que já valia segue enquanto uma das lojas tiver a ligação; a nova só se dá onde ela existe.
    if (antiga ? !ligadas.length : ligadas.length < lojas.length) throw conflito(`Não dá para autorizar isto agora. ${tipo === 'boleto' || tipo === 'de_fora' ? PRECISA[tipo] : t.cai}`, 'SEM_LIGACAO');

    const de = hojeNa(lojas[0], agora);
    const ate = somarDias(de, dias);
    const a = { tipo, lojas, limite, valor, dias, de, ate };
    return { ...a, frase: frase(a), fica: t.fica, marca: marcaDaFrase(e.tenantId, a), antiga };
  }

  // ─── assinar ───────────────────────────────────────────────────────────────

  /**
   * Dar uma, mudar o limite, renovar ou fazer valer de novo: sempre uma linha nova, com o PIN. `id` nasce na tela: a mesma tentativa, mandada
   * duas vezes, assina uma vez só.
   */
  async assinar(u: Quem, dto: unknown, agora = new Date()): Promise<Assinada> {
    const e = await this.presidente(u);
    const c = lerCorpo(dto, ['id', 'acao', 'tipo', 'lojas', 'autorizacaoId', 'versao', 'limite', 'valor', 'dias', 'marca', 'pin']);
    if (typeof c.id !== 'string' || !UUID.test(c.id)) throw recusa('Abra de novo e tente outra vez.', 'FALTA_A_CHAVE');
    if (typeof c.marca !== 'string' || !/^[0-9a-f]{64}$/.test(c.marca)) throw recusa('Leia a frase antes de assinar.', 'FALTA_A_FRASE');
    const { id, marca } = c as { id: string; marca: string };
    const pedido = lerPedido(c);
    const ja = await this.jaAssinada(this.db, e.tenantId, id, marca);
    if (ja) return ja;
    await this.conferirFrase(e, pedido, marca, agora);
    await this.pin.conferir(u, c.pin, pedido.acao);
    return this.gravar(u, e, { id, pedido, marca }, agora);
  }

  /**
   * A frase que a pessoa pediu pela conversa, leu na página do Regem e assinou com o PIN ali. Daqui só se sabe qual é a proposta: o que se grava
   * sai dela, autorizada por esta pessoa e em execução agora.
   */
  async assinarPelaPagina(u: Quem, propostaId: string, agora = new Date()): Promise<Assinada> {
    const e = await this.presidente(u);
    const c = await lerAssinaturaConfirmada(this.db, e.tenantId, u.colaboradorId, propostaId);
    if (!c) throw recusa('A autorização se assina com o seu PIN de aprovação.', 'FALTA_PIN');
    const tentativa = { id: c.tentativa, pedido: lerPedido(c.pedido), marca: c.marca };
    const ja = await this.jaAssinada(this.db, e.tenantId, tentativa.id, tentativa.marca);
    if (ja) return ja;
    await this.conferirFrase(e, tentativa.pedido, tentativa.marca, agora);
    return this.gravar(u, e, tentativa, agora);
  }

  /** Chamar só depois do PIN. Na vez da empresa: a frase é montada de novo, e tem de ser a que a pessoa leu. */
  private async gravar(u: Quem, e: EscopoDoMister, { id, pedido, marca }: { id: string; pedido: Pedido; marca: string }, agora: Date): Promise<Assinada> {
    const r = await naVezDasAutorizacoes(this.db, e.tenantId, async (tx) => {
      const repetida = await this.jaAssinada(tx, e.tenantId, id, marca);
      if (repetida) return { assinada: repetida, m: null, fechou: false };
      const m = await this.montar(tx, e, pedido, agora, true);
      if (m.marca !== marca) return { mudou: m };
      const fechou = m.antiga ? await encerrar(tx, m.antiga.id, pedido.acao === 'mudar' ? 'mudou' : 'renovou', { por: u.colaboradorId }) : false;
      const [nova] = linhas(
        await tx.execute(sql`
          insert into mister_autorizacao (id, tenant_id, raiz_id, tipo, lojas, limite, por, valor_centavos, dias, de, ate, frase, fica, marca, porta, assinada_por)
          values (${id}::uuid, ${e.tenantId}::uuid, ${m.antiga?.raizId ?? id}::uuid, ${m.tipo}, ${listaPg(m.lojas.map((l) => l.id))}::uuid[], ${m.limite}, ${CATALOGO[m.tipo].por}, ${m.valor}, ${m.dias},
                  ${m.de}::date, ${m.ate}::date, ${m.frase}, ${m.fica}, ${m.marca}, ${CATALOGO[m.tipo].versao}, ${u.colaboradorId}::uuid)
          on conflict (id) do nothing returning id::text as id`),
      );
      if (!nova) throw TENTATIVA_DIFERENTE();
      // O que o gerente pediu, e o que o Mister ofereceu, para estas lojas (ou para a empresa inteira): respondido.
      await tx.execute(sql`
        update mister_autorizacao_oferta set situacao = 'assinada', respondida_em = clock_timestamp(), respondida_por = ${u.colaboradorId}::uuid, updated_at = clock_timestamp()
         where tenant_id = ${e.tenantId}::uuid and tipo = ${m.tipo} and situacao = 'aberta' and (unidade_id is null or unidade_id = any(${listaPg(m.lojas.map((l) => l.id))}::uuid[]))`);
      return { assinada: feita(id, m.ate), m, fechou };
    });
    if ('mudou' in r) throw fraseMudou(r.mudou!);
    if (r.m)
      await this.auditoria.registrar(
        naAuditoria(u, 'mister_autorizacao_assinada', {
          como: pedido.acao, autorizacao: r.m.tipo, limite: r.m.limite, ...(r.m.valor !== null ? { valor: r.m.valor / 100 } : {}), dias: r.m.dias, ate: r.m.ate, frase: r.m.frase, lojas: r.m.lojas.map((l) => l.id),
          ...(r.m.antiga ? { antes: r.m.antiga.id, limiteAntes: r.m.antiga.limite, fechouADeAntes: r.fechou } : {}),
        }, id, r.m.lojas.length === 1 ? r.m.lojas[0].id : null),
      );
    return r.assinada!;
  }

  private async conferirFrase(e: EscopoDoMister, p: Pedido, marca: string, agora: Date): Promise<void> {
    const m = await this.montar(this.db, e, p, agora);
    if (m.marca !== marca) throw fraseMudou(m);
  }
  /** Esta tentativa já assinou? A mesma chave com outra frase é outra intenção. */
  private async jaAssinada(ex: Executor, tenantId: string, id: string, marca: string): Promise<Assinada | null> {
    const [l] = linhas(await ex.execute(sql`select marca, to_char(ate, 'YYYY-MM-DD') as ate from mister_autorizacao where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`));
    if (!l) return null;
    if (l.marca !== marca) throw TENTATIVA_DIFERENTE();
    return feita(id, l.ate);
  }

  // ─── parar ─────────────────────────────────────────────────────────────────

  /** Vale na hora, sem o PIN, também para o uso que já guardou o lugar e ainda não saiu. Parada de novo, responde o mesmo. */
  async parar(u: Quem, id: string, dto: unknown, agora = new Date()): Promise<{ parou: string[]; texto: string }> {
    const e = await this.escopo(u);
    const motivo = lerTexto(lerCorpo(dto, ['motivo']).motivo, 300, 'MOTIVO_LONGO');
    return this.pararAs(u, e, motivo, agora, async (tx) => {
      const a = await this.aVista(tx, e, id, agora);
      // Se alguém a renovou enquanto a tela estava aberta, a que vale é a nova: é ela que a pessoa quer parar.
      return a.ultima ? [a] : lerAutorizacoes(tx, e.tenantId, await lojasDaEmpresa(tx, e.tenantId), agora, { raiz: a.raizId, semFim: true });
    });
  }

  /** Todas as que valem nas lojas desta pessoa. */
  async pararTodas(u: Quem, dto: unknown, agora = new Date()): Promise<{ parou: string[]; texto: string }> {
    const e = await this.escopo(u);
    const motivo = lerTexto(lerCorpo(dto, ['motivo']).motivo, 300, 'MOTIVO_LONGO');
    return this.pararAs(u, e, motivo, agora, async (tx) => lerAutorizacoes(tx, e.tenantId, await lojasDaEmpresa(tx, e.tenantId), agora, { semFim: true }));
  }

  private async pararAs(u: Quem, e: EscopoDoMister, motivo: string | null, agora: Date, quais: (tx: any) => Promise<Autorizacao[]>) {
    const paradas = await naVezDasAutorizacoes(this.db, e.tenantId, async (tx) => {
      const alvo = (await quais(tx)).filter((a) => ve(e, a) && estaViva(a.situacao));
      if (e.nivel !== 'presidente' && !(await lerAjustes(tx, e.tenantId)).gerentePara) throw proibido('Nesta empresa, só o presidente para uma autorização.', 'SO_PRESIDENTE_PARA');
      const feitas: { a: Autorizacao; lojas: Loja[]; inteira: boolean }[] = [];
      for (const { id } of alvo) {
        // Com a linha travada: o uso que estava para sair espera, e lê a parada.
        const [a] = await lerAutorizacoes(tx, e.tenantId, await lojasDaEmpresa(tx, e.tenantId), agora, { ids: [id], travar: true });
        if (!a || !estaViva(a.situacao)) continue;
        const minhas = lojasDela(a).filter((l) => e.lojas.some((x) => x.id === l.id));
        if (!minhas.length) continue;
        const inteira = minhas.length === lojasDela(a).length;
        if (inteira) await encerrar(tx, a.id, 'parou', { por: u.colaboradorId, motivo });
        else await tirarAsLojas(tx, a, minhas, u.colaboradorId, motivo);
        feitas.push({ a, lojas: minhas, inteira });
      }
      return feitas;
    });
    for (const p of paradas)
      await this.auditoria.registrar(
        naAuditoria(u, 'mister_autorizacao_parada', { autorizacao: p.a.tipo, lojas: p.lojas.map((l) => l.id), inteira: p.inteira, ...(motivo ? { motivo } : {}) }, p.a.id, p.lojas.length === 1 ? p.lojas[0].id : null),
      );
    const texto = paradas.length > 1 ? 'Paradas. Daqui para a frente, ele pergunta.' : paradas.length ? 'Parada. Daqui para a frente, ele pergunta.' : 'Nada estava valendo. Ele já pergunta toda vez.';
    return { parou: paradas.map((p) => p.a.id), texto };
  }

  // ─── "não era para fazer" e "não desta vez" ────────────────────────────────

  /** O que ele fez e não devia. O segundo em 30 dias para a autorização, e ela só volta com o PIN. */
  async naoEra(u: Quem, usoId: string, dto: unknown, agora = new Date()): Promise<{ parou: boolean; pausou: string[]; naoPausou: string[]; texto: string }> {
    const e = await this.escopo(u);
    const c = lerCorpo(dto, ['porque', 'pausar']);
    if (!PORQUES.includes(c.porque)) throw recusa('Diga por que não era para fazer.', 'FALTA_O_PORQUE');
    if (c.pausar !== undefined && typeof c.pausar !== 'boolean') throw recusa('Pedido inválido.', 'PEDIDO_INVALIDO');
    if (typeof usoId !== 'string' || !UUID.test(usoId)) throw naoEncontrada();

    const r = await naVezDasAutorizacoes(this.db, e.tenantId, async (tx) => {
      const uso = await usoAVista(tx, e, usoId, true);
      if (!['feito', 'sem_resposta'].includes(uso.situacao)) throw conflito('Isto não chegou a ser feito.', 'NAO_FOI_FEITO');
      if (uso.naoEra) return { uso, novo: false, caiu: false };
      await tx.execute(sql`
        update mister_autorizacao_uso set nao_era = ${c.porque}, nao_era_em = clock_timestamp(), nao_era_por = ${u.colaboradorId}::uuid, updated_at = clock_timestamp() where id = ${uso.id}::uuid`);
      const todas = await lojasDaEmpresa(tx, e.tenantId);
      const hoje = hojeNa(todas.find((l) => l.id === uso.unidadeId) ?? todas[0], agora);
      const usos = (await lerUsos(tx, e.tenantId, [uso.raizId], hoje)).filter((x) => x.autorizacaoId === uso.autorizacaoId);
      const caiu = caiPelosUsos(usos, hoje) === 'nao_era' && (await encerrar(tx, uso.autorizacaoId, 'nao_era', { por: null, motivo: null }));
      return { uso, novo: true, caiu };
    });
    const { uso } = r;
    if (r.novo) await this.auditoria.registrar(naAuditoria(u, 'mister_autorizacao_nao_era', { autorizacao: uso.tipo, oQue: uso.oQue, porque: c.porque, parou: r.caiu }, uso.autorizacaoId, uso.unidadeId));
    const { pausou, naoPausou } = c.pausar === true && uso.tipo === 'religar' ? await this.pausarDeNovo(u, uso) : { pausou: [], naoPausou: [] };
    const partes = [
      'Guardado.',
      ...(pausou.length ? ['O produto está pausado de novo.'] : []),
      ...(naoPausou.length ? ['Não consegui pausar em todos os aplicativos. Confira em Delivery › Gestão do catálogo.'] : []),
      ...(uso.tipo === 'boleto' ? ['A conta continua na lista: para tirar, use "Desfazer" na conversa do boleto.'] : []),
      ...(uso.tipo === 'de_fora' ? [`A corrida continua: para cancelar, use ${ONDE_FICAM_AS_CORRIDAS}.`] : []),
      ...(r.caiu ? ['Era o segundo em 30 dias: esta autorização parou, e só volta com o PIN.'] : []),
    ];
    return { parou: r.caiu, pausou, naoPausou, texto: partes.join(' ') };
  }

  /** O que ele fez, à vista desta pessoa. Só lê. */
  async oUso(u: Quem, usoId: string): Promise<UsoAVista> {
    return usoAVista(this.db, await this.escopo(u), usoId);
  }

  /** Pelo mesmo serviço da Gestão do catálogo, um aplicativo por vez. */
  private async pausarDeNovo(u: Quem, uso: { dados: any; unidadeId: string }): Promise<{ pausou: string[]; naoPausou: string[] }> {
    const pausou: string[] = [];
    const naoPausou: string[] = [];
    for (const canal of (uso.dados?.aplicativos ?? []) as string[]) {
      try {
        await this.produtos.pausaDoCanal(u.tenantId, String(uso.dados.produtoId), canal, true, { id: u.colaboradorId, perfil: u.categoria }, uso.unidadeId);
        pausou.push(canal);
      } catch (err) {
        this.logger.warn(`o produto não foi pausado de novo em ${canal}: ${semOsDados(err)}`);
        naoPausou.push(canal);
      }
    }
    return { pausou, naoPausou };
  }

  /**
   * A próxima vez que ele avisou antes: desta, a pessoa dispensa. A autorização continua valendo para a seguinte. `so`: o fato que a mensagem
   * mostrou, e mais nenhum; na tela, a próxima vez é a da autorização inteira.
   */
  async naoDestaVez(u: Quem, id: string, dto: unknown, agora = new Date(), so: string | null = null): Promise<{ texto: string }> {
    const e = await this.presidente(u);
    lerCorpo(dto, []);
    const r = await naVezDasAutorizacoes(this.db, e.tenantId, async (tx) => {
      const a = await this.aVista(tx, e, id, agora, true);
      if (!CATALOGO[a.tipo].avisaAntes) throw recusa('Esta não avisa antes: não há uma próxima vez marcada.', 'SEM_PROXIMA');
      if (!estaViva(a.situacao)) throw MUDOU();
      const lojas = lojasDela(a);
      const hoje = hojeNa(lojas[0], agora);
      const dispensados: string[] = [];
      const jaFoi = () => conflito('Ele já pediu o plano. Dá para jogar fora o rascunho no Liame.', 'JA_FOI');
      const comoFicou = async (fato: string): Promise<string | null> =>
        linhas(await tx.execute(sql`select situacao from mister_autorizacao_uso where tenant_id = ${e.tenantId}::uuid and tipo = ${a.tipo} and fato = ${fato}`))[0]?.situacao ?? null;
      const planos = (await planosPorPedir(tx, e.tenantId, lojas, agora)).filter((x) => !so || x.chave === so);
      // O plano que a mensagem mostrou saiu da lista: ou ele já pediu, ou a pessoa já tinha dispensado.
      const antes = so && !planos.length ? await comoFicou(so) : null;
      if (antes && antes !== 'nao_desta_vez') throw jaFoi();
      let havia = !!antes;
      for (const f of planos) {
        const [novo] = linhas(
          await tx.execute(sql`
            insert into mister_autorizacao_uso (tenant_id, autorizacao_id, raiz_id, tipo, unidade_id, fato, fato_em, dia, o_que, dados, situacao, fechado_em)
            values (${e.tenantId}::uuid, ${a.id}::uuid, ${a.raizId}::uuid, ${a.tipo}, ${f.unidadeId}::uuid, ${f.chave}, ${f.em}::timestamptz, ${hoje}::date, ${f.oQue}, ${JSON.stringify(f.dados)}::jsonb,
                    'nao_desta_vez', clock_timestamp())
            on conflict (tenant_id, tipo, fato) do nothing returning unidade_id::text as loja`),
        );
        havia = true;
        if (novo) dispensados.push(novo.loja);
        else if ((await comoFicou(f.chave)) !== 'nao_desta_vez') throw jaFoi();
      }
      if (!havia) throw conflito('Não há um próximo plano para pedir agora.', 'SEM_PROXIMA');
      return { a, dispensados };
    });
    if (r.dispensados.length) await this.auditoria.registrar(naAuditoria(u, 'mister_autorizacao_nao_desta_vez', { autorizacao: r.a.tipo, lojas: r.dispensados }, r.a.id));
    return { texto: 'Certo. Desta vez ele não pede.' };
  }

  // ─── o pedido do gerente e a resposta do presidente ────────────────────────

  /** O gerente pede uma para a loja dele. Pedir de novo troca o motivo do que já esperava. */
  async pedir(u: Quem, dto: unknown, agora = new Date()): Promise<{ texto: string }> {
    const e = await this.escopo(u);
    const c = lerCorpo(dto, ['tipo', 'loja', 'porque']);
    if (e.nivel === 'presidente') throw recusa('Você mesmo assina: toque em "Dar uma autorização".', 'PRESIDENTE_ASSINA');
    if (!ehTipo(c.tipo) || CATALOGO[c.tipo].soPresidente) throw recusa('Escolha o que você quer que ele faça sozinho.', 'TIPO_INVALIDO');
    const tipo = c.tipo;
    const porque = lerTexto(c.porque, 300, 'MOTIVO_LONGO');
    if (c.loja === undefined && e.lojas.length !== 1) throw recusa('Escolha a loja.', 'ESCOLHA_A_LOJA');
    const loja = c.loja === undefined ? e.lojas[0] : e.lojas.find((l) => l.id === c.loja);
    if (!loja) throw recusa('Loja desconhecida.', 'LOJA_DESCONHECIDA');
    await naVezDasAutorizacoes(this.db, e.tenantId, async (tx) => {
      const vivas = (await lerAutorizacoes(tx, e.tenantId, await lojasDaEmpresa(tx, e.tenantId), agora, { tipo, semFim: true })).filter((a) => estaViva(a.situacao));
      if (vivas.some((a) => lojasDela(a).some((l) => l.id === loja.id))) throw conflito(`"${CATALOGO[tipo].nome}" já vale ${ondeVale([loja])}.`, 'JA_VALE');
      await tx.execute(sql`
        insert into mister_autorizacao_oferta (tenant_id, tipo, unidade_id, de, pedida_por, porque)
        values (${e.tenantId}::uuid, ${tipo}, ${loja.id}::uuid, 'gerente', ${u.colaboradorId}::uuid, ${porque})
        on conflict (tenant_id, tipo, de, unidade_id) where situacao = 'aberta'
        do update set porque = excluded.porque, pedida_por = excluded.pedida_por, updated_at = clock_timestamp()`);
    });
    await this.auditoria.registrar(naAuditoria(u, 'mister_autorizacao_pedida', { autorizacao: tipo, ...(porque ? { porque } : {}) }, null, loja.id));
    return { texto: 'Pedido. Enquanto ele não assina, eu continuo perguntando a você.' };
  }

  /** "Agora não", ao que o Mister ofereceu ou ao que o gerente pediu. `quando`: depois do prazo do ajuste, ou nunca mais. */
  async agoraNao(u: Quem, dto: unknown, agora = new Date()): Promise<{ texto: string }> {
    const e = await this.presidente(u);
    const c = lerCorpo(dto, ['de', 'tipo', 'loja', 'quando']);
    if (!ehTipo(c.tipo)) throw recusa('Pedido inválido.', 'TIPO_INVALIDO');
    if (c.de !== 'mister' && c.de !== 'gerente') throw recusa('Pedido inválido.', 'PEDIDO_INVALIDO');
    if (c.quando !== 'depois' && c.quando !== 'nunca') throw recusa('Diga quando ele pode oferecer de novo.', 'FALTA_QUANDO');
    const { tipo, de } = c;
    // A frase do boleto é uma só para a empresa: a oferta dela não tem loja.
    const daEmpresa = tipo === 'boleto' && de === 'mister';
    if (daEmpresa && c.loja !== undefined) throw recusa('Pedido inválido.', 'PEDIDO_INVALIDO');
    const loja = daEmpresa ? null : e.lojas.find((l) => l.id === c.loja);
    if (loja === undefined) throw recusa('Loja desconhecida.', 'LOJA_DESCONHECIDA');
    const { nunca, antes } = await naVezDasAutorizacoes(this.db, e.tenantId, async (tx) => {
      const { agoraNao } = await lerAjustes(tx, e.tenantId);
      const sem = c.quando === 'nunca' || agoraNao === 0;
      const todas = await lojasDaEmpresa(tx, e.tenantId);
      const relogio = todas.find((l) => l.id === loja?.id) ?? todas[0] ?? { fuso: null };
      const volta = sem ? null : somarDias(hojeNa(relogio, agora), agoraNao);
      const resposta = sql`situacao = ${sem ? 'nunca' : 'agora_nao'}, volta_em = ${volta}::date, respondida_em = clock_timestamp(), respondida_por = ${u.colaboradorId}::uuid, updated_at = clock_timestamp()`;
      const respondida = linhas(
        await tx.execute(sql`
          update mister_autorizacao_oferta set ${resposta}
           where tenant_id = ${e.tenantId}::uuid and tipo = ${tipo} and unidade_id is not distinct from ${loja?.id ?? null}::uuid and de = ${de} and situacao = 'aberta' returning id`),
      );
      // A oferta do Mister nasce da conta, e só vira linha com a resposta.
      if (!respondida.length && de === 'mister')
        await tx.execute(sql`
          insert into mister_autorizacao_oferta (tenant_id, tipo, unidade_id, de, situacao, volta_em, respondida_em, respondida_por)
          values (${e.tenantId}::uuid, ${tipo}, ${loja?.id ?? null}::uuid, 'mister', ${sem ? 'nunca' : 'agora_nao'}, ${volta}::date, clock_timestamp(), ${u.colaboradorId}::uuid)`);
      return { nunca: sem, antes: daEmpresa ? await comoAntes(tx, e.tenantId, relogio, agora) : null };
    });
    await this.auditoria.registrar(naAuditoria(u, 'mister_autorizacao_agora_nao', { autorizacao: tipo, de, nunca }, null, loja?.id ?? null));
    if (antes?.vale) return { texto: `Guardado. Até ${diaBr(antes.ate)}, o boleto continua como está. Depois, ele pergunta antes de anotar.` };
    return { texto: de === 'gerente' ? 'Guardado. Ele continua perguntando ao gerente.' : 'Guardado. Continuo perguntando.' };
  }

  // ─── os ajustes ────────────────────────────────────────────────────────────

  async ajustes(u: Quem): Promise<{ valores: AjustesDasAutorizacoes; deFabrica: AjustesDasAutorizacoes; podeMudar: boolean }> {
    const e = await this.escopo(u);
    return { valores: await lerAjustes(this.db, e.tenantId), deFabrica: { ...DE_FABRICA }, podeMudar: e.nivel === 'presidente' };
  }

  /** Só o que veio muda: dois presidentes com a tela aberta não desfazem um o do outro. */
  async salvarAjustes(u: Quem, dto: unknown): Promise<{ valores: AjustesDasAutorizacoes; deFabrica: AjustesDasAutorizacoes; podeMudar: boolean }> {
    const e = await this.presidente(u);
    const pedidos = lerPedidoDeAjustes(lerCorpo(dto, CAMPOS_DOS_AJUSTES));
    const { valores, de, para } = await naVezDasAutorizacoes(this.db, e.tenantId, async (tx) => {
      const antes = await lerAjustes(tx, e.tenantId);
      const mudou = (Object.keys(pedidos) as (keyof AjustesDasAutorizacoes)[]).filter((k) => antes[k] !== pedidos[k]);
      if (!mudou.length) return { valores: antes, de: {}, para: {} };
      const valores = { ...antes, ...pedidos } as AjustesDasAutorizacoes;
      await gravarAjustes(tx, e.tenantId, u.colaboradorId, valores);
      return { valores, de: Object.fromEntries(mudou.map((k) => [k, antes[k]])), para: Object.fromEntries(mudou.map((k) => [k, pedidos[k]])) };
    });
    if (Object.keys(para).length) await this.auditoria.registrar(naAuditoria(u, 'mister_autorizacao_ajustes', { de, para }));
    return { valores, deFabrica: { ...DE_FABRICA }, podeMudar: true };
  }
}

// ─── o que o banco grava ─────────────────────────────────────────────────────

/** As lojas em que alguém parou uma que vale em mais: nas outras ela segue. */
async function tirarAsLojas(tx: Executor, a: Autorizacao, lojas: readonly Loja[], quem: string, motivo: string | null): Promise<void> {
  await tx.execute(sql`
    insert into mister_autorizacao_fora (autorizacao_id, unidade_id, tenant_id, saiu_por, motivo)
    select a.id, x.loja, a.tenant_id, ${quem}::uuid, ${motivo} from mister_autorizacao a cross join unnest(${listaPg(lojas.map((l) => l.id))}::uuid[]) as x(loja) where a.id = ${a.id}::uuid
    on conflict (autorizacao_id, unidade_id) do nothing`);
  await tx.execute(sql`update mister_autorizacao set versao = versao + 1, updated_at = clock_timestamp() where id = ${a.id}::uuid`);
}

/** Um uso à vista desta pessoa. O de outra empresa, o de outra loja e o que não existe respondem igual. */
export interface UsoAVista {
  id: string;
  autorizacaoId: string;
  raizId: string;
  unidadeId: string;
  tipo: Tipo;
  oQue: string;
  dados: any;
  situacao: string;
  naoEra: string | null;
  naoEraEm: string | Date | null;
}
async function usoAVista(ex: Executor, e: EscopoDoMister, usoId: string, travar = false): Promise<UsoAVista> {
  if (typeof usoId !== 'string' || !UUID.test(usoId)) throw naoEncontrada();
  const [uso] = linhas(
    await ex.execute(sql`
      select u.id::text as id, u.autorizacao_id::text as "autorizacaoId", u.raiz_id::text as "raizId", u.unidade_id::text as "unidadeId", u.tipo, u.o_que as "oQue", u.dados, u.situacao, u.nao_era as "naoEra", u.nao_era_em as "naoEraEm"
        from mister_autorizacao_uso u where u.id = ${usoId}::uuid and u.tenant_id = ${e.tenantId}::uuid ${travar ? sql`for update` : sql``}`),
  );
  if (!uso || !ehTipo(uso.tipo) || !e.lojas.some((l) => l.id === uso.unidadeId) || (CATALOGO[uso.tipo as Tipo].soPresidente && e.nivel !== 'presidente')) throw naoEncontrada();
  return uso as UsoAVista;
}

// ─── o que a porta aceita ────────────────────────────────────────────────────

/** Esta pessoa vê esta autorização? A da empresa inteira é só do presidente; a de uma loja, de quem é daquela loja. */
export const ve = (e: Pick<EscopoDoMister, 'nivel' | 'lojas'>, a: Pick<Autorizacao, 'tipo' | 'lojas'>): boolean =>
  (e.nivel === 'presidente' || !CATALOGO[a.tipo].soPresidente) && a.lojas.some((l) => e.lojas.some((x) => x.id === l.id));

const TENTATIVA_DIFERENTE = () => conflito('Esta tentativa já foi usada em outra frase. Abra de novo e assine.', 'TENTATIVA_DIFERENTE');
const fraseMudou = (m: Montada) =>
  conflito('A frase mudou enquanto você lia. Confira a nova antes de assinar.', 'FRASE_MUDOU', { frase: m.frase, fica: m.fica, marca: m.marca, ate: m.ate, acaba: quandoAcabaDito(m.ate, m.de) });
const feita = (id: string, ate: string): Assinada => ({ id, ate, texto: `Valendo até ${diaBr(ate)}.` });

/** A pergunta da tela vem no endereço: os números chegam em texto e as lojas, separadas por vírgula. */
function daConsulta(q: Record<string, unknown>): Record<string, unknown> {
  const numero = (v: unknown) => (typeof v === 'string' && /^\d{1,4}$/.test(v) ? Number(v) : v === undefined || v === '' ? undefined : NaN);
  const texto = (v: unknown) => (v === undefined || v === '' ? undefined : v);
  return {
    acao: texto(q.acao), tipo: texto(q.tipo), lojas: typeof q.lojas === 'string' && q.lojas ? q.lojas.split(',') : undefined, autorizacaoId: texto(q.autorizacaoId), versao: numero(q.versao),
    limite: numero(q.limite), valor: centavos(q.valor), dias: numero(q.dias),
  };
}
const centavos = (v: unknown) => (typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : v === undefined || v === '' ? undefined : NaN);
function lerPedido(c: Record<string, any>): Pedido {
  const acao = c.acao as AcaoDaAssinatura;
  if (!ACOES_DA_ASSINATURA.includes(acao)) throw recusa('Pedido inválido.', 'PEDIDO_INVALIDO');
  const inteiro = (v: unknown, code: string): number | null => {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || !Number.isInteger(v)) throw recusa('Escolha um dos valores da tela.', code);
    return v;
  };
  const base = { acao, limite: inteiro(c.limite, 'LIMITE_INVALIDO'), valor: inteiro(c.valor, 'VALOR_INVALIDO'), dias: inteiro(c.dias, 'DIAS_INVALIDOS') };
  if (acao !== 'nova') {
    if (c.tipo !== undefined || c.lojas !== undefined) throw recusa('O que ele faz e onde vale são os da autorização de antes.', 'PEDIDO_INVALIDO');
    if (typeof c.autorizacaoId !== 'string' || !UUID.test(c.autorizacaoId)) throw naoEncontrada();
    return { ...base, tipo: null, lojas: null, autorizacaoId: c.autorizacaoId, versao: lerVersao(c.versao) };
  }
  if (c.autorizacaoId !== undefined || c.versao !== undefined) throw recusa('Pedido inválido.', 'PEDIDO_INVALIDO');
  if (!ehTipo(c.tipo) || !tiposDaInstalacao().includes(c.tipo)) throw recusa('Isto não se autoriza.', 'TIPO_INVALIDO');
  if (!Array.isArray(c.lojas) || !c.lojas.length || c.lojas.length > 500 || c.lojas.some((l) => typeof l !== 'string' || !UUID.test(l))) throw recusa('Escolha onde ela vale.', 'ESCOLHA_A_LOJA');
  if (base.limite === null) throw recusa(CATALOGO[c.tipo].limiteEmReais ? 'Escolha até quanto por dia.' : 'Escolha até quantas vezes.', 'LIMITE_INVALIDO');
  if (base.dias === null) throw recusa('Escolha por quantos dias.', 'DIAS_INVALIDOS');
  return { ...base, tipo: c.tipo, lojas: [...new Set(c.lojas as string[])], autorizacaoId: null, versao: null };
}

/** Uma loja, ou todas as que a pessoa vê: "nas duas lojas" não pode deixar dúvida de quais são. */
function escolhidas(ids: readonly string[], todas: readonly Loja[], minhas: readonly Loja[]): Loja[] {
  const lojas = minhas.filter((l) => ids.includes(l.id));
  if (lojas.length !== ids.length) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
  if (lojas.length > 1 && lojas.length !== todas.length) throw recusa('Escolha uma loja, ou todas.', 'UMA_OU_TODAS');
  return lojas;
}
/** As da frase de antes, menos aquelas em que alguém a parou. Parada em todas, vale de novo onde valia. */
function daAntiga(a: Autorizacao, minhas: readonly Loja[]): Loja[] {
  const lojas = lojasDela(a).length ? lojasDela(a) : a.lojas;
  if (!lojas.length || lojas.some((l) => !minhas.some((m) => m.id === l.id))) throw naoEncontrada();
  return lojas;
}
function conferirAntiga(a: Autorizacao, p: Pedido): void {
  if (a.versao !== p.versao || !a.ultima || (a.fim && DEU_LUGAR.includes(a.fim))) throw MUDOU();
  if (estaViva(a.situacao) === (p.acao === 'voltar')) throw MUDOU();
}

