import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { cadastroDaPessoa } from '../../../common/cadastro-da-pessoa';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { ClubeSurpresaService } from '../../clube/clube-surpresa.service';
import { telefoneParaWhatsapp } from '../../compras/pedido-texto';
import { repetiuChave } from '../../contas-a-pagar/contas.comum';
import { WhatsappCloudService } from '../../whatsapp/whatsapp-cloud.service';
import { WhatsappProvedorService } from '../../whatsapp/whatsapp-provedor.service';
import { AvaliacaoPinService, exigirPeloMister, jaConferido } from '../avaliacao-pin.service';
import { conflito, diaDe, ehPresidente, exigirDisponivel, exigirQuePublique, instante, linhas, naTrilha, oErro, pedidoUsado, proibido, quemFaz, recusar, type Executor } from '../avaliacoes.comum';
import { marcaDoBrinde, type Brinde, type OsBrindes } from './brindes';
import { lerAjuste, noLimiteDoClube } from './limite';
import { cabeNoLimite, cupomDaPessoa, cupomDoDireito, desfazerDesculpa, gravarDesculpa, subirAVersao, travarAPessoa, type NovaDesculpa } from './livro-da-desculpa';
import { MODELO_DA_DESCULPA, type Problema } from './problemas.leitura';
import { gravarNoProblema, nomeOuPedido, podeMandarADesculpa, podeMandarAPaga, ProblemasService } from './problemas.service';
import type { Limites, NaoCabe } from './problemas.regras';
import { fraseDoCupom, fraseDoPremio, oQueReconhece, pedidoDaFoto, porQueNaoCabe, porQueNaoServe, porQueNaoVai, primeiroNome } from './problemas.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface ParaMandar {
  /** O id do toque: repetido pela rede, devolve o que o primeiro fez. */
  pedido: string;
  versao: number;
  /** Vazio na mensagem paga: o texto dela é o do modelo aprovado pela Meta. */
  texto: string;
  /** `premio:<id>`, `cupom:<id do produto>` ou vazio: sai só a desculpa. */
  brinde: string;
  marca: string;
  /** A pessoa viu o preço e tocou em "Mandar por R$ …". */
  paga: boolean;
  /** Só com brinde. */
  pin?: string;
}
export interface NovoLimite extends Limites {
  versao: number;
  pin: string;
}

/** O que o WhatsApp respondeu. `incerta`: o pedido saiu daqui e a resposta não voltou. */
type Envio = { foi: 'mandada'; wamid: string | null } | { foi: 'incerta' | 'falhou'; falha: string };
const NAO_CONFIRMOU = 'O WhatsApp não confirmou o envio.';
const NAO_SAIU = 'O WhatsApp não aceitou a mensagem.';

/** O modelo que ainda não pode sair, dito para quem lê a tela. */
const doModelo = (situacao: string | null): string =>
  situacao === 'pendente' ? 'A Meta ainda está olhando o texto da mensagem paga.' : situacao === 'rejeitado' ? 'A Meta recusou o texto da mensagem paga.' : situacao === 'pausado' ? 'A Meta pausou o texto da mensagem paga.' : 'O texto da mensagem paga ainda não foi liberado pela Meta.';

/**
 * MANDAR A DESCULPA (RC3; mig 662). A ordem é sempre esta: quem pode, a repetição do mesmo toque, a versão que a pessoa leu, o que impede, o
 * texto, o brinde e o PIN; depois uma transação só, com a pessoa e o limite travados, que gasta o limite, cria o cupom e grava a desculpa;
 * e só então a mensagem, fora dela. A que o WhatsApp recusou devolve o brinde e o limite. A que ficou sem resposta conta como mandada até
 * alguém dizer que não chegou: mandar de novo daria dois brindes.
 */
@Injectable()
export class DesculpaService {
  private readonly log = new Logger('AvaliacoesComResposta');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly problemas: ProblemasService,
    private readonly pin: AvaliacaoPinService,
    private readonly surpresa: ClubeSurpresaService,
    private readonly whatsapp: WhatsappProvedorService,
    private readonly cloud: WhatsappCloudService,
  ) {}

  async mandar(u: AuthUser, unidade: string | null, id: string, d: ParaMandar) {
    return this.mandarCom(u, unidade, id, d, () => this.pin.conferir(u, 'desculpa', d.pin ?? ''));
  }

  /** A desculpa com brinde que a pessoa autorizou na página do Mister, com o PIN conferido lá. O limite, a versão e o brinde se conferem igual. */
  async mandarAutorizada(u: AuthUser, unidade: string | null, id: string, d: Omit<ParaMandar, 'pin'>) {
    exigirPeloMister(u);
    return this.mandarCom(u, unidade, id, d, jaConferido);
  }

  private async mandarCom(u: AuthUser, unidade: string | null, id: string, d: ParaMandar, conferirOPin: () => Promise<void>) {
    exigirDisponivel();
    exigirQuePublique(u);
    const agora = Date.now();
    const texto = d.texto.trim();
    const p = await this.problemas.um(u, unidade, id, agora);
    if (await this.jaFoi(u.tenantId, id, { ...d, texto })) return this.problemas.detalhe(u, unidade, id);
    if (p.versao !== d.versao) throw await this.problemas.mudou(u, unidade, id);
    const impede = async (msg: string, code: string) => conflito(msg, code, { problema: await this.problemas.detalhe(u, unidade, id) });
    if (p.desculpa) throw await impede('A desculpa desta pessoa já foi mandada.', 'JA_MANDADA');
    if (p.sit === 'conferir') throw await impede('Falta a loja conferir antes.', 'FALTA_CONFERIR');
    if (p.sit !== 'mandar' && p.sit !== 'fechada') throw await impede(p.porQueNao ? porQueNaoVai(p.porQueNao) : 'Não dá para mandar agora.', 'NAO_VAI');
    if (p.sit === 'fechada' && !d.paga) throw await impede('A conversa fechou. Agora a mensagem é paga.', 'CONVERSA_FECHOU');
    if (p.sit === 'mandar' && d.paga) throw await impede('A pessoa voltou a falar com a loja. Agora a mensagem é de graça.', 'CONVERSA_ABRIU');
    const ajuste = await lerAjuste(this.db, u.tenantId);
    if (!(d.paga ? podeMandarAPaga(u, ajuste) : podeMandarADesculpa(u, ajuste))) throw proibido('Nesta loja, quem manda esta mensagem é o presidente. Peça a ele por aqui.', 'SO_PRESIDENTE');
    const numero = telefoneParaWhatsapp(p.telefone);
    if (!numero) throw await impede('O telefone do pedido não é um número de WhatsApp.', 'SEM_WHATSAPP');
    if (d.paga) await this.exigirModelo(u.tenantId);
    this.conferirTexto(d, texto);

    const vai = d.brinde ? await this.oBrinde(u, p, d, agora) : null;
    if (vai) await conferirOPin();
    else if (d.pin !== undefined) recusar('pin: só quando um brinde vai junto.', 'VALIDATION_ERROR');

    const custo = d.paga ? Math.round((await this.problemas.precoDaPaga(u.tenantId)) * 10) : 0;
    let feita: { id: string; mensagem: string };
    try {
      feita = await repetirNoImpasse(() => this.db.transaction((tx) => this.reservar(tx, u, p, { ...d, texto, custo }, vai, agora)));
    } catch (e) {
      // Dois toques ao mesmo tempo: quem perdeu a vez recebe o que o primeiro fez.
      if (repetiuChave(e, 'uq_avaliacao_desculpa_tentativa') || (e instanceof HttpException && this.codigo(e) === 'PROBLEMA_MUDOU')) {
        if (await this.jaFoi(u.tenantId, id, { ...d, texto })) return this.problemas.detalhe(u, unidade, id);
        throw await this.problemas.mudou(u, unidade, id);
      }
      if (repetiuChave(e, 'uq_avaliacao_desculpa_pedido') || repetiuChave(e, 'uq_avaliacao_desculpa_caso')) throw await impede('A desculpa desta pessoa já foi mandada.', 'JA_MANDADA');
      throw e;
    }

    const r = await this.enviar(() =>
      d.paga
        ? this.cloud.enviarTemplate(u.tenantId, numero, MODELO_DA_DESCULPA, 'pt_BR', [primeiroNome(p.nome) || 'cliente', p.pedido ?? 'de ' + p.dia.slice(8, 10) + '/' + p.dia.slice(5, 7), oQueReconhece(this.problemas.houve(p))])
        : this.whatsapp.enviar(u.tenantId, numero, feita.mensagem, quemFaz(u).id),
    );
    const situacao = await this.fechar(u.tenantId, id, feita.id, r);
    await naTrilha(
      this.auditoria, u, situacao === 'falhou' ? 'desculpa_nao_saiu' : 'desculpa_mandada',
      { motivo: p.motivo, junto: vai ? vai.brinde.tipo : 'nada', valor_centavos: vai?.brinde.valor ?? 0, via: d.paga ? 'modelo' : 'conversa', confirmada: situacao === 'mandada' },
      { unidadeId: p.lojaId, tipo: 'pedido_externo', id: p.id },
    );
    return this.problemas.detalhe(u, unidade, id);
  }

  /** A que ficou sem confirmação: a pessoa olhou a conversa e disse se chegou. */
  async chegou(u: AuthUser, unidade: string | null, id: string, d: { versao: number; chegou: boolean }) {
    exigirDisponivel();
    exigirQuePublique(u);
    const p = await this.problemas.um(u, unidade, id, Date.now());
    if (p.versao !== d.versao) throw await this.problemas.mudou(u, unidade, id);
    const incerta = p.desculpa?.situacao === 'incerta' ? p.desculpa : null;
    if (!incerta) throw conflito('Esta mensagem não está esperando a sua resposta.', 'NAO_SE_APLICA', { problema: await this.problemas.detalhe(u, unidade, id) });
    await this.fechar(u.tenantId, id, incerta.id, d.chegou ? { foi: 'mandada', wamid: null } : { foi: 'falhou', falha: 'A loja olhou a conversa: não chegou.' });
    await naTrilha(this.auditoria, u, 'desculpa_conferida', { chegou: d.chegou }, { unidadeId: p.lojaId, tipo: 'pedido_externo', id: p.id });
    return this.problemas.detalhe(u, unidade, id);
  }

  /** "Pedir uma foto": uma vez só, com educação, e só com a conversa aberta. */
  async pedirFoto(u: AuthUser, unidade: string | null, id: string, d: { versao: number }) {
    exigirDisponivel();
    exigirQuePublique(u);
    const agora = Date.now();
    const p = await this.problemas.um(u, unidade, id, agora);
    if (p.fotoPedidaEm !== null && p.versao === d.versao + 1) return this.problemas.detalhe(u, unidade, id);
    if (p.versao !== d.versao) throw await this.problemas.mudou(u, unidade, id);
    const numero = telefoneParaWhatsapp(p.telefone);
    if (p.sit !== 'conferir' || p.fotoPedidaEm !== null) throw conflito('A foto não se aplica mais a esta pessoa.', 'NAO_SE_APLICA', { problema: await this.problemas.detalhe(u, unidade, id) });
    if (p.conversa.como !== 'aberta' || !numero) throw conflito('A conversa com esta pessoa está fechada. A foto só dá para pedir com ela aberta.', 'CONVERSA_FECHOU', { problema: await this.problemas.detalhe(u, unidade, id) });
    // A vez se toma antes de mandar: dois toques pedem uma foto só.
    const versao = await gravarNoProblema(this.db, u.tenantId, p, d.versao, sql`foto_pedida_em = ${instante(agora)}`);
    if (versao === null) throw await this.problemas.mudou(u, unidade, id);
    const r = await this.enviar(() => this.whatsapp.enviar(u.tenantId, numero, pedidoDaFoto(p.nome, p.pedido), quemFaz(u).id));
    if (r.foi === 'falhou') {
      await gravarNoProblema(this.db, u.tenantId, p, versao, sql`foto_pedida_em = null`);
      throw conflito('O WhatsApp não aceitou a mensagem. Tente de novo daqui a pouco.', 'NAO_SAIU', { problema: await this.problemas.detalhe(u, unidade, id) });
    }
    await naTrilha(this.auditoria, u, 'foto_pedida', { motivo: p.motivo }, { unidadeId: p.lojaId, tipo: 'pedido_externo', id: p.id });
    return this.problemas.detalhe(u, unidade, id);
  }

  /** Quanto a loja pode dar. Só o presidente, com o PIN; a loja nunca começa com um limite que ninguém escolheu. */
  async definirLimite(u: AuthUser, d: NovoLimite) {
    exigirDisponivel();
    if (!ehPresidente(u)) throw proibido('Quem define quanto a loja pode dar é o presidente.', 'SO_PRESIDENTE');
    const antes = await lerAjuste(this.db, u.tenantId);
    const igual = (l: Limites | null) => !!l && l.caso === d.caso && l.diasPorCliente === d.diasPorCliente && l.dia === d.dia && l.mes === d.mes;
    if (igual(antes.limites) && antes.versao === d.versao + 1) return { limites: antes.limites, versao: antes.versao };
    const mudou = async () => conflito('Os ajustes mudaram enquanto você escolhia. Veja como estão agora.', 'AJUSTE_MUDOU', { ajuste: await lerAjuste(this.db, u.tenantId) });
    if (antes.versao !== d.versao) throw await mudou();
    await this.pin.conferir(u, 'limite', d.pin);
    const quem = quemFaz(u);
    const agora = instante(Date.now());
    const [l] = linhas(await this.db.execute(sql`
      insert into avaliacao_ajuste as a (tenant_id, limite_caso_centavos, limite_cliente_dias, limite_dia_centavos, limite_mes_centavos, limite_em, limite_por, limite_por_nome, atualizado_em, atualizado_por)
      values (${u.tenantId}::uuid, ${d.caso}, ${d.diasPorCliente}, ${d.dia}, ${d.mes}, ${agora}, ${quem.id}::uuid, ${quem.nome}, ${agora}, ${quem.id}::uuid)
      on conflict (tenant_id) do update
         set limite_caso_centavos = excluded.limite_caso_centavos, limite_cliente_dias = excluded.limite_cliente_dias, limite_dia_centavos = excluded.limite_dia_centavos,
             limite_mes_centavos = excluded.limite_mes_centavos, limite_em = excluded.limite_em, limite_por = excluded.limite_por, limite_por_nome = excluded.limite_por_nome,
             atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por, versao = a.versao + 1
       where a.versao = ${d.versao}
      returning versao`));
    if (!l) throw await mudou();
    const { versao: _v, pin: _p, ...limites } = d;
    await naTrilha(this.auditoria, u, 'limite_definido', { antes: antes.limites, depois: limites }, { unidadeId: null, tipo: 'avaliacao_ajuste', id: u.tenantId });
    return { limites, versao: Number(l.versao) };
  }

  /** Pedir à Meta que libere o texto da mensagem paga. */
  async pedirModelo(u: AuthUser): Promise<{ modelo: string }> {
    exigirDisponivel();
    if (!ehPresidente(u)) throw proibido('Quem pede a liberação do texto é o presidente.', 'SO_PRESIDENTE');
    const modelo = await this.cloud.garantirModeloUtilidade(u.tenantId, MODELO_DA_DESCULPA);
    await naTrilha(this.auditoria, u, 'modelo_pedido', { modelo }, { unidadeId: null, tipo: 'whatsapp_template', id: u.tenantId });
    return { modelo };
  }

  // ─── as conferências ──────────────────────────────────────────────

  private conferirTexto(d: ParaMandar, texto: string): void {
    if (d.paga) {
      if (texto) recusar('texto: a mensagem paga sai com o texto que a Meta liberou.', 'VALIDATION_ERROR');
      if (d.brinde) recusar('Na mensagem paga vai só a desculpa.', 'SO_A_DESCULPA');
      return;
    }
    const nao = porQueNaoServe(texto);
    if (nao) recusar(nao.diz, 'TEXTO_RECUSADO', 400, { motivo: nao.motivo });
  }

  private async exigirModelo(tenantId: string): Promise<void> {
    const [m] = linhas(await this.db.execute(sql`select status from whatsapp_template where tenant_id = ${tenantId}::uuid and nome = ${MODELO_DA_DESCULPA} and idioma = 'pt_BR'`));
    if (m?.status !== 'aprovado') throw conflito(doModelo(m?.status ?? null), 'SEM_MODELO', { modelo: m?.status ?? null });
  }

  /** O brinde que a tela mostrou, com o preço e a validade de agora. A mesma conta que a tela fez. */
  private async oBrinde(u: AuthUser, p: Problema, d: ParaMandar, agora: number): Promise<{ brinde: Brinde; brindes: OsBrindes }> {
    if (p.conferencia?.o === 'saiu_certo') recusar('O pedido saiu completo: a resposta vai sem brinde.', 'SO_A_DESCULPA');
    const ctx = { ajuste: await lerAjuste(this.db, u.tenantId), brindes: new Map() };
    const { cabem, brindes, porQue } = await this.problemas.osQueCabem(u, ctx, p, agora);
    const brinde = cabem.find((b) => b.chave === d.brinde);
    if (!brinde && porQue) throw conflito(porQue, 'NAO_CABE');
    if (!brinde || marcaDoBrinde(brinde) !== d.marca) throw conflito('Este brinde mudou enquanto você lia. Escolha de novo.', 'BRINDE_MUDOU');
    return { brinde, brindes };
  }

  // ─── a transação ──────────────────────────────────────────────────

  private async reservar(tx: Executor, u: AuthUser, p: Problema, d: ParaMandar & { custo: number }, vai: { brinde: Brinde; brindes: OsBrindes } | null, agora: number): Promise<{ id: string; mensagem: string }> {
    const { tenantId } = u;
    const hoje = diaDe(agora, p.fuso);
    const chave = p.chave!;
    await travarAPessoa(tx, tenantId, chave);
    let junto: NovaDesculpa['brinde'] = null;
    let frase = '';
    let clienteId = p.clienteId;
    if (vai) {
      const { brinde: b, brindes } = vai;
      const { limites, nao, liberaEm } = await cabeNoLimite(tx, tenantId, { lojaId: p.lojaId, chave, hoje, fuso: p.fuso, valor: b.valor });
      if (nao) throw this.naoCabeu(u, nao, limites, liberaEm);
      if (b.premio && (await noLimiteDoClube(tx, tenantId, [chave], brindes.doClube, agora)).has(chave)) throw this.naoCabeu(u, 'cliente', limites, null);
      clienteId = clienteId ?? (await cadastroDaPessoa(tx, tenantId, { chave, nome: p.nome, telefone: p.telefone! }));
      if (b.premio) {
        const direito = await this.surpresa.criarDireito(tx, { tenantId, clienteId, chave, gatilho: 'reclamacao', ref: p.casoId ?? p.id, forma: brindes.forma, premio: b.premio });
        if (!direito) throw conflito('Este caso já ganhou um prêmio de desculpas em Atendimento.', 'JA_MANDADA');
        junto = { tipo: 'premio', premioId: b.id, produtoId: null, direitoId: direito.id, cupomId: await cupomDoDireito(tx, tenantId, direito.id), nome: b.nome, valor: b.valor, valeAte: direito.validoAte };
        frase = fraseDoPremio({ nome: b.nome, link: ClubeSurpresaService.linkDoDireito(direito.codigo), ate: direito.validoAte });
      } else {
        const cupom = await cupomDaPessoa(tx, tenantId, { clienteId, chave, nome: b.nome, valor: b.valor, dias: b.valeDias, hoje });
        junto = { tipo: 'cupom', premioId: null, produtoId: b.id, direitoId: null, cupomId: cupom.id, nome: b.nome, valor: b.valor, valeAte: cupom.valeAte };
        frase = fraseDoCupom({ nome: b.nome, valor: b.valor, codigo: cupom.codigo, ate: cupom.valeAte });
      }
    }
    if ((await gravarNoProblema(tx, tenantId, p, d.versao, sql`espera_em = null`)) === null) throw conflito('Isto mudou enquanto você lia.', 'PROBLEMA_MUDOU');
    const id = await gravarDesculpa(tx, {
      tenantId, lojaId: p.lojaId, pedidoId: p.id, casoId: p.casoId, clienteId, chave, tentativa: d.pedido, situacao: 'mandando', texto: d.texto || null, brinde: junto,
      via: d.paga ? 'modelo' : 'conversa', custoMilesimos: d.custo, dia: hoje, em: agora, quem: quemFaz(u),
    });
    return { id, mensagem: frase ? `${d.texto}\n\n${frase}` : d.texto };
  }

  private naoCabeu(u: AuthUser, n: NaoCabe, l: Limites | null, liberaEm: string | null) {
    return conflito(porQueNaoCabe(n, { l, valores: ehPresidente(u), liberaEm }), 'NAO_CABE', { motivo: n });
  }

  // ─── o envio ───────────────────────────────────────────────────────

  /** Só a recusa que o WhatsApp disse é recusa. O que se perdeu no caminho pode ter chegado. */
  private async enviar(mandar: () => Promise<any>): Promise<Envio> {
    try {
      const r = await mandar();
      return { foi: 'mandada', wamid: typeof r?.id === 'string' && r.id ? r.id : null };
    } catch (e) {
      const recusou = e instanceof HttpException && !/\((?:sem resposta|5\d\d)\)/.test(e.message);
      this.log.warn(`uma desculpa ${recusou ? 'não saiu' : 'ficou sem confirmação'}: ${oErro(e)}`);
      return recusou ? { foi: 'falhou', falha: NAO_SAIU } : { foi: 'incerta', falha: NAO_CONFIRMOU };
    }
  }

  private async fechar(tenantId: string, pedidoId: string, id: string, r: Envio): Promise<'mandada' | 'incerta' | 'falhou'> {
    return repetirNoImpasse(() => this.db.transaction(async (tx) => {
      const desfeita = r.foi === 'falhou' && (await desfazerDesculpa(tx, tenantId, id, r.falha));
      if (r.foi !== 'falhou')
        await tx.execute(sql`
          update avaliacao_desculpa set situacao = ${r.foi}, wamid = ${r.foi === 'mandada' ? r.wamid : null}, falha = ${r.foi === 'incerta' ? r.falha : null}
           where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and situacao in ('mandando', 'incerta')`);
      await subirAVersao(tx, tenantId, pedidoId);
      return desfeita ? 'falhou' : r.foi === 'incerta' ? 'incerta' : 'mandada';
    }));
  }

  /** Este toque já passou por aqui? O mesmo, com outro texto, outro brinde ou para outra pessoa, é engano de quem chamou. */
  private async jaFoi(tenantId: string, id: string, d: Pick<ParaMandar, 'pedido' | 'texto' | 'brinde'>): Promise<boolean> {
    const [l] = linhas(await this.db.execute(sql`
      select pedido_id::text as pedido, coalesce(texto, '') as texto, case compensacao when 'nada' then '' else compensacao || ':' || coalesce(premio_id, produto_id)::text end as brinde
        from avaliacao_desculpa where tenant_id = ${tenantId}::uuid and tentativa = ${d.pedido}::uuid`));
    if (!l) return false;
    if (l.pedido !== id || l.texto !== d.texto || l.brinde !== d.brinde) throw pedidoUsado();
    return true;
  }

  private codigo(e: HttpException): string | undefined {
    const r = e.getResponse();
    return typeof r === 'object' ? (r as { code?: string }).code : undefined;
  }
}
