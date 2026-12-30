import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { hojeISO } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import type { SaudePeloMisterService } from '../saude-trabalho/saude-pelo-mister.service';
import { ACOES } from './mister-acoes';
import { podeFazer } from './mister-acoes-perfil';
import { alvoDePassar, preparada, TEXTOS_DA_SAUDE_NO_MISTER, veASaude } from './mister-acoes-saude';
import { fraseDaVolta } from './mister-avisos-fiscal';
import { quandoVoltarNosPrazos } from './mister-avisos-prazos';
import { ehAvisoDaSaude, lerBotaoDaSaude, ondeDaSaude, PREFIXO_DA_SAUDE, rotaDaSaude, saiuDaSaude, saudePodeIrA, type AcaoDoBotaoDaSaude } from './mister-avisos-saude';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, mensagemDe, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';
import { MisterSaudeClinicaService } from './mister-saude-clinica.service';
import { noEndereco, perguntarNaSaude, servicoDaSaude } from './mister-saude.service';
import type { Resposta } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DOS AVISOS DA SAÚDE E SEGURANÇA (fase SS4; os avisos em `mister-avisos-saude.ts`). Valem também em Mister › Para você.
//
//  • A pessoa é conferida AGORA: o perfil, a loja, e se o aviso ainda está aberto e fala da mesma coisa.
//  • "Pedir o horário" mostra a mensagem à clínica, que só vai com a frase digitada; "Passar a tarefa" vira a pergunta com os botões dela. No primeiro toque,
//    nada muda.
//  • O acidente se manda na tela, com o PIN: o botão é só o caminho até ele.

export const TEXTOS_DOS_TOQUES_DA_SAUDE = {
  naoESeu: 'Este aviso não é mais para você: o seu perfil não abre essa parte do Regem.',
  aqui: (onde: string): string => `Está em ${onde}.`,
  mandar: (onde: string): string => `Está em ${onde}. O texto ao contador leva dado de uma pessoa, e por isso sai de lá, com o seu PIN.`,
  oTexto: 'Confira e mande a quem fez o programa de riscos. Eu não mando por você:',
  semTarefas: 'O seu perfil não muda as tarefas. Peça a quem cuida delas, em Tarefas.',
  passando: 'Esta tarefa já está sendo passada. O resultado chega aqui.',
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
} as const;
const T = TEXTOS_DOS_TOQUES_DA_SAUDE;

interface Aviso {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  tipo: string;
  chave: string;
  situacao: string;
  dados: any;
}

@Injectable()
export class MisterSaudeToquesService implements OnModuleInit {
  private readonly logger = new Logger('MisterSaudeToques');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    private readonly clinica: MisterSaudeClinicaService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DA_SAUDE, (id, quem) => this.tocou(id, quem));
  }

  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDaSaude(botaoId);
    const a = b && quem.vinculos.length ? await this.oAviso(b.aviso, quem.vinculos.map((v) => v.tenantId)) : null;
    if (!b || !a || !ehAvisoDaSaude(a.tipo)) return false;
    try {
      const area = servicoDaSaude(this.moduleRef);
      if (!area) return await this.dizer(quem, { texto: TEXTOS_DA_SAUDE_NO_MISTER.indisponivel });
      const e = await this.ferramentas.escopoDaTela(a.tenantId, quem.vinculos.find((v) => v.tenantId === a.tenantId)!.colaboradorId);
      if (!e || !eDela(a, e)) return await this.dizer(quem, { texto: T.naoESeu });
      return await this.fazer(b.acao, area, a, e, quem);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return this.dizer(quem, { texto: mensagemDe(err) });
      this.logger.error(`o botão ${b.acao} da saúde e segurança não foi tratado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem, { texto: T.falhou });
    }
  }

  private async fazer(acao: AcaoDoBotaoDaSaude, area: SaudePeloMisterService, a: Aviso, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    if (acao === 'ver') {
      const onde = ondeDaSaude(a);
      const texto = a.tipo === 'saude_acidente' && !a.dados?.mandado ? T.mandar(onde) : T.aqui(onde);
      return this.dizer(quem, { texto, link: { titulo: 'Abrir no Regem', url: noEndereco(rotaDaSaude(a)) } });
    }
    if (a.situacao !== 'aberto') return this.dizer(quem, { texto: saiuDaSaude(a) });
    if (acao === 'depois') return this.amanha(a, e, quem);
    // O que a mensagem oferecia mudou: o horário já foi pedido, ou a tarefa já é de quem tem o treino.
    const loja = a.unidadeId;
    if (a.dados?.faz !== acao || !loja) return this.dizer(quem, { texto: saiuDaSaude(a) });
    // No WhatsApp, espera o PIN da sessão, quando a empresa o usa. A tela já é a pessoa dentro do Regem.
    if (quem.wamid && (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone))) return true;

    const daqui = { tenantId: e.tenantId, unidadeId: loja, colaboradorId: e.colaboradorId, tipo: 'resposta' as const };
    if (acao === 'pedir') {
      const recado = await this.clinica.pedirPeloAviso(e, loja, a.dados.quem ?? [], quem);
      return recado ? this.dizer(quem, recado) : true;
    }
    if (acao === 'texto') {
      const texto = await area.textoDoPrograma(aPessoa(e), loja);
      if (!texto) return this.dizer(quem, { texto: saiuDaSaude(a) });
      // Sozinho na mensagem seguinte, para copiar ou encaminhar inteiro.
      await this.dizer(quem, { texto: T.oTexto });
      return this.dizer(quem, { texto });
    }
    if (!podeFazer(e, ACOES.passar_tarefa_da_maquina)) return this.dizer(quem, { texto: T.semTarefas });
    const r = await area.passarPeloAviso(aPessoa(e), loja, a.dados.maquina);
    if ('frase' in r) return this.dizer(quem, { texto: r.frase }, daqui);
    const p = await perguntarNaSaude(this.propostas, e, 'passar_tarefa_da_maquina', preparada('passar_tarefa_da_maquina', r, alvoDePassar(r.ditado)));
    return p ? this.dizer(quem, p.resposta, { ...daqui, texto: p.memoria }) : this.dizer(quem, { texto: T.passando });
  }

  /** "Me lembra amanhã": este aviso fica calado para esta pessoa até lá; se continuar aberto, ele volta. */
  private async amanha(a: Aviso, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    if (!this.preferencia) return this.dizer(quem, { texto: T.falhou });
    const hoje = hojeISO();
    const v = quandoVoltarNosPrazos(hoje);
    const [l] = linhas(await this.db.execute(sql`select to_char(${instanteDe(`${v.dia}T${v.hhmm}:00`)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as em`));
    await this.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: new Date(l.em) });
    await this.preferencia.anotar(e, { sinal: 'adiou', onde: quem.wamid ? 'whatsapp' : 'tela', assunto: a.tipo, ref: a.id });
    return this.dizer(quem, { texto: fraseDaVolta(v, hoje) });
  }

  /** O servidor ainda sem a tabela do Mister: o botão é tratado como de outro. */
  private async oAviso(id: string, empresas: readonly string[]): Promise<Aviso | null> {
    try {
      const [a] = linhas(
        await this.db.execute(sql`
          select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao, dados from mister_aviso
           where id = ${id}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`),
      ) as Aviso[];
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
      this.logger.warn(`a resposta do botão da saúde e segurança não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}

/** A mesma régua da entrega, com o perfil e a loja de agora. */
const eDela = (a: Aviso, e: EscopoDoMister): boolean =>
  veASaude(e) && saudePodeIrA(a, { nivel: e.nivel, unidadeId: e.presa }) && (!a.unidadeId || e.lojas.some((l) => l.id === a.unidadeId));
