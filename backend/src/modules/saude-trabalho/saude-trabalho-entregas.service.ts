import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { mesmaPeca } from './contas-da-saude';
import { EntregaDto, TreinoDto, TrocarDto } from './dto/saude-trabalho.dto';
import { diaBr, minuscula } from './frases-da-saude';
import { conferirDia, conferirVersao, faltaConfirmar, jaEstava, mesmoToque, naPessoa, quemTrabalha, type Anotado } from './gravacao-na-pessoa';
import { diasQueValem, pecasParaEntregar } from './pessoa-na-tela';
import { MOTIVOS_DA_TROCA, PALAVRAS_DO_TREINO } from './regras-da-saude';
import { anotar, conflito, exigirDisponivel, exigirQueGrave, linhas, naoAchei, quemFaz, recusa } from './saude-trabalho.comum';
import { oQueVale } from './saude-trabalho.leitura';
import { uniformeDaLoja } from './saude-trabalho.service';

// O TREINO QUE ALGUÉM ENSINOU E O EQUIPAMENTO ENTREGUE. A loja anota o dia, e quem confirma é a própria pessoa: nada daqui confirma por ela.
// O nome de quem ensinou fica na linha do treino e não vai para a trilha.

@Injectable()
export class SaudeTrabalhoEntregasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async treino(u: AuthUser, unidade: string | null, pessoa: string, corpo: unknown, agora = new Date()): Promise<Anotado> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { treino, dia, ensinou, versao, pedido } = lerPelaPorta(TreinoDto, corpo);
    return naPessoa(this.db, u, unidade, pessoa, agora, async (tx, a, id) => {
      const x = quemTrabalha(a);
      const feito = `Guardado. ${faltaConfirmar(a.e.ajustes.confirma, x.p.nome)}`;
      const repetida = await mesmoToque(tx, u, 'sst_treino', id, pedido, { como: 'pratica', treino, dia, ensinou });
      if (repetida) return { feito, repetido: true, anotacao: `treino/${repetida}` };
      const [igual] = linhas(
        await tx.execute(sql`
          select id::text as id, ensinou from sst_treino
           where tenant_id = ${u.tenantId}::uuid and colaborador_id = ${id}::uuid and treino = ${treino} and como = 'pratica' and dia = ${dia}::date and desfeito_em is null`),
      );
      if (igual?.ensinou === ensinou) return jaEstava(`treino/${igual.id}`);
      await conferirVersao(tx, u, a, versao);
      const { nome, de } = PALAVRAS_DO_TREINO[treino];
      if (igual) throw conflito(`O treino ${de} de ${diaBr(dia)} já está anotado, com outro nome de quem ensinou. Se está errado, desfaça e anote de novo.`, 'TREINO_JA_ANOTADO');
      conferirDia(dia, diasQueValem(x));
      const quem = quemFaz(u);
      const [nova] = linhas(
        await tx.execute(sql`
          insert into sst_treino (tenant_id, colaborador_id, treino, como, dia, ensinou, pedido, anotado_por, anotado_por_nome)
          values (${u.tenantId}::uuid, ${id}::uuid, ${treino}, 'pratica', ${dia}::date, ${ensinou}, ${pedido}::uuid, ${quem.id}::uuid, ${quem.nome}) returning id::text as id`),
      );
      await anotar(this.auditoria, tx, u, 'treino', { pessoa: x.p.nome, treino: nome, dia }, { colaboradorId: id, unidadeId: x.loja.id });
      return { feito, anotacao: `treino/${nova.id}` };
    });
  }

  /** Uma peça das que a gaveta ofereceu. O nome gravado é o da lista, nunca o digitado. */
  async entrega(u: AuthUser, unidade: string | null, pessoa: string, corpo: unknown, agora = new Date()): Promise<Anotado> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { peca, dia, quantidade, versao, pedido, ...dito } = lerPelaPorta(EntregaDto, corpo);
    const chave = mesmaPeca(peca);
    const ca = dito.ca ?? null;
    // Sem dizer o motivo, a entrega leva o que já estava marcado: por isso ele só entra na comparação quando veio.
    const motivoDito: Record<string, string> = dito.trocaMotivo ? { troca_motivo: dito.trocaMotivo } : {};
    return naPessoa(this.db, u, unidade, pessoa, agora, async (tx, a, id) => {
      const x = quemTrabalha(a);
      const feito = `Anotado. ${faltaConfirmar(a.e.ajustes.confirma, x.p.nome)}`;
      const repetida = await mesmoToque(tx, u, 'sst_entrega', id, pedido, { peca_chave: chave, dia, ca, quantidade, ...motivoDito });
      if (repetida) return { feito, repetido: true, anotacao: `entrega/${repetida}` };
      const [igual] = linhas(
        await tx.execute(sql`
          select id::text as id, ca, quantidade, troca_motivo from sst_entrega
           where tenant_id = ${u.tenantId}::uuid and colaborador_id = ${id}::uuid and peca_chave = ${chave} and dia = ${dia}::date and desfeito_em is null`),
      );
      if (igual && igual.ca === ca && igual.quantidade === quantidade && (!dito.trocaMotivo || igual.troca_motivo === dito.trocaMotivo)) return jaEstava(`entrega/${igual.id}`);
      await conferirVersao(tx, u, a, versao);
      const daLista = pecasParaEntregar(x, { v: oQueVale(a.e, x.loja), uniforme: await uniformeDaLoja(tx, u.tenantId, x.loja.id) }).find((p) => mesmaPeca(p.nome) === chave);
      if (!daLista) throw recusa('Escolha uma peça da lista.', 'PECA_INVALIDA');
      const { nome, protecao, ultima } = daLista;
      if (igual) throw conflito(`A entrega de ${minuscula(nome)} de ${diaBr(dia)} já está anotada, com outros dados. Se está errada, desfaça e anote de novo.`, 'ENTREGA_JA_ANOTADA');
      if (ca && !protecao) throw recusa(`${nome} não é equipamento de proteção, e não tem CA.`, 'CA_SEM_PROTECAO');
      if (dito.trocaMotivo && !ultima) throw recusa(`${x.p.nome} ainda não tem ${minuscula(nome)}: não há o que trocar.`, 'SEM_O_QUE_TROCAR');
      conferirDia(dia, diasQueValem(x));
      if (ultima && dia < ultima) throw recusa(`A última entrega de ${minuscula(nome)} foi em ${diaBr(ultima)}. A nova é depois desse dia.`, 'DIA_FORA');
      const trocaMotivo = dito.trocaMotivo ?? daLista.trocar;
      const quem = quemFaz(u);
      const [nova] = linhas(
        await tx.execute(sql`
          insert into sst_entrega (tenant_id, colaborador_id, peca, peca_chave, protecao, ca, dia, quantidade, troca_motivo, pedido, anotado_por, anotado_por_nome)
          values (${u.tenantId}::uuid, ${id}::uuid, ${nome}, ${chave}, ${protecao}, ${ca}, ${dia}::date, ${quantidade}::smallint, ${trocaMotivo}, ${pedido}::uuid, ${quem.id}::uuid, ${quem.nome})
          returning id::text as id`),
      );
      await anotar(
        this.auditoria, tx, u, 'entrega', { pessoa: x.p.nome, peca: nome, dia, quantidade, ...(ca ? { ca } : {}), ...(trocaMotivo ? { troca: MOTIVOS_DA_TROCA[trocaMotivo] } : {}) },
        { colaboradorId: id, unidadeId: x.loja.id },
      );
      return { feito, anotacao: `entrega/${nova.id}` };
    });
  }

  /** "Precisa trocar", com o motivo, e "Não precisa mais", sem ele: a peça que a pessoa tem com ela hoje. */
  async trocar(u: AuthUser, unidade: string | null, pessoa: string, corpo: unknown, agora = new Date()): Promise<Anotado> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { entrega, motivo, versao } = lerPelaPorta(TrocarDto, corpo);
    return naPessoa(this.db, u, unidade, pessoa, agora, async (tx, a, id) => {
      const x = quemTrabalha(a);
      const e = x.entregas.find((y) => y.id === entrega.toLowerCase());
      if (!e) throw naoAchei('Esta entrega não está mais na gaveta. Abra de novo.', 'ENTREGA_NAO_ENCONTRADA');
      const feito = motivo ? 'Marcado: precisa trocar.' : 'Guardado: não precisa trocar.';
      if ((e.trocar?.motivo ?? null) === motivo) return { feito, repetido: true };
      await conferirVersao(tx, u, a, versao);
      // O dia é o da primeira vez que alguém viu: mudar o motivo não o empurra.
      const desde = motivo ? (e.trocar?.desde ?? x.loja.hoje) : null;
      await tx.execute(sql`
        update sst_entrega set trocar_desde = ${desde}::date, trocar_motivo = ${motivo}
         where id = ${e.id}::uuid and tenant_id = ${u.tenantId}::uuid and colaborador_id = ${id}::uuid and desfeito_em is null`);
      await anotar(this.auditoria, tx, u, 'trocar', { pessoa: x.p.nome, peca: e.peca, motivo: motivo ? MOTIVOS_DA_TROCA[motivo] : 'Não precisa mais' }, { colaboradorId: id, unidadeId: x.loja.id });
      return { feito };
    });
  }
}
