import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { cifrar, decifrar, decifrarBytes } from '../../common/cifra-segredo';
import { hojeISO } from '../../common/data';
import { leiturasDeMidiaHoje } from '../../common/leituras-de-midia';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { exigirAgenda } from '../agenda-obrigacoes/agenda.comum';
import { ArquivosDaAgendaService, type GuiaLidaNaTela, type ResultadoDaLeitura } from '../agenda-obrigacoes/arquivos-da-agenda.service';
import { GuiasDaAgendaService, type GuiaMandada } from '../agenda-obrigacoes/guias.service';
import { SEM_LEITURA } from '../agenda-obrigacoes/leitura-da-guia';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { codigoDoErro, conflito, exigirPresidente, linhas, naoAchei, quemFaz, recusa, UUID, type Executor } from '../governo/governo.comum';
import { MidiaService } from '../midia/midia.service';
import { TETOS } from '../mister/mister-agente.regras';
import { ConferirGuiaDto, DevolverDto, VersaoDto } from './dto/pacote.dto';
import type { Entrega } from './pacote-baixar.service';
import { anotar, auditar, exigirDisponivel, naVezDaEmpresa, O_REGEM, origemDe } from './pacote.comum';
import type { Cuida } from './pacote.partes';
import type { Chegou } from './pacote.avisos';
import { daPessoa } from './pacote.textos';
import { BYTES_DO_PDF, guardarComoContracheque, nomeParaBaixar, podeMandar, voltaParaConferir, type SituacaoDaVolta, type TipoDaVolta, type VoltaParaConferir } from './pacote.volta';

// O QUE O ESCRITÓRIO MANDOU, NA MESA DO PRESIDENTE (P4). Só dele: nenhuma porta daqui responde ao gerente.
//
//  • LER acontece quando ele abre a guia, uma vez por arquivo, com o teto de leituras do dia reservado antes (V129). O que foi lido fica guardado, cifrado, e a segunda
//    abertura não gasta. A que falhou por acaso se tenta mais uma vez, na abertura seguinte, e acaba aí. O contracheque nunca passa por aqui: é recusado antes de o
//    arquivo ser aberto; e o que veio como guia e é da folha vai para lá com um toque dele, sem outra leitura.
//  • CONFERIR é o mesmo caminho de "Enviar a guia" em Impostos e obrigações (`registrar`): a obrigação, a diferença e quem recebe são conferidos lá, e lançar continua
//    pedindo o PIN lá. O que vem no arquivo é dado, nunca ordem.
//  • Conferida, a guia mora na agenda, e o arquivo daqui se apaga. Devolvida, ela fica até o prazo e não volta sozinha: a página diz só que a loja devolveu.

/** Quem parou no meio (o servidor reiniciou) não segura o arquivo para sempre. */
const MINUTOS_LENDO = 3;
const MINUTOS_CONFERINDO = 3;
/** As leituras que nem chegaram à IA: o arquivo pode ser lido depois, quando der. */
const SEM_GASTAR: ReadonlySet<string> = new Set([SEM_LEITURA.parada, SEM_LEITURA.teto, SEM_LEITURA.semIa]);
/** As que falharam por acaso. Quem mandou o arquivo foi o escritório: ao presidente não se diz "mande de novo". */
const FALHOU: ReadonlySet<string> = new Set([SEM_LEITURA.demorou, SEM_LEITURA.falhou]);
export const LEITURAS_POR_ARQUIVO = 2;
export const NAO_LEU = { tente: 'Não consegui ler agora. Feche e abra de novo, ou preencha os campos.', acabou: 'Preencha os campos: a conferência é a mesma.' } as const;
const semLeitura = (motivo: string): ResultadoDaLeitura => ({ especie: 'sem_leitura', motivo });

export type OQueChegou = {
  /** Sem a agenda de impostos ligada, a guia se baixa, e se confere por fora. */
  confere: boolean;
  guias: VoltaParaConferir[];
  contracheques: VoltaParaConferir[];
};
/**
 * `apagou`: era papel de saúde, e o arquivo já saiu do Regem.
 * `daFolha`: não é uma guia, e quem mandou também cuida da folha. É o que acontece se ele guardar como contracheque. Nulo: não se oferece.
 */
export type GuiaAberta = { volta: VoltaParaConferir; lida: GuiaLidaNaTela; apagou: boolean; daFolha: string | null };
export type Conferida = { frase: string; guia: GuiaMandada; chegou: OQueChegou };
export type Mexida = { frase: string; chegou: OQueChegou };

type Linha = {
  id: string; mesId: string; mes: string; pessoaId: string; quem: string; cuida: Cuida; tipo: TipoDaVolta; nome: string; bytes: number; situacao: SituacaoDaVolta; motivo: string | null; em: Date;
  versao: number; valeAte: string | null; lida: boolean; tem: boolean;
};

const mudou = () => conflito('Este arquivo mudou enquanto a tela estava aberta. Veja como ele está agora.', 'MUDOU');

@Injectable()
export class PacoteGuiasService {
  private readonly log = new Logger('PacoteDoContador');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly arquivos: ArquivosDaAgendaService,
    private readonly guias: GuiasDaAgendaService,
    private readonly midia: MidiaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O que espera por ele, e o que ele devolveu e ainda está guardado. */
  async lista(u: AuthUser): Promise<OQueChegou> {
    exigirDisponivel();
    exigirPresidente(u);
    return this.oQueChegou(u.tenantId);
  }

  /** O que está guardado e quem mandou, para o aviso do Mister: sem o nome do arquivo nem o conteúdo. */
  async paraAvisar(tenantId: string): Promise<Chegou[]> {
    const L = await this.ler(this.db, tenantId, sql`v.conteudo is not null and v.situacao = 'a_conferir'`);
    return L.map(({ id, tipo, pessoaId, quem, mes, em, situacao, valeAte }) => ({ id, tipo, pessoaId, quem, mes, em, situacao, valeAte }));
  }

  private async oQueChegou(tenantId: string): Promise<OQueChegou> {
    const hoje = hojeISO();
    const L = await this.ler(this.db, tenantId, sql`v.conteudo is not null`);
    const doTipo = (tipo: TipoDaVolta): VoltaParaConferir[] => L.filter((v) => v.tipo === tipo).map((v) => naMesa(v, hoje));
    return { confere: agendaObrigacoesLigada(), guias: doTipo('guia'), contracheques: doTipo('contracheques') };
  }

  /** Sem o conteúdo, que é cifrado e pesa. */
  private async ler(ex: Executor, tenantId: string, quais: SQL): Promise<Linha[]> {
    const r = linhas(await ex.execute(sql`
      select v.id::text as id, v.mes_id::text as "mesId", m.mes, v.pessoa_id::text as "pessoaId", p.nome as quem, p.cuida, v.tipo, v.nome, v.bytes, v.situacao, v.motivo, v.criado_em as em, v.versao,
             v.lida_em is not null as lida, v.conteudo is not null as tem,
             (select to_char(max(e.vale_ate), 'YYYY-MM-DD') from pacote_envio e
               where e.mes_id = v.mes_id and e.pessoa_id = v.pessoa_id and e.tenant_id = v.tenant_id and e.vence_em > clock_timestamp()) as "valeAte"
        from pacote_volta v
        join pacote_mes m on m.id = v.mes_id and m.tenant_id = v.tenant_id
        join pacote_pessoa p on p.id = v.pessoa_id and p.tenant_id = v.tenant_id
       where v.tenant_id = ${tenantId}::uuid and ${quais}
       order by v.situacao <> 'a_conferir', v.criado_em desc, v.id limit 300`));
    return r.map((x) => ({ ...x, em: new Date(x.em), bytes: Number(x.bytes), versao: Number(x.versao) }) as Linha);
  }

  private async achar(u: AuthUser, id: string): Promise<Linha> {
    exigirDisponivel();
    exigirPresidente(u);
    const [v] = UUID.test(id) ? await this.ler(this.db, u.tenantId, sql`v.id = ${id}::uuid`) : [];
    if (!v) throw naoAchei('Este arquivo não está mais aqui.', 'ARQUIVO_NAO_ENCONTRADO');
    return v;
  }

  /** O PDF como chegou. É o único caminho do contracheque. */
  async baixar(u: AuthUser, id: string): Promise<Entrega> {
    const v = await this.achar(u, id);
    const [r] = linhas(await this.db.execute(sql`
      update pacote_volta set aberta_em = coalesce(aberta_em, clock_timestamp()) where id = ${v.id}::uuid and tenant_id = ${u.tenantId}::uuid and conteudo is not null returning conteudo`));
    if (!r) throw naoAchei('Este arquivo já se apagou.', 'ARQUIVO_APAGADO');
    return { baixa: { nome: nomeParaBaixar(v.nome), mime: 'application/pdf', bytes: decifrarBytes((r.conteudo as Buffer).toString('utf8')) }, soltar: () => undefined };
  }

  /** Abrir a guia para conferir. A primeira vez lê; as outras mostram o que já foi lido, com a obrigação de agora. */
  async abrir(u: AuthUser, unidade: string | null, id: string): Promise<GuiaAberta> {
    exigirAgenda();
    const v = await this.achar(u, id);
    if (v.tipo !== 'guia') throw recusa('O contracheque só se baixa: ele não passa pela leitura.', 'NAO_SE_LE');
    if (v.situacao !== 'a_conferir' || !v.tem) throw mudou();
    const lida = await this.lerUmaVez(u.tenantId, v);
    const apagou = lida.especie === 'saude';
    const naTela = await this.arquivos.mostrar(u, unidade, lida, null);
    const [agora] = apagou ? [v] : await this.ler(this.db, u.tenantId, sql`v.id = ${v.id}::uuid`);
    const aviso = lida.especie === 'guia' && v.cuida === 'fiscal' && (lida.tipo === 'fgts' || lida.tipo === 'inss_ir' || lida.tipo === 'inss_13')
      ? [`Esta guia é da folha, e quem mandou foi ${v.quem}, que cuida do fiscal. Confira com o escritório.`] : [];
    const daFolha = apagou || lida.especie === 'guia' || !podeMandar(v.cuida, 'contracheques') ? null : comoContracheque(v, hojeISO());
    return { daFolha, volta: naMesa(agora ?? v, hojeISO()), lida: { ...naTela, avisos: [...aviso, ...naTela.avisos], ...(apagou ? { texto: 'Papel de saúde não fica no Regem: a leitura parou aí, e o arquivo já foi apagado.' } : {}) }, apagou };
  }

  private async lerUmaVez(tenantId: string, v: Linha): Promise<ResultadoDaLeitura> {
    const daqui = sql`id = ${v.id}::uuid and tenant_id = ${tenantId}::uuid`;
    const vez = await naVezDaEmpresa(this.db, tenantId, async (tx): Promise<{ lida: ResultadoDaLeitura } | { conteudo: Buffer; leituras: number }> => {
      const [r] = linhas(await tx.execute(sql`
        select leitura, leituras, lida_em is not null as lida, lendo_em > clock_timestamp() - make_interval(mins => ${MINUTOS_LENDO}::int) as lendo, situacao, conteudo is not null as tem from pacote_volta where ${daqui}`));
      if (r?.situacao !== 'a_conferir' || !r.tem) throw mudou();
      if (r.lida) return { lida: JSON.parse(decifrar(r.leitura)) };
      if (r.lendo) throw conflito('Este arquivo já está sendo lido em outra tela. Espere um instante e abra de novo.', 'LENDO');
      if (r.leituras >= LEITURAS_POR_ARQUIVO) return { lida: semLeitura(NAO_LEU.acabou) }; // o servidor parou no meio da última
      // O teto do dia conta também o que outra tela está lendo agora: duas aberturas juntas não passam dele.
      const [{ n }] = linhas(await tx.execute(sql`
        select count(*)::int as n from pacote_volta where tenant_id = ${tenantId}::uuid and lida_em is null and lendo_em > clock_timestamp() - make_interval(mins => ${MINUTOS_LENDO}::int)`));
      if ((await leiturasDeMidiaHoje(tx as DrizzleDB, tenantId)) + Number(n) >= TETOS.leiturasDeMidiaPorEmpresaNoDia) return { lida: semLeitura(SEM_LEITURA.teto) };
      const [t] = linhas(await tx.execute(sql`
        update pacote_volta set lendo_em = clock_timestamp(), aberta_em = coalesce(aberta_em, clock_timestamp()), leituras = leituras + 1
         where ${daqui} and leituras < ${LEITURAS_POR_ARQUIVO} returning conteudo, leituras`));
      return { conteudo: t.conteudo, leituras: t.leituras };
    });
    if ('lida' in vez) return vez.lida;
    let lida: ResultadoDaLeitura;
    try {
      lida = await this.arquivos.ler({ tenantId, unidadeId: null }, decifrarBytes(vez.conteudo.toString('utf8')), { conferirTeto: false });
    } catch (e) {
      await this.db.execute(sql`update pacote_volta set lendo_em = null where ${daqui}`);
      throw e;
    }
    if (lida.especie === 'saude') {
      await this.apagarPorSaude(tenantId, v);
      return lida;
    }
    if (lida.especie === 'sem_leitura' && SEM_GASTAR.has(lida.motivo)) {
      await this.db.execute(sql`update pacote_volta set lendo_em = null, leituras = greatest(leituras - 1, 0) where ${daqui}`);
      return lida;
    }
    const falhou = lida.especie === 'sem_leitura' && FALHOU.has(lida.motivo);
    if (falhou && vez.leituras < LEITURAS_POR_ARQUIVO) {
      await this.db.execute(sql`update pacote_volta set lendo_em = null where ${daqui}`);
      return semLeitura(NAO_LEU.tente);
    }
    if (falhou) lida = semLeitura(NAO_LEU.acabou);
    await this.db.execute(sql`update pacote_volta set leitura = ${cifrar(JSON.stringify(lida))}, lida_em = clock_timestamp(), lendo_em = null where ${daqui} and conteudo is not null`);
    return lida;
  }

  /** A foto de um exame só se descobre quando se lê. O arquivo sai na hora, e a trilha não diz mais que isto. */
  private apagarPorSaude(tenantId: string, v: Linha): Promise<void> {
    return naVezDaEmpresa(this.db, tenantId, async (tx) => {
      const [foi] = linhas(await tx.execute(sql`
        update pacote_volta set situacao = 'recusada', conferida_em = clock_timestamp(), conteudo = null, leitura = null, apagado_em = clock_timestamp(), lida_em = clock_timestamp(), lendo_em = null, versao = versao + 1
         where id = ${v.id}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'a_conferir' returning id`));
      if (foi) await anotar(tx, tenantId, O_REGEM, { acao: 'volta_devolvida', mesId: v.mesId, pessoaId: v.pessoaId, detalhe: { tipo: v.tipo, saude: true } });
    });
  }

  /**
   * "Conferir e guardar": o que ele conferiu entra em Impostos e obrigações pelo mesmo caminho de "Enviar a guia", com o arquivo. A vez se toma antes: dois toques guardam
   * uma guia. A obrigação que já acabou não guarda nada, e o arquivo continua aqui.
   */
  async conferir(u: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Conferida> {
    exigirAgenda();
    const v = await this.achar(u, id);
    const { versao, guia } = lerPelaPorta(ConferirGuiaDto, corpo);
    if ('fotoRef' in guia) throw recusa('O arquivo desta guia é o que o escritório mandou.', 'CAMPO_DE_FORA');
    if (v.tipo !== 'guia') throw recusa('O contracheque não é uma guia para lançar.', 'NAO_E_GUIA');
    const daqui = sql`id = ${v.id}::uuid and tenant_id = ${u.tenantId}::uuid`;
    const [vez] = linhas(await this.db.execute(sql`
      update pacote_volta set conferindo_em = clock_timestamp()
       where ${daqui} and situacao = 'a_conferir' and conteudo is not null and versao = ${versao} and (conferindo_em is null or conferindo_em < clock_timestamp() - make_interval(mins => ${MINUTOS_CONFERINDO}::int))
      returning conteudo`));
    if (!vez) {
      const agora = await this.achar(u, id);
      if (agora.situacao === 'conferida') throw conflito('Esta guia já foi conferida, e está em Impostos e obrigações.', 'JA_CONFERIDA');
      throw agora.versao === versao && agora.situacao === 'a_conferir' && agora.tem ? conflito('Esta guia está sendo guardada em outra tela. Espere um instante.', 'CONFERINDO') : mudou();
    }
    let ref: string | null = null;
    let [guardou, ficou] = [false, false];
    try {
      ref = (await this.midia.uploadDocumento(u.tenantId, decifrarBytes((vez.conteudo as Buffer).toString('utf8')), BYTES_DO_PDF)).url;
      const r = await this.guias.registrar(u, unidade, { ...guia, fotoRef: ref });
      if (r.guardada) {
        // A que já estava em Contas a pagar fica com o arquivo que tinha: o que subiu agora sai.
        [guardou, ficou] = [true, r.guia.fotoRef === ref];
        await this.marcarConferida(u, v, r.guia.id!);
      }
      const frase = !r.guardada
        ? 'Esta obrigação já acabou, e a guia não foi guardada. O arquivo continua aqui.'
        : r.guia.confere === 'confere' ? 'Guardada em Impostos e obrigações. Lançar pede o PIN.' : 'Guardada em Impostos e obrigações, e segurada. Veja o que não bate.';
      return { frase, guia: r, chegou: await this.oQueChegou(u.tenantId) };
    } finally {
      if (!guardou) await this.db.execute(sql`update pacote_volta set conferindo_em = null where ${daqui} and situacao = 'a_conferir'`);
      // O arquivo que subiu e não é de guia nenhuma não fica solto no lugar das fotos.
      if (ref && !ficou) await this.midia.remover(ref).catch((e) => this.log.warn(`o arquivo de uma guia ficou solto no lugar das fotos: ${codigoDoErro(e)}`));
    }
  }

  private async marcarConferida(u: AuthUser, v: Linha, guiaId: string): Promise<void> {
    const por = quemFaz(u);
    await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const [foi] = linhas(await tx.execute(sql`
        update pacote_volta set situacao = 'conferida', guia_id = ${guiaId}::uuid, conferida_em = clock_timestamp(), conferida_por = ${por.id}::uuid, conferida_por_nome = ${por.nome},
               conteudo = null, leitura = null, apagado_em = clock_timestamp(), conferindo_em = null, versao = versao + 1
         where id = ${v.id}::uuid and tenant_id = ${u.tenantId}::uuid and situacao = 'a_conferir' returning id`));
      if (foi) await anotar(tx, u.tenantId, por, { acao: 'volta_conferida', mesId: v.mesId, pessoaId: v.pessoaId });
    });
    await auditar(this.auditoria, u.tenantId, por, 'volta', v.id, { mes: v.mes, o_que: 'conferida' }, origemDe(u));
  }

  /** "Não é isto": com o motivo, que fica só com a loja. */
  async devolver(u: AuthUser, id: string, corpo: unknown): Promise<Mexida> {
    const v = await this.achar(u, id);
    const d = lerPelaPorta(DevolverDto, corpo);
    const motivo = daPessoa(d.motivo, 300);
    if (motivo.length < 3) throw recusa('Escreva o que está errado.', 'SEM_MOTIVO');
    await this.trocar(u, v, d.versao, 'volta_devolvida', sql`situacao = 'recusada', motivo = ${motivo}, conferida_em = clock_timestamp(), conferida_por = ${quemFaz(u).id}::uuid, conferida_por_nome = ${u.nome ?? null}`, 'a_conferir');
    return { frase: `Devolvido. Na página, ${v.quem} vê só que a loja devolveu: diga a essa pessoa o que mandar no lugar.`, chegou: await this.oQueChegou(u.tenantId) };
  }

  /** O engano se desfaz enquanto o arquivo ainda está guardado. */
  async reabrir(u: AuthUser, id: string, corpo: unknown): Promise<Mexida> {
    const v = await this.achar(u, id);
    const { versao } = lerPelaPorta(VersaoDto, corpo);
    await this.trocar(u, v, versao, 'volta_reaberta', sql`situacao = 'a_conferir', motivo = null, conferida_em = null, conferida_por = null, conferida_por_nome = null`, 'recusada');
    return { frase: 'Está de volta para conferir.', chegou: await this.oQueChegou(u.tenantId) };
  }

  /** A foto de um contracheque veio como guia, e só se soube ao ler. Daqui em diante ela é da folha: o que foi lido se apaga, ninguém lê de novo, e o prazo é o do link. */
  async guardarNaFolha(u: AuthUser, id: string, corpo: unknown): Promise<Mexida> {
    const v = await this.achar(u, id);
    const { versao } = lerPelaPorta(VersaoDto, corpo);
    if (v.tipo !== 'guia') throw mudou();
    if (!podeMandar(v.cuida, 'contracheques')) throw recusa(`${v.quem} cuida só do fiscal, e o arquivo não vai para a folha. Devolva, e fale com o escritório.`, 'NAO_E_DESTA_PESSOA');
    await this.trocar(u, v, versao, 'volta_da_folha', sql`tipo = 'contracheques', leitura = null`, 'a_conferir');
    return { frase: 'Guardado com os contracheques.', chegou: await this.oQueChegou(u.tenantId) };
  }

  private async trocar(u: AuthUser, v: Linha, versao: number, acao: 'volta_devolvida' | 'volta_reaberta' | 'volta_da_folha', campos: SQL, de: SituacaoDaVolta): Promise<void> {
    const por = quemFaz(u);
    await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const [foi] = linhas(await tx.execute(sql`
        update pacote_volta set ${campos}, versao = versao + 1
         where id = ${v.id}::uuid and tenant_id = ${u.tenantId}::uuid and situacao = ${de} and versao = ${versao} and conteudo is not null
           and (conferindo_em is null or conferindo_em < clock_timestamp() - make_interval(mins => ${MINUTOS_CONFERINDO}::int)) returning id`));
      if (!foi) throw mudou();
      await anotar(tx, u.tenantId, por, { acao, mesId: v.mesId, pessoaId: v.pessoaId, detalhe: { tipo: v.tipo } });
    });
    await auditar(this.auditoria, u.tenantId, por, 'volta', v.id, { mes: v.mes, o_que: acao.slice('volta_'.length) }, origemDe(u));
  }
}

const comoContracheque = (v: Linha, hoje: string): string => guardarComoContracheque(v.mes, v.valeAte, hoje);
const naMesa = (v: Linha, hoje: string): VoltaParaConferir =>
  voltaParaConferir({ id: v.id, pessoaId: v.pessoaId, tipo: v.tipo, nome: v.nome, bytes: v.bytes, situacao: v.situacao, em: v.em, apagado: !v.tem, versao: v.versao, quem: v.quem, mes: v.mes, motivo: v.motivo }, v.valeAte, hoje);
