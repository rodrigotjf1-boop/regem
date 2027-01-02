import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common';
import { conferirSenhaDoColaborador } from '../../common/senha-do-colaborador';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { cortarSessoes } from '../../auth/sessao-corte';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { MisterNumeroService, NumeroDoMister, numeroDisponivel, numeroEmUso } from './mister-numero.service';

/** O número que a pessoa vê para salvar: o da forma em uso, só com ela conectada (Q1). */
export const numeroParaMostrar = (n: NumeroDoMister) => (n.provedor === 'evolution' || n.situacao !== 'sem' ? numeroEmUso(n) : null);
import { CODIGO_VALE_MIN, NIVEIS_DO_MISTER, linkDoCodigo, mensagemDoCodigo, novoCodigo } from './mister.regras';
import { MOTIVO_NA_TELA, desligarVinculo, ehMotivoDoDesligamento } from './mister-desligar';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O VÍNCULO do telefone com a pessoa (mig 417) — o lado de DENTRO do Regem.
//  • Só a própria pessoa liga o próprio número: o código sai aqui, para quem está logado, e a ligação acontece quando a
//    mensagem com o código chega ao número do Mister (`mister-entrada.service.ts`). Ninguém digita telefone de ninguém.
//  • O código é único na nuvem inteira (índice sem a empresa): é ele que diz, na mensagem que chega, de qual empresa e
//    de qual pessoa é o telefone. Vale 10 minutos e uma vez.
//  • Quem pode: gerente ou presidente, ativo — conferido no banco a cada uso, não no que o token dizia ao entrar.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const TENTATIVAS_DE_CODIGO = 5;
/** MIS-A-06 (ERR-651): 5 senhas erradas em 15 minutos travam o código por 15 minutos. */
export const SENHA_ERROS_MAX = 5;
export const SENHA_TRAVA_MIN = 15;
export const TEXTOS_DA_SENHA = {
  falta: 'Digite a sua senha do Regem para gerar o código.',
  errada: (restam: number) =>
    restam > 0
      ? `Senha errada. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`} antes de travar por ${SENHA_TRAVA_MIN} minutos.`
      : `Senha errada. Foram ${SENHA_ERROS_MAX} tentativas: gerar o código fica travado por ${SENHA_TRAVA_MIN} minutos.`,
  travada: (min: number) => `Foram ${SENHA_ERROS_MAX} senhas erradas. Espere ${min} ${min === 1 ? 'minuto' : 'minutos'} para gerar o código de novo.`,
} as const;
/** D-AG-63: a mesma conferência, com a mesma conta de erros, ao criar ou trocar o PIN de aprovação. */
export const TEXTOS_DA_SENHA_DO_PIN = {
  falta: 'Digite a sua senha de acesso ao Regem.',
  errada: (restam: number) =>
    restam > 0
      ? `Senha errada. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`} antes de travar por ${SENHA_TRAVA_MIN} minutos.`
      : `Senha errada. Foram ${SENHA_ERROS_MAX} tentativas: isto fica travado por ${SENHA_TRAVA_MIN} minutos.`,
  travada: (min: number) => `Foram ${SENHA_ERROS_MAX} senhas erradas. Espere ${min} ${min === 1 ? 'minuto' : 'minutos'} e tente de novo.`,
} as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Teto de linhas da parte "Pessoas" (gerentes e presidentes de uma empresa). */
export const PESSOAS_NA_LISTA = 200;

/** As condições de "esta pessoa ainda pode falar com o Mister", sobre `c` (colaborador), `f`, `p` e `emp`. */
export const pessoaVale = () => sql`
  c.deleted_at is null and c.status = 'ativo' and emp.deleted_at is null
  and coalesce(p.nivel, f.categoria::text) in (${sql.join(NIVEIS_DO_MISTER.map((n) => sql`${n}`), sql`, `)})`;

export interface MeuWhatsapp {
  /** O número do Mister está conectado e a distribuição liberou: dá para ligar e ser atendido. */
  disponivel: boolean;
  /** O número do Mister (só dígitos), para salvar nos contatos. */
  numeroDoMister: string | null;
  ligado: boolean;
  final: string | null;
  ligadoEm: string | null;
  pausado: boolean;
  /** O código que ainda vale, se a pessoa gerou um e ainda não usou. */
  codigo: { codigo: string; mensagem: string; link: string | null; expiraEm: string } | null;
}

export interface PessoaDoMister {
  colaboradorId: string;
  nome: string;
  nivel: 'presidente' | 'gerente';
  /** A loja do gerente (ele só fala dela); null = presidente (todas as lojas) ou gerente sem loja definida. */
  loja: string | null;
  /** É quem está logado. */
  voce: boolean;
  ligado: boolean;
  final: string | null;
  ligadoEm: string | null;
  pausado: boolean;
  pode: Array<'avisos' | 'consulta' | 'autorizacao'>;
  /** Versão 6, M6a (mig 468): quem foi desligado, quando e por quê (o texto da tela). Null = nunca desligado ou ligado de novo. */
  desligado: { em: string; motivo: string } | null;
  /** Versão 10, C5 (mig 507): quando a pessoa ligou o PIN falado (null = só digitado). */
  pinFaladoEm: string | null;
}

export interface ListaDePessoas {
  disponivel: boolean;
  numeroDoMister: string | null;
  souPresidente: boolean;
  total: number;
  pessoas: PessoaDoMister[];
}

@Injectable()
export class MisterVinculoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly auditoria?: AuditoriaService,
    @Optional() private readonly eventos?: EventEmitter2,
  ) {}

  private async podeFalar(user: AuthUser): Promise<boolean> {
    const r = linhas(
      await this.db.execute(sql`
        select 1
          from colaborador c
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          join empresa emp on emp.id = c.tenant_id
         where c.id = ${user.colaboradorId}::uuid and c.tenant_id = ${user.tenantId}::uuid and ${pessoaVale()}`),
    );
    return r.length > 0;
  }

  /** A situação do WhatsApp de quem está logado. */
  async meu(user: AuthUser): Promise<MeuWhatsapp> {
    const n = await this.numero.ler();
    const [v] = linhas(
      await this.db.execute(sql`
        select telefone, pausado_em is not null as pausado, codigo, (codigo_expira_em > now()) as "codigoVale",
               to_char(ligado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "ligadoEm",
               to_char(codigo_expira_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "expiraEm"
          from mister_vinculo
         where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${user.colaboradorId}::uuid`),
    );
    const ligado = !!(v?.telefone && v?.ligadoEm);
    const numeroDoMister = numeroParaMostrar(n);
    return {
      disponivel: numeroDisponivel(n),
      numeroDoMister,
      ligado,
      final: ligado ? String(v.telefone).slice(-4) : null,
      ligadoEm: ligado ? v.ligadoEm : null,
      pausado: ligado && v.pausado === true,
      codigo:
        v?.codigo && v.codigoVale === true
          ? { codigo: v.codigo, mensagem: mensagemDoCodigo(v.codigo), link: numeroDoMister ? linkDoCodigo(numeroDoMister, v.codigo) : null, expiraEm: v.expiraEm }
          : null,
    };
  }

  /**
   * Gera o código de ligar para quem está logado. O código anterior da pessoa deixa de valer. Quem já está ligado
   * continua ligado até a mensagem com o código novo chegar (é como se troca de celular).
   */
  async gerarCodigo(user: AuthUser, senha?: unknown): Promise<MeuWhatsapp> {
    if (!(await this.podeFalar(user))) throw new ForbiddenException('Só gerente ou presidente liga o WhatsApp ao Mister.');
    const n = await this.numero.ler();
    if (!numeroDisponivel(n)) throw new ConflictException('O Mister ainda não está disponível pelo WhatsApp. Fale com a Regem.');
    // Rodada 7, MIS-A-06 (ERR-651): o código liga um celular à conta — pede a senha de quem está logado (o PC da loja é
    // compartilhado: a sessão aberta não prova quem está na frente dele).
    await this.conferirSenha(user, senha);
    for (let i = 0; ; i++) {
      try {
        await this.db.execute(sql`
          insert into mister_vinculo (tenant_id, colaborador_id, codigo, codigo_expira_em)
          values (${user.tenantId}::uuid, ${user.colaboradorId}::uuid, ${novoCodigo()}, now() + make_interval(mins => ${CODIGO_VALE_MIN}))
          on conflict (tenant_id, colaborador_id) do update
            set codigo = excluded.codigo, codigo_expira_em = excluded.codigo_expira_em, atualizado_em = now()`);
        break;
      } catch (e: any) {
        // O mesmo código está aberto para outra pessoa (em qualquer empresa): sorteia outro.
        if (e?.code !== '23505' || i + 1 >= TENTATIVAS_DE_CODIGO) throw e;
      }
    }
    await this.auditar(user, 'mister_whatsapp_codigo', {});
    return this.meu(user);
  }

  /**
   * A senha de quem gera o código (MIS-A-06, ERR-651; mig 516). A tentativa é RESERVADA antes de conferir a senha, na mesma
   * instrução que confere o teto (V98): várias de uma vez não passam das 5 por janela de 15 minutos; a 6ª trava por 15 minutos
   * (só o código do Mister: a entrada no Regem segue). A certa zera a conta. Nunca 401 (a tela leria como sessão vencida).
   */
  async conferirSenha(user: AuthUser, senha: unknown, para: 'codigo' | 'pin_de_aprovacao' = 'codigo'): Promise<void> {
    const textos = para === 'codigo' ? TEXTOS_DA_SENHA : TEXTOS_DA_SENHA_DO_PIN;
    if (typeof senha !== 'string' || !senha) throw new BadRequestException(textos.falta);
    const [t] = linhas(
      await this.db.execute(sql`
        insert into mister_vinculo as v (tenant_id, colaborador_id, senha_erros, senha_erro_em)
        values (${user.tenantId}::uuid, ${user.colaboradorId}::uuid, 1, now())
        on conflict (tenant_id, colaborador_id) do update
          set senha_erros = case
                when v.senha_travada_ate > now() then v.senha_erros
                when v.senha_erro_em is null or v.senha_erro_em < now() - make_interval(mins => ${SENHA_TRAVA_MIN}) then 1
                else v.senha_erros + 1 end,
              senha_erro_em = case when v.senha_travada_ate > now() then v.senha_erro_em else now() end,
              senha_travada_ate = case
                when v.senha_travada_ate > now() then v.senha_travada_ate
                when (case when v.senha_erro_em is null or v.senha_erro_em < now() - make_interval(mins => ${SENHA_TRAVA_MIN}) then 1
                           else v.senha_erros + 1 end) > ${SENHA_ERROS_MAX}
                  then now() + make_interval(mins => ${SENHA_TRAVA_MIN})
                else null end
        returning senha_erros as erros, senha_travada_ate as "travadaAte"`),
    );
    const travadaAte = t?.travadaAte ? new Date(t.travadaAte) : null;
    if (travadaAte && travadaAte.getTime() > Date.now()) {
      throw new HttpException(textos.travada(Math.max(1, Math.ceil((travadaAte.getTime() - Date.now()) / 60_000))), 423);
    }
    if (!(await conferirSenhaDoColaborador(this.db, user.tenantId, user.colaboradorId, senha))) {
      const erros = Number(t?.erros) || 1;
      await this.auditar(user, 'mister_whatsapp_senha_errada', { erros, ...(para === 'codigo' ? {} : { para }) });
      throw new UnprocessableEntityException(textos.errada(SENHA_ERROS_MAX - erros));
    }
    await this.db.execute(sql`
      update mister_vinculo set senha_erros = 0, senha_erro_em = null, senha_travada_ate = null
       where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${user.colaboradorId}::uuid and senha_erros > 0`);
  }

  /** Desliga o WhatsApp de quem está logado. */
  async desligar(user: AuthUser): Promise<MeuWhatsapp> {
    await this.desligarPessoa(user, user.colaboradorId);
    return this.meu(user);
  }

  /** O nível que a pessoa tem AGORA no banco (presidente ou gerente) — ou null se ela não pode falar com o Mister. */
  private async nivelDe(user: AuthUser): Promise<'presidente' | 'gerente' | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        select coalesce(p.nivel, f.categoria::text) as nivel
          from colaborador c
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          join empresa emp on emp.id = c.tenant_id
         where c.id = ${user.colaboradorId}::uuid and c.tenant_id = ${user.tenantId}::uuid and ${pessoaVale()}`),
    );
    return l?.nivel === 'presidente' || l?.nivel === 'gerente' ? l.nivel : null;
  }

  /**
   * Quem fala com o Mister nesta empresa (a parte "Pessoas"): gerentes e presidentes ativos, com a situação do WhatsApp
   * de cada um. O PRESIDENTE vê todos; o GERENTE recebe só a própria linha — a lista dos outros nem sai do servidor.
   * De cada telefone sai só o final (quatro dígitos), nunca o número.
   */
  async pessoas(user: AuthUser): Promise<ListaDePessoas> {
    const nivel = await this.nivelDe(user);
    if (!nivel) throw new ForbiddenException('Só gerente ou presidente fala com o Mister.');
    const n = await this.numero.ler();
    const soEu = nivel === 'presidente' ? sql`` : sql`and c.id = ${user.colaboradorId}::uuid`;
    const lidas = linhas(
      await this.db.execute(sql`
        select c.id as "colaboradorId", c.nome, coalesce(p.nivel, f.categoria::text) as nivel, u.nome as loja,
               g.telefone, (g.pausado_em is not null) as pausado,
               to_char(g.ligado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "ligadoEm",
               to_char(g.desligado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "desligadoEm", g.desligado_motivo as "desligadoMotivo",
               to_char(g.pin_falado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "pinFaladoEm",
               count(*) over ()::int as total
          from colaborador c
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          join empresa emp on emp.id = c.tenant_id
          left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
          left join mister_vinculo g on g.tenant_id = c.tenant_id and g.colaborador_id = c.id
         where c.tenant_id = ${user.tenantId}::uuid and ${pessoaVale()} ${soEu}
         order by (coalesce(p.nivel, f.categoria::text) = 'presidente') desc, (c.id = ${user.colaboradorId}::uuid) desc, c.nome, c.id
         limit ${PESSOAS_NA_LISTA}`),
    );
    return {
      disponivel: numeroDisponivel(n),
      numeroDoMister: numeroParaMostrar(n),
      souPresidente: nivel === 'presidente',
      total: lidas.length ? Number(lidas[0].total) : 0,
      pessoas: lidas.map((l) => {
        const ligado = !!(l.telefone && l.ligadoEm);
        const presidente = l.nivel === 'presidente';
        return {
          colaboradorId: String(l.colaboradorId),
          nome: String(l.nome),
          nivel: presidente ? 'presidente' : 'gerente',
          loja: presidente ? null : l.loja ? String(l.loja) : null,
          voce: String(l.colaboradorId) === user.colaboradorId,
          ligado,
          final: ligado ? String(l.telefone).slice(-4) : null,
          ligadoEm: ligado ? l.ligadoEm : null,
          pausado: ligado && l.pausado === true,
          // O que cada um pode é pela hierarquia até existir o perfil de permissões (decisão do dono de 13/11/2026).
          pode: presidente ? ['avisos', 'consulta', 'autorizacao'] : ['avisos', 'consulta'],
          desligado:
            !ligado && l.desligadoEm && ehMotivoDoDesligamento(l.desligadoMotivo) ? { em: String(l.desligadoEm), motivo: MOTIVO_NA_TELA[l.desligadoMotivo] } : null,
          pinFaladoEm: ligado && l.pinFaladoEm ? String(l.pinFaladoEm) : null,
        };
      }),
    };
  }

  /**
   * Versão 10, C5: desliga o PIN falado de uma pessoa — o próprio, ou (só o presidente) o de outra pessoa da empresa dele. Ligar
   * de novo é sempre pela própria pessoa, confirmando o PIN pela página. Auditado.
   */
  async desligarPinFalado(user: AuthUser, colaboradorId: string): Promise<{ desligado: boolean }> {
    const alvo = String(colaboradorId ?? '').trim();
    if (!UUID.test(alvo)) throw new BadRequestException('Pessoa inválida.');
    const proprio = alvo === user.colaboradorId;
    const nivel = await this.nivelDe(user);
    if (!nivel) throw new ForbiddenException('Só gerente ou presidente fala com o Mister.');
    if (!proprio && nivel !== 'presidente') throw new ForbiddenException('Só o presidente desliga o PIN falado de outra pessoa.');
    const mudou = linhas(
      await this.db.execute(sql`
        update mister_vinculo set pin_falado_em = null, atualizado_em = now()
         where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${alvo}::uuid and pin_falado_em is not null
        returning id`),
    );
    if (mudou.length)
      await this.auditoria
        ?.registrar({ tenantId: user.tenantId, atorId: user.colaboradorId, atorPerfil: nivel, tipo: 'mister', acao: 'mister_pin_falado_desligado', entidadeTipo: 'colaborador', entidadeId: alvo, origem: 'web' } as any)
        .catch(() => undefined);
    return { desligado: mudou.length > 0 };
  }

  /**
   * Desliga o WhatsApp de uma pessoa do Mister. Cada um desliga o próprio; o de outra pessoa, só o presidente — e só
   * dentro da empresa dele (a gravação filtra pela empresa de quem pede). Ligar de novo é sempre pela própria pessoa.
   */
  async desligarPessoa(user: AuthUser, colaboradorId: string): Promise<{ desligado: boolean }> {
    const alvo = String(colaboradorId ?? '').trim();
    if (!UUID.test(alvo)) throw new BadRequestException('Pessoa inválida.');
    const proprio = alvo === user.colaboradorId;
    if (!proprio && (await this.nivelDe(user)) !== 'presidente') throw new ForbiddenException('Só o presidente desliga o WhatsApp de outra pessoa.');
    // Versão 6, M6a (mig 468): o caminho único do desligamento — o motivo fica na pessoa e no telefone; a memória sai junto
    // (decisão 5 da versão 4).
    const r = await desligarVinculo(this.db, { tenantId: user.tenantId, colaboradorId: alvo, motivo: proprio ? 'pessoa' : 'presidente' });
    if (r) await this.auditar(user, 'mister_whatsapp_desligado', proprio ? { por: 'a própria pessoa' } : { por: 'presidente', colaboradorId: alvo }, alvo);
    return { desligado: !!r };
  }

  /**
   * "PERDI O CELULAR" (versão 6, M6c; mig 473; `mockups/regem-mister-v6.html`, Mister › Pessoas): corta TODAS as sessões do
   * Regem da pessoa, em todos os aparelhos (o token emitido antes do corte deixa de valer na guarda e no tempo real, também
   * no servidor da loja quando o corte desce), e desliga o WhatsApp dela do Mister. Cada um no próprio; o presidente, em
   * qualquer pessoa da empresa dele. Os presidentes recebem o aviso de segurança (`acesso_encerrado`) e fica na auditoria.
   * Quem corta o próprio sai também deste computador e entra de novo com a senha.
   *
   * O corte vem PRIMEIRO (é a parte de segurança): se o desligamento do WhatsApp falhar depois, as sessões já caíram.
   */
  async perdiOCelular(user: AuthUser, colaboradorId: string): Promise<{ encerradas: true; whatsappDesligado: boolean; voce: boolean; desde: string }> {
    const alvo = String(colaboradorId ?? '').trim().toLowerCase();
    if (!UUID.test(alvo)) throw new BadRequestException('Pessoa inválida.');
    const proprio = alvo === String(user.colaboradorId).toLowerCase();
    if (!proprio && (await this.nivelDe(user)) !== 'presidente') throw new ForbiddenException('Só o presidente encerra as sessões de outra pessoa.');
    const [pessoa] = linhas(
      await this.db.execute(sql`select 1 from colaborador where id = ${alvo}::uuid and tenant_id = ${user.tenantId}::uuid and deleted_at is null`),
    );
    if (!pessoa) throw new NotFoundException('Pessoa não encontrada nesta empresa.');
    const por = proprio ? 'pessoa' : 'presidente';
    const desde = await cortarSessoes(this.db, {
      tenantId: user.tenantId,
      colaboradorId: alvo,
      motivo: 'perdi_celular',
      por,
      porColaboradorId: proprio ? null : user.colaboradorId,
    });
    this.eventos?.emit('sessao.cortada', { colaboradorId: alvo });
    const d = await desligarVinculo(this.db, { tenantId: user.tenantId, colaboradorId: alvo, motivo: por });
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'auth',
      acao: 'sessoes_encerradas',
      entidadeTipo: 'colaborador',
      entidadeId: alvo,
      detalhe: { motivo: 'perdi_celular', por: proprio ? 'a própria pessoa' : 'presidente', whatsapp: d?.telefone ? `final ${d.telefone.slice(-4)}` : null },
    });
    return { encerradas: true, whatsappDesligado: !!d?.telefone, voce: proprio, desde };
  }

  private async auditar(user: AuthUser, acao: string, detalhe: Record<string, unknown>, deQuem: string = user.colaboradorId): Promise<void> {
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'config',
      acao,
      entidadeTipo: 'mister_vinculo',
      entidadeId: deQuem,
      detalhe,
    });
  }
}
