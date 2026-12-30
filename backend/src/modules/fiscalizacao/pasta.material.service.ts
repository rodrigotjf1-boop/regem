import { Inject, Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { contarLojas } from '../../common/custo-loja';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { MidiaService } from '../midia/midia.service';
import { PontoOficialConsultaService } from '../ponto-oficial/ponto-oficial-consulta.service';
import { PontoService } from '../ponto/ponto.service';
import { sha256 } from '../vencimentos/arquivo-do-papel';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { CasosLeituraService } from './casos-leitura.service';
import { emUmaLinha, linhas, nomeDoAutor } from './fiscalizacao.comum';
import { outrasVezes } from './outras-vezes';
import type { Chave, Fatos, Lido, MaterialDaPasta, Periodo } from './pasta.fatos';
import { type OsTresBlocos, osTresBlocos } from './pasta.itens';
import { lerFornecedores, lerNotas, lerVendas } from './pasta.leitura.bebidas';
import { lerCurso, lerEtiquetas, lerOsProcedimentos, lerTemperaturas } from './pasta.leitura.comida';
import { type Alvo, type ArquivoDaPasta, type Colhido, type Liberado, MAXIMO_DA_PASTA, NaoAbriu, PastaGrande, type Quer } from './pasta.leitura.comum';
import { lerAEscala, lerEquipamento, lerExames, lerOPonto } from './pasta.leitura.equipe';
import { lerArrumado, lerClientes, lerConsertos, lerFotos, lerLicencas, lerOPapel, osAbertos } from './pasta.leitura.loja';
import { naOrdem, oQuePapelPede, periodoDaPasta } from './pasta.regras';
import { lerQuemResponde, type QuemResponde } from './quem-responde';
import type { CasoNaVez } from './vez-do-caso.service';

// O MATERIAL DA PASTA (QF3): cada papel lido agora, da peça que o guarda. Fora de transação, porque o espelho do ponto e a mídia usam a conexão deles (V136). A fonte
// que falha não derruba a pasta nem some dela: vira "não consegui ler agora", à vista de quem manda.

type ComLeitura = keyof Fatos;
const LEITORES: { [K in ComLeitura]-?: (a: Alvo) => Promise<Colhido<unknown>> } = {
  papel: lerOPapel, temperaturas: lerTemperaturas, procedimentos: lerOsProcedimentos, curso: lerCurso, etiquetas: lerEtiquetas, arrumado: lerArrumado, consertos: lerConsertos, notas: lerNotas,
  vendas: lerVendas, fornecedores: lerFornecedores, ponto: lerOPonto, escala: lerAEscala, equipamento: lerEquipamento, exames: lerExames, licencas: lerLicencas, fotos: lerFotos, clientes: lerClientes,
};

/** O que a pessoa escolheu nesta pasta. Vazio: o que o papel pede. */
export interface EscolhasDaPasta { dias: Periodo | null; postos: readonly Chave[]; tirados: readonly string[]; pediuTirar: readonly string[]; liberado: Liberado | null }
export interface PastaMontada {
  m: MaterialDaPasta;
  quem: QuemResponde;
  blocos: OsTresBlocos;
  /** O que cada papel que vai diz agora, em resumo: é o que deixa dizer "mudou depois". */
  retrato: Record<string, string>;
  /** Só do que vai. Um arquivo que não abre recusa o conjunto: nenhuma pasta sai dizendo que leva o que não leva. */
  arquivos: (quer?: Quer) => Promise<ArquivoDaPasta[]>;
}

/** O que este papel pede, e isso mais o que a pessoa pôs ou liberou. */
export function asChaves(c: Pick<CasoNaVez['c'], 'orgao' | 'assunto'>, e: Pick<EscolhasDaPasta, 'postos' | 'liberado'>): { pede: Chave[]; todas: Chave[] } {
  const pede = oQuePapelPede(c.orgao, c.assunto ?? '');
  return { pede, todas: naOrdem([...pede, ...e.postos, ...(e.liberado ? (['clientes'] as const) : [])]) };
}

/** O maior que se abre de uma foto guardada na mídia. */
const MAXIMO_DA_FOTO = 8 * 1024 * 1024;
const dono = (chave: string): Chave => chave.split(':')[0] as Chave;

@Injectable()
export class PastaMaterialService {
  private readonly log = new Logger('Fiscalizacao');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly casos: CasosLeituraService,
    private readonly vencimentos: VencimentosService,
    private readonly midia: MidiaService,
    private readonly modulos: ModuleRef,
  ) {}

  /** `so`: a gaveta de um papel só precisa dele e do que entra na conta dele. */
  async montar(u: AuthUser, unidade: string | null, v: CasoNaVez, e: EscolhasDaPasta, agora: Date, so?: (chaves: readonly Chave[]) => readonly Chave[]): Promise<PastaMontada> {
    const { c, pontos, ajustes, loja } = v;
    const palavras = c.assunto ?? '';
    const periodo = e.dias ?? periodoDaPasta(c.orgao, palavras, c.recebidoDia ?? c.agora.dia);
    const chaves = asChaves(c, e).todas;
    const abertas = { bytes: 0 };
    const alvo: Alvo = {
      ex: this.db, u, quem: linhas(await this.db.execute(sql`select ${nomeDoAutor(u)} as nome`))[0]?.nome ?? null, tenantId: u.tenantId, loja, sozinha: (await contarLojas(this.db, u.tenantId)) === 1, caso: c, pontos, periodo, chaves, palavras, agora, hoje: c.agora.dia, liberado: e.liberado,
      abrir: async (ref, oQue) => {
        const a = await this.abrir(u.tenantId, ref, oQue);
        if ((abertas.bytes += a.bytes.length) > MAXIMO_DA_PASTA) throw new PastaGrande();
        return a;
      },
      pecas: {
        ponto: this.oPonto(), oficial: new PontoOficialConsultaService(this.db),
        oPapel: () => this.casos.arquivo(u, unidade, c.id, agora), licenca: (id) => this.vencimentos.arquivo(u, unidade, id),
      },
      guardado: new Map(),
    };
    // O que falta assinar aparece junto das temperaturas, mesmo sem o papel pedir os procedimentos.
    const olhar = so ? so(chaves) : [...chaves, ...(chaves.includes('temperaturas') && !chaves.includes('procedimentos') ? (['procedimentos'] as const) : [])];
    const colhidos = new Map<ComLeitura, Colhido<unknown>>();
    for (const chave of olhar) if (chave in LEITORES) colhidos.set(chave as ComLeitura, await this.ler(chave as ComLeitura, alvo));
    const m: MaterialDaPasta = {
      caso: c, nomes: { advogado: null, contadora: null }, periodo, chaves: so ? so(chaves) : chaves, tirados: e.tirados, pediuTirar: e.pediuTirar,
      fatos: Object.fromEntries([...colhidos].map(([k, x]): [string, Lido<unknown>] => [k, 'v' in x ? { v: x.v } : { nao: x.nao }])) as Fatos,
      abertos: osAbertos(alvo), outras: null, liberado: e.liberado,
    };
    const quem = await lerQuemResponde(this.db, u.tenantId);
    m.nomes = { advogado: quem.advogado, contadora: quem.contadora };
    if (!so && c.tipo === 'auto') m.outras = await outrasVezes(this.db, u.tenantId, c, ajustes, agora);
    const blocos = osTresBlocos(m);
    const saem = blocos.vai.filter((i) => i.estado === 'vai');
    return {
      m, quem, blocos, retrato: Object.fromEntries(saem.map((i) => [i.chave, oRetrato(i.chave, colhidos.get(dono(i.chave) as ComLeitura))])),
      arquivos: (quer = () => true) => {
        abertas.bytes = 0;
        return this.juntar(saem, colhidos, quer);
      },
    };
  }

  private async ler(chave: ComLeitura, a: Alvo): Promise<Colhido<unknown>> {
    try {
      return await LEITORES[chave](a);
    } catch (e) {
      this.log.error(`a pasta não leu "${chave}" (empresa ${a.tenantId}): ${emUmaLinha(e)}`);
      return { nao: 'nao_li' };
    }
  }

  private async juntar(saem: OsTresBlocos['vai'], colhidos: ReadonlyMap<ComLeitura, Colhido<unknown>>, quer: Quer): Promise<ArquivoDaPasta[]> {
    const vao = saem.filter((i) => quer(i.chave));
    const chaves = new Set(vao.map((i) => i.chave));
    const l: ArquivoDaPasta[] = [];
    for (const chave of new Set(vao.map((i) => dono(i.chave)))) {
      const x = colhidos.get(chave as ComLeitura);
      if (x && 'v' in x) l.push(...(await x.arquivos((k) => chaves.has(k))));
      if (l.reduce((s, a) => s + a.bytes.length, 0) > MAXIMO_DA_PASTA) throw new PastaGrande();
    }
    const tem = new Set(l.flatMap((a) => [a.chave, dono(a.chave)]));
    const sem = vao.find((i) => !tem.has(i.chave) && !(dono(i.chave) === 'arrumado' && tem.has('arrumado')));
    if (sem) throw new NaoAbriu(sem.nome);
    return semRepetirONome(l);
  }

  private async abrir(tenantId: string, ref: string, oQue: string): Promise<{ bytes: Buffer; mime: string }> {
    const a = await this.midia.abrirDaEmpresa(tenantId, ref, MAXIMO_DA_FOTO).catch((e) => {
      throw new NaoAbriu(oQue, e);
    });
    if (!a) throw new NaoAbriu(oQue);
    return { bytes: a.buffer, mime: a.mime };
  }
  private oPonto(): PontoService | null {
    try {
      return this.modulos.get(PontoService, { strict: false });
    } catch {
      return null;
    }
  }
}

/** O papel que tem uma linha para cada coisa (o que foi arrumado, as licenças) muda uma linha por vez. */
function oRetrato(chave: string, x: Colhido<unknown> | undefined): string {
  if (!x || !('v' in x)) return sha256(Buffer.from(chave));
  const id = chave.split(':')[1];
  const v = x.v as { itens?: { id: string }[] };
  const doItem = id ? [(v.itens ?? []).find((i) => i.id === id), (Array.isArray(x.marca) ? x.marca : []).find((l: unknown) => Array.isArray(l) && l[0] === id)] : [x.v, x.marca ?? null];
  return sha256(Buffer.from(JSON.stringify([chave, ...doItem])));
}

/** Dois arquivos com o mesmo nome na mesma pasta: o segundo leva o número. */
export function semRepetirONome<T extends { nome: string }>(l: readonly T[]): T[] {
  const ditos = new Map<string, number>();
  return l.map((a) => {
    const chave = a.nome.toLowerCase();
    const n = (ditos.get(chave) ?? 0) + 1;
    ditos.set(chave, n);
    return n === 1 ? a : { ...a, nome: a.nome.replace(/(\.[a-z0-9]+)?$/i, (fim) => ` (${n})${fim}`) };
  });
}
