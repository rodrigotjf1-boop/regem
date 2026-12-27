import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { emailParaEnvio, telefoneParaWhatsapp } from '../compras/pedido-texto';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { cadastroDaEmpresa } from './cadastro-da-empresa';
import type { Caixa, QuemOlha } from './caixas.regras';
import { modoTravado, type Folgas, type Modo, type TipoDeCertidao } from './certidoes.regras';
import { LETRAS_DO_NOME, nomeServe } from './diario.regras';
import { AjustesDto } from './dto/governo.dto';
import {
  anotar, auditar, conflito, contadorNaTela, empresaEContador, exigirDisponivel, exigirPresidente, instante, lerAdvogado, linhas, mudou,
  naVezDaEmpresa, quemFaz, recusa, type Advogado, type Executor,
} from './governo.comum';
import { daPessoa } from './governo.textos';
import { GovernoPinService } from './governo-pin.service';

export interface Ajustes {
  folgaLonga: number;
  folgaCurta: number;
  modoFgts: Modo;
  modoEstado: Modo;
  modoCidade: Modo;
  quemReceita: QuemOlha;
  quemSimples: QuemOlha;
  quemJustica: QuemOlha;
  quemTrabalho: QuemOlha;
  domicilio: 'tem' | 'nao_tem' | 'nao_sei';
  respostaDoContador: boolean;
  diarioLigado: boolean;
  /** Os nomes que se procuram no Diário, como o presidente confirmou. Nulo = não procurar aquele. */
  razaoSocial: string | null;
  fantasia: string | null;
  outroNome: string | null;
  bcMeses: number;
  /** Desde quando ele disse que o BC Protege+ está ligado. */
  bcProtegeEm: string | null;
}
export type AjustesLidos = { valores: Ajustes; versao: number; nomesConfirmadosEm: string | null };

/** Sem a linha da empresa, valem os de fábrica: os mesmos `default` da mig 621. */
export const DE_FABRICA: Readonly<Ajustes> = {
  folgaLonga: 30, folgaCurta: 5, modoFgts: 'pedir', modoEstado: 'pedir', modoCidade: 'sempre',
  quemReceita: 'presidente', quemSimples: 'contador', quemJustica: 'presidente', quemTrabalho: 'presidente',
  domicilio: 'nao_sei', respostaDoContador: true, diarioLigado: true, razaoSocial: null, fantasia: null, outroNome: null,
  bcMeses: 3, bcProtegeEm: null,
};

const COLUNAS: Readonly<Record<keyof Ajustes, string>> = {
  folgaLonga: 'folga_longa', folgaCurta: 'folga_curta', modoFgts: 'modo_fgts', modoEstado: 'modo_estado', modoCidade: 'modo_cidade',
  quemReceita: 'quem_receita', quemSimples: 'quem_simples', quemJustica: 'quem_justica', quemTrabalho: 'quem_trabalho',
  domicilio: 'domicilio', respostaDoContador: 'resposta_do_contador', diarioLigado: 'diario_ligado', razaoSocial: 'nome_razao_social',
  fantasia: 'nome_fantasia', outroNome: 'nome_outro', bcMeses: 'bc_meses', bcProtegeEm: 'bc_protege_em',
};
const CHAVES = Object.keys(COLUNAS) as (keyof Ajustes)[];
const LEITURA = sql.raw(CHAVES.map((k) => `${COLUNAS[k]}${k === 'bcProtegeEm' ? '::text' : ''} as "${k}"`).join(', '));

/** O que vale agora para a empresa. As certidões, as caixas e a leitura do Diário leem por aqui também. */
export async function lerAjustes(ex: Executor, tenantId: string): Promise<AjustesLidos> {
  const [l] = linhas(await ex.execute(sql`
    select versao, nomes_confirmados_em as "nomesConfirmadosEm", ${LEITURA} from governo_ajuste where tenant_id = ${tenantId}::uuid`));
  if (!l) return { valores: { ...DE_FABRICA }, versao: 0, nomesConfirmadosEm: null };
  return {
    valores: Object.fromEntries(CHAVES.map((k) => [k, l[k] ?? null])) as unknown as Ajustes,
    versao: Number(l.versao),
    nomesConfirmadosEm: instante(l.nomesConfirmadosEm),
  };
}

export const folgasDe = (a: Ajustes): Folgas => ({ longa: a.folgaLonga, curta: a.folgaCurta });

/** O modo de um tipo de certidão, quando a pessoa não escolheu um para ela. */
export function modoDosAjustes(a: Ajustes, tipo: TipoDeCertidao): Modo {
  if (modoTravado(tipo)) return 'sempre';
  return tipo === 'fgts' ? a.modoFgts : tipo === 'estado' ? a.modoEstado : a.modoCidade;
}

/** Quem olha cada caixa. O relatório do Banco Central é sempre do presidente: só ele entra com o gov.br da empresa. */
export function quemOlhaDe(a: Ajustes, caixa: Caixa): QuemOlha {
  const de: Record<Caixa, QuemOlha> = {
    receita: a.quemReceita, simples: a.quemSimples, justica: a.quemJustica, trabalho: a.quemTrabalho, banco_central: 'presidente',
  };
  return de[caixa];
}

const NOMES = ['razaoSocial', 'fantasia', 'outroNome'] as const;
const CONTATO = ['whatsapp', 'email'] as const;
const NINGUEM: Advogado = { escritorio: null, whatsapp: null, email: null };

/** O pedido, já conferido campo a campo. `ligarBcProtege` vira o dia só na hora de gravar: ligado de novo, o primeiro dia fica. */
type Pedido = { versao: number; pin: string | undefined; ajustes: Partial<Ajustes>; ligarBcProtege: boolean | undefined; advogado: Partial<Advogado> };
type Mudancas = { ajustes: Partial<Ajustes>; advogado: Partial<Advogado>; contato: boolean };

/** OS AJUSTES (CG-1, CG-4, CG-6, CG-9 a CG-11, CG-16) e o contato do advogado. Só o presidente. */
@Injectable()
export class GovernoAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly pins: GovernoPinService,
  ) {}

  async ler(u: AuthUser) {
    exigirDisponivel();
    exigirPresidente(u);
    return this.naTela(this.db, u.tenantId);
  }

  /**
   * Só o que veio muda (V16). Igual ao que já valia, nada é gravado e o PIN não é gasto. Todas as recusas antes da primeira gravação
   * (V86), o PIN por último.
   */
  async salvar(u: AuthUser, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const pedido = this.lerPedido(lerPelaPorta(AjustesDto, corpo));
    const { versao } = pedido;

    const antes = await this.oQueMuda(this.db, u.tenantId, pedido, agora);
    if (!antes.muda) return this.naTela(this.db, u.tenantId);
    if (antes.lidos.versao !== versao) throw mudou(await this.naTela(this.db, u.tenantId));
    await this.conferirNomesDoCadastro(u.tenantId, antes.mudancas.ajustes);
    if (antes.mudancas.contato) {
      if (pedido.pin === undefined) throw recusa('Para mudar o contato do advogado, digite o seu PIN de aprovação.', 'FALTA_PIN');
      await this.pins.conferir(u, 'advogado', pedido.pin);
    }

    const gravadas = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const { lidos, advogado, mudancas, muda } = await this.oQueMuda(tx, u.tenantId, pedido, agora);
      if (!muda) return null;
      if (lidos.versao !== versao) throw mudou(await this.naTela(tx, u.tenantId));
      await this.gravar(tx, u, lidos.valores, advogado, mudancas);
      return mudancas;
    });
    if (gravadas) {
      if (Object.keys(gravadas.ajustes).length) await auditar(this.auditoria, u, 'ajustes', null, { campos: Object.keys(gravadas.ajustes) });
      if (Object.keys(gravadas.advogado).length) await auditar(this.auditoria, u, 'advogado', null, { campos: Object.keys(gravadas.advogado) });
    }
    return this.naTela(this.db, u.tenantId);
  }

  private lerPedido(d: AjustesDto): Pedido {
    const { versao, pin, bcProtege, escritorio, whatsapp, email, ...resto } = d;
    const ajustes = Object.fromEntries(Object.entries(resto).filter(([, v]) => v !== undefined)) as Partial<Ajustes>;
    for (const n of NOMES) {
      const escrito = ajustes[n];
      if (escrito === undefined || escrito === null) continue;
      const nome = daPessoa(escrito, 150);
      if (nome && !nomeServe(nome))
        throw recusa(`"${nome}" é curto demais para procurar: são ao menos ${LETRAS_DO_NOME} letras, sem contar o "Ltda.".`, 'NOME_CURTO', { campo: n });
      ajustes[n] = nome || null;
    }

    const advogado: Partial<Advogado> = {};
    if (escritorio !== undefined) advogado.escritorio = escritorio === null ? null : daPessoa(escritorio, 80) || null;
    if (whatsapp !== undefined) {
      advogado.whatsapp = whatsapp ? telefoneParaWhatsapp(whatsapp) : null;
      if (whatsapp && !advogado.whatsapp) throw recusa('Este WhatsApp não parece certo. Escreva com o DDD.', 'WHATSAPP_INVALIDO');
    }
    if (email !== undefined) {
      advogado.email = email ? emailParaEnvio(email) : null;
      if (email && !advogado.email) throw recusa('Este e-mail não parece certo. Confira.', 'EMAIL_INVALIDO');
    }
    if (!Object.keys(ajustes).length && !Object.keys(advogado).length && bcProtege === undefined) throw recusa('Diga ao menos um ajuste.', 'CORPO_INVALIDO');
    return { versao, pin, ajustes, ligarBcProtege: bcProtege, advogado };
  }

  /** O pedido contra o que vale agora: só o que é diferente. */
  private async oQueMuda(ex: Executor, tenantId: string, p: Pedido, agora: Date) {
    const lidos = await lerAjustes(ex, tenantId);
    const advogado = (await lerAdvogado(ex, tenantId)) ?? NINGUEM;
    const quer: Partial<Ajustes> = { ...p.ajustes };
    if (p.ligarBcProtege !== undefined) quer.bcProtegeEm = p.ligarBcProtege ? (lidos.valores.bcProtegeEm ?? dataNoFuso(agora)) : null;
    const ajustes = diferentes(quer, lidos.valores);
    const doAdvogado = diferentes(p.advogado, advogado);
    const mudancas: Mudancas = { ajustes, advogado: doAdvogado, contato: CONTATO.some((c) => c in doAdvogado) };
    return { lidos, advogado, mudancas, muda: Object.keys(ajustes).length + Object.keys(doAdvogado).length > 0 };
  }

  /** A razão social e o nome fantasia que ele confirma são os do cadastro DE AGORA: se mudaram com a tela aberta, ele vê os novos. */
  private async conferirNomesDoCadastro(tenantId: string, mudam: Partial<Ajustes>): Promise<void> {
    if (!mudam.razaoSocial && !mudam.fantasia) return;
    const { razaoSocial, fantasia } = await cadastroDaEmpresa(this.db, tenantId);
    if ((mudam.razaoSocial && mudam.razaoSocial !== razaoSocial) || (mudam.fantasia && mudam.fantasia !== fantasia))
      throw conflito('O nome no cadastro fiscal mudou. Confira o de agora e confirme de novo.', 'NOME_MUDOU', { nomes: { razaoSocial, fantasia } });
  }

  private async gravar(tx: Executor, u: AuthUser, antes: Ajustes, advogado: Advogado, m: Mudancas): Promise<void> {
    const quem = quemFaz(u);
    const mudam = Object.entries(m.ajustes) as [keyof Ajustes, unknown][];
    const cada = (f: (coluna: string, valor: unknown) => SQL) => sql.join(mudam.map(([k, v]) => sql`, ${f(COLUNAS[k], v)}`), sql``);
    // A versão é uma só para os ajustes e o advogado: a tela mostra os dois juntos.
    await tx.execute(sql`
      insert into governo_ajuste as a (tenant_id, versao, por_id, por_nome${cada((c) => sql.raw(c))})
      values (${u.tenantId}::uuid, 1, ${quem.id}::uuid, ${quem.nome}${cada((_c, v) => sql`${v}`)})
      on conflict (tenant_id) do update
         set versao = a.versao + 1, por_id = excluded.por_id, por_nome = excluded.por_nome,
             atualizado_em = clock_timestamp()${cada((c) => sql.raw(`${c} = excluded.${c}`))}`);
    if (mudam.length) {
      const de = Object.fromEntries(mudam.map(([k]) => [k, antes[k]]));
      await anotar(tx, u, 'ajuste', u.tenantId, 'mudou', { de, para: m.ajustes });
    }

    if (NOMES.some((n) => m.ajustes[n]))
      await tx.execute(sql`update governo_ajuste set nomes_confirmados_em = clock_timestamp() where tenant_id = ${u.tenantId}::uuid`);
    // Nome novo, ou o Diário ligado de novo: a próxima leitura sai já, sem esperar a de amanhã cedo.
    if (NOMES.some((n) => m.ajustes[n]) || m.ajustes.diarioLigado)
      await tx.execute(sql`
        insert into diario_leitura as l (tenant_id) values (${u.tenantId}::uuid)
        on conflict (tenant_id) do update set proxima_em = least(l.proxima_em, clock_timestamp())`);

    const doAdvogado = Object.keys(m.advogado);
    if (doAdvogado.length) {
      const novo: Advogado = { ...advogado, ...m.advogado };
      await tx.execute(sql`
        insert into advogado as a (tenant_id, escritorio, whatsapp, email, por_id, por_nome)
        values (${u.tenantId}::uuid, ${novo.escritorio}, ${novo.whatsapp}, ${novo.email}, ${quem.id}::uuid, ${quem.nome})
        on conflict (tenant_id) do update
           set escritorio = excluded.escritorio, whatsapp = excluded.whatsapp, email = excluded.email,
               por_id = excluded.por_id, por_nome = excluded.por_nome, atualizado_em = clock_timestamp()`);
      // O contato de antes fica só pelo fim do número: basta para achar a troca que ninguém reconhece.
      const fim = (n: string | null) => (n ? n.slice(-4) : null);
      await anotar(tx, u, 'advogado', u.tenantId, 'mudou', { campos: doAdvogado, fimDoWhatsapp: { de: fim(advogado.whatsapp), para: fim(novo.whatsapp) } });
    }
  }

  private async naTela(ex: Executor, tenantId: string) {
    const { valores, versao, nomesConfirmadosEm } = await lerAjustes(ex, tenantId);
    const advogado = await lerAdvogado(ex, tenantId);
    const { contador } = await empresaEContador(ex, tenantId);
    const { razaoSocial, fantasia } = await cadastroDaEmpresa(ex, tenantId);
    return {
      versao,
      valores,
      /** Os nomes do cadastro fiscal, para ele confirmar. O que se procura é o que está em `valores`, com o texto que ele confirmou. */
      nomesDoCadastro: { razaoSocial, fantasia },
      nomesConfirmadosEm,
      advogado,
      /** O contador é o do cadastro da empresa, o mesmo do ponto: aqui só se diz quem é e onde se muda. */
      contador: contadorNaTela(contador),
    };
  }
}

const diferentes = <T extends object>(quer: Partial<T>, vale: T): Partial<T> =>
  Object.fromEntries(Object.entries(quer).filter(([k, v]) => vale[k as keyof T] !== v)) as Partial<T>;
