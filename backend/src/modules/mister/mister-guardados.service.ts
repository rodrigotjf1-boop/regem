import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { dataNoFuso, horaNoFuso, somarDias } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { areaDoAviso, ehArea } from './mister-areas';
import { fiscalPelaConexao } from './mister-avisos-fiscal';
import { conciliacaoPelaConexao } from './mister-avisos-recebiveis';
import { governoPelaConexao } from './mister-avisos-governo';
import { cozinhaPelaConexao } from './mister-avisos-cozinha';
import { prazosPelaConexao } from './mister-avisos-prazos';
import { pacotePelaConexao } from './mister-avisos-pacote';
import { taxasPelaConexao } from './mister-avisos-taxas';
import { aplicativosPelaConexao } from './mister-avisos-aplicativos';
import { reputacaoPelaConexao } from './mister-avisos-reputacao';
import { ehAvisoDaSaude, saudePelaConexao } from './mister-avisos-saude';
import { Destino, dentroDaJanelaDoWhatsapp, textoDoAviso } from './mister-avisos.regras';
import { contaPelaConexao, ehDeUmaConta, paraEstaPessoa, pixDaConta } from './mister-avisos-contas';
import { avisoPelaConexao } from './mister-avisos-notas-compra';
import { centralPelaConexao } from './mister-avisos-da-central';
import { agendaPelaConexao } from './mister-avisos-agenda';
import { leitorPelaConexao } from './mister-avisos-leitor';
import { manutencaoSemPergunta } from './mister-toques-da-manutencao';
import { comprasPelaConexao, ehAvisoDasCompras, leitorDoEscopo, oTextoDasCompras } from './mister-avisos-compras';
import { Entrega, avisosLigados, MisterAvisosService } from './mister-avisos.service';
import { MisterEntradaService, QuemTocou } from './mister-entrada.service';
import { EscopoDoMister, MisterFerramentasService } from './mister-ferramentas.service';
import { MODELO_DO_AVISO, MODELO_DO_OBRIGATORIO, ModeloDoMister, parametrosDoAviso } from './mister-modelos';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { BOTOES_DA_SEMANA, GuardadoNaNoite, PREFIXO_DA_SEMANA, TEXTOS_DA_SEMANA, textoDaSemana, textoDoFimDoSilencio } from './mister-para-voce';
import { AvisoDoBanco, MisterParaVoceService } from './mister-para-voce.service';
import { MisterPreferenciaService, Pessoa } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';
import { GUARDADA_NO_SILENCIO, Quieto, duracaoDoQuieto, estaQuieto, lerQuieto, minutosDesdeOFim } from './mister-silencio';
import { ehAvisoObrigatorio, GUARDADO_COM_O_MISTER_PARADO, MOTIVO_NA_TRILHA } from './mister-travas';
import { MisterTravasService } from './mister-travas.service';
import { pessoaVale } from './mister-vinculo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE FICOU GUARDADO E VOLTA (AG2, passos 1 e 2; mig 595). Três coisas, a cada minuto, só na nuvem:
//
//  1. O FIM DO HORÁRIO DE FICAR QUIETO: uma mensagem só, com o que ainda está de pé (o obrigatório primeiro) e os avisos das
//     regras da pessoa que esperaram. O que se resolveu no meio da noite não é contado. Nada a dizer, nada sai.
//  2. O "AGORA NÃO" que chegou na hora: o aviso volta, se ainda estiver aberto.
//  3. "O QUE EU GUARDEI ESTA SEMANA": segunda de manhã, só para quem está dentro das 24 horas do WhatsApp.
//
// O que entra em cada uma sai da MESMA régua da tela (`MisterParaVoceService.avisosDaPessoa`), com o acesso de agora: quem
// perdeu a loja ou a permissão durante a noite não recebe o que ficou guardado. Cada passo reserva a vez numa gravação
// condicional antes de mandar (V151): duas rotinas ao mesmo tempo não mandam duas vezes.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => ['42P01', '42703'].includes(e?.code) || ['42P01', '42703'].includes(e?.cause?.code);
const enderecoDaTela = () => `${String(process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/+$/, '')}/mister?parte=para-voce`;
/** O texto do aviso para esta pessoa: o de uma conta (C3) leva o valor só a quem o vê. O das compras (F5), também. */
const oTextoDela = (e: Pick<EscopoDoMister, 'nivel' | 'verValores' | 'permissoes' | 'presa' | 'lojaUnica'>, a: AvisoDoBanco): string =>
  oTextoDasCompras(paraEstaPessoa(textoDoAviso(a), a, { nivel: e.nivel, veValores: e.verValores }), a, leitorDoEscopo(e));

/** Até quanto tempo depois do fim do silêncio a mensagem ainda sai (a nuvem parada de madrugada), e as novas tentativas. */
export const FIM_VALE_MIN = 180;
const TENTA_DE_NOVO_MIN = 10;
/** A janela da mensagem da semana, na segunda-feira. */
const SEMANA = { das: '08:30', as: '11:30' } as const;
const LEMBRAR_A_AREA_DIAS = 30;

interface Ligado extends Pessoa {
  telefone: string;
  ultimaEntrada: string | Date | null;
}

@Injectable()
export class MisterGuardadosService implements OnModuleInit {
  private readonly logger = new Logger('MisterGuardados');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly paraVoce: MisterParaVoceService,
    private readonly avisos: MisterAvisosService,
    private readonly numero: MisterNumeroService,
    private readonly travas: MisterTravasService,
    private readonly preferencia: MisterPreferenciaService,
    @Optional() private readonly propostas?: MisterPropostasService,
    @Optional() private readonly entrada?: MisterEntradaService,
  ) {}

  onModuleInit(): void {
    this.travas.registrarGuardados((l, telefone) => this.mostrarNoToque(l, telefone));
    this.entrada?.registrarBotao(PREFIXO_DA_SEMANA, (id, quem) => this.responderASemana(id, quem));
  }

  // ONDE RODA: só na nuvem (as tabelas das ordens e do diário são só da nuvem, e o número do Mister também).
  @Cron(CronExpression.EVERY_MINUTE)
  async rotina(): Promise<void> {
    if (ehServidorLocal() || !avisosLigados() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta(new Date());
    } finally {
      this.rodando = false;
    }
  }

  /** Uma volta. `soDaEmpresa` é só dos testes. Cada parte por si: a falha de uma não segura as outras. */
  async volta(agora: Date, soDaEmpresa?: string): Promise<{ fins: number; voltaram: number; semana: number }> {
    const conta = { fins: 0, voltaram: 0, semana: 0 };
    const parte = async (nome: string, fazer: () => Promise<number>): Promise<number> => {
      try {
        return await fazer();
      } catch (e: any) {
        if (!semTabela(e)) this.logger.error(`${nome}: a volta falhou — ${e?.message ?? e}`, e?.stack);
        return 0;
      }
    };
    conta.fins = await parte('o fim do horário de ficar quieto', () => this.fimDoSilencio(agora, soDaEmpresa));
    conta.voltaram = await parte('o "agora não" que volta', () => this.voltarAFalar(agora, soDaEmpresa));
    conta.semana = await parte('o que guardei na semana', () => this.daSemana(agora, soDaEmpresa));
    return conta;
  }

  // ───────────────────────────── 1. o fim do horário de ficar quieto ─────────────────────────────

  private async fimDoSilencio(agora: Date, so?: string): Promise<number> {
    const hora = horaNoFuso(agora);
    const pessoas = linhas(
      await this.db.execute(sql`
        select f.tenant_id::text as "tenantId", f.colaborador_id::text as "colaboradorId", f.quieto_das as das, f.quieto_as as "as",
               g.telefone, g.ultima_entrada_em as "ultimaEntrada"
          from mister_preferencia f
          join mister_vinculo g on g.tenant_id = f.tenant_id and g.colaborador_id = f.colaborador_id
         where f.quieto_das is not null and g.ligado_em is not null and g.telefone is not null and g.pausado_em is null
           ${so ? sql`and f.tenant_id = ${so}::uuid` : sql``}`),
    );
    let sairam = 0;
    for (const p of pessoas) {
      const q = lerQuieto(p.das, p.as);
      const passou = q && minutosDesdeOFim(q, hora);
      if (!q || passou === null || passou > FIM_VALE_MIN) continue;
      const fim = new Date(Math.floor(agora.getTime() / 60_000) * 60_000 - passou * 60_000);
      try {
        if (await this.entregarOFim(p, q, fim, agora, passou)) sairam++;
      } catch (e: any) {
        this.logger.error(`o fim do horário de ficar quieto de uma pessoa da empresa ${p.tenantId} falhou — ${e?.message ?? e}`, e?.stack);
      }
    }
    return sairam;
  }

  private async entregarOFim(p: Ligado, q: Quieto, fim: Date, agora: Date, passou: number): Promise<boolean> {
    // A vez é de quem mudar a linha: o fim deste silêncio é tratado uma vez só, e o que já foi tratado não volta.
    const [antes] = linhas(
      await this.db.execute(sql`
        with antes as (select fim_em from mister_preferencia where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid for update)
        update mister_preferencia f set fim_em = greatest(clock_timestamp(), ${fim.toISOString()}::timestamptz)
          from antes
         where f.tenant_id = ${p.tenantId}::uuid and f.colaborador_id = ${p.colaboradorId}::uuid
           and (antes.fim_em is null or antes.fim_em < ${fim.toISOString()}::timestamptz)
        returning antes.fim_em as "fimEm"`),
    );
    if (!antes) return false;
    const inicio = new Date(fim.getTime() - duracaoDoQuieto(q) * 60_000);
    const desde = antes.fimEm && new Date(antes.fimEm) > inicio ? new Date(antes.fimEm) : inicio;
    const pronto = await this.montar(p, q, desde, agora);
    if (!pronto) return false;
    try {
      const linha = await this.travas.anotarFimDoSilencio(p);
      await this.mandar(p, agora, pronto, linha);
      await this.anotarNaTrilha(p, pronto.e, pronto.avisos, agora);
      return true;
    } catch (e: any) {
      this.logger.warn(`a mensagem do fim do horário de ficar quieto não saiu — ${e instanceof FalhaDoEnvioDoMister ? e.motivo : (e?.message ?? e)}`);
      // Nos primeiros minutos tenta de novo; depois, o que está aberto segue na tela.
      if (passou < TENTA_DE_NOVO_MIN)
        await this.db.execute(sql`
          update mister_preferencia set fim_em = ${antes.fimEm ? new Date(antes.fimEm).toISOString() : null}::timestamptz
           where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid`);
      return false;
    }
  }

  /** O que esperou entre os dois instantes e ainda vale dizer. Null quando não há nada (ou a pessoa não fala mais com o Mister). */
  private async montar(p: Ligado, q: Quieto, desde: Date, ate: Date): Promise<{ e: EscopoDoMister; texto: string; avisos: AvisoDoBanco[] } | null> {
    const e = await this.ferramentas.escopo(p.tenantId, p.colaboradorId, p.telefone);
    if (!e) return null;
    // Com o Mister parado, só os obrigatórios saem; o resto segue em Mister › Para você (as regras viram um recado lá).
    const parado = await this.travas.misterParado({ tenantId: p.tenantId, unidadeId: e.presa });
    const seguradas = linhas(
      await this.db.execute(sql`
        select distinct ref from mister_diario
         where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid and origem = 'aviso' and regra = 'silencio'
           and fase is distinct from 'resolveu' and ref is not null and em >= ${desde.toISOString()}::timestamptz and em <= ${ate.toISOString()}::timestamptz`),
    ).map((l) => String(l.ref));
    const avisos = seguradas.length ? (await this.paraVoce.avisosDaPessoa(e)).filter((a) => a.aberto && seguradas.includes(a.id) && (!parado || ehAvisoObrigatorio(a.tipo))) : [];
    avisos.sort((a, b) => Date.parse(a.abertoEm) - Date.parse(b.abertoEm) || (a.id < b.id ? -1 : 1));
    const regras = parado ? await this.regrasParaATela(p, desde, ate) : await this.regrasGuardadas(p, desde, ate);
    const texto = textoDoFimDoSilencio(
      avisos.map((a): GuardadoNaNoite => {
        const obrigatorio = ehAvisoObrigatorio(a.tipo);
        return { obrigatorio, texto: obrigatorio ? oTextoDela(e, a) : a.titulo, hora: horaNoFuso(new Date(a.abertoEm)) };
      }),
      regras,
      q,
      enderecoDaTela(),
    );
    return texto ? { e, texto, avisos } : null;
  }

  /** Os avisos das regras da própria pessoa que esperaram o horário de ficar quieto (a regra apagada no meio não fala). */
  private async regrasGuardadas(p: Pessoa, desde: Date, ate: Date): Promise<GuardadoNaNoite[]> {
    try {
      return linhas(
        await this.db.execute(sql`
          select v.texto, v.criado_em as em from mister_regra_envio v
            join mister_regra r on r.id = v.regra_id and r.tenant_id = v.tenant_id and r.situacao = 'ativa'
           where v.tenant_id = ${p.tenantId}::uuid and v.colaborador_id = ${p.colaboradorId}::uuid and v.resultado = ${GUARDADA_NO_SILENCIO}
             and v.criado_em >= ${desde.toISOString()}::timestamptz and v.criado_em <= ${ate.toISOString()}::timestamptz
           order by v.criado_em, v.id limit 50`),
      ).map((l) => ({ obrigatorio: false, texto: String(l.texto).split('\n')[0].replace(/\*/g, '').trim().slice(0, 200), hora: horaNoFuso(new Date(l.em)) }));
    } catch (e: any) {
      if (semTabela(e)) return [];
      throw e;
    }
  }

  /** Com o Mister parado, as regras que esperaram o silêncio não vão na mensagem: passam a aparecer em Mister › Para você. */
  private async regrasParaATela(p: Pessoa, desde: Date, ate: Date): Promise<GuardadoNaNoite[]> {
    await this.db
      .execute(sql`
        update mister_regra_envio set resultado = ${GUARDADO_COM_O_MISTER_PARADO}
         where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid and resultado = ${GUARDADA_NO_SILENCIO}
           and criado_em >= ${desde.toISOString()}::timestamptz and criado_em <= ${ate.toISOString()}::timestamptz`)
      .catch((e: any) => {
        if (!semTabela(e)) throw e;
      });
    return [];
  }

  /** Dentro das 24 horas, o texto inteiro; fora, o modelo da Meta — e o texto vem no toque. */
  private async mandar(p: Ligado, agora: Date, m: { e: EscopoDoMister; texto: string; avisos: AvisoDoBanco[] }, linha: string): Promise<void> {
    const guardar = { tenantId: p.tenantId, unidadeId: null, colaboradorId: p.colaboradorId, tipo: 'aviso' as const };
    if (await this.naJanela(p, agora)) {
      await this.numero.enviar(p.telefone, { texto: m.texto }, guardar);
      return;
    }
    const obrigatorio = m.avisos.find((a) => ehAvisoObrigatorio(a.tipo));
    const resumo = obrigatorio ? obrigatorio.titulo : 'guardei algumas coisas no seu horário de ficar quieto';
    const peloModelo = (modelo: ModeloDoMister) =>
      this.numero.enviarModelo(p.telefone, modelo, parametrosDoAviso(resumo, m.e.empresa), { tipo: 'trava', id: linha }, { ...guardar, texto: `Aviso do Mister: ${resumo}` });
    if (!obrigatorio) await peloModelo(MODELO_DO_AVISO);
    else
      await peloModelo(MODELO_DO_OBRIGATORIO).catch((e: any) => {
        if (e instanceof FalhaDoEnvioDoMister && e.motivo === 'modelo_nao_aprovado') return peloModelo(MODELO_DO_AVISO);
        throw e;
      });
  }

  private async naJanela(p: Ligado, agora: Date): Promise<boolean> {
    return (await this.numero.semJanela()) || dentroDaJanelaDoWhatsapp(p.ultimaEntrada ? new Date(p.ultimaEntrada) : null, agora.getTime());
  }

  /** A trilha de cada aviso que foi na mensagem: é por ela que o "Resolvido" chega a quem soube. */
  private async anotarNaTrilha(p: Ligado, e: EscopoDoMister, avisos: AvisoDoBanco[], agora: Date): Promise<void> {
    if (!avisos.length) return;
    const entrega: Entrega = { destino: e.nivel as Destino, fase: 'abriu', em: agora.toISOString(), ok: true, final: p.telefone.slice(-4), colaboradorId: p.colaboradorId, via: 'fim_do_silencio' };
    await this.db.execute(sql`
      update mister_aviso set entregas = entregas || ${JSON.stringify([entrega])}::jsonb
       where tenant_id = ${p.tenantId}::uuid and id in (${sql.join(avisos.map((a) => sql`${a.id}::uuid`), sql`, `)})`);
  }

  /** O toque em "Ver o que fazer" no modelo do fim do silêncio: o que ainda está de pé daquela noite. */
  private async mostrarNoToque(l: { tenantId: string; colaboradorId: string; em: Date }, telefone: string): Promise<boolean> {
    const pessoa = { tenantId: l.tenantId, colaboradorId: l.colaboradorId };
    const q = (await this.preferencia.ordens(pessoa)).quieto;
    const desde = new Date(l.em.getTime() - ((q ? duracaoDoQuieto(q) : 24 * 60) + FIM_VALE_MIN) * 60_000);
    const m = await this.montar({ ...pessoa, telefone, ultimaEntrada: new Date() }, q ?? { das: '—', as: '—' }, desde, l.em);
    if (!m && (await this.travas.misterParado(pessoa))) return true; // parado e sem obrigatório: o toque fica sem resposta
    await this.numero
      .enviar(telefone, { texto: m?.texto ?? `O que eu tinha guardado já se resolveu. Está tudo em ${enderecoDaTela()}` }, { tenantId: l.tenantId, unidadeId: null, colaboradorId: l.colaboradorId, tipo: 'aviso' })
      .catch((e: any) => this.logger.warn(`o que estava guardado não saiu no toque — ${e?.motivo ?? e?.message ?? e}`));
    return true;
  }

  // ───────────────────────────── 2. o "agora não" que volta ─────────────────────────────

  private async voltarAFalar(agora: Date, so?: string): Promise<number> {
    const voltaram = linhas(
      await this.db.execute(sql`
        update mister_calado set voltou_em = clock_timestamp()
         where id in (select id from mister_calado
                       where motivo = 'agora_nao' and ate is not null and ate <= ${agora.toISOString()}::timestamptz and desfeito_em is null and voltou_em is null
                         ${so ? sql`and tenant_id = ${so}::uuid` : sql``}
                       order by ate limit 100 for update skip locked)
        returning tenant_id::text as "tenantId", colaborador_id::text as "colaboradorId", escopo, alvo`),
    );
    let sairam = 0;
    for (const c of voltaram) {
      if (c.escopo !== 'caso') continue;
      try {
        if (await this.mandarOAviso(c, String(c.alvo), agora)) sairam++;
      } catch (e: any) {
        this.logger.warn(`o aviso ${c.alvo}, adiado, não voltou ao WhatsApp — ${e instanceof FalhaDoEnvioDoMister ? e.motivo : (e?.message ?? e)}`);
      }
    }
    return sairam;
  }

  private async ligado(p: Pessoa): Promise<Ligado | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        select telefone, ultima_entrada_em as "ultimaEntrada" from mister_vinculo
         where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid and ligado_em is not null and telefone is not null and pausado_em is null`),
    );
    return l ? { ...p, telefone: String(l.telefone), ultimaEntrada: l.ultimaEntrada ?? null } : null;
  }

  /** O aviso de novo, só a esta pessoa, se ainda estiver aberto e for dela — pedindo a vez como qualquer outro. */
  private async mandarOAviso(pessoa: Pessoa, avisoId: string, agora: Date): Promise<boolean> {
    const p = await this.ligado(pessoa);
    const e = p && (await this.ferramentas.escopo(p.tenantId, p.colaboradorId, p.telefone));
    if (!p || !e) return false;
    const a = (await this.paraVoce.avisosDaPessoa(e, avisoId)).find((x) => x.id === avisoId && x.aberto);
    if (!a) return false;
    const entrega: Entrega = { destino: e.nivel as Destino, fase: 'lembrou', em: agora.toISOString(), ok: false, final: p.telefone.slice(-4), colaboradorId: p.colaboradorId };
    const vez = await this.travas.pedirVez(
      {
        tenantId: p.tenantId,
        unidadeId: a.unidadeId,
        colaboradorId: p.colaboradorId,
        origem: 'aviso',
        assunto: a.tipo,
        ref: a.id,
        fase: 'lembrou',
        obrigatorio: ehAvisoObrigatorio(a.tipo),
        aviso: { telefone: p.telefone, ultimaEntrada: p.ultimaEntrada, empresa: e.empresa, presidente: e.nivel === 'presidente' },
      },
      agora,
    );
    const guardar = { tenantId: p.tenantId, unidadeId: a.unidadeId, colaboradorId: p.colaboradorId, tipo: 'aviso' as const };
    try {
      if (!vez.pode) entrega.motivo = MOTIVO_NA_TRILHA[vez.motivo];
      else if (await this.naJanela(p, agora)) {
        const proposta = e.nivel === 'presidente' ? await this.propostas?.propor({ id: a.id, tenantId: p.tenantId, unidadeId: a.unidadeId, tipo: a.tipo, chave: a.chave }) : null;
        // Notas de compra (N3), fiscal do restaurante (FR4), contas a pagar (C3), conciliação (CN5), agenda (O3) e manutenção (M4): pela conexão
        // por QR, sem os botões e com o lugar de responder — como quando o aviso abre.
        const inteiro = `Você pediu para eu voltar a falar disto:\n\n${oTextoDela(e, a)}${proposta ? `\n\n${proposta.pergunta}` : ''}`;
        const doAviso = proposta ? proposta.botoes : this.avisos.botoesDoAviso({ ...a, tenantId: p.tenantId }, e.nivel, e.colaboradorId, leitorDoEscopo(e));
        const semJanela = await this.numero.semJanela();
        const { texto, botoes } = ehAvisoDasCompras(a.tipo) ? comprasPelaConexao(inteiro, doAviso, semJanela) : ehAvisoDaSaude(a.tipo)
          ? saudePelaConexao(a, { texto: inteiro, botoes: doAviso }, semJanela)
          : ehDeUmaConta(a)
          ? contaPelaConexao(inteiro, doAviso, semJanela)
          : reputacaoPelaConexao(a, aplicativosPelaConexao(a, centralPelaConexao(a, cozinhaPelaConexao(a, manutencaoSemPergunta(a, pacotePelaConexao(a, prazosPelaConexao(a, governoPelaConexao(a, agendaPelaConexao(a, conciliacaoPelaConexao(a, leitorPelaConexao(a, fiscalPelaConexao(a, taxasPelaConexao(a, avisoPelaConexao(a, inteiro, doAviso, semJanela), semJanela), semJanela), semJanela), semJanela), semJanela), semJanela), semJanela), semJanela), { semJanela }), semJanela), semJanela), semJanela), semJanela);
        // Leitor de documentos (LD3): o papel que espera na caixa vai com o cartão inteiro, montado agora; o que já saiu dela não volta.
        const daCaixa = await this.avisos.papelDaCaixa(a, { tenantId: p.tenantId, colaboradorId: p.colaboradorId, telefone: p.telefone }, `Você pediu para eu voltar a falar disto: ${a.titulo}.`);
        if (daCaixa === null) entrega.motivo = 'saiu_da_caixa';
        else {
          await this.numero.enviar(p.telefone, daCaixa ? daCaixa.resposta : botoes.length ? { texto, botoes } : { texto }, daCaixa ? { ...guardar, texto: daCaixa.memoria } : guardar);
          entrega.ok = true;
        }
        // O Pix da conta, na mensagem seguinte, como o texto do aviso diz (a falha dele não desfaz o aviso).
        const pix = pixDaConta(a);
        if (pix) await this.numero.enviar(p.telefone, { texto: pix }).catch((err: any) => this.logger.warn(`o Pix do aviso ${a.id}, adiado, não saiu — ${err?.motivo ?? err?.message ?? err}`));
      } else {
        await this.numero.enviarModelo(p.telefone, MODELO_DO_AVISO, parametrosDoAviso(a.titulo, e.empresa), { tipo: 'aviso', id: a.id }, { ...guardar, texto: `Aviso do Mister: ${a.titulo}` });
        Object.assign(entrega, { ok: true, via: 'modelo' });
      }
    } catch (err: any) {
      entrega.motivo = err instanceof FalhaDoEnvioDoMister ? err.motivo : 'erro';
      this.logger.warn(`o aviso ${a.id}, adiado, não saiu — ${entrega.motivo}`);
    }
    await this.db.execute(sql`update mister_aviso set entregas = entregas || ${JSON.stringify([entrega])}::jsonb where id = ${a.id}::uuid and tenant_id = ${p.tenantId}::uuid`);
    return entrega.ok;
  }

  // ───────────────────────────── 3. o que guardei esta semana ─────────────────────────────

  private async daSemana(agora: Date, so?: string): Promise<number> {
    const dia = dataNoFuso(agora);
    const hora = horaNoFuso(agora);
    if (new Date(`${dia}T12:00:00Z`).getUTCDay() !== 1 || hora < SEMANA.das || hora > SEMANA.as) return 0;
    const semJanela = await this.numero.semJanela();
    const pessoas = linhas(
      await this.db.execute(sql`
        select g.tenant_id::text as "tenantId", g.colaborador_id::text as "colaboradorId", g.telefone, g.ultima_entrada_em as "ultimaEntrada"
          from mister_vinculo g
          join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          join empresa emp on emp.id = g.tenant_id
          left join mister_preferencia r on r.tenant_id = g.tenant_id and r.colaborador_id = g.colaborador_id
         where g.ligado_em is not null and g.telefone is not null and g.pausado_em is null and ${pessoaVale()}
           and r.guardei_em is distinct from ${dia}::date
           ${semJanela ? sql`` : sql`and g.ultima_entrada_em > ${new Date(agora.getTime() - 24 * 3_600_000).toISOString()}::timestamptz`}
           ${so ? sql`and g.tenant_id = ${so}::uuid` : sql``}
         order by g.tenant_id, g.colaborador_id limit 200`),
    ) as Ligado[];
    let sairam = 0;
    for (const p of pessoas) {
      try {
        if (await this.aSemanaDe(p, dia, hora, agora)) sairam++;
      } catch (e: any) {
        this.logger.warn(`a lista da semana de uma pessoa da empresa ${p.tenantId} não saiu — ${e instanceof FalhaDoEnvioDoMister ? e.motivo : (e?.message ?? e)}`);
      }
    }
    return sairam;
  }

  private async aSemanaDe(p: Ligado, dia: string, hora: string, agora: Date): Promise<boolean> {
    const ordens = await this.preferencia.ordens(p);
    // Ainda no horário de ficar quieto: espera (a janela vai até as 11:30).
    if (estaQuieto(ordens.quieto, hora)) return false;
    const [minha] = linhas(
      await this.db.execute(sql`
        insert into mister_preferencia (tenant_id, colaborador_id, guardei_em) values (${p.tenantId}::uuid, ${p.colaboradorId}::uuid, ${dia}::date)
        on conflict (tenant_id, colaborador_id) do update set guardei_em = excluded.guardei_em
         where mister_preferencia.guardei_em is distinct from excluded.guardei_em
        returning colaborador_id`),
    );
    if (!minha) return false;
    const e = await this.ferramentas.escopo(p.tenantId, p.colaboradorId, p.telefone);
    if (!e) return false;
    const desde = somarDias(dia, -7);
    const guardados = (await this.paraVoce.guardadosDaPessoa(e)).filter((c) => dataNoFuso(new Date(c.desde)) >= desde);
    const paradas = linhas(
      await this.db.execute(sql`
        select id::text as id, alvo from mister_calado
         where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid and escopo = 'area' and desfeito_em is null and voltou_em is null
           and (ate is null or ate > clock_timestamp()) and coalesce(lembrado_em, criado_em) < clock_timestamp() - make_interval(days => ${LEMBRAR_A_AREA_DIAS}::int)
         order by alvo`),
    ).filter((l) => ehArea(l.alvo));
    const texto = textoDaSemana(guardados.map((g) => ({ area: g.area ?? areaDoAviso(g.tipo), titulo: g.titulo })), paradas.map((l) => String(l.alvo)), enderecoDaTela());
    if (!texto) return false;
    const vez = await this.travas.pedirVez({ tenantId: p.tenantId, colaboradorId: p.colaboradorId, origem: 'relatorio', assunto: 'guardei_na_semana' }, agora);
    if (!vez.pode) return false;
    await this.numero.enviar(p.telefone, guardados.length ? { texto, botoes: BOTOES_DA_SEMANA } : { texto }, { tenantId: p.tenantId, unidadeId: null, colaboradorId: p.colaboradorId, tipo: 'aviso' });
    if (paradas.length)
      await this.db.execute(sql`update mister_calado set lembrado_em = clock_timestamp() where id in (${sql.join(paradas.map((l) => sql`${l.id}::uuid`), sql`, `)})`);
    return true;
  }

  /** "Nenhuma", "Uma fez" e "Ver a lista": o sinal de quem tocou e a resposta curta. */
  private async responderASemana(id: string, quem: QuemTocou): Promise<boolean> {
    const qual = id.slice(PREFIXO_DA_SEMANA.length);
    if (!['nenhuma', 'uma', 'lista'].includes(qual) || !quem.vinculos.length) return false;
    const sinal = qual === 'nenhuma' ? 'tudo_bem' : qual === 'uma' ? 'fez_falta' : 'tocou';
    for (const v of quem.vinculos) await this.preferencia.anotar(v, { sinal, onde: 'whatsapp', assunto: 'guardei_na_semana' });
    const texto = qual === 'nenhuma' ? TEXTOS_DA_SEMANA.nenhuma : qual === 'uma' ? TEXTOS_DA_SEMANA.umaFez(enderecoDaTela()) : TEXTOS_DA_SEMANA.verLista(enderecoDaTela());
    await this.numero.enviar(quem.telefone, { texto }).catch((e: any) => this.logger.warn(`a resposta da lista da semana não saiu — ${e?.motivo ?? e?.message ?? e}`));
    return true;
  }
}
