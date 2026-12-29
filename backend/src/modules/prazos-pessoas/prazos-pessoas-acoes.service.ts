import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { mimeDoPapel, nomeDoArquivoDoPapel, sha256, type MimeDoPapel } from '../vencimentos/arquivo-do-papel';
import { anotarLicenca } from './datas-da-pessoa.gravacao';
import { colunasDoEvento, comoEvento } from './detalhes-da-gaveta';
import { dialogoDa, eventoDa, O_QUE_GRAVA } from './dialogos-da-gaveta';
import { AdiarDto, AnotarDto, DecidirDto, DesfazerFeriasDto, exigirSemCorpo, NasceuDto, PagamentoDto, type DecisaoDaExperiencia } from './dto/prazos-pessoas.dto';
import { doMesmoToque, gravarEvento, linhaDoEvento, pedidoUsado, type NovoEvento } from './eventos.gravacao';
import { tirarFerias } from './ferias.gravacao';
import { ACOES_DA_GERENCIA, type ChaveDaAcao } from './gaveta-do-prazo';
import { podeDesfazer, type EventoGravado } from './historico-dos-prazos';
import {
  anotar, conflito, ehPresidente, exigirDisponivel, exigirPresidente, exigirQueGrave, linhas, naoAchei, naVezDaEmpresa, oQueVe, podeMexer, proibido, quemFaz, recusa,
  UUID, type Executor,
} from './prazos-pessoas.comum';
import { PrazosPessoasPinService } from './prazos-pessoas-pin.service';
import { abrirPrazo, lerODia, PrazosPessoasService, type GavetaDoPrazo, type PrazoAberto } from './prazos-pessoas.service';
import { diaBr } from './textos';

/** Um toque num botão da gaveta. */
interface Toque {
  chave: ChaveDaAcao;
  /** O dia que a pessoa disse. */
  dito: string | null;
  versao: string;
  pedido: string;
  pin?: string;
  comprovante?: Comprovante | null;
}
interface Comprovante {
  bytes: Buffer;
  nome: string;
  mime: MimeDoPapel;
  sha256: string;
}
export interface ArquivoEnviado {
  buffer: Buffer;
  originalname: string;
}

export interface Feito {
  feito: true;
  /** A rede repetiu o mesmo toque: nada novo foi gravado. */
  repetido: boolean;
  evento: { id: string; podeDesfazer: boolean };
  /** A gaveta como ficou. Nula: o prazo saiu da lista. */
  gaveta: GavetaDoPrazo | null;
}

/** O que a pessoa viu já não é o que existe: quem trata põe na resposta a gaveta de agora. */
class PrazoMudou extends Error {}

/**
 * OS BOTÕES DA GAVETA. Cada um grava uma linha no histórico, e a situação do prazo sai dele: não há o que ficar para trás. Só vale o que a
 * gaveta oferece agora a esta pessoa, com a versão que ela viu; o mesmo toque repetido não grava de novo (V141, V149).
 */
@Injectable()
export class PrazosPessoasAcoesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly prazos: PrazosPessoasService,
    private readonly pins: PrazosPessoasPinService,
  ) {}

  /** "Já fiz", num prazo só. */
  async anotar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    this.exigirQuemMexe(u);
    const { acao, dia, versao, pedido } = lerPelaPorta(AnotarDto, corpo);
    return this.fazer(u, unidade, id, { chave: acao, dito: dia ?? null, versao, pedido }, agora);
  }

  async adiar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    this.exigirQuemMexe(u);
    const { ate, versao, pedido } = lerPelaPorta(AdiarDto, corpo);
    return this.fazer(u, unidade, id, { chave: 'adiar', dito: ate, versao, pedido }, agora);
  }

  /** Renovar ou encerrar a experiência: muda um contrato, e por isso pede o PIN do presidente. */
  async decidir(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    this.exigirQuemMexe(u);
    exigirPresidente(u);
    const { decisao, dia, pin, versao, pedido } = lerPelaPorta(DecidirDto, corpo);
    return this.fazer(u, unidade, id, { chave: decisao, dito: dia ?? null, pin, versao, pedido }, agora);
  }

  /** A decisão de quem já confirmou com o PIN de aprovação na página do Mister. As conferências são as mesmas (V169). */
  async decidirAutorizado(
    u: AuthUser, unidade: string | null, id: string, { decisao, dia, versao, pedido }: { decisao: DecisaoDaExperiencia; dia: string | null; versao: string; pedido: string },
    agora = new Date(),
  ): Promise<Feito> {
    this.exigirQuemMexe(u);
    exigirPresidente(u);
    return this.fazer(u, unidade, id, { chave: decisao, dito: dia, versao, pedido }, agora);
  }

  /** "Já paguei" a rescisão, com o comprovante. Sem ele o prazo continua aberto, e dá para mandá-lo depois. */
  async pagamento(u: AuthUser, unidade: string | null, id: string, corpo: unknown, arquivo: ArquivoEnviado | undefined, agora = new Date()): Promise<Feito> {
    this.exigirQuemMexe(u);
    exigirPresidente(u);
    const { dia, versao, pedido } = lerPelaPorta(PagamentoDto, corpo);
    return this.fazer(u, unidade, id, { chave: 'paguei', dito: dia, versao, pedido, comprovante: comoComprovante(arquivo) }, agora);
  }

  /** "Nasceu": o dia certo da licença do pai. As datas dela são refeitas, e os turnos se conferem de novo. */
  async nasceu(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    this.exigirQuemMexe(u);
    const { dia, versao, pedido } = lerPelaPorta(NasceuDto, corpo);
    return this.fazer(u, unidade, id, { chave: 'nasceu', dito: dia, versao, pedido }, agora);
  }

  /** Desfaz as férias combinadas por aqui, antes de começarem: elas saem daqui e da Escala, e a pessoa volta a ter o que marcar. */
  async desfazerFerias(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    this.exigirQuemMexe(u);
    const { versao, pedido } = lerPelaPorta(DesfazerFeriasDto, corpo);
    return this.fazer(u, unidade, id, { chave: 'desfazer_ferias', dito: null, versao, pedido }, agora);
  }

  /** O comprovante guardado, o da saída mais nova. Só o presidente abre: ele traz valor. */
  async comprovante(u: AuthUser, id: string): Promise<{ arquivo: string; mime: string; bytes: Buffer }> {
    exigirDisponivel();
    exigirPresidente(u);
    const pessoa = /^rescisao_(.+)$/.exec(String(id ?? ''))?.[1] ?? '';
    const [l] = UUID.test(pessoa)
      ? linhas(
          await this.db.execute(sql`
            select arquivo, arquivo_nome, arquivo_mime from prazo_pessoa_comprovante
             where tenant_id = ${u.tenantId}::uuid and colaborador_id = ${pessoa}::uuid order by enviado_em desc, id limit 1`),
        )
      : [];
    if (!l) throw naoAchei('O comprovante ainda não foi guardado.', 'SEM_COMPROVANTE');
    return { arquivo: l.arquivo_nome, mime: l.arquivo_mime, bytes: l.arquivo as Buffer };
  }

  /** Desfaz um passo do histórico: ele continua escrito, e o prazo volta a ser como era antes. */
  async desfazer(u: AuthUser, unidade: string | null, eventoId: string, corpo: unknown, agora = new Date()): Promise<{ feito: true; repetido: boolean; gaveta: GavetaDoPrazo | null }> {
    this.exigirQuemMexe(u);
    exigirSemCorpo(corpo);
    const nada = () => naoAchei('Não achei este passo no histórico.', 'EVENTO_NAO_ENCONTRADO');
    if (!UUID.test(String(eventoId ?? ''))) throw nada();
    const presidente = ehPresidente(u);
    const { linha, repetido } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const visao = await oQueVe(tx, u, unidade);
      const [l] = linhas(
        await tx.execute(sql`
          select ${colunasDoEvento(sql`e`, visao.comValores)}, e.colaborador_id::text as pessoa, e.convencao_id::text as convencao, e.so_presidente
            from prazo_pessoa_evento e where e.id = ${eventoId}::uuid and e.tenant_id = ${u.tenantId}::uuid ${presidente ? sql`` : sql`and not e.so_presidente`}`),
      );
      if (!l) throw nada();
      const e = comoEvento(l);
      const dia = await lerODia(tx, visao, agora, l.pessoa ? [l.pessoa] : []);
      const x = dia.equipe.pessoas.find((y) => y.p.id === l.pessoa);
      // De outra loja, de quem já não está aqui ou da convenção que ele não segue: a mesma resposta.
      if (l.pessoa ? !x : !dia.convencoes.some((y) => y.id === l.convencao)) throw nada();
      const mexe = x ? podeMexer(u, { id: x.p.id, nivel: x.nivel }) : presidente;
      if (e.foiDesfeito) return { linha: linhaDoEvento(e), repetido: true };
      if (!podeDesfazer(e, { mexe, ehPresidente: presidente }, dia.linhas.find((y) => y.chave === e.chave)?.chave ?? null, agora))
        throw mexe && presidente ? conflito('Este passo já é antigo e não se desfaz mais.', 'NAO_DESFAZ') : proibido('Desfazer isto é com o presidente.', 'SO_PRESIDENTE');
      const hoje = x?.loja.hoje ?? dia.hoje;
      await gravarEvento(tx, u, {
        tipo: e.tipo, chave: e.chave, acao: 'desfeito', colaboradorId: l.pessoa, convencaoId: l.convencao, dia: hoje, desfaz: e.id, soPresidente: l.so_presidente === true,
      });
      await anotar(this.auditoria, tx, u, 'desfez', { prazo: e.tipo, passo: e.acao, quem: x?.p.nome ?? null, dia: e.dia }, { colaboradorId: l.pessoa, unidadeId: x?.loja.id, soPresidente: l.so_presidente === true });
      return { linha: linhaDoEvento(e), repetido: false };
    });
    return { feito: true, repetido, gaveta: await this.prazos.gavetaOuNada(u, unidade, linha, agora) };
  }

  // ─── Por dentro ────────────────────────────────────────────────────────────────

  /** Antes de ler o pedido e o banco: desligada, nada é lido, gravado, nem gasta PIN. */
  private exigirQuemMexe(u: AuthUser): void {
    exigirDisponivel();
    exigirQueGrave(u);
  }

  private async fazer(u: AuthUser, unidade: string | null, linha: string, t: Toque, agora: Date): Promise<Feito> {
    const id = String(linha ?? '').toLowerCase();
    if (!ehPresidente(u) && !ACOES_DA_GERENCIA.has(t.chave)) throw proibido('Isto é com o presidente.', 'SO_PRESIDENTE');
    try {
      const jaFeito = await this.oMesmoToque(this.db, u, id, t);
      if (!jaFeito && t.pin !== undefined) {
        // Tudo o que impede, antes de gastar uma tentativa do PIN.
        await this.conferir(this.db, u, unidade, id, t, agora);
        await this.pins.conferir(u, `decidir:${id}`, t.pin);
      }
      const { evento, repetido } = jaFeito
        ? { evento: jaFeito, repetido: true }
        : await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
            const outro = await this.oMesmoToque(tx, u, id, t);
            return outro ? { evento: outro, repetido: true } : { evento: await this.gravar(tx, u, await this.conferir(tx, u, unidade, id, t, agora), t), repetido: false };
          });
      return {
        feito: true, repetido, evento: { id: evento.id, podeDesfazer: podeDesfazer(evento, { mexe: true, ehPresidente: ehPresidente(u) }, null, agora) },
        gaveta: await this.prazos.gavetaOuNada(u, unidade, id, agora),
      };
    } catch (e) {
      if (!(e instanceof PrazoMudou)) throw e;
      throw conflito(e.message, 'PRAZO_MUDOU', { gaveta: await this.prazos.gavetaOuNada(u, unidade, id, agora) });
    }
  }

  /** O prazo de agora, se este toque ainda vale: a versão que a pessoa viu, um botão que a gaveta oferece a ela e o dia dentro do que cabe. */
  private async conferir(ex: Executor, u: AuthUser, unidade: string | null, id: string, t: Toque, agora: Date): Promise<PrazoAberto> {
    const a = await abrirPrazo(ex, u, await oQueVe(ex, u, unidade), id, agora);
    if (!a) throw new PrazoMudou('Este prazo não está mais na lista. Nada foi gravado.');
    if (!a.mexe) throw proibido('Este prazo é com o presidente.', 'NIVEL');
    if (a.versao !== t.versao || !a.corpo.acoes.some((x) => x.chave === t.chave))
      throw new PrazoMudou('Este prazo mudou depois que você abriu. Nada foi gravado: confira de novo.');
    const dia = dialogoDa(t.chave, a.l, a.contexto)?.dia ?? null;
    if (!dia && t.dito) throw recusa('Isto não pede um dia.', 'CORPO_INVALIDO');
    if (dia && !t.dito) throw recusa(`${dia.rotulo}: escolha o dia.`, 'DIA_FALTA');
    if (dia && (t.dito! < dia.min || t.dito! > dia.max)) throw recusa(`${dia.rotulo}: escolha um dia de ${diaBr(dia.min)} a ${diaBr(dia.max)}.`, 'DIA_FORA');
    if (t.chave === 'paguei' && !t.comprovante && a.x!.p.rescisao.pagoEm === t.dito)
      throw recusa('O pagamento já está anotado nesse dia. Falta o comprovante: escolha o arquivo.', 'COMPROVANTE_FALTA');
    return a;
  }

  private async gravar(tx: Executor, u: AuthUser, a: PrazoAberto, t: Toque): Promise<EventoGravado> {
    const { l, x } = a;
    const e = eventoDa(t.chave, t.dito, a.contexto)!;
    const soPresidente = l.tipo === 'piso';
    const comum = { tipo: l.tipo, chave: l.chave, colaboradorId: l.colaboradorId, convencaoId: x ? null : a.c!.id, soPresidente };
    // O dia do pagamento já anotado não se repete: só entra o comprovante.
    const soComprovante = t.chave === 'paguei' && x!.p.rescisao.pagoEm === t.dito;
    let id = soComprovante ? null : await gravarEvento(tx, u, { ...comum, ...e, ...(await this.mudar(tx, u, a, t)), pedido: t.pedido });
    if (t.comprovante) {
      const { bytes, nome, mime, sha256: resumo } = t.comprovante;
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into prazo_pessoa_comprovante as c (tenant_id, colaborador_id, chave, arquivo, arquivo_nome, arquivo_mime, arquivo_bytes, arquivo_sha256, enviado_por, enviado_por_nome)
        values (${u.tenantId}::uuid, ${l.colaboradorId}::uuid, ${l.chave}, ${bytes}, ${nome}, ${mime}, ${bytes.length}, ${resumo}, ${quem.id}::uuid, ${quem.nome})
        on conflict (tenant_id, chave) do update
           set arquivo = excluded.arquivo, arquivo_nome = excluded.arquivo_nome, arquivo_mime = excluded.arquivo_mime, arquivo_bytes = excluded.arquivo_bytes,
               arquivo_sha256 = excluded.arquivo_sha256, enviado_por = excluded.enviado_por, enviado_por_nome = excluded.enviado_por_nome, enviado_em = clock_timestamp()`);
      const doArquivo = await gravarEvento(tx, u, { ...comum, acao: 'comprovante', dia: null, pedido: soComprovante ? t.pedido : null });
      id ??= doArquivo;
    }
    const [gravado] = linhas(await tx.execute(sql`select ${colunasDoEvento(sql`e`, true)} from prazo_pessoa_evento e where e.id = ${id}::uuid`));
    await anotar(
      // A gerência também lê a trilha: nada que diga um valor, nem o nome do arquivo.
      this.auditoria, tx, u, t.chave, { prazo: l.tipo === 'falta' ? 'Falta o dado' : l.titulo, quem: l.quem, dia: e.dia, ...(e.ate ? { ate: e.ate } : {}), ...(t.comprovante ? { comComprovante: true } : {}) },
      { colaboradorId: l.colaboradorId, unidadeId: l.unidadeId, soPresidente },
    );
    return comoEvento(gravado);
  }

  /** Dois botões mudam mais que o histórico: o "Nasceu" grava o dia, e o "Desfazer" tira as férias daqui e da Escala. */
  private async mudar(tx: Executor, u: AuthUser, { l, x }: PrazoAberto, t: Toque): Promise<Partial<NovoEvento>> {
    if (t.chave === 'nasceu') {
      await anotarLicenca(tx, u, x!.p.id, { dia: t.dito!, certa: true, anotadaEm: x!.loja.hoje });
      return { campos: ['certa'] };
    }
    if (t.chave === 'desfazer_ferias') return { desfaz: await tirarFerias(tx, u, x!.p.id, x!.p.naEscala.find((m) => l.id.endsWith(m.id))!) };
    return {};
  }

  /** O que este mesmo toque já gravou. O mesmo código com outro conteúdo é recusado: não é a rede, é outra coisa. */
  private async oMesmoToque(ex: Executor, u: AuthUser, id: string, t: Toque): Promise<EventoGravado | null> {
    const e = await doMesmoToque(ex, u, t.pedido);
    if (!e) return null;
    const [acao] = O_QUE_GRAVA[t.chave]!;
    const doArquivo = t.chave === 'paguei' && e.acao === 'comprovante';
    const dia = e.acao === 'adiado' ? e.ate : e.dia;
    if (linhaDoEvento(e) !== id || (e.acao !== acao && !doArquivo) || (t.dito !== null && !doArquivo && dia !== t.dito)) throw pedidoUsado();
    if (t.comprovante) {
      const [l] = linhas(await ex.execute(sql`select arquivo_sha256 as resumo from prazo_pessoa_comprovante where tenant_id = ${u.tenantId}::uuid and chave = ${e.chave}`));
      if (l?.resumo !== t.comprovante.sha256) throw pedidoUsado();
    }
    return e;
  }
}

/** O tipo sai dos bytes, nunca do nome (V127). */
function comoComprovante(arquivo: ArquivoEnviado | undefined): Comprovante | null {
  if (!arquivo?.buffer?.length) return null;
  const mime = mimeDoPapel(arquivo.buffer);
  if (!mime) throw recusa('O comprovante vem em foto (JPG, PNG ou WebP) ou em PDF.', 'ARQUIVO_INVALIDO');
  return { bytes: arquivo.buffer, nome: nomeDoArquivoDoPapel(arquivo.originalname, mime), mime, sha256: sha256(arquivo.buffer) };
}
