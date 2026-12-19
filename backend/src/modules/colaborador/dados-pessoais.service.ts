import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { podeEditarNivel } from '../../auth/permissoes';
import { hojeISO } from '../../common/data';
import { domingoQuinzenalDe } from '../../common/domingo-quinzenal';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { nivelDoColaborador } from './nivel-do-colaborador';
import { menorDe18, recalcularAdmissao } from '../admissao/comum/itens-da-admissao';
import { type DadosPessoais, ehIdDeColaborador, mudancaDoPedido, oQueMudou } from './dados-pessoais';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS DADOS PESSOAIS DO COLABORADOR (mig 576, só nuvem): CPF, sexo e nascimento, e o SINAL que a escala usa (mig 577).
//  - Quem: só o presidente e o gerente (`@Roles` na rota) e com a MESMA hierarquia do editar a pessoa (V96: o nível que VALE,
//    o do perfil de acesso — `nivelDoColaborador`, a mesma função do `ColaboradorService`); o gerente só da loja dele (a loja em
//    uso, como a lista de Cadastros › Colaboradores); o alvo da empresa do token — de outra empresa (ou outra loja) = 404.
//  - O PUT grava numa transação só, pelo `tx` (V136): trava a linha da pessoa, grava os dados, grava o sinal
//    `colaborador_regra_trabalho.domingo_quinzenal` (pela `domingoQuinzenalDe`, com o carimbo para descer à loja) e a trilha da
//    auditoria com O QUE mudou — nunca os dígitos nem os valores. Tudo ou nada.
//  - O CPF repetido na empresa (o índice único da mig 576) é 409. O nome de quem já tem o CPF só vai a quem acharia essa pessoa
//    pela régua de loja do `alvo` (o presidente, a empresa inteira; com a loja em uso, só quem é dela); fora dela, sem o nome.
// Só a nuvem tem a tabela: as rotas são `@CloudOnly` (no servidor da loja, 404 do `CloudOnlyGuard`).

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

const TEXTO_DO_NIVEL = 'Seu perfil não pode ver nem mudar os dados pessoais de um colaborador de nível igual ou superior ao seu.';
const TEXTO_DE_QUEM_VE = 'Só o presidente e o gerente veem e mudam os dados pessoais.';
const INDICE_DO_CPF = 'uq_colaborador_dados_pessoais_cpf';

/** O 23505 do índice único do CPF por empresa (o drizzle 0.33 entrega o erro do `pg`; a `cause` fica para uma versão nova). */
function cpfRepetido(e: any): boolean {
  const codigo = e?.code ?? e?.cause?.code;
  const regra = String(e?.constraint ?? e?.cause?.constraint ?? '');
  return codigo === '23505' && regra === INDICE_DO_CPF;
}

@Injectable()
export class DadosPessoaisService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /**
   * A pessoa que se lê ou muda, pela régua do editar: da empresa do token, não excluída e — com a loja em uso — dessa loja (o
   * gerente fica na dele; o presidente em "todas" vê a empresa inteira). Depois, o nível que vale: quem não está ACIMA dele não
   * passa (o presidente sobre o presidente, sim — sociedade). `travar`: a linha fica presa até o fim da transação (o PUT).
   */
  private async alvo(conn: any, ator: AuthUser, loja: string | null, id: string, travar: boolean): Promise<void> {
    // A régua do `@Roles` da rota, também aqui (RBAC no servidor, em toda porta): a supervisão está acima da execução na
    // hierarquia do editar, mas os dados pessoais são só do presidente e do gerente; o suporte (F9) não entra.
    if (ator.categoria !== 'presidente' && ator.categoria !== 'gerente') throw new ForbiddenException(TEXTO_DE_QUEM_VE);
    if (!ehIdDeColaborador(id)) throw new NotFoundException('Colaborador não encontrado.');
    const r = await conn.execute(sql`
      select c.perfil_acesso_id::text as perfil, c.funcao_id::text as funcao
        from colaborador c
       where c.id = ${id}::uuid
         and c.tenant_id = ${ator.tenantId}::uuid
         and c.deleted_at is null
         ${loja ? sql`and c.unidade_id = ${loja}::uuid` : sql``}
       ${travar ? sql`for no key update` : sql``}`);
    const c = linhas(r)[0];
    if (!c) throw new NotFoundException('Colaborador não encontrado.');
    const nivel = await nivelDoColaborador(conn, ator.tenantId, c.perfil ?? null, c.funcao ?? null);
    if (!podeEditarNivel(ator.categoria, nivel)) throw new ForbiddenException(TEXTO_DO_NIVEL);
  }

  /** O que está gravado da pessoa (sem linha = tudo vazio e o sinal falso). O CPF sai só com os dígitos. */
  private async gravados(conn: any, tenantId: string, id: string): Promise<DadosPessoais> {
    const r = await conn.execute(sql`
      select d.cpf, d.sexo, to_char(d.data_nascimento, 'YYYY-MM-DD') as nascimento,
             coalesce(rt.domingo_quinzenal, false) as quinzenal
        from colaborador c
        left join colaborador_dados_pessoais d on d.colaborador_id = c.id and d.tenant_id = c.tenant_id
        left join colaborador_regra_trabalho rt on rt.id = c.id and rt.tenant_id = c.tenant_id
       where c.id = ${id}::uuid and c.tenant_id = ${tenantId}::uuid`);
    const x = linhas(r)[0] ?? {};
    return {
      cpf: x.cpf ?? null,
      sexo: x.sexo === 'M' || x.sexo === 'F' ? x.sexo : null,
      dataNascimento: x.nascimento ?? null,
      domingoQuinzenal: x.quinzenal === true,
    };
  }

  /** GET: os dados pessoais de uma pessoa. */
  async ler(ator: AuthUser, loja: string | null, id: string): Promise<DadosPessoais> {
    await this.alvo(this.db, ator, loja, id, false);
    return this.gravados(this.db, ator.tenantId, id);
  }

  /** PUT: ausente mantém, `null` apaga. Devolve o que ficou gravado. */
  async salvar(ator: AuthUser, loja: string | null, id: string, corpo: unknown): Promise<DadosPessoais> {
    // Toda recusa do pedido ANTES de abrir a transação (o dígito do CPF, o nascimento no futuro — V158), com o hoje da operação.
    const pedido = mudancaDoPedido(corpo, hojeISO());
    try {
      // O impasse (40P01/40001) com outra transação da empresa (a trava da cadeia da auditoria) refaz tudo: a transação é
      // idempotente — os mesmos valores, as mesmas gravações (V93).
      return await repetirNoImpasse(() =>
        this.db.transaction(async (tx) => {
          await this.alvo(tx, ator, loja, id, true);
          const antes = await this.gravados(tx, ator.tenantId, id);
          const depois = {
            cpf: pedido.cpf === undefined ? antes.cpf : pedido.cpf,
            sexo: pedido.sexo === undefined ? antes.sexo : pedido.sexo,
            dataNascimento: pedido.dataNascimento === undefined ? antes.dataNascimento : pedido.dataNascimento,
          };
          const mudou = oQueMudou(antes, depois);
          if (mudou.length) {
            await tx.execute(sql`
              insert into colaborador_dados_pessoais (colaborador_id, tenant_id, cpf, sexo, data_nascimento)
              values (${id}::uuid, ${ator.tenantId}::uuid, ${depois.cpf}, ${depois.sexo}, ${depois.dataNascimento}::date)
              on conflict (colaborador_id) do update
                 set cpf = excluded.cpf, sexo = excluded.sexo, data_nascimento = excluded.data_nascimento, updated_at = now()
               where colaborador_dados_pessoais.tenant_id = excluded.tenant_id`);
          }
          // O SINAL da escala, na MESMA transação: a função única (CLT, art. 386). Desce ao servidor da loja pelo carimbo
          // (`updated_at` + o marcador da mig 577); igual ao que já está, nada muda (nem carimbo, nem descida). A marca "Menor
          // de 18" (mig 582) sai da data de nascimento pelo hoje da operação (`menorDe18`) — a data não desce, só a marca.
          const domingoQuinzenal = domingoQuinzenalDe({ sexo: depois.sexo });
          const menor18 = menorDe18(depois.dataNascimento);
          await tx.execute(sql`
            insert into colaborador_regra_trabalho (id, tenant_id, domingo_quinzenal, menor_18)
            values (${id}::uuid, ${ator.tenantId}::uuid, ${domingoQuinzenal}, ${menor18})
            on conflict (id) do update
               set domingo_quinzenal = excluded.domingo_quinzenal, menor_18 = excluded.menor_18, updated_at = now()
             where colaborador_regra_trabalho.tenant_id = excluded.tenant_id
               and (colaborador_regra_trabalho.domingo_quinzenal is distinct from excluded.domingo_quinzenal
                    or colaborador_regra_trabalho.menor_18 is distinct from excluded.menor_18)`);
          // A admissão viva da pessoa (frente 2) refaz a conta na MESMA transação: a idade decide o bloqueio "a vaga pede 18".
          // O banco sem a tabela (antes da mig 583) segue sem ela.
          const temAdmissao: any = await tx.execute(sql`select to_regclass('admissao') is not null as tem`);
          if ((temAdmissao.rows ?? temAdmissao)[0]?.tem === true) {
            const viva: any = await tx.execute(sql`
              select id from admissao
               where colaborador_id = ${id}::uuid and tenant_id = ${ator.tenantId}::uuid and situacao <> 'encerrada'
               limit 1`);
            const admissaoId = (viva.rows ?? viva)[0]?.id;
            if (admissaoId) await recalcularAdmissao(tx, ator.tenantId, String(admissaoId));
          }
          if (mudou.length) {
            // A trilha imutável na MESMA transação (a mudança e a trilha entram juntas ou nenhuma): O QUE mudou, sem valores.
            await this.auditoria.registrarNaTransacao(tx, {
              tenantId: ator.tenantId,
              atorId: ator.colaboradorId,
              atorPerfil: ator.categoria,
              tipo: 'cadastro',
              acao: 'dados_pessoais_alterados',
              entidadeTipo: 'colaborador',
              entidadeId: id,
              origem: 'web',
              detalhe: { mudou },
            });
          }
          return this.gravados(tx, ator.tenantId, id);
        }),
      );
    } catch (e) {
      if (cpfRepetido(e)) throw await this.recusaDoCpfRepetido(ator, loja, id, pedido.cpf ?? null);
      throw e;
    }
  }

  /**
   * O 409 do CPF que já está no cadastro de outra pessoa da empresa: o nome dela e, quando ela está inativa (excluída, bloqueada
   * ou desligada), o caminho da recontratação — só para quem ACHARIA essa pessoa pela régua de loja do `alvo` (V130): o
   * presidente vê a empresa inteira; com a loja em uso, só quem é dela; sem loja em uso (o presidente em "todas", a empresa de
   * loja única), a empresa inteira. Fora dela (outra loja ou sem loja), a recusa diz só que o CPF já é de alguém de fora da loja,
   * sem o nome nem a situação: o gerente da loja A não fica sabendo quem da loja B tem aquele CPF (achado do vigia, 15/12/2026).
   * Lido DEPOIS da transação desfeita (o 23505 a abortou); a junção confere a empresa nas duas pontas (V130). O índice único
   * garante uma pessoa só.
   */
  private async recusaDoCpfRepetido(ator: AuthUser, loja: string | null, id: string, cpf: string | null): Promise<ConflictException> {
    const r = cpf
      ? await this.db.execute(sql`
          select c.nome, c.unidade_id::text as loja,
                 (c.deleted_at is not null or c.status <> 'ativo' or c.desligado_em is not null) as inativa
            from colaborador_dados_pessoais d
            join colaborador c on c.id = d.colaborador_id and c.tenant_id = d.tenant_id
           where d.tenant_id = ${ator.tenantId}::uuid and d.cpf = ${cpf} and d.colaborador_id <> ${id}::uuid`)
      : null;
    const outra = linhas(r)[0];
    // A mesma régua de loja do `alvo` (linha da loja em uso), mais o presidente, que vê a empresa inteira.
    const achariaAPessoa = ator.categoria === 'presidente' || !loja || outra?.loja === loja;
    if (outra && !achariaAPessoa) {
      return new ConflictException({
        message: 'Este CPF já está no cadastro de outra pessoa da empresa, fora da sua loja. Fale com o presidente. Nada foi gravado.',
        code: 'CPF_JA_CADASTRADO',
        details: { foraDaLoja: true },
      });
    }
    const nome = outra?.nome ? String(outra.nome) : 'outra pessoa';
    const inativa = outra?.inativa === true;
    return new ConflictException({
      message: `Este CPF já está no cadastro de ${nome}.${inativa ? ' Para recontratar, reative o cadastro dela.' : ''} Nada foi gravado.`,
      code: 'CPF_JA_CADASTRADO',
      details: { inativa },
    });
  }
}
