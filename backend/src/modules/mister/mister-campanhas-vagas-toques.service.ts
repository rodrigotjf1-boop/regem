import { HttpException, Inject, Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { hojeISO } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { vagasEmOrdem } from '../../common/vagas-em-ordem';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { diaBr } from '../compras-prontas/quanto-pedir.textos';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { aFraseDaRecusa } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { TEXTOS_DE_CAMPANHA_E_VAGA, veAsVagas } from './mister-acoes-campanhas-vagas';
import { MisterAcoesService } from './mister-acoes.service';
import { ehAvisoDasCampanhas, TIPOS_DAS_CAMPANHAS } from './mister-avisos-campanhas';
import { fraseDaVolta } from './mister-avisos-fiscal';
import { ehAvisoDasVagas, TIPOS_DAS_VAGAS } from './mister-avisos-vagas';
import { aMensagem, TEXTOS_DA_CAMPANHA } from './mister-campanhas';
import { MisterCampanhasService } from './mister-campanhas.service';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';
import { noEndereco } from './mister-saude.service';
import {
  ehDeCampanhaOuDeVaga, lerToqueDeCampanhaOuVaga, linhaDeCampanhaEVaga, linkDoAnuncio, ondeEstaOAviso, PREFIXO_DE_CAMPANHA_E_VAGA, quandoVoltarNasCampanhasEVagas, saiuDosAvisosDeCampanhaEVaga,
  type ToqueDeCampanhaOuVaga, toquesDoAviso,
} from './mister-toques-campanhas-vagas';
import type { Resposta } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DOS AVISOS DAS CAMPANHAS E DAS VAGAS (CV5; o que cada aviso oferece está em `mister-toques-campanhas-vagas.ts`). Valem também em Mister › Para você.
//
//  • A pessoa é conferida AGORA: o perfil, a permissão da tela, a loja, e se o aviso continua aberto e ainda oferece aquilo.
//  • "Ver a mensagem" mostra a campanha com os números de agora. Quem manda é a frase digitada, e depois o PIN.
//  • "Convidar" passa pela mesma ação da conversa: mostra quem, a mensagem e os horários, e só o botão dela convida.

export const TEXTOS_DO_TOQUE_DE_CAMPANHA_E_VAGA = {
  naoESeu: 'Este aviso não é mais para você: o seu perfil não abre essa parte do Regem.',
  ver: (onde: string): string => `Está em ${onde}.`,
  noLiame: 'Quem muda a verba e a imagem, ou pausa o anúncio, é você, no Liame. Por aqui, nada mudou.',
  jaDecidida: 'Esta campanha não espera mais: já foi decidida, ou a hora passou.',
  agoraNao: (volta: string, doRegem: boolean): string => (doRegem ? `Certo, ela não sai. Não proponho essa de novo antes de ${diaBr(volta)}.` : 'Certo, ela não sai.'),
  naoDeu: (motivo: string): string => `Não deu: ${motivo}`,
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
} as const;
const T = TEXTOS_DO_TOQUE_DE_CAMPANHA_E_VAGA;

/** Mostram valor da empresa, ou mudam alguma coisa: no WhatsApp, esperam o PIN da sessão, quando a empresa o usa. */
const ESPERAM_O_PIN: readonly ToqueDeCampanhaOuVaga[] = ['mensagem', 'agora_nao', 'convidar'];
/** Depois disso, "convida" já não é resposta ao aviso. */
const AVISO_NA_CONVERSA_MS = 72 * 60 * 60_000;

interface Aviso {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  tipo: string;
  situacao: string;
  dados: any;
}

@Injectable()
export class MisterCampanhasVagasToquesService implements OnModuleInit {
  private readonly logger = new Logger('MisterCampanhasVagasToques');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    private readonly campanhas: MisterCampanhasService,
    @Optional() private readonly acoes?: MisterAcoesService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DE_CAMPANHA_E_VAGA, (id, quem) => this.tocou(id, quem));
    this.ferramentas.registrarAndamento((e) => this.emAndamento(e));
  }

  async tocou(botaoId: string, quem: QuemTocou, agora = new Date()): Promise<boolean> {
    const b = lerToqueDeCampanhaOuVaga(botaoId);
    const a = b && quem.vinculos.length ? await this.oAviso(b.aviso, quem.vinculos.map((v) => v.tenantId)) : null;
    if (!b || !a || !ehDeCampanhaOuDeVaga(a)) return false;
    try {
      if (!this.ligada(a.tipo)) return await this.dizer(quem, { texto: ehAvisoDasVagas(a.tipo) ? TEXTOS_DE_CAMPANHA_E_VAGA.vagasIndisponiveis : TEXTOS_DA_CAMPANHA.indisponivelAqui });
      const e = await this.ferramentas.escopoDaTela(a.tenantId, quem.vinculos.find((v) => v.tenantId === a.tenantId)!.colaboradorId);
      if (!e || !eDela(a, e)) return await this.dizer(quem, { texto: T.naoESeu });
      return await this.fazer(b.acao, a, e, quem, agora);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return this.dizer(quem, { texto: T.naoDeu(aFraseDaRecusa(err)) });
      this.logger.error(`o botão ${b.acao} de ${a.tipo} não foi tratado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem, { texto: T.falhou });
    }
  }

  private ligada = (tipo: string): boolean => (ehAvisoDasVagas(tipo) ? vagasEmOrdem() : !!this.campanhas.area());

  private async fazer(acao: ToqueDeCampanhaOuVaga, a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    const { rotulo, rota } = ondeEstaOAviso(a);
    const link = { titulo: 'Abrir no Regem', url: noEndereco(rota) };
    if (acao === 'ver') return this.dizer(quem, { texto: T.ver(rotulo), link });
    // O aviso fechou, ou o que ele oferecia mudou desde a mensagem.
    if (a.situacao !== 'aberto' || !toquesDoAviso(a).includes(acao)) return this.dizer(quem, { texto: saiuDosAvisosDeCampanhaEVaga(a), link });
    if (acao === 'depois') return this.amanha(a, e, quem);
    if (acao === 'liame') return this.dizer(quem, { texto: T.noLiame, link: { titulo: 'Abrir no Liame', url: linkDoAnuncio(a)! } });
    // A tela já é a pessoa dentro do Regem.
    if (quem.wamid && ESPERAM_O_PIN.includes(acao) && (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone))) return true;
    if (acao === 'convidar') return this.convidar(a, e, quem, link);
    return acao === 'mensagem' ? this.aMensagem(a, e, quem, agora, link) : this.agoraNao(a, e, quem, agora, link);
  }

  /** A campanha inteira, com o que digitar. Nada sai. */
  private async aMensagem(a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date, link: Resposta['link']): Promise<true> {
    const x = await this.campanhas.area()!.mostrar(aPessoa(e), null, String(a.dados.propostaId), agora.getTime());
    if (x.que === 'erro') return this.dizer(quem, { texto: String(x.dados.erro ?? T.falhou), link });
    const { texto, memoria } = aMensagem(x.mostrada);
    return this.dizer(quem, { texto }, { tenantId: e.tenantId, unidadeId: a.unidadeId, colaboradorId: e.colaboradorId, tipo: 'resposta', texto: memoria });
  }

  /** A mesma escolha da tela. O aviso fecha calado na volta seguinte: a proposta saiu da fila. */
  private async agoraNao(a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date, link: Resposta['link']): Promise<true> {
    const r = await this.campanhas.area()!.agoraNao(aPessoa(e), String(a.dados.propostaId), agora.getTime());
    return this.dizer(quem, r ? { texto: T.agoraNao(r.volta, r.doRegem) } : { texto: T.jaDecidida, link });
  }

  /** Quem falta chamar nesta vaga, com a mensagem de sempre: a proposta da conversa, com os botões dela. */
  private async convidar(a: Aviso, e: EscopoDoMister, quem: QuemTocou, link: Resposta['link']): Promise<true> {
    const loja = { atual: a.unidadeId, nome: e.lojas.find((l) => l.id === a.unidadeId)?.nome ?? '' };
    const r = await this.acoes?.propor(e, { acao: 'convidar_para_entrevista', daVaga: { qualVaga: String(a.dados.vagaId), quemConvidar: [], mensagemDoConvite: '', textoDaVaga: '' } }, loja);
    if (!r?.ok || !r.mensagens?.length) return this.dizer(quem, { texto: String((r?.dados as any)?.erro ?? T.falhou), link });
    for (const m of r.mensagens) await this.dizer(quem, { texto: m.texto, ...(m.botoes?.length ? { botoes: m.botoes } : {}) }, { tenantId: e.tenantId, unidadeId: a.unidadeId, colaboradorId: e.colaboradorId, tipo: 'resposta', texto: m.memoria ?? m.texto });
    return true;
  }

  /** "Me lembra amanhã": este aviso fica calado para esta pessoa até lá; se continuar aberto, ele volta. */
  private async amanha(a: Aviso, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    if (!this.preferencia) return this.dizer(quem, { texto: T.falhou });
    const hoje = hojeISO();
    const v = quandoVoltarNasCampanhasEVagas(hoje);
    const [l] = linhas(await this.db.execute(sql`select to_char(${instanteDe(`${v.dia}T${v.hhmm}:00`)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as em`));
    await this.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: new Date(l.em) });
    await this.preferencia.anotar(e, { sinal: 'adiou', onde: quem.wamid ? 'whatsapp' : 'tela', assunto: a.tipo, ref: a.id });
    return this.dizer(quem, { texto: fraseDaVolta(v, hoje) });
  }

  /** Os avisos daqui que esta pessoa recebeu há pouco e continuam abertos: é por eles que "convida" e "manda essa" têm de quê. */
  async emAndamento(e: EscopoDoMister): Promise<string[]> {
    if (e.pinPendente) return [];
    const tipos: string[] = [...(e.nivel === 'presidente' && this.ligada('campanhas_teto') ? TIPOS_DAS_CAMPANHAS : []), ...(vagasEmOrdem() && veAsVagas(e) ? TIPOS_DAS_VAGAS : [])];
    if (!tipos.length) return [];
    try {
      const desde = new Date(Date.now() - AVISO_NA_CONVERSA_MS).toISOString();
      const avisos = linhas(
        await this.db.execute(sql`
          select a.tipo, a.titulo, a.unidade_id::text as "unidadeId", a.dados from mister_aviso a
           where a.tenant_id = ${e.tenantId}::uuid and a.situacao = 'aberto' and a.tipo in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)})
             and exists (
               select 1 from jsonb_array_elements(a.entregas) x
                where (x ->> 'ok')::boolean and (x ->> 'em')::timestamptz > ${desde}::timestamptz
                  and (x ->> 'colaboradorId' = ${e.colaboradorId}
                       or x ->> 'final' = (select right(g.telefone, 4) from mister_vinculo g
                                            where g.tenant_id = a.tenant_id and g.colaborador_id = ${e.colaboradorId}::uuid and g.ligado_em is not null limit 1)))
           order by a.aberto_em desc, a.id desc limit 5`),
      ) as unknown as (Pick<Aviso, 'tipo' | 'unidadeId' | 'dados'> & { titulo: string })[];
      return avisos.filter((a) => eDela(a, e)).map(linhaDeCampanhaEVaga);
    } catch (err) {
      if (!semTabela(err)) this.logger.warn(`não deu para ver o que a pessoa recebeu das campanhas e das vagas (${codigoDoErro(err)})`);
      return [];
    }
  }

  /** O servidor ainda sem a tabela do Mister: o botão é tratado como de outro. */
  private async oAviso(id: string, empresas: readonly string[]): Promise<Aviso | null> {
    try {
      const [a] = linhas(await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, situacao, coalesce(dados, '{}'::jsonb) as dados from mister_aviso
         where id = ${id}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`)) as Aviso[];
      return a ?? null;
    } catch (err) {
      if (semTabela(err)) return null;
      throw err;
    }
  }

  private async dizer(quem: QuemTocou, resposta: Resposta, guardar?: Parameters<MisterNumeroService['enviar']>[2]): Promise<true> {
    try {
      await this.numero.enviar(quem.telefone, resposta, guardar);
    } catch (err) {
      this.logger.warn(`a resposta do botão das campanhas e das vagas não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}

/** A mesma régua da entrega, com o perfil, a permissão e a loja de agora. */
const eDela = (a: Pick<Aviso, 'tipo' | 'unidadeId'>, e: EscopoDoMister): boolean =>
  (ehAvisoDasCampanhas(a.tipo) ? e.nivel === 'presidente' : veAsVagas(e)) && (!a.unidadeId || e.lojas.some((l) => l.id === a.unidadeId));
