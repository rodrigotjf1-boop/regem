import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { chaveSegredosDisponivel, cifrar } from '../../common/cifra-segredo';
import type { Depois } from '../../common/transacao-com-depois';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { conflito, cortar, documentoDaEmpresa, exigirPresidente, linhas, naoAchei, quemFaz, recusar, repetiuChave, UUID, type QuemFaz } from '../contas-a-pagar/contas.comum';
import { GuiaNasContasService, type GuiaAprovada, type GuiaNaConta } from '../contas-a-pagar/guia-nas-contas.service';
import { PinDasContasService } from '../contas-a-pagar/pin-das-contas.service';
import type { Lugar } from '../contas-a-pagar/quem-recebe.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import type { GavetaDaAgenda } from './agenda-leitura.service';
import { acoesDaGuia, guiaNaTela, type GuiaNaTela } from './agenda-na-tela';
import { anotarNaAgenda, exigirAgenda, nomeDeQuem, TEXTOS_DA_AGENDA } from './agenda.comum';
import { acabou, idDaObrigacao, type Identidade } from './agenda.regras';
import type { AcaoDaAgenda } from './agenda.textos';
import { BaseDaAgenda, type Vista } from './base-da-agenda.service';
import { GuiaDto, LancarGuiaDto, VersaoDto } from './dto/agenda-obrigacoes.dto';
import { GravacaoDaAgenda, tocar, travar, type SaidaDaAgenda, type Travada } from './gravacao-da-agenda.service';
import { ehAMesmaDivida, identidadeDaGuia, juntarAsGuias, lerGuia, type GuiaLida } from './guia.regras';
import { lerGuias, type GuiaNaAgenda } from './guias-da-agenda';
import { montarObrigacao, nasContas, nomeCompleto, type GuiaConferida, type Obrigacao } from './obrigacao-da-agenda';
import { OBRIGACOES } from './obrigacoes';

// A GUIA QUE CHEGOU — registrar, lançar em Contas a pagar e descartar (AO-5). O que vem na guia é dado de fora, nunca ordem: ela só vira
// conta a pagar depois de bater com o que a agenda esperava, com o PIN do presidente, e é Contas a pagar que confere quem recebe. A porta
// `GuiaNasContasService.porAGuia` só é chamada daqui. Nada aqui paga: a pessoa paga no banco, e a baixa é de lá.

/** Como a guia que a pessoa mandou ficou conferida. Sem o id: não foi guardada, porque a obrigação já acabou. */
export type GuiaMandada = {
  ok: true;
  guardada: boolean;
  /** Já estava na agenda: mandar de novo completa a que está lá, e nunca cria outra. */
  jaEstava: boolean;
  guia: Omit<GuiaNaTela, 'id' | 'versao'> & { id: string | null; versao: string | null };
  /** A guia é de outro mês: a obrigação daquele mês, quando está na agenda. */
  pertenceA: { id: string; nome: string } | null;
  obrigacao: GavetaDaAgenda | null;
};
/** `jaEstava`: esta cobrança já era uma conta a pagar (a foto que o Mister lançou), e só foi ligada à agenda. */
export type GuiaLancada = SaidaDaAgenda & { conta: { id: string | null; jaEstava: boolean } };

type Origem = GuiaNaAgenda['origem'];
type Nova = { lida: GuiaLida; origem: Origem; fotoRef: string | null; ficaOArquivo: boolean };
type Guardada = { g: GuiaConferida; guardada: boolean; jaEstava: boolean };

/** De onde a guia veio: o PDF é o arquivo do contador, a imagem é a foto, e sem nenhum dos dois a pessoa digitou. Sai do que está guardado. */
const origemDaGuia = (arquivo: string | null): Origem => (!arquivo ? 'digitada' : /\.pdf$/i.test(arquivo) ? 'arquivo' : 'foto');

/** A guia aprovada, como Contas a pagar a recebe. O dia sem banco da regra vira o dia que vale; outro dia fica como está escrito. */
export function paraAsContas(o: Obrigacao, g: GuiaConferida): GuiaAprovada {
  const { lida } = g;
  return {
    id: g.id, lojaId: o.lojaDaConta, categoria: OBRIGACOES[o.tipo].area === 'taxa' ? 'taxa' : 'imposto', descricao: cortar(nomeCompleto(o), 120),
    valorCentavos: lida.valorCentavos as number,
    vencimento: !lida.vencimento ? o.vence : lida.vencimento === o.daRegra.naRegra ? o.daRegra.vence : lida.vencimento,
    quemRecebe: lida.quemRecebe, codigoDeBarras: lida.codigoDeBarras, linhaDigitavel: lida.linhaDigitavel, segmento: lida.segmento === 'banco' ? null : lida.segmento,
    pix: lida.pix && { chave: lida.pix.chave, nome: lida.pix.nome, url: lida.pix.url, txid: lida.pix.txid, valorCentavos: lida.pix.valorCentavos },
    origem: g.origem === 'arquivo' ? 'foto' : g.origem, fotoRef: g.fotoRef,
  };
}

const daqui = (o: Obrigacao, id: string): GuiaConferida | undefined => o.guias.find((g) => g.id === id);

@Injectable()
export class GuiasDaAgendaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDaAgenda,
    private readonly gravacao: GravacaoDaAgenda,
    private readonly pin: PinDasContasService,
    private readonly contas: GuiaNasContasService,
  ) {}

  /**
   * "Enviar a guia": o que a pessoa conferiu entra na agenda já comparado com ela, venha da mão, da foto ou do PDF lidos. `ficaOArquivo`: a
   * mesma guia, mandada de novo pela conversa, fica com o arquivo que já tinha, e o botão da primeira mensagem continua valendo.
   */
  async registrar(user: AuthUser, unidade: string | null, corpo: unknown, { ficaOArquivo = false } = {}): Promise<GuiaMandada> {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(GuiaDto, corpo);
    const l = lerGuia(d);
    if (!l.ok) recusar(l.motivo, l.code);
    const quem = quemFaz(user);
    const fotoRef = documentoDaEmpresa(d.fotoRef, quem.tenantId);
    const nova: Nova = { lida: l.guia, origem: origemDaGuia(fotoRef), fotoRef, ficaOArquivo };
    const { v, o } = await this.base.achar(user, unidade, d.obrigacaoId);
    if (!OBRIGACOES[o.tipo].guia) recusar('Esta obrigação não tem guia para enviar.', 'SEM_GUIA');
    if (nova.lida.pix && !chaveSegredosDisponivel())
      recusar('Não dá para guardar o Pix da guia agora: falta uma configuração do servidor. Fale com o suporte da DMS.', 'SEM_CHAVE_DOS_SEGREDOS', HttpStatus.SERVICE_UNAVAILABLE);

    const { g, guardada, jaEstava } = await this.gravacao.naVez(quem.tenantId, async (tx, depois) =>
      this.guardar(tx, quem, v, await travar(tx, quem.tenantId, o), nova, depois));
    const guia = guiaNaTela(g, o.fuso);
    const doMes = g.resultado.motivos.some((m) => m.motivo === 'outro_mes')
      ? v.obrigacoes.find((x) => x.tipo === o.tipo && x.lugar === o.lugar && !x.fora && g.lida.mes?.startsWith(x.competencia)) : undefined;
    return {
      ok: true, guardada, jaEstava, guia: guardada ? guia : { ...guia, id: null, versao: null, acoes: [] },
      pertenceA: doMes ? { id: doMes.id, nome: doMes.nome } : null, obrigacao: await this.gravacao.gaveta(user, unidade, o.id),
    };
  }

  /**
   * A mesma guia é UMA linha: pelo código, pela cobrança do Pix ou, sem os dois, pelo que ela diz. Mandada de novo, completa a que está; a
   * descartada reabre; a que foi posta em outra obrigação muda de lugar. O estado sai da conta (`agora`), nunca da coluna gravada.
   */
  private async guardar(tx: DrizzleDB, quem: QuemFaz, v: Vista, o: Travada, nova: Nova, depois: Depois): Promise<Guardada> {
    const { tenantId } = quem;
    const [igual] = await lerGuias(tx, tenantId, { identidade: identidadeDaGuia(nova.lida, o) });
    if (igual && igual.obrigacaoId !== o.linha.id && nasContas(igual)) {
      const dona = v.obrigacoes.find((x) => x.linha?.id === igual.obrigacaoId);
      throw conflito(`Esta guia já está em Contas a pagar, ${dona ? `como ${dona.nome}` : 'por outra obrigação da agenda'}.`, 'GUIA_DE_OUTRA', { obrigacaoId: dona?.id ?? null });
    }
    const viva = (igual && daqui(o, igual.id)) ?? o.guias.find((g) => ehAMesmaDivida(g.lida, nova.lida));
    // A que já é conta a pagar passou pela conferência de quem recebe como está: um código que chega depois não entra nela sem passar também.
    if (viva && nasContas(viva)) return { g: viva, guardada: true, jaEstava: true };
    if (acabou(o.situacao)) return { g: this.soConferir(o, nova), guardada: false, jaEstava: false };

    const ja: GuiaNaAgenda | undefined = viva ?? igual;
    const deOutra = !!ja && ja.obrigacaoId !== o.linha.id;
    const voltou = ja?.agora === 'descartada';
    const deNovo = !ja || deOutra || voltou;
    const lida = ja && !voltou ? juntarAsGuias(ja.lida, nova.lida, ja.id === igual?.id) : nova.lida;
    const mudou = deNovo || ja.fechada || !isDeepStrictEqual(lida, ja.lida);
    const fotoRef = (nova.ficaOArquivo && !mudou && ja?.fotoRef) || (nova.fotoRef ?? ja?.fotoRef ?? null);
    if (viva && !mudou && fotoRef === viva.fotoRef) return { g: viva, guardada: true, jaEstava: true };

    const id = ja?.id ?? randomUUID();
    const identidade = identidadeDaGuia(lida, o);
    if (!ja)
      await tx.execute(sql`
        insert into obrigacao_guia (id, tenant_id, obrigacao_id, origem, identidade)
        values (${id}::uuid, ${tenantId}::uuid, ${o.linha.id}::uuid, ${nova.origem}, ${identidade})`);
    const campos: SQL[] = [sql`foto_ref = ${fotoRef}`, sql`updated_at = clock_timestamp()`];
    if (mudou)
      campos.push(
        sql`obrigacao_id = ${o.linha.id}::uuid`, sql`situacao = 'aberta'`, sql`mes = ${lida.mes}`, sql`documento = ${lida.documento}`, sql`quem_recebe = ${lida.quemRecebe}`,
        sql`vencimento = ${lida.vencimento}::date`, sql`valor_centavos = ${lida.valorCentavos}::bigint`, sql`codigo_barras = ${lida.codigoDeBarras}`,
        sql`linha_digitavel = ${lida.linhaDigitavel}`, sql`pix = ${lida.pix ? cifrar(lida.pix.copiaECola) : null}`, sql`pix_nome = ${lida.pix?.nome ?? null}`,
        // A completada pode ter ganhado o código que uma descartada já tinha: a identidade dela fica como estava.
        sql`identidade = case when exists (select 1 from obrigacao_guia x where x.tenant_id = g.tenant_id and x.identidade = ${identidade} and x.id <> g.id) then g.identidade else ${identidade} end`,
        // O que o contador confirmou era a guia de antes.
        sql`confirmada_em = null`, sql`confirmada_por = null`, sql`confirmada_por_nome = null`,
      );
    if (deNovo)
      campos.push(
        sql`origem = ${nova.origem}`, sql`mandada_por = ${quem.colaboradorId}::uuid`, sql`mandada_por_nome = ${nomeDeQuem(quem)}`, sql`mandada_em = clock_timestamp()`,
        sql`saiu_por = null`, sql`saiu_por_nome = null`, sql`saiu_em = null`, sql`saiu_motivo = null`,
      );
    await tx.execute(sql`update obrigacao_guia g set ${sql.join(campos, sql`, `)} where g.id = ${id}::uuid and g.tenant_id = ${tenantId}::uuid`);
    if (deOutra) {
      await anotarNaAgenda(tx, quem, 'guia_mudou', { obrigacaoId: ja.obrigacaoId, guiaId: id });
      await tocar(tx, tenantId, ja.obrigacaoId);
    }

    const g = daqui(montarObrigacao(o, o.linha, await lerGuias(tx, tenantId, { obrigacoes: [o.linha.id] })), id) as GuiaConferida;
    const { valorCentavos, vencimento } = g.lida;
    const confere = g.resultado.situacao === 'confere';
    const [acao, detalhe]: [AcaoDaAgenda, Record<string, unknown>] = !deNovo ? ['guia_reconferida', { confere, ...(mudou ? {} : { soAFoto: true }) }]
      : voltou && !deOutra ? ['guia_voltou', { valorCentavos, confere }]
        : confere ? ['guia_chegou', { valorCentavos, vencimento }] : ['guia_segurada', { valorCentavos }];
    await anotarNaAgenda(tx, quem, acao, { obrigacaoId: o.linha.id, guiaId: id, detalhe });
    await tocar(tx, tenantId, o.linha.id);
    depois(() => this.gravacao.auditar(quem, acao, { obrigacao: o, detalhe: { guia: id } }));
    return { g, guardada: true, jaEstava: !deNovo };
  }

  /** A obrigação já acabou: a pessoa vê que a guia é repetida, e nada é guardado. */
  private soConferir(o: Travada, nova: Nova): GuiaConferida {
    const solta: GuiaNaAgenda = {
      ...nova, id: '', obrigacaoId: o.linha.id, versao: '', agora: 'chegou', fechada: false, identidade: '', mandada: null, confirmada: null, lancada: null, contaId: null, tituloId: null,
      naContaLoja: null, naContaCentavos: null, naContaVence: null, pagaEm: null, pagaCentavos: null,
    };
    return daqui(montarObrigacao(o, o.linha, [...o.guias, solta]), '') as GuiaConferida;
  }

  /** De que obrigação é a guia. O id vem da tela, e tem de ser desta empresa. */
  private async dona(tenantId: string, guiaId: string): Promise<{ id: string; obrigacao: string }> {
    const [l] = UUID.test(guiaId)
      ? linhas(await this.db.execute(sql`
          select g.id::text as id, o.tipo, o.competencia, o.lugar from obrigacao_guia g join obrigacao o on o.id = g.obrigacao_id and o.tenant_id = g.tenant_id
           where g.id = ${guiaId}::uuid and g.tenant_id = ${tenantId}::uuid`))
      : [];
    if (!l) throw naoAchei(TEXTOS_DA_AGENDA.guiaNaoAchei, 'GUIA_NAO_ENCONTRADA');
    return { id: l.id, obrigacao: idDaObrigacao(l as Identidade) };
  }

  /**
   * "Lançar com o PIN": a guia vira conta a pagar. A que não bate com a agenda só vai com o contador tendo confirmado, e a que nunca poderia
   * valer (de outra empresa, de outro mês, repetida) não vai de jeito nenhum. Segurada na conferência de quem recebe, é de lá que se libera.
   */
  async lancar(user: AuthUser, unidade: string | null, guiaId: string, corpo: unknown): Promise<GuiaLancada> {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(LancarGuiaDto, corpo);
    return this.porNasContas(user, unidade, guiaId, d, (id, o) => this.pin.conferir(user, `guia:${id}`, d.pin, ['presidente'], o.lojaId));
  }

  /** O mesmo, pela página do PIN do Mister: quem confere o PIN é ela, com o teto de tentativas dela. */
  async lancarComOPinConferido(user: AuthUser, unidade: string | null, guiaId: string, d: { versao: string }): Promise<GuiaLancada> {
    exigirAgenda();
    exigirPresidente(user);
    return this.porNasContas(user, unidade, guiaId, d, null);
  }

  private async porNasContas(
    user: AuthUser, unidade: string | null, guiaId: string, d: { versao: string; contadorConfirmou?: boolean }, conferirOPin: ((id: string, o: Obrigacao) => Promise<unknown>) | null,
  ): Promise<GuiaLancada> {
    const quem = quemFaz(user);
    const { id, obrigacao } = await this.dona(quem.tenantId, guiaId);
    let lugar: Lugar | null = null;
    let r: { feito: GuiaNaConta } | null;
    try {
      r = await this.gravacao.fazer<GuiaNaConta>(user, unidade, obrigacao, {
        jaEsta: (o) => ['lancada', 'paga'].includes(daqui(o, id)?.agora ?? ''),
        pode: (o) => {
          const g = daqui(o, id);
          if (g?.agora === 'segurada_nas_contas') throw conflito('Esta guia está segurada em Contas a pagar. É de lá que se libera ou se descarta.', 'CONTA_SEGURADA', { contaId: g.contaId });
          if (!g || g.versao !== d.versao) throw conflito(TEXTOS_DA_AGENDA.guiaMudou, 'GUIA_MUDOU');
          const acoes = acoesDaGuia(g);
          if (!acoes.includes('lancar') && !(d.contadorConfirmou && acoes.includes('lancar_com_o_contador')))
            throw conflito(g.resultado.texto, 'GUIA_SEGURADA', { confere: g.resultado.situacao, motivos: g.resultado.motivos.map((m) => m.motivo) });
        },
        antes: async (o) => {
          await conferirOPin?.(id, o);
          lugar = await this.contas.lugarDaLoja(quem.tenantId, o.lojaDaConta);
        },
        gravar: async (tx, o, depois) => {
          const g = daqui(o, id) as GuiaConferida;
          const contadorConfirmou = g.resultado.situacao !== 'confere';
          const conta = await this.contas.porAGuia(tx, depois, quem, paraAsContas(o, g), lugar);
          const lancou = conta.situacao === 'lancada';
          const campos: SQL[] = [
            sql`conta_id = ${conta.contaId}::uuid`, sql`titulo_id = ${lancou ? conta.tituloId : null}::uuid`, sql`situacao = ${lancou ? 'lancada' : 'aberta'}`, sql`updated_at = clock_timestamp()`,
          ];
          if (lancou) campos.push(sql`lancada_em = clock_timestamp()`, sql`lancada_por = ${quem.colaboradorId}::uuid`, sql`lancada_por_nome = ${nomeDeQuem(quem)}`);
          if (contadorConfirmou) campos.push(sql`confirmada_em = clock_timestamp()`, sql`confirmada_por = ${quem.colaboradorId}::uuid`, sql`confirmada_por_nome = ${nomeDeQuem(quem)}`);
          await tx.execute(sql`update obrigacao_guia set ${sql.join(campos, sql`, `)} where id = ${id}::uuid and tenant_id = ${quem.tenantId}::uuid`);
          const acao: AcaoDaAgenda = lancou ? 'guia_lancada' : 'guia_na_conferencia';
          await anotarNaAgenda(tx, quem, acao, { obrigacaoId: o.linha.id, guiaId: id, detalhe: { contadorConfirmou, ...(lancou && conta.jaEstava ? { jaEstava: true } : {}) } });
          await tocar(tx, quem.tenantId, o.linha.id);
          depois(() => this.gravacao.auditar(quem, acao, { obrigacao: o, detalhe: { guia: id, contadorConfirmou } }));
          return conta;
        },
      });
    } catch (e) {
      if (repetiuChave(e, 'uq_obrigacao_guia_titulo')) throw conflito('Esta conta a pagar já é de outra guia da agenda.', 'CONTA_DE_OUTRA_GUIA');
      throw e;
    }
    // A conta segurada e a ligação com a guia ficam gravadas: a recusa sai depois de confirmar.
    if (r?.feito.situacao === 'segurada')
      throw conflito('Antes de lançar, conferi de novo quem recebe, e alguma coisa não bate. A guia ficou segurada em Contas a pagar, e é de lá que se libera.', 'CONTA_SEGURADA', {
        contaId: r.feito.contaId, motivos: r.feito.motivos,
      });
    const saida = await this.gravacao.saida(user, unidade, obrigacao, r === null);
    if (r) return { ...saida, conta: { id: r.feito.contaId ?? r.feito.tituloId, jaEstava: r.feito.jaEstava } };
    return { ...saida, conta: { id: saida.obrigacao?.guia?.guias.find((g) => g.id === id)?.contaId ?? null, jaEstava: true } };
  }

  /** "Descartar": sem PIN, porque nada foi lançado. Mandada de novo, ela reabre. */
  async descartar(user: AuthUser, unidade: string | null, guiaId: string, corpo: unknown): Promise<SaidaDaAgenda> {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(VersaoDto, corpo);
    const quem = quemFaz(user);
    const { id, obrigacao } = await this.dona(quem.tenantId, guiaId);
    return this.gravacao.mexer(user, unidade, obrigacao, {
      jaEsta: (o) => !daqui(o, id),
      pode: (o) => {
        const g = daqui(o, id) as GuiaConferida;
        if (!acoesDaGuia(g).includes('descartar')) throw conflito('Esta guia está em Contas a pagar. É lá que se libera, se desfaz ou se descarta.', 'NAS_CONTAS', { contaId: g.contaId ?? g.tituloId });
        if (g.versao !== d.versao) throw conflito(TEXTOS_DA_AGENDA.guiaMudou, 'GUIA_MUDOU');
      },
      gravar: async (tx, o, depois) => {
        const motivo = daqui(o, id)?.resultado.motivos[0]?.motivo ?? 'a_pedido';
        await tx.execute(sql`
          update obrigacao_guia set situacao = 'descartada', saiu_por = ${quem.colaboradorId}::uuid, saiu_por_nome = ${nomeDeQuem(quem)}, saiu_em = clock_timestamp(),
                 saiu_motivo = ${motivo}, updated_at = clock_timestamp()
           where id = ${id}::uuid and tenant_id = ${quem.tenantId}::uuid`);
        await anotarNaAgenda(tx, quem, 'guia_descartada', { obrigacaoId: o.linha.id, guiaId: id });
        await tocar(tx, quem.tenantId, o.linha.id);
        depois(() => this.gravacao.auditar(quem, 'guia_descartada', { obrigacao: o, detalhe: { guia: id, motivo } }));
      },
    });
  }
}
