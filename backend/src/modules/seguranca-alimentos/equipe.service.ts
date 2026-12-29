import { HttpException, Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { diaCurto, diaDito, diaInteiro } from '../cozinha/cozinha-textos';
import { podeMexer } from '../prazos-pessoas/prazos-pessoas.comum';
import { saudeESegurancaDisponivel } from '../saude-trabalho/saude-trabalho.comum';
import { leitorLigado } from '../vencimentos/leitor/leitor.regras';
import {
  aLojaDaGravacao, aLojaDaTela, anotar, conflito, ehPresidente, exigirDisponivel, exigirQueGrave, instante, linhas, listaPg, naoAchei, naVezDaEmpresa, pedidoUsado, podeGravar, proibido, quemFaz,
  recusar, ufDaLoja, type Executor, type LojaDaCozinha,
} from './alimentos.comum';
import { pdfDoCartaz, textoDoCartaz } from './cartaz-pdf';
import type { CursoDto, MandarCursoDto } from './dto/equipe.dto';
import { horasDitas, junta, oQueFalta, plural, regraDoEstado, faixaDaEquipe, type Faixa, type LinhaDoQueFalta } from './equipe-contas';
import { gavetaDaPessoa, linhaDaPessoa, type GavetaDaPessoa, type LinhaDaPessoa, type OQuePode } from './equipe-tela';
import { lerEquipeDaLoja, type EquipeDaLoja, type FuncaoSemResposta, type PessoaDaAba } from './equipe.leitura';
import { OQueFaltaService } from './o-que-falta.service';
import { linhasDaPasta, type LinhaDaPasta } from './pasta';
import { PastaDoFiscalService } from './pasta.service';
import { lerPias, piasNaTela, type PiasNaTela } from './pias.leitura';
import { lerProcedimentos, paraAssinar, proximoTurno } from './procedimentos.leitura';
import { listaDosProcedimentos, type ProcedimentosNaTela } from './procedimentos-tela';

/** Até quando o curso mandado pode vencer. */
const PRAZO_MAXIMO_EM_DIAS = 366;
/** O curso mais velho que se anota: antes disso, é data errada. */
const PRIMEIRO_DIA = '1970-01-01';

export interface AbaDaEquipe {
  loja: { id: string; nome: string };
  /** Com mais de uma, a tela mostra o seletor. */
  lojas: { id: string; nome: string }[];
  podeGravar: boolean;
  /** Quem diz que função mexe com a comida é o presidente. */
  podeEscolher: boolean;
  faixa: Faixa | null;
  falta: { titulo: string; linhas: LinhaDoQueFalta[] } | null;
  pessoas: LinhaDaPessoa[];
  semResposta: FuncaoSemResposta[];
  /** Falso: ninguém disse ainda que função mexe com a comida, e a tela começa por aí. */
  jaDisse: boolean;
  responde: string | null;
  /** "Anotar o curso" oferece ler a foto do certificado. */
  leCertificado: boolean;
  procedimentos: ProcedimentosNaTela;
  pias: PiasNaTela;
  /** "A pasta do fiscal": o que tem e o que falta em cada parte. */
  pasta: LinhaDaPasta[];
}
/** O que toda gravação devolve: a frase do aviso e a gaveta como ficou (nula se a pessoa saiu da lista). */
export interface AnotadoNaPessoa {
  feito: string;
  /** Já estava assim: nada foi gravado de novo. */
  repetido: boolean;
  gaveta: GavetaDaPessoa | null;
}
type Feito = Pick<AnotadoNaPessoa, 'feito'> & { repetido?: boolean };

/**
 * A EQUIPE DA COZINHA (fase S3; SA-6; protótipo `mockups/regem-seguranca-dos-alimentos.html`, "Equipe e papéis"; mig 637): a aba, a gaveta de
 * cada pessoa, o curso anotado, o curso mandado e o dia fora da comida.
 *
 *  · A data do exame não se anota por aqui: a gaveta abre a porta da Saúde e segurança, que é a dona dela.
 *  · "Tirar da comida hoje" guarda só o dia. Vale para qualquer pessoa da lista, também para quem anota e para um colega do mesmo nível: ela
 *    só protege. Não mexe na Escala.
 *  · O que foi anotado não muda: desfazer carimba a linha, e outra entra (o gatilho da mig 632 é quem impede).
 */
@Injectable()
export class EquipeDaCozinhaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly falta: OQueFaltaService,
    private readonly pasta: PastaDoFiscalService,
  ) {}

  async aba(u: AuthUser, unidade: string | null, lojaId?: string, agora = new Date()): Promise<AbaDaEquipe> {
    exigirDisponivel();
    const { loja, lojas } = await aLojaDaTela(this.db, u, unidade, lojaId);
    const e = await lerEquipeDaLoja(this.db, { tenantId: u.tenantId, presidente: ehPresidente(u) }, loja, agora);
    const procedimentos = await lerProcedimentos(this.db, u.tenantId, e, agora);
    const pias = await lerPias(this.db, u.tenantId, loja.id);
    // Onde só vale a regra nacional não há lista do que falta, e nada mais é lido.
    const regra = regraDoEstado(e.uf, e.hoje);
    const linhasDoQueFalta = regra ? oQueFalta(await this.falta.ler(u.tenantId, e, procedimentos, pias)) : [];
    const relogio = relogioDaLoja(loja.fuso);
    return {
      loja: { id: loja.id, nome: loja.nome }, lojas: lojas.map(({ id, nome }) => ({ id, nome })), podeGravar: podeGravar(u), podeEscolher: ehPresidente(u),
      faixa: faixaDaEquipe({ loja: loja.nome, regra, faltam: linhasDoQueFalta.length, procedimentos: paraAssinar(procedimentos), pede: procedimentos.lista.length }),
      falta: regra ? { titulo: regra.situacao === 'vem' ? `O que falta para ${diaCurto(regra.desde)}` : 'O que falta', linhas: linhasDoQueFalta } : null,
      pessoas: e.pessoas.map(linhaDaPessoa), semResposta: e.semResposta, jaDisse: e.jaDisse, responde: e.pessoas.find((p) => p.responde)?.nome ?? null,
      leCertificado: leitorLigado(), procedimentos: listaDosProcedimentos(procedimentos, e, relogio), pias: piasNaTela(pias, relogio), pasta: linhasDaPasta(await this.pasta.oQueTem(u, e, procedimentos, agora)),
    };
  }

  /** O cartaz de lavar as mãos, com o tempo que a regra do estado da loja pede. */
  async cartaz(u: AuthUser, unidade: string | null, lojaId?: string, agora = new Date()): Promise<{ bytes: Buffer; nome: string }> {
    exigirDisponivel();
    const { loja } = await aLojaDaTela(this.db, u, unidade, lojaId);
    const uf = await ufDaLoja(this.db, u.tenantId, loja.id);
    return { bytes: await pdfDoCartaz(textoDoCartaz(uf, dataNoFusoDaLoja(agora, loja.fuso))), nome: 'Cartaz de lavar as mãos.pdf' };
  }

  async pessoa(u: AuthUser, unidade: string | null, id: string, lojaId?: string, agora = new Date()): Promise<GavetaDaPessoa> {
    exigirDisponivel();
    const { loja } = await aLojaDaTela(this.db, u, unidade, lojaId);
    const { e, p } = await this.abrir(this.db, u, loja, id, agora);
    return this.gaveta(u, e, p, agora);
  }

  async anotarCurso(u: AuthUser, unidade: string | null, id: string, c: CursoDto, agora = new Date()): Promise<AnotadoNaPessoa> {
    const certificado = c.certificado === 'sim';
    const escola = c.escola ?? null;
    const feito = `Anotado: ${horasDitas(c.horas)}, em ${diaInteiro(c.dia)}.${certificado ? '' : ' Falta o certificado: quando chegar, anote de novo.'}`;
    return this.naPessoa(u, unidade, c.lojaId, id, agora, async (tx, e, p) => {
      this.exigirQueAnote(u, p);
      const T = sql`${u.tenantId}::uuid`;
      const [usado] = linhas(
        await tx.execute(sql`
          select colaborador_id::text as pessoa, to_char(dia, 'YYYY-MM-DD') as dia, horas::float8 as horas, certificado, escola, anotado_por::text as por
            from sst_curso where tenant_id = ${T} and pedido = ${c.pedido}::uuid limit 1`),
      );
      if (usado) {
        const igual = usado.pessoa === p.id && usado.dia === c.dia && Number(usado.horas) === c.horas && usado.certificado === certificado && (usado.escola ?? null) === escola;
        if (!igual || usado.por !== quemFaz(u).id) throw pedidoUsado();
        return { feito, repetido: true };
      }
      const mesmo = p.cursos.find((x) => x.dia === c.dia && x.horas === c.horas);
      if (mesmo && (mesmo.certificado || !certificado)) return { feito: 'Já estava anotado.', repetido: true };
      this.exigirQueNadaMudou(u, e, p, c.versao, agora);
      if (c.dia > e.hoje || c.dia < PRIMEIRO_DIA) recusar('Escolha um dia até hoje.', 'DIA_FORA');
      const quem = quemFaz(u);
      const quando = instante(Date.now());
      // O certificado que chegou depois: a linha de antes recebe o carimbo, e a nova diz que ele existe.
      if (mesmo) await tx.execute(sql`update sst_curso set desfeito_em = ${quando}, desfeito_por = ${quem.id}::uuid, desfeito_por_nome = ${quem.nome} where id = ${mesmo.id}::uuid and tenant_id = ${T} and desfeito_em is null`);
      await tx.execute(sql`
        insert into sst_curso (tenant_id, colaborador_id, dia, horas, certificado, escola, pedido, anotado_por, anotado_por_nome, anotado_em)
        values (${T}, ${p.id}::uuid, ${c.dia}::date, ${c.horas}::numeric, ${certificado}, ${escola}, ${c.pedido}::uuid, ${quem.id}::uuid, ${quem.nome}, ${quando})`);
      await anotar(this.auditoria, tx, u, 'curso', { pessoa: p.nome, dia: c.dia, horas: c.horas, certificado }, { unidadeId: e.loja.id, tipo: 'colaborador', id: p.id });
      return { feito };
    });
  }

  async desfazerCurso(u: AuthUser, unidade: string | null, curso: string, d: { lojaId: string; versao: string }, agora = new Date()): Promise<AnotadoNaPessoa> {
    exigirDisponivel();
    exigirQueGrave(u);
    const naoTem = () => naoAchei('Este curso não está mais anotado.', 'CURSO_NAO_ENCONTRADO');
    const [de] = linhas(await this.db.execute(sql`select colaborador_id::text as pessoa from sst_curso where id = ${curso}::uuid and tenant_id = ${u.tenantId}::uuid`));
    if (!de) throw naoTem();
    return this.naPessoa(u, unidade, d.lojaId, String(de.pessoa), agora, async (tx, e, p) => {
      this.exigirQueAnote(u, p);
      const c = p.cursos.find((x) => x.id === curso);
      if (!c) return { feito: 'Já estava desfeito.', repetido: true };
      this.exigirQueNadaMudou(u, e, p, d.versao, agora);
      const quem = quemFaz(u);
      await tx.execute(sql`
        update sst_curso set desfeito_em = ${instante(Date.now())}, desfeito_por = ${quem.id}::uuid, desfeito_por_nome = ${quem.nome}
         where id = ${curso}::uuid and tenant_id = ${u.tenantId}::uuid and desfeito_em is null`);
      await anotar(this.auditoria, tx, u, 'curso_desfeito', { pessoa: p.nome, dia: c.dia, horas: c.horas }, { unidadeId: e.loja.id, tipo: 'colaborador', id: p.id });
      return { feito: 'Desfeito.' };
    });
  }

  /** Só o dia. Não há campo de motivo no corpo, na tabela nem na trilha, e a resposta não pergunta. */
  async tirarDaComida(u: AuthUser, unidade: string | null, id: string, d: { lojaId: string; pedido: string }, agora = new Date()): Promise<AnotadoNaPessoa> {
    const feito = 'Anotado, sem o motivo. Vale só para hoje: amanhã, quem precisar anota de novo.';
    return this.naPessoa(u, unidade, d.lojaId, id, agora, async (tx, e, p) => {
      const T = sql`${u.tenantId}::uuid`;
      const [usado] = linhas(await tx.execute(sql`select colaborador_id::text as pessoa, to_char(dia, 'YYYY-MM-DD') as dia from alimentos_fora_da_comida where tenant_id = ${T} and pedido = ${d.pedido}::uuid limit 1`));
      if (usado) {
        if (usado.pessoa !== p.id || usado.dia !== e.hoje) throw pedidoUsado();
        return { feito: p.fora ? feito : `${p.nome} já voltou para a comida depois deste toque.`, repetido: true };
      }
      if (p.fora) return { feito: 'Já estava anotado.', repetido: true };
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into alimentos_fora_da_comida (tenant_id, unidade_id, colaborador_id, dia, pedido, tirado_por, tirado_por_nome, tirado_em)
        values (${T}, ${e.loja.id}::uuid, ${p.id}::uuid, ${e.hoje}::date, ${d.pedido}::uuid, ${quem.id}::uuid, ${quem.nome}, ${instante(Date.now())})`);
      await anotar(this.auditoria, tx, u, 'fora_da_comida', { pessoa: p.nome, dia: e.hoje }, { unidadeId: e.loja.id, tipo: 'colaborador', id: p.id });
      return { feito };
    });
  }

  async voltou(u: AuthUser, unidade: string | null, id: string, d: { lojaId: string; fora: string }, agora = new Date()): Promise<AnotadoNaPessoa> {
    return this.naPessoa(u, unidade, d.lojaId, id, agora, async (tx, e, p) => {
      if (p.fora?.id !== d.fora) return { feito: p.fora ? 'Alguém anotou de novo depois que você abriu. Confira.' : `${p.nome} já estava de volta.`, repetido: true };
      const quem = quemFaz(u);
      await tx.execute(sql`
        update alimentos_fora_da_comida set voltou_em = ${instante(Date.now())}, voltou_por = ${quem.id}::uuid, voltou_por_nome = ${quem.nome}
         where id = ${d.fora}::uuid and tenant_id = ${u.tenantId}::uuid and voltou_em is null`);
      await anotar(this.auditoria, tx, u, 'voltou_para_a_comida', { pessoa: p.nome, dia: e.hoje }, { unidadeId: e.loja.id, tipo: 'colaborador', id: p.id });
      return { feito: `${p.nome} voltou para a comida.` };
    });
  }

  /** O curso vai para Tarefas de cada pessoa, no próximo turno dela. A loja que ainda não tinha o endereço passa a ter este. */
  async mandarCurso(u: AuthUser, unidade: string | null, d: MandarCursoDto, agora = new Date()): Promise<{ feito: string; repetido: boolean }> {
    exigirDisponivel();
    exigirQueGrave(u);
    const onde = enderecoDoCurso(d.onde);
    const ids = d.pessoas.map((x) => x.toLowerCase());
    const loja = await aLojaDaGravacao(this.db, u, unidade, d.lojaId);
    return naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const T = sql`${u.tenantId}::uuid`;
      const e = await lerEquipeDaLoja(tx, { tenantId: u.tenantId, presidente: ehPresidente(u) }, loja, agora);
      const quais = ids.map((id) => e.pessoas.find((p) => p.id === id));
      if (quais.some((p) => !p)) throw naoAchei('Alguém desta lista saiu da equipe da cozinha. Atualize a tela.', 'PESSOA_NAO_ENCONTRADA');
      const pessoas = quais as PessoaDaAba[];
      if (d.prazo < e.hoje || d.prazo > somarDias(e.hoje, PRAZO_MAXIMO_EM_DIAS)) recusar('O prazo é de hoje até um ano.', 'DIA_FORA');
      const turnos = await proximoTurno(tx, u.tenantId, ids, e.hoje, d.prazo);
      const usados = linhas(
        await tx.execute(sql`select colaborador_id::text as pessoa, o_que, onde, to_char(prazo, 'YYYY-MM-DD') as prazo, mandado_por::text as por from alimentos_mandado where tenant_id = ${T} and pedido = ${d.pedido}::uuid`),
      );
      const feito = (de: Map<string, string>) => fraseDoMandado(pessoas, de, e.hoje);
      if (usados.length) {
        const igual = usados.length === ids.length && usados.every((x) => x.o_que === 'curso' && ids.includes(x.pessoa) && x.onde === onde && x.prazo === d.prazo && x.por === quemFaz(u).id);
        if (!igual) throw pedidoUsado();
        return { feito: feito(turnos), repetido: true };
      }
      const quem = quemFaz(u);
      const quando = instante(Date.now());
      const vao = pessoas.map((p) => ({ pessoa: p.id, dia: turnos.get(p.id) ?? e.hoje }));
      await tx.execute(sql`
        insert into alimentos_mandado (tenant_id, unidade_id, colaborador_id, o_que, onde, prazo, para_o_dia, pedido, mandado_por, mandado_por_nome, mandado_em)
        select ${T}, ${loja.id}::uuid, x.pessoa, 'curso', ${onde}, ${d.prazo}::date, x.dia, ${d.pedido}::uuid, ${quem.id}::uuid, ${quem.nome}, ${quando}
          from unnest(${listaPg(vao.map((x) => x.pessoa))}::uuid[], ${listaPg(vao.map((x) => x.dia))}::date[]) as x(pessoa, dia)`);
      if (!e.ajustes.cursoOnde)
        await tx.execute(sql`
          insert into alimentos_config (unidade_id, tenant_id, curso_onde, atualizado_em, atualizado_por, atualizado_por_nome)
          values (${loja.id}::uuid, ${T}, ${onde}, ${quando}, ${quem.id}::uuid, ${quem.nome})
          on conflict (unidade_id) do update set curso_onde = excluded.curso_onde, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por, atualizado_por_nome = excluded.atualizado_por_nome
           where alimentos_config.tenant_id = excluded.tenant_id and alimentos_config.curso_onde is null`);
      await anotar(this.auditoria, tx, u, 'curso_mandado', { pessoas: pessoas.map((p) => p.nome), onde, prazo: d.prazo }, { unidadeId: loja.id, tipo: 'unidade', id: loja.id });
      return { feito: feito(turnos), repetido: false };
    });
  }

  // ─── Por dentro ──────────────────────────────────────────────────────────────

  private async abrir(ex: Executor, u: AuthUser, loja: LojaDaCozinha, id: string, agora: Date): Promise<{ e: EquipeDaLoja; p: PessoaDaAba }> {
    const e = await lerEquipeDaLoja(ex, { tenantId: u.tenantId, presidente: ehPresidente(u) }, loja, agora, id);
    const p = e.pessoas.find((x) => x.id === id);
    if (!p) throw naoAchei('Esta pessoa não está na equipe da cozinha desta loja.', 'PESSOA_NAO_ENCONTRADA');
    return { e, p };
  }

  private gaveta(u: AuthUser, e: EquipeDaLoja, p: PessoaDaAba, agora: Date): GavetaDaPessoa {
    return gavetaDaPessoa(e, p, oQuePode(u, p), relogioDaLoja(e.loja.fuso), agora);
  }

  /** A vez da empresa, a pessoa como está agora (404), e só então `fazer`, que só mexe no banco e só pelo `tx`. */
  private async naPessoa(
    u: AuthUser, unidade: string | null, lojaId: string, id: string, agora: Date, fazer: (tx: Executor, e: EquipeDaLoja, p: PessoaDaAba) => Promise<Feito>,
  ): Promise<AnotadoNaPessoa> {
    exigirDisponivel();
    exigirQueGrave(u);
    const loja = await aLojaDaGravacao(this.db, u, unidade, lojaId);
    const { feito, repetido = false } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const { e, p } = await this.abrir(tx, u, loja, id, agora);
      return fazer(tx, e, p);
    });
    return { feito, repetido, gaveta: await this.gavetaOuNada(u, loja, id, agora) };
  }
  private async gavetaOuNada(u: AuthUser, loja: LojaDaCozinha, id: string, agora: Date): Promise<GavetaDaPessoa | null> {
    try {
      const { e, p } = await this.abrir(this.db, u, loja, id, agora);
      return this.gaveta(u, e, p, agora);
    } catch (erro) {
      if (erro instanceof HttpException && erro.getStatus() === 404) return null;
      throw erro;
    }
  }

  private exigirQueAnote(u: AuthUser, p: PessoaDaAba): void {
    const { anotar: pode, porque } = oQuePode(u, p);
    if (!pode) throw proibido(porque!, 'NIVEL');
  }
  private exigirQueNadaMudou(u: AuthUser, e: EquipeDaLoja, p: PessoaDaAba, versao: string, agora: Date): void {
    if (p.versao !== versao) throw conflito(`Os dados de ${p.nome} mudaram depois que você abriu. Nada foi gravado: confira de novo.`, 'PESSOA_MUDOU', { gaveta: this.gaveta(u, e, p, agora) });
  }
}

/** O curso e o exame de alguém quem anota é quem está acima dela ou dele. O resto da gaveta vale para todos da lista. */
export function oQuePode(u: AuthUser, p: Pick<PessoaDaAba, 'id' | 'nivel' | 'empregado'>): OQuePode {
  const grava = podeGravar(u);
  // O presidente anota de todos, também dele: numa loja com um dono só, não há quem anote o curso de quem responde pela cozinha.
  const anotarDela = grava && (ehPresidente(u) || podeMexer(u, p));
  const porque = !grava
    ? 'Você vê, e quem anota é o presidente ou o gerente da loja.'
    : anotarDela
      ? null
      : u.colaboradorId === p.id
        ? 'O seu curso e o seu exame quem anota é o presidente.'
        : 'O curso e o exame de quem é do seu nível, quem anota é o presidente.';
  const exameNao = !p.empregado
    ? 'De quem não é empregado, a data do exame não é guardada aqui.'
    : !saudeESegurancaDisponivel()
      ? 'A data do exame entra pela Saúde e segurança, que ainda não está ligada.'
      : ehPresidente(u) || podeAcessar(u.permissoes, 'ponto_gerencial')
        ? porque
        : 'O seu perfil não abre a Saúde e segurança, que guarda a data do exame. Peça ao presidente.';
  return { anotar: anotarDela, porque, exameNao, mandar: grava };
}

/** O endereço que vai a Tarefas: um link que a pessoa abre no navegador, sem usuário nem senha dentro. */
export function enderecoDoCurso(v: string): string {
  const ruim = (): never => recusar('Cole o endereço inteiro do curso, começando por https://.', 'ENDERECO_INVALIDO');
  let u: URL;
  try {
    u = new URL(v.trim());
  } catch {
    return ruim();
  }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || !u.hostname.includes('.') || u.href.length > 300) return ruim();
  return u.href;
}

function fraseDoMandado(pessoas: readonly PessoaDaAba[], turnos: ReadonlyMap<string, string>, hoje: string): string {
  if (pessoas.length > 1) return `Mandado para ${plural(pessoas.length, 'pessoa', 'pessoas')}: ${junta(pessoas.map((p) => p.nome))}. Aparece em Tarefas, no próximo turno de cada uma.`;
  const [p] = pessoas;
  const dia = turnos.get(p.id);
  return `Mandado para ${p.nome}. ${!dia || dia === hoje ? 'Já aparece em Tarefas.' : `Aparece em Tarefas no próximo turno: ${diaDito(dia, hoje)}.`}`;
}
