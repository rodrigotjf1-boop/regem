import { HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { podeAcessar, type Permissoes } from '../../../auth/permissoes';
import { aparelhoVale, esquecerAparelhos } from '../../../auth/sessao-do-app-do-mister';
import { encerrarSessao } from '../../../auth/sessao-encerrada';
import { dataNoFuso, horaNoFuso, somarDias } from '../../../common/data';
import { sqlUnidade } from '../../../common/filtro-unidade';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { RelatoriosService } from '../../relatorios/relatorios.service';
import { VIRADA_DO_DIA } from '../mister-analises';
import { MisterFerramentasService, type EscopoDoMister } from '../mister-ferramentas.service';
import { MisterNumeroService } from '../mister-numero.service';
import { MisterParaVoceService } from '../mister-para-voce.service';
import { primeiroNome } from '../mister.regras';
import { AppMisterEntradaService } from './app-mister-entrada.service';
import {
  aMesmaNoitePassada, ajustesDe, horaFalada, lerMudancaDosAjustes, NOME_DO_NIVEL, POLITICA, recusa, SEM_VER_VENDAS, sugestoesDoInicio, TEXTOS_DO_APP, trechosAteAgora, turnoNaTela,
  UUID, VENDAS_COM_ERRO, vendasNaTela, VERSAO_DO_ACEITE, type AjustesDoApp, type TurnoAgora, type VendasAteAgora,
} from './app-mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O APLICATIVO DO MISTER MOSTRA (App F1): quem é a pessoa, a tela inicial, as lojas, os ajustes, os celulares e a saída. Tudo sai do
// mesmo escopo da conversa: as lojas e os valores que ela vê aqui são os que o Mister diria a ela. Nenhuma conta de venda nasce aqui.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const iso = (v: unknown): string | null => (v ? new Date(v as any).toISOString() : null);
const PEDE_VOCE_NO_INICIO = 3;
const LOJAS_POR_VEZ = 4;
/** O id de uma mensagem do Mister na conversa (`mister-tela.ts`): a resposta de uma pergunta, o que a tela guardou, ou o que ele mandou ao WhatsApp. */
const MENSAGEM = /^(?:([rt]):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(e):[0-9a-f]{32})$/;
const ONDE_ESTA: Record<string, SQL> = {
  r: sql`select id::text as id, tenant_id, colaborador_id from mister_pergunta`,
  t: sql`select id::text as id, tenant_id, colaborador_id from mister_tela where de = 'mister'`,
  e: sql`select md5(wamid) as id, tenant_id, colaborador_id from mister_enviada`,
};

@Injectable()
export class AppMisterService {
  private readonly logger = new Logger('AppDoMister');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly paraVoce: MisterParaVoceService,
    private readonly ferramentas: MisterFerramentasService,
    private readonly relatorios: RelatoriosService,
    private readonly numero: MisterNumeroService,
    private readonly entrada: AppMisterEntradaService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  private async pessoa(user: AuthUser): Promise<{ aceitouEm: string | null; aceite: string | null; ajustes: unknown }> {
    const [p] = linhas(await this.db.execute(sql`select aceite_versao as aceite, aceitou_em as em, ajustes from app_mister_pessoa where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${user.colaboradorId}::uuid`));
    return { aceite: p?.aceite ?? null, aceitouEm: p?.aceite === VERSAO_DO_ACEITE ? iso(p.em) : null, ajustes: p?.ajustes ?? {} };
  }

  // ───────────────────────────── quem é ─────────────────────────────

  async eu(user: AuthUser) {
    const e = await this.paraVoce.escopo(user);
    const [p, n, [a]] = await Promise.all([
      this.pessoa(user),
      this.numero.ler(),
      this.db.execute(sql`select id::text as id, nome, criado_em as desde from app_mister_aparelho where id = ${user.celularDoMister}::uuid and tenant_id = ${user.tenantId}::uuid`).then(linhas),
    ]);
    return {
      nome: primeiroNome(e.nome),
      nivel: e.nivel,
      nivelNome: NOME_DO_NIVEL[e.nivel],
      empresa: e.empresa,
      lojas: e.lojas.map((l) => ({ id: l.id, nome: l.nome })),
      podeTodas: podeTodas(e),
      verValores: e.verValores,
      pinPendente: !!e.pinPendente,
      aceitouEm: p.aceitouEm,
      versaoDoAceite: VERSAO_DO_ACEITE,
      misterNoAr: n.ligado,
      politica: POLITICA,
      suporteUrl: null,
      ajustes: ajustesDe(p.ajustes, idsDe(e), podeTodas(e)),
      aparelho: a ? { id: a.id, nome: a.nome, desde: iso(a.desde) } : null,
    };
  }

  /** O aceite da inteligência artificial, com a versão que a pessoa leu. */
  async aceite(user: AuthUser, dto: any): Promise<{ aceitouEm: string }> {
    if (dto?.versao !== VERSAO_DO_ACEITE) throw recusa(HttpStatus.CONFLICT, 'O texto mudou. Leia de novo antes de aceitar.', 'ACEITE_MUDOU');
    const [p] = linhas(
      await this.db.execute(sql`
        insert into app_mister_pessoa as x (tenant_id, colaborador_id, aceite_versao, aceitou_em)
        values (${user.tenantId}::uuid, ${user.colaboradorId}::uuid, ${VERSAO_DO_ACEITE}, clock_timestamp())
        on conflict (tenant_id, colaborador_id) do update
           set aceitou_em = case when x.aceite_versao = excluded.aceite_versao then x.aceitou_em else excluded.aceitou_em end, aceite_versao = excluded.aceite_versao, atualizado_em = clock_timestamp()
        returning aceitou_em as em`),
    );
    return { aceitouEm: iso(p.em)! };
  }

  /** Sem o aceite, nenhuma rota da conversa responde. */
  async exigirAceite(user: AuthUser): Promise<void> {
    if (!(await this.pessoa(user)).aceitouEm) throw recusa(HttpStatus.FORBIDDEN, TEXTOS_DO_APP.faltaOAceite, 'FALTA_O_ACEITE');
  }

  async ajustes(user: AuthUser, dto: unknown): Promise<AjustesDoApp> {
    const e = await this.paraVoce.escopo(user);
    const mudou = lerMudancaDosAjustes(dto, idsDe(e), podeTodas(e));
    // Só as chaves que mudaram, juntadas no banco: dois celulares mexendo ao mesmo tempo não apagam o ajuste um do outro (V82).
    const [p] = linhas(
      await this.db.execute(sql`
        insert into app_mister_pessoa as x (tenant_id, colaborador_id, ajustes) values (${user.tenantId}::uuid, ${user.colaboradorId}::uuid, ${JSON.stringify(mudou)}::jsonb)
        on conflict (tenant_id, colaborador_id) do update set ajustes = x.ajustes || excluded.ajustes, atualizado_em = clock_timestamp()
        returning ajustes`),
    );
    return ajustesDe(p.ajustes, idsDe(e), podeTodas(e));
  }

  // ───────────────────────────── a tela inicial ─────────────────────────────

  /** A loja pedida, entre as que a pessoa vê. `atual` nulo = sem filtro (todas, ou a única). */
  private loja(e: EscopoDoMister, dita: unknown): { atual: string | null; loja: { id: string; nome: string } | null } {
    if (e.semLoja) throw recusa(HttpStatus.FORBIDDEN, 'O seu cadastro não está ligado a uma loja. Peça ao presidente para acertar.', 'SEM_LOJA');
    const so = e.lojas.length === 1 ? e.lojas[0] : null;
    if (so && (dita === undefined || dita === '' || dita === 'todas' || dita === so.id)) return { atual: e.lojaUnica ? null : so.id, loja: { id: so.id, nome: so.nome } };
    if (!so && (dita === undefined || dita === '' || dita === 'todas')) return { atual: null, loja: null };
    const l = e.lojas.find((x) => x.id === dita);
    if (!l) throw recusa(HttpStatus.BAD_REQUEST, 'Não achei esta loja. Escolha a loja de novo.', 'LOJA');
    return { atual: l.id, loja: { id: l.id, nome: l.nome } };
  }

  async inicio(user: AuthUser, dita: unknown) {
    const e = await this.paraVoce.escopo(user);
    const { atual, loja } = this.loja(e, dita);
    const agora = new Date();
    const [pede, vendas, turno] = await Promise.all([
      this.paraVoce.daTela(user, { situacao: 'espera', loja: atual ?? '' }),
      this.vendas(e, atual, agora, true),
      this.turno(e, atual),
    ]);
    const ve = (chave: keyof Permissoes) => e.nivel === 'presidente' || podeAcessar(e.permissoes, chave);
    return {
      lidoEm: agora.toISOString(),
      loja,
      pedeVoce: { total: pede.contagens.espera, itens: pede.itens.slice(0, PEDE_VOCE_NO_INICIO) },
      vendas,
      turno,
      sugestoes: sugestoesDoInicio({ presidente: e.nivel === 'presidente', vendas: ve('relatorios_vendas'), escala: ve('escalas'), estoque: ve('estoque') }),
    };
  }

  async lojas(user: AuthUser) {
    const e = await this.paraVoce.escopo(user);
    const agora = new Date();
    const pede = (await this.paraVoce.daTela(user, { situacao: 'espera' })).itens;
    const fora: { id: string; nome: string; vendas: VendasAteAgora; pedeVoce: number; turnoAberto: boolean }[] = [];
    for (let i = 0; i < e.lojas.length; i += LOJAS_POR_VEZ)
      fora.push(
        ...(await Promise.all(
          e.lojas.slice(i, i + LOJAS_POR_VEZ).map(async (l) => {
            const atual = e.lojaUnica ? null : l.id;
            const [vendas, turno] = await Promise.all([this.vendas(e, atual, agora, false), this.turno(e, atual)]);
            return { id: l.id, nome: l.nome, vendas, pedeVoce: pede.filter((x) => (e.lojaUnica ? true : x.unidadeId === l.id)).length, turnoAberto: turno.situacao === 'aberto' };
          }),
        )),
      );
    return { lidoEm: agora.toISOString(), lojas: fora };
  }

  /**
   * As vendas de hoje até este minuto, pela conta oficial (a do Painel e a que o Mister diz), e as do mesmo dia da semana passada até a
   * mesma hora. Na loja que fecha de madrugada, o dia começa às 6h, como nas respostas do Mister.
   */
  private async vendas(e: EscopoDoMister, atual: string | null, agora: Date, comparar: boolean): Promise<VendasAteAgora> {
    if (e.nivel !== 'presidente' && !podeAcessar(e.permissoes, 'relatorios_vendas')) return SEM_VER_VENDAS;
    try {
      const conta = await this.ferramentas.diasDaLoja(e, atual);
      const t = trechosAteAgora(conta.hoje, dataNoFuso(agora), horaNoFuso(agora), conta.madrugada ? VIRADA_DO_DIA : 0);
      const somar = async (p: { de: string; ate: string }) => {
        const l = await this.relatorios.linhasDaVendaOficial(e.tenantId, p.de, p.ate, atual);
        return { vendas: l.reduce((s, x) => s + Number(x.qtd), 0), centavos: l.reduce((s, x) => s + Math.round(Number(x.fat) * 100), 0) };
      };
      const [hoje, antes] = await Promise.all([somar(t.agora), comparar && e.verValores ? somar(t.antes) : null]);
      const ate = horaFalada(agora);
      return vendasNaTela({
        ate, ...hoje, verValores: e.verValores,
        antes: antes && (antes.vendas || hoje.vendas) ? { rotulo: `${aMesmaNoitePassada(somarDias(conta.hoje, -7))} até ${ate}`, ...antes } : null,
      });
    } catch (err: any) {
      this.logger.warn(`as vendas da tela inicial não foram lidas — ${err?.code ?? err?.message ?? err}`);
      return VENDAS_COM_ERRO;
    }
  }

  private async turno(e: EscopoDoMister, atual: string | null): Promise<TurnoAgora> {
    try {
      const [t] = linhas(
        await this.db.execute(sql`select count(*)::int as n, min(s.aberta_em) as desde from caixa_sessao s where s.tenant_id = ${e.tenantId}::uuid and s.status = 'aberta' ${sqlUnidade('s.unidade_id', atual)}`),
      );
      return turnoNaTela(Number(t?.n ?? 0), t?.desde ? new Date(t.desde) : null);
    } catch (err: any) {
      this.logger.warn(`os caixas da tela inicial não foram lidos — ${err?.code ?? err?.message ?? err}`);
      return { situacao: 'erro', abertos: 0, desde: null, frase: 'Não consegui ler os caixas agora' };
    }
  }

  // ───────────────────────────── denunciar ─────────────────────────────

  /** "Denunciar esta resposta": só uma mensagem do Mister para esta pessoa. Fica o id e o motivo, nunca o texto. */
  async denunciar(user: AuthUser, dto: any): Promise<{ ok: true }> {
    const m = typeof dto?.mensagem === 'string' ? MENSAGEM.exec(dto.mensagem) : null;
    const motivo = typeof dto?.motivo === 'string' ? dto.motivo.replace(/\s+/g, ' ').trim() : '';
    if (!m) throw recusa(HttpStatus.BAD_REQUEST, 'Não achei esta resposta. Atualize a conversa.', 'MENSAGEM');
    if (!motivo || motivo.length > 500) throw recusa(HttpStatus.BAD_REQUEST, 'Escreva o motivo, com até 500 letras.', 'MOTIVO');
    const [achou] = linhas(
      await this.db.execute(sql`
        select 1 from (${ONDE_ESTA[m[1] ?? m[2]]}) x where x.tenant_id = ${user.tenantId}::uuid and x.colaborador_id = ${user.colaboradorId}::uuid and x.id = ${m[0].slice(2)} limit 1`),
    );
    if (!achou) throw recusa(HttpStatus.NOT_FOUND, 'Não achei esta resposta. Atualize a conversa.', 'MENSAGEM');
    await this.db.execute(sql`
      insert into app_mister_denuncia (tenant_id, colaborador_id, mensagem, motivo) values (${user.tenantId}::uuid, ${user.colaboradorId}::uuid, ${dto.mensagem}, ${motivo})
      on conflict (tenant_id, colaborador_id, mensagem) do update set motivo = excluded.motivo, criado_em = clock_timestamp()`);
    return { ok: true };
  }

  // ───────────────────────────── os celulares ─────────────────────────────

  async aparelhos(user: AuthUser) {
    const lidos = linhas(
      await this.db.execute(sql`
        select a.id::text as id, a.nome, a.sistema, a.criado_em as desde, a.usado_em as "usadoEm"
          from app_mister_aparelho a join mister_vinculo v on ${aparelhoVale()}
         where a.tenant_id = ${user.tenantId}::uuid and a.colaborador_id = ${user.colaboradorId}::uuid order by a.usado_em desc, a.id`),
    );
    return { aparelhos: lidos.map((a) => ({ id: a.id, nome: a.nome, sistema: a.sistema, desde: iso(a.desde), usadoEm: iso(a.usadoEm), este: a.id === user.celularDoMister })) };
  }

  async desligar(user: AuthUser, id: string): Promise<{ ok: true }> {
    await desligarCelular(this.db, { tenantId: user.tenantId, id, colaboradorId: user.colaboradorId, por: 'pessoa' });
    await this.auditar(user, 'app_mister_desligou_celular', id);
    return { ok: true };
  }

  /** Sair: este celular, nesta empresa. A entrada de agora deixa de valer na hora. */
  async sair(user: AuthUser, token: unknown): Promise<{ ok: true }> {
    await desligarCelular(this.db, { tenantId: user.tenantId, id: String(user.celularDoMister), colaboradorId: user.colaboradorId, por: 'pessoa' }).catch((e: any) => {
      if (e?.getStatus?.() !== 404) throw e;
    });
    if (token) await encerrarSessao(this.db, token).catch((e: any) => this.logger.warn(`a saída não foi gravada como encerrada — ${e?.code ?? e?.message ?? e}`));
    await this.auditar(user, 'app_mister_saiu', String(user.celularDoMister));
    return { ok: true };
  }

  /** Apaga o que o aplicativo guarda da pessoa nesta empresa. A conversa com o Mister e o WhatsApp dela continuam. */
  async excluirConta(user: AuthUser, dto: any): Promise<{ ok: true }> {
    if (dto?.confirmo !== 'excluir') throw recusa(HttpStatus.BAD_REQUEST, 'Escreva "excluir" para confirmar.', 'CONFIRME');
    const dela = sql`tenant_id = ${user.tenantId}::uuid and colaborador_id = ${user.colaboradorId}::uuid`;
    const numeros = await this.db.transaction(async (tx: any) => {
      const a = linhas(await tx.execute(sql`delete from app_mister_aparelho where ${dela} returning telefone`));
      await tx.execute(sql`delete from app_mister_pessoa where ${dela}`);
      await tx.execute(sql`delete from app_mister_denuncia where ${dela}`);
      return [...new Set(a.map((x) => String(x.telefone)))];
    });
    esquecerAparelhos();
    await this.entrada.esquecerNumeros(numeros);
    await this.auditar(user, 'app_mister_excluiu_conta', user.colaboradorId);
    return { ok: true };
  }

  private async auditar(user: AuthUser, acao: string, entidadeId: string): Promise<void> {
    await this.auditoria?.registrar({ tenantId: user.tenantId, atorId: user.colaboradorId, atorPerfil: user.categoria, tipo: 'config', acao, entidadeTipo: 'app_mister_aparelho', entidadeId, origem: 'app' });
  }
}

const podeTodas = (e: EscopoDoMister): boolean => e.lojas.length > 1;
const idsDe = (e: EscopoDoMister): string[] => e.lojas.map((l) => l.id);

/** Desliga um celular da empresa. Com `colaboradorId`, só se for dessa pessoa. Não achou: 404, sem dizer de quem é. */
export async function desligarCelular(db: DrizzleDB, o: { tenantId: string; id: string; colaboradorId: string | null; por: 'pessoa' | 'presidente' | 'dms' }): Promise<{ colaboradorId: string; nome: string }> {
  const [a] = UUID.test(o.id)
    ? linhas(
        await db.execute(sql`
          update app_mister_aparelho set desligado_em = clock_timestamp(), desligado_por = ${o.por}, desafio_hash = null, desafio_ate = null
           where id = ${o.id}::uuid and tenant_id = ${o.tenantId}::uuid and desligado_em is null ${o.colaboradorId ? sql`and colaborador_id = ${o.colaboradorId}::uuid` : sql``}
          returning colaborador_id::text as "colaboradorId", nome`),
      )
    : [];
  if (!a) throw recusa(HttpStatus.NOT_FOUND, 'Este celular já não está ligado.', 'CELULAR');
  esquecerAparelhos();
  return { colaboradorId: a.colaboradorId, nome: a.nome };
}
