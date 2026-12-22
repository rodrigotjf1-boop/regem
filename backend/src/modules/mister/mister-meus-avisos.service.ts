import { BadRequestException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { hojeISO, somarDias } from '../../common/data';
import { semValoresNoTexto } from './mister-agente.regras';
import { AREAS, Area, areaDoAviso } from './mister-areas';
import { NOME_DO_DESTINO, RegraDoAviso, TIPOS_DA_DISTRIBUICAO, TIPOS_DE_AVISO, TipoDeAviso, ehTipoDeAviso } from './mister-avisos.regras';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { MisterEntradaService, QuemTocou } from './mister-entrada.service';
import { EscopoDoMister, MisterFerramentasService, ResultadoDaFerramenta } from './mister-ferramentas.service';
import {
  BotaoDeCalar,
  DIAS_DO_PORQUE,
  MOSTRA_GUARDADOS,
  MOSTRA_NO_PORQUE,
  MUDAR_O_SEGURADO,
  MandadaParaExplicar,
  ONDE_FICOU,
  OQueCalar,
  PREFIXO_DE_CALAR,
  REGRA_DO_SEGURADO,
  TEXTOS_DE_CALAR,
  areaDita,
  botoesDaArea,
  botoesDoQueCalar,
  daParaMudar,
  ehOQueCalar,
  falaDisso,
  lerBotaoDeCalar,
  regraQuePesou,
} from './mister-meus-avisos';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { textoDaSugestao } from './mister-padroes';
import { partesDoTexto, segurouPara } from './mister-para-voce';
import { AvisoDoBanco, MisterParaVoceService, diaEHora, nomeDoTipo } from './mister-para-voce.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { estaCalado } from './mister-silencio';
import { RELATORIO_NA_TELA, ehTipoDeRelatorio } from './mister-relatorios.regras';
import { ehAvisoObrigatorio } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DE CADA PESSOA, PELA CONVERSA (AG2, passo 5; as regras em `mister-meus-avisos.ts`): por que o Mister mandou, por que não
// mandou, o que ficou só na tela, parar e voltar a mandar, e o horário de ficar quieto.
//
//  • Tudo é de quem está falando: o escopo é o da conversa, com o acesso de agora. Nenhum id escolhe outra pessoa, e o aviso que
//    ela não pode mais ver (mudou de loja, perdeu a permissão) não aparece nem no "por que" — a régua é a da tela "Para você".
//  • As respostas saem do diário e do cadastro. A IA não explica de cabeça o que pesou.
//  • Parar um assunto inteiro só com o toque da pessoa; o aviso obrigatório não se cala; o botão velho não faz nada.
//  • Com a sessão com PIN vencida, nada disto responde nem muda: quem está com o celular pode não ser a pessoa.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (c: string) => sql.raw(`to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);
const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
/** O que a ferramenta recebe vazio é "não disse" (V134). */
const dito = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null);
const LER_DO_DIARIO = 60;

export const PIN_DOS_MEUS_AVISOS = 'Isto espera o PIN: o link para confirmar vai logo depois desta resposta. Diga isso em uma frase.';

/** Uma mensagem que o Mister mandou por conta própria e a pessoa ainda pode ver. */
interface Mandada extends MandadaParaExplicar {
  em: string;
  ref: string | null;
  titulo: string;
  detalhe: string | null;
  area: Area | null;
  /** O aviso ainda está aberto? (é o que dá para calar "só este caso") */
  aberto: boolean;
}

@Injectable()
export class MisterMeusAvisosService implements OnModuleInit {
  private readonly logger = new Logger('MisterMeusAvisos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly paraVoce: MisterParaVoceService,
    private readonly preferencia: MisterPreferenciaService,
    private readonly config: MisterAvisosConfigService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly entrada?: MisterEntradaService,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarMeusAvisos((e, en) => this.ferramenta(e, en));
    this.entrada?.registrarBotao(PREFIXO_DE_CALAR, (id, quem) => this.tocou(id, quem));
  }

  /** A ferramenta `meus_avisos`. Nunca lança: o erro vira a frase que volta à IA. */
  async ferramenta(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    if (e.pinPendente) return recusa(PIN_DOS_MEUS_AVISOS);
    try {
      switch (en.acao) {
        case 'por_que':
          return await this.porQue(e, en);
        case 'por_que_nao':
          return await this.porQueNao(e, en);
        case 'guardados':
          return await this.guardados(e);
        case 'calar':
          return await this.calar(e, en);
        case 'voltar':
          return await this.voltar(e, en);
        case 'ordens':
          return await this.ordens(e);
        case 'horario':
          return await this.horario(e, en);
      }
      return recusa('Diga a acao: por_que, por_que_nao, guardados, calar, voltar, ordens ou horario.');
    } catch (err: any) {
      if (err instanceof BadRequestException) return recusa(err.message);
      this.logger.error(`meus_avisos (${String(en.acao)}) da empresa ${e.tenantId} falhou — ${err?.message ?? err}`, err?.stack);
      return recusa('Não consegui ler isso agora. Tente de novo em alguns minutos.');
    }
  }

  private onde = (e: EscopoDoMister): 'tela' | 'whatsapp' => (e.naTela ? 'tela' : 'whatsapp');

  // ───────────────────────────── por que mandou ─────────────────────────────

  /** O que o Mister mandou a esta pessoa nos últimos dias, do mais novo para o mais antigo, só o que ela ainda pode ver. */
  private async mandadas(e: EscopoDoMister): Promise<Mandada[]> {
    const lidas = linhas(
      await this.db.execute(sql`
        with d as materialized (
          select x.origem, x.assunto, x.fase, x.obrigatorio, x.em,
                 case when x.ref ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' then x.ref::uuid end as ref
            from mister_diario x
           where x.tenant_id = ${e.tenantId}::uuid and x.colaborador_id = ${e.colaboradorId}::uuid and x.decisao = 'agora'
             and x.em > clock_timestamp() - make_interval(days => ${DIAS_DO_PORQUE}::int)
           order by x.em desc limit ${LER_DO_DIARIO})
        select d.origem, d.assunto, d.fase, d.obrigatorio, d.ref::text as ref, ${iso('d.em')} as em,
               a.id::text as id, a.tipo, a.chave, a.unidade_id::text as "unidadeId", a.titulo, a.detalhe, a.situacao = 'aberto' as aberto,
               ${iso('a.aberto_em')} as "abertoEm", ${iso('a.escalado_em')} as "escaladoEm", a.entregas,
               r.titulo as regra, r.resumo as "resumoDaRegra", v.rotulo as lembrete, p.dados as sugestao
          from d
          left join mister_aviso a on d.origem = 'aviso' and a.id = d.ref and a.tenant_id = ${e.tenantId}::uuid
          left join mister_regra r on d.origem = 'regra' and r.id = d.ref and r.tenant_id = ${e.tenantId}::uuid and r.colaborador_id = ${e.colaboradorId}::uuid
          left join mister_vigia v on d.origem = 'lembrete' and v.id = d.ref and v.tenant_id = ${e.tenantId}::uuid and v.colaborador_id = ${e.colaboradorId}::uuid
          left join mister_padrao p on d.origem = 'sugestao' and p.id = d.ref and p.tenant_id = ${e.tenantId}::uuid and p.colaborador_id = ${e.colaboradorId}::uuid
         order by d.em desc`),
    );
    const avisos: AvisoDoBanco[] = lidas.filter((l) => l.id).map((l) => ({ ...l, entregas: Array.isArray(l.entregas) ? l.entregas : [], dados: {}, barrou: null, regra: null, resolvidoEm: null, respondeu: false }));
    const { avisos: dela, regras } = await this.paraVoce.soOsDela(e, avisos);
    const pode = new Set(dela.map((a) => a.id));
    const saida: Mandada[] = [];
    const vistas = new Set<string>();
    for (const l of lidas) {
      // Um aviso conta uma vez: a última mensagem dele (abriu, subiu, resolveu).
      const chave = l.ref ? `${l.origem}:${l.ref}` : null;
      if (chave && vistas.has(chave)) continue;
      const m = this.comoMandada(e, l, pode, regras);
      if (!m) continue;
      if (chave) vistas.add(chave);
      saida.push(m);
    }
    return saida;
  }

  private comoMandada(e: EscopoDoMister, l: any, pode: Set<string>, regras: Map<TipoDeAviso, RegraDoAviso>): Mandada | null {
    const base = { origem: String(l.origem), assunto: String(l.assunto), fase: l.fase ?? null, obrigatorio: !!l.obrigatorio, em: String(l.em), ref: l.ref ?? null, detalhe: null as string | null, aberto: false };
    const v = (t: string) => (e.verValores ? t : semValoresNoTexto(t));
    switch (l.origem) {
      case 'aviso': {
        if (!l.id) return l.assunto === 'fim_do_silencio' ? { ...base, titulo: 'O que aconteceu no seu horário de ficar quieto', area: null } : null;
        if (!pode.has(l.id)) return null;
        const r = ehTipoDeAviso(l.tipo) ? regras.get(l.tipo) : undefined;
        return {
          ...base,
          titulo: v(String(l.titulo)),
          detalhe: l.detalhe ? v(String(l.detalhe)) : null,
          area: areaDoAviso(l.tipo),
          aberto: !!l.aberto,
          vaiPara: r?.destinos.map((d) => NOME_DO_DESTINO[d]),
          subiu: !!l.escaladoEm && !!r && !r.destinos.includes(e.nivel as any),
          escalaMin: r?.escalaMin ?? null,
        };
      }
      case 'regra':
        return { ...base, titulo: l.regra ? v(String(l.regra)) : 'Uma regra sua que já foi apagada', detalhe: l.resumoDaRegra ? v(String(l.resumoDaRegra)) : null, area: null };
      case 'lembrete':
        return { ...base, titulo: l.lembrete ? v(String(l.lembrete)) : 'Um lembrete seu', area: null };
      case 'relatorio':
        return { ...base, titulo: ehTipoDeRelatorio(l.assunto) ? RELATORIO_NA_TELA[l.assunto].titulo : 'Um relatório', area: null };
      case 'pedido':
        return { ...base, titulo: 'Um pedido de autorização do gerente', area: null };
      case 'sugestao': {
        let texto = 'Uma sugestão do Mister';
        try {
          if (l.sugestao) texto = textoDaSugestao(l.sugestao, false, e.verValores);
        } catch {
          // A sugestão gravada num formato antigo fica com o nome geral.
        }
        const { titulo, porque } = partesDoTexto(texto);
        return { ...base, titulo: porque ? partesDoTexto(porque).titulo : titulo, area: areaDoAviso(l.assunto) };
      }
    }
    return null;
  }

  /** As três partes: o fato, a regra que pesou e o que dá para mudar. */
  private explicada(e: EscopoDoMister, m: Mandada) {
    const presidente = e.nivel === 'presidente';
    return {
      ...(m.ref && (m.origem === 'aviso' || m.origem === 'sugestao') ? { id: m.ref } : {}),
      mandeiEm: diaEHora(new Date(m.em)),
      fato: [m.titulo, m.detalhe].filter(Boolean).join('. ').slice(0, 500),
      regraQuePesou: regraQuePesou(m, presidente),
      daParaMudar: daParaMudar(m, presidente, m.area),
    };
  }

  private textosDe = (m: Mandada): (string | null)[] => [m.titulo, m.detalhe, m.origem === 'aviso' || m.origem === 'sugestao' ? nomeDoTipo(m.assunto) : m.origem, m.area];

  private async porQue(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    const todas = await this.mandadas(e);
    if (!todas.length) return { ok: true, dados: { mensagens: [], siga: `Nos últimos ${DIAS_DO_PORQUE} dias eu não mandei nada por conta própria a esta pessoa. Diga isso.` } };
    const trecho = dito(en.trecho);
    const certas = trecho ? todas.filter((m) => falaDisso(trecho, this.textosDe(m))) : todas;
    if (!certas.length)
      return {
        ok: true,
        dados: {
          naoAchei: trecho,
          ultimas: todas.slice(0, MOSTRA_NO_PORQUE).map((m) => ({ mandeiEm: diaEHora(new Date(m.em)), titulo: m.titulo })),
          siga: 'Não achei uma mensagem com isso. Mostre as últimas e pergunte qual é.',
        },
      };
    return {
      ok: true,
      dados: {
        mensagens: certas.slice(0, trecho ? MOSTRA_NO_PORQUE : 3).map((m) => this.explicada(e, m)),
        siga: `Responda com as três partes, nas suas palavras: o fato, a regra que pesou e o que dá para mudar ali mesmo. Não acrescente outro motivo.${
          trecho ? '' : ' Sem a pessoa dizer qual, "isso" é a primeira (a mais recente); se ela citou uma mensagem, é a que casa com a citada. Responda só sobre essa.'
        }`,
      },
    };
  }

  // ───────────────────────────── por que não avisou ─────────────────────────────

  private async porQueNao(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    const trecho = dito(en.trecho);
    if (!trecho) return recusa('Falta dizer do que ele não foi avisado: pergunte em uma frase e passe em "trecho".');
    const v = (t: string) => (e.verValores ? t : semValoresNoTexto(t));
    const [dela, mandadas, ordens] = await Promise.all([this.paraVoce.avisosDaPessoa(e), this.mandadas(e), this.paraVoce.ordensNaTela(e)]);
    const achados: Record<string, unknown>[] = [];
    const semIr: { id: string; tipo: string; respondeu: boolean }[] = [];
    const vistos = new Set<string>();
    for (const a of dela.filter((x) => falaDisso(trecho, [x.titulo, x.detalhe, nomeDoTipo(x.tipo), areaDoAviso(x.tipo)]))) {
      vistos.add(a.id);
      const foi = a.entregas.filter((x) => x.ok && x.colaboradorId === e.colaboradorId).pop();
      const por = segurouPara(a, e.colaboradorId);
      const fato = `${v(a.titulo)} (${diaEHora(new Date(a.abertoEm))}${a.aberto ? ', continua aberto' : ', já se resolveu'})`;
      if (foi) achados.push({ fato, euAvisei: diaEHora(new Date(foi.em)), regraQuePesou: 'O aviso saiu: está na conversa, nessa hora.' });
      else {
        semIr.push({ id: a.id, tipo: a.tipo, respondeu: a.respondeu });
        achados.push({
          fato,
          regraQuePesou: por ? REGRA_DO_SEGURADO[por] : 'Este aviso não vai ao seu WhatsApp: pelo que está em Mister › Avisos e relatórios, ele fica na tela.',
          ondeFicou: a.aberto && !por ? 'Mister › Para você' : ONDE_FICOU,
          daParaMudar: por ? MUDAR_O_SEGURADO[por] : e.nivel === 'presidente' ? 'Pôr o seu WhatsApp no "Vai para" deste aviso, em Mister › Avisos e relatórios.' : 'O presidente muda o "Vai para" em Mister › Avisos e relatórios.',
        });
      }
    }
    for (const m of mandadas.filter((x) => x.origem !== 'aviso' || !x.ref || !vistos.has(x.ref)).filter((x) => falaDisso(trecho, this.textosDe(x)))) {
      if (m.ref) vistos.add(m.ref);
      achados.push({ fato: m.titulo, euAvisei: diaEHora(new Date(m.em)), regraQuePesou: 'O aviso saiu: está na conversa, nessa hora.' });
    }
    if (e.nivel === 'presidente') achados.push(...(await this.deOutros(e, trecho, vistos)));
    if (!achados.length) return this.naoAchado(e, trecho);

    // Um caso só e que não chegou: vira o sinal forte de que faltou (o mesmo "Fez falta" da tela), uma vez.
    if (semIr.length === 1 && achados.length === 1 && !semIr[0].respondeu)
      await this.preferencia.anotar(e, { sinal: 'fez_falta', onde: this.onde(e), assunto: semIr[0].tipo, ref: semIr[0].id });
    const calados = ordens.calados.filter((c) => falaDisso(trecho, [c.texto, c.assunto]) || semIr.some((s) => estaCalado([c], { tipo: s.tipo, caso: s.id }, new Date())));
    return {
      ok: true,
      dados: {
        achados: achados.slice(0, MOSTRA_NO_PORQUE),
        ...(achados.length > MOSTRA_NO_PORQUE ? { eMais: achados.length - MOSTRA_NO_PORQUE } : {}),
        ...(calados.length ? { paradoPorPedidoDela: calados.map((c) => c.texto) } : {}),
        siga: `Diga o que houve, a regra que pesou e o que dá para mudar, sem acrescentar outro motivo.${calados.length ? ' Pergunte se ela quer que eu volte a mandar (acao voltar).' : ''}`,
      },
    };
  }

  /** Só para o presidente: o aviso que existiu e foi a outra pessoa (o "Vai para" não tem o WhatsApp dele). */
  private async deOutros(e: EscopoDoMister, trecho: string, vistos: Set<string>): Promise<Record<string, unknown>[]> {
    const lojas = e.lojas.length ? sql`or unidade_id in (${sql.join(e.lojas.map((l) => sql`${l.id}::uuid`), sql`, `)})` : sql``;
    const lidos = linhas(
      await this.db.execute(sql`
        select id::text as id, tipo, titulo, detalhe, ${iso('aberto_em')} as "abertoEm", situacao = 'aberto' as aberto from mister_aviso
         where tenant_id = ${e.tenantId}::uuid and (unidade_id is null ${lojas}) and aberto_em > clock_timestamp() - make_interval(days => ${DIAS_DO_PORQUE}::int)
           and tipo not in (${sql.join(TIPOS_DA_DISTRIBUICAO.map((t) => sql`${t}`), sql`, `)})
         order by aberto_em desc, id limit 300`),
    );
    const regras = (await this.config.regrasDe([e.tenantId])).get(e.tenantId)!;
    return lidos
      .filter((a) => !vistos.has(a.id) && falaDisso(trecho, [a.titulo, a.detalhe, nomeDoTipo(a.tipo), areaDoAviso(a.tipo)]))
      .map((a) => {
        const r = ehTipoDeAviso(a.tipo) ? regras.get(a.tipo) : undefined;
        return {
          fato: `${e.verValores ? a.titulo : semValoresNoTexto(a.titulo)} (${diaEHora(new Date(a.abertoEm))}${a.aberto ? ', continua aberto' : ', já se resolveu'})`,
          regraQuePesou: `Em Mister › Avisos e relatórios, este aviso vai para: ${(r?.destinos ?? []).map((d) => NOME_DO_DESTINO[d]).join(', ') || 'ninguém'}.`,
          ondeFicou: 'Mister › Histórico',
          daParaMudar: 'Pôr o seu WhatsApp no "Vai para" deste aviso, em Mister › Avisos e relatórios.',
        };
      });
  }

  /** Nada com esse nome: diz isso, e ao presidente mostra os avisos desligados que falam disso. */
  private async naoAchado(e: EscopoDoMister, trecho: string): Promise<ResultadoDaFerramenta> {
    const regras = (await this.config.regrasDe([e.tenantId])).get(e.tenantId)!;
    const desligados = e.nivel === 'presidente' ? TIPOS_DE_AVISO.filter((t) => t.jaFunciona && regras.get(t.tipo)?.ligado === false && falaDisso(trecho, [t.titulo, t.descricao, areaDoAviso(t.tipo)])).map((t) => t.titulo) : [];
    return {
      ok: true,
      dados: {
        naoAchei: trecho,
        ...(desligados.length ? { avisosDesligados: desligados } : {}),
        siga: desligados.length
          ? 'Nos últimos dias o Regem não abriu um aviso disso, porque o aviso está desligado. Diga qual e que se liga em Mister › Avisos e relatórios.'
          : `Nos últimos ${DIAS_DO_PORQUE} dias o Regem não abriu nenhum aviso com isso. Diga que não achei registro (não diga que nada aconteceu) e ofereça uma regra de aviso para a próxima vez (regras).`,
      },
    };
  }

  // ───────────────────────────── o que ficou só na tela ─────────────────────────────

  private async guardados(e: EscopoDoMister): Promise<ResultadoDaFerramenta> {
    const todos = await this.paraVoce.guardadosDaPessoa(e);
    if (!todos.length) return { ok: true, dados: { total: 0, siga: 'Nada ficou só na tela. Diga isso em uma frase.' } };
    const porAssunto = new Map<string, number>();
    for (const g of todos) porAssunto.set(g.area ?? 'Outros assuntos', (porAssunto.get(g.area ?? 'Outros assuntos') ?? 0) + 1);
    return {
      ok: true,
      dados: {
        total: todos.length,
        porAssunto: [...porAssunto].map(([assunto, quantos]) => ({ assunto, quantos })),
        itens: todos.slice(0, MOSTRA_GUARDADOS).map((g) => ({ assunto: g.area, titulo: e.verValores ? g.titulo : semValoresNoTexto(g.titulo), quando: diaEHora(new Date(g.desde)), porQue: g.nota })),
        ...(todos.length > MOSTRA_GUARDADOS ? { eMais: todos.length - MOSTRA_GUARDADOS } : {}),
        ondeFicou: ONDE_FICOU,
        siga: 'Conte por assunto e as maiores, e pergunte se alguma fez falta. Se ela disser qual, chame de novo com acao por_que_nao e o trecho.',
      },
    };
  }

  // ───────────────────────────── parar de mandar ─────────────────────────────

  private async calar(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    const pediu = dito(en.oque);
    if (pediu && !ehOQueCalar(pediu)) return recusa('Em "oque", use hoje, caso ou assunto.');
    const oque = pediu as OQueCalar | null;
    const id = dito(en.id);
    const trecho = dito(en.trecho);
    const assunto = dito(en.assunto);
    const area = areaDita(assunto);
    if (assunto && !area) return recusa(`Não achei esse assunto. Os assuntos são: ${AREAS.join('; ')}.`);
    // "Não me mande nada de estoque": o assunto já veio dito.
    if (area && !id && !trecho && (!oque || oque === 'assunto')) return this.perguntarAArea(e, area);

    const alvo = await this.qualAviso(e, { id, trecho, area });
    if ('resposta' in alvo) return alvo.resposta;
    const m = alvo.aviso;
    const nome = nomeDoTipo(m.assunto);
    if (m.origem !== 'aviso' && m.origem !== 'sugestao')
      return recusa(`"${m.titulo}" não é um aviso da loja. ${regraQuePesou(m, e.nivel === 'presidente')} O que dá para fazer: ${daParaMudar(m, e.nivel === 'presidente', null)}`);
    if (m.obrigatorio || ehAvisoObrigatorio(m.assunto)) return recusa(TEXTOS_DE_CALAR.obrigatorio);
    const agora = new Date();
    if (!oque)
      return {
        ok: true,
        dados: { esperaOToque: true, aviso: m.titulo, siga: 'A pergunta com os botões vai logo abaixo da sua resposta: não a repita. Se ela responder por escrito, chame de novo com o oque. Nada mudou ainda.' },
        mensagens: [{ chave: 'calar', texto: `O que eu paro de mandar? É sobre "${m.titulo}".`, botoes: botoesDoQueCalar({ tenantId: e.tenantId, tipo: m.assunto, caso: m.aberto ? m.ref : null, area: m.area }, agora) }],
      };
    if (oque === 'assunto') return m.area ? this.perguntarAArea(e, m.area) : recusa('Este aviso não tem um assunto. Dá para parar só hoje ou só este caso.');
    if (oque === 'caso') {
      if (!m.aberto || !m.ref) return recusa(TEXTOS_DE_CALAR.jaResolveu);
      await this.calarCaso(e, m.ref, m.assunto);
      return { ok: true, dados: { feito: true, oQueMudou: TEXTOS_DE_CALAR.caso, siga: 'Diga isso em uma frase.' } };
    }
    await this.calarHoje(e, m.assunto, m.ref);
    return { ok: true, dados: { feito: true, oQueMudou: TEXTOS_DE_CALAR.hoje(nome), siga: 'Diga isso em uma frase.' } };
  }

  /** O aviso de que a pessoa fala: pelo id que o "por que" trouxe, pelo trecho, pelo assunto, ou o último que o Mister mandou. */
  private async qualAviso(e: EscopoDoMister, p: { id: string | null; trecho: string | null; area: Area | null }): Promise<{ aviso: Mandada } | { resposta: ResultadoDaFerramenta }> {
    const mandadas = await this.mandadas(e);
    const ja = new Set(mandadas.map((m) => m.ref));
    const abertos: Mandada[] = (await this.paraVoce.avisosDaPessoa(e))
      .filter((a) => a.aberto && !ja.has(a.id))
      .map((a) => ({ origem: 'aviso', assunto: a.tipo, fase: null, obrigatorio: ehAvisoObrigatorio(a.tipo), em: a.abertoEm, ref: a.id, titulo: e.verValores ? a.titulo : semValoresNoTexto(a.titulo), detalhe: null, area: areaDoAviso(a.tipo), aberto: true }));
    const todas = [...mandadas, ...abertos];
    if (p.id) {
      const certa = todas.find((m) => m.ref === p.id!.toLowerCase());
      return certa ? { aviso: certa } : { resposta: recusa('Não achei esse aviso. Chame por_que para ver os últimos.') };
    }
    if (!p.trecho && !p.area) return mandadas.length ? { aviso: mandadas[0] } : { resposta: recusa('Não mandei nada por conta própria nos últimos dias. Pergunte do que ela fala.') };
    const certas = todas.filter((m) => (!p.trecho || falaDisso(p.trecho, this.textosDe(m))) && (!p.area || m.area === p.area));
    if (!certas.length) return { resposta: recusa('Não achei um aviso com isso nos últimos dias. Pergunte o nome do aviso ou o assunto (Estoque, Financeiro…).') };
    // Vários casos do mesmo tipo são o mesmo aviso para "só hoje" e para o assunto; tipos diferentes, a pessoa diz qual.
    if (new Set(certas.map((m) => `${m.origem}:${m.assunto}`)).size === 1) return { aviso: certas[0] };
    return {
      resposta: {
        ok: true,
        dados: { quais: certas.slice(0, MOSTRA_NO_PORQUE).map((m) => ({ id: m.ref, titulo: m.titulo, quando: diaEHora(new Date(m.em)) })), siga: 'Há mais de um aviso com isso: mostre os títulos e pergunte qual. Depois chame calar com o id. Nada mudou ainda.' },
      },
    };
  }

  /** Parar o assunto inteiro pede o toque: a pergunta vai com o texto do código, para o botão fazer só o que ela mostrou. */
  private perguntarAArea(e: EscopoDoMister, area: Area): ResultadoDaFerramenta {
    return {
      ok: true,
      dados: { esperaOToque: true, assunto: area, siga: 'A pergunta com os botões vai logo abaixo da sua resposta: não a repita nem diga que parou. O assunto só para de ir com o toque em "Sim, pode parar".' },
      mensagens: [{ chave: 'calar', texto: TEXTOS_DE_CALAR.confirmarArea(area), botoes: botoesDaArea(e.tenantId, area, new Date()) }],
    };
  }

  private async calarHoje(e: EscopoDoMister, tipo: string, ref: string | null): Promise<void> {
    await this.preferencia.calar(e, { escopo: 'tipo', alvo: tipo, motivo: 'nao_mande', ate: await this.paraVoce.instante(`${somarDias(hojeISO(), 1)}T00:00:00`) });
    await this.preferencia.anotar(e, { sinal: 'calou', onde: this.onde(e), assunto: tipo, ref });
  }
  private async calarCaso(e: EscopoDoMister, ref: string, tipo: string): Promise<void> {
    await this.preferencia.calar(e, { escopo: 'caso', alvo: ref, motivo: 'nao_mande', ate: null });
    await this.preferencia.anotar(e, { sinal: 'calou', onde: this.onde(e), assunto: tipo, ref });
  }
  private async calarArea(e: EscopoDoMister, area: Area): Promise<void> {
    await this.preferencia.calar(e, { escopo: 'area', alvo: area, motivo: 'nao_mande', ate: null });
    await this.preferencia.anotar(e, { sinal: 'calou', onde: this.onde(e), assunto: area });
  }

  // ───────────────────────────── o toque ─────────────────────────────

  /** O botão de parar. O de outra empresa (ou inventado) não é achado; o velho não faz nada; tudo com o acesso de agora. */
  async tocou(id: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDeCalar(id, new Date());
    const v = b && quem.vinculos.find((x) => x.tenantId === b.tenantId);
    if (!b || !v) return false;
    const dizer = async (texto: string, botoes?: { id: string; titulo: string }[]) => {
      await this.numero
        .enviar(quem.telefone, botoes ? { texto, botoes } : { texto })
        .catch((err: any) => this.logger.warn(`a resposta do "não me mande isso" não saiu — ${err instanceof FalhaDoEnvioDoMister ? err.motivo : (err?.message ?? err)}`));
      return true;
    };
    if (b.venceu) return dizer(TEXTOS_DE_CALAR.venceu);
    if (b.qual === 'n') return dizer(TEXTOS_DE_CALAR.continua);
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || e.pinPendente) return dizer(TEXTOS_DE_CALAR.semAcesso);
    const comOnde: EscopoDoMister = { ...e, naTela: !quem.wamid };
    const r = await this.calarPeloToque(comOnde, b);
    return dizer(r.texto, r.botoes);
  }

  private async calarPeloToque(e: EscopoDoMister, b: BotaoDeCalar): Promise<{ texto: string; botoes?: { id: string; titulo: string }[] }> {
    if (b.qual === 'a' || b.qual === 's') {
      const area = AREAS[Number(b.alvo)];
      if (b.qual === 'a') return { texto: TEXTOS_DE_CALAR.confirmarArea(area), botoes: botoesDaArea(e.tenantId, area, new Date()) };
      await this.calarArea(e, area);
      return { texto: TEXTOS_DE_CALAR.area(area) };
    }
    if (b.qual === 'h') {
      if (!areaDoAviso(b.alvo)) return { texto: TEXTOS_DE_CALAR.venceu };
      if (ehAvisoObrigatorio(b.alvo)) return { texto: TEXTOS_DE_CALAR.obrigatorio };
      await this.calarHoje(e, b.alvo, null);
      return { texto: TEXTOS_DE_CALAR.hoje(nomeDoTipo(b.alvo)) };
    }
    const [a] = await this.paraVoce.avisosDaPessoa(e, b.alvo);
    if (!a?.aberto) return { texto: TEXTOS_DE_CALAR.jaResolveu };
    if (ehAvisoObrigatorio(a.tipo)) return { texto: TEXTOS_DE_CALAR.obrigatorio };
    await this.calarCaso(e, a.id, a.tipo);
    return { texto: TEXTOS_DE_CALAR.caso };
  }

  // ───────────────────────────── voltar a mandar, as ordens e o horário ─────────────────────────────

  private async voltar(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    const { calados, whatsapp } = await this.paraVoce.ordensNaTela(e);
    const pausa = whatsapp.pausadoEm ? ' Ela também respondeu PARAR AVISOS: para receber de novo, é só responder VOLTAR AVISOS.' : '';
    if (!calados.length) return { ok: true, dados: { parados: [], siga: `Nada está parado por pedido dela.${pausa}` } };
    const assunto = dito(en.assunto);
    const area = areaDita(assunto);
    if (assunto && !area) return recusa(`Não achei esse assunto. Os assuntos são: ${AREAS.join('; ')}.`);
    const trecho = dito(en.trecho);
    const certos = en.tudo === true ? calados : area ? calados.filter((c) => c.assunto === area) : trecho ? calados.filter((c) => falaDisso(trecho, [c.texto, c.assunto])) : calados;
    if (!certos.length || (certos.length > 1 && en.tudo !== true && !area))
      return { ok: true, dados: { parados: (certos.length ? certos : calados).map((c) => c.texto), siga: 'Mostre o que está parado e pergunte qual volta (ou se volta tudo). Nada mudou ainda.' } };
    const voltaram: string[] = [];
    for (const c of certos) {
      const x = await this.preferencia.voltarAQuerer(e, c.id);
      if (!x) continue;
      voltaram.push(c.texto);
      await this.preferencia.anotar(e, { sinal: 'voltou_a_querer', onde: this.onde(e), assunto: x.escopo === 'caso' ? 'caso' : x.alvo, ref: x.escopo === 'caso' ? x.alvo : null });
    }
    return { ok: true, dados: { voltaram, siga: `Diga o que volta a chegar aqui.${pausa}` } };
  }

  private async ordens(e: EscopoDoMister): Promise<ResultadoDaFerramenta> {
    const o = await this.paraVoce.ordensNaTela(e);
    return {
      ok: true,
      dados: {
        parados: o.calados.map((c) => ({ oQue: c.texto, ate: c.ate ? diaEHora(new Date(c.ate)) : 'até a pessoa pedir para voltar' })),
        horarioDeFicarQuieto: o.quieto ? `das ${o.quieto.das} às ${o.quieto.as}` : 'desligado',
        ...(o.whatsapp.pausadoEm ? { avisosPausados: 'A pessoa respondeu PARAR AVISOS. Para voltar, é responder VOLTAR AVISOS.' } : {}),
        ondeMudar: 'Mister › Para você',
        siga: 'Diga o que está parado e o horário de ficar quieto, em poucas linhas.',
      },
    };
  }

  private async horario(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    if (typeof en.ligado !== 'boolean') return recusa('Diga em "ligado" se o horário de ficar quieto fica ligado (true) ou desligado (false).');
    if (en.ligado && (!dito(en.das) || !dito(en.ate))) return recusa('Falta a hora de começar ou a de terminar: pergunte em uma frase.');
    const q = await this.preferencia.salvarQuieto(e, { ligado: en.ligado, das: dito(en.das), as: dito(en.ate) });
    return {
      ok: true,
      dados: q
        ? {
            ligado: true,
            horario: `das ${q.das} às ${q.as}`,
            siga: 'Diga o horário e que, no fim dele, vai uma mensagem só com o que continua de pé. Dois avisos chegam a qualquer hora: o computador do Regem na loja parou de responder e um celular novo foi ligado ao Mister.',
          }
        : { ligado: false, siga: 'Diga que o horário de ficar quieto está desligado e os avisos chegam a qualquer hora.' },
    };
  }
}
