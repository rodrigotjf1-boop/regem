import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { prazosDasPessoasDisponivel } from '../prazos-pessoas/prazos-pessoas.comum';
import { DesfazerDto, ExameDto, MudancaDto } from './dto/saude-trabalho.dto';
import { diaBr, minuscula } from './frases-da-saude';
import { conferirDia, conferirVersao, jaEstava, mesmoToque, naPessoa, quemTrabalha, type Anotado, type TabelaDaPessoa } from './gravacao-na-pessoa';
import { diasDaMudanca, diasDaSaida, diasQueValem, tiposDeExame, type QueSeDesfaz } from './pessoa-na-tela';
import { NOME_DO_EXAME, PALAVRAS_DO_TREINO, type TipoDeExame, type Treino } from './regras-da-saude';
import { anotar, conflito, exigirDisponivel, exigirQueGrave, linhas, naoAchei, quemFaz, recusa, type Executor } from './saude-trabalho.comum';
import type { FuncaoLida } from './saude-trabalho.leitura';
import type { Aberta } from './saude-trabalho.service';

// O EXAME, A FUNÇÃO NOVA E O "DESFAZER". Só acréscimo: errou o dia, a linha é desfeita, com quem desfez, e outra entra. Do papel do exame
// entram o dia, o tipo e se ele diz que a pessoa pode trabalhar na função, e a trilha não leva esta última resposta.

const GUARDADO = { feito: 'Guardado, com quem anotou.' };

const ONDE_ESTA: Record<QueSeDesfaz, TabelaDaPessoa> = { exame: 'sst_exame', mudanca: 'sst_mudanca', treino: 'sst_treino', entrega: 'sst_entrega' };
/** Do que se trata cada linha, para a trilha. */
const DE_QUE: Record<QueSeDesfaz, SQL> = { exame: sql`tipo`, mudanca: sql`funcao_id::text`, treino: sql`treino`, entrega: sql`peca` };
function escrito(que: QueSeDesfaz, deQue: string | null, funcoes: ReadonlyMap<string, FuncaoLida>): string {
  switch (que) {
    case 'exame': return deQue ? `exame ${NOME_DO_EXAME[deQue as TipoDeExame]}` : 'exame';
    case 'mudanca': return `mudança para ${funcoes.get(deQue!)?.nome || 'outra função'}`;
    case 'treino': return `treino ${PALAVRAS_DO_TREINO[deQue as Treino].de}`;
    case 'entrega': return `entrega de ${minuscula(deQue!)}`;
  }
}

@Injectable()
export class SaudeTrabalhoAnotarService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async exame(u: AuthUser, unidade: string | null, pessoa: string, corpo: unknown, agora = new Date()): Promise<Anotado> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { dia, tipo, pode, versao, pedido } = lerPelaPorta(ExameDto, corpo);
    return naPessoa(this.db, u, unidade, pessoa, agora, async (tx, a, id) => {
      const repetida = await mesmoToque(tx, u, 'sst_exame', id, pedido, { dia, tipo, pode });
      if (repetida) return { ...GUARDADO, repetido: true, anotacao: `exame/${repetida}` };
      if (tipo !== 'saida') quemTrabalha(a);
      const [igual] = linhas(
        await tx.execute(sql`
          select id::text as id, pode from sst_exame
           where tenant_id = ${u.tenantId}::uuid and colaborador_id = ${id}::uuid and dia = ${dia}::date and tipo = ${tipo} and desfeito_em is null`),
      );
      if (igual?.pode === pode) return jaEstava(`exame/${igual.id}`);
      await conferirVersao(tx, u, a, versao);
      const nome = a.x ? a.x.p.nome : a.s.nome;
      if (igual)
        throw conflito(`O exame ${NOME_DO_EXAME[tipo]} de ${nome}, de ${diaBr(dia)}, já está anotado com outra resposta. Se ela está errada, desfaça e anote de novo.`, 'EXAME_JA_ANOTADO');
      conferirTipo(a, tipo);
      conferirDia(dia, a.x ? diasQueValem(a.x) : diasDaSaida(a.s.saiuEm, a.s.loja.hoje));
      const quem = quemFaz(u);
      const [nova] = linhas(
        await tx.execute(sql`
          insert into sst_exame (tenant_id, colaborador_id, dia, tipo, pode, funcao_id, pedido, anotado_por, anotado_por_nome)
          values (${u.tenantId}::uuid, ${id}::uuid, ${dia}::date, ${tipo}, ${pode}, ${funcaoDoExame(a, tipo)}::uuid, ${pedido}::uuid, ${quem.id}::uuid, ${quem.nome})
          returning id::text as id`),
      );
      await anotar(this.auditoria, tx, u, 'exame', { pessoa: nome, exame: NOME_DO_EXAME[tipo], dia }, { colaboradorId: id, unidadeId: (a.x ?? a.s).loja.id });
      return { ...GUARDADO, anotacao: `exame/${nova.id}` };
    });
  }

  /** O dia em que a pessoa passa para outra função. O cadastro dela não é tocado: quem muda a função é Cadastros › Colaboradores. */
  async mudanca(u: AuthUser, unidade: string | null, pessoa: string, corpo: unknown, agora = new Date()): Promise<Anotado> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { dia, funcao, versao, pedido } = lerPelaPorta(MudancaDto, corpo);
    const nova = funcao.toLowerCase();
    return naPessoa(this.db, u, unidade, pessoa, agora, async (tx, a, id) => {
      const x = quemTrabalha(a);
      const repetida = await mesmoToque(tx, u, 'sst_mudanca', id, pedido, { dia, funcao_id: nova });
      if (repetida) return { ...GUARDADO, repetido: true, anotacao: `mudanca/${repetida}` };
      const era = x.mudanca;
      if (era?.dia === dia && era.funcaoId === nova) return jaEstava(`mudanca/${era.id}`);
      await conferirVersao(tx, u, a, versao);
      const f = a.e.funcoes.get(nova);
      if (!f || f.excluida || nova === x.funcaoId) throw recusa('Escolha a função nova entre as do cadastro, diferente da de hoje.', 'FUNCAO_INVALIDA');
      conferirDia(dia, diasDaMudanca(x));
      const quem = quemFaz(u);
      // Uma mudança por vez: a que estava marcada dá lugar à nova. A igual a esta, de quando a pessoa já tinha ido e voltado, também.
      await tx.execute(sql`
        update sst_mudanca set desfeito_em = clock_timestamp(), desfeito_por = ${quem.id}::uuid, desfeito_por_nome = ${quem.nome}
         where tenant_id = ${u.tenantId}::uuid and colaborador_id = ${id}::uuid and desfeito_em is null
           and (id = ${era?.id ?? null}::uuid or (dia = ${dia}::date and funcao_id = ${nova}::uuid))`);
      const [linha] = linhas(
        await tx.execute(sql`
          insert into sst_mudanca (tenant_id, colaborador_id, dia, funcao_id, pedido, anotado_por, anotado_por_nome)
          values (${u.tenantId}::uuid, ${id}::uuid, ${dia}::date, ${nova}::uuid, ${pedido}::uuid, ${quem.id}::uuid, ${quem.nome}) returning id::text as id`),
      );
      await anotar(
        this.auditoria, tx, u, 'mudanca',
        { pessoa: x.p.nome, para: f.nome, dia, ...(era ? { era: `${a.e.funcoes.get(era.funcaoId)?.nome || 'outra função'}, em ${era.dia}` } : {}) },
        { colaboradorId: id, unidadeId: x.loja.id },
      );
      return { ...GUARDADO, anotacao: `mudanca/${linha.id}` };
    });
  }

  /** Qualquer anotação da gaveta. Ela não sai do banco: ganha quem desfez e quando, e deixa de contar. */
  async desfazer(u: AuthUser, unidade: string | null, pessoa: string, corpo: unknown, agora = new Date()): Promise<Anotado> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { que, anotacao } = lerPelaPorta(DesfazerDto, corpo);
    return naPessoa(this.db, u, unidade, pessoa, agora, async (tx, a, id) => {
      if (que !== 'exame') quemTrabalha(a);
      const tabela = ONDE_ESTA[que];
      const [l] = linhas(
        await tx.execute(sql`
          select id::text as id, ${DE_QUE[que]} as de_que, to_char(dia, 'YYYY-MM-DD') as dia, (desfeito_em is not null) as desfeita from ${sql.identifier(tabela)}
           where id = ${anotacao}::uuid and tenant_id = ${u.tenantId}::uuid and colaborador_id = ${id}::uuid`),
      );
      if (!l) throw naoAchei('Esta anotação não está mais aqui. Abra de novo.', 'ANOTACAO_NAO_ENCONTRADA');
      if (l.desfeita) return { feito: 'Já estava desfeito.', repetido: true };
      await this.desfaz(tx, u, tabela, l.id);
      await anotar(
        this.auditoria, tx, u, 'desfez', { pessoa: a.x ? a.x.p.nome : a.s.nome, desfez: escrito(que, l.de_que, a.e.funcoes), dia: l.dia },
        { colaboradorId: id, unidadeId: (a.x ?? a.s).loja.id },
      );
      return { feito: 'Desfeito, com quem desfez.' };
    });
  }

  private async desfaz(tx: Executor, u: AuthUser, tabela: TabelaDaPessoa, id: string): Promise<void> {
    const quem = quemFaz(u);
    await tx.execute(sql`
      update ${sql.identifier(tabela)} set desfeito_em = clock_timestamp(), desfeito_por = ${quem.id}::uuid, desfeito_por_nome = ${quem.nome}
       where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and desfeito_em is null`);
  }
}

/** O tipo que não cabe nesta pessoa: a gaveta não o oferece, e a frase diz onde ele se anota. */
function conferirTipo(a: Aberta, tipo: TipoDeExame): void {
  const naRescisao = prazosDasPessoasDisponivel();
  if (tipo === 'saida' && naRescisao) throw conflito('O exame de saída é anotado na rescisão, em Pessoas › Prazos e sindicato.', 'ANOTE_NA_RESCISAO');
  if (a.s || tiposDeExame(a.x, naRescisao).includes(tipo)) return;
  const { nome } = a.x.p;
  if (tipo === 'entrada') throw conflito(`O exame de entrada de ${nome} veio da Contratação. Se o dia não está certo, acerte em Pessoas › Contratação.`, 'VEIO_DA_CONTRATACAO');
  throw recusa(`${nome} não tem o último dia marcado. O exame de saída é de quem vai sair.`, 'TIPO_INVALIDO');
}

/** A função para a qual o exame foi feito: no de mudança, a nova que já tem dia. */
const funcaoDoExame = (a: Aberta, tipo: TipoDeExame): string | null => (tipo === 'mudanca' ? (a.x?.mudanca?.funcaoId ?? null) : null) ?? a.x?.funcaoId ?? null;
