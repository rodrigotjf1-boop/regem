import { BadGatewayException, Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { googleDasAvaliacoes } from '../../../common/avaliacoes-com-resposta';
import { cifrar, decifrar } from '../../../common/cifra-segredo';
import { estadoValido, lerVolta, novoPedido, resumoDoEstado, VALIDADE_DO_PEDIDO_MS } from '../../../common/clique-dms';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { repetiuChave } from '../../contas-a-pagar/contas.comum';
import { conflito, exigirDisponivel, exigirPresidente, instante, linhas, naoAchei, naTrilha, oErro, quemFaz, recusar } from '../avaliacoes.comum';
import { googlePronto } from './google-config';
import { FORMATO_DO_PERFIL, GoogleRecusou, PerfilNoGoogle, type MotivoDoGoogle, type PerfilDaLoja, type RespostaNoGoogle } from './google-perfil';

const DO_GOOGLE = 'https://accounts.google.com';

/** O que a tela mostra depois da volta do Google. */
export interface VoltaDoGoogle {
  ligada: boolean;
  situacao: 'ligada' | 'escolher' | null;
  lojaId: string | null;
  loja: string | null;
  mensagem: string;
}

const FRASE: Readonly<Record<MotivoDoGoogle, string>> = {
  esperando: 'O Google ainda não liberou a leitura das avaliações para o Regem. Assim que liberar, elas aparecem aqui.',
  acesso: 'O Google não aceita mais o acesso desta loja. Ligue de novo, com a conta que administra o perfil.',
  fora: 'O Google não respondeu agora. Tente de novo em instantes.',
  incerta: 'O Google não respondeu agora. Tente de novo em instantes.',
  sumiu: 'O Google não mostra mais este perfil. Confira se ele ainda existe e ligue de novo.',
  texto: 'O Google não aceitou o pedido. Tente de novo em instantes.',
};

/**
 * A ligação de cada loja com o Perfil da Empresa no Google: quem liga é o presidente, na página do próprio Google, e o acesso fica cifrado
 * aqui. O pedido vale 10 minutos, só para quem começou, e uma vez. A rede nunca vai de dentro de uma transação.
 */
@Injectable()
export class GoogleLigacaoService {
  private readonly log = new Logger('GoogleAvaliacoes');
  /** Os testes trocam o `buscar` dele por um Google de mentira. */
  readonly google = new PerfilNoGoogle();

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB, private readonly auditoria: AuditoriaService) {}

  private exigir(u: AuthUser): void {
    exigirDisponivel();
    exigirPresidente(u);
    if (!googleDasAvaliacoes() || !googlePronto()) throw conflito(FRASE.esperando, 'GOOGLE_ESPERANDO');
  }

  private async loja(u: AuthUser, lojaId: string): Promise<{ id: string; nome: string }> {
    const [l] = linhas(await this.db.execute(sql`select id::text as id, nome from unidade where id = ${lojaId}::uuid and tenant_id = ${u.tenantId}::uuid and deleted_at is null`));
    if (!l) throw naoAchei('Não achei esta loja na sua empresa.', 'LOJA_NAO_ENCONTRADA');
    return l;
  }

  /** O endereço da página do Google em que o presidente autoriza. */
  async ligar(u: AuthUser, lojaId: string): Promise<{ url: string }> {
    this.exigir(u);
    const loja = await this.loja(u, lojaId);
    const p = novoPedido();
    const agora = Date.now();
    await this.db.execute(sql`
      insert into avaliacao_google_pedido (tenant_id, unidade_id, colaborador_id, estado_hash, verificador_cifrado, vence_em)
      values (${u.tenantId}::uuid, ${loja.id}::uuid, ${u.colaboradorId}::uuid, ${resumoDoEstado(p.estado)}, ${cifrar(p.verificador)}, ${instante(agora + VALIDADE_DO_PEDIDO_MS)})`);
    return { url: this.google.pagina(p.estado, p.desafio) };
  }

  /** A volta do Google. O pedido é gasto antes de tudo: a mesma volta não vale duas vezes. */
  async concluir(u: AuthUser, volta: unknown): Promise<VoltaDoGoogle> {
    this.exigir(u);
    const nao = (mensagem: string, loja?: { id: string; nome: string }): VoltaDoGoogle => ({ ligada: false, situacao: null, lojaId: loja?.id ?? null, loja: loja?.nome ?? null, mensagem });
    const v = lerVolta(volta);
    if (!estadoValido(v.state)) return nao('Esta ligação não foi começada aqui, ou já terminou. Comece de novo em Delivery › Avaliações.');
    const [p] = linhas(await this.db.execute(sql`
      update avaliacao_google_pedido g set concluido_em = clock_timestamp()
        from unidade l
       where g.estado_hash = ${resumoDoEstado(v.state)} and g.tenant_id = ${u.tenantId}::uuid and g.colaborador_id = ${u.colaboradorId}::uuid and g.concluido_em is null
         and l.id = g.unidade_id and l.deleted_at is null
      returning g.unidade_id::text as loja, l.nome, g.verificador_cifrado as verificador, floor(extract(epoch from g.vence_em) * 1000)::float8 as vence`));
    if (!p) return nao('Esta ligação não foi começada aqui, ou já terminou. Comece de novo em Delivery › Avaliações.');
    const loja = { id: p.loja as string, nome: p.nome as string };
    if (v.error) return nao(v.error === 'access_denied' ? 'Você não autorizou no Google. Nada foi ligado.' : 'O Google não terminou a autorização. Comece de novo.', loja);
    if (p.vence < Date.now()) return nao('Passaram os 10 minutos da autorização. Comece de novo.', loja);
    if (!v.code || (v.iss && v.iss !== DO_GOOGLE)) return nao('A volta não veio do Google. Comece de novo.', loja);

    let acesso: { renovacao: string; acesso: string };
    try {
      acesso = await this.google.trocarCodigo(v.code, decifrar(p.verificador));
    } catch (e) {
      if (!(e instanceof GoogleRecusou)) throw e;
      this.log.warn(`a ligação não terminou: ${e.message}`);
      return nao(e.razao === 'SEM_A_PERMISSAO' ? 'Faltou marcar a permissão do Perfil da Empresa na página do Google. Comece de novo e deixe marcada.' : FRASE[e.motivo], loja);
    }
    // A lista dos perfis pode não vir (o Google ainda não liberou a porta): o acesso fica, e a escolha se faz depois.
    let perfis: PerfilDaLoja[] = [];
    let falha: MotivoDoGoogle | null = null;
    try {
      perfis = await this.google.perfis(acesso.acesso);
    } catch (e) {
      if (!(e instanceof GoogleRecusou)) throw e;
      falha = e.motivo;
    }
    const usados = new Set(await this.perfisDeOutras(u.tenantId, loja.id));
    const livres = perfis.filter((x) => !usados.has(x.perfil));
    const quem = quemFaz(u);
    const gravar = (escolhido: PerfilDaLoja | null) => repetirNoImpasse(() => this.db.transaction(async (tx) => {
      const [antes] = linhas(await tx.execute(sql`select perfil from avaliacao_google where unidade_id = ${loja.id}::uuid and tenant_id = ${u.tenantId}::uuid for update`));
      // Ligada de novo com a mesma conta: o perfil de antes continua, se ainda é dela.
      const fica = escolhido ?? livres.find((x) => x.perfil === antes?.perfil) ?? null;
      if (antes?.perfil && antes.perfil !== fica?.perfil) await this.tirarAsDela(tx, u.tenantId, loja.id);
      await tx.execute(sql`
        insert into avaliacao_google (unidade_id, tenant_id, situacao, acesso_cifrado, perfil, perfil_nome, ligada_por, ligada_por_nome, falha)
        values (${loja.id}::uuid, ${u.tenantId}::uuid, ${fica ? 'ligada' : 'escolher'}, ${cifrar(acesso.renovacao)}, ${fica?.perfil ?? null}, ${fica?.nome ?? null}, ${quem.id}::uuid, ${quem.nome},
                ${falha === 'esperando' ? 'esperando' : falha ? 'fora' : null})
        on conflict (unidade_id) do update set situacao = excluded.situacao, acesso_cifrado = excluded.acesso_cifrado, perfil = excluded.perfil, perfil_nome = excluded.perfil_nome,
          ligada_em = clock_timestamp(), ligada_por = excluded.ligada_por, ligada_por_nome = excluded.ligada_por_nome, tentada_em = null, falha = excluded.falha`);
      return fica;
    }));
    let feito: PerfilDaLoja | null;
    try {
      feito = await gravar(livres.length === 1 ? livres[0] : null);
    } catch (e) {
      if (repetiuChave(e, 'uq_avaliacao_google_perfil')) return nao('Esse perfil acabou de ser ligado a outra loja da empresa. Confira qual é o desta e comece de novo.', loja);
      throw e;
    }
    await naTrilha(this.auditoria, u, 'google_ligado', { loja: loja.nome, perfil: feito?.nome ?? null }, { unidadeId: loja.id, tipo: 'unidade', id: loja.id });
    if (feito) return { ligada: true, situacao: 'ligada', lojaId: loja.id, loja: loja.nome, mensagem: `Liguei a ${loja.nome} ao perfil "${feito.nome}". As avaliações aparecem em alguns minutos.` };
    return {
      ligada: true, situacao: 'escolher', lojaId: loja.id, loja: loja.nome,
      mensagem: falha ? FRASE[falha] : livres.length ? `Falta dizer qual é o perfil da ${loja.nome}.` : `Esta conta do Google não tem outro perfil de loja. Ligue com a conta que administra o perfil da ${loja.nome}.`,
    };
  }

  private async perfisDeOutras(tenantId: string, lojaId: string): Promise<string[]> {
    return linhas(await this.db.execute(sql`select perfil from avaliacao_google where tenant_id = ${tenantId}::uuid and unidade_id <> ${lojaId}::uuid and perfil is not null`)).map((x) => x.perfil);
  }

  /** Os perfis que a conta ligada administra, para o presidente dizer qual é o desta loja. */
  async perfis(u: AuthUser, lojaId: string) {
    this.exigir(u);
    const loja = await this.loja(u, lojaId);
    const { acesso, perfil } = await this.acessoDaLoja(u.tenantId, loja.id);
    const achados = await this.naTela(u.tenantId, loja.id, () => this.google.perfis(acesso));
    await this.db.execute(sql`update avaliacao_google set falha = null where unidade_id = ${loja.id}::uuid and tenant_id = ${u.tenantId}::uuid and situacao = 'escolher'`);
    const usados = new Set(await this.perfisDeOutras(u.tenantId, loja.id));
    return { lojaId: loja.id, loja: loja.nome, atual: perfil, perfis: achados.map((x) => ({ ...x, deOutraLoja: usados.has(x.perfil) })) };
  }

  async escolher(u: AuthUser, d: { lojaId: string; perfil: string }) {
    this.exigir(u);
    const loja = await this.loja(u, d.lojaId);
    if (!FORMATO_DO_PERFIL.test(d.perfil)) recusar('Escolha um dos perfis da lista.', 'PERFIL_INVALIDO');
    const { acesso, perfil: atual } = await this.acessoDaLoja(u.tenantId, loja.id);
    // O nome vem do Google, e não da tela: só entra o perfil que esta conta administra.
    const escolhido = (await this.naTela(u.tenantId, loja.id, () => this.google.perfis(acesso))).find((x) => x.perfil === d.perfil);
    if (!escolhido) recusar('Esta conta do Google não administra esse perfil. Atualize a lista.', 'PERFIL_INVALIDO');
    try {
      await repetirNoImpasse(() => this.db.transaction(async (tx) => {
        const [l] = linhas(await tx.execute(sql`select perfil from avaliacao_google where unidade_id = ${loja.id}::uuid and tenant_id = ${u.tenantId}::uuid for update`));
        if (!l) throw conflito('O Google foi desligado enquanto você escolhia. Ligue de novo.', 'GOOGLE_DESLIGADO');
        if (l.perfil && l.perfil !== escolhido!.perfil) {
          await this.tirarAsDela(tx, u.tenantId, loja.id);
          // O perfil de antes não era o desta loja: o que se contou dele no registro do mês também não é.
          await tx.execute(sql`delete from avaliacao_registro where tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid`);
        }
        await tx.execute(sql`
          update avaliacao_google set situacao = 'ligada', perfil = ${escolhido!.perfil}, perfil_nome = ${escolhido!.nome}, falha = null, tentada_em = null, lida_em = null
           where unidade_id = ${loja.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      }));
    } catch (e) {
      if (repetiuChave(e, 'uq_avaliacao_google_perfil')) throw conflito('Esse perfil já é de outra loja da empresa.', 'PERFIL_DE_OUTRA_LOJA');
      throw e;
    }
    if (atual !== escolhido!.perfil) await naTrilha(this.auditoria, u, 'google_perfil', { loja: loja.nome, perfil: escolhido!.nome }, { unidadeId: loja.id, tipo: 'unidade', id: loja.id });
    return { ligada: true, lojaId: loja.id, loja: loja.nome, perfil: escolhido!.nome };
  }

  /** Desligar apaga o acesso e o que se leu do Google desta loja. A autorização cai também lá, quando nenhuma outra loja usa a mesma conta. */
  async desligar(u: AuthUser, lojaId: string) {
    exigirDisponivel();
    exigirPresidente(u);
    const loja = await this.loja(u, lojaId);
    const saiu = await repetirNoImpasse(() => this.db.transaction(async (tx) => {
      const [l] = linhas(await tx.execute(sql`delete from avaliacao_google where unidade_id = ${loja.id}::uuid and tenant_id = ${u.tenantId}::uuid returning acesso_cifrado as acesso, perfil_nome as perfil`));
      await this.tirarAsDela(tx, u.tenantId, loja.id);
      const [o] = linhas(await tx.execute(sql`select count(*)::int as n from avaliacao_google where tenant_id = ${u.tenantId}::uuid`));
      return l ? { acesso: l.acesso as string, perfil: l.perfil as string | null, outras: Number(o.n) } : null;
    }));
    if (!saiu) return { ligada: false, lojaId: loja.id, loja: loja.nome };
    await naTrilha(this.auditoria, u, 'google_desligado', { loja: loja.nome, perfil: saiu.perfil }, { unidadeId: loja.id, tipo: 'unidade', id: loja.id });
    // Tirar a autorização derruba todas as desta conta no Google. Com outra loja ainda ligada, só a cópia daqui sai.
    if (!saiu.outras)
      try {
        await this.google.revogar(decifrar(saiu.acesso));
      } catch (e) {
        this.log.warn(`a autorização não caiu do lado do Google (${e instanceof GoogleRecusou ? e.motivo : 'a cópia não abriu'})`);
      }
    return { ligada: false, lojaId: loja.id, loja: loja.nome };
  }

  private async tirarAsDela(tx: Pick<DrizzleDB, 'execute'>, tenantId: string, lojaId: string): Promise<void> {
    await tx.execute(sql`delete from avaliacao_externa where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and lugar = 'google'`);
  }

  // ─── o acesso, para quem lê e para quem responde ────────────────────────

  /** O acesso de agora desta loja. O que o Google não aceita mais fica marcado, e a tela pede para ligar de novo. */
  private async acessoDaLoja(tenantId: string, lojaId: string): Promise<{ acesso: string; perfil: string | null }> {
    const [l] = linhas(await this.db.execute(sql`select acesso_cifrado as acesso, perfil, situacao from avaliacao_google where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid`));
    if (!l) throw conflito('Esta loja não está ligada ao Google.', 'GOOGLE_DESLIGADO');
    if (l.situacao === 'caiu') throw conflito(FRASE.acesso, 'GOOGLE_CAIU');
    return { acesso: await this.naTela(tenantId, lojaId, () => this.renovar(l.acesso)), perfil: l.perfil };
  }

  async renovar(cifrado: string): Promise<string> {
    let renovacao: string;
    try {
      renovacao = decifrar(cifrado);
    } catch {
      throw new GoogleRecusou('acesso', null, 'SEM_A_CHAVE');
    }
    return this.google.renovar(renovacao);
  }

  /** O que o Google recusou vira a frase da tela, e o acesso que ele não aceita mais fica marcado. */
  private async naTela<T>(tenantId: string, lojaId: string, fazer: () => Promise<T>): Promise<T> {
    try {
      return await fazer();
    } catch (e) {
      if (!(e instanceof GoogleRecusou)) throw e;
      this.log.warn(`uma loja: ${e.message}`);
      await this.anotarFalha(tenantId, lojaId, e.motivo);
      if (e.motivo === 'esperando') throw conflito(FRASE.esperando, 'GOOGLE_ESPERANDO');
      if (e.motivo === 'acesso') throw conflito(FRASE.acesso, 'GOOGLE_CAIU');
      throw new BadGatewayException({ message: FRASE[e.motivo], code: 'GOOGLE_FORA' });
    }
  }

  async anotarFalha(tenantId: string, lojaId: string, motivo: MotivoDoGoogle): Promise<void> {
    const falha = motivo === 'esperando' ? 'esperando' : motivo === 'acesso' ? 'acesso' : 'fora';
    await this.db
      .execute(sql`update avaliacao_google set falha = ${falha}, situacao = case when ${falha} = 'acesso' then 'caiu' else situacao end where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid`)
      .catch((e: unknown) => this.log.warn(`a falha do Google não ficou anotada: ${oErro(e)}`));
  }

  /**
   * Manda a resposta ao Google e devolve o que ELE disse. Lança `GoogleRecusou` com o motivo: quem publica é que sabe o que gravar. Uma
   * recusa do texto, ou de um perfil que ainda não pode responder (403), não derruba a leitura da loja.
   */
  async responder(tenantId: string, lojaId: string, avaliacao: string, resposta: string): Promise<RespostaNoGoogle> {
    if (!googleDasAvaliacoes() || !googlePronto()) throw new GoogleRecusou('esperando');
    const [l] = linhas(await this.db.execute(sql`
      select acesso_cifrado as acesso, perfil from avaliacao_google where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'ligada'`));
    if (!l) throw new GoogleRecusou('acesso', null, 'DESLIGADO');
    try {
      return await this.google.responder(await this.renovar(l.acesso), l.perfil, avaliacao, resposta);
    } catch (e) {
      if (e instanceof GoogleRecusou && (e.motivo === 'esperando' || (e.motivo === 'acesso' && e.status !== 403))) await this.anotarFalha(tenantId, lojaId, e.motivo);
      throw e;
    }
  }
}
