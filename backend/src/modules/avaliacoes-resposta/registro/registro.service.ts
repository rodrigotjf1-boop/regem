import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { ehDia, relogioDaLoja } from '../../cozinha/cozinha-contas';
import { asLojasDe, conflito, diaDe, exigirDisponivel, exigirQuePublique, instante, linhas, naoAchei, naTrilha, pedidoUsado, quemFaz, recusar, veASemLoja, type Loja } from '../avaliacoes.comum';
import { mesCivil } from '../problemas/problemas.regras';
import { NOME_DO_LUGAR_DO_REGISTRO, primeiroNome, type LugarDoRegistro } from '../problemas/problemas.textos';
import { lerAnotadas, lerRegistro, mesesDoRegistro, type Anotada, type OQueLerDoRegistro } from './registro.leitura';
import { contasDoMes, demoraDita, faixaDoMes, LETRAS_DA_ANOTADA, mesDito, outrosLugares, porQueNaoGuarda, type LinhaDoRegistro, type LugarDaAnotada } from './registro.regras';

export type QueMes = 'este' | 'anterior';
export interface FiltrosDoRegistro {
  mes?: QueMes;
  sit?: 'aberta' | 'resolvida';
  lugar?: LugarDoRegistro;
  busca?: string;
  limite?: number;
}
export interface ParaAnotar {
  lugar: LugarDaAnotada;
  dia: string;
  hora: string;
  oQue: string;
  /** Vazio: ainda não respondeu. */
  feito: string;
  /** Vazio: ainda aberta. */
  resolvida: string;
}
export const REGISTRO_NA_LISTA = 50;
export const REGISTRO_NO_MAXIMO = 500;
/** De quantos dias em volta se olham os nomes dos clientes da loja, para nenhum entrar na lista. */
const DIAS_DOS_NOMES = 3;

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const umaLinha = (t: string): string => t.replace(/\s+/g, ' ').trim();
/** Palavras que aparecem no lugar do nome do cliente e não são nome de ninguém: "Mesa 4", "Balcão". */
const NAO_E_GENTE = new Set(['mesa', 'balcao', 'retirada', 'entrega', 'viagem', 'delivery', 'salao', 'loja', 'pedido', 'caixa', 'fila', 'comanda', 'app', 'ifood', 'totem', 'site']);

/** O registro do mês como a tela e o PDF o leem. */
export interface OMes {
  mes: string;
  corrente: boolean;
  lojas: Loja[];
  linhas: LinhaDoRegistro[];
}

/**
 * DELIVERY › AVALIAÇÕES › REGISTRO DO MÊS (RC4; protótipo `mockups/regem-avaliacoes-e-clientes.html`): o que reclamaram, onde, o que a loja fez e em
 * quanto tempo, sem o nome de ninguém. Do presidente e do gerente da loja. O que chegou por fora do Regem a equipe anota aqui.
 */
@Injectable()
export class RegistroDoMesService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB, private readonly auditoria: AuditoriaService) {}

  async tela(u: AuthUser, unidade: string | null, f: FiltrosDoRegistro = {}) {
    const { o, todas, outros, meses } = await this.ler(u, unidade);
    const corrente = f.mes !== 'anterior';
    const mes = corrente ? meses.este : meses.anterior;
    const doMes = this.doMes(todas, mes);
    const contas = contasDoMes(doMes);
    const busca = semAcento((f.busca ?? '').trim());
    const vistas = doMes.filter((x) => (!f.lugar || x.lugar === f.lugar) && (!busca || semAcento(`${x.assunto} ${x.feito}`).includes(busca)));
    const lista = f.sit ? vistas.filter((x) => !!x.resolvida === (f.sit === 'resolvida')) : vistas;
    const limite = Math.min(Math.max(f.limite ?? REGISTRO_NA_LISTA, 1), REGISTRO_NO_MAXIMO);
    return {
      hoje: outros.hoje,
      mes, mesDito: mesDito(mes), corrente,
      /** O dia mais antigo que se anota. */
      anotaDesde: mesCivil(meses.anterior).de,
      lojas: o.lojas.map(({ id, nome }) => ({ id, nome })),
      todasAsLojas: o.lojas.length > 1,
      letras: LETRAS_DA_ANOTADA,
      faixa: faixaDoMes(doMes, mes, corrente),
      numeros: { ...contas, demoraDita: demoraDita(contas.demora) },
      outros: outrosLugares(outros),
      /** Os lugares que têm reclamação no mês, para o filtro. */
      lugares: (Object.keys(NOME_DO_LUGAR_DO_REGISTRO) as LugarDoRegistro[]).filter((l) => l === f.lugar || doMes.some((x) => x.lugar === l)).map((lugar) => ({ lugar, nome: NOME_DO_LUGAR_DO_REGISTRO[lugar] })),
      contagem: { todas: vistas.length, aberta: vistas.filter((x) => !x.resolvida).length, resolvida: vistas.filter((x) => x.resolvida).length },
      total: lista.length,
      itens: lista.slice(0, limite).map(({ emMs: _ms, ...x }) => ({ ...x, lugarNome: NOME_DO_LUGAR_DO_REGISTRO[x.lugar] })),
      mais: lista.length > limite,
    };
  }

  /** O mês inteiro, para a lista que se baixa: sem filtro e sem corte. */
  async mes(u: AuthUser, unidade: string | null, qual: QueMes = 'este'): Promise<OMes> {
    const { o, todas, meses } = await this.ler(u, unidade);
    const mes = qual === 'anterior' ? meses.anterior : meses.este;
    return { mes, corrente: qual !== 'anterior', lojas: [...o.lojas], linhas: this.doMes(todas, mes) };
  }

  // ─── a que a equipe anota ───────────────────────────────────────────────────

  async anotada(u: AuthUser, unidade: string | null, id: string) {
    return this.naTela(await this.uma(u, unidade, id));
  }

  async anotar(u: AuthUser, unidade: string | null, d: ParaAnotar & { tentativa: string; lojaId: string }) {
    const o = await this.quemLe(u, unidade);
    const loja = o.lojas.find((l) => l.id === d.lojaId.toLowerCase());
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    const limpo = this.limpar(d);
    // O mesmo toque de novo, pela rede: devolve a que já está guardada, antes de qualquer conferência (V149).
    const antes = await this.pelaTentativa(u, o, d.tentativa, loja, limpo);
    if (antes) return this.naTela(antes);
    const chegou = this.conferir(limpo, loja, o.agora);
    await this.conferirTextos(u.tenantId, loja.id, limpo, chegou);
    const quem = quemFaz(u);
    const [nova] = linhas(await this.db.execute(sql`
      insert into avaliacao_reclamacao (tenant_id, unidade_id, tentativa, lugar, chegou_em, o_que, feito, resolvida_dia, criada_em, criada_por, criada_por_nome)
      values (${u.tenantId}::uuid, ${loja.id}::uuid, ${d.tentativa}::uuid, ${limpo.lugar}, ${instante(chegou)}, ${limpo.oQue}, ${limpo.feito || null}, ${limpo.resolvida || null}::date, ${instante(o.agora)}, ${quem.id}::uuid, ${quem.nome})
      on conflict (tenant_id, tentativa) do nothing returning id::text as id`));
    // Dois toques ao mesmo tempo: quem perdeu a vez recebe a do primeiro.
    if (!nova) {
      const outra = await this.pelaTentativa(u, o, d.tentativa, loja, limpo);
      if (outra) return this.naTela(outra);
      throw pedidoUsado();
    }
    await naTrilha(this.auditoria, u, 'reclamacao_anotada', { lugar: limpo.lugar, dia: limpo.dia, resolvida: limpo.resolvida || null }, { unidadeId: loja.id, tipo: 'avaliacao_reclamacao', id: nova.id });
    return this.anotada(u, unidade, nova.id);
  }

  async mudar(u: AuthUser, unidade: string | null, id: string, d: ParaAnotar & { versao: number }) {
    const antes = await this.uma(u, unidade, id);
    const limpo = this.limpar(d);
    if (antes.versao === d.versao + 1 && this.igual(antes, limpo)) return this.naTela(antes);
    if (antes.versao !== d.versao) throw this.mudou(antes);
    const chegou = this.conferir(limpo, { fuso: antes.fuso }, Date.now());
    await this.conferirTextos(u.tenantId, antes.lojaId, limpo, chegou);
    const quem = quemFaz(u);
    const [l] = linhas(await this.db.execute(sql`
      update avaliacao_reclamacao
         set lugar = ${limpo.lugar}, chegou_em = ${instante(chegou)}, o_que = ${limpo.oQue}, feito = ${limpo.feito || null}, resolvida_dia = ${limpo.resolvida || null}::date,
             mudada_em = ${instante(Date.now())}, mudada_por = ${quem.id}::uuid, mudada_por_nome = ${quem.nome}, versao = versao + 1
       where id = ${antes.id}::uuid and tenant_id = ${u.tenantId}::uuid and versao = ${d.versao} and tirada_em is null returning id`));
    if (!l) throw this.mudou(await this.uma(u, unidade, id));
    await naTrilha(
      this.auditoria, u, 'reclamacao_mudada', { lugar: [antes.lugar, limpo.lugar], dia: [antes.dia, limpo.dia], resolvida: [antes.resolvida, limpo.resolvida || null] },
      { unidadeId: antes.lojaId, tipo: 'avaliacao_reclamacao', id: antes.id },
    );
    return this.anotada(u, unidade, id);
  }

  /** Anotada por engano: sai da lista e da conta. A linha fica, com quem tirou. */
  async tirar(u: AuthUser, unidade: string | null, id: string, d: { versao: number }): Promise<{ tirada: true }> {
    const o = await this.quemLe(u, unidade);
    const [ja] = linhas(await this.db.execute(sql`
      select 1 as sim from avaliacao_reclamacao where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and tirada_em is not null and versao = ${d.versao + 1}
         and unidade_id in (${sql.join(o.lojas.map((l) => sql`${l.id}::uuid`), sql`, `)})`));
    if (ja) return { tirada: true };
    const antes = await this.uma(u, unidade, id);
    const quem = quemFaz(u);
    const em = instante(Date.now());
    const [l] = linhas(await this.db.execute(sql`
      update avaliacao_reclamacao set tirada_em = ${em}, mudada_em = ${em}, mudada_por = ${quem.id}::uuid, mudada_por_nome = ${quem.nome}, versao = versao + 1
       where id = ${antes.id}::uuid and tenant_id = ${u.tenantId}::uuid and versao = ${d.versao} and tirada_em is null returning id`));
    if (!l) throw this.mudou(await this.uma(u, unidade, id));
    await naTrilha(this.auditoria, u, 'reclamacao_tirada', { lugar: antes.lugar, dia: antes.dia }, { unidadeId: antes.lojaId, tipo: 'avaliacao_reclamacao', id: antes.id });
    return { tirada: true };
  }

  // ─── as peças ───────────────────────────────────────────────────────────────

  private async quemLe(u: AuthUser, unidade: string | null): Promise<OQueLerDoRegistro> {
    exigirDisponivel();
    exigirQuePublique(u);
    return { tenantId: u.tenantId, lojas: await asLojasDe(this.db, u, unidade), semLoja: veASemLoja(u, unidade), agora: Date.now() };
  }
  private async ler(u: AuthUser, unidade: string | null) {
    const o = await this.quemLe(u, unidade);
    return { o, meses: mesesDoRegistro(diaDe(o.agora, null)), ...(await lerRegistro(this.db, o)) };
  }
  private doMes(todas: readonly LinhaDoRegistro[], mes: string): LinhaDoRegistro[] {
    const { de, ate } = mesCivil(mes);
    return todas.filter((x) => x.dia >= de && x.dia <= ate);
  }

  private async uma(u: AuthUser, unidade: string | null, id: string): Promise<Anotada> {
    const o = await this.quemLe(u, unidade);
    const [a] = await lerAnotadas(this.db, o, '2000-01-01', id);
    if (!a) throw naoAchei('Não achei esta reclamação. Ela pode ser de outra loja, ou ter saído da lista.', 'RECLAMACAO_NAO_ENCONTRADA');
    return a;
  }
  private naTela({ emMs: _ms, fuso: _f, ...a }: Anotada) {
    return { ...a, lugarNome: NOME_DO_LUGAR_DO_REGISTRO[a.lugar] };
  }
  private mudou = (a: Anotada) => conflito('Esta reclamação mudou enquanto você escrevia. Veja como ela está agora.', 'RECLAMACAO_MUDOU', { reclamacao: this.naTela(a) });

  /** A que este toque já guardou. O mesmo toque com outra coisa escrita não passa por uma repetição. */
  private async pelaTentativa(u: AuthUser, o: OQueLerDoRegistro, tentativa: string, loja: Loja, d: ParaAnotar): Promise<Anotada | null> {
    const [l] = linhas(await this.db.execute(sql`select id::text as id from avaliacao_reclamacao where tenant_id = ${u.tenantId}::uuid and tentativa = ${tentativa}::uuid`));
    if (!l) return null;
    const [a] = await lerAnotadas(this.db, o, '2000-01-01', l.id);
    if (!a || a.lojaId !== loja.id || !this.igual(a, d)) throw pedidoUsado();
    return a;
  }
  private igual = (a: Anotada, d: ParaAnotar): boolean =>
    a.lugar === d.lugar && a.dia === d.dia && a.hora === d.hora && a.oQue === d.oQue && (a.feito ?? '') === d.feito && (a.resolvida ?? '') === d.resolvida;
  private limpar = (d: ParaAnotar): ParaAnotar => ({ lugar: d.lugar, dia: d.dia, hora: d.hora, oQue: umaLinha(d.oQue), feito: umaLinha(d.feito), resolvida: d.resolvida });

  /** Confere o que não depende do banco e devolve o instante em que ela chegou. */
  private conferir(d: ParaAnotar, loja: Pick<Loja, 'fuso'>, agora: number): number {
    const nao = (msg: string): never => recusar(msg, 'RECLAMACAO_INVALIDA');
    const letras = (t: string) => Array.from(t).length;
    if (!ehDia(d.dia)) nao('Escolha o dia em que ela chegou.');
    const relogio = relogioDaLoja(loja.fuso);
    const hoje = relogio.dia(agora);
    const chegou = relogio.instante(d.dia, d.hora);
    if (chegou > agora) nao('O dia e a hora em que ela chegou ainda não passaram.');
    if (d.dia < mesCivil(mesesDoRegistro(hoje).anterior).de) nao('A lista guarda este mês e o anterior. Escolha um dia dentro deles.');
    if (letras(d.oQue) < LETRAS_DA_ANOTADA.min) nao('Conte o que aconteceu, em poucas palavras.');
    if (letras(d.oQue) > LETRAS_DA_ANOTADA.oQue) nao(`O que aconteceu: até ${LETRAS_DA_ANOTADA.oQue} letras.`);
    if (letras(d.feito) > LETRAS_DA_ANOTADA.feito) nao(`O que foi feito: até ${LETRAS_DA_ANOTADA.feito} letras.`);
    if (d.feito && letras(d.feito) < LETRAS_DA_ANOTADA.min) nao('Conte o que a loja fez, em poucas palavras.');
    if (d.resolvida) {
      if (!d.feito) nao('Para marcar como resolvida, conte o que foi feito.');
      if (!ehDia(d.resolvida) || d.resolvida < d.dia || d.resolvida > hoje) nao('O dia em que ficou resolvida é entre o dia em que ela chegou e hoje.');
    }
    return chegou;
  }

  /** A lista pode ir para o fiscal: sem telefone, sem link e sem o nome de quem comprou ou de quem trabalha na loja. */
  private async conferirTextos(tenantId: string, lojaId: string, d: ParaAnotar, chegou: number): Promise<void> {
    const DIA = 86_400_000;
    const equipe = linhas(await this.db.execute(sql`select nome from colaborador where tenant_id = ${tenantId}::uuid and deleted_at is null and nome is not null limit 500`)).map((x) => String(x.nome));
    const clientes = linhas(await this.db.execute(sql`
      select distinct cliente_nome as nome from pedido_externo
       where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and cliente_nome is not null
         and criado_em between ${instante(chegou - DIAS_DOS_NOMES * DIA)} and ${instante(chegou + DIA)} limit 2000`)).map((x) => primeiroNome(x.nome));
    const conhecidos = [...equipe.map(primeiroNome), ...clientes].filter((n) => n && !NAO_E_GENTE.has(semAcento(n)));
    for (const t of [d.oQue, d.feito]) {
      const porque = t && porQueNaoGuarda(t, conhecidos);
      if (porque) recusar(porque, 'RECLAMACAO_INVALIDA');
    }
  }
}
