import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { Bancada } from '../mister/quadro/bancada.teste-spec';
import { abrirAChave, recusou, type PortaDeTeste } from './a-porta.teste-spec';
import { IaDoDonoController } from './ia-do-dono.controller';
import { IaDoDonoModule } from './ia-do-dono.module';
import { LigacoesDaIaService } from './ligacoes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SEM A CHAVE, A PORTA NÃO EXISTE (VI-13): todas as rotas do módulo, lidas do próprio código, uma por uma e pelo aplicativo inteiro. A rota nova entra aqui sozinha.

const CODIGO = 'x'.repeat(43), ID = '00000000-0000-4000-8000-000000000001';
const rotas = (): { metodo: string; caminho: string }[] =>
  (Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, IaDoDonoModule) as any[]).flatMap((c) => {
    const raiz = String(Reflect.getMetadata(PATH_METADATA, c) ?? '').replace(/^\/$/, '');
    return Object.getOwnPropertyNames(c.prototype).filter((m) => m !== 'constructor').flatMap((m) => {
      const caminho = Reflect.getMetadata(PATH_METADATA, c.prototype[m]);
      if (caminho === undefined) return [];
      const junto = [raiz, String(caminho).replace(/^\/$/, '')].filter(Boolean).join('/').replace(':codigo', CODIGO).replace(':id', ID);
      return [{ metodo: RequestMethod[Reflect.getMetadata(METHOD_METADATA, c.prototype[m])], caminho: junto.startsWith('.well-known') ? `/${junto}` : `/api/v1/${junto}` }];
    });
  });

export function provaDaPortaFechada(bancada: () => Bancada, porta: () => PortaDeTeste): void {
  describe('sem a chave, a porta não existe', () => {
    let fechar: () => void;
    beforeAll(() => {
      fechar = abrirAChave();
    });
    afterAll(() => fechar());

    const semAChave = async <T>(fazer: () => Promise<T>): Promise<T> => {
      delete process.env.IA_DO_DONO;
      try {
        return await fazer();
      } finally {
        process.env.IA_DO_DONO = '1';
      }
    };

    it('toda rota responde o 404 de um endereço que não existe, com qualquer corpo e com qualquer acesso', async () => {
      const todas = rotas();
      expect(todas).toHaveLength(18);
      await semAChave(async () => {
        for (const { metodo, caminho } of todas) {
          const inventado = `${caminho.slice(0, -4)}nada`;
          for (const cabecalhos of [{}, { authorization: `Bearer ${CODIGO}`, 'content-type': 'application/json' }] as Record<string, string>[]) {
            const corpo = metodo === 'GET' ? undefined : cabecalhos.authorization ? '{"grant_type":"authorization_code"}' : undefined;
            const r = await porta().pedir(metodo, caminho, { cabecalhos, corpo });
            expect([metodo, caminho, r.status, r.corpo?.message]).toEqual([metodo, caminho, 404, `Cannot ${metodo} ${caminho}`]);
            expect([r.cabecalhos.get('www-authenticate'), r.cabecalhos.get('allow')]).toEqual([null, null]);
            const nada = await porta().pedir(metodo, `/api/v1/isto-nao-existe${inventado}`, { cabecalhos, corpo });
            // O mesmo corpo do endereço inventado, fora o caminho.
            expect(Object.keys(r.corpo)).toEqual(Object.keys(nada.corpo));
            expect([nada.status, r.corpo.error]).toEqual([404, nada.corpo.error]);
          }
        }
      });
    }, 60_000);

    it('com a chave, as mesmas rotas passam a responder: nenhuma delas é 404 de endereço que não existe', async () => {
      for (const { metodo, caminho } of rotas()) {
        const r = await porta().pedir(metodo, caminho, { cabecalhos: { 'content-type': 'application/json' }, corpo: metodo === 'GET' ? undefined : '{}' });
        expect([metodo, caminho, String(r.corpo?.message).startsWith('Cannot ')]).toEqual([metodo, caminho, false]);
        // As da tela pedem a sessão, e as da porta, o acesso.
        if (!caminho.startsWith('/.well-known') && !caminho.endsWith('/token')) expect([caminho, r.status]).toEqual([caminho, 401]);
      }
    });

    it('os serviços também se fecham, e no servidor da loja ela não abre nem com a chave', async () => {
      const casa = await bancada().novaCasa(1);
      const servico = bancada().peca(LigacoesDaIaService), tela = bancada().peca(IaDoDonoController);
      await semAChave(async () => {
        expect(await recusou(() => servico.pedir(casa.presidente, { ia: 'claude' }))).toEqual([404, 'NAO_EXISTE']);
        expect(await recusou(() => servico.desligar(casa.presidente, ID))).toEqual([404, 'NAO_EXISTE']);
        expect(await recusou(async () => tela.quadro(casa.presidente))).toEqual([404, 'NAO_EXISTE']);
      });
      process.env.EDGE_MODE = 'true';
      try {
        expect(await recusou(async () => tela.quadro(casa.presidente))).toEqual([404, 'NAO_EXISTE']);
        expect((await porta().pedir('GET', '/.well-known/oauth-authorization-server/api/v1/conector')).status).toBe(404);
      } finally {
        delete process.env.EDGE_MODE;
      }
    });
  });
}
