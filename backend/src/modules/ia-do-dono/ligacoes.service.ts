import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { exigirBooleano } from '../../common/exigir';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { acessoDaPessoa, alcanceDaLigacao, type AcessoDaPessoa } from './acesso';
import {
  conflito, daPorta, exigirAberta, exigirPresidente, lerCorpo, lerVersao, linhas, listaPg, marcaDe, naAuditoria, naoAchei, naoEncontrada, naVezDaIa, proibido, recusa, segredoNovo, UUID, type Executor,
} from './comum';
import { enderecoDaLigacao } from './enderecos';
import { AJUSTE_PADRAO, ateDepoisDeRenovar, ehAssunto, ehIa, fimDaLigacao, LIMITES_POR_HORA, naOrdem, situacaoDaLigacao, VALE_DIAS, type Assunto, type Ia } from './ligacao.contas';
import { IaDoDonoPinService } from './pin.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LIGAR, MUDAR, RENOVAR, RELIGAR E DESLIGAR uma IA (fase VI3, mig 655). Só o presidente, e tudo com o PIN de aprovação, menos desligar: parar
// alguma coisa nunca pode ser difícil. O gerente pede, e a ligação dele só vê a loja dele.

export interface Ajuste { valeDias: number; limiteHora: number; venda99: boolean; versao: number }
export async function ajusteDaEmpresa(ex: Executor, tenantId: string): Promise<Ajuste> {
  const [l] = linhas(await ex.execute(sql`select vale_dias as "valeDias", limite_hora as "limiteHora", venda_99 as "venda99", versao from ia_dono_ajuste where tenant_id = ${tenantId}::uuid`));
  return l ? { valeDias: Number(l.valeDias), limiteHora: Number(l.limiteHora), venda99: l.venda99 === true, versao: Number(l.versao) } : { ...AJUSTE_PADRAO, versao: 0 };
}

/** O que os serviços leem de uma ligação. */
export interface Ligacao {
  id: string; tenantId: string; ia: Ia; colaboradorId: string; unidadeId: string | null; assuntos: Assunto[]; marca: string; desde: string; ate: string; valeDias: number;
  parouPor: 'limite' | 'codigo' | null; desligadaPorque: 'pessoa' | 'acesso' | null; versao: number;
}
export const CAMPOS_DA_LIGACAO = sql.raw(`l.id::text as id, l.tenant_id::text as "tenantId", l.ia, l.colaborador_id::text as "colaboradorId", l.unidade_id::text as "unidadeId", l.assuntos, l.marca,
  l.desde::text as desde, l.ate::text as ate, l.vale_dias as "valeDias", l.parou_por as "parouPor", l.desligada_porque as "desligadaPorque", l.versao`);
export const comoLigacao = (l: any): Ligacao => ({
  id: l.id, tenantId: l.tenantId, ia: l.ia, colaboradorId: l.colaboradorId, unidadeId: l.unidadeId ?? null, assuntos: naOrdem(l.assuntos ?? []), marca: l.marca, desde: l.desde, ate: l.ate,
  valeDias: Number(l.valeDias), parouPor: l.parouPor ?? null, desligadaPorque: l.desligadaPorque ?? null, versao: Number(l.versao),
});

/** Encerra os acessos e os códigos ainda abertos: o que já foi emitido para de valer na hora. O código vence, e não fica como usado: só a segunda
 *  apresentação dele diz que alguém mais o tem. */
export async function encerrarAcessos(ex: Executor, ligacaoId: string): Promise<void> {
  await ex.execute(sql`update ia_dono_token set encerrado_em = clock_timestamp() where ligacao_id = ${ligacaoId}::uuid and encerrado_em is null`);
  await ex.execute(sql`update ia_dono_codigo set vence_em = least(vence_em, clock_timestamp()) where ligacao_id = ${ligacaoId}::uuid and usado_em is null`);
}

const SEM_A_VERSAO_DE_AGORA = 'Esta ligação mudou enquanto a tela estava aberta. Abra de novo.';
const PORQUES = ['pergunta', 'tarefa'] as const;

@Injectable()
export class LigacoesDaIaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pin: IaDoDonoPinService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Cria a ligação e devolve o endereço, uma vez só: o banco guarda a impressão dele. */
  async criar(u: AuthUser, dto: unknown): Promise<{ id: string; endereco: string | null; repetida: boolean; ate: string }> {
    exigirAberta();
    exigirPresidente(u);
    const c = lerCorpo(dto, ['id', 'ia', 'pessoaId', 'assuntos', 'entendi', 'pin']);
    if (typeof c.id !== 'string' || !UUID.test(c.id)) throw recusa('Abra de novo e tente outra vez.', 'FALTA_O_ID');
    if (!ehIa(c.ia)) throw recusa('Escolha o Claude ou o ChatGPT.', 'IA_INVALIDA');
    if (typeof c.pessoaId !== 'string' || !UUID.test(c.pessoaId)) throw recusa('Escolha de quem é a ligação.', 'FALTA_A_PESSOA');
    const assuntos = this.lerAssuntos(c.assuntos);
    if (exigirBooleano(c.entendi, 'entendi') !== true) throw recusa('Marque que você entendeu para onde vai o que ela ler.', 'FALTA_ENTENDER');
    const id = c.id.toLowerCase(), pessoaId = c.pessoaId.toLowerCase(), ia: Ia = c.ia;

    // A mesma tentativa de novo (a resposta se perdeu): é a mesma ligação, e o endereço não aparece outra vez.
    const antes = await this.ler(this.db, u.tenantId, id);
    if (antes) {
      if (antes.ia !== ia || antes.colaboradorId !== pessoaId || antes.assuntos.join() !== assuntos.join()) throw conflito('Abra de novo e tente outra vez.', 'ID_JA_USADO');
      return { id, endereco: null, repetida: true, ate: antes.ate };
    }
    const acesso = await this.acessoPara(this.db, u.tenantId, pessoaId, assuntos);
    await this.pin.conferir(u, c.pin, 'ligar');

    const codigo = segredoNovo(), hoje = hojeISO();
    const feita = await naVezDaIa(this.db, u.tenantId, async (tx) => {
      const ajuste = await ajusteDaEmpresa(tx, u.tenantId);
      // De novo, com a vez na mão: entre a tela e o PIN a pessoa pode ter mudado de loja ou perdido a permissão.
      const agora = await this.acessoPara(tx, u.tenantId, pessoaId, assuntos);
      const unidadeId = agora.presa ? agora.lojas[0].id : null;
      const ate = fimDaLigacao(hoje, ajuste.valeDias);
      const [nova] = linhas(
        await tx.execute(sql`
          insert into ia_dono_ligacao (id, tenant_id, ia, colaborador_id, unidade_id, assuntos, marca, desde, ate, vale_dias, ligada_por)
          values (${id}::uuid, ${u.tenantId}::uuid, ${ia}, ${pessoaId}::uuid, ${unidadeId}::uuid, ${listaPg(assuntos)}::text[], ${marcaDe(codigo)}, ${hoje}::date, ${ate}::date, ${ajuste.valeDias}, ${u.colaboradorId}::uuid)
          on conflict (id) do nothing returning id::text as id`),
      );
      if (!nova) return null;
      // O pedido da pessoa por esta IA foi atendido.
      await tx.execute(sql`
        update assistente_pedido set situacao = 'feito', respondido_em = clock_timestamp(), respondido_por = ${u.colaboradorId}::uuid
         where tenant_id = ${u.tenantId}::uuid and tipo = 'ligacao' and pedido_por = ${pessoaId}::uuid and alvo = ${ia} and situacao = 'aberto'`);
      await this.auditoria.registrarNaTransacao(tx, naAuditoria(u, 'ligada', { ia, pessoa: acesso.nome, assuntos, ate, limiteHora: ajuste.limiteHora }, id, unidadeId));
      return { ate };
    });
    if (feita) return { id, endereco: enderecoDaLigacao(codigo), repetida: false, ate: feita.ate };
    // Dois toques ao mesmo tempo: o outro criou. O endereço que ele mostrou é o que vale.
    const dela = await this.ler(this.db, u.tenantId, id);
    if (!dela) throw conflito('Abra de novo e tente outra vez.', 'ID_JA_USADO');
    return { id, endereco: null, repetida: true, ate: dela.ate };
  }

  /** O que ela pode ver. Vale na consulta seguinte, sem ligar de novo. */
  async mudar(u: AuthUser, id: string, dto: unknown): Promise<{ id: string; assuntos: Assunto[]; versao: number }> {
    exigirAberta();
    exigirPresidente(u);
    const c = lerCorpo(dto, ['assuntos', 'versao', 'pin']);
    const versao = lerVersao(c.versao), assuntos = this.lerAssuntos(c.assuntos);
    const antes = await this.viva(this.db, u.tenantId, id);
    if (antes.versao !== versao) throw conflito(SEM_A_VERSAO_DE_AGORA, 'VERSAO_DE_ANTES');
    await this.acessoPara(this.db, u.tenantId, antes.colaboradorId, assuntos);
    if (antes.assuntos.join() === assuntos.join()) return { id: antes.id, assuntos, versao };
    await this.pin.conferir(u, c.pin, 'mudar');
    return this.gravar(u, antes.id, versao, 'mudada', { de: antes.assuntos, para: assuntos }, sql`assuntos = ${listaPg(assuntos)}::text[]`, (l) => ({ id: l.id, assuntos: l.assuntos, versao: l.versao }));
  }

  /** Mais um prazo inteiro: a que vence logo soma ao fim dela, e a vencida conta de hoje. */
  async renovar(u: AuthUser, id: string, dto: unknown): Promise<{ id: string; ate: string; versao: number }> {
    exigirAberta();
    exigirPresidente(u);
    const c = lerCorpo(dto, ['versao', 'pin']);
    const antes = await this.aRenovar(u, id, lerVersao(c.versao));
    await this.pin.conferir(u, c.pin, 'renovar');
    return this.gravarRenovada(u, antes, await this.novoPrazo(u.tenantId, antes));
  }

  /**
   * Pela página do PIN do Mister (VI4): o PIN já foi conferido ali, e a pessoa assinou a data que leu. Se a conta de agora dá outra (o dia virou, ou o
   * prazo mudou nos ajustes), nada é gravado, e a data de agora volta para ela conferir.
   */
  async renovarAte(u: AuthUser, id: string, lida: { versao: number; ate: string }): Promise<{ mudou: boolean; ate: string }> {
    exigirAberta();
    exigirPresidente(u);
    const antes = await this.aRenovar(u, id, lida.versao);
    const prazo = await this.novoPrazo(u.tenantId, antes);
    if (prazo.ate !== lida.ate) return { mudou: true, ate: prazo.ate };
    return { mudou: false, ate: (await this.gravarRenovada(u, antes, prazo)).ate };
  }

  private async aRenovar(u: AuthUser, id: string, versao: number): Promise<Ligacao> {
    const antes = await this.viva(this.db, u.tenantId, id);
    if (antes.versao !== versao) throw conflito(SEM_A_VERSAO_DE_AGORA, 'VERSAO_DE_ANTES');
    if (antes.parouPor) throw conflito('Esta ligação está parada. Religue primeiro.', 'LIGACAO_PARADA');
    if (situacaoDaLigacao({ parou: false, ate: antes.ate }, hojeISO()) === 'ligada') throw conflito('Ainda não é hora de renovar esta ligação.', 'AINDA_NAO_VENCE');
    await this.acessoPara(this.db, u.tenantId, antes.colaboradorId, antes.assuntos, true);
    return antes;
  }
  private async novoPrazo(tenantId: string, antes: Ligacao): Promise<{ ate: string; valeDias: number }> {
    const { valeDias } = await ajusteDaEmpresa(this.db, tenantId);
    return { valeDias, ate: ateDepoisDeRenovar(antes.ate, valeDias, hojeISO()) };
  }
  private gravarRenovada(u: AuthUser, antes: Ligacao, { ate, valeDias }: { ate: string; valeDias: number }): Promise<{ id: string; ate: string; versao: number }> {
    return this.gravar(u, antes.id, antes.versao, 'renovada', { de: antes.ate, para: ate }, sql`ate = ${ate}::date, vale_dias = ${valeDias}`, (l) => ({ id: l.id, ate: l.ate, versao: l.versao }));
  }

  /** A que parou sozinha volta a ler, com a conta da hora zerada. */
  async religar(u: AuthUser, id: string, dto: unknown): Promise<{ id: string; versao: number; ligarDeNovo: boolean }> {
    exigirAberta();
    exigirPresidente(u);
    const c = lerCorpo(dto, ['porque', 'versao', 'pin']);
    const versao = lerVersao(c.versao);
    const antes = await this.viva(this.db, u.tenantId, id);
    if (antes.versao !== versao) throw conflito(SEM_A_VERSAO_DE_AGORA, 'VERSAO_DE_ANTES');
    if (!antes.parouPor) throw conflito('Esta ligação não está parada.', 'NAO_ESTA_PARADA');
    // Só a que passou do limite tem o que explicar: a que parou pelo código usado duas vezes não foi por tantas consultas.
    const pelaConta = antes.parouPor === 'limite';
    if (pelaConta ? !(PORQUES as readonly unknown[]).includes(c.porque) : c.porque !== undefined) throw recusa('Diga por que foram tantas consultas.', 'FALTA_O_PORQUE');
    await this.acessoPara(this.db, u.tenantId, antes.colaboradorId, antes.assuntos, true);
    await this.pin.conferir(u, c.pin, 'religar');
    return this.gravar(u, antes.id, versao, 'religada', { ...(pelaConta ? { porque: c.porque } : {}), parouPor: antes.parouPor }, sql`parou_em = null, parou_por = null, parou_com = null, parou_limite = null, usos = '{}'`, (l) => ({
      id: l.id,
      versao: l.versao,
      // A que parou por um código usado duas vezes perdeu os acessos: a pessoa autoriza de novo na IA dela, com o mesmo endereço.
      ligarDeNovo: antes.parouPor === 'codigo',
    }));
  }

  /** Sem PIN e sem versão: desligar sempre vence. Vale na hora, também para o acesso já emitido. */
  async desligar(u: AuthUser, id: string): Promise<{ id: string; desligada: true }> {
    exigirAberta();
    exigirPresidente(u);
    const alvo = this.idDaRota(id);
    await naVezDaIa(this.db, u.tenantId, async (tx) => {
      const [l] = linhas(
        await tx.execute(sql`
          update ia_dono_ligacao set desligada_em = coalesce(desligada_em, clock_timestamp()), desligada_por = ${u.colaboradorId}::uuid, desligada_porque = 'pessoa', versao = versao + 1, updated_at = clock_timestamp()
           where id = ${alvo}::uuid and tenant_id = ${u.tenantId}::uuid and desligada_porque is distinct from 'pessoa' returning ia, unidade_id::text as "unidadeId"`),
      );
      if (!l) {
        if (!(await this.ler(tx, u.tenantId, alvo))) throw naoEncontrada();
        return;
      }
      await encerrarAcessos(tx, alvo);
      await this.auditoria.registrarNaTransacao(tx, naAuditoria(u, 'desligada', { ia: l.ia }, alvo, l.unidadeId ?? null));
    });
    return { id: alvo, desligada: true };
  }

  /** A pessoa da ligação não entra mais, ou não vê mais nada do que foi liberado: ela se fecha sozinha. */
  async fecharSemAcesso(tenantId: string, id: string): Promise<boolean> {
    return naVezDaIa(this.db, tenantId, async (tx) => {
      const [l] = linhas(await tx.execute(sql`select ${CAMPOS_DA_LIGACAO} from ia_dono_ligacao l where l.id = ${id}::uuid and l.tenant_id = ${tenantId}::uuid and l.desligada_em is null for update`));
      // De novo, com a linha na mão: o presidente pode ter devolvido o acesso neste instante.
      if (!l || alcanceDaLigacao(comoLigacao(l), await acessoDaPessoa(tx, tenantId, l.colaboradorId))) return false;
      await tx.execute(sql`update ia_dono_ligacao set desligada_em = clock_timestamp(), desligada_porque = 'acesso', versao = versao + 1, updated_at = clock_timestamp() where id = ${id}::uuid`);
      await encerrarAcessos(tx, id);
      await this.auditoria.registrarNaTransacao(tx, daPorta(tenantId, 'sem_acesso', { ia: l.ia }, id, l.unidadeId ?? null));
      return true;
    });
  }

  // ── o pedido do gerente ──

  async pedir(u: AuthUser, dto: unknown): Promise<{ pedido: true; repetido: boolean }> {
    exigirAberta();
    const c = lerCorpo(dto, ['ia']);
    if (!ehIa(c.ia)) throw recusa('Escolha o Claude ou o ChatGPT.', 'IA_INVALIDA');
    const a = await acessoDaPessoa(this.db, u.tenantId, u.colaboradorId);
    if (!a || a.nivel !== 'gerente') throw proibido('Quem pede é o gerente. O presidente liga direto.', 'SO_GERENTE_PEDE');
    if (!a.lojas.length) throw proibido('O seu acesso não está ligado a uma loja. Peça ao presidente para ligar.', 'SEM_LOJA');
    const [novo] = linhas(
      await this.db.execute(sql`
        insert into assistente_pedido (tenant_id, tipo, unidade_id, pedido_por, alvo)
        values (${u.tenantId}::uuid, 'ligacao', ${a.lojas[0].id}::uuid, ${u.colaboradorId}::uuid, ${c.ia})
        on conflict (tenant_id, tipo, unidade_id, pedido_por, alvo) where situacao = 'aberto' do nothing returning id::text as id`),
    );
    if (novo) await this.auditoria.registrar(naAuditoria(u, 'pedida', { ia: c.ia }, novo.id, a.lojas[0].id));
    return { pedido: true, repetido: !novo };
  }

  /** "Agora não". O sim é ligar: criar a ligação da pessoa fecha o pedido dela. */
  async recusarPedido(u: AuthUser, id: string): Promise<{ id: string; situacao: 'agora_nao' }> {
    exigirAberta();
    exigirPresidente(u);
    const alvo = this.idDaRota(id);
    const [l] = linhas(
      await this.db.execute(sql`
        update assistente_pedido set situacao = 'agora_nao', respondido_em = clock_timestamp(), respondido_por = ${u.colaboradorId}::uuid
         where id = ${alvo}::uuid and tenant_id = ${u.tenantId}::uuid and tipo = 'ligacao' and situacao = 'aberto' returning alvo as ia, unidade_id::text as "unidadeId"`),
    );
    if (!l) {
      const [ha] = linhas(await this.db.execute(sql`select situacao from assistente_pedido where id = ${alvo}::uuid and tenant_id = ${u.tenantId}::uuid and tipo = 'ligacao'`));
      if (!ha) throw naoAchei('Pedido não encontrado.', 'PEDIDO_NAO_ENCONTRADO');
      if (ha.situacao !== 'agora_nao') throw conflito('Este pedido já foi respondido.', 'PEDIDO_FECHADO');
      return { id: alvo, situacao: 'agora_nao' };
    }
    await this.auditoria.registrar(naAuditoria(u, 'pedido_recusado', { ia: l.ia }, alvo, l.unidadeId ?? null));
    return { id: alvo, situacao: 'agora_nao' };
  }

  // ── os ajustes ──

  /** O prazo vale para a ligação nova e para a renovada; o limite e a 99, para todas, na consulta seguinte. Passar a incluir a 99 pede o PIN. */
  async ajustar(u: AuthUser, dto: unknown): Promise<Ajuste> {
    exigirAberta();
    exigirPresidente(u);
    const c = lerCorpo(dto, ['valeDias', 'limiteHora', 'venda99', 'versao', 'pin']);
    if (typeof c.versao !== 'number' || !Number.isInteger(c.versao) || c.versao < 0) throw recusa('Abra de novo e tente outra vez.', 'FALTA_A_VERSAO');
    if (!(VALE_DIAS as readonly unknown[]).includes(c.valeDias)) throw recusa('O prazo pode ser de 30, 90 ou 180 dias.', 'PRAZO_INVALIDO');
    if (!(LIMITES_POR_HORA as readonly unknown[]).includes(c.limiteHora)) throw recusa('O limite pode ser de 30, 60 ou 120 consultas por hora.', 'LIMITE_INVALIDO');
    const venda99 = exigirBooleano(c.venda99, 'venda99');
    const antes = await ajusteDaEmpresa(this.db, u.tenantId);
    if (antes.versao !== c.versao) throw conflito('Os ajustes mudaram enquanto a tela estava aberta. Abra de novo.', 'VERSAO_DE_ANTES');
    if (venda99 && !antes.venda99) await this.pin.conferir(u, c.pin, 'incluir_a_99');
    return naVezDaIa(this.db, u.tenantId, async (tx) => {
      const deAgora = await ajusteDaEmpresa(tx, u.tenantId);
      if (deAgora.versao !== c.versao) throw conflito('Os ajustes mudaram enquanto a tela estava aberta. Abra de novo.', 'VERSAO_DE_ANTES');
      await tx.execute(sql`
        insert into ia_dono_ajuste (tenant_id, vale_dias, limite_hora, venda_99, mudado_por) values (${u.tenantId}::uuid, ${c.valeDias}, ${c.limiteHora}, ${venda99}, ${u.colaboradorId}::uuid)
        on conflict (tenant_id) do update set vale_dias = excluded.vale_dias, limite_hora = excluded.limite_hora, venda_99 = excluded.venda_99, mudado_por = excluded.mudado_por,
               versao = ia_dono_ajuste.versao + 1, updated_at = clock_timestamp()`);
      const depois = await ajusteDaEmpresa(tx, u.tenantId);
      await this.auditoria.registrarNaTransacao(tx, naAuditoria(u, 'ajustes', { de: deAgora, para: depois }));
      return depois;
    });
  }

  // ── as peças ──

  private idDaRota(id: string): string {
    if (typeof id !== 'string' || !UUID.test(id)) throw naoEncontrada();
    return id.toLowerCase();
  }

  private lerAssuntos(v: unknown): Assunto[] {
    if (!Array.isArray(v) || !v.length || v.length > 4 || !v.every(ehAssunto) || new Set(v).size !== v.length) throw recusa('Marque pelo menos uma coisa que ela pode ver.', 'ASSUNTOS_INVALIDOS');
    return naOrdem(v);
  }

  /**
   * A pessoa pode ter esta ligação? Tem de entrar no Regem como presidente ou gerente, estar ligada a uma loja e ver, ela mesma, cada assunto: a
   * IA nunca vê mais do que a dona dela. `basta`: na que já existe, sobrar alguma coisa para ver.
   */
  private async acessoPara(ex: Executor, tenantId: string, pessoaId: string, assuntos: readonly Assunto[], basta = false): Promise<AcessoDaPessoa> {
    const a = await acessoDaPessoa(ex, tenantId, pessoaId);
    if (!a) throw recusa('Esta pessoa não entra no Regem como presidente ou gerente.', 'PESSOA_SEM_ACESSO');
    if (!a.lojas.length) throw recusa('Esta pessoa não está ligada a uma loja.', 'PESSOA_SEM_LOJA');
    const fora = assuntos.filter((x) => !a.assuntos.includes(x));
    if (basta ? fora.length === assuntos.length : fora.length) throw recusa('Esta pessoa não vê isso no Regem. A IA dela também não pode ver.', 'ASSUNTO_FORA_DO_ACESSO', { assuntos: fora });
    return a;
  }

  private async ler(ex: Executor, tenantId: string, id: string): Promise<Ligacao | null> {
    const [l] = linhas(await ex.execute(sql`select ${CAMPOS_DA_LIGACAO} from ia_dono_ligacao l where l.id = ${id}::uuid and l.tenant_id = ${tenantId}::uuid`));
    return l ? comoLigacao(l) : null;
  }
  private async viva(ex: Executor, tenantId: string, id: string): Promise<Ligacao> {
    const l = await this.ler(ex, tenantId, this.idDaRota(id));
    if (!l) throw naoEncontrada();
    if (l.desligadaPorque) throw conflito('Esta ligação está desligada. Ligue outra.', 'LIGACAO_DESLIGADA');
    return l;
  }

  /** A gravação só vale sobre a versão que a pessoa viu, e a trilha anda junto. */
  private gravar<T>(u: AuthUser, id: string, versao: number, acao: string, detalhe: Record<string, unknown>, muda: SQL, depois: (l: Ligacao) => T): Promise<T> {
    return naVezDaIa(this.db, u.tenantId, async (tx) => {
      const [l] = linhas(
        await tx.execute(sql`
          update ia_dono_ligacao l set ${muda}, versao = l.versao + 1, updated_at = clock_timestamp()
           where l.id = ${id}::uuid and l.tenant_id = ${u.tenantId}::uuid and l.versao = ${versao} and l.desligada_em is null returning ${CAMPOS_DA_LIGACAO}`),
      );
      if (!l) throw conflito(SEM_A_VERSAO_DE_AGORA, 'VERSAO_DE_ANTES');
      await this.auditoria.registrarNaTransacao(tx, naAuditoria(u, acao, { ia: l.ia, ...detalhe }, id, l.unidadeId ?? null));
      return depois(comoLigacao(l));
    });
  }
}
