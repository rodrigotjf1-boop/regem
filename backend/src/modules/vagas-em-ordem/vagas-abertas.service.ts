import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { paginaDaLinha, temTipoDeVaga, type PaginaDeVagas } from '../vagas/vagas';
import { encerrarConvitesDaVaga } from './ganchos-das-vagas';
import { TelaDasVagasService } from './tela-das-vagas.service';
import { doCadastro, oQueNaoPodeNaVaga, textoPronto } from './texto-da-vaga';
import { conflito, exigirDisponivel, instante, linhas, listaPg, mudouAVaga, naoAchei, naTrilha, quemFaz, recusar, type Executor } from './vagas-em-ordem.comum';

export interface HorarioPedido {
  dias: string[];
  entrada: string;
  saida: string;
}

const horarioIgual = (): never => recusar('A hora de sair precisa ser diferente da de entrar.', 'HORARIO_IGUAL');

/**
 * A VAGA ABERTA (CV4): os dias e o horário, que a ordem das fichas usa, e o texto da loja. Quem diz se a função está aberta é a Página de vagas, e
 * por isso abrir e fechar aqui muda as duas, na mesma transação, com a linha da página travada. Sem nenhuma vaga aberta, a página sai do ar (é a
 * regra dela), e volta com a primeira que abrir.
 */
@Injectable()
export class VagasAbertasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly telas: TelaDasVagasService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async abrir(u: AuthUser, unidade: string | null, d: HorarioPedido & { lojaId: string; funcao: string }, agora = new Date()): Promise<{ id: string; versao: number }> {
    exigirDisponivel();
    if (d.entrada === d.saida) horarioIgual();
    const loja = (await this.telas.lojas(u, unidade)).find((l) => l.id === d.lojaId);
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    const { id: autor, nome } = quemFaz(u);
    const r = await this.db.transaction(async (tx) => {
      const pagina = await this.daPagina(tx, u.tenantId, loja.id);
      const f = pagina.funcoes.find((x) => x.codigo === d.funcao);
      if (!f) recusar('Esta função não está na Página de vagas da loja. Inclua lá primeiro.', 'FUNCAO_FORA_DA_PAGINA');
      const [viva] = linhas(await tx.execute(sql`
        select id::text as id, versao, dias, entrada, saida from vaga_aberta
         where tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid and funcao = ${d.funcao} and fechada_em is null for update`));
      if (viva && f!.aberta) {
        // O segundo toque, com o mesmo pedido: a vaga já está como a pessoa quer.
        const mesma = viva.entrada === d.entrada && viva.saida === d.saida && [...viva.dias].sort().join() === [...d.dias].sort().join();
        if (mesma) return { id: String(viva.id), versao: Number(viva.versao), nova: false };
        throw conflito('Esta vaga já está aberta. Mude os dias e o horário nela.', 'JA_ABERTA', { id: viva.id });
      }
      if (viva) await tx.execute(sql`update vaga_aberta set fechada_em = ${instante(agora.getTime())} where id = ${viva.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      const [nova] = linhas(await tx.execute(sql`
        insert into vaga_aberta (tenant_id, unidade_id, funcao, dias, entrada, saida, aberta_em, aberta_por, aberta_por_nome, mudou_em)
        values (${u.tenantId}::uuid, ${loja.id}::uuid, ${d.funcao}, ${listaPg(d.dias)}::text[], ${d.entrada}, ${d.saida}, ${instante(agora.getTime())}, ${autor}::uuid, ${nome}, ${instante(agora.getTime())})
        returning id::text as id, versao`));
      if (!f!.aberta) await this.gravarNaPagina(tx, u.tenantId, loja.id, pagina, d.funcao, true);
      return { id: String(nova.id), versao: Number(nova.versao), nova: true };
    });
    if (r.nova) await naTrilha(this.auditoria, u, 'aberta', { funcao: d.funcao, dias: d.dias, entrada: d.entrada, saida: d.saida }, { unidadeId: loja.id, tipo: 'vaga_aberta', id: r.id });
    return { id: r.id, versao: r.versao };
  }

  async mudar(u: AuthUser, unidade: string | null, id: string, d: HorarioPedido & { versao: number }, agora = new Date()): Promise<{ versao: number }> {
    exigirDisponivel();
    if (d.entrada === d.saida) horarioIgual();
    const vaga = await this.telas.vaga(u, unidade, id);
    const [r] = linhas(await this.db.execute(sql`
      update vaga_aberta set dias = ${listaPg(d.dias)}::text[], entrada = ${d.entrada}, saida = ${d.saida}, versao = versao + 1, mudou_em = ${instante(agora.getTime())}
       where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and versao = ${d.versao} and fechada_em is null returning versao`));
    if (!r) throw mudouAVaga();
    await naTrilha(
      this.auditoria, u, 'mudada', { funcao: vaga.funcao, de: { dias: vaga.dias, entrada: vaga.entrada, saida: vaga.saida }, para: { dias: d.dias, entrada: d.entrada, saida: d.saida } },
      { unidadeId: vaga.loja.id, tipo: 'vaga_aberta', id },
    );
    return { versao: Number(r.versao) };
  }

  /** Fechar: sai da Página de vagas, e o convite sem resposta deixa de valer. Quem já marcou a entrevista continua marcado. */
  async fechar(u: AuthUser, unidade: string | null, id: string, d: { versao: number }, agora = new Date()): Promise<{ fechada: true }> {
    exigirDisponivel();
    const vaga = await this.telas.vaga(u, unidade, id);
    await this.db.transaction(async (tx) => {
      const pagina = await this.daPagina(tx, u.tenantId, vaga.loja.id);
      const [r] = linhas(await tx.execute(sql`
        update vaga_aberta set fechada_em = ${instante(agora.getTime())}, versao = versao + 1, mudou_em = ${instante(agora.getTime())}
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and versao = ${d.versao} and fechada_em is null returning id`));
      if (!r) throw mudouAVaga();
      await this.gravarNaPagina(tx, u.tenantId, vaga.loja.id, pagina, vaga.funcao, false);
      await encerrarConvitesDaVaga(tx, u.tenantId, [id], agora);
    });
    await naTrilha(this.auditoria, u, 'fechada', { funcao: vaga.funcao }, { unidadeId: vaga.loja.id, tipo: 'vaga_aberta', id });
    return { fechada: true };
  }

  /** O texto da loja no lugar do pronto. O que a lei não deixa não se guarda, venha de quem vier. Vazio: volta o pronto. */
  async guardarTexto(u: AuthUser, unidade: string | null, id: string, d: { versao: number; texto: string }, agora = new Date()): Promise<{ versao: number }> {
    exigirDisponivel();
    const vaga = await this.telas.vaga(u, unidade, id);
    const texto = d.texto.trim();
    const dados = await this.telas.doTexto(u.tenantId, vaga);
    // O pronto, sem mudança nenhuma, continua pronto: acompanha os dias, o horário e os benefícios da vaga.
    const guardar = !texto || texto === textoPronto(dados) ? null : texto;
    // O nome da empresa e o da loja vêm do cadastro, e não são escolha de ninguém para a vaga.
    const achados = oQueNaoPodeNaVaga(guardar, doCadastro(dados));
    if (achados.length) recusar(achados[0].motivo, 'TEXTO_QUE_A_LEI_NAO_DEIXA', undefined, achados);
    if (guardar === vaga.texto) return { versao: vaga.versao };
    const [r] = linhas(await this.db.execute(sql`
      update vaga_aberta set texto = ${guardar}, versao = versao + 1, mudou_em = ${instante(agora.getTime())}
       where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and versao = ${d.versao} and fechada_em is null returning versao`));
    if (!r) throw mudouAVaga();
    await naTrilha(this.auditoria, u, 'texto', { funcao: vaga.funcao, letras: guardar?.length ?? 0 }, { unidadeId: vaga.loja.id, tipo: 'vaga_aberta', id });
    return { versao: Number(r.versao) };
  }

  private async daPagina(tx: Executor, tenantId: string, lojaId: string): Promise<PaginaDeVagas> {
    const [l] = linhas(await tx.execute(sql`select * from vaga_pagina where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid for update`));
    if (!l) throw conflito('A loja ainda não tem a Página de vagas. Monte a página primeiro.', 'SEM_PAGINA');
    return paginaDaLinha(l);
  }

  private async gravarNaPagina(tx: Executor, tenantId: string, lojaId: string, p: PaginaDeVagas, funcao: string, aberta: boolean): Promise<void> {
    const funcoes = p.funcoes.map((x) => (x.codigo === funcao ? { ...x, aberta } : x));
    // A página que a loja desligou com vaga aberta continua desligada: só volta sozinha a que estava sem nenhuma.
    const ligada = funcoes.some((x) => x.aberta) && (p.ligada || (!p.funcoes.some((x) => x.aberta) && temTipoDeVaga(p)));
    await tx.execute(sql`
      update vaga_pagina set funcoes = ${JSON.stringify(funcoes)}::jsonb, ligada = ${ligada}, atualizado_em = clock_timestamp()
       where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid`);
  }
}
