import { Global, type INestApplication, Module, RequestMethod, ValidationPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtModule, JwtService } from '@nestjs/jwt';
import type { AuthUser } from '../../auth/auth-user';
import { CloudOnlyGuard } from '../../common/cloud-only.guard';
import { DRIZZLE } from '../../db/drizzle.module';
import { AvaliacaoIfoodService } from '../atendimento/avaliacao-ifood.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ClubeService } from '../clube/clube.service';
import { ClubeSurpresaService } from '../clube/clube-surpresa.service';
import { IaEmpresaService } from '../ia/ia-empresa.service';
import { ModuloService } from '../modulo/modulo.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappGastoService } from '../whatsapp/whatsapp-gasto.service';
import { WhatsappProvedorService } from '../whatsapp/whatsapp-provedor.service';
import { AvaliacoesRespostaModule } from './avaliacoes-resposta.module';
import type { BancoDasAvaliacoes } from './banco-das-avaliacoes.teste-spec';
import { GoogleLigacaoService } from './google/google-ligacao.service';
import { Pecas } from './pecas-da-resposta.teste-spec';
import { WhatsappDeMentira } from './problemas/cenario-dos-problemas.teste-spec';
import { PropostaDaRespostaRotina } from './proposta.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A API DE VERDADE, com os guardas, a leitura do corpo e os serviços do módulo, contra o banco da spec. De mentira, só o que sai do Regem: o
// iFood, o Google, a IA e o WhatsApp. A prova da porta e as respostas do roteiro de tela usam esta.

export type Como = { vai?: string[]; consulta?: Record<string, string>; corpo?: object; loja?: string };
export type Dita = { rota: string; status: number; corpo: any; cache: string | null; anexo?: string };

/** Cada rota como o controller a declara: a rota nova entra sozinha nas provas. */
const CONTROLLERS: Array<new (...a: any[]) => object> = Reflect.getMetadata('controllers', AvaliacoesRespostaModule);
export const ROTAS: readonly string[] = CONTROLLERS.flatMap((C) =>
  Object.getOwnPropertyNames(C.prototype).flatMap((nome) => {
    const metodo = nome === 'constructor' ? null : (C.prototype as any)[nome];
    const caminho = metodo && Reflect.getMetadata(PATH_METADATA, metodo);
    if (typeof caminho !== 'string') return [];
    const inteiro = `/${Reflect.getMetadata(PATH_METADATA, C)}/${caminho}`.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
    return [`${RequestMethod[Reflect.getMetadata(METHOD_METADATA, metodo)]} ${inteiro}`];
  }),
);

export class ApiDasAvaliacoes {
  pecas!: Pecas;
  zap!: WhatsappDeMentira;
  private app!: INestApplication;
  private jwt!: JwtService;

  constructor(private readonly banco: BancoDasAvaliacoes) {}

  async abrir(): Promise<void> {
    this.limpar();
    this.app = await this.subir();
    this.jwt = this.app.get(JwtService);
  }
  async fechar(): Promise<void> {
    await this.app?.close();
  }
  /** O iFood, o Google, a IA e o WhatsApp como no começo de cada prova. */
  limpar(): void {
    this.pecas = new Pecas(this.banco);
    this.zap = new WhatsappDeMentira();
  }

  /** Outra de pé, com o ambiente de agora: o servidor da loja, por exemplo. */
  async subir(): Promise<INestApplication> {
    const { banco } = this;
    /** Sempre a peça desta prova: `limpar` troca todas. */
    const daVez = <K extends keyof Pecas>(qual: K, ...metodos: string[]): any => Object.fromEntries(metodos.map((m) => [m, (...a: unknown[]) => (this.pecas[qual] as any)[m](...a)]));

    @Global()
    @Module({
      providers: [{ provide: DRIZZLE, useValue: banco.db }, { provide: AuditoriaService, useValue: banco.auditoria() }, { provide: EventEmitter2, useValue: new EventEmitter2() }],
      exports: [DRIZZLE, AuditoriaService, EventEmitter2],
    })
    class InfraTeste {}
    @Module({
      imports: [InfraTeste, JwtModule.register({ global: true, secret: 'segredo-do-teste-das-avaliacoes' })],
      controllers: CONTROLLERS,
      providers: [
        ...Reflect.getMetadata('providers', AvaliacoesRespostaModule),
        { provide: APP_GUARD, useClass: CloudOnlyGuard },
        { provide: AvaliacaoIfoodService, useValue: daVez('central', 'responderPelaLista') },
        { provide: IaEmpresaService, useValue: daVez('ia', 'temAcesso', 'pedir') },
        { provide: WhatsappProvedorService, useValue: { enviar: (...a: any[]) => (this.zap.enviar as any)(...a) } },
        { provide: WhatsappCloudService, useValue: { enviarTemplate: (...a: any[]) => (this.zap.enviarTemplate as any)(...a), garantirModeloUtilidade: (...a: any[]) => (this.zap.garantirModeloUtilidade as any)(...a) } },
        ClubeService, ClubeSurpresaService, WhatsappGastoService, ModuloService,
      ],
    })
    class AppTeste {}
    const nova = await NestFactory.create(AppTeste, { logger: false });
    nova.get(GoogleLigacaoService).google.buscar = ((...a: [any, any]) => this.pecas.google.buscar(...a)) as typeof fetch;
    nova.setGlobalPrefix('api/v1');
    nova.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await nova.listen(0, '127.0.0.1');
    return nova;
  }

  /** A rotina que deixa os textos prontos. */
  get rotina(): PropostaDaRespostaRotina {
    return this.app.get(PropostaDaRespostaRotina);
  }

  pedir = async (u: AuthUser | null, rota: string, { vai = [], consulta = {}, corpo, loja }: Como = {}, onde = this.app): Promise<Dita> => {
    const [metodo, caminho] = rota.split(' ');
    const partes = [...vai];
    const sessao = u && this.jwt.sign({ sub: u.colaboradorId, tenant: u.tenantId, cat: u.categoria, perm: u.permissoes, uni: u.unidadeId ?? undefined, nome: u.nome });
    const r = await fetch(`${await onde.getUrl()}/api/v1${caminho.replace(/:\w+/g, () => encodeURIComponent(partes.shift() ?? 'x'))}?${new URLSearchParams(consulta)}`, {
      method: metodo,
      headers: { ...(sessao ? { authorization: `Bearer ${sessao}` } : {}), ...(loja ? { 'x-unidade-id': loja } : {}), ...(corpo ? { 'content-type': 'application/json' } : {}) },
      ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    });
    const texto = await r.text();
    return { rota, status: r.status, corpo: /^[[{]/.test(texto) ? JSON.parse(texto) : texto, cache: r.headers.get('cache-control'), anexo: r.headers.get('content-disposition') ?? undefined };
  };
}
