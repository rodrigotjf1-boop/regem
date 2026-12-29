import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { licencaDoPai, somarDias } from './contas-dos-prazos';
import { anotarLicenca } from './datas-da-pessoa.gravacao';
import type { CampoDeDia } from './dialogos-da-gaveta';
import { LicencaDoPaiDto } from './dto/prazos-pessoas.dto';
import { doMesmoToque, gravarEvento, pedidoUsado } from './eventos.gravacao';
import {
  anotar, conflito, exigirDisponivel, exigirQueGrave, idDaPessoa, naoAchei, naVezDaEmpresa, oQueVe, podeGravar, podeMexer, proibido, recusa, versaoDe, type Executor,
} from './prazos-pessoas.comum';
import type { PessoaLida } from './prazos-pessoas.leitura';
import { cartaoDaPessoa, lerODia, PrazosPessoasService, type CartaoDaPessoa, type GavetaDoPrazo } from './prazos-pessoas.service';
import { FONTES, type Fonte } from './regras-dos-prazos';
import { diaBr } from './textos';

// A LICENÇA DO PAI começa por uma data: a prevista, que a loja anota quando fica sabendo, ou o dia do nascimento, se já nasceu. Um campo só,
// e o próprio dia diz qual das duas é. A gerência anota a de quem é da loja dela. Com a data, o prazo entra na lista.

/** Quem nasceu antes disso já passou de qualquer licença. */
const ATRAS = 60;
/** Uma gestação inteira, com folga. */
const ADIANTE = 300;

export interface LicencaDeUmaPessoa extends CartaoDaPessoa {
  /** A data que vale agora. Nula: nenhuma, ou a licença já acabou. */
  dia: string | null;
  /** "Data prevista: 20/01/2027". */
  texto: string | null;
  versao: string;
}
export interface LicencasNaTela {
  hoje: string;
  campo: CampoDeDia;
  textos: string[];
  /** Só de quem a pessoa que pediu pode anotar. */
  pessoas: LicencaDeUmaPessoa[];
  fontes: Fonte[];
}
export interface LicencaAnotada {
  feito: true;
  repetido: boolean;
  /** A linha do prazo, para a tela abrir a gaveta. */
  linha: string;
  gaveta: GavetaDoPrazo | null;
}

@Injectable()
export class PrazosPessoasLicencaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly prazos: PrazosPessoasService,
  ) {}

  async ver(u: AuthUser, unidade: string | null, agora = new Date()): Promise<LicencasNaTela> {
    exigirDisponivel();
    const dia = await lerODia(this.db, await oQueVe(this.db, u, unidade), agora);
    return {
      hoje: dia.hoje, campo: campoDaLicenca(dia.hoje), fontes: [FONTES.licencaDoPai],
      textos: ['Só a data. Se ainda não nasceu, anote a prevista: o Regem lembra de cobrir os turnos.', 'Quando nascer, anote o dia certo, e as datas são refeitas.'],
      pessoas: dia.equipe.pessoas.filter((x) => !x.p.saiuEm && podeGravar(u) && podeMexer(u, { id: x.p.id, nivel: x.nivel })).map(naTela),
    };
  }

  async anotar(u: AuthUser, unidade: string | null, pessoa: string, corpo: unknown, agora = new Date()): Promise<LicencaAnotada> {
    exigirDisponivel();
    exigirQueGrave(u);
    const id = idDaPessoa(pessoa);
    const { dia, versao, pedido } = lerPelaPorta(LicencaDoPaiDto, corpo);
    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const e = await doMesmoToque(tx, u, pedido);
      if (e) {
        if (e.acao !== 'licenca' || !e.chave.startsWith(`pai:${id}:`) || e.dia !== dia) throw pedidoUsado();
        return true;
      }
      const x = await this.abrir(tx, u, unidade, id, agora);
      if (!podeMexer(u, { id, nivel: x.nivel })) throw proibido(`A licença de ${x.p.nome} é com o presidente.`, 'NIVEL');
      const agoraE = naTela(x);
      if (agoraE.versao !== versao) throw conflito('A licença desta pessoa mudou depois que você abriu. Nada foi gravado: confira de novo.', 'LICENCA_MUDOU', { pessoa: agoraE });
      const { hoje } = x.loja;
      const { min, max } = campoDaLicenca(hoje);
      if (dia && (dia < min || dia > max)) throw recusa(`Escolha um dia de ${diaBr(min)} a ${diaBr(max)}.`, 'DIA_FORA');
      if (!dia && !x.p.licenca) throw recusa('Não há licença anotada para tirar.', 'DIA_FALTA');
      const certa = dia !== null && dia <= hoje;
      await anotarLicenca(tx, u, id, dia ? { dia, certa, anotadaEm: hoje } : null);
      await gravarEvento(tx, u, { tipo: 'pai', chave: `pai:${id}:${dia ?? x.p.licenca!.dia}`, acao: 'licenca', campos: [certa ? 'certa' : 'prevista'], colaboradorId: id, dia, pedido });
      await anotar(this.auditoria, tx, u, 'licenca_do_pai', { quem: x.p.nome, dia, ...(dia ? { certa } : {}) }, { colaboradorId: id, unidadeId: x.loja.id });
      return false;
    });
    const linha = `pai_${id}`;
    return { feito: true, repetido, linha, gaveta: await this.prazos.gavetaOuNada(u, unidade, linha, agora) };
  }

  private async abrir(ex: Executor, u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<PessoaLida> {
    const dia = await lerODia(ex, await oQueVe(ex, u, unidade), agora, [id]);
    const x = dia.equipe.pessoas.find((y) => y.p.id === id && !y.p.saiuEm);
    if (!x) throw naoAchei('Esta pessoa já saiu ou não está na equipe de hoje.', 'PESSOA_NAO_ENCONTRADA');
    return x;
  }
}

export const campoDaLicenca = (hoje: string): CampoDeDia => ({ rotulo: 'O bebê chega ou nasceu em', min: somarDias(hoje, -ATRAS), max: somarDias(hoje, ADIANTE), valor: null });

function naTela(x: PessoaLida): LicencaDeUmaPessoa {
  const { licenca: l, id } = x.p;
  const vale = l !== null && x.loja.hoje <= licencaDoPai(l.dia).protegeAte;
  return {
    ...cartaoDaPessoa(x), dia: vale ? l.dia : null, texto: vale ? `${l.certa ? 'Nasceu em' : 'Data prevista:'} ${diaBr(l.dia)}` : null,
    versao: versaoDe(['licenca', id, l && [l.dia, l.certa]]),
  };
}
