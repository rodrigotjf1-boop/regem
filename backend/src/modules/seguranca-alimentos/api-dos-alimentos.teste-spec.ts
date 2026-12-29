import { Global, type INestApplication, Module, RequestMethod, ValidationPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { jpegDe } from '../../common/abrir-pdf.teste-spec';
import { CloudOnlyGuard } from '../../common/cloud-only.guard';
import { DRIZZLE } from '../../db/drizzle.module';
import { AgentesService } from '../agentes/agentes.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CardapioService } from '../cardapio/cardapio.service';
import { CozinhaLeituraService } from '../cozinha/cozinha-leitura.service';
import { CozinhaMedidasService } from '../cozinha/cozinha-medidas.service';
import { EtiquetaValidadeService } from '../etiqueta-validade/etiqueta-validade.service';
import { PrazosDaEtiquetaService } from '../etiqueta-validade/prazos-da-etiqueta.service';
import { FichasService } from '../fichas/fichas.service';
import { GraphFotoService } from '../graph/graph-foto.service';
import { MidiaService } from '../midia/midia.service';
import { ProdutoService } from '../produto/produto.service';
import { PublicarIntegracoesService } from '../publicar-integracoes/publicar-integracoes.service';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { VencimentoLeituraService } from '../vencimentos/vencimento-leitura.service';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { AnvisaRotina } from './anvisa.rotina';
import type { BancoDosAlimentos } from './banco-dos-alimentos.teste-spec';
import { foraDoAr, SiteDaAnvisa } from './lista-da-anvisa.teste-spec';
import { SegurancaAlimentosModule } from './seguranca-alimentos.module';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A API DE VERDADE, com os guardas, a leitura do corpo e os serviços do módulo, contra o banco da spec. O que sai do Regem é de mentira: o
// site da Anvisa, a impressora, o envio da foto, quem lê a foto e o aviso ao totem. A prova da porta e as respostas do roteiro usam esta.

export type Como = { vai?: string[]; consulta?: Record<string, string>; corpo?: object; loja?: string };
export type Dita = { rota: string; status: number; corpo: any };

/** Cada rota como o controller a declara: a rota nova entra sozinha nas provas. */
const CONTROLLERS: Array<new (...a: any[]) => object> = Reflect.getMetadata('controllers', SegurancaAlimentosModule);
export const ROTAS: readonly string[] = CONTROLLERS.flatMap((C) =>
  Object.getOwnPropertyNames(C.prototype).flatMap((nome) => {
    const metodo = nome === 'constructor' ? null : (C.prototype as any)[nome];
    const caminho = metodo && Reflect.getMetadata(PATH_METADATA, metodo);
    if (typeof caminho !== 'string') return [];
    const inteiro = `/${Reflect.getMetadata(PATH_METADATA, C)}/${caminho}`.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
    return [`${RequestMethod[Reflect.getMetadata(METHOD_METADATA, metodo)]} ${inteiro}`];
  }),
);
/** As que recebem um arquivo, no campo `file`. */
export const COM_ARQUIVO = (rota: string): boolean => /\/ler$/.test(rota);

export const FOTO = jpegDe(400, 300);
export const envio = (campos: Record<string, string> = {}, bytes: Buffer = FOTO, nome = 'foto.jpg'): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, v);
  f.append('file', new Blob([new Uint8Array(bytes)]), nome);
  return f;
};

/** O que cada peça de fora responde agora. */
export interface DeFora {
  site: SiteDaAnvisa;
  impressora: boolean;
  /** O que foi para a impressora. */
  impressas: { loja: string; etiquetas: string[][] }[];
  totem: boolean;
  /** Verdadeiro: a loja está ligada à fila de pausa do iFood. */
  ifood: boolean;
  /** O que a foto da embalagem traz escrito. */
  escritoNoPote: string;
  certificado: { texto: string } | { motivo: string };
}

export class ApiDosAlimentos {
  readonly fora: DeFora = { site: new SiteDaAnvisa([foraDoAr]), impressora: true, impressas: [], totem: false, ifood: false, escritoNoPote: '', certificado: { motivo: 'demorou' } };
  private app!: INestApplication;
  private jwt!: JwtService;

  constructor(private readonly banco: BancoDosAlimentos) {}

  async abrir(): Promise<void> {
    this.app = await this.subir();
    this.jwt = this.app.get(JwtService);
  }
  async fechar(): Promise<void> {
    await this.app?.close();
  }
  /** Como a loja encontra tudo de manhã, antes de cada prova. */
  limpar(): void {
    Object.assign(this.fora, { impressora: true, impressas: [], totem: false, ifood: false, escritoNoPote: '', certificado: { motivo: 'demorou' } });
    this.fora.site.porta = null;
    this.fora.site.passaAResponder(foraDoAr);
  }

  /** Outra de pé, com o ambiente de agora: o servidor da loja, por exemplo. */
  async subir(): Promise<INestApplication> {
    const { banco, fora } = this;
    const { db, auditoria } = banco;
    const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined } as any;
    const nada = undefined as any;
    const mudo = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
    const cardapio = new (CardapioService as any)(db, nada, nada, nada, nada, nada, { emit: () => true }, flash, auditoria);
    cardapio.logger = mudo;

    @Global()
    @Module({ providers: [{ provide: DRIZZLE, useValue: db }, { provide: AuditoriaService, useValue: auditoria }], exports: [DRIZZLE, AuditoriaService] })
    class InfraTeste {}
    @Module({
      imports: [InfraTeste, JwtModule.register({ global: true, secret: 'segredo-do-teste-dos-alimentos' })],
      controllers: CONTROLLERS,
      providers: [
        ...Reflect.getMetadata('providers', SegurancaAlimentosModule),
        { provide: APP_GUARD, useClass: CloudOnlyGuard },
        { provide: ProdutoService, useValue: new ProdutoService(db, auditoria, flash, new FichasService(db)) },
        { provide: PrazosDaEtiquetaService, useValue: new PrazosDaEtiquetaService(db, auditoria) },
        { provide: CozinhaLeituraService, useValue: new CozinhaLeituraService(db) },
        // Só a porta do Mister usa: nenhuma rota desta peça anota medida.
        { provide: CozinhaMedidasService, useValue: {} },
        { provide: VencimentosService, useValue: new VencimentosService(db, auditoria) },
        { provide: VencimentoRegrasService, useValue: new VencimentoRegrasService(db) },
        { provide: CardapioService, useValue: cardapio },
        {
          provide: PublicarIntegracoesService,
          useValue: {
            filaDoIfood: async () => (fora.ifood ? {} : null),
            totemLigado: async () => fora.totem,
            tvLigada: async () => false,
            publicarNoTotem: async () => ({ publicado: true, frase: 'Publicado no totem.', semConexao: false }),
          },
        },
        {
          provide: EtiquetaValidadeService,
          useValue: { imprimirAvulsas: async (_t: string, loja: string, etiquetas: string[][]) => (fora.impressora ? !!fora.impressas.push({ loja, etiquetas }) : false) },
        },
        { provide: VencimentoLeituraService, useValue: { chamar: async () => fora.certificado } },
        { provide: MidiaService, useValue: { upload: async (t: string) => ({ url: `https://fotos.exemplo/${t}/${randomUUID()}.jpg`, mime: 'image/jpeg' }) } },
        {
          provide: GraphFotoService,
          useValue: {
            ligacaoParaFoto: async () => ({ chave: 'inventada' }),
            analisar: async (_t: string, _l: unknown, _f: unknown, _prazo: number, ler: (d: unknown) => unknown) => ler({ resultados: [{ transcricao: fora.escritoNoPote }] }),
          },
        },
        { provide: AgentesService, useValue: { parado: async () => false, emNome: async (_a: string, _o: unknown, fn: () => unknown) => fn() } },
      ],
    })
    class AppTeste {}
    const nova = await NestFactory.create(AppTeste, { logger: false });
    const rotina = nova.get(AnvisaRotina) as any;
    rotina.buscar = fora.site.buscar;
    rotina.log = mudo;
    nova.setGlobalPrefix('api/v1');
    nova.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await nova.listen(0, '127.0.0.1');
    return nova;
  }

  /** A rotina da manhã, com a mesma lista que a tela pede. */
  get rotina(): AnvisaRotina {
    return this.app.get(AnvisaRotina);
  }
  get regras(): VencimentoRegrasService {
    return this.app.get(VencimentoRegrasService);
  }

  chamar = async (u: AuthUser | null, rota: string, { vai = [], consulta = {}, corpo, loja }: Como = {}, onde = this.app): Promise<Response> => {
    const [metodo, caminho] = rota.split(' ');
    const partes = [...vai];
    const sessao = u && this.jwt.sign({ sub: u.colaboradorId, tenant: u.tenantId, cat: u.categoria, perm: u.permissoes, uni: u.unidadeId ?? undefined, nome: u.nome });
    const arquivo = corpo instanceof FormData;
    return fetch(`${await onde.getUrl()}/api/v1${caminho.replace(/:\w+/g, () => encodeURIComponent(partes.shift() ?? 'x'))}?${new URLSearchParams(consulta)}`, {
      method: metodo,
      headers: { ...(sessao ? { authorization: `Bearer ${sessao}` } : {}), ...(loja ? { 'x-unidade-id': loja } : {}), ...(corpo && !arquivo ? { 'content-type': 'application/json' } : {}) },
      ...(corpo ? { body: arquivo ? corpo : JSON.stringify(corpo) } : {}),
    });
  };
  pedir = async (u: AuthUser | null, rota: string, como: Como = {}, onde = this.app): Promise<Dita> => {
    const r = await this.chamar(u, rota, como, onde);
    const texto = await r.text();
    return { rota, status: r.status, corpo: /^[[{]/.test(texto) ? JSON.parse(texto) : texto };
  };
}
