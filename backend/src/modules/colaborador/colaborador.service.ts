import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { foraDaEmpresa } from '../../db/pool-com-empresa';
import {
  colaborador,
  colaboradorFuncao,
  funcao,
  perfilAcesso,
  unidade,
} from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { AuthUser } from '../../auth/auth-user';
import { NIVEL, podeCriarNivel, podeEditarNivel } from '../../auth/permissoes';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { conferirPinLivre, travarEConferirPinLivre, type PinsComparados } from '../../auth/pin-da-empresa';
import { CreateColaboradorDto } from './dto/create-colaborador.dto';
import { nivelDoColaborador } from './nivel-do-colaborador';
import { ehPrestador } from '../../common/prestador';
import { conferirPrestador, conferirSemEscala, conferirVinculo } from './vinculo';
import { exigirBooleano } from '../../common/exigir';
import {
  conferirSenhaDefinida,
  conferirSenhaPropria,
  gerarCodigoDeAcesso,
  sqlSenhaProvisoria,
  sqlTemSenha,
} from '../../common/senha-provisoria';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Ator da operação (para auditoria) — vem do @CurrentUser do controller.
type Ator = { colaboradorId?: string; categoria?: string };

// O colaborador que o `create`/`criarNaTransacao` devolve: as colunas públicas (nunca senha_hash / pin_hash) + as funções.
export type ColaboradorCriado = {
  id: string;
  nome: string;
  unidadeId: string | null;
  vinculo: string | null;
  jornadaTipo: string | null;
  funcaoId: string | null;
  funcaoIds: string[];
  [coluna: string]: unknown;
};

const MSG_EMAIL_EM_USO = 'Este e-mail já está em uso por outro colaborador.';
const emailDe = (bruto?: string | null) => bruto?.trim().toLowerCase() || undefined;

// Colunas públicas: nunca expõe senha_hash / pin_hash.
const publicCols = {
  id: colaborador.id,
  tenantId: colaborador.tenantId,
  nome: colaborador.nome,
  fotoRef: colaborador.fotoRef,
  funcaoId: colaborador.funcaoId,
  unidadeId: colaborador.unidadeId,
  vinculo: colaborador.vinculo,
  jornadaTipo: colaborador.jornadaTipo,
  email: colaborador.email,
  telefone: colaborador.telefone, // celular (WhatsApp) — aviso de chegada
  usuario: colaborador.usuario, // apelido de login (mig 141)
  status: colaborador.status,
  perfilAcessoId: colaborador.perfilAcessoId,
  appHabilitado: colaborador.appHabilitado,
  podeNuvem: colaborador.podeNuvem, // RBAC de modo: acessa o app online?
  // Desligamento (mig 135) — para o UI mostrar/filtrar quem saiu ou está em aviso.
  desligamentoTipo: colaborador.desligamentoTipo,
  desligamentoData: colaborador.desligamentoData,
  avisoFim: colaborador.avisoFim,
  desligadoEm: colaborador.desligadoEm,
  createdAt: colaborador.createdAt,
  updatedAt: colaborador.updatedAt,
};

// Hierarquia de acesso. Regra de quem pode CRIAR quem:
//  - alvo presidente/C&O: só um presidente cria outro (sociedades/multi-admin);
//  - demais: o ator precisa estar num nível ESTRITAMENTE acima do alvo
//    (gerente cria supervisão/execução, mas NÃO outro gerente nem presidente).
// NIVEL / podeCriarNivel / podeEditarNivel agora vêm de auth/permissoes (fonte
// única, compartilhada com funcao.service — fecha a escalada por função, CL-1).
// (mig 141) Não há mais restrição de nível para ter login: quem opera o Regem
// precisa entrar com o próprio nome. Quem acessa a web é decidido pelo perfil
// de acesso (`perfil_acesso.login_web`), não pela categoria da função.

@Injectable()
export class ColaboradorService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // O login casa por e-mail (sem filtro de tenant), então o e-mail precisa ser
  // único no sistema. Rejeita se já usado por outro colaborador.
  // Sempre FORA de uma transação aberta (ERR-2035): a conferência olha as outras empresas (`foraDaEmpresa`), e com a separação
  // por empresa ligada isso é outra conexão do pool — dentro da transação, a V136 (as duas esperando uma pela outra). Quem grava
  // dentro da transação conta com o índice único (`uq_colaborador_email`), que vale para todas as empresas: `recusaDoEmail`.
  private async emailLivre(email: string, exceptId?: string) {
    const rows: { id: string }[] = await foraDaEmpresa<any, { id: string }[]>(this.db, this.db, (c) =>
      c
        .select({ id: colaborador.id })
        .from(colaborador)
        .where(and(eq(colaborador.email, email), isNull(colaborador.deletedAt))),
    );
    if (rows.some((r) => r.id !== exceptId))
      throw new BadRequestException(MSG_EMAIL_EM_USO);
  }

  /** A gravação que bateu no índice único do e-mail (dois cadastros ao mesmo tempo) recusa com a mesma frase; o resto segue. */
  private recusaDoEmail(e: any): never {
    const pg = e?.cause ?? e;
    if (pg?.code === '23505' && pg?.constraint === 'uq_colaborador_email') throw new BadRequestException(MSG_EMAIL_EM_USO);
    throw e;
  }

  // Apelido de login (mig 141): letras/números/._- , único DENTRO da empresa.
  // Normaliza para minúsculas — "Joao" e "joao" são a mesma pessoa entrando.
  private async usuarioLivre(
    tenantId: string,
    bruto?: string | null,
    exceptId?: string,
    conn: any = this.db,
  ): Promise<string | undefined> {
    const u = String(bruto ?? '').trim().toLowerCase();
    if (!u) return undefined;
    if (!/^[a-z0-9._-]{3,32}$/.test(u))
      throw new BadRequestException(
        'Usuário deve ter de 3 a 32 caracteres: letras, números, ponto, hífen ou sublinhado (sem espaço nem acento).',
      );
    const rows = await conn
      .select({ id: colaborador.id })
      .from(colaborador)
      .where(
        and(
          eq(colaborador.tenantId, tenantId),
          eq(sql`lower(${colaborador.usuario})`, u),
          isNull(colaborador.deletedAt),
        ),
      );
    if (rows.some((r) => r.id !== exceptId))
      throw new BadRequestException('Este usuário já está em uso nesta empresa.');
    return u;
  }

  // Resolve o perfil de acesso: o informado (validado no tenant) ou o do nível
  // da função principal (perfil.nivel = funcao.categoria). Null se não achar.
  private async resolverPerfil(
    tenantId: string,
    perfilAcessoId?: string,
    funcaoId?: string,
    conn: any = this.db,
  ): Promise<string | null> {
    if (perfilAcessoId) {
      const [p] = await conn
        .select({ id: perfilAcesso.id })
        .from(perfilAcesso)
        .where(and(eq(perfilAcesso.id, perfilAcessoId), eq(perfilAcesso.tenantId, tenantId)));
      if (!p) throw new BadRequestException('Perfil de acesso inválido.');
      return p.id;
    }
    if (!funcaoId) return null;
    const [f] = await conn
      .select({ categoria: funcao.categoria })
      .from(funcao)
      .where(eq(funcao.id, funcaoId));
    if (!f) return null;
    const [p] = await conn
      .select({ id: perfilAcesso.id })
      .from(perfilAcesso)
      .where(
        and(eq(perfilAcesso.tenantId, tenantId), eq(perfilAcesso.nivel, f.categoria as string)),
      );
    return p?.id ?? null;
  }

  // Presidente/C&O: associa perfil, libera o app e bloqueia/desbloqueia o acesso.
  async atualizarAcesso(
    ator: AuthUser,
    id: string,
    dto: {
      perfilAcessoId?: string;
      appHabilitado?: boolean;
      status?: string;
      podeNuvem?: boolean;
    },
  ) {
    const [alvo] = await this.db
      .select({
        id: colaborador.id,
        perfilAcessoId: colaborador.perfilAcessoId,
        funcaoId: colaborador.funcaoId,
      })
      .from(colaborador)
      .where(
        and(
          eq(colaborador.id, id),
          eq(colaborador.tenantId, ator.tenantId),
          isNull(colaborador.deletedAt),
        ),
      );
    if (!alvo) throw new NotFoundException('Colaborador não encontrado.');
    if (id === ator.colaboradorId && dto.status === 'bloqueado') {
      throw new BadRequestException('Você não pode bloquear o seu próprio acesso.');
    }

    // Blindagem do nível C&O (RBAC no servidor, não só no front): o presidente/C&O é
    // intocável por esta tela — não pode ser REBAIXADO nem bloqueado aqui, e ninguém
    // pode ser PROMOVIDO a C&O por um <select> de perfil. Foi assim que uma presidente
    // virou "Execução" por acidente durante o cadastro de um entregador.
    const nivelAtual = await this.categoriaDe(
      ator.tenantId,
      alvo.perfilAcessoId,
      alvo.funcaoId,
    );
    if (
      nivelAtual === 'presidente' &&
      (dto.perfilAcessoId !== undefined || dto.status === 'bloqueado')
    ) {
      throw new BadRequestException(
        'O acesso do presidente/C&O é fixo e não pode ser alterado aqui.',
      );
    }
    if (dto.perfilAcessoId !== undefined) {
      const nivelNovo = await this.categoriaDe(
        ator.tenantId,
        dto.perfilAcessoId,
        alvo.funcaoId,
      );
      if (nivelNovo === 'presidente') {
        throw new BadRequestException(
          'Não é possível promover a presidente/C&O por aqui.',
        );
      }
    }

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.perfilAcessoId !== undefined) {
      patch.perfilAcessoId = await this.resolverPerfil(ator.tenantId, dto.perfilAcessoId);
    }
    if (dto.appHabilitado !== undefined) patch.appHabilitado = !!dto.appHabilitado;
    if (dto.podeNuvem !== undefined) patch.podeNuvem = !!dto.podeNuvem;
    if (dto.status !== undefined) {
      if (!['ativo', 'bloqueado'].includes(dto.status))
        throw new BadRequestException('Status inválido (ativo | bloqueado).');
      patch.status = dto.status;
    }

    const [row] = await this.db
      .update(colaborador)
      .set(patch)
      .where(and(eq(colaborador.id, id), eq(colaborador.tenantId, ator.tenantId)))
      .returning(publicCols);

    await this.auditoria.registrar({
      tenantId: ator.tenantId,
      atorId: ator.colaboradorId,
      atorPerfil: ator.categoria,
      tipo: 'config',
      acao: 'acesso_atualizado',
      entidadeTipo: 'colaborador',
      entidadeId: id,
      detalhe: {
        perfilAcessoId: dto.perfilAcessoId,
        status: dto.status,
        appHabilitado: dto.appHabilitado,
        podeNuvem: dto.podeNuvem,
      },
    });
    return row;
  }

  // Unidade padrão do tenant (matriz) — sem isto o colaborador nasce com
  // unidade_id null e SOME da lista, que filtra por loja: parece que o cadastro
  // não foi salvo (e o usuário cadastra de novo). Mesmo padrão do delivery.
  private async unidadePadrao(tenantId: string, conn: any = this.db): Promise<string | null> {
    const r: any = await conn.execute(sql`
      select id from unidade
      where tenant_id = ${tenantId} and deleted_at is null
      order by (tipo = 'matriz') desc, created_at asc
      limit 1
    `);
    return (r?.rows ?? r)?.[0]?.id ?? null;
  }

  // Em qual loja o novo colaborador entra: a informada (validada no tenant), a do
  // gestor que está cadastrando, ou a matriz. Nunca null.
  private async resolverUnidade(
    tenantId: string,
    pedida?: string | null,
    conn: any = this.db,
  ): Promise<string | null> {
    if (pedida && pedida !== NIL_UUID) {
      const [u] = await conn
        .select({ id: unidade.id })
        .from(unidade)
        .where(
          and(
            eq(unidade.id, pedida),
            eq(unidade.tenantId, tenantId),
            isNull(unidade.deletedAt),
          ),
        );
      if (u) return u.id;
    }
    return this.unidadePadrao(tenantId, conn);
  }

  async create(
    tenantId: string,
    dto: CreateColaboradorDto,
    atorCategoria = 'presidente',
    unidadeAtual?: string | null,
    ator?: Ator,
  ) {
    const email = emailDe(dto.email);
    if (email) await this.emailLivre(email);
    // O PIN é único por pessoa na empresa (A17, `auth/pin-da-empresa.ts`): o grosso das comparações sai aqui, fora da
    // transação; a gravação vai numa transação que trava a empresa e confere de novo só o que mudou nesse meio.
    const pinsVistos = dto.pin ? await conferirPinLivre(this.db, tenantId, dto.pin, null) : null;
    const criado = pinsVistos
      ? await this.db.transaction((tx) => this.criarLinha(tx, tenantId, dto, atorCategoria, unidadeAtual, pinsVistos))
      : await this.criarLinha(this.db, tenantId, dto, atorCategoria, unidadeAtual);
    // Auditoria: colaborador criado.
    await this.auditoria.registrar({
      tenantId,
      atorId: ator?.colaboradorId,
      atorPerfil: ator?.categoria ?? atorCategoria,
      tipo: 'cadastro',
      acao: 'colaborador_criado',
      entidadeTipo: 'colaborador',
      entidadeId: criado.id,
      origem: 'web',
    });
    return criado;
  }

  // O mesmo `create`, DENTRO da transação de quem chama (o "Contratar" da admissão, frente 2 da contratação: o colaborador,
  // a admissão e a ficha do candidato numa transação só — V118). As mesmas regras — hierarquia, perfil, loja, vínculo — e a
  // auditoria na mesma transação (`registrarNaTransacao`). Tudo pelo `tx` (V136).
  async criarNaTransacao(
    tx: any,
    tenantId: string,
    dto: CreateColaboradorDto,
    atorCategoria: string,
    unidadeAtual?: string | null,
    ator?: Ator,
    origem = 'web',
  ) {
    const criado = await this.criarLinha(tx, tenantId, dto, atorCategoria, unidadeAtual);
    await this.auditoria.registrarNaTransacao(tx, {
      tenantId,
      atorId: ator?.colaboradorId,
      atorPerfil: ator?.categoria ?? atorCategoria,
      tipo: 'cadastro',
      acao: 'colaborador_criado',
      entidadeTipo: 'colaborador',
      entidadeId: criado.id,
      origem,
    });
    return criado;
  }

  // A gravação do colaborador novo (sem a auditoria), pela conexão `conn` — o pool no `create` (o `tx` dele quando há PIN),
  // o `tx` no `criarNaTransacao`. Com PIN, `conn` é sempre uma transação: a trava do PIN único vale até o fim dela.
  private async criarLinha(
    conn: any,
    tenantId: string,
    dto: CreateColaboradorDto,
    atorCategoria: string,
    unidadeAtual?: string | null,
    pinsVistos?: PinsComparados,
  ) {
    // O vínculo antes de tudo (frente 2 da contratação): diarista sai do cadastro novo; o intermitente pede o servidor da
    // loja na versão que conhece o valor (`colaborador/vinculo.ts`).
    await conferirVinculo(conn, tenantId, null, dto.vinculo);
    const pinHash = dto.pin ? await bcrypt.hash(dto.pin, 12) : undefined;
    const email = emailDe(dto.email); // livre? conferido no `create`, antes da transação; aqui, o índice único decide

    // Só aceita funções deste tenant (evita vínculo cross-tenant).
    const pedidas = [
      ...new Set([...(dto.funcaoIds ?? []), dto.funcaoId].filter(Boolean)),
    ] as string[];
    const validas: string[] = pedidas.length
      ? (
          await conn
            .select({ id: funcao.id })
            .from(funcao)
            .where(
              and(
                eq(funcao.tenantId, tenantId),
                inArray(funcao.id, pedidas),
                isNull(funcao.deletedAt),
              ),
            )
        ).map((f) => f.id)
      : [];
    const principal = dto.funcaoId && validas.includes(dto.funcaoId)
      ? dto.funcaoId
      : validas[0];

    // O MEI é só do entregador (mig 596): confere pela função principal, a mesma que o "Quem leva?" olha.
    await conferirPrestador(conn, tenantId, {
      pessoaId: null,
      antes: null,
      depois: dto.vinculo,
      funcaoAntes: null,
      funcaoDepois: principal ?? null,
    });

    // RBAC de criação: o nível-alvo vem da categoria da função principal.
    let alvoCategoria = 'execucao';
    if (principal) {
      const [f] = await conn
        .select({ categoria: funcao.categoria })
        .from(funcao)
        .where(eq(funcao.id, principal));
      alvoCategoria = (f?.categoria as string) ?? 'execucao';
    }
    if (!podeCriarNivel(atorCategoria, alvoCategoria)) {
      throw new ForbiddenException(
        alvoCategoria === 'presidente'
          ? 'Só um presidente pode cadastrar outro presidente/C&O.'
          : `Seu perfil não pode cadastrar um colaborador de nível "${alvoCategoria}".`,
      );
    }

    // Perfil de acesso: usa o informado ou resolve pelo nível da função principal.
    const perfilAcessoId =
      (await this.resolverPerfil(tenantId, dto.perfilAcessoId, principal, conn)) ??
      undefined;
    // A hierarquia vale para o nível com que a pessoa vai ENTRAR: o do PERFIL (a função só vale sem perfil — a mesma
    // regra do login e do JwtAuthGuard). Conferir só a função deixava um gerente criar um login com o perfil do
    // presidente, ou do próprio nível, escolhendo uma função de execução (avaliação de segurança de 16/11/2026, A-01).
    const nivelFinal = await this.categoriaDe(tenantId, perfilAcessoId ?? null, principal ?? null, conn);
    if (!podeCriarNivel(atorCategoria, nivelFinal)) {
      throw new ForbiddenException(
        nivelFinal === 'presidente'
          ? 'Só um presidente pode cadastrar outro presidente/C&O.'
          : `Seu perfil não pode cadastrar um colaborador com o perfil de acesso de nível "${nivelFinal}".`,
      );
    }

    // Credencial de acesso (mig 141): QUALQUER nível pode ter login — o atendente
    // opera o PDV/delivery o turno inteiro e precisa entrar com o próprio nome,
    // senão tudo que ele faz fica registrado em quem abriu o navegador. Quem não
    // tem e-mail entra pelo `usuario` (apelido), único dentro da empresa.
    const usuario = await this.usuarioLivre(tenantId, dto.usuario, undefined, conn);
    let senhaHash: string | undefined;
    if (dto.senha) {
      if (!email && !usuario)
        throw new BadRequestException('Informe um usuário (apelido) ou e-mail para o login por senha.');
      conferirSenhaDefinida(dto.senha, { nivel: nivelFinal, podeNuvem: nivelFinal === 'presidente', usuario });
      senhaHash = await bcrypt.hash(dto.senha, 12);
    }

    // A última recusa, antes da 1ª gravação (V86): o PIN de outra pessoa da empresa → 409. Com a trava da empresa até o fim
    // da transação, dois cadastros do mesmo PIN ao mesmo tempo não passam os dois (A17).
    if (dto.pin) await travarEConferirPinLivre(conn, tenantId, dto.pin, null, pinsVistos);

    const [row] = await conn
      .insert(colaborador)
      .values({
        tenantId,
        nome: dto.nome,
        telefone: dto.telefone?.trim() || null,
        fotoRef: dto.fotoRef,
        funcaoId: principal,
        usuario,
        unidadeId: await this.resolverUnidade(tenantId, dto.unidadeId ?? unidadeAtual, conn),
        vinculo: dto.vinculo ?? 'clt',
        jornadaTipo: dto.jornadaTipo ?? 'outro',
        email,
        pinHash,
        senhaHash,
        senhaProvisoriaHash: senhaHash, // quem cadastra sabe a senha: só vale no primeiro acesso (mig 593)
        perfilAcessoId,
        // RBAC de modo: presidente/C&O já nasce liberado pra nuvem; os demais entram
        // só no local por padrão e o presidente libera depois (Config → Acessos).
        podeNuvem: nivelFinal === 'presidente',
      })
      .returning(publicCols)
      .catch((e: any) => this.recusaDoEmail(e));

    if (validas.length) {
      await conn
        .insert(colaboradorFuncao)
        .values(
          validas.map((funcaoId) => ({
            tenantId,
            colaboradorId: row.id,
            funcaoId,
          })),
        )
        .onConflictDoNothing();
    }
    return { ...row, funcaoIds: validas } as ColaboradorCriado;
  }

  // Edição geral (Cadastros): dados básicos + funções (N:N) + PIN opcional.
  async update(tenantId: string, id: string, dto: CreateColaboradorDto, ator?: Ator) {
    const [atual] = await this.db
      .select({
        id: colaborador.id,
        perfilAcessoId: colaborador.perfilAcessoId,
        funcaoId: colaborador.funcaoId,
        vinculo: colaborador.vinculo,
        usuario: colaborador.usuario,
        email: colaborador.email,
        podeNuvem: colaborador.podeNuvem,
        temSenha: sqlTemSenha,
      })
      .from(colaborador)
      .where(
        and(
          eq(colaborador.id, id),
          eq(colaborador.tenantId, tenantId),
          isNull(colaborador.deletedAt),
        ),
      );
    if (!atual) throw new NotFoundException('Colaborador não encontrado.');

    // RBAC de hierarquia (CL-2): editar exige estar ACIMA do nível ATUAL do alvo —
    // senão um gerente editaria/rebaixaria um presidente. Presidente sobre
    // presidente é permitido (sociedade), tratado em podeEditarNivel.
    const atorCategoria = ator?.categoria ?? 'execucao';
    const alvoCategoriaAtual = await this.categoriaDe(
      tenantId,
      atual.perfilAcessoId,
      atual.funcaoId,
    );
    if (!podeEditarNivel(atorCategoria, alvoCategoriaAtual)) {
      throw new ForbiddenException(
        'Seu perfil não pode editar um colaborador de nível igual ou superior ao seu.',
      );
    }
    // A troca de vínculo antes de qualquer gravação (V86): diarista só para quem já é; CLT não vira intermitente (CI-2);
    // o intermitente pede o servidor da loja atualizado (`colaborador/vinculo.ts`).
    await conferirVinculo(this.db, tenantId, (atual.vinculo as string | null) ?? null, dto.vinculo);

    const pedidas = [
      ...new Set([...(dto.funcaoIds ?? []), dto.funcaoId].filter(Boolean)),
    ] as string[];
    const validas = pedidas.length
      ? (
          await this.db
            .select({ id: funcao.id })
            .from(funcao)
            .where(
              and(
                eq(funcao.tenantId, tenantId),
                inArray(funcao.id, pedidas),
                isNull(funcao.deletedAt),
              ),
            )
        ).map((f) => f.id)
      : [];
    const principal =
      dto.funcaoId && validas.includes(dto.funcaoId) ? dto.funcaoId : validas[0];

    // O MEI prestador (mig 596), com o vínculo e a função que vão VALER: trocar a função de quem é MEI para outra é a mesma
    // recusa, e quem era empregado só passa com a confirmação — que fica na auditoria.
    const { confirmouMei } = await conferirPrestador(this.db, tenantId, {
      pessoaId: id,
      antes: (atual.vinculo as string | null) ?? null,
      depois: dto.vinculo ?? (atual.vinculo as string | null),
      funcaoAntes: atual.funcaoId ?? null,
      funcaoDepois: principal ?? atual.funcaoId ?? null,
      confirmaMei: dto.confirmaMei,
    });

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.nome !== undefined) patch.nome = dto.nome;
    if (dto.telefone !== undefined) patch.telefone = dto.telefone?.trim() || null;
    if (dto.fotoRef !== undefined) patch.fotoRef = dto.fotoRef;
    if (dto.vinculo !== undefined) patch.vinculo = dto.vinculo;
    if (dto.jornadaTipo !== undefined) patch.jornadaTipo = dto.jornadaTipo;
    if (principal !== undefined) patch.funcaoId = principal;
    if (dto.email !== undefined) {
      const email = dto.email?.trim().toLowerCase() || null;
      if (email) await this.emailLivre(email, id);
      patch.email = email;
    }
    if (dto.usuario !== undefined) {
      patch.usuario = (await this.usuarioLivre(tenantId, dto.usuario, id)) ?? null;
    }
    if (dto.pin) patch.pinHash = await bcrypt.hash(dto.pin, 12);

    // O perfil de acesso segue a FUNÇÃO. Sem isto, editar a função de alguém
    // deixava o perfil preso no antigo: uma gerente com função Gerente mas perfil
    // "Supervisor" entrava como supervisão e não via Cadastros. Re-alinha ao
    // perfil padrão da categoria da função quando os dois estão descasados.
    if (principal) {
      const [f] = await this.db
        .select({ categoria: funcao.categoria })
        .from(funcao)
        .where(eq(funcao.id, principal));
      // RBAC de hierarquia (CL-1/CL-2): trocar a função re-alinha o perfil ao nível
      // dela. Impede o ator de PROMOVER o alvo a um nível que ele não pode atribuir
      // (ex.: gerente movendo alguém para uma função categoria 'presidente').
      if (
        f?.categoria &&
        f.categoria !== alvoCategoriaAtual &&
        !podeCriarNivel(atorCategoria, f.categoria)
      ) {
        throw new ForbiddenException(
          `Seu perfil não pode promover um colaborador ao nível "${f.categoria}".`,
        );
      }
      const [pAtual] = atual.perfilAcessoId
        ? await this.db
            .select({ nivel: perfilAcesso.nivel })
            .from(perfilAcesso)
            .where(eq(perfilAcesso.id, atual.perfilAcessoId))
        : [undefined as any];
      if (f?.categoria && pAtual?.nivel !== f.categoria) {
        const novo = await this.resolverPerfil(tenantId, undefined, principal);
        if (novo) patch.perfilAcessoId = novo;
      }
    }

    // Quem recebe senha precisa de por onde entrar (o usuário ou o e-mail), e a edição não tira o último de quem já tem senha.
    const usuario = (patch.usuario !== undefined ? patch.usuario : atual.usuario) as string | null;
    const email = (patch.email !== undefined ? patch.email : atual.email) as string | null;
    const tiraOUltimo = atual.temSenha && !!(atual.usuario || atual.email);
    if ((dto.senha || tiraOUltimo) && !usuario && !email) {
      throw new BadRequestException('Informe um usuário (apelido) ou e-mail para o login por senha.');
    }
    if (dto.senha) {
      // O próprio cadastro: a senha é de quem está digitando. O de outra pessoa: provisória (mig 593), com a régua do nível em
      // que ela vai ficar depois deste salvar.
      const propria = !!ator?.colaboradorId && ator.colaboradorId === id;
      if (propria) conferirSenhaPropria(dto.senha.trim(), usuario);
      else {
        const nivel = await this.categoriaDe(
          tenantId,
          (patch.perfilAcessoId as string | undefined) ?? atual.perfilAcessoId,
          principal ?? atual.funcaoId,
        );
        conferirSenhaDefinida(dto.senha, { nivel, podeNuvem: atual.podeNuvem, usuario });
      }
      patch.senhaHash = await bcrypt.hash(dto.senha, 12);
      patch.senhaProvisoriaHash = propria ? null : patch.senhaHash;
    }

    // O PIN é único por pessoa na empresa (A17, `auth/pin-da-empresa.ts`) — a última recusa, antes da 1ª gravação (V86): o
    // grosso das comparações fora da transação; a gravação do PIN numa transação que trava a empresa e confere de novo só o
    // que mudou nesse meio (dois salvamentos do mesmo PIN ao mesmo tempo não passam os dois).
    const pinsVistos = dto.pin ? await conferirPinLivre(this.db, tenantId, dto.pin, id) : null;
    const gravar = (conn: any) =>
      conn
        .update(colaborador)
        .set(patch)
        .where(and(eq(colaborador.id, id), eq(colaborador.tenantId, tenantId)))
        .returning(publicCols);
    // Quem passa a MEI: a Escala conferida de novo na transação da gravação, com a pessoa travada — o turno marcado nesse meio
    // não fica na Escala de quem não tem jornada.
    const viraMei = ehPrestador(dto.vinculo) && !ehPrestador(atual.vinculo as string | null);
    const [row] =
      pinsVistos || viraMei
        ? await this.db.transaction(async (tx) => {
            if (pinsVistos) await travarEConferirPinLivre(tx, tenantId, dto.pin!, id, pinsVistos);
            if (viraMei) await conferirSemEscala(tx, tenantId, id, true);
            return gravar(tx);
          })
        : await gravar(this.db);

    // Substitui os vínculos de função quando o campo é enviado — só a DIFERENÇA (ERR-2034): apagar tudo e criar de novo trocava
    // o id do vínculo que não mudou, e o outro lado do sincronismo recebia o novo antes da exclusão do antigo. Numa transação, com
    // a pessoa travada: uma falha no meio não a deixa sem função, e dois salvamentos juntos não somam os dois.
    if (dto.funcaoIds !== undefined || dto.funcaoId !== undefined) {
      await this.db.transaction(async (tx: any) => {
        await tx.execute(sql`select 1 from colaborador where tenant_id = ${tenantId}::uuid and id = ${id}::uuid for no key update`);
        const destaPessoa = and(eq(colaboradorFuncao.tenantId, tenantId), eq(colaboradorFuncao.colaboradorId, id));
        const lidas: string[] = (await tx.select({ id: colaboradorFuncao.funcaoId }).from(colaboradorFuncao).where(destaPessoa)).map(
          (r: any) => r.id,
        );
        const sair = lidas.filter((f) => !validas.includes(f));
        const entrar = validas.filter((f) => !lidas.includes(f));
        if (sair.length) await tx.delete(colaboradorFuncao).where(and(destaPessoa, inArray(colaboradorFuncao.funcaoId, sair)));
        // O sincronismo grava estes vínculos por fora da trava: o que já chegou não vira erro.
        if (entrar.length)
          await tx.insert(colaboradorFuncao).values(entrar.map((funcaoId) => ({ tenantId, colaboradorId: id, funcaoId }))).onConflictDoNothing();
      });
    }
    // Auditoria: colaborador editado.
    await this.auditoria.registrar({
      tenantId,
      atorId: ator?.colaboradorId,
      atorPerfil: ator?.categoria,
      tipo: 'cadastro',
      acao: 'colaborador_editado',
      entidadeTipo: 'colaborador',
      entidadeId: id,
      ...(dto.vinculo !== undefined && dto.vinculo !== atual.vinculo
        ? {
            detalhe: {
              vinculo: { de: atual.vinculo ?? null, para: dto.vinculo },
              ...(confirmouMei ? { confirmouSemCarteiraEm18Meses: true } : {}),
            },
          }
        : {}),
      origem: 'web',
    });
    return { ...row, funcaoIds: validas };
  }

  async remove(tenantId: string, id: string, ator?: Ator) {
    // A hierarquia da exclusão é a da edição e da troca de senha (CL-2): só quem está ACIMA do nível do alvo exclui —
    // sem ela, um gerente excluía o presidente da própria empresa (avaliação de segurança de 16/11/2026, A-02). E
    // ninguém exclui a si mesmo: com isso, a empresa nunca fica sem presidente (um sócio só sai pela mão do outro).
    const [alvo] = await this.db
      .select({ id: colaborador.id, perfilAcessoId: colaborador.perfilAcessoId, funcaoId: colaborador.funcaoId })
      .from(colaborador)
      .where(and(eq(colaborador.id, id), eq(colaborador.tenantId, tenantId), isNull(colaborador.deletedAt)));
    if (!alvo) throw new NotFoundException('Colaborador não encontrado.');
    if (ator?.colaboradorId && ator.colaboradorId === id) {
      throw new BadRequestException('Você não pode excluir o seu próprio cadastro.');
    }
    const alvoCategoria = await this.categoriaDe(tenantId, alvo.perfilAcessoId, alvo.funcaoId);
    if (!podeEditarNivel(ator?.categoria ?? 'execucao', alvoCategoria)) {
      throw new ForbiddenException('Seu perfil não pode excluir um colaborador de nível igual ou superior ao seu.');
    }
    const [row] = await this.db
      .update(colaborador)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(colaborador.id, id),
          eq(colaborador.tenantId, tenantId),
          isNull(colaborador.deletedAt),
        ),
      )
      .returning({ id: colaborador.id });
    if (!row) throw new NotFoundException('Colaborador não encontrado.');
    // Auditoria: colaborador removido.
    await this.auditoria.registrar({
      tenantId,
      atorId: ator?.colaboradorId,
      atorPerfil: ator?.categoria,
      tipo: 'cadastro',
      acao: 'colaborador_removido',
      entidadeTipo: 'colaborador',
      entidadeId: id,
      origem: 'web',
    });
    return { ok: true };
  }

  // A situação da senha (tem, e se ainda é a provisória — mig 593) vai só para quem pode definir senha: a lista também serve à
  // supervisão, e dizer quem não entrou ainda é apontar onde tentar a senha provisória. Os resumos nunca saem.
  async findAll(tenantId: string, unidadeId?: string | null, nivel?: string) {
    const comSenha = nivel === 'presidente' || nivel === 'gerente';
    const rows = await this.db
      .select({ ...publicCols, ...(comSenha ? { temSenha: sqlTemSenha, senhaProvisoria: sqlSenhaProvisoria } : {}) })
      .from(colaborador)
      .where(
        and(
          eq(colaborador.tenantId, tenantId),
          isNull(colaborador.deletedAt),
          ...(unidadeId ? [eq(colaborador.unidadeId, unidadeId)] : []),
        ),
      );
    // Anexa as funções (N:N) de cada colaborador.
    const links = await this.db
      .select({
        colaboradorId: colaboradorFuncao.colaboradorId,
        funcaoId: colaboradorFuncao.funcaoId,
      })
      .from(colaboradorFuncao)
      .where(eq(colaboradorFuncao.tenantId, tenantId));
    const porColab = new Map<string, string[]>();
    for (const l of links) {
      const arr = porColab.get(l.colaboradorId) ?? [];
      arr.push(l.funcaoId);
      porColab.set(l.colaboradorId, arr);
    }
    return rows.map((r) => ({ ...r, funcaoIds: porColab.get(r.id) ?? [] }));
  }

  // Nível efetivo (categoria) de um colaborador: perfil_acesso.nivel manda; cai na
  // categoria da função quando não há perfil — MESMA regra do JwtAuthGuard. Usado
  // pelos guards de hierarquia (CL-1/CL-2). A regra mora em `nivel-do-colaborador.ts`, a mesma
  // dos dados pessoais (`DadosPessoaisService`, que a chama com a conexão da transação).
  private async categoriaDe(
    tenantId: string,
    perfilAcessoId?: string | null,
    funcaoId?: string | null,
    conn: any = this.db,
  ): Promise<string> {
    return nivelDoColaborador(conn, tenantId, perfilAcessoId, funcaoId);
  }

  // Reset de senha pelo gestor (recuperação sem e-mail): define e-mail (opcional)
  // + nova senha do colaborador. Ação sensível → auditada.
  async definirSenha(
    ator: AuthUser,
    id: string,
    dto: { email?: string; senha?: string; gerar?: boolean },
  ) {
    // A senha digitada OU o código gerado pelo Regem (mig 593), nunca os dois.
    const gerar = dto.gerar === undefined ? false : exigirBooleano(dto.gerar, 'gerar');
    const digitada = String(dto.senha ?? '').trim();
    if (gerar && digitada) throw new BadRequestException('Escolha: a senha digitada ou o código gerado.');
    if (!gerar && digitada.length < 6)
      throw new BadRequestException('A senha deve ter ao menos 6 caracteres.');
    const [alvo] = await this.db
      .select({
        id: colaborador.id,
        perfilAcessoId: colaborador.perfilAcessoId,
        funcaoId: colaborador.funcaoId,
        usuario: colaborador.usuario,
        email: colaborador.email,
        podeNuvem: colaborador.podeNuvem,
      })
      .from(colaborador)
      .where(
        and(
          eq(colaborador.id, id),
          eq(colaborador.tenantId, ator.tenantId),
          isNull(colaborador.deletedAt),
        ),
      );
    if (!alvo) throw new NotFoundException('Colaborador não encontrado.');

    // RBAC de hierarquia (CL-2): não resetar a senha de alguém de nível igual ou
    // superior ao seu (bloqueia gerente → assumir conta de presidente).
    const alvoCategoria = await this.categoriaDe(
      ator.tenantId,
      alvo.perfilAcessoId,
      alvo.funcaoId,
    );
    if (!podeEditarNivel(ator.categoria, alvoCategoria)) {
      throw new ForbiddenException(
        'Seu perfil não pode redefinir a senha de um colaborador de nível igual ou superior ao seu.',
      );
    }

    const email = dto.email?.trim().toLowerCase() || null;
    if (!alvo.usuario && !alvo.email && !email) {
      throw new BadRequestException('Esta pessoa não tem por onde entrar. Antes, ponha o usuário de acesso dela em Cadastros › Colaboradores.');
    }
    if (email) await this.emailLivre(email, id);
    // Para a própria pessoa, a senha é dela; para outra, é a provisória do primeiro acesso (mig 593).
    const propria = ator.colaboradorId === id;
    if (propria && gerar) throw new BadRequestException('Para a sua senha, use "Trocar minha senha" no menu da conta.');
    const senha = gerar ? gerarCodigoDeAcesso() : digitada;
    if (propria) conferirSenhaPropria(senha, alvo.usuario);
    else conferirSenhaDefinida(senha, { nivel: alvoCategoria, podeNuvem: alvo.podeNuvem, usuario: alvo.usuario });
    const senhaHash = await bcrypt.hash(senha, 12);
    const patch: any = { senhaHash, senhaProvisoriaHash: propria ? null : senhaHash, updatedAt: new Date() };
    if (email) patch.email = email;
    const [row] = await this.db
      .update(colaborador)
      .set(patch)
      .where(and(eq(colaborador.id, id), eq(colaborador.tenantId, ator.tenantId)))
      .returning(publicCols);

    await this.auditoria.registrar({
      tenantId: ator.tenantId,
      atorId: ator.colaboradorId,
      atorPerfil: ator.categoria,
      tipo: 'auth',
      acao: 'senha_redefinida',
      entidadeTipo: 'colaborador',
      entidadeId: id,
      detalhe: { provisoria: !propria, gerada: gerar },
      origem: 'web',
    });
    // O código aparece uma vez, só para quem o gerou; o banco guarda o resumo.
    return gerar ? { ...row, codigo: senha } : row;
  }
}
