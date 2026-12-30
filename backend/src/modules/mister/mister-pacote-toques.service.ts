import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { hojeISO, horaNoFuso } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { deFora } from '../governo/governo.textos';
import { TEXTOS_DAS_ACOES } from './mister-acoes';
import { BOTOES_DO_PACOTE, DEFINICOES_DO_PACOTE, motivoDaRecusaDoPacote, perguntaDoPacote, TEXTOS_DO_PACOTE_NO_MISTER, type AcaoDoEnvio } from './mister-acoes-pacote';
import { fraseDaVolta } from './mister-avisos-fiscal';
import {
  acoesDoAviso, ehAvisoDoPacote, lerBotaoDoPacote, ondeDoPacote, pacotePodeIrA, PREFIXO_DO_PACOTE, quandoVoltarNoPacote, rotaDoPacote, SAIU_DO_PACOTE, type AcaoDoBotaoDoPacote,
} from './mister-avisos-pacote';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { gravarPedidoDoPacote, MisterPacoteService, servicoDoPacote } from './mister-pacote.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { botoesDaProposta } from './mister-procedimentos';
import { MisterPropostasService } from './mister-propostas.service';
import { noEndereco } from './mister-saude.service';
import type { Resposta } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DOS AVISOS DO PACOTE DO CONTADOR (fase P5; os avisos em `mister-avisos-pacote.ts`, os pedidos em `mister-acoes-pacote.ts`). Valem também em Mister › Para
// você.
//
//  • A pessoa é conferida AGORA: o perfil, a loja, e se o aviso continua aberto e ainda oferece aquilo.
//  • "Mandar com o PIN" vira o link do PIN; "Cobrar", a pergunta com o texto à vista. "Responder" pergunta o que escrever, e a resposta também se mostra antes.
//  • "Vou ligar" e "Eu falo direto": o aviso não volta mais para esta pessoa. A pergunta e o recibo continuam na tela.

export const TEXTOS_DO_TOQUE_DO_PACOTE = {
  naoESeu: 'Este aviso não é mais para você: o seu perfil não abre essa parte do Regem.',
  ver: (onde: string): string => `Está em ${onde}.`,
  ligar: 'Certo, a ligação é sua. Deste recibo eu não falo mais. Se ele chegar, aparece na tela do pacote.',
  direto: 'Certo, você fala direto. A pergunta continua na tela do pacote, se quiser responder por lá.',
  oQueResponder: (quem: string): string => `O que eu respondo a ${quem}? Escreva aqui, e eu mostro como fica antes de mandar.`,
  semPin: 'Para isto, falta o seu PIN de aprovação. Crie em Mister › Pessoas e toque de novo.',
  andando: 'Este pedido já está sendo feito. O resultado chega aqui.',
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
} as const;
const T = TEXTOS_DO_TOQUE_DO_PACOTE;

/** Não mostram nem mudam o pacote: não esperam o PIN da sessão. */
const NAO_ESPERAM_O_PIN: readonly AcaoDoBotaoDoPacote[] = ['ver', 'depois', 'ligar', 'direto'];
const PEDE: Partial<Record<AcaoDoBotaoDoPacote, AcaoDoEnvio>> = { mandar: 'pacote_mandar', corrigir: 'pacote_corrigir', cobrar: 'pacote_cobrar' };

interface Aviso {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  tipo: string;
  situacao: string;
  dados: any;
}

@Injectable()
export class MisterPacoteToquesService implements OnModuleInit {
  private readonly logger = new Logger('MisterPacoteToques');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    private readonly pacote: MisterPacoteService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DO_PACOTE, (id, quem) => this.tocou(id, quem));
  }

  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDoPacote(botaoId);
    const a = b && quem.vinculos.length ? await this.oAviso(b.aviso, quem.vinculos.map((v) => v.tenantId)) : null;
    if (!b || !a || !ehAvisoDoPacote(a.tipo)) return false;
    try {
      if (!servicoDoPacote(this.moduleRef)) return await this.dizer(quem, { texto: TEXTOS_DO_PACOTE_NO_MISTER.indisponivel });
      const e = await this.ferramentas.escopoDaTela(a.tenantId, quem.vinculos.find((v) => v.tenantId === a.tenantId)!.colaboradorId);
      if (!e || !eDela(a, e)) return await this.dizer(quem, { texto: T.naoESeu });
      return await this.fazer(b.acao, a, e, quem);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) {
        const r = err.getResponse() as any;
        return this.dizer(quem, { texto: `Não deu: ${motivoDaRecusaDoPacote(typeof r === 'string' ? { message: r } : r)}` });
      }
      this.logger.error(`o botão ${b.acao} do pacote do contador não foi tratado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem, { texto: T.falhou });
    }
  }

  private async fazer(acao: AcaoDoBotaoDoPacote, a: Aviso, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    const d = a.dados ?? {};
    if (acao === 'ver') return this.dizer(quem, { texto: T.ver(ondeDoPacote(d)), link: { titulo: 'Abrir no Regem', url: noEndereco(rotaDoPacote(d)) } });
    // O aviso fechou, ou o que ele oferecia mudou desde a mensagem.
    if (a.situacao !== 'aberto' || !acoesDoAviso(d).includes(acao)) return this.dizer(quem, { texto: SAIU_DO_PACOTE });
    if (acao === 'depois') return this.amanha(a, e, quem);
    if (acao === 'ligar' || acao === 'direto') return this.eComAPessoa(acao, a, e, quem);
    // No WhatsApp, espera o PIN da sessão, quando a empresa o usa. A tela já é a pessoa dentro do Regem.
    if (quem.wamid && !NAO_ESPERAM_O_PIN.includes(acao) && (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone))) return true;

    const guardar = { tenantId: e.tenantId, unidadeId: null, colaboradorId: e.colaboradorId, tipo: 'resposta' as const };
    if (acao === 'responder') return this.dizer(quem, { texto: T.oQueResponder(await this.deQuem(e.tenantId, d.pessoa)) }, guardar);
    if (acao === 'avisar') {
      const texto = await servicoDoPacote(this.moduleRef)!.fazer(aPessoa(e), 'avisar', { mes: d.mes }, uuidDeChave('mister:toque', a.id, 'avisar'));
      return this.dizer(quem, { texto }, guardar);
    }
    return this.pedir(PEDE[acao]!, a, e, quem, guardar);
  }

  /** O link do PIN, ou a pergunta com os botões. Nada sai antes da resposta. */
  private async pedir(acao: AcaoDoEnvio, a: Aviso, e: EscopoDoMister, quem: QuemTocou, guardar: NonNullable<Parameters<MisterNumeroService['enviar']>[2]>): Promise<true> {
    const p = await this.pacote.doEnvio(e, acao, { mes: a.dados.mes, pessoa: a.dados.pessoa });
    if ('erro' in p) {
      const semPin = p.motivo?.motivo === 'falta_dado';
      return this.dizer(quem, semPin ? { texto: T.semPin } : { texto: p.erro, ...(p.rota ? { link: { titulo: 'Abrir no Regem', url: noEndereco(p.rota) } } : {}) });
    }
    const g = await gravarPedidoDoPacote(this.propostas, e, acao, p);
    if (!g) return this.dizer(quem, { texto: T.andando });
    const { nivel, prazoMin } = DEFINICOES_DO_PACOTE[acao];
    if (nivel === 'pin') {
      await this.propostas.enviarLink(g.id, e.colaboradorId, quem.telefone, TEXTOS_DAS_ACOES.linkDaAcao(p.resumo, horaNoFuso(new Date(g.venceEm))));
      return true;
    }
    return this.dizer(quem, { texto: perguntaDoPacote(acao, p.resumo, prazoMin), botoes: botoesDaProposta(g.id, BOTOES_DO_PACOTE[acao]) }, guardar);
  }

  private async eComAPessoa(acao: 'ligar' | 'direto', a: Aviso, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    if (!this.preferencia) return this.dizer(quem, { texto: T.falhou });
    await this.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: null });
    return this.dizer(quem, { texto: T[acao] });
  }

  /** "Me lembra amanhã": este aviso fica calado para esta pessoa até lá; se continuar aberto, ele volta. */
  private async amanha(a: Aviso, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    if (!this.preferencia) return this.dizer(quem, { texto: T.falhou });
    const hoje = hojeISO();
    const v = quandoVoltarNoPacote(hoje);
    const [l] = linhas(await this.db.execute(sql`select to_char(${instanteDe(`${v.dia}T${v.hhmm}:00`)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as em`));
    await this.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: new Date(l.em) });
    await this.preferencia.anotar(e, { sinal: 'adiou', onde: quem.wamid ? 'whatsapp' : 'tela', assunto: a.tipo, ref: a.id });
    return this.dizer(quem, { texto: fraseDaVolta(v, hoje) });
  }

  private async deQuem(tenantId: string, pessoa: string): Promise<string> {
    const [p] = linhas(await this.db.execute(sql`select nome from pacote_pessoa where id = ${pessoa}::uuid and tenant_id = ${tenantId}::uuid and removida_em is null`));
    return p ? deFora(p.nome, 60) : 'essa pessoa';
  }

  /** O servidor ainda sem a tabela do Mister: o botão é tratado como de outro. */
  private async oAviso(id: string, empresas: readonly string[]): Promise<Aviso | null> {
    try {
      const [a] = linhas(await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, situacao, dados from mister_aviso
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
      this.logger.warn(`a resposta do botão do pacote do contador não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}

/** A mesma régua da entrega, com o perfil e a loja de agora. */
const eDela = (a: Aviso, e: EscopoDoMister): boolean => pacotePodeIrA(a, { nivel: e.nivel, unidadeId: e.presa }) && (!a.unidadeId || e.lojas.some((l) => l.id === a.unidadeId));
