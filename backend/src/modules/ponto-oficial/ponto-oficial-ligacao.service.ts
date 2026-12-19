import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { chaveSegredosDisponivel } from '../../common/cifra-segredo';
import { exigirBooleano } from '../../common/exigir';
import { MARCA_DO_PONTO_OFICIAL } from '../../common/ponto-na-secullum';
import type { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { abrirCredencial, abrirToken, cifrarCredencial, cifrarToken, CredencialQueNaoAbre } from './credencial';
import { cnpjsDasLojas, empresaDoCnpj, linhas, type OrigemDoCnpj } from './dados';
import { TIPOS_DE_RELOGIO, type TipoDoRelogio } from './regras';
import { ErroDaSecullum, SecullumCliente, semSegredo, type BancoDaSecullum, type EmpresaDaSecullum } from './secullum-cliente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LIGAR, RELIGAR E DESLIGAR A SECULLUM (ponto oficial, fase P1, mig 588; PS-1 e PS-2). Só o PRESIDENTE (a rota confere com
// `@Roles('presidente')` e o serviço confere de novo). "O usuário informa, a Regem conclui": o presidente digita uma vez o e-mail
// e a senha do usuário que a loja criou na Secullum só para o Regem; a DMS confere na hora, guarda CIFRADO (presa à empresa) e a
// senha nunca volta à tela nem a resposta nenhuma (nem ao log, nem à auditoria).
//
// O caminho: "Ligar" (o login e os bancos; com um banco só, já as empresas) → "Banco" (com mais de um) → "Lojas" (cada loja com
// a empresa da Secullum pelo CNPJ, conferido AQUI no servidor, e o tipo do relógio) → "Ligado". Toda chamada à Secullum vem
// ANTES da transação (V167); a recusa diz o motivo e termina com "Nada foi gravado.".

const EMAIL = /^[^\s@]{1,100}@[^\s@]{1,100}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NADA = 'Nada foi gravado.';

type QuemPede = Pick<AuthUser, 'tenantId' | 'colaboradorId' | 'categoria'>;

export interface LojaDaLigacao {
  unidadeId: string;
  nome: string;
  /** O CNPJ da loja (14 dígitos) e de onde veio; nulo = a loja sem CNPJ no Regem. */
  cnpj: string | null;
  cnpjOrigem: OrigemDoCnpj | null;
  /** A empresa da Secullum com o mesmo CNPJ; nula = não casou. */
  empresa: { documento: string; nome: string; desativada: boolean } | null;
  usa: boolean;
  /** O tipo gravado; sem gravação, o sugerido pelo que a empresa da Secullum usa (REP-C → o da Portaria 1510, o Blue da loja). */
  tipoRelogio: TipoDoRelogio | null;
}

function soOsCampos(dto: any, permitidos: string[]): Record<string, any> {
  if (dto === undefined || dto === null) dto = {};
  if (typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Corpo inválido.');
  const sobra = Object.keys(dto).filter((k) => !permitidos.includes(k));
  if (sobra.length) throw new BadRequestException(`Campo não aceito: ${sobra.join(', ')}.`);
  return dto;
}

function soPresidente(user: QuemPede): void {
  if (user?.categoria !== 'presidente') throw new ForbiddenException('Só o presidente liga, religa ou desliga a Secullum.');
}

function lerLogin(dto: any): { email: string; senha: string } {
  const d = soOsCampos(dto, ['email', 'senha']);
  const email = typeof d.email === 'string' ? d.email.trim() : '';
  if (!EMAIL.test(email)) throw new BadRequestException(`Informe o e-mail do usuário da Secullum. ${NADA}`);
  // A senha vai como foi digitada (sem tirar espaço).
  if (typeof d.senha !== 'string' || !d.senha.length || d.senha.length > 200) throw new BadRequestException(`Informe a senha do usuário da Secullum. ${NADA}`);
  return { email, senha: d.senha };
}

/** O tipo do relógio sugerido pelo que a empresa usa na Secullum (o REP-C da loja é o Blue da Portaria 1510 — decisão de 19/12). */
function tipoSugerido(e: EmpresaDaSecullum | null): TipoDoRelogio | null {
  if (!e) return null;
  if (e.repC) return 'rep_c_1510';
  if (e.repP) return 'rep_p';
  if (e.repA) return 'rep_a';
  return null;
}

@Injectable()
export class PontoOficialLigacaoService {
  private readonly log = new Logger('PontoOficialLigacao');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly cliente: SecullumCliente,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** A falha da Secullum na ligação: o motivo para o presidente, sem segredo; nada foi gravado. */
  private falha(e: unknown): never {
    if (!(e instanceof ErroDaSecullum)) throw e;
    if (e.tipo === 'senha') throw new BadRequestException(`A Secullum recusou o e-mail ou a senha. ${NADA}`);
    if (e.tipo === 'banco')
      throw new BadRequestException(`A Secullum não liberou o Ponto Web para este usuário. Confira na Secullum se a integração externa está liberada para ele. ${NADA}`);
    if (e.tipo === 'limite') throw new HttpException(`A Secullum pediu para esperar. Tente de novo em alguns minutos. ${NADA}`, HttpStatus.TOO_MANY_REQUESTS);
    if (e.tipo === 'sem_resposta') throw new ServiceUnavailableException(`A Secullum não respondeu agora. Tente de novo em alguns minutos. ${NADA}`);
    this.log.warn(`A Secullum respondeu algo inesperado na ligação (${e.tipo}${e.status ? ` ${e.status}` : ''}): ${semSegredo(e.motivo)}`);
    throw new BadGatewayException(`A Secullum respondeu algo inesperado. Tente de novo em alguns minutos. ${NADA}`);
  }

  private exigirChave(): void {
    if (!chaveSegredosDisponivel()) {
      this.log.error('A ligação com a Secullum pediu a chave de segredos (SEGREDOS_CHAVE), que não está configurada neste servidor.');
      throw new ServiceUnavailableException(`A ligação com a Secullum está indisponível agora. ${NADA}`);
    }
  }

  /** "Ligar a Secullum": `{ email, senha }`. Confere o login e os bancos; com um banco só, já lê as empresas. */
  async ligar(user: QuemPede, dto: any) {
    soPresidente(user);
    const { email, senha } = lerLogin(dto);
    this.exigirChave();
    const [antes] = linhas(await this.db.execute(sql`select estado from secullum_ligacao where tenant_id = ${user.tenantId}::uuid`));
    if (antes && (antes.estado === 'ligado' || antes.estado === 'precisa_religar'))
      throw new ConflictException('A Secullum já está ligada nesta empresa. Para trocar o usuário ou a senha, use "Religar".');
    let token: { token: string; venceEm: Date };
    let bancos: BancoDaSecullum[];
    let empresas: EmpresaDaSecullum[] | null = null;
    try {
      token = await this.cliente.entrar(email, senha);
      bancos = await this.cliente.bancos(token.token);
      if (bancos.length === 1) empresas = await this.cliente.empresas(token.token, bancos[0].id);
    } catch (e) {
      this.falha(e);
    }
    if (!bancos.length) throw new BadRequestException(`Este usuário da Secullum não vê nenhum banco do Ponto Web. ${NADA}`);
    // Mais de um banco: a escolha mostra quantas empresas e funcionários cada um tem (o protótipo, "2 empresas · 17 funcionários").
    if (bancos.length > 1) bancos = await this.contarNosBancos(token.token, bancos);
    const banco = bancos.length === 1 ? bancos[0] : null;
    await this.db.transaction(async (tx: any) => {
      const r = linhas(
        await tx.execute(sql`
          insert into secullum_ligacao as g (tenant_id, estado, usuario, credencial_cifrada, token_cifrado, token_vence_em, bancos,
                                            banco_id, banco_nome, empresas, empresas_lidas_em)
          values (${user.tenantId}::uuid, 'configurando', ${email}, ${cifrarCredencial(user.tenantId, email, senha)},
                  ${cifrarToken(user.tenantId, token.token)}, ${token.venceEm.toISOString()}::timestamptz, ${JSON.stringify(bancos)}::jsonb,
                  ${banco ? banco.id : null}::bigint, ${banco ? banco.nome : null}, ${JSON.stringify(empresas ?? [])}::jsonb,
                  case when ${!!empresas}::boolean then now() else null end)
          on conflict (tenant_id) do update
             set estado = 'configurando', usuario = excluded.usuario, credencial_cifrada = excluded.credencial_cifrada,
                 token_cifrado = excluded.token_cifrado, token_vence_em = excluded.token_vence_em, bancos = excluded.bancos,
                 banco_id = excluded.banco_id, banco_nome = excluded.banco_nome, empresas = excluded.empresas,
                 empresas_lidas_em = excluded.empresas_lidas_em, funcionarios_lidos_em = null, funcionarios_de_fora = '[]'::jsonb,
                 funcionarios_reler = false, cursor_fonte = 0, fonte_lida_em = null, cartoes_lidos_em = null, recusas = 0,
                 proxima_tentativa_em = null, proxima_leitura_em = null, vez_por = null, vez_ate = null, ultima_noite = null,
                 erro_tipo = null, erro_tecnico = null, erro_em = null, ciente_em = null, ciente_por = null, ligado_em = null,
                 ligado_por = null, desligado_em = null, desligado_por = null, senha_recusada_desde = null
           where g.estado in ('configurando', 'desligado')
          returning 1 as ok`),
      );
      if (!r.length) throw new ConflictException('A Secullum já está ligada nesta empresa. Para trocar o usuário ou a senha, use "Religar".');
      await this.auditar(tx, user, 'ponto_oficial.ligar', { bancos: bancos.length, bancoId: banco?.id ?? null });
    });
    if (!banco) return { estado: 'configurando', passo: 'banco', bancos };
    return { estado: 'configurando', passo: 'lojas', banco, lojas: await this.lojasDe(this.db, user.tenantId, empresas ?? []) };
  }

  /**
   * As contagens de cada banco para a escolha: as empresas e os funcionários sem data de saída. Três bancos por vez, até 10; o
   * banco que falha (ou passa do 10º) fica com as contagens nulas ("—" na tela) — contar nunca trava a ligação.
   */
  private async contarNosBancos(token: string, bancos: BancoDaSecullum[]): Promise<Array<BancoDaSecullum & { empresas: number | null; funcionarios: number | null }>> {
    const saida: Array<BancoDaSecullum & { empresas: number | null; funcionarios: number | null }> = bancos.map((b) => ({ ...b, empresas: null, funcionarios: null }));
    for (let i = 0; i < Math.min(saida.length, 10); i += 3) {
      await Promise.all(
        saida.slice(i, Math.min(i + 3, 10)).map(async (b) => {
          try {
            const [emp, pes] = await Promise.all([this.cliente.empresas(token, b.id), this.cliente.pessoas(token, b.id)]);
            b.empresas = emp.length;
            b.funcionarios = pes.filter((p) => !p.demissao).length;
          } catch (e) {
            if (!(e instanceof ErroDaSecullum)) throw e;
          }
        }),
      );
    }
    return saida;
  }

  /**
   * "Conferir de novo" (a gaveta da pessoa): pede a releitura da lista de pessoas da Secullum já na próxima volta da rotina (até 1
   * minuto) — no máximo uma por minuto (contado da última lista lida). Repetir enquanto o pedido espera não muda nada. O presidente
   * e o gerente (a rota confere). A leitura pausada pela DMS ou a ligação fora do ar: 409 com o motivo.
   */
  async conferirPessoas(user: QuemPede) {
    if (user?.categoria !== 'presidente' && user?.categoria !== 'gerente') throw new ForbiddenException('Só o presidente e o gerente conferem as pessoas.');
    const [r] = linhas(
      await this.db.execute(sql`
        update secullum_ligacao set funcionarios_reler = true, proxima_leitura_em = now()
         where tenant_id = ${user.tenantId}::uuid and estado = 'ligado' and pausada_em is null
           and (funcionarios_reler or funcionarios_lidos_em is null or funcionarios_lidos_em < now() - interval '1 minute')
        returning 1 as ok`),
    );
    if (r) return { pedido: true };
    const [g] = linhas(
      await this.db.execute(sql`select estado, (pausada_em is not null) as pausada from secullum_ligacao where tenant_id = ${user.tenantId}::uuid`),
    );
    if (!g || g.estado !== 'ligado') throw new ConflictException('A Secullum não está ligada agora: a conferência volta quando a ligação voltar.');
    if (g.pausada) throw new ConflictException('A leitura do ponto está parada agora: a conferência fica para quando ela voltar.');
    throw new HttpException('A lista de pessoas foi conferida agora há pouco. Espere um minuto e tente de novo.', HttpStatus.TOO_MANY_REQUESTS);
  }

  /** "Escolher o banco" (o usuário vê mais de um): `{ bancoId }` — um dos que a Secullum listou no "Ligar". */
  async escolherBanco(user: QuemPede, dto: any) {
    soPresidente(user);
    const d = soOsCampos(dto, ['bancoId']);
    const bancoId = typeof d.bancoId === 'number' ? d.bancoId : typeof d.bancoId === 'string' && /^\d{1,15}$/.test(d.bancoId) ? Number(d.bancoId) : NaN;
    if (!Number.isSafeInteger(bancoId) || bancoId <= 0) throw new BadRequestException(`Escolha o banco da Secullum. ${NADA}`);
    this.exigirChave();
    const [lig] = linhas(
      await this.db.execute(sql`
        select estado, bancos, credencial_cifrada as credencial, token_cifrado as token,
               (token_vence_em > now() + interval '2 minutes') as "tokenVale"
          from secullum_ligacao where tenant_id = ${user.tenantId}::uuid`),
    );
    if (!lig || lig.estado !== 'configurando')
      throw new ConflictException('A escolha do banco é só durante a ligação. Para trocar de banco, desligue e ligue de novo.');
    const banco = (Array.isArray(lig.bancos) ? lig.bancos : []).find((b: any) => Number(b?.id) === bancoId);
    if (!banco) throw new BadRequestException(`Escolha um dos bancos que o usuário da Secullum vê. ${NADA}`);
    let empresas: EmpresaDaSecullum[];
    try {
      empresas = await this.cliente.empresas(await this.tokenDaLigacao(user.tenantId, lig), bancoId);
    } catch (e) {
      this.falha(e);
    }
    await this.db.transaction(async (tx: any) => {
      const r = linhas(
        await tx.execute(sql`
          update secullum_ligacao
             set banco_id = ${bancoId}::bigint, banco_nome = ${String(banco.nome ?? '')}, empresas = ${JSON.stringify(empresas)}::jsonb,
                 empresas_lidas_em = now(), cursor_fonte = 0, fonte_lida_em = null, funcionarios_lidos_em = null,
                 funcionarios_de_fora = '[]'::jsonb, funcionarios_reler = false, cartoes_lidos_em = null, ultima_noite = null
           where tenant_id = ${user.tenantId}::uuid and estado = 'configurando'
          returning 1 as ok`),
      );
      if (!r.length) throw new ConflictException(`A ligação mudou enquanto o banco era escolhido. Comece de novo. ${NADA}`);
      await this.auditar(tx, user, 'ponto_oficial.banco', { bancoId });
    });
    return {
      estado: 'configurando',
      passo: 'lojas',
      banco: { id: bancoId, nome: String(banco.nome ?? '') },
      lojas: await this.lojasDe(this.db, user.tenantId, empresas),
    };
  }

  /** As lojas do passo 3 (e da troca depois de ligado): o CNPJ, a empresa da Secullum que casou e o tipo do relógio. */
  async lojasDaLigacao(user: QuemPede) {
    soPresidente(user);
    const [lig] = linhas(
      await this.db.execute(sql`
        select estado, banco_id::text as "bancoId", banco_nome as "bancoNome", empresas
          from secullum_ligacao where tenant_id = ${user.tenantId}::uuid`),
    );
    if (!lig || !['configurando', 'ligado', 'precisa_religar'].includes(lig.estado) || !lig.bancoId)
      throw new ConflictException('Escolha o banco da Secullum antes das lojas.');
    return {
      estado: lig.estado,
      banco: { id: Number(lig.bancoId), nome: lig.bancoNome },
      lojas: await this.lojasDe(this.db, user.tenantId, Array.isArray(lig.empresas) ? lig.empresas : []),
    };
  }

  /**
   * PS-4: as lojas que PASSAM a bater o ponto na Secullum — abre o período de cada uma (`secullum_loja_periodo`, a régua da
   * marcação que chega depois pelo sincronismo) e grava a marca `ponto_oficial` ligada (`modulo_ativacao`, que DESCE para o
   * servidor da loja: o terminal e o "Meu ponto" param também sem internet). Na transação da ligação; `now()` = o `ligada_em`.
   */
  private async entrarNaSecullum(tx: any, user: QuemPede, lojas: string[]): Promise<void> {
    if (!lojas.length) return;
    const ids = sql`${`{${lojas.join(',')}}`}::uuid[]`;
    await tx.execute(sql`
      insert into secullum_loja_periodo (tenant_id, unidade_id, de, aberto_por)
      select ${user.tenantId}::uuid, u, now(), ${user.colaboradorId}::uuid from unnest(${ids}) as u
      on conflict (tenant_id, unidade_id) where ate is null do nothing`);
    await tx.execute(sql`
      insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo, updated_at)
      select ${user.tenantId}::uuid, u, ${MARCA_DO_PONTO_OFICIAL}, true, now() from unnest(${ids}) as u
      on conflict (tenant_id, unidade_id, modulo) where unidade_id is not null do update set ativo = true, updated_at = now()`);
  }

  /**
   * PS-5: as lojas que SAEM da Secullum (desligar, ou desmarcar a loja) — fecha o período com a escolha do presidente e:
   *  • "volta a marcar" (`true`): a marca sai; o terminal e o "Meu ponto" voltam a marcar (o terminal segue o módulo Terminal de
   *    Ponto como estava);
   *  • "continua sem marcar" (`false`, o recomendado): a marca fica DESLIGADA (o ponto do Regem não marca: 409
   *    `PONTO_DO_REGEM_DESLIGADO`) e o Terminal de Ponto é desligado nessas lojas, para o presidente religar pelo caminho que já
   *    existe — Visão C&O › Módulos do produto (`ModuloService.setar` tira a marca). Com UMA loja na empresa a tela de módulos só
   *    mostra a rede: o desligado vai na rede (e a exceção da loja sai, senão o "ligar" da rede não valeria).
   */
  private async sairDaSecullum(
    tx: any,
    user: QuemPede,
    lojas: Array<{ unidadeId: string; volta: boolean }>,
  ): Promise<{ voltam: string[]; continuamSemMarcar: string[]; terminalDesligadoNa: 'rede' | 'lojas' | null }> {
    const voltam = lojas.filter((l) => l.volta).map((l) => l.unidadeId);
    const continuamSemMarcar = lojas.filter((l) => !l.volta).map((l) => l.unidadeId);
    if (!lojas.length) return { voltam, continuamSemMarcar, terminalDesligadoNa: null };
    await tx.execute(sql`
      update secullum_loja_periodo p
         set ate = greatest(now(), p.de), fechado_por = ${user.colaboradorId}::uuid, terminal_volta_a_marcar = x.volta
        from jsonb_to_recordset(${JSON.stringify(lojas.map((l) => ({ u: l.unidadeId, volta: l.volta })))}::jsonb) as x(u uuid, volta boolean)
       where p.tenant_id = ${user.tenantId}::uuid and p.unidade_id = x.u and p.ate is null`);
    if (voltam.length)
      await tx.execute(sql`
        delete from modulo_ativacao
         where tenant_id = ${user.tenantId}::uuid and modulo = ${MARCA_DO_PONTO_OFICIAL} and unidade_id = any(${`{${voltam.join(',')}}`}::uuid[])`);
    if (!continuamSemMarcar.length) return { voltam, continuamSemMarcar, terminalDesligadoNa: null };
    const ids = sql`${`{${continuamSemMarcar.join(',')}}`}::uuid[]`;
    await tx.execute(sql`
      insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo, updated_at)
      select ${user.tenantId}::uuid, u, ${MARCA_DO_PONTO_OFICIAL}, false, now() from unnest(${ids}) as u
      on conflict (tenant_id, unidade_id, modulo) where unidade_id is not null do update set ativo = false, updated_at = now()`);
    const [{ n }] = linhas(
      await tx.execute(sql`select count(*)::int as n from unidade where tenant_id = ${user.tenantId}::uuid and deleted_at is null`),
    );
    let terminalDesligadoNa: 'rede' | 'lojas';
    if (Number(n) <= 1) {
      await tx.execute(sql`
        delete from modulo_ativacao where tenant_id = ${user.tenantId}::uuid and modulo = 'terminal_ponto' and unidade_id = any(${ids})`);
      await tx.execute(sql`
        insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo, updated_at)
        values (${user.tenantId}::uuid, null, 'terminal_ponto', false, now())
        on conflict (tenant_id, modulo) where unidade_id is null do update set ativo = false, updated_at = now()`);
      terminalDesligadoNa = 'rede';
    } else {
      await tx.execute(sql`
        insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo, updated_at)
        select ${user.tenantId}::uuid, u, 'terminal_ponto', false, now() from unnest(${ids}) as u
        on conflict (tenant_id, unidade_id, modulo) where unidade_id is not null do update set ativo = false, updated_at = now()`);
      terminalDesligadoNa = 'lojas';
    }
    // O desligar do Terminal de Ponto entra na trilha dos módulos, como o da tela ("desativar corta o acesso na hora e audita").
    await this.auditoria.registrarNaTransacao(tx, {
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'modulos',
      acao: 'modulo_desativado',
      entidadeTipo: 'modulo',
      origem: 'web',
      detalhe: { modulo: 'terminal_ponto', escopo: terminalDesligadoNa === 'rede' ? 'rede' : 'loja', lojas: continuamSemMarcar, motivo: 'saiu_da_secullum' },
    });
    return { voltam, continuamSemMarcar, terminalDesligadoNa };
  }

  /**
   * "Ligar o ponto oficial" (o passo 3) e a troca das lojas depois: `{ lojas: [{ unidadeId, usar, tipoRelogio,
   * terminalVoltaAMarcar? }], ciente }`. O CNPJ de cada loja marcada casa com uma empresa da Secullum AQUI (a tela só mostra); a
   * loja que passa a usar pede o `ciente` (o terminal do Regem para de marcar nela — PS-4). A loja DESMARCADA sai da Secullum com
   * a escolha `terminalVoltaAMarcar` (PS-5; sem ela, o recomendado: continua sem marcar). A empresa da Secullum nova na leitura
   * relê as batidas do começo (o cursor volta a zero; a cópia é por Id, nada dobra) e para a volta em curso.
   */
  async gravarLojas(user: QuemPede, dto: any) {
    soPresidente(user);
    const d = soOsCampos(dto, ['lojas', 'ciente']);
    if (!Array.isArray(d.lojas) || !d.lojas.length || d.lojas.length > 500) throw new BadRequestException(`Informe as lojas. ${NADA}`);
    const itens = d.lojas.map((l: any) => {
      const x = soOsCampos(l, ['unidadeId', 'usar', 'tipoRelogio', 'terminalVoltaAMarcar']);
      if (typeof x.unidadeId !== 'string' || !UUID.test(x.unidadeId)) throw new BadRequestException(`Loja inválida. ${NADA}`);
      const usar = exigirBooleano(x.usar, 'usar');
      const tipo = x.tipoRelogio === undefined || x.tipoRelogio === null ? null : x.tipoRelogio;
      if (tipo !== null && !(TIPOS_DE_RELOGIO as readonly unknown[]).includes(tipo)) throw new BadRequestException(`Tipo de relógio inválido. ${NADA}`);
      if (usar && !tipo) throw new BadRequestException(`Informe o tipo do relógio de cada loja marcada. ${NADA}`);
      const volta = x.terminalVoltaAMarcar === undefined || x.terminalVoltaAMarcar === null ? false : exigirBooleano(x.terminalVoltaAMarcar, 'terminalVoltaAMarcar');
      return { unidadeId: x.unidadeId.toLowerCase(), usar, tipo: tipo as TipoDoRelogio | null, volta };
    });
    if (new Set(itens.map((i: any) => i.unidadeId)).size !== itens.length) throw new BadRequestException(`Loja repetida. ${NADA}`);
    const ciente = d.ciente === undefined ? false : exigirBooleano(d.ciente, 'ciente');

    return this.db.transaction(async (tx: any) => {
      const [lig] = linhas(
        await tx.execute(sql`
          select estado, banco_id::text as "bancoId", empresas from secullum_ligacao
           where tenant_id = ${user.tenantId}::uuid for update`),
      );
      if (!lig || !['configurando', 'ligado', 'precisa_religar'].includes(lig.estado) || !lig.bancoId)
        throw new ConflictException(`Escolha o banco da Secullum antes das lojas. ${NADA}`);
      const empresas: EmpresaDaSecullum[] = Array.isArray(lig.empresas) ? lig.empresas : [];
      const lojas = new Map((await cnpjsDasLojas(tx, user.tenantId)).map((l) => [l.unidadeId, l]));
      const salvas = new Map(
        linhas(
          await tx.execute(sql`
            select unidade_id::text as "unidadeId", usa_ponto_oficial as usa, empresa_documento as doc
              from secullum_loja where tenant_id = ${user.tenantId}::uuid for update`),
        ).map((s) => [s.unidadeId, s]),
      );
      const gravar: any[] = [];
      for (const i of itens) {
        const loja = lojas.get(i.unidadeId);
        if (!loja) throw new BadRequestException(`Loja não encontrada nesta empresa. ${NADA}`);
        let emp: EmpresaDaSecullum | null = null;
        if (i.usar) {
          if (!loja.cnpj) throw new BadRequestException(`A loja ${loja.nome} está sem CNPJ no Regem (Financeiro › Configuração). ${NADA}`);
          emp = empresaDoCnpj(empresas, loja.cnpj);
          if (!emp) throw new BadRequestException(`A loja ${loja.nome} não casa com nenhuma empresa da Secullum pelo CNPJ. ${NADA}`);
        }
        gravar.push({
          unidade_id: i.unidadeId,
          usa: i.usar,
          doc: emp?.documento ?? salvas.get(i.unidadeId)?.doc ?? null,
          nome: emp?.nome ?? null,
          cnpj: loja.cnpj,
          origem: loja.origem,
          tipo: i.tipo,
          nova: i.usar && !salvas.get(i.unidadeId)?.usa,
          sai: !i.usar && !!salvas.get(i.unidadeId)?.usa,
          volta: i.volta,
        });
      }
      const usaDepois = new Map<string, string | null>();
      for (const [id, s] of salvas) if (s.usa && lojas.has(id)) usaDepois.set(id, s.doc);
      for (const g of gravar) {
        if (g.usa) usaDepois.set(g.unidade_id, g.doc);
        else usaDepois.delete(g.unidade_id);
      }
      if (!usaDepois.size) throw new BadRequestException(`Marque pelo menos uma loja. ${NADA}`);
      if (gravar.some((g) => g.nova) && !ciente)
        throw new BadRequestException(`Confirme que o terminal do Regem para de marcar nas lojas marcadas. ${NADA}`);
      const docsAntes = new Set([...salvas.values()].filter((s) => s.usa).map((s) => s.doc));
      const empresaNova = [...usaDepois.values()].some((doc) => !docsAntes.has(doc));

      await tx.execute(sql`
        insert into secullum_loja as l (tenant_id, unidade_id, usa_ponto_oficial, empresa_documento, empresa_nome, cnpj_da_loja, cnpj_origem,
                                         tipo_relogio, ligada_em, ligada_por)
        select ${user.tenantId}::uuid, x.unidade_id, x.usa, x.doc, x.nome, x.cnpj, x.origem, x.tipo,
               case when x.usa then now() else null end, case when x.usa then ${user.colaboradorId}::uuid else null end
          from jsonb_to_recordset(${JSON.stringify(gravar)}::jsonb)
               as x(unidade_id uuid, usa boolean, doc text, nome text, cnpj text, origem text, tipo text, nova boolean)
        on conflict (tenant_id, unidade_id) do update
           set usa_ponto_oficial = excluded.usa_ponto_oficial,
               empresa_documento = coalesce(excluded.empresa_documento, l.empresa_documento),
               empresa_nome = coalesce(excluded.empresa_nome, l.empresa_nome),
               cnpj_da_loja = excluded.cnpj_da_loja, cnpj_origem = excluded.cnpj_origem,
               tipo_relogio = coalesce(excluded.tipo_relogio, l.tipo_relogio),
               ligada_em = case when excluded.usa_ponto_oficial and not l.usa_ponto_oficial then now()
                                when excluded.usa_ponto_oficial then l.ligada_em else null end,
               ligada_por = case when excluded.usa_ponto_oficial and not l.usa_ponto_oficial then excluded.ligada_por
                                 when excluded.usa_ponto_oficial then l.ligada_por else null end`);
      const [depois] = linhas(
        await tx.execute(sql`
          update secullum_ligacao
             set estado = case when estado = 'configurando' then 'ligado' else estado end,
                 ligado_em = case when estado = 'configurando' then now() else ligado_em end,
                 ligado_por = case when estado = 'configurando' then ${user.colaboradorId}::uuid else ligado_por end,
                 ciente_em = case when ${ciente}::boolean then now() else ciente_em end,
                 ciente_por = case when ${ciente}::boolean then ${user.colaboradorId}::uuid else ciente_por end,
                 proxima_leitura_em = now(), vez_por = null, vez_ate = null,
                 cursor_fonte = case when ${empresaNova}::boolean then 0 else cursor_fonte end,
                 fonte_lida_em = case when ${empresaNova}::boolean then null else fonte_lida_em end,
                 funcionarios_reler = funcionarios_reler or ${empresaNova}::boolean,
                 cartoes_lidos_em = case when ${empresaNova}::boolean then null else cartoes_lidos_em end,
                 ultima_noite = case when ${empresaNova}::boolean then null else ultima_noite end
           where tenant_id = ${user.tenantId}::uuid
          returning estado`),
      );
      // PS-4 e PS-5: a marca que desce para a loja e o período de cada loja que entra ou sai, na MESMA transação.
      await this.entrarNaSecullum(tx, user, gravar.filter((g) => g.nova).map((g) => g.unidade_id));
      const saida = await this.sairDaSecullum(
        tx,
        user,
        gravar.filter((g) => g.sai).map((g) => ({ unidadeId: g.unidade_id, volta: g.volta })),
      );
      await this.auditar(tx, user, 'ponto_oficial.lojas', {
        lojas: gravar.map((g) => ({ unidadeId: g.unidade_id, usa: g.usa, tipoRelogio: g.tipo })),
        ciente,
        releitura: empresaNova,
        ...(saida.voltam.length || saida.continuamSemMarcar.length ? { sairam: saida } : {}),
      });
      return { estado: depois.estado, lojas: await this.lojasDe(tx, user.tenantId, empresas) };
    });
  }

  /** "Religar" (a senha mudou, a leitura parou): `{ email, senha }` — um usuário que veja o MESMO banco ligado. */
  async religar(user: QuemPede, dto: any) {
    soPresidente(user);
    const { email, senha } = lerLogin(dto);
    this.exigirChave();
    const [lig] = linhas(
      await this.db.execute(sql`
        select estado, banco_id::text as "bancoId", banco_nome as "bancoNome" from secullum_ligacao where tenant_id = ${user.tenantId}::uuid`),
    );
    if (!lig || lig.estado === 'desligado') throw new ConflictException('A Secullum não está ligada nesta empresa. Use "Ligar a Secullum".');
    if (lig.estado === 'configurando') throw new ConflictException('A ligação ainda não terminou: escolha o banco e as lojas.');
    let token: { token: string; venceEm: Date };
    let bancos: BancoDaSecullum[];
    try {
      token = await this.cliente.entrar(email, senha);
      bancos = await this.cliente.bancos(token.token);
    } catch (e) {
      this.falha(e);
    }
    if (!bancos.some((b) => b.id === Number(lig.bancoId)))
      throw new ConflictException(`Este usuário da Secullum não vê o banco ligado (${lig.bancoNome ?? lig.bancoId}). Use um usuário com acesso a ele. ${NADA}`);
    await this.db.transaction(async (tx: any) => {
      const r = linhas(
        await tx.execute(sql`
          update secullum_ligacao
             set usuario = ${email}, credencial_cifrada = ${cifrarCredencial(user.tenantId, email, senha)},
                 token_cifrado = ${cifrarToken(user.tenantId, token.token)}, token_vence_em = ${token.venceEm.toISOString()}::timestamptz,
                 bancos = ${JSON.stringify(bancos)}::jsonb, recusas = 0, estado = 'ligado', proxima_tentativa_em = null,
                 proxima_leitura_em = now(), erro_tipo = null, erro_tecnico = null, erro_em = null, vez_por = null, vez_ate = null,
                 senha_recusada_desde = null
           where tenant_id = ${user.tenantId}::uuid and estado in ('ligado', 'precisa_religar') and banco_id = ${lig.bancoId}::bigint
          returning 1 as ok`),
      );
      if (!r.length) throw new ConflictException(`A ligação mudou enquanto religava. Confira e tente de novo. ${NADA}`);
      await this.auditar(tx, user, 'ponto_oficial.religar', { bancoId: Number(lig.bancoId) });
    });
    return { estado: 'ligado' };
  }

  /**
   * "Desligar": `{ terminalVoltaAMarcar }` (PS-5, obrigatório). A credencial e o token saem na hora; os dados já lidos ficam
   * para consulta (saem 70 dias depois). As lojas ligadas SAEM do ponto oficial (o uso, o período e a marca): ligar de novo pede
   * as lojas e o "ciente" outra vez. A escolha do presidente decide o terminal do Regem nelas (`sairDaSecullum`).
   */
  async desligar(user: QuemPede, dto: any) {
    soPresidente(user);
    const d = soOsCampos(dto, ['terminalVoltaAMarcar']);
    if (d.terminalVoltaAMarcar === undefined || d.terminalVoltaAMarcar === null)
      throw new BadRequestException(
        `Diga o que acontece com o terminal de ponto do Regem nas lojas que saem da Secullum: "terminalVoltaAMarcar" (true ou false). ${NADA}`,
      );
    const volta = exigirBooleano(d.terminalVoltaAMarcar, 'terminalVoltaAMarcar');
    const saida = await this.db.transaction(async (tx: any) => {
      const r = linhas(
        await tx.execute(sql`
          update secullum_ligacao
             set estado = 'desligado', credencial_cifrada = null, token_cifrado = null, token_vence_em = null, vez_por = null,
                 vez_ate = null, proxima_leitura_em = null, proxima_tentativa_em = null, desligado_em = now(),
                 desligado_por = ${user.colaboradorId}::uuid, senha_recusada_desde = null
           where tenant_id = ${user.tenantId}::uuid and estado <> 'desligado'
          returning 1 as ok`),
      );
      if (!r.length) throw new ConflictException('A Secullum já está desligada nesta empresa.');
      await tx.execute(sql`
        update secullum_calculo_fila set situacao = 'desistiu', ultimo_erro = 'A Secullum foi desligada.', feito_em = now()
         where tenant_id = ${user.tenantId}::uuid and situacao = 'pendente'`);
      // As lojas que saem: as que usavam o ponto oficial e as que ainda têm a marca ligada (a mesma régua, por garantia).
      const lojas = linhas(
        await tx.execute(sql`
          select unidade_id::text as "unidadeId" from secullum_loja where tenant_id = ${user.tenantId}::uuid and usa_ponto_oficial
          union
          select unidade_id::text from modulo_ativacao
           where tenant_id = ${user.tenantId}::uuid and modulo = ${MARCA_DO_PONTO_OFICIAL} and ativo and unidade_id is not null`),
      ).map((l) => String(l.unidadeId).toLowerCase());
      await tx.execute(sql`
        update secullum_loja set usa_ponto_oficial = false, ligada_em = null, ligada_por = null
         where tenant_id = ${user.tenantId}::uuid and usa_ponto_oficial`);
      const s = await this.sairDaSecullum(
        tx,
        user,
        lojas.map((u) => ({ unidadeId: u, volta })),
      );
      await this.auditar(tx, user, 'ponto_oficial.desligar', { terminalVoltaAMarcar: volta, lojas, terminalDesligadoNa: s.terminalDesligadoNa });
      return { lojas, terminalDesligadoNa: s.terminalDesligadoNa };
    });
    return { estado: 'desligado', terminalVoltaAMarcar: volta, lojas: saida.lojas, terminalDesligadoNa: saida.terminalDesligadoNa };
  }

  /** O token para ler as empresas durante a ligação: o guardado, se vale; senão entra de novo com a credencial guardada. */
  private async tokenDaLigacao(tenantId: string, lig: any): Promise<string> {
    if (lig.tokenVale) {
      const t = abrirToken(tenantId, lig.token);
      if (t) return t;
    }
    let cred: { usuario: string; senha: string };
    try {
      cred = abrirCredencial(tenantId, lig.credencial);
    } catch (e) {
      if (e instanceof CredencialQueNaoAbre) throw new ConflictException(`A senha guardada não abre mais. Comece a ligação de novo. ${NADA}`);
      throw e;
    }
    return (await this.cliente.entrar(cred.usuario, cred.senha)).token;
  }

  /** As lojas vivas com o CNPJ, a empresa da Secullum que casou, o uso e o tipo do relógio (o gravado ou o sugerido). */
  private async lojasDe(exec: any, tenantId: string, empresas: EmpresaDaSecullum[]): Promise<LojaDaLigacao[]> {
    const salvas = new Map(
      linhas(
        await exec.execute(sql`
          select unidade_id::text as "unidadeId", usa_ponto_oficial as usa, tipo_relogio as tipo
            from secullum_loja where tenant_id = ${tenantId}::uuid`),
      ).map((s) => [s.unidadeId, s]),
    );
    return (await cnpjsDasLojas(exec, tenantId)).map((l) => {
      const emp = empresaDoCnpj(empresas, l.cnpj);
      const s = salvas.get(l.unidadeId);
      return {
        unidadeId: l.unidadeId,
        nome: l.nome,
        cnpj: l.cnpj,
        cnpjOrigem: l.origem,
        empresa: emp ? { documento: emp.documento, nome: emp.nome, desativada: emp.desativada } : null,
        usa: !!s?.usa,
        tipoRelogio: (s?.tipo as TipoDoRelogio | null) ?? tipoSugerido(emp),
      };
    });
  }

  private async auditar(tx: any, user: QuemPede, acao: string, detalhe: Record<string, unknown>): Promise<void> {
    await this.auditoria.registrarNaTransacao(tx, {
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'ponto_oficial',
      acao,
      entidadeTipo: 'secullum_ligacao',
      entidadeId: user.tenantId,
      origem: 'web',
      detalhe,
    });
  }
}
