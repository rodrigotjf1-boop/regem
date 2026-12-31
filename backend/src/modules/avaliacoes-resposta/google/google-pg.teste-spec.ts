import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { AGORA, recusaDe, type BancoDasAvaliacoes, type QuemMexe } from '../banco-das-avaliacoes.teste-spec';
import { CLIENTE, GoogleDeMentira, RECUSA, SEGREDO, type AvaliacaoLa } from './google-de-mentira.teste-spec';
import { GoogleLeituraRotina } from './google-leitura.rotina';
import { GoogleLigacaoService } from './google-ligacao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O GOOGLE contra o banco (e um Google de mentira): ligar cada loja, ler, tirar o que saiu de lá e o que tem prazo, e desligar.

const PERFIL = 'accounts/11/locations/21';
const DO_NORTE = 'accounts/11/locations/22';
const MIN = 60_000;

export function provaDoGoogle(banco: BancoDasAvaliacoes): void {
  const { T } = banco;
  let quem: QuemMexe;
  let g: GoogleDeMentira;
  let ligacao: GoogleLigacaoService;
  let rotina: GoogleLeituraRotina;
  let avisos: string[];

  const nova = (reviewId: string, quando: string, o: Partial<AvaliacaoLa> = {}): AvaliacaoLa => ({
    reviewId, starRating: 'TWO', comment: 'Esperei demais.', createTime: quando, updateTime: quando, reviewer: { displayName: 'Nome de Quem Avaliou' }, ...o,
  });
  const linhaDoGoogle = async (loja: string) => (await banco.q(`select * from avaliacao_google where unidade_id = $1`, [loja]))[0];
  const doGoogle = () => banco.q(`select * from avaliacao_externa where tenant_id = $1 and lugar = 'google' order by externo_id`, [T]);
  /** A pessoa vai à página do Google e volta com o que ele mandou. */
  const irEVoltar = async (u: AuthUser, lojaId: string, volta: Record<string, string> = { code: 'codigo-bom' }) => {
    const url = new URL((await ligacao.ligar(u, lojaId)).url);
    g.desafio = url.searchParams.get('code_challenge');
    return { state: url.searchParams.get('state')!, ...volta };
  };
  const ligar = async (lojaId = banco.centro.id) => ligacao.concluir(quem.presidente, await irEVoltar(quem.presidente, lojaId));
  const volta = (em = AGORA.getTime()) => rotina.volta(em, T);

  describe('o Google', () => {
    beforeEach(async () => {
      Object.assign(process.env, { GOOGLE_AVALIACOES: '1', GOOGLE_AVALIACOES_CLIENT_ID: CLIENTE, GOOGLE_AVALIACOES_CLIENT_SECRET: SEGREDO });
      quem = await banco.quemMexe();
      g = new GoogleDeMentira();
      ligacao = new GoogleLigacaoService(banco.db, banco.auditoria());
      ligacao.google.buscar = g.buscar;
      rotina = new GoogleLeituraRotina(banco.db, ligacao);
      avisos = [];
      jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: any) => void avisos.push(String(m)));
    });
    afterEach(() => {
      jest.restoreAllMocks();
      delete process.env.GOOGLE_AVALIACOES;
      // Nada do que se escreveu no log leva o acesso, o segredo ou o que o cliente disse.
      expect(avisos.join('\n')).not.toMatch(/renovacao-de-mentira|acesso-de-uma-hora|segredo-de-mentira|Nome de Quem|Esperei demais/);
    });

    describe('enquanto o Google não libera', () => {
      it('sem a chave ou sem a credencial, a tela diz que espera, a lista sai com os outros e ninguém liga', async () => {
        await banco.deFora('ifood', banco.centro, 2, 'Veio frio.', ['2027-01-13', '20:00']);
        for (const tirar of ['GOOGLE_AVALIACOES', 'GOOGLE_AVALIACOES_CLIENT_ID']) {
          const antes = process.env[tirar];
          delete process.env[tirar];
          const t = await banco.avaliacoes().tela(quem.presidente, null);
          expect([t.leituras.google, t.total]).toEqual([{ situacao: 'esperando', lojas: [], parada: false }, 1]);
          await recusaDe(ligacao.ligar(quem.presidente, banco.centro.id), 'GOOGLE_ESPERANDO');
          process.env[tirar] = antes;
        }
        expect(g.pedidos).toHaveLength(0);
      });

      it('ligada antes da aprovação, o acesso fica guardado, e a escolha do perfil se faz quando ele liberar', async () => {
        g.recusar = { parte: 'mybusinessaccountmanagement', com: RECUSA.cotaZero };
        const v = await ligar();
        expect(v).toMatchObject({ ligada: true, situacao: 'escolher', mensagem: expect.stringMatching(/ainda não liberou/) });
        expect((await banco.avaliacoes().tela(quem.presidente, null)).leituras.google.situacao).toBe('esperando');
        await recusaDe(ligacao.perfis(quem.presidente, banco.centro.id), 'GOOGLE_ESPERANDO');
        g.recusar = null;
        expect((await ligacao.perfis(quem.presidente, banco.centro.id)).perfis).toMatchObject([{ perfil: PERFIL, deOutraLoja: false }]);
        expect((await banco.avaliacoes().tela(quem.presidente, null)).leituras.google.situacao).toBe('liberado');
      });
    });

    describe('ligar', () => {
      it('com um perfil só, já liga; o acesso fica cifrado e não sai em lugar nenhum', async () => {
        const v = await ligar();
        expect(v).toEqual({ ligada: true, situacao: 'ligada', lojaId: banco.centro.id, loja: 'Loja Centro', mensagem: expect.stringMatching(/Bar do Teste, Centro/) });
        const l = await linhaDoGoogle(banco.centro.id);
        expect([l.situacao, l.perfil, l.perfil_nome, l.ligada_por_nome]).toEqual(['ligada', PERFIL, 'Bar do Teste, Centro', 'Paula Presidente']);
        expect(l.acesso_cifrado).toMatch(/^v1:/);
        expect(l.acesso_cifrado).not.toContain('renovacao');
        const [p] = await banco.q(`select * from avaliacao_google_pedido where tenant_id = $1`, [T]);
        expect(p.verificador_cifrado).toMatch(/^v1:/);
        const t = await banco.avaliacoes().tela(quem.presidente, null);
        expect(t.leituras.google).toEqual({
          situacao: 'liberado',
          lojas: [
            { lojaId: banco.centro.id, loja: 'Loja Centro', situacao: 'ligada', perfil: 'Bar do Teste, Centro', falha: null, lida: null },
            { lojaId: banco.norte.id, loja: 'Loja Norte', situacao: 'desligado', perfil: null, falha: null, lida: null },
          ],
          parada: false,
        });
        const trilha = await banco.trilha('avaliacao_google_ligado', quem.presidente);
        expect(JSON.stringify([v, t, trilha])).not.toMatch(/v1:|renovacao|acesso-de/);
        expect(trilha).toMatchObject([{ loja: banco.centro.id, detalhe: { perfil: 'Bar do Teste, Centro' } }]);
      });

      it('com mais de um, o presidente escolhe; o de outra loja não serve, e um inventado também não', async () => {
        g.locais['accounts/11'].push({ name: 'locations/22', title: 'Bar do Teste, Norte' });
        expect(await ligar()).toMatchObject({ situacao: 'escolher', mensagem: 'Falta dizer qual é o perfil da Loja Centro.' });
        const lista = await ligacao.perfis(quem.presidente, banco.centro.id);
        expect([lista.atual, lista.perfis.map((p) => [p.perfil, p.deOutraLoja])]).toEqual([null, [[PERFIL, false], [DO_NORTE, false]]]);
        await recusaDe(ligacao.escolher(quem.presidente, { lojaId: banco.centro.id, perfil: 'accounts/99/locations/99' }), 'PERFIL_INVALIDO');
        await recusaDe(ligacao.escolher(quem.presidente, { lojaId: banco.centro.id, perfil: 'qualquer coisa' }), 'PERFIL_INVALIDO');
        expect(await ligacao.escolher(quem.presidente, { lojaId: banco.centro.id, perfil: PERFIL })).toMatchObject({ ligada: true, perfil: 'Bar do Teste, Centro' });
        // Para a outra loja sobra um só: ele já entra sozinho.
        expect(await ligar(banco.norte.id)).toMatchObject({ situacao: 'ligada', loja: 'Loja Norte' });
        expect((await linhaDoGoogle(banco.norte.id)).perfil).toBe(DO_NORTE);
        await recusaDe(ligacao.escolher(quem.presidente, { lojaId: banco.norte.id, perfil: PERFIL }), 'PERFIL_DE_OUTRA_LOJA');
      });

      it('só o presidente, só na empresa dele, e a peça desligada recusa antes de tudo', async () => {
        for (const u of [quem.gerente, quem.supervisora]) {
          await recusaDe(ligacao.ligar(u, banco.centro.id), 'SO_PRESIDENTE');
          await recusaDe(ligacao.desligar(u, banco.centro.id), 'SO_PRESIDENTE');
        }
        const deFora = await banco.usuario(banco.T2, 'Outra Presidente', 'presidente', null);
        await recusaDe(ligacao.ligar(deFora, banco.centro.id), 'LOJA_NAO_ENCONTRADA');
        const antes = process.env.AVALIACOES_COM_RESPOSTA;
        delete process.env.AVALIACOES_COM_RESPOSTA;
        await recusaDe(ligacao.ligar(quem.presidente, banco.centro.id), 'AVALIACOES_INDISPONIVEL');
        process.env.AVALIACOES_COM_RESPOSTA = antes;
        expect(await banco.q(`select 1 from avaliacao_google_pedido where tenant_id = any($1::uuid[])`, [[T, banco.T2]])).toHaveLength(0);
      });

      it('a volta vale uma vez, em 10 minutos e só para quem começou', async () => {
        const boa = await irEVoltar(quem.presidente, banco.centro.id);
        const socia = await banco.usuario(T, 'Outra Presidente', 'presidente', null);
        expect(await ligacao.concluir(socia, boa)).toMatchObject({ ligada: false });
        expect(await ligacao.concluir(quem.presidente, { ...boa, state: 'curto' })).toMatchObject({ ligada: false });
        expect(await ligacao.concluir(quem.presidente, boa)).toMatchObject({ ligada: true });
        expect(await ligacao.concluir(quem.presidente, boa)).toMatchObject({ ligada: false, mensagem: expect.stringMatching(/já terminou/) });
        const velha = await irEVoltar(quem.presidente, banco.norte.id);
        jest.setSystemTime(AGORA.getTime() + 11 * MIN);
        expect(await ligacao.concluir(quem.presidente, velha)).toMatchObject({ ligada: false, mensagem: expect.stringMatching(/10 minutos/) });
        expect(await linhaDoGoogle(banco.norte.id)).toBeUndefined();
      });

      it('quem não autorizou, a permissão desmarcada e a volta de outro endereço não ligam nada, e dizem por quê', async () => {
        const com = async (o: Record<string, string>) => (await ligacao.concluir(quem.presidente, await irEVoltar(quem.presidente, banco.centro.id, o))).mensagem;
        expect(await com({ error: 'access_denied' })).toBe('Você não autorizou no Google. Nada foi ligado.');
        expect(await com({ code: 'codigo-bom', iss: 'https://outro.example' })).toMatch(/não veio do Google/);
        expect(await com({ code: 'codigo-ruim' })).toMatch(/não aceita mais o acesso/);
        g.escopo = 'openid';
        expect(await com({ code: 'codigo-bom' })).toMatch(/Faltou marcar a permissão/);
        expect(await linhaDoGoogle(banco.centro.id)).toBeUndefined();
      });
    });

    describe('ler', () => {
      it('põe na lista as dos últimos 30 dias, na loja certa, sem o nome de ninguém', async () => {
        g.avaliacoes[PERFIL] = [
          nova('a', '2027-01-13T23:00:00Z'), nova('b', '2027-01-10T23:00:00Z', { starRating: 'FIVE', comment: undefined }), nova('velha', '2026-12-01T23:00:00Z'),
        ];
        await ligar();
        expect(await volta()).toEqual({ lidas: 1 });
        const t = await banco.avaliacoes().tela(quem.presidente, null);
        expect(t.itens.map((x) => [x.lugar, x.loja, x.nota, x.texto, x.pedido, x.sit, x.prazo])).toEqual([
          ['google', 'Loja Centro', 2, 'Esperei demais.', null, 'responder', ''], ['google', 'Loja Centro', 5, null, null, 'responder', ''],
        ]);
        expect(t.leituras.google.lojas[0].lida).toEqual({ dia: '2027-01-14', hora: '10:00' });
        expect(JSON.stringify(await doGoogle())).not.toContain('Nome de Quem');
      });

      it('cada loja é lida de meia em meia hora, e duas instâncias não a leem juntas', async () => {
        await ligar();
        g.pedidos.length = 0;
        const outra = new GoogleLeituraRotina(banco.db, ligacao);
        const r = await Promise.all([volta(), outra.volta(AGORA.getTime(), T)]);
        expect(r.reduce((t, x) => t + x.lidas, 0)).toBe(1);
        expect(await volta(AGORA.getTime() + 29 * MIN)).toEqual({ lidas: 0 });
        expect(await volta(AGORA.getTime() + 31 * MIN)).toEqual({ lidas: 1 });
        expect(g.pedidosA('/reviews')).toHaveLength(2);
      });

      it('a apagada lá sai daqui; a leitura que não trouxe nenhuma não apaga nada', async () => {
        g.avaliacoes[PERFIL] = [nova('a', '2027-01-13T23:00:00Z'), nova('b', '2027-01-12T23:00:00Z')];
        await ligar();
        await volta();
        g.avaliacoes[PERFIL].shift();
        await volta(AGORA.getTime() + 31 * MIN);
        expect((await doGoogle()).map((x) => x.externo_id)).toEqual(['b']);
        g.avaliacoes[PERFIL] = [];
        await volta(AGORA.getTime() + 62 * MIN);
        expect((await doGoogle()).map((x) => x.externo_id)).toEqual(['b']);
      });

      it('fora do ar, a lista fica como estava e nada vira respondida; com a autorização tirada, a tela pede para ligar de novo', async () => {
        g.avaliacoes[PERFIL] = [nova('a', '2027-01-13T23:00:00Z')];
        await ligar();
        await volta();
        g.recusar = { parte: '/reviews', com: RECUSA.fora };
        expect(await volta(AGORA.getTime() + 31 * MIN)).toEqual({ lidas: 0 });
        let l = await linhaDoGoogle(banco.centro.id);
        expect([l.situacao, l.falha, new Date(l.lida_em).toISOString()]).toEqual(['ligada', 'fora', AGORA.toISOString()]);
        expect((await doGoogle()).map((x) => x.no_lugar)).toEqual(['aberta']);
        g.recusar = null;
        g.aceita = false;
        await volta(AGORA.getTime() + 62 * MIN);
        l = await linhaDoGoogle(banco.centro.id);
        expect([l.situacao, l.falha]).toEqual(['caiu', 'acesso']);
        await recusaDe(ligacao.perfis(quem.presidente, banco.centro.id), 'GOOGLE_CAIU');
        // Ligada de novo, com o mesmo perfil, volta a ler e o que já se tinha continua.
        expect(await ligar()).toMatchObject({ situacao: 'ligada' });
        expect(await doGoogle()).toHaveLength(1);
      });

      it('a loja que falha não para a outra', async () => {
        g.locais['accounts/11'].push({ name: 'locations/22', title: 'Bar do Teste, Norte' });
        g.avaliacoes[DO_NORTE] = [nova('n', '2027-01-13T23:00:00Z')];
        await ligar();
        await ligacao.escolher(quem.presidente, { lojaId: banco.centro.id, perfil: PERFIL });
        await ligar(banco.norte.id);
        g.recusar = { parte: 'locations/21/reviews', com: RECUSA.fora };
        expect(await volta()).toEqual({ lidas: 1 });
        expect((await doGoogle()).map((x) => [x.externo_id, x.unidade_id])).toEqual([['n', banco.norte.id]]);
      });

      it('desligada no meio da leitura, o que ela trouxe não fica', async () => {
        g.avaliacoes[PERFIL] = [nova('a', '2027-01-13T23:00:00Z')];
        await ligar();
        g.noMeio = async () => {
          g.noMeio = null;
          await ligacao.desligar(quem.presidente, banco.centro.id);
        };
        expect(await volta()).toEqual({ lidas: 0 });
        expect([await doGoogle(), await linhaDoGoogle(banco.centro.id)]).toEqual([[], undefined]);
      });
    });

    describe('o que tem prazo para sair', () => {
      it('o que se leu do Google sai em 30 dias, mesmo com tudo desligado; o do iFood fica', async () => {
        const [velha, nova30, ifood] = [
          await banco.deFora('google', banco.centro, 2, 'Velha.', ['2026-12-14', '09:00']), await banco.deFora('google', banco.centro, 2, 'Nova.', ['2026-12-16', '09:00']),
          await banco.deFora('ifood', banco.centro, 2, 'Do iFood.', ['2026-12-01', '09:00']),
        ];
        const antes = process.env.AVALIACOES_COM_RESPOSTA;
        delete process.env.AVALIACOES_COM_RESPOSTA;
        delete process.env.GOOGLE_AVALIACOES;
        try {
          await volta();
        } finally {
          process.env.AVALIACOES_COM_RESPOSTA = antes;
        }
        expect([await banco.linhaDe(velha), (await banco.linhaDe(nova30))?.texto, (await banco.linhaDe(ifood))?.texto]).toEqual([undefined, 'Nova.', 'Do iFood.']);
        expect(g.pedidos).toHaveLength(0);
      });

      it('a resposta que o lugar não confirmou em 3 dias volta para a pessoa, com o texto', async () => {
        const mandada = (em: string) => banco.deFora('ifood', banco.centro, 2, 'Veio frio.', ['2027-01-10', '20:00'], { envio_situacao: 'conferindo', envio_texto: 'Desculpe pelo frio.', envio_em: em });
        const [velha, nova3] = [await mandada('2027-01-11T12:00:00Z'), await mandada('2027-01-12T12:00:00Z')];
        await volta();
        expect((await Promise.all([velha, nova3].map((id) => banco.linhaDe(id)))).map((x) => [x.envio_situacao, x.envio_motivo, x.envio_texto, x.versao])).toEqual([
          ['recusada', 'nao_confirmada', 'Desculpe pelo frio.', 2], ['conferindo', null, 'Desculpe pelo frio.', 1],
        ]);
      });
    });

    describe('desligar', () => {
      it('apaga o acesso e as avaliações do Google desta loja, e tira a autorização lá quando ninguém mais a usa', async () => {
        g.locais['accounts/11'].push({ name: 'locations/22', title: 'Bar do Teste, Norte' });
        g.avaliacoes = { [PERFIL]: [nova('a', '2027-01-13T23:00:00Z')], [DO_NORTE]: [nova('n', '2027-01-13T23:00:00Z')] };
        await ligar();
        await ligacao.escolher(quem.presidente, { lojaId: banco.centro.id, perfil: PERFIL });
        await ligar(banco.norte.id);
        await volta();
        const ifood = await banco.deFora('ifood', banco.centro, 2, 'Veio frio.', ['2027-01-13', '20:00']);
        expect(await ligacao.desligar(quem.presidente, banco.centro.id)).toMatchObject({ ligada: false });
        expect([(await doGoogle()).map((x) => x.externo_id), g.aceita, !!(await banco.linhaDe(ifood))]).toEqual([['n'], true, true]);
        await ligacao.desligar(quem.presidente, banco.norte.id);
        expect([await doGoogle(), g.aceita]).toEqual([[], false]);
        // De novo, não há o que desligar, e a trilha não repete.
        await ligacao.desligar(quem.presidente, banco.norte.id);
        expect(await banco.trilha('avaliacao_google_desligado', quem.presidente)).toHaveLength(2);
      });
    });
  });
}
