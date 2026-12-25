import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { telefoneParaWhatsapp } from '../compras/pedido-texto';
import { conflito, cortar, exigirPresidente, linhas, listaPg, naoAchei, quemFaz, recusar, type QuemFaz } from '../contas-a-pagar/contas.comum';
import { diaBr } from '../contas-a-pagar/contas.regras';
import { PinDasContasService } from '../contas-a-pagar/pin-das-contas.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { EM_VENCIMENTOS } from './agenda-na-tela';
import { anotarNaAgenda, anotarVarias, exigirAgenda, lerATrilha, nomeDeQuem, TEXTOS_DA_AGENDA } from './agenda.comum';
import { mensagemDoMes, saudacao } from './agenda.textos';
import { ajustesEmVigor, avisosNaTela } from './ajustes-da-agenda';
import { BaseDaAgenda, type Base } from './base-da-agenda.service';
import { chaveDaPergunta, lerAjuste, lerRespostas, perguntasDaAgenda, type Ajuste, type Cadastro } from './cadastro-da-agenda';
import {
  acabouDeMandar, comoEstaOMes, contatoPedePin, doMes, emailLimpo, estadoDoContato, exigirContatoDeAntes, fraseDoContato, jaRespondeu, lerContador, lerMes, lerResposta, linkParaPerguntar,
  mesesParaConferir, numeroEscrito, paraQuemVai, perguntasParaOContador, semResposta, type ContadorDaEmpresa, type MesGravado, type RespostaDoContador, type RespostaLida,
} from './contador-e-mes';
import { destaVez, DIAS_DA_GUIA, diaEscrito, mesDoDia, mesEscrito, mesSeguinte } from './datas-das-obrigacoes';
import { AjustesDto, AvisosDto, ConferirMesDto, ContadorDto, ItemDoMesDto, RespostaDto } from './dto/agenda-obrigacoes.dto';
import { GravacaoDaAgenda, travarVarias } from './gravacao-da-agenda.service';
import type { Obrigacao } from './obrigacao-da-agenda';

const ajustesMudaram = () => conflito(TEXTOS_DA_AGENDA.ajustesMudaram, 'AJUSTES_MUDARAM');
const mesMudou = () => conflito(TEXTOS_DA_AGENDA.mesMudou, 'MES_MUDOU');
const noAno = (mes: string): string => `${mesEscrito(mes)} de ${mes.slice(0, 4)}`;
/** O dia de um instante, no calendário da empresa. */
const calendario = (c: Cadastro) => (em: string): string => diaBr(dataNoFusoDaLoja(new Date(em), c.empresas[0]?.fuso ?? null));

/** A linha do mês que o contador confere. A data é a da REGRA; a que ele corrigiu vem ao lado. */
const linhaDoMes = (o: Obrigacao) => ({
  id: o.id, nome: o.nome, sub: o.sub, escopo: o.escopo, abre: o.daRegra.abre, vence: o.daRegra.vence,
  quando: o.daRegra.abre ? `de ${diaBr(o.daRegra.abre)} a ${diaBr(o.daRegra.vence)}` : diaEscrito(o.daRegra.vence),
  porque: destaVez(o.tipo, o.daRegra, o.feriados),
  disse: o.linha?.disse ?? null, data: o.linha?.contadorData ?? null, contador: o.linha?.contador ?? null,
});

/**
 * OS AJUSTES DA AGENDA, O CONTADOR E O MÊS QUE ELE CONFERE (AO-4 e AO-12). Só do presidente, e sempre da empresa inteira: a loja do seletor
 * não muda nada aqui. O contador é o do cadastro de sempre; a agenda guarda o retrato do contato que foi confirmado com o PIN, e é por ele
 * que se sabe quando alguém o trocou por outro caminho.
 */
@Injectable()
export class ContadorDaAgendaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDaAgenda,
    private readonly gravacao: GravacaoDaAgenda,
    private readonly pin: PinDasContasService,
  ) {}

  // ─── Os ajustes ──────────────────────────────────────────────────────────────────────────────────────

  async ajustes(user: AuthUser) {
    exigirAgenda();
    exigirPresidente(user);
    const { hoje, ajuste, cadastro, respostas, obrigacoes } = await this.base.ler(user);
    const dia = calendario(cadastro);
    const contador = await lerContador(this.db, user.tenantId);
    const { contato, numero } = paraQuemVai(contador, ajuste.contador);
    const mesesDaTela = await this.comoEstao(user.tenantId, [mesDoDia(hoje), mesSeguinte(mesDoDia(hoje))], obrigacoes, dia);
    return {
      hoje,
      versao: ajuste.versao,
      contador: {
        versao: `${contador.versao}.${ajuste.versao}`,
        nome: contador.nome,
        quem: ajuste.contador.quem,
        numero,
        email: contador.email,
        contato,
        texto: fraseDoContato(contato, ajuste.contador, dia),
        /** O que o presidente tinha confirmado, quando o de agora é outro. */
        antes: contato === 'mudou' ? { numero: numeroEscrito(ajuste.contador.whatsapp), email: ajuste.contador.email } : null,
      },
      regime: cadastro.empresas.map((e) => {
        const dita = respostas.get(chaveDaPergunta(e.lugar, 'regime'));
        const { codigo, cobre, frase, pede } = e.regime;
        return { lugar: e.lugar, escopo: e.escopo, frase, cobre, pede, confirmadoEm: dita?.resposta === codigo && dita.contadorEm ? dataNoFusoDaLoja(new Date(dita.contadorEm), e.fuso) : null };
      }),
      diaDaGuia: ajuste.diaDaGuia,
      diasDaGuia: [...DIAS_DA_GUIA],
      conferirComContador: ajuste.conferirComContador,
      misterPergunta: ajuste.misterPergunta,
      meses: mesesDaTela,
      avisos: avisosNaTela(ajuste.avisos),
      /** Só leitura: a DMS mantém. */
      feriados: cadastro.lojas.map((l) => ({ lojaId: l.id, loja: l.nome, dias: l.feriados.filter((d) => d >= l.hoje) })),
      /** Só leitura: a data vem do papel e da regra da cidade, em Vencimentos (AO-13). */
      taxa: { onde: EM_VENCIMENTOS, lojas: cadastro.lojas.map((l) => ({ lojaId: l.id, loja: l.nome, datas: l.taxa.datas.filter((d) => d >= l.hoje), papel: l.taxa.papel, falta: l.taxa.falta })) },
      perguntas: perguntasDaAgenda(cadastro, respostas),
      oQueAconteceu: await lerATrilha(this.db, user, 'empresa', { fuso: cadastro.empresas[0]?.fuso ?? null, veValores: true }),
    };
  }

  private async comoEstao(tenantId: string, meses: readonly string[], obrigacoes: readonly Obrigacao[], dia: (em: string) => string) {
    const L: { mes: string; nome: string; texto: string; mandada: MesGravado['mandada']; conferida: MesGravado['conferida']; faltam: number }[] = [];
    for (const mes of meses) {
      const { mandada, conferida } = await lerMes(this.db, tenantId, mes);
      const dele = doMes(obrigacoes, mes);
      const faltam = semResposta(dele).length;
      L.push({ mes, nome: mesEscrito(mes), texto: comoEstaOMes({ mandada, conferida }, { total: dele.length, faltam }, dia), mandada, conferida, faltam });
    }
    return L;
  }

  /** Só o que veio muda; o resto fica como está. */
  async mudarAjustes(user: AuthUser, corpo: unknown) {
    exigirAgenda();
    exigirPresidente(user);
    const { versao, avisos: crus, ...simples } = lerPelaPorta(AjustesDto, corpo);
    const avisos = informados(crus == null ? {} : lerPelaPorta(AvisosDto, crus));
    const pedido = { ...informados(simples), ...avisos };
    if (!Object.keys(pedido).length) recusar('Diga qual ajuste mudou.', 'CORPO_INVALIDO');
    const quem = quemFaz(user);
    const repetido = await this.gravacao.naVez(quem.tenantId, async (tx, depois) => {
      const a = await lerAjuste(tx, quem.tenantId);
      if (!a) throw ajustesMudaram();
      const agora = ajustesEmVigor(a);
      const mudou = Object.fromEntries(Object.entries(pedido).filter(([k, v]) => agora[k] !== v));
      if (!Object.keys(mudou).length) return true;
      if (a.versao !== versao) throw ajustesMudaram();
      // Os avisos se juntam no banco: só as chaves que vieram mudam.
      await tx.execute(sql`
        update obrigacao_ajuste set dia_da_guia = coalesce(${simples.diaDaGuia ?? null}::smallint, dia_da_guia),
               conferir_com_contador = coalesce(${simples.conferirComContador ?? null}::boolean, conferir_com_contador), mister_pergunta = coalesce(${simples.misterPergunta ?? null}::boolean, mister_pergunta),
               avisos = avisos || ${JSON.stringify(avisos)}::jsonb, updated_at = clock_timestamp()
         where tenant_id = ${quem.tenantId}::uuid`);
      await anotarNaAgenda(tx, quem, 'ajustes_mudaram', { detalhe: mudou });
      depois(() => this.gravacao.auditar(quem, 'ajustes', { detalhe: mudou }));
      return false;
    });
    return this.salvos(user, repetido);
  }

  private async salvos(user: AuthUser, repetido: boolean) {
    return { ok: true as const, ...(repetido ? { repetido: true as const } : {}), ajustes: await this.ajustes(user) };
  }

  // ─── O contador ──────────────────────────────────────────────────────────────────────────────────────

  /**
   * AO-4: o escritório e quem atende mudam sem PIN; o telefone e o e-mail, só com ele, porque é para lá que vão as perguntas e os números da
   * loja. Muda o cadastro de sempre (a mesma linha) e guarda o retrato do que foi confirmado.
   */
  async mudarContador(user: AuthUser, corpo: unknown) {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(ContadorDto, corpo);
    const nome = cortar(d.nome, 80);
    const whatsapp = telefoneParaWhatsapp(d.whatsapp);
    if (nome.length < 2) recusar('nome: de 2 a 80 letras.', 'CORPO_INVALIDO');
    if (!whatsapp) return recusar('whatsapp: confira o número, com o DDD.', 'CORPO_INVALIDO');
    const quem = quemFaz(user);
    const { tenantId } = quem;

    const ver = (c: ContadorDaEmpresa, a: Ajuste) => {
      const pedido = { nome, whatsapp, quem: d.quem == null ? a.contador.quem : cortar(d.quem, 60) || null, email: d.email == null ? c.email : emailLimpo(d.email) };
      const jaEsta = estadoDoContato(c, a.contador) === 'confirmado' && c.nome === nome && c.whatsapp === whatsapp && c.email === pedido.email && a.contador.quem === pedido.quem;
      return { pedido, jaEsta, comPin: contatoPedePin(a.contador, pedido) };
    };
    const exigirOsDaTela = (c: ContadorDaEmpresa, a: Ajuste): void => {
      if (`${c.versao}.${a.versao}` !== d.versao) throw ajustesMudaram();
    };

    const antes = await lerContador(this.db, tenantId);
    const ajuste = await lerAjuste(this.db, tenantId);
    if (!ajuste) throw ajustesMudaram();
    const visto = ver(antes, ajuste);
    if (visto.jaEsta) return this.salvos(user, true);
    exigirOsDaTela(antes, ajuste);
    if (visto.comPin) {
      if (!d.pin) recusar(ajuste.contador.em ? 'Mudar o telefone ou o e-mail do contador pede o seu PIN de aprovação.' : 'Confirme o contato do contador com o seu PIN de aprovação.', 'FALTA_O_PIN');
      await this.pin.conferir(user, 'contador', d.pin as string, ['presidente']);
    }
    const repetido = await this.gravacao.naVez(tenantId, async (tx, depois) => {
      const c = await lerContador(tx, tenantId, true);
      const a = await lerAjuste(tx, tenantId);
      if (!a) throw ajustesMudaram();
      const { pedido, jaEsta, comPin } = ver(c, a);
      if (jaEsta) return true;
      exigirOsDaTela(c, a);
      const contadorId = await this.gravarContador(tx, quem, c, pedido);
      await tx.execute(sql`
        update obrigacao_ajuste set contador_quem = ${pedido.quem}, contador_id = ${contadorId}::uuid, contador_whatsapp = ${whatsapp}, contador_email = ${pedido.email},
               ${comPin ? sql`contador_confirmado_em = clock_timestamp(), contador_confirmado_por = ${quem.colaboradorId}::uuid, contador_confirmado_por_nome = ${nomeDeQuem(quem)},` : sql``}
               updated_at = clock_timestamp()
         where tenant_id = ${tenantId}::uuid`);
      await anotarNaAgenda(tx, quem, comPin ? 'contador_mudou' : 'ajustes_mudaram', { detalhe: comPin ? { primeira: !a.contador.em } : { contador: true } });
      depois(() => this.gravacao.auditar(quem, comPin ? 'contador_com_pin' : 'contador'));
      return false;
    });
    return this.salvos(user, repetido);
  }

  /** A linha do cadastro só é tocada no que mudou: ela sincroniza com o servidor da loja. O telefone vai com o DDD, sem o 55. */
  private async gravarContador(
    tx: DrizzleDB, quem: QuemFaz, c: ContadorDaEmpresa, p: { nome: string; whatsapp: string; email: string | null },
  ): Promise<string> {
    const telefone = p.whatsapp.replace(/^55(?=\d{10,11}$)/, '');
    if (!c.id) {
      const [novo] = linhas(
        await tx.execute(sql`
          insert into contador (tenant_id, nome, whatsapp, email, cadastrado_por_id)
          values (${quem.tenantId}::uuid, ${p.nome}, ${telefone}, ${p.email}, ${quem.colaboradorId}::uuid) returning id::text as id`),
      );
      return novo.id;
    }
    if (c.nome !== p.nome || c.whatsapp !== p.whatsapp || c.email !== p.email)
      await tx.execute(sql`
        update contador set nome = ${p.nome}, whatsapp = ${c.whatsapp === p.whatsapp ? sql`whatsapp` : sql`${telefone}`}, email = ${c.email === p.email ? sql`email` : sql`${p.email}`},
               updated_at = clock_timestamp()
         where id = ${c.id}::uuid and tenant_id = ${quem.tenantId}::uuid`);
    return c.id;
  }

  // ─── O que a empresa tem de verdade ──────────────────────────────────────────────────────────────────

  /**
   * As perguntas de uma vez só (a DeSTDA, o parcelamento, o consignado, a parte variável do 13º) e o regime. A resposta põe e tira
   * obrigação da agenda na hora. Vale a última; as duas ficam na trilha. Mudar a resposta tira a confirmação do contador.
   */
  async responder(user: AuthUser, corpo: unknown) {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(RespostaDto, corpo);
    const quem = quemFaz(user);
    const { cadastro, respostas } = await this.base.ler(user);
    const pergunta = perguntasDaAgenda(cadastro, respostas).find((p) => p.lugar === d.lugar && p.pergunta === d.pergunta);
    if (!pergunta) throw naoAchei('Esta pergunta não cabe a esta empresa.', 'PERGUNTA_NAO_ENCONTRADA');
    if (!pergunta.opcoes.some((o) => o.valor === d.resposta)) recusar(`resposta: uma destas: ${pergunta.opcoes.map((o) => o.valor).join(', ')}.`, 'CORPO_INVALIDO');
    const chave = chaveDaPergunta(d.lugar, d.pergunta);
    const repetido = await this.gravacao.naVez(quem.tenantId, async (tx, depois) => {
      const dita = (await lerRespostas(tx, quem.tenantId)).get(chave);
      if (dita?.resposta === d.resposta && !!dita.contadorEm === d.contadorConfirmou) return true;
      const contador = d.contadorConfirmou ? sql`clock_timestamp(), ${quem.colaboradorId}::uuid, ${nomeDeQuem(quem)}` : sql`null, null, null`;
      await tx.execute(sql`
        insert into obrigacao_pergunta as p (tenant_id, lugar, pergunta, resposta, respondida_por, respondida_por_nome, contador_em, contador_por, contador_por_nome)
        values (${quem.tenantId}::uuid, ${d.lugar}, ${d.pergunta}, ${d.resposta}, ${quem.colaboradorId}::uuid, ${nomeDeQuem(quem)}, ${contador})
        on conflict (tenant_id, lugar, pergunta) do update
           set resposta = excluded.resposta, contador_em = excluded.contador_em, contador_por = excluded.contador_por, contador_por_nome = excluded.contador_por_nome, updated_at = clock_timestamp(),
               respondida_em = case when p.resposta = excluded.resposta then p.respondida_em else excluded.respondida_em end,
               respondida_por = case when p.resposta = excluded.resposta then p.respondida_por else excluded.respondida_por end,
               respondida_por_nome = case when p.resposta = excluded.resposta then p.respondida_por_nome else excluded.respondida_por_nome end`);
      const detalhe = { escopo: pergunta.escopo, pergunta: d.pergunta, resposta: d.resposta, contadorConfirmou: d.contadorConfirmou };
      await anotarNaAgenda(tx, quem, 'respondeu', { detalhe });
      depois(() => this.gravacao.auditar(quem, 'respondeu', { detalhe }));
      return false;
    });
    return { ok: true as const, ...(repetido ? { repetido: true as const } : {}), perguntas: perguntasDaAgenda(cadastro, await lerRespostas(this.db, quem.tenantId)) };
  }

  // ─── O mês que o contador confere (AO-12) ────────────────────────────────────────────────────────────

  async mes(user: AuthUser, mes: string) {
    return this.mesNaTela(user.tenantId, await this.abrirOMes(user, mes), mes);
  }

  /** A chave, o papel e o mês: dá para conferir do mês em que a agenda começou ao que vem. */
  private async abrirOMes(user: AuthUser, mes: string): Promise<Base> {
    exigirAgenda();
    exigirPresidente(user);
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(mes)) recusar('mes: AAAA-MM.', 'MES_FORA');
    const b = await this.base.ler(user);
    const { de, ate } = mesesParaConferir(b.ajuste.comecouEm, b.hoje);
    if (mes < de || mes > ate) recusar(`A conferência com o contador vai de ${noAno(de)} a ${noAno(ate)}.`, 'MES_FORA');
    return b;
  }

  private async mesNaTela(tenantId: string, b: Base, mes: string) {
    const { ajuste, cadastro, respostas, hoje } = b;
    const { mandada, conferida, versao } = await lerMes(this.db, tenantId, mes);
    const L = doMes(b.obrigacoes, mes);
    const faltam = semResposta(L).length;
    const perguntas = perguntasDaAgenda(cadastro, respostas).filter((p) => !p.contadorConfirmou);
    const contador = await lerContador(this.db, tenantId);
    const vai = paraQuemVai(contador, ajuste.contador);
    // A data que ele já corrigiu vai corrigida; a que a empresa não tem não vai.
    const mensagem = mensagemDoMes(mes, L.filter((o) => !o.fora), perguntasParaOContador(perguntas, cadastro.empresas.length > 1), saudacao(ajuste.contador.quem ?? contador.nome, contador.empresa));
    return {
      mes, nome: noAno(mes), hoje, versao, mandada, conferida, faltam,
      texto: comoEstaOMes({ mandada, conferida }, { total: L.length, faltam }, calendario(cadastro)),
      itens: L.map(linhaDoMes),
      /** O que ele ainda não confirmou da empresa: vai na mesma mensagem, e se grava nas perguntas. */
      perguntas,
      mensagem,
      ...vai,
      /** Nulo: o contato mudou fora da agenda, e nada sai para ele até confirmar. */
      link: vai.contato === 'mudou' ? null : linkParaPerguntar(contador, mensagem),
    };
  }

  /** "Mandar ao contador": a pessoa abriu o WhatsApp com o mês. Não muda a versão: quem está anotando as respostas dele segue. */
  async mandei(user: AuthUser, mes: string) {
    const b = await this.abrirOMes(user, mes);
    const quem = quemFaz(user);
    exigirContatoDeAntes(estadoDoContato(await lerContador(this.db, quem.tenantId), b.ajuste.contador));
    const repetido = await this.gravacao.naVez(quem.tenantId, async (tx) => {
      if (await acabouDeMandar(tx, quem, { mes })) return true;
      await tx.execute(sql`
        insert into obrigacao_mes (tenant_id, mes, mandada_por, mandada_por_nome, mandada_em, updated_at)
        values (${quem.tenantId}::uuid, ${mes}, ${quem.colaboradorId}::uuid, ${nomeDeQuem(quem)}, clock_timestamp(), to_timestamp(0))
        on conflict (tenant_id, mes) do update set mandada_por = excluded.mandada_por, mandada_por_nome = excluded.mandada_por_nome, mandada_em = excluded.mandada_em`);
      await anotarNaAgenda(tx, quem, 'mes_mandado', { mes, detalhe: { mes } });
      return false;
    });
    return { ok: true as const, ...(repetido ? { repetido: true as const } : {}), ...(await this.mesNaTela(quem.tenantId, b, mes)) };
  }

  /**
   * "O contador conferiu": o que ele disse de cada data, umas ou todas. Cada resposta é progresso e já muda a agenda (a data que ele corrigiu
   * é a que vale); o mês só fica conferido quando não falta nenhuma.
   */
  async conferir(user: AuthUser, mes: string, corpo: unknown) {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(ConferirMesDto, corpo);
    const itens = d.itens.map((i): RespostaDoContador => lerPelaPorta(ItemDoMesDto, i));
    if (new Set(itens.map((i) => i.id)).size !== itens.length) recusar('itens: cada linha uma vez só.', 'CORPO_INVALIDO');
    if (itens.some((i) => i.disse !== 'outra_data' && i.data !== undefined)) recusar('data: só com "outra_data".', 'CORPO_INVALIDO');
    const L = doMes((await this.abrirOMes(user, mes)).obrigacoes, mes);
    const vistas = itens.map((i) => {
      const o = L.find((x) => x.id === i.id);
      if (!o) throw mesMudou();
      return o;
    });
    const ler = <O extends Obrigacao>(obrigacoes: readonly O[]): { o: O; resposta: RespostaLida }[] =>
      obrigacoes.map((o, i) => {
        const r = lerResposta(o, itens[i]);
        return { o, resposta: r.ok ? r.resposta : recusar(r.motivo, r.code) };
      });
    ler(vistas);

    const quem = quemFaz(user);
    const repetido = await this.gravacao.naVez(quem.tenantId, async (tx, depois) => {
      const { versao, conferida } = await lerMes(tx, quem.tenantId, mes, true);
      const novas = ler(await travarVarias(tx, quem.tenantId, vistas)).filter(({ o, resposta }) => !jaRespondeu(o, resposta));
      if (!novas.length) return true;
      if (versao !== d.versao) throw mesMudou();
      await tx.execute(sql`
        update obrigacao o set contador_disse = x.disse, contador_data = x.dia, contador_em = clock_timestamp(), contador_por = ${quem.colaboradorId}::uuid, contador_por_nome = ${nomeDeQuem(quem)},
               updated_at = clock_timestamp()
          from unnest(${listaPg(novas.map((n) => n.o.linha.id))}::uuid[], ${listaPg(novas.map((n) => n.resposta.disse))}::text[], ${listaPg(novas.map((n) => n.resposta.data ?? 'NULL'))}::date[]) as x(id, disse, dia)
         where o.id = x.id and o.tenant_id = ${quem.tenantId}::uuid`);
      await anotarVarias(tx, quem, novas.map(({ o, resposta }) => ({
        acao: `contador_${resposta.disse}` as const, obrigacaoId: o.linha.id, detalhe: resposta.data ? { data: resposta.data } : {},
      })));
      // As respostas de outra pessoa mudariam a versão do mês: com a versão conferida, o que se leu antes vale.
      const faltavam = semResposta(L);
      const fechou = faltavam.every((o) => itens.some((i) => i.id === o.id)) && (faltavam.length > 0 || !conferida);
      const conferidaAgora = fechou ? sql`${quem.colaboradorId}::uuid, ${nomeDeQuem(quem)}, clock_timestamp()` : sql`null, null, null`;
      await tx.execute(sql`
        insert into obrigacao_mes as m (tenant_id, mes, conferida_por, conferida_por_nome, conferida_em) values (${quem.tenantId}::uuid, ${mes}, ${conferidaAgora})
        on conflict (tenant_id, mes) do update
           set updated_at = clock_timestamp(), conferida_por = coalesce(excluded.conferida_por, m.conferida_por), conferida_por_nome = coalesce(excluded.conferida_por_nome, m.conferida_por_nome),
               conferida_em = coalesce(excluded.conferida_em, m.conferida_em)`);
      if (fechou) await anotarNaAgenda(tx, quem, 'mes_conferido', { mes, detalhe: { mes } });
      depois(() => this.gravacao.auditar(quem, fechou ? 'mes_conferido' : 'contador_respondeu', { detalhe: { mes, respostas: novas.length } }));
      return false;
    });
    const agora = await this.mes(user, mes);
    return { ok: true as const, ...(repetido ? { repetido: true as const } : {}), concluida: agora.faltam === 0, ...agora };
  }
}

/** Só o que veio com valor: ausente ou nulo é "não mexa". */
const informados = (o: object): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));

/** Os corpos exatos das respostas. */
export type AjustesDaAgenda = Awaited<ReturnType<ContadorDaAgendaService['ajustes']>>;
export type MesDaAgenda = Awaited<ReturnType<ContadorDaAgendaService['mes']>>;
