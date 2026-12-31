import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso, somarDias } from '../../common/data';
import { semAcento } from '../../common/texto-que-promete-pressa';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { instanteNaLoja } from '../compras-prontas/compras-prontas.comum';
import { asLojasDe, conflito, diaDe, ehPresidente, exigirDisponivel, exigirPresidente, horaDe, instante, linhas, naoAchei, naTrilha, pedidoUsado, proibido, proximoNumero, quemFaz } from './campanhas.comum';
import { exigirQueALeiDeixe, mudouNoMeio, semTeto } from './mandar.service';
import { MontarPropostaService } from './montar-proposta.service';
import { falaDeBebida, oQueALeiNaoDeixa } from './o-que-a-lei-nao-deixa';
import { citaOPreco, ofertasQueMudaram, recusaDaOferta, trocarPreco } from './oferta-de-agora';
import type { Publico } from './proposta.leitura';
import { DO_REGEM, HORA_COMUM, nomeDoTexto, numaLinha, semanaDe, type ContaDoPedido } from './proposta.montagem';
import type { Proposta } from './propostas.leitura';
import { PropostasService } from './propostas.service';
import { lerAjustes, produtoTemAlcool } from './quem-recebe.service';
import { DIAS_DO_PUBLICO_LIVRE } from './segurar-campanha';

// O QUE SE DECIDE SOBRE UMA PROPOSTA, SEM MANDAR NADA: mudar o texto, usar o preço de agora, "Agora não", usar o texto no lugar do que a lei segurou e pedir uma campanha.
// Todo texto passa de novo pela regra da lei: quem segura é ela, e não quem escreveu. Mandar é de `mandar.service.ts`.

export type MotivoDoNao = 'nao_gostei' | 'hora' | 'por_fora';
/** Depois de "Não gostei", nada parecido por 30 dias; de quem já faz por fora, por duas semanas. */
const DIAS_SEM_PROPOR: Readonly<Record<Exclude<MotivoDoNao, 'hora'>, number>> = { nao_gostei: 30, por_fora: 14 };
/** Quantas campanhas escritas por gente podem esperar ao mesmo tempo. */
const ESPERANDO_NO_MAXIMO = 10;
const MINUTOS_PARA_SAIR = 30;
/** Depois desta hora, mensagem de loja incomoda. */
const TARDE_DEMAIS = '21:00';
const PUBLICO_LIVRE: Publico = { produtoIds: [], nome: 'Pediram', dias: DIAS_DO_PUBLICO_LIVRE };

@Injectable()
export class DecidirPropostaService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB, private readonly propostas: PropostasService, private readonly montar: MontarPropostaService, private readonly auditoria: AuditoriaService) {}

  /** O texto passa? A tela pergunta enquanto a pessoa escreve. */
  conferir(texto: string) {
    exigirDisponivel();
    const achados = oQueALeiNaoDeixa(numaLinha(texto), { saiEm: dataNoFuso(new Date()) });
    return { segura: achados.find((a) => a.nivel === 'segura') ?? null, avisos: achados.filter((a) => a.nivel === 'avisa') };
  }

  /** O texto novo da que espera, ou o que se escreveu no lugar do segurado. A que não saiu volta a esperar, com a hora de novo. */
  async texto(u: AuthUser, unidade: string | null, id: string, o: { versao: number; texto: string }, agora = Date.now()) {
    exigirPresidente(u, 'Quem muda o texto e manda a campanha é o presidente.');
    const p = await this.naMao(u, unidade, id, o.versao, ['esperando', 'segurada', 'nao_saiu'], agora);
    return this.comTexto(u, p, numaLinha(o.texto), 'mudou_o_texto', agora);
  }

  /** O mesmo texto, com o preço que o cardápio cobra agora. `para` é o preço que a tela mostrou: o toque nunca põe outro na mensagem. */
  async preco(u: AuthUser, unidade: string | null, id: string, o: { versao: number; para: number }, agora = Date.now()) {
    exigirPresidente(u, 'Quem muda o texto e manda a campanha é o presidente.');
    const p = await this.naMao(u, unidade, id, o.versao, ['esperando', 'nao_saiu'], agora);
    const mudou = (await ofertasQueMudaram(this.db, u.tenantId, [p.id])).get(p.id);
    if (!mudou) throw mudouNoMeio();
    if (mudou.tipo !== 'preco' || mudou.para !== o.para) throw recusaDaOferta(mudou);
    return this.comTexto(u, p, trocarPreco(p.mensagem, mudou.de, mudou.para), 'usou_o_preco_novo', agora, mudou.para);
  }

  /** "Usar esta": o texto que a regra propôs entra no lugar. Vira uma proposta; nada sai agora. */
  async usar(u: AuthUser, unidade: string | null, id: string, versao: number, agora = Date.now()) {
    exigirPresidente(u, 'Quem usa o texto no lugar é o presidente.');
    const p = await this.naMao(u, unidade, id, versao, ['segurada'], agora);
    // "Todo pedido ganha" só é verdade com o prêmio surpresa ligado para o pedido entregue.
    if (p.lei!.regra === 'sorteio' && !(await this.todoPedidoGanha(u.tenantId)))
      throw conflito('Este texto promete um prêmio em todo pedido. Ligue antes o prêmio surpresa em Delivery › Marketing › Clube, ou escreva outro.', 'CLUBE_DESLIGADO');
    return this.comTexto(u, p, numaLinha(p.lei!.troca), 'usou_o_texto', agora);
  }

  async agoraNao(u: AuthUser, unidade: string | null, id: string, o: { versao: number; motivo: MotivoDoNao }, agora = Date.now()) {
    exigirPresidente(u, 'Quem decide sobre a proposta é o presidente.');
    const p = await this.naMao(u, unidade, id, o.versao, ['esperando', 'nao_saiu'], agora);
    const hoje = dataNoFuso(new Date(agora));
    // A hora não é boa: volta na semana que vem.
    const volta = o.motivo === 'hora' ? somarDias(hoje, 7 - ((semanaDe(hoje) + 6) % 7)) : somarDias(hoje, DIAS_SEM_PROPOR[o.motivo]);
    const quem = quemFaz(u);
    await this.gravar(u, p, sql`situacao = 'dispensada', porque_nao = ${o.motivo}, nao_antes_de = ${volta}::date, decidida_em = ${instante(agora)}, decidida_por = ${quem.id}::uuid, decidida_por_nome = ${quem.nome}`);
    await this.trilha(u, 'dispensada', p, { motivo: o.motivo, volta });
    return { guardado: true as const, volta };
  }

  /** O gerente pede ao presidente que mande esta. Pedir de novo não muda quem pediu primeiro. */
  async pedirEsta(u: AuthUser, unidade: string | null, id: string, agora = Date.now()) {
    exigirDisponivel();
    exigirQuePeca(u);
    const p = await this.propostas.achar(u, unidade, id, agora);
    if (p.situacao !== 'esperando' || p.saiEm <= agora) throw mudouNoMeio();
    const quem = quemFaz(u);
    const [minha] = linhas(await this.db.execute(sql`
      update campanha_proposta set pedida_em = ${instante(agora)}, pedida_por = ${quem.id}::uuid, pedida_por_nome = ${quem.nome}
       where id = ${p.id}::uuid and tenant_id = ${u.tenantId}::uuid and situacao = 'esperando' and pedida_em is null returning 1 as ok`));
    if (minha) await this.trilha(u, 'pedida', p, {});
    return { pedida: true as const, por: minha ? quem.nome : p.pedidaPor };
  }

  /**
   * Uma campanha que alguém escreveu: o Regem monta o público, a hora e o custo, e o presidente decide. O id do pedido é o da proposta: o toque
   * repetido da rede não cria a segunda.
   */
  async pedirNova(u: AuthUser, unidade: string | null, o: { pedido: string; texto: string; lojaId: string | null }, agora = Date.now()) {
    exigirDisponivel();
    exigirQuePeca(u);
    const lojas = await asLojasDe(this.db, u, unidade);
    if (o.lojaId && !lojas.some((l) => l.id === o.lojaId)) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    // Com uma loja só à vista é ela; o presidente com várias, sem escolher, fala para todas.
    const lojaId = o.lojaId ?? (lojas.length === 1 ? lojas[0].id : null);
    const texto = numaLinha(o.texto);
    const repetida = async (): Promise<{ id: string; numero: number } | null> => {
      const [ja] = linhas(await this.db.execute(sql`select numero::int as numero, mensagem, tenant_id::text as tenant, unidade_id::text as loja from campanha_proposta where id = ${o.pedido}::uuid`));
      if (!ja) return null;
      if (ja.tenant !== u.tenantId || ja.mensagem !== texto || (ja.loja ?? null) !== lojaId) throw pedidoUsado();
      return { id: o.pedido, numero: ja.numero };
    };
    const antes = await repetida();
    if (antes) return antes;
    if ((await lerAjustes(this.db, u.tenantId)).tetoCentavos === null) throw ehPresidente(u) ? semTeto() : conflito('O presidente ainda não escolheu o teto do mês. Sem ele, nenhuma campanha se monta.', 'SEM_TETO');
    const saiEm = horaBoa(agora, lojas.find((l) => l.id === lojaId)?.fuso ?? lojas[0].fuso);
    const produto = await this.produtoDoTexto(u.tenantId, texto, null);
    const alcool = await produtoTemAlcool(this.db, u.tenantId, produto);
    exigirQueALeiDeixe(texto, dataNoFuso(new Date(saiEm)), alcool);
    // Com o produto conhecido, a tela diz com quantos pedidos a mais ela se paga.
    const doPrato = produto ? await this.montar.contaDoProduto(u.tenantId, lojaId, { produtoId: produto, texto }, agora) : null;
    const quem = quemFaz(u);
    const numero = await this.db.transaction(async (tx) => {
      const proximo = await proximoNumero(tx, u.tenantId);
      const [{ n }] = linhas(await tx.execute(sql`select count(*)::int as n from campanha_proposta where tenant_id = ${u.tenantId}::uuid and situacao = 'esperando' and motivo in ('escrita', 'pedida')`));
      if (n >= ESPERANDO_NO_MAXIMO) throw conflito(`Já são ${n} campanhas esperando o presidente. Espere ele responder uma delas.`, 'MUITAS_ESPERANDO');
      const feita = linhas(await tx.execute(sql`
        insert into campanha_proposta (id, tenant_id, unidade_id, numero, motivo, nome, mensagem, sai_em, produto_id, variacao_id, publico, conta, so_maiores, criada_em, criada_por, criada_por_nome, pedida_em, pedida_por, pedida_por_nome)
        values (${o.pedido}::uuid, ${u.tenantId}::uuid, ${lojaId}::uuid, ${proximo}, ${ehPresidente(u) ? 'escrita' : 'pedida'}, ${nomeDoTexto(texto)}, ${texto}, ${instante(saiEm)}, ${produto}::uuid,
                ${doPrato?.variacaoId ?? null}::uuid, ${JSON.stringify(PUBLICO_LIVRE)}::jsonb, ${doPrato && JSON.stringify(doPrato.conta)}::jsonb, ${falaDeBebida(texto, alcool)}, ${instante(agora)}, ${quem.id}::uuid, ${quem.nome},
                ${ehPresidente(u) ? null : new Date(agora).toISOString()}::timestamptz, ${ehPresidente(u) ? null : quem.id}::uuid, ${ehPresidente(u) ? null : quem.nome})
        on conflict (id) do nothing returning 1 as ok`));
      return feita.length ? proximo : null;
    });
    if (numero === null) return (await repetida())!;
    await naTrilha(this.auditoria, u, 'escrita', { numero }, { unidadeId: lojaId, tipo: 'campanha_proposta', id: o.pedido });
    return { id: o.pedido, numero };
  }

  // ─── as peças ──────────────────────────────────────────────────────────

  private async naMao(u: AuthUser, unidade: string | null, id: string, versao: number, situacoes: readonly Proposta['situacao'][], agora: number): Promise<Proposta> {
    exigirDisponivel();
    const p = await this.propostas.achar(u, unidade, id, agora);
    if (!situacoes.includes(p.situacao) || p.versao !== versao) throw mudouNoMeio();
    return p;
  }

  private async comTexto(u: AuthUser, p: Proposta, texto: string, acao: string, agora: number, precoNovo: number | null = null) {
    const loja = p.lojaId ? linhas(await this.db.execute(sql`select timezone as fuso from unidade where id = ${p.lojaId}::uuid and tenant_id = ${u.tenantId}::uuid`))[0] : null;
    const fuso = loja?.fuso ?? null;
    const saiEm = servePara(p.saiEm, agora, fuso) ? p.saiEm : horaDeNovo(p, agora, fuso);
    const prato = await this.oPratoDoTexto(u.tenantId, p, texto, agora);
    if (precoNovo !== null && prato.conta?.preco !== precoNovo) prato.conta = soOPreco(precoNovo);
    const alcool = await produtoTemAlcool(this.db, u.tenantId, prato.produtoId);
    exigirQueALeiDeixe(texto, diaDe(saiEm, fuso), alcool);
    const soMaiores = falaDeBebida(texto, alcool);
    const nome = p.situacao === 'segurada' ? nomeDoTexto(texto) : p.nome;
    await this.gravar(u, p, sql`situacao = 'esperando', mensagem = ${texto}, nome = ${nome}, so_maiores = ${soMaiores}, lei = null, sai_em = ${instante(saiEm)},
      produto_id = ${prato.produtoId}::uuid, variacao_id = ${prato.variacaoId}::uuid, conta = ${prato.conta && JSON.stringify(prato.conta)}::jsonb,
      parou = null, decidida_em = null, decidida_por = null, decidida_por_nome = null, ${SEM_REPETIR_A_IDEIA}`);
    await this.trilha(u, acao, p, { regra: p.lei?.regra });
    return { id: p.id, versao: p.versao + 1, saiEm, soMaiores };
  }

  /**
   * O prato de que o texto fala agora, com a conta de hoje. O texto que ainda diz o preço de antes fica com a conta de antes: é ela que mostra que o
   * preço mudou, e a campanha não sai até o texto ou o preço voltar a combinar.
   */
  private async oPratoDoTexto(tenantId: string, p: Proposta, texto: string, agora: number): Promise<Pick<Proposta, 'produtoId' | 'variacaoId' | 'conta'>> {
    const produtoId = (await this.produtoDoTexto(tenantId, texto, p.produtoId)) ?? (DO_REGEM.includes(p.motivo) ? p.produtoId : null);
    if (!produtoId) return { produtoId: null, variacaoId: null, conta: null };
    const oMesmo = produtoId === p.produtoId;
    const deAntes = { produtoId, variacaoId: p.variacaoId, conta: p.conta };
    if (oMesmo && p.conta && citaOPreco(texto, p.conta.preco)) return deAntes;
    const hoje = await this.montar.contaDoProduto(tenantId, p.lojaId, { produtoId, texto, variacaoId: p.variacaoId }, agora);
    return hoje ? { produtoId, ...hoje } : oMesmo ? deAntes : { produtoId, variacaoId: null, conta: null };
  }

  /** A mudança só entra na versão que a pessoa viu. */
  private async gravar(u: AuthUser, p: Proposta, campos: SQL): Promise<void> {
    const [minha] = linhas(await this.db.execute(sql`
      update campanha_proposta set ${campos}, versao = versao + 1
       where id = ${p.id}::uuid and tenant_id = ${u.tenantId}::uuid and situacao = ${p.situacao} and versao = ${p.versao} returning 1 as ok`));
    if (!minha) throw mudouNoMeio();
  }
  private trilha = (u: AuthUser, acao: string, p: Proposta, detalhe: Record<string, unknown>) =>
    naTrilha(this.auditoria, u, acao, { numero: p.numero, ...detalhe }, { unidadeId: p.lojaId, tipo: 'campanha_proposta', id: p.id });

  private async todoPedidoGanha(tenantId: string): Promise<boolean> {
    return linhas(await this.db.execute(sql`
      select 1 from clube_config where tenant_id = ${tenantId}::uuid and surpresa_ativo and surpresa_gatilhos #>> '{entregue,ativo}' = 'true'`)).length > 0;
  }

  /**
   * O produto que o texto diz pelo nome: o de nome mais comprido, para "Praça Duplo Bacon" não virar "Praça Duplo". O que a proposta já tinha continua
   * sendo o dela enquanto o texto falar dele, mesmo com outro prato junto.
   */
  private async produtoDoTexto(tenantId: string, texto: string, deAntes: string | null): Promise<string | null> {
    const t = ` ${semAcento(texto).replace(/[^a-z0-9]+/g, ' ')} `;
    const lidos = linhas(await this.db.execute(sql`select id::text as id, nome from produto where tenant_id = ${tenantId}::uuid and deleted_at is null and ativo order by length(nome) desc, id`));
    const limpo = (nome: string) => semAcento(nome).replace(/[^a-z0-9]+/g, ' ').trim();
    const ditos = lidos.map((p) => ({ id: String(p.id), nome: limpo(String(p.nome)) })).filter((p) => p.nome.length >= 4 && t.includes(` ${p.nome} `));
    const antes = ditos.find((p) => p.id === deAntes);
    return antes && !ditos[0].nome.includes(antes.nome) ? antes.id : (ditos[0]?.id ?? null);
  }
}

/** Pedir uma campanha é do gerente e do presidente. */
function exigirQuePeca(u: Pick<AuthUser, 'categoria'>): void {
  if (!ehPresidente(u) && u.categoria !== 'gerente') throw proibido('Quem pede uma campanha é o gerente ou o presidente.', 'SO_LEITURA');
}
/** Ainda dá tempo, e é hora de mandar mensagem? */
const servePara = (saiEm: number, agora: number, fuso: string | null): boolean => saiEm > agora && horaDe(saiEm, fuso) >= '08:00' && horaDe(saiEm, fuso) < TARDE_DEMAIS;
/** O próximo fim de tarde: hoje, se ainda der tempo de ler antes. */
function horaBoa(agora: number, fuso: string | null): number {
  const hoje = instanteNaLoja(diaDe(agora, fuso), HORA_COMUM, fuso).getTime();
  return hoje >= agora + MINUTOS_PARA_SAIR * 60_000 ? hoje : instanteNaLoja(somarDias(diaDe(agora, fuso), 1), HORA_COMUM, fuso).getTime();
}

/** Só o preço se sabe: o custo do prato não veio. */
const soOPreco = (preco: number): ContaDoPedido => ({ preco, cheio: preco, ingredientes: null, embalagem: null, impostoETaxa: null, sobra: null });

/** A que não saiu volta a esperar. Se o Regem já propôs a mesma ideia de novo, esta fica sem a chave dela: a mesma ideia não espera duas vezes. */
const SEM_REPETIR_A_IDEIA = sql`chave = case when situacao = 'nao_saiu' and exists (
  select 1 from campanha_proposta o where o.tenant_id = campanha_proposta.tenant_id and o.chave = campanha_proposta.chave and o.situacao = 'esperando') then null else chave end`;

/**
 * A hora nova de uma campanha que perdeu a dela. No mesmo dia, daqui a meia hora, se ainda for cedo. Depois disso, o texto tem de continuar verdade:
 * o "Terça tem" espera a terça que vem, e a da data ou do que vai vencer só vale até a véspera.
 */
function horaDeNovo(p: Proposta, agora: number, fuso: string | null): number {
  const DEZ_MIN = 10 * 60_000;
  const logo = Math.ceil((agora + MINUTOS_PARA_SAIR * 60_000) / DEZ_MIN) * DEZ_MIN;
  const hoje = diaDe(agora, fuso);
  if (diaDe(p.saiEm, fuso) === hoje && diaDe(logo, fuso) === hoje && servePara(logo, agora, fuso)) return logo;
  if (p.porque.fraco) {
    let dia = diaDe(p.saiEm, fuso);
    while (instanteNaLoja(dia, horaDe(p.saiEm, fuso), fuso).getTime() < agora + MINUTOS_PARA_SAIR * 60_000) dia = somarDias(dia, 7);
    return instanteNaLoja(dia, horaDe(p.saiEm, fuso), fuso).getTime();
  }
  const saiEm = horaBoa(agora, fuso);
  const ate = p.porque.data?.dia ?? p.porque.sobra?.vence;
  if (ate && diaDe(saiEm, fuso) >= ate) throw conflito('O dia desta campanha já passou. Escreva outra.', 'HORA_PASSOU');
  return saiEm;
}
