import { HttpStatus, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Cron } from '@nestjs/schedule';
import { randomBytes, randomInt } from 'crypto';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { perfilPadrao, type Permissoes } from '../../../auth/permissoes';
import { aparelhoVale, assinarSessaoDoApp, esquecerAparelhos, SESSAO_DO_APP_VALE_S } from '../../../auth/sessao-do-app-do-mister';
import { appDoMisterLigado } from '../../../common/app-do-mister';
import { ehServidorLocal } from '../../../common/modo';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { formasDaChaveTelefone } from '../../../common/telefone-chave';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { foraDaEmpresa } from '../../../db/pool-com-empresa';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { ModuloService } from '../../modulo/modulo.service';
import { MisterEntradaService } from '../mister-entrada.service';
import { MisterFerramentasService } from '../mister-ferramentas.service';
import { MisterNumeroService } from '../mister-numero.service';
import { numeroParaMostrar, pessoaVale } from '../mister-vinculo.service';
import type { NivelDoMister } from '../mister-agente.regras';
import { soDigitos } from '../mister.regras';
import {
  assinaturaVale, CELULARES_POR_PESSOA, chaveDoCelular, CODIGO_VALE_MIN, CODIGOS_POR_DIA, CODIGOS_POR_HORA, DE_NOVO_EM_S, DESAFIO_VALE_S, DIAS_SEM_ABRIR, ehAFraseDaEntrada,
  FRASE_DA_ENTRADA, lerCelular, mesmoResumo, NOME_DO_NIVEL, numeroDoCelular, recusa, resumoDoCodigo, resumoDoDesafio, TENTATIVAS_POR_CODIGO, TEXTOS_DO_APP, UUID,
} from './app-mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ENTRADA NO APLICATIVO DO MISTER (App F1, mig 674; `docs/plano-app-mister.md`).
//
//  1. A pessoa escreve o número do celular. A resposta é sempre a mesma: quem não fala com o Mister não fica sabendo de nada, e
//     quem usa não é revelado a ninguém.
//  2. O código vai pelo WhatsApp do Mister. Fora das 24 horas da Meta, vai pelo modelo de código; sem ele aprovado, espera a pessoa
//     escrever ao Mister (o aplicativo mostra o link) e sai na hora.
//  3. Com o código certo, o celular entrega a chave pública dele. Daí em diante ele prova que é ele assinando um desafio, de meia em
//     meia hora, e a cada vez a pessoa, a empresa e o perfil são conferidos de novo no banco.
//
// O número, o código e o aparelho são do TELEFONE: estas rotas não têm empresa no pedido, e nenhuma delas roda no caminho da
// separação por empresa.

const MODULO = 'mister';
const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => ['42P01', '42703'].includes(e?.code ?? e?.cause?.code);

interface PessoaDoNumero {
  tenantId: string;
  colaboradorId: string;
  telefone: string;
  nivel: NivelDoMister;
  unidadeId: string | null;
  empresa: string;
  liberado: boolean;
  janela: boolean;
}

@Injectable()
export class AppMisterEntradaService implements OnModuleInit {
  private readonly logger = new Logger('AppDoMister');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly jwt: JwtService,
    private readonly numero: MisterNumeroService,
    private readonly modulos: ModuloService,
    private readonly entrada: MisterEntradaService,
    private readonly ferramentas: MisterFerramentasService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  onModuleInit(): void {
    this.entrada.registrarEntradaNoApp((telefone, texto) => this.escreveuAoMister(telefone, texto));
  }

  // ───────────────────────────── 1. o número ─────────────────────────────

  async entrar(dto: any) {
    await this.exigirNoAr();
    const telefone = numeroDoCelular(dto?.telefone);
    if (!telefone) throw recusa(HttpStatus.BAD_REQUEST, TEXTOS_DO_APP.numero, 'NUMERO');
    // O teto é conferido na MESMA instrução que grava, com os pedidos deste número um de cada vez (V98).
    const pedido = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`app-mister:${telefone}`}), 0)`);
        const [p] = linhas(
          await tx.execute(sql`
            insert into app_mister_codigo (telefone, vence_em)
            select ${telefone}, clock_timestamp() + make_interval(mins => ${CODIGO_VALE_MIN})
             where (select count(*) from app_mister_codigo where telefone = ${telefone} and criado_em > clock_timestamp() - interval '1 hour') < ${CODIGOS_POR_HORA}
               and (select count(*) from app_mister_codigo where telefone = ${telefone} and criado_em > clock_timestamp() - interval '24 hours') < ${CODIGOS_POR_DIA}
            returning id::text as id`),
        );
        return p ? String(p.id) : null;
      }),
    );
    if (!pedido) throw recusa(HttpStatus.TOO_MANY_REQUESTS, TEXTOS_DO_APP.pediuDemais, 'DEMAIS');
    // Sem esperar: o tempo da resposta também não pode dizer se o número é de alguém.
    void this.mandar(pedido).catch((e: any) => this.logger.error(`o código da entrada não saiu — ${e?.code ?? e?.message ?? e}`));
    const n = numeroParaMostrar(await this.numero.ler());
    return {
      pedido,
      final: telefone.slice(-4),
      valeSegundos: CODIGO_VALE_MIN * 60,
      deNovoEmSegundos: DE_NOVO_EM_S,
      conversa: n ? `https://wa.me/${soDigitos(n)}?text=${encodeURIComponent(FRASE_DA_ENTRADA)}` : null,
    };
  }

  private async exigirNoAr(): Promise<void> {
    if (!appDoMisterLigado() || !(await this.numero.ler()).ligado) throw recusa(HttpStatus.CONFLICT, TEXTOS_DO_APP.foraDoAr, 'FORA_DO_AR');
  }

  /** As pessoas que falam com o Mister por este número, com o módulo ligado. `liberado`: a DMS liberou o aplicativo para a empresa. */
  private async pessoasDoNumero(telefone: string): Promise<PessoaDoNumero[]> {
    const todas = linhas(
      await this.db.execute(sql`
        select g.tenant_id::text as "tenantId", g.colaborador_id::text as "colaboradorId", g.telefone, coalesce(p.nivel, f.categoria::text) as nivel,
               c.unidade_id::text as "unidadeId", emp.nome as empresa, coalesce(x.liberado, false) as liberado,
               coalesce(g.ultima_entrada_em > now() - interval '23 hours 55 minutes', false) as janela
          from mister_vinculo g
          join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          join empresa emp on emp.id = g.tenant_id
          left join app_mister_empresa x on x.tenant_id = g.tenant_id
         where g.telefone in (${sql.join(formasDaChaveTelefone(telefone).map((t) => sql`${t}`), sql`, `)}) and g.ligado_em is not null and ${pessoaVale()}
         order by emp.nome, emp.id`),
    ) as PessoaDoNumero[];
    const vivas: PessoaDoNumero[] = [];
    for (const v of todas) if (await this.modulos.ativo(v.tenantId, v.unidadeId, MODULO)) vivas.push(v);
    return vivas;
  }

  // ───────────────────────────── 2. o código no WhatsApp ─────────────────────────────

  /**
   * Manda o código deste pedido. O código nasce AQUI, na hora de sair, e só o resumo dele é gravado: a gravação condicional deixa
   * um envio só por pedido. Não saiu: o pedido volta a esperar a pessoa escrever ao Mister.
   */
  async mandar(pedido: string): Promise<'enviado' | 'esperando' | 'sem_dono' | 'nada'> {
    const [p] = linhas(await this.db.execute(sql`select telefone from app_mister_codigo where id = ${pedido}::uuid and situacao in ('pedido', 'esperando') and vence_em > clock_timestamp()`));
    if (!p) return 'nada';
    const pessoas = await this.pessoasDoNumero(String(p.telefone));
    if (!pessoas.length) {
      await this.db.execute(sql`update app_mister_codigo set situacao = 'sem_dono' where id = ${pedido}::uuid and situacao in ('pedido', 'esperando')`);
      return 'sem_dono';
    }
    const para = (pessoas.find((x) => x.janela) ?? pessoas[0]).telefone;
    const porTexto = pessoas.some((x) => x.janela) || (await this.numero.semJanela());
    const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const resumo = resumoDoCodigo(pedido, codigo);
    const [minha] = linhas(
      await this.db.execute(sql`
        update app_mister_codigo
           set situacao = 'enviado', codigo_hash = ${resumo}, enviado_em = clock_timestamp(), vence_em = clock_timestamp() + make_interval(mins => ${CODIGO_VALE_MIN})
         where id = ${pedido}::uuid and situacao in ('pedido', 'esperando') and vence_em > clock_timestamp() returning id`),
    );
    if (!minha) return 'nada';
    try {
      if (porTexto) await this.numero.enviar(para, { texto: TEXTOS_DO_APP.codigo(codigo) });
      else await this.numero.enviarCodigoPeloModelo(para, codigo);
      return 'enviado';
    } catch (e: any) {
      await this.db.execute(sql`
        update app_mister_codigo set situacao = 'esperando', codigo_hash = null, enviado_em = null
         where id = ${pedido}::uuid and situacao = 'enviado' and codigo_hash = ${resumo}`);
      // Sem o modelo aprovado, esperar a pessoa escrever é o caminho normal; o resto merece o aviso.
      if (e?.motivo !== 'modelo_nao_aprovado') this.logger.warn(`o código da entrada espera a pessoa escrever ao Mister (${e?.motivo ?? e?.code ?? 'falha no envio'})`);
      return 'esperando';
    }
  }

  /**
   * A pessoa escreveu ao Mister pelo WhatsApp: a janela de 24 horas está aberta, e o código que esperava sai agora. Devolve `true`
   * quando a mensagem era só para isto (a frase do link da entrada); o resto segue para o Mister, com o código mandado à parte.
   */
  async escreveuAoMister(telefone: string, texto: string): Promise<boolean> {
    if (!appDoMisterLigado()) return false;
    const eAFrase = ehAFraseDaEntrada(texto);
    const chave = numeroDoCelular(telefone);
    const [p] = chave
      ? linhas(
          await this.db.execute(sql`
            select id::text as id from app_mister_codigo
             where telefone = ${chave} and situacao in ('pedido', 'esperando') and vence_em > clock_timestamp() order by criado_em desc limit 1`),
        )
      : [];
    if (!p && !eAFrase) return false;
    await this.db.execute(sql`update mister_vinculo set ultima_entrada_em = now() where telefone = ${telefone} and ligado_em is not null`);
    const mandou = p ? await this.mandar(String(p.id)) : 'nada';
    if (eAFrase && mandou !== 'enviado') {
      // O código já tinha saído (ela tocou no link por garantia), ou não há pedido: diz o que fazer, sem outro código.
      const [jaSaiu] = chave ? linhas(await this.db.execute(sql`select 1 from app_mister_codigo where telefone = ${chave} and situacao = 'enviado' and vence_em > clock_timestamp() limit 1`)) : [];
      if (!jaSaiu) await this.numero.enviar(telefone, { texto: TEXTOS_DO_APP.semPedido });
    }
    return eAFrase;
  }

  // ───────────────────────────── 3. o código e a chave do celular ─────────────────────────────

  async codigo(dto: any) {
    await this.exigirNoAr();
    const chave = chaveDoCelular(dto?.chavePublica);
    const celular = lerCelular(dto?.aparelho);
    if (!chave || !celular) throw recusa(HttpStatus.BAD_REQUEST, TEXTOS_DO_APP.aparelho, 'APARELHO');
    const pedido = typeof dto?.pedido === 'string' && UUID.test(dto.pedido) ? dto.pedido.toLowerCase() : null;
    if (!pedido) throw recusa(HttpStatus.GONE, TEXTOS_DO_APP.codigoVencido, 'CODIGO_VENCIDO');
    const digitado = typeof dto?.codigo === 'string' ? dto.codigo.replace(/\D/g, '') : '';

    // A tentativa é gasta na MESMA instrução que confere o teto (V98). O número sem dono e o código que ainda não saiu gastam igual:
    // a resposta não diz qual é qual.
    const [t] = linhas(
      await this.db.execute(sql`
        update app_mister_codigo set tentativas = tentativas + 1
         where id = ${pedido}::uuid and situacao in ('pedido', 'esperando', 'enviado', 'sem_dono') and vence_em > clock_timestamp() and tentativas < ${TENTATIVAS_POR_CODIGO}
        returning telefone, situacao, codigo_hash as resumo, tentativas`),
    );
    if (!t) throw recusa(HttpStatus.GONE, TEXTOS_DO_APP.codigoVencido, 'CODIGO_VENCIDO');
    if (t.situacao !== 'enviado' || !/^\d{6}$/.test(digitado) || !mesmoResumo(t.resumo, resumoDoCodigo(pedido, digitado))) {
      const restam = TENTATIVAS_POR_CODIGO - Number(t.tentativas);
      if (restam > 0) throw recusa(HttpStatus.BAD_REQUEST, TEXTOS_DO_APP.codigoErrado(restam), 'CODIGO_ERRADO', { restam });
      await this.db.execute(sql`update app_mister_codigo set situacao = 'errado' where id = ${pedido}::uuid and situacao <> 'usado'`);
      throw recusa(HttpStatus.GONE, TEXTOS_DO_APP.codigoVencido, 'CODIGO_VENCIDO');
    }

    const pessoas = (await this.pessoasDoNumero(String(t.telefone))).filter((x) => x.liberado);
    const entrou = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const [meu] = linhas(await tx.execute(sql`update app_mister_codigo set situacao = 'usado', usado_em = clock_timestamp() where id = ${pedido}::uuid and situacao = 'enviado' returning id`));
        if (!meu) return null;
        const aparelhos = new Map<string, string>();
        for (const x of pessoas) {
          // Uma entrada de cada vez por pessoa: o teto de celulares se conta depois que a outra terminou.
          await tx.execute(sql`select 1 from mister_vinculo where tenant_id = ${x.tenantId}::uuid and colaborador_id = ${x.colaboradorId}::uuid for update`);
          await tx.execute(sql`
            update app_mister_aparelho set desligado_em = clock_timestamp(), desligado_por = 'trocou', desafio_hash = null, desafio_ate = null
             where tenant_id = ${x.tenantId}::uuid and colaborador_id = ${x.colaboradorId}::uuid and desligado_em is null and chave_publica = ${chave}`);
          const [a] = linhas(
            await tx.execute(sql`
              insert into app_mister_aparelho (tenant_id, colaborador_id, telefone, chave_publica, nome, sistema, versao)
              values (${x.tenantId}::uuid, ${x.colaboradorId}::uuid, ${x.telefone}, ${chave}, ${celular.nome}, ${celular.sistema}, ${celular.versao}) returning id::text as id`),
          );
          await tx.execute(sql`
            update app_mister_aparelho set desligado_em = clock_timestamp(), desligado_por = 'trocou', desafio_hash = null, desafio_ate = null
             where id in (select id from app_mister_aparelho
                           where tenant_id = ${x.tenantId}::uuid and colaborador_id = ${x.colaboradorId}::uuid and desligado_em is null
                           order by usado_em desc, id desc offset ${CELULARES_POR_PESSOA})`);
          aparelhos.set(x.tenantId, String(a.id));
        }
        return aparelhos;
      }),
    );
    if (!entrou) throw recusa(HttpStatus.GONE, TEXTOS_DO_APP.codigoVencido, 'CODIGO_VENCIDO');
    esquecerAparelhos();

    const empresas: { aparelhoId: string; empresa: string; nivel: NivelDoMister; nivelNome: string; lojas: { id: string; nome: string }[] }[] = [];
    for (const x of pessoas) {
      const aparelhoId = entrou.get(x.tenantId)!;
      await this.auditar(x.tenantId, x.colaboradorId, x.nivel, 'app_mister_entrou', aparelhoId, { celular: celular.nome, final: x.telefone.slice(-4) });
      const e = await this.ferramentas.escopoDaTela(x.tenantId, x.colaboradorId);
      empresas.push({ aparelhoId, empresa: x.empresa, nivel: x.nivel, nivelNome: NOME_DO_NIVEL[x.nivel], lojas: (e?.lojas ?? []).map((l) => ({ id: l.id, nome: l.nome })) });
    }
    return { empresas };
  }

  // ───────────────────────────── a sessão, renovada pela chave do celular ─────────────────────────────

  /** Um desafio novo. O celular desconhecido recebe um também: a resposta não diz se ele existe. */
  async desafio(dto: any) {
    const id = typeof dto?.aparelhoId === 'string' && UUID.test(dto.aparelhoId) ? dto.aparelhoId : null;
    const desafio = randomBytes(32).toString('base64url');
    if (id)
      await this.db.execute(sql`
        update app_mister_aparelho set desafio_hash = ${resumoDoDesafio(desafio)}, desafio_ate = clock_timestamp() + make_interval(secs => ${DESAFIO_VALE_S})
         where id = ${id}::uuid and desligado_em is null`);
    return { desafio, valeSegundos: DESAFIO_VALE_S };
  }

  async sessao(dto: any) {
    const id = typeof dto?.aparelhoId === 'string' && UUID.test(dto.aparelhoId) ? dto.aparelhoId.toLowerCase() : null;
    const desafio = typeof dto?.desafio === 'string' && /^[\w-]{20,80}$/.test(dto.desafio) ? dto.desafio : null;
    const assinatura = typeof dto?.assinatura === 'string' && dto.assinatura.length <= 200 ? dto.assinatura : null;
    const semAssinatura = () => recusa(HttpStatus.UNAUTHORIZED, TEXTOS_DO_APP.assinatura, 'ASSINATURA');
    const desligado = () => recusa(HttpStatus.UNAUTHORIZED, TEXTOS_DO_APP.desligado, 'APARELHO_DESLIGADO');
    if (!id) throw desligado();
    const [a] = linhas(
      await this.db.execute(sql`
        select a.tenant_id::text as "tenantId", a.colaborador_id::text as "colaboradorId", a.chave_publica as chave, a.desligado_em is not null as desligado,
               a.usado_em < clock_timestamp() - make_interval(days => ${DIAS_SEM_ABRIR}) as parado,
               exists (select 1 from mister_vinculo v where ${aparelhoVale()}) as vale
          from app_mister_aparelho a where a.id = ${id}::uuid`),
    );
    if (!a || a.desligado) throw desligado();
    if (!desafio || !assinatura) throw semAssinatura();
    // O desafio é de uso único: gasto antes de conferir a assinatura.
    const [aberto] = linhas(
      await this.db.execute(sql`
        update app_mister_aparelho set desafio_hash = null, desafio_ate = null
         where id = ${id}::uuid and desafio_hash = ${resumoDoDesafio(desafio)} and desafio_ate > clock_timestamp() returning id`),
    );
    if (!aberto || !assinaturaVale(String(a.chave), id, desafio, assinatura)) throw semAssinatura();

    // Daqui em diante quem pede é mesmo o celular: cada recusa diz o que é.
    if (!a.vale) throw desligado();
    if (a.parado) throw recusa(HttpStatus.UNAUTHORIZED, TEXTOS_DO_APP.precisaDoCodigo, 'PRECISA_DO_CODIGO');
    const u = await this.usuario(String(a.tenantId), String(a.colaboradorId));
    if (!u) throw recusa(HttpStatus.FORBIDDEN, TEXTOS_DO_APP.semAcesso, 'SEM_ACESSO');
    if (!appDoMisterLigado() || !(await this.empresaLiberada(u.tenantId)) || !(await this.modulos.ativo(u.tenantId, u.unidadeId ?? null, MODULO)))
      throw recusa(HttpStatus.FORBIDDEN, TEXTOS_DO_APP.semApp, 'SEM_APP');
    const versao = lerCelular({ sistema: 'android', versao: dto?.versao })?.versao ?? null;
    const [usou] = linhas(
      await this.db.execute(sql`
        update app_mister_aparelho set usado_em = clock_timestamp(), versao = coalesce(${versao}, versao) where id = ${id}::uuid and desligado_em is null returning id`),
    );
    if (!usou) throw desligado();
    return { token: assinarSessaoDoApp(this.jwt, u, id), venceEm: new Date(Date.now() + SESSAO_DO_APP_VALE_S * 1000).toISOString(), valeSegundos: SESSAO_DO_APP_VALE_S };
  }

  async empresaLiberada(tenantId: string): Promise<boolean> {
    return linhas(await this.db.execute(sql`select 1 from app_mister_empresa where tenant_id = ${tenantId}::uuid and liberado`)).length > 0;
  }

  /** A pessoa como ela está no banco agora, com o perfil, o setor e a loja como no login. Null: não fala mais com o Mister. */
  private async usuario(tenantId: string, colaboradorId: string): Promise<AuthUser | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        select c.nome, f.nome as funcao, f.setor_id::text as "setorId", coalesce(c.unidade_id, s.unidade_id)::text as "unidadeId",
               coalesce(p.nivel, f.categoria::text) as nivel, p.permissoes
          from colaborador c
          join empresa emp on emp.id = c.tenant_id
          left join funcao f on f.id = c.funcao_id
          left join setor s on s.id = f.setor_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
         where c.id = ${colaboradorId}::uuid and c.tenant_id = ${tenantId}::uuid and ${pessoaVale()}`),
    );
    if (!l) return null;
    return {
      colaboradorId, tenantId, categoria: String(l.nivel), setorId: l.setorId ?? null, unidadeId: l.unidadeId ?? null,
      permissoes: (l.permissoes ?? perfilPadrao(String(l.nivel)).permissoes) as Permissoes, nome: l.nome ?? null, funcaoNome: l.funcao ?? null,
    };
  }

  private async auditar(tenantId: string, atorId: string, atorPerfil: string, acao: string, entidadeId: string, detalhe: Record<string, unknown>): Promise<void> {
    await this.auditoria?.registrar({ tenantId, atorId, atorPerfil, tipo: 'config', acao, entidadeTipo: 'app_mister_aparelho', entidadeId, origem: 'app', detalhe });
  }

  /** A pessoa apagou a conta do aplicativo: os pedidos de código do número dela saem junto. São do número, sem empresa: fora da separação por empresa. */
  async esquecerNumeros(telefones: readonly string[]): Promise<void> {
    const chaves = telefones.map(numeroDoCelular).filter((t): t is string => !!t);
    if (!chaves.length) return;
    await foraDaEmpresa(this.db, this.db, (c) => c.execute(sql`delete from app_mister_codigo where telefone in (${sql.join(chaves.map((t) => sql`${t}`), sql`, `)})`));
  }

  // ───────────────────────────── a limpeza ─────────────────────────────

  // ONDE RODA: só na nuvem (mig 674), com a chave ligada ou não: o prazo de guarda vale sempre. De madrugada: o que não saiu hoje sai amanhã.
  @Cron('35 4 * * *')
  async limpar(): Promise<number> {
    if (ehServidorLocal()) return 0;
    try {
      const codigos = linhas(await this.db.execute(sql`delete from app_mister_codigo where criado_em < clock_timestamp() - interval '2 days' returning id`));
      const celulares = linhas(await this.db.execute(sql`delete from app_mister_aparelho where desligado_em < clock_timestamp() - interval '180 days' returning id`));
      return codigos.length + celulares.length;
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a limpeza da entrada do aplicativo falhou — ${e?.code ?? e?.message ?? e}`);
      return 0;
    }
  }
}
