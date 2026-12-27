import { Global, type INestApplication, Module, RequestMethod, ValidationPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { CloudOnlyGuard } from '../../common/cloud-only.guard';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { DRIZZLE } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ModuloService } from '../modulo/modulo.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappDeMentira, type BancoDaSaude, type CenarioDaSaude } from './banco-da-saude.teste-spec';
import { HOJE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import { DIZ_QUEM_ESTA_APTO, falaDeSaude } from './so-datas';
import { SaudeTrabalhoModule } from './saude-trabalho.module';
import { gravarRespostas } from './saude-trabalho.respostas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PELA PORTA DA API, com os guardas de verdade: quem entra em cada rota, a peça desligada, o servidor da loja, uma volta por todas as rotas
// com o corpo que a tela manda, e a varredura do que volta. O WhatsApp é de mentira: nenhuma mensagem sai daqui.

export type Como = { vai?: string[]; consulta?: Record<string, string>; corpo?: object; loja?: string };
export type Dita = { rota: string; status: number; corpo: any };
export type Pedir = (u: AuthUser | null, rota: string, como?: Como) => Promise<Dita>;

/** Cada rota como o controller a declara: a rota nova entra sozinha nas provas daqui. */
const CONTROLLERS: Array<new (...a: any[]) => object> = Reflect.getMetadata('controllers', SaudeTrabalhoModule);
const rotasDe = (base: string): string[] =>
  CONTROLLERS.filter((C) => Reflect.getMetadata(PATH_METADATA, C) === base).flatMap((C) =>
    Object.getOwnPropertyNames(C.prototype).flatMap((nome) => {
      const metodo = nome === 'constructor' ? null : C.prototype[nome as keyof typeof C.prototype];
      const caminho = metodo && Reflect.getMetadata(PATH_METADATA, metodo);
      return typeof caminho === 'string' ? [`${RequestMethod[Reflect.getMetadata(METHOD_METADATA, metodo)]} ${`/${base}/${caminho}`.replace(/\/+$/, '').replace(/\/{2,}/g, '/')}`] : [];
    }),
  );
/** A tela Pessoas › Saúde e segurança e a dos ajustes; as Tarefas de cada um; e a página do link, sem login. */
const DA_GESTAO = rotasDe('saude-trabalho');
const DE_CADA_UM = rotasDe('minha-saude');
const DA_PAGINA = rotasDe('publico/trabalhador');
const ROTAS = [...DA_GESTAO, ...DE_CADA_UM, ...DA_PAGINA];
const SO_DO_PRESIDENTE = [
  'GET /saude-trabalho/funcoes', 'POST /saude-trabalho/funcoes', 'POST /saude-trabalho/grupos/:grupo', 'GET /saude-trabalho/ajustes', 'POST /saude-trabalho/ajustes',
  'POST /saude-trabalho/clinicas/:loja',
];

export const FOTO = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a lista assinada')]);
export const envio = (campos: Record<string, string>, bytes?: Buffer, nome = 'lista.png'): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, v);
  if (bytes) f.append('arquivo', new Blob([new Uint8Array(bytes)]), nome);
  return f;
};
const toque = (versao = '0'.repeat(24)) => ({ versao, pedido: randomUUID() });

export function provaDaPorta(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;

  describe('pela porta da API, com os guardas de verdade', () => {
    let app: INestApplication;
    let jwt: JwtService;
    let zap: WhatsappDeMentira;
    let c: CenarioDaSaude & { otavio: string; dossie: { documento: string } };

    /** Os controllers e os serviços do módulo de verdade, com o banco e a trilha da spec e o WhatsApp de mentira no lugar do outro módulo. */
    const subir = async (): Promise<INestApplication> => {
      @Global()
      @Module({ providers: [{ provide: DRIZZLE, useValue: banco.db }, { provide: AuditoriaService, useValue: banco.auditoria }], exports: [DRIZZLE, AuditoriaService] })
      class InfraTeste {}
      @Module({
        imports: [InfraTeste, JwtModule.register({ global: true, secret: 'segredo-do-teste-da-saude' })],
        controllers: CONTROLLERS,
        providers: [...Reflect.getMetadata('providers', SaudeTrabalhoModule), { provide: WhatsappCloudService, useValue: zap }, { provide: APP_GUARD, useClass: CloudOnlyGuard }],
      })
      class AppTeste {}
      const nova = await NestFactory.create(AppTeste, { logger: false });
      nova.setGlobalPrefix('api/v1');
      nova.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
      await nova.listen(0, '127.0.0.1');
      return nova;
    };
    beforeAll(async () => {
      zap = new WhatsappDeMentira();
      app = await subir();
      jwt = app.get(JwtService);
    });
    afterAll(() => app?.close());

    /** A equipe do desenho, com uma pessoa sem data nenhuma em cada loja, o dossiê do Rafael e o WhatsApp da loja no ar. */
    beforeEach(async () => {
      zap.saidas.length = 0;
      const e = await banco.equipeDoDesenho();
      const [otavio] = [await banco.pessoa(T, 'Otávio', banco.centro, { funcao: 'Copeiro' }), await banco.pessoa(T, 'Nina', banco.norte, { funcao: 'Copeira' })];
      const admissao = await banco.entrou(T, e.gente.rafael, { inicio: '2025-03-01', exame: '2025-02-20' });
      await q(`insert into colaborador_dados_pessoais (tenant_id, colaborador_id, cpf) values ($1, $2, '11122233344')`, [T, e.gente.rafael]);
      const documento = await banco.novo('admissao_documento', {
        tenant_id: T, admissao_id: admissao, tipo: 'aso', mime: 'application/pdf', bytes: 9, sha256: 'ab'.repeat(32), conteudo_cifrado: 'v1:dossie-do-rafael', enviado_por: 'pessoa',
      });
      await banco.whatsapp('cloud', 'aprovado');
      await q(`update colaborador set telefone = '21900000001' where id = $1`, [e.gente.teo]);
      await q(`update colaborador set telefone = '21900000002' where id = $1`, [e.gente.carla]);
      await banco.novo('sst_clinica', { unidade_id: banco.centro.id, tenant_id: T, nome: 'Clínica da Praça', telefone: '5521900000005' });
      c = { ...e, otavio, dossie: { documento } };
    });

    const chamar = async (u: AuthUser | null, rota: string, { vai = [], consulta = {}, corpo, loja }: Como = {}, onde = app): Promise<Response> => {
      const [metodo, caminho] = rota.split(' ');
      const partes = [...vai];
      const sessao = u && jwt.sign({ sub: u.colaboradorId, tenant: u.tenantId, cat: u.categoria, perm: u.permissoes, uni: u.unidadeId ?? undefined, nome: u.nome });
      const arquivo = corpo instanceof FormData;
      return fetch(`${await onde.getUrl()}/api/v1${caminho.replace(/:\w+/g, () => encodeURIComponent(partes.shift() ?? 'x'))}?${new URLSearchParams(consulta)}`, {
        method: metodo,
        headers: { ...(sessao ? { authorization: `Bearer ${sessao}` } : {}), ...(loja ? { 'x-unidade-id': loja } : {}), ...(corpo && !arquivo ? { 'content-type': 'application/json' } : {}) },
        ...(corpo ? { body: arquivo ? corpo : JSON.stringify(corpo) } : {}),
      });
    };
    const pedir = async (u: AuthUser | null, rota: string, como: Como = {}, onde = app): Promise<Dita> => {
      const r = await chamar(u, rota, como, onde);
      const texto = await r.text();
      return { rota, status: r.status, corpo: /^[[{]/.test(texto) ? JSON.parse(texto) : texto };
    };
    /** A sessão de uma pessoa da equipe. */
    const sessaoDe = (id: string): AuthUser => ({ tenantId: T, colaboradorId: id, categoria: 'execucao', nome: 'Quem entrou', permissoes: {}, unidadeId: banco.centro.id }) as unknown as AuthUser;
    /** O código que foi na última mensagem. */
    const codigoDaMensagem = (): string => {
      const { conteudo } = zap.saidas.at(-1)!;
      return conteudo.botoes?.urlSufixo ?? /\/t\/(\S+)$/.exec(conteudo.texto)![1];
    };

    /** Uma volta por todas as rotas, com o corpo que a tela manda. Quem não pode recebe a recusa, que também é resposta. */
    const umaVolta = async (u: AuthUser): Promise<Dita[]> => {
      const ditas: Dita[] = [];
      const faz = async (rota: string, como: Como = {}, quem: AuthUser | null = u): Promise<any> => {
        const r = await pedir(quem, rota, como);
        ditas.push(r);
        return r.corpo;
      };
      const S = '/saude-trabalho';
      const { teo, bia, dora, nilo, rafael, carla, luana } = c.gente;
      const naPessoa = (oque: string, id: string, corpo: object) => faz(`POST ${S}/pessoas/:id/${oque}`, { vai: [id], corpo });

      // O menu, a lista com os filtros e a gaveta de cada um. A Luana é da outra loja.
      await faz(`GET ${S}/disponivel`);
      const { linhas } = await faz(`GET ${S}`);
      await faz(`GET ${S}`, { consulta: { situacao: 'vence', busca: 'dora', loja: banco.centro.id } });
      const g: Record<string, any> = {};
      for (const { id } of linhas) g[id] = await faz(`GET ${S}/pessoas/:id`, { vai: [id] });
      g[luana] = await faz(`GET ${S}/pessoas/:id`, { vai: [luana] });
      await naPessoa('exame', luana, { dia: HOJE_DO_DESENHO, tipo: 'rotina', pode: true, ...toque(g[luana].versao) });

      // O exame: o papel que diz que pode, a gaveta velha, o desfazer e o papel que diz que não.
      const exame = (id: string, x: object = {}) => naPessoa('exame', id, { dia: HOJE_DO_DESENHO, tipo: 'rotina', pode: true, ...toque(g[id].versao), ...x });
      const feito = await exame(dora);
      await exame(dora, { dia: '2027-02-22' });
      await naPessoa('desfazer', dora, { que: 'exame', anotacao: feito.anotacao.split('/')[1] });
      await exame(nilo, { pode: false });

      // Vai mudar de função.
      const caixa = g[rafael].dialogos.mudanca.funcoes.find((x: any) => x.nome === 'Caixa').id;
      await naPessoa('mudanca', rafael, { dia: '2027-03-01', funcao: caixa, ...toque(g[rafael].versao) });

      // O treino com a foto da lista, que sobe e desce.
      const treino = await naPessoa('treino', teo, { treino: 'moedor', dia: HOJE_DO_DESENHO, ensinou: 'Rafael', ...toque(g[teo].versao) });
      const { gaveta } = await faz(`POST ${S}/pessoas/:id/papel/:que/:linha`, { vai: [teo, ...treino.anotacao.split('/')], corpo: envio({}, FOTO, 'Lista do pão.png') });
      const foto = gaveta.treinos.flatMap((x: any) => x.botoes).find((b: any) => b.fazer === 'ver_papel').alvo;
      await faz(`GET ${S}/pessoas/:id/papel/:papel`, { vai: [teo, foto] });

      // O equipamento: entregar, avisar que precisa trocar e voltar atrás.
      const luva = await naPessoa('entrega', bia, { peca: 'Luva de aço', dia: HOJE_DO_DESENHO, ca: '12345', quantidade: 1, ...toque(g[bia].versao) });
      const entrega = luva.anotacao.split('/')[1];
      const trocar = await naPessoa('trocar', bia, { entrega, motivo: 'furou', versao: luva.gaveta.versao });
      await naPessoa('trocar', bia, { entrega, motivo: null, versao: trocar.gaveta.versao });

      // Para o celular: o Téo confirma em Tarefas, e a Carla na página do link.
      await naPessoa('pedir', teo, {});
      const [dele] = (await faz('GET /minha-saude', {}, sessaoDe(teo))).itens;
      await faz('POST /minha-saude/:que/:id/confirmar', { vai: [dele.que, dele.id], corpo: {} }, sessaoDe(teo));
      await naPessoa('extintor', carla, { pedido: randomUUID() });
      const codigo = codigoDaMensagem();
      const [dela] = (await faz('GET /publico/trabalhador/:codigo/saude', { vai: [codigo] }, null)).itens;
      await faz('POST /publico/trabalhador/:codigo/saude/:que/:id/confirmar', { vai: [codigo, dela.que, dela.id], corpo: {} }, null);

      // A clínica: a mensagem, outro dia, a mensagem que mudou e mandar.
      const pessoas = [dora, nilo];
      const consulta = { pessoas: pessoas.join(',') };
      const m = await faz(`GET ${S}/marcar`, { consulta });
      await faz(`GET ${S}/marcar`, { consulta: { ...consulta, dia: m.de } });
      const mandar = { pessoas, dia: m.dia, confirmacao: m.confirma };
      await faz(`POST ${S}/marcar`, { corpo: { ...mandar, ...toque() } });
      await faz(`POST ${S}/marcar`, { corpo: { ...mandar, ...toque(m.versao) } });

      // Preencher as datas de quem não tem nenhuma.
      const datas = await faz(`GET ${S}/datas`);
      await faz(`POST ${S}/datas`, { corpo: { pessoas: datas.pessoas.map((x: any) => ({ id: x.id, dia: '2026-08-19' })), pedido: randomUUID() } });

      // O que é só do presidente.
      const { funcoes = [], grupos = [] } = await faz(`GET ${S}/funcoes`);
      await faz(`POST ${S}/funcoes`, { corpo: { funcoes: funcoes.filter((x: any) => !x.grupo).map((x: any) => ({ id: x.id, grupo: 'salao' })) } });
      const { meses, maquinas, equipamento, versao } = grupos[0] ?? {};
      await faz(`POST ${S}/grupos/:grupo`, { vai: ['cozinha'], corpo: { meses, origem: 'programa', maquinas, equipamento, versao } });
      const ajustes = await faz(`GET ${S}/ajustes`);
      await faz(`POST ${S}/ajustes`, { corpo: { versao: ajustes.versao, lembrar: true, avisar: '30_7' } });
      const norte = ajustes.clinicas?.find((x: any) => x.loja === banco.norte.id);
      await faz(`POST ${S}/clinicas/:loja`, { vai: [banco.norte.id], corpo: { nome: 'Clínica do Norte', telefone: null, email: 'agenda@clinica.exemplo', versao: norte?.versao } });
      return ditas;
    };
    const recusadas = (ditas: Dita[]) => ditas.filter((d) => d.status !== 200).map((d) => [d.rota, d.status, d.corpo.code ?? d.corpo.message]);
    const frases = (v: any): string[] => (typeof v === 'string' ? (v.includes(' ') ? [v] : []) : v && typeof v === 'object' ? Object.values(v).flatMap(frases) : []);

    /** O que esta frente gravou, ao todo. */
    const gravado = async (): Promise<number> => {
      const tabelas = ['exame', 'mudanca', 'treino', 'entrega', 'papel', 'marcacao', 'ajuste', 'clinica', 'grupo', 'funcao_grupo'].map((x) => `(select count(*) from sst_${x})`);
      return Number((await q(`select ${tabelas.join(' + ')} + (select count(*) from audit_log where tenant_id = $1) as n`, [T]))[0].n);
    };

    it('quem entra: sem sessão, 401; supervisão, execução e a gerência sem o "Gerenciamento de ponto", 403; as Tarefas são de cada um, e a página é de quem tem o link', async () => {
      expect([DA_GESTAO.length, DE_CADA_UM.length, DA_PAGINA.length]).toEqual([23, 2, 2]);
      const semPonto = await banco.usuario(T, 'Gerente sem o ponto', 'gerente', banco.centro);
      const perfil = await banco.novo('perfil_acesso', { tenant_id: T, nome: 'Sem o ponto', nivel: 'gerente', permissoes: JSON.stringify({ ...semPonto.permissoes, ponto_gerencial: false }) });
      await q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [semPonto.colaboradorId, perfil]);
      const quem = [null, await banco.usuario(T, 'Sara Supervisora', 'supervisao', banco.centro), await banco.usuario(T, 'Enzo Atendente', 'execucao', banco.centro), semPonto];
      const deCadaUm = async (rota: string) => Promise.all(quem.map(async (u) => (await pedir(u, rota, { vai: [c.gente.teo] })).status));
      const antes = await gravado();
      for (const rota of DA_GESTAO) expect([rota, ...(await deCadaUm(rota))]).toEqual([rota, 401, 403, 403, 403]);
      for (const rota of DE_CADA_UM) expect([rota, ...(await deCadaUm(rota))]).toEqual([rota, 401, ...(rota.startsWith('GET') ? [200, 200, 200] : [404, 404, 404])]);
      for (const rota of DA_PAGINA) expect([rota, await pedir(null, rota, { vai: ['x'.repeat(32), 'treino', randomUUID()] })]).toEqual([rota, { rota, status: 404, corpo: { message: 'Este link venceu.', vencido: true } }]);
      expect(await gravado()).toBe(antes);
      await q(`update colaborador set perfil_acesso_id = null where id = $1`, [semPonto.colaboradorId]);
      await q(`delete from perfil_acesso where id = $1`, [perfil]);
    });

    it('desligada, toda rota diz que não está disponível e nada muda; o menu recebe um não, e nada espera a pessoa', async () => {
      const antes = await gravado();
      delete process.env.SAUDE_E_SEGURANCA;
      try {
        for (const u of [c.presidente, c.gerente])
          for (const rota of ROTAS) {
            const { status, corpo } = await pedir(u, rota, { vai: [c.gente.teo, 'treino', randomUUID()] });
            const certa = rota === 'GET /saude-trabalho/disponivel' ? [200, { disponivel: false }] : /^GET \/(minha-saude|publico)/.test(rota) ? [200, { itens: [] }] : [409, 'SAUDE_INDISPONIVEL'];
            if (u === c.gerente && SO_DO_PRESIDENTE.includes(rota)) expect([rota, status]).toEqual([rota, 403]);
            else expect([rota, status, corpo.code ?? corpo]).toEqual([rota, ...certa]);
          }
      } finally {
        process.env.SAUDE_E_SEGURANCA = '1';
      }
      expect(await gravado()).toBe(antes);
    });

    it('no servidor da loja as rotas não existem', async () => {
      process.env.EDGE_MODE = 'true';
      const daLoja = await subir();
      try {
        for (const rota of ROTAS) {
          const { status, corpo } = await pedir(c.presidente, rota, { vai: [c.gente.teo] }, daLoja);
          expect([rota, status, corpo.message]).toEqual([rota, 404, 'Not Found']);
        }
      } finally {
        delete process.env.EDGE_MODE;
        await daLoja.close();
      }
    });

    it('o item do menu é do presidente e do gerente, só com a peça ligada, e a loja escolhida em cima recorta a lista dele', async () => {
      const chaves = async () =>
        Promise.all([c.presidente, c.gerente, { ...c.gerente, categoria: 'supervisao' }].map(async (u) => (await new ModuloService(banco.db, banco.auditoria).meus(u as AuthUser)).saude_seguranca));
      expect(await chaves()).toEqual([true, true, undefined]);
      delete process.env.SAUDE_E_SEGURANCA;
      try {
        expect(Object.keys(await new ModuloService(banco.db, banco.auditoria).meus(c.presidente))).not.toContain('saude_seguranca');
      } finally {
        process.env.SAUDE_E_SEGURANCA = '1';
      }
      const quantas = async (loja?: string) => (await pedir(c.presidente, 'GET /saude-trabalho', { loja })).corpo.contagem.todos;
      expect([await quantas(), await quantas(banco.norte.id)]).toEqual([18, 9]);
    });

    it('o presidente passa por todas: só a gaveta velha e a mensagem que mudou são recusadas, com o estado de agora', async () => {
      const ditas = await umaVolta(c.presidente);
      expect([...new Set(ditas.map((d) => d.rota))].sort()).toEqual([...ROTAS].sort());
      expect(recusadas(ditas)).toEqual([['POST /saude-trabalho/pessoas/:id/exame', 409, 'PESSOA_MUDOU'], ['POST /saude-trabalho/marcar', 409, 'PEDIDO_MUDOU']]);
      expect(ditas.filter((d) => d.status === 409).map((d) => Object.keys(d.corpo.details))).toEqual([['gaveta'], ['pedido']]);

      // Os textos: português simples, sem travessão, sem dia escrito como o banco guarda e sem nada da saúde de alguém.
      const todas = [...new Set(ditas.flatMap((d) => frases(typeof d.corpo === 'string' ? null : d.corpo)))];
      expect(todas.length).toBeGreaterThan(200);
      expect(todas.filter((t) => /[—–]|undefined|null|NaN|\[object|\d{4}-\d{2}-\d{2}/.test(t))).toEqual([]);
      expect(todas.filter((t) => DIZ_QUEM_ESTA_APTO.test(t))).toEqual([]);
      for (const d of ditas) expect([d.rota, falaDeSaude(semSorteio(d.corpo))]).toEqual([d.rota, null]);
    });

    it('a gerência passa pelas mesmas portas: a data do exame de entrada, sim; do dossiê e da outra loja, nada, nem na recusa', async () => {
      const ditas = await umaVolta(c.gerente);
      expect([...new Set(ditas.map((d) => d.rota))].sort()).toEqual([...ROTAS].sort());
      expect(ditas.filter((d) => SO_DO_PRESIDENTE.includes(d.rota) && d.status !== 403)).toEqual([]);
      expect(recusadas(ditas.filter((d) => !SO_DO_PRESIDENTE.includes(d.rota)))).toEqual([
        ['GET /saude-trabalho/pessoas/:id', 404, 'PESSOA_NAO_ENCONTRADA'], ['POST /saude-trabalho/pessoas/:id/exame', 404, 'PESSOA_NAO_ENCONTRADA'],
        ['POST /saude-trabalho/pessoas/:id/exame', 409, 'PESSOA_MUDOU'], ['POST /saude-trabalho/marcar', 409, 'PEDIDO_MUDOU'],
      ]);
      expect(JSON.stringify(ditas.find((d) => d.corpo.nome === 'Rafael')!.corpo)).toContain('20/02/2025');
      for (const d of ditas) {
        const texto = JSON.stringify(d.corpo);
        // A Sofia, do Norte, ensinou quem é do Centro: o nome dela está na anotação da loja dele.
        expect([d.rota, texto.match(/.{0,40}(Loja Norte|Clínica do Norte|Caíque|Igor|Luana|Diego|Bruna|Fábio|Paulo|Nina).{0,20}/)]).toEqual([d.rota, null]);
        expect([d.rota, texto.match(/111\.?222\.?333-?44|dossie|v1:|abababab/), texto.includes(c.dossie.documento)]).toEqual([d.rota, null, false]);
        expect([d.rota, falaDeSaude(semSorteio(d.corpo))]).toEqual([d.rota, null]);
      }
    });

    it('nenhuma rota aceita um campo que a tela não manda: volta o nome dele, e nada é gravado', async () => {
      // Na página, o link vem antes do corpo: sem um que valha, não se diz mais nada.
      await pedir(c.presidente, 'POST /saude-trabalho/pessoas/:id/extintor', { vai: [c.gente.carla], corpo: { pedido: randomUUID() } });
      const codigo = codigoDaMensagem();
      const antes = await gravado();
      for (const rota of ROTAS.filter((r) => r.startsWith('POST'))) {
        const corpo = rota.includes('/papel/') ? envio({ cid: 'M54' }, FOTO) : { cid: 'M54' };
        const daPagina = DA_PAGINA.includes(rota);
        const quem = daPagina ? null : c.presidente;
        const vai = rota.includes(':grupo') ? ['cozinha'] : rota.includes(':loja') ? [banco.centro.id] : [daPagina ? codigo : c.gente.dora, 'treino', randomUUID()];
        const { status, corpo: r } = await pedir(quem, rota, { vai, corpo });
        expect([rota, status, r.code, r.message]).toEqual([rota, 400, 'CORPO_INVALIDO', expect.stringContaining('Campo que a tela não manda: "cid".')]);
      }
      for (const rota of ['GET /saude-trabalho', 'GET /saude-trabalho/marcar'])
        expect((await pedir(c.presidente, rota, { consulta: { diagnostico: 'x' } })).corpo).toMatchObject({ code: 'CORPO_INVALIDO', message: expect.stringContaining('"diagnostico"') });
      // Junto dos campos certos, também: não há onde escrever sobre o exame, nem mandar a foto dele.
      const exame = { dia: HOJE_DO_DESENHO, tipo: 'rotina', pode: true };
      for (const [campo, valor] of Object.entries({ motivo: 'x', observacao: 'x', arquivo: 'x', resultado: 'apto', restricao: 'x' }))
        expect((await pedir(c.presidente, 'POST /saude-trabalho/pessoas/:id/exame', { vai: [c.gente.dora], corpo: { ...exame, ...toque(), [campo]: valor } })).corpo.message).toBe(`Campo que a tela não manda: "${campo}".`);
      expect((await pedir(c.presidente, 'POST /saude-trabalho/pessoas/:id/papel/:que/:linha', { vai: [c.gente.dora, 'exame', randomUUID()], corpo: envio({}, FOTO) })).corpo.code).toBe('ANOTACAO_NAO_ENCONTRADA');
      expect(await gravado()).toBe(antes);
    });

    it('a foto desce como arquivo, com o nome do que ela é, e a grande demais diz o que fazer', async () => {
      const { teo } = c.gente;
      const { versao } = (await pedir(c.presidente, 'GET /saude-trabalho/pessoas/:id', { vai: [teo] })).corpo;
      const { anotacao } = (await pedir(c.presidente, 'POST /saude-trabalho/pessoas/:id/treino', { vai: [teo], corpo: { treino: 'moedor', dia: HOJE_DO_DESENHO, ensinou: 'Rafael', ...toque(versao) } })).corpo;
      const mandar = (bytes: Buffer) => pedir(c.presidente, 'POST /saude-trabalho/pessoas/:id/papel/:que/:linha', { vai: [teo, ...anotacao.split('/')], corpo: envio({}, bytes, 'IMG_0001.png') });
      expect(await mandar(Buffer.alloc(10 * 1024 * 1024 + 1))).toMatchObject({ status: 413, corpo: { code: 'VENCIMENTO_ARQUIVO_GRANDE', message: expect.stringMatching(/10 MB/) } });
      const { gaveta } = (await mandar(FOTO)).corpo;
      const papel = gaveta.treinos.flatMap((x: any) => x.botoes).find((b: any) => b.fazer === 'ver_papel').alvo;
      const r = await chamar(c.presidente, 'GET /saude-trabalho/pessoas/:id/papel/:papel', { vai: [teo, papel] });
      expect(Buffer.from(await r.arrayBuffer()).equals(FOTO)).toBe(true);
      expect(['content-type', 'content-disposition', 'x-content-type-options', 'cache-control'].map((k) => r.headers.get(k))).toEqual([
        'image/png', `attachment; filename="treino do moedor 2027-02-23.png"; filename*=UTF-8''treino%20do%20moedor%202027-02-23.png`, 'nosniff', 'no-store',
      ]);
    });

    it('as respostas que o roteiro de tela usa são as daqui (GRAVAR_RESPOSTAS=1 grava)', async () => {
      await gravarRespostas(banco, { pedir, envio, foto: FOTO, sessaoDe, codigoDaMensagem }, c);
    });

    it('a trilha da Auditoria conta quem fez o quê e quando: nunca o que o papel do exame diz, nem nada da saúde de alguém', async () => {
      await umaVolta(c.presidente);
      const linhas = await q(`select acao, detalhe from audit_log where tenant_id = any($1::uuid[]) and acao like 'saude_trabalho_%'`, [[T, T2]]);
      const acoes = [...new Set(linhas.map((x) => x.acao.replace('saude_trabalho_', '')))].sort();
      expect(acoes).toEqual(expect.arrayContaining(['ajustes', 'clinica', 'confirmou', 'datas', 'desfez', 'entrega', 'exame', 'extintor', 'funcoes', 'grupo', 'marcar', 'mudanca', 'papel', 'pedir', 'treino', 'trocar']));
      for (const { acao, detalhe } of linhas) {
        const texto = semSorteio(detalhe);
        expect([acao, falaDeSaude(texto), DIZ_QUEM_ESTA_APTO.test(texto), /pode trabalhar/i.test(texto)]).toEqual([acao, null, false, false]);
        // O motivo que aparece é o da troca de uma peça: furou, rasgou, gastou.
        expect([acao, Object.keys(detalhe).filter((k) => /pode|resultado|motivo|observ/i.test(k))]).toEqual([acao, acao === 'saude_trabalho_trocar' ? ['motivo'] : []]);
      }
    });
  });
}
