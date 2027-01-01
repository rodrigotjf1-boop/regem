import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { chaveSegredosDisponivel, cifrar } from '../../common/cifra-segredo';
import { entregadorDeForaLigado } from '../../common/entregador-de-fora';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { inserirAuditoriaDaDistribuicao, type AutorDaDistribuicao } from '../distribuicao/distribuicao-auditoria';
import { conflito, iso, linhas, naoAchei, recusa, UUID } from './comum';
import { telefoneE164 } from './corpo-da-lalamove';
import { BuscaDto, GuardarChaveDto, TirarChaveDto, type SITUACOES_DA_CHAVE } from './dto/entregador-de-fora.dto';
import { PortaDaLalamoveService } from './porta-da-lalamove.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Situacao = (typeof SITUACOES_DA_CHAVE)[number];
/** A mesma expressão na leitura e na gravação condicional. Com a chave guardada, quem liga é o presidente, nos ajustes da loja. */
const SITUACAO = sql`(case when s.credencial is null then 'sem_chave' when s.ligado then 'ligada' else 'com_chave' end)`;
const NO_MAXIMO = 50;

/** O QUE O CONSOLE DA DMS FAZ COM A LALAMOVE: guardar, trocar e tirar a credencial de cada loja. Nunca a mostra, e nunca chama um entregador. */
@Injectable()
export class EntregadorDeForaConsoleService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly lalamove: PortaDaLalamoveService,
  ) {}

  private async ler(filtro: ReturnType<typeof sql>, limite: number) {
    const lidas = linhas(
      await this.db.execute(sql`
        select u.id::text as id, u.nome as loja, e.nome as empresa, ${SITUACAO} as situacao, s.credencial_final as final, s.ambiente, s.credencial_em as em, s.credencial_por as por,
               s.resposta, s.motivo, c.end_cidade as cidade, c.contato_loja as contato, c.whatsapp, c.end_lat is not null and c.end_lng is not null as ponto
          from unidade u
          join empresa e on e.id = u.tenant_id
          left join entrega_fora_servico s on s.unidade_id = u.id and s.tenant_id = u.tenant_id and s.servico = 'lalamove'
          left join lateral (select * from cardapio_config x where x.tenant_id = u.tenant_id and (x.unidade_id = u.id or x.unidade_id is null) order by (x.unidade_id is null), x.unidade_id limit 1) c on true
         where u.deleted_at is null and ${filtro}
         order by (s.credencial is null), e.nome, u.nome, u.id limit ${limite}`),
    );
    return lidas.map((l) => ({
      id: l.id as string, loja: l.loja as string, empresa: l.empresa as string, situacao: l.situacao as Situacao, final: l.final ?? null, ambiente: l.ambiente ?? null, em: iso(l.em), por: l.por ?? null,
      resposta: l.situacao === 'sem_chave' ? null : l.resposta ?? null, motivo: l.situacao === 'sem_chave' ? null : l.motivo ?? null, cidade: l.cidade ?? null,
      // O que a Lalamove pede da loja, e que só a loja preenche.
      falta: [
        ...(l.cidade ? [] : ['a cidade']), ...(telefoneE164(l.contato) ?? telefoneE164(l.whatsapp) ? [] : ['o telefone']), ...(l.ponto ? [] : ['o ponto no mapa']),
      ],
    }));
  }

  async lojas(consulta: unknown) {
    const busca = (lerPelaPorta(BuscaDto, consulta ?? {}).busca ?? '').trim();
    const parecido = `%${busca.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    const filtro = busca ? sql`(u.nome ilike ${parecido} or e.nome ilike ${parecido})` : sql`s.credencial is not null`;
    return { ligado: entregadorDeForaLigado(), busca, lojas: await this.ler(filtro, NO_MAXIMO), noMaximo: NO_MAXIMO };
  }

  private async daLoja(unidadeId: string) {
    const [l] = UUID.test(String(unidadeId)) ? await this.ler(sql`u.id = ${unidadeId}::uuid`, 1) : [];
    if (!l) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    return l;
  }
  private mudou = () => conflito('Esta loja mudou desde que você abriu a tela. Confira de novo.', 'SITUACAO_MUDOU');

  async guardar(unidadeId: string, corpo: unknown, autor: AutorDaDistribuicao) {
    const p = lerPelaPorta(GuardarChaveDto, corpo);
    const loja = await this.daLoja(unidadeId);
    if (loja.situacao !== p.situacaoVista) throw this.mudou();
    if (!chaveSegredosDisponivel()) throw conflito('O servidor está sem a chave que cifra as credenciais (SEGREDOS_CHAVE).', 'SEM_COFRE');
    const serve = await this.lalamove.conferirCredencial({ chave: p.chave, segredo: p.segredo, ambiente: p.ambiente });
    if (serve === 'recusada') throw recusa('A Lalamove não aceitou esta chave. Confira a chave, o segredo e se ela é de teste ou de produção.', 'CHAVE_RECUSADA');
    if (serve === 'nao_respondeu') throw conflito('A Lalamove não respondeu agora. Nada foi guardado. Tente de novo.', 'SEM_RESPOSTA');
    const cifrada = cifrar(JSON.stringify({ chave: p.chave, segredo: p.segredo }));
    const final = p.chave.slice(-4);
    await this.db.transaction(async (tx: any) => {
      // A credencial trocada não desliga a loja: a conta é a mesma, e a próxima pergunta de preço confere.
      const gravou = linhas(
        await tx.execute(sql`
          insert into entrega_fora_servico as s (unidade_id, servico, tenant_id, credencial, credencial_final, ambiente, credencial_em, credencial_por)
          select u.id, 'lalamove', u.tenant_id, ${cifrada}, ${final}, ${p.ambiente}, clock_timestamp(), ${autor?.nome ?? null}
            from unidade u where u.id = ${unidadeId}::uuid and u.deleted_at is null
          on conflict (unidade_id, servico) do update
             set credencial = excluded.credencial, credencial_final = excluded.credencial_final, ambiente = excluded.ambiente, credencial_em = excluded.credencial_em,
                 credencial_por = excluded.credencial_por, motivo = null, updated_at = clock_timestamp()
           where s.tenant_id = excluded.tenant_id and ${SITUACAO} = ${p.situacaoVista}
          returning s.unidade_id`),
      );
      if (!gravou.length) throw this.mudou();
      await inserirAuditoriaDaDistribuicao(tx, autor, 'lalamove_guardou_chave', unidadeId, { ambiente: p.ambiente, final, antes: p.situacaoVista });
    });
    return { loja: await this.daLoja(unidadeId) };
  }

  async tirar(unidadeId: string, corpo: unknown, autor: AutorDaDistribuicao) {
    const p = lerPelaPorta(TirarChaveDto, corpo);
    const loja = await this.daLoja(unidadeId);
    if (loja.situacao !== p.situacaoVista || loja.situacao === 'sem_chave') throw this.mudou();
    await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from entrega_fora_servico where unidade_id = ${unidadeId}::uuid and servico = 'lalamove' for update`);
      // Sem a credencial ninguém lê nem cancela: a corrida que está na rua ficaria sem quem a acompanhe.
      const [viva] = linhas(await tx.execute(sql`select 1 as viva from entrega_fora_corrida where unidade_id = ${unidadeId}::uuid and servico = 'lalamove' and fim_em is null limit 1`));
      if (viva) throw conflito('Esta loja tem uma corrida da Lalamove em andamento. Espere ela acabar.', 'CORRIDA_NA_RUA');
      const tirou = linhas(
        await tx.execute(sql`
          update entrega_fora_servico s
             set ligado = false, resposta = 'nao_conferido', motivo = null, conferido_em = null, credencial = null, credencial_final = null, ambiente = null, credencial_em = null, credencial_por = null,
                 updated_at = clock_timestamp()
           where s.unidade_id = ${unidadeId}::uuid and s.servico = 'lalamove' and ${SITUACAO} = ${p.situacaoVista} returning s.unidade_id`),
      );
      if (!tirou.length) throw this.mudou();
      await inserirAuditoriaDaDistribuicao(tx, autor, 'lalamove_tirou_chave', unidadeId, { final: loja.final, antes: p.situacaoVista });
    });
    return { loja: await this.daLoja(unidadeId) };
  }
}
