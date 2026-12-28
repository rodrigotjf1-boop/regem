import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { FOTO, HOJE, LojaDeTeste, PIN, PIN_ERRADO, abrirALoja, comOMister, em, insere, novo, recusa, umServidor, umaNota } from './a-loja-de-teste.teste-spec';
import { semearAsCameras } from './as-cameras-do-desenho.teste-spec';
import { comPerfil, correioDeMentira, naHoraDoCaso, oCaso, oCelular, semAparelho } from './caso-de-teste.teste-spec';
import type { CasoDoPresidente } from './casos-leitura.service';
import type { MudarCamerasDto } from './dto/cameras.dto';
import type { NovoCasoDto, PassoFeitoDto } from './dto/casos.dto';
import * as lida from './folha-lida';
import { noDesenho } from './prototipo.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS QUE A TELA RECEBE das câmeras, da folha e do vazamento (CD2 e CD3): as duas lojas do protótipo e o celular furtado, do começo ao fim,
// cada passo dado pelo serviço de verdade. O roteiro de tela (`frontend/roteiros/cameras-e-vazamento.mjs`) responde no lugar do servidor com o que
// está guardado aqui, e nada além. A cada rodada esta prova confere que os campos continuam os mesmos; para gravar de novo, ver
// `common/respostas-do-roteiro.teste-spec.ts`. O dia é sempre o do protótipo (`HOJE`): o relógio da máquina não entra em conta nenhuma (ERR-2070).

/** O contato do advogado. Nem o número nem o endereço existem. */
const DO_ADVOGADO = { escritorio: 'Dr. Reis', whatsapp: '(11) 90000-0021', email: 'reis@exemplo.test' };

export function provaDasRespostasDasCameras(url: () => string): void {
  describe('as respostas que o roteiro das câmeras e do vazamento usa', () => {
    const doRoteiro = respostasDoRoteiro('cameras-e-vazamento-respostas.json');
    let l: LojaDeTeste;
    let correio: ReturnType<typeof correioDeMentira>;
    beforeAll(async () => {
      l = await abrirALoja(url());
      correio = correioDeMentira();
      correio.limpar();
      await insere(l.pool, 'usuario_distribuicao', { nome: 'Pessoa da DMS', email: `a-${randomUUID()}@exemplo.test`, senha_hash: 'x', perfil: 'diretoria' });
    });
    afterAll(async () => {
      correio?.fechar();
      await l?.q(`delete from usuario_distribuicao where nome = 'Pessoa da DMS'`);
      await l?.fechar();
    });
    afterEach(() => correio.limpar());

    describe('as câmeras e a folha', () => {
      const ver = (u: AuthUser = l.paulo, unidade: string | null = null, lojaId?: string, agora = HOJE) => l.cameras.ver(u, unidade, lojaId, agora);
      const mudar = (lojaId: string, versao: number, d: Partial<MudarCamerasDto> = {}, agora = HOJE) =>
        l.cameras.mudar(
          l.paulo, null,
          { lojaId, versao, tem: true, cameras: [], quem: [], placas: [], guardaDias: null, som: null, avisoDocumentoId: null, ...d } as MudarCamerasDto, agora,
        );
      const SALAO = { lugar: 'salao' as const, mostra: 'Mesas e entrada', pegaPorta: false };

      it('antes de alguém responder, as duas lojas do protótipo, e o que o servidor não guarda', async () => {
        doRoteiro('hoje', '2027-05-19');
        doRoteiro('cameras · ninguém respondeu', await ver());
        doRoteiro('cameras · gerente, ninguém respondeu', await ver(l.marina, l.CENTRO));
        doRoteiro('cameras · gerente, sem loja', await ver(l.marina, null));
        // A linha das câmeras em "A sua parte", da gerência: a que leva à parte Câmeras, e a que já abre o acerto.
        doRoteiro('lista · gerente, câmeras sem resposta', await l.leitura.listar(l.marina, l.CENTRO, {}, HOJE));

        // Uma na cidade em que a placa é lei, a outra onde ainda falta confirmar.
        for (const [unidade_id, end_cidade] of [[l.NORTE, 'São Paulo'], [l.CENTRO, 'Campinas']]) await insere(l.pool, 'cardapio_config', { tenant_id: l.T, unidade_id, token: randomUUID(), end_cidade, end_estado: 'SP' });
        await insere(l.pool, 'documento_controlado', { tenant_id: l.T, unidade_id: null, tipo: 'comunicado', titulo: 'Aviso das câmeras', estado: 'vigente', publicado_em: em('2027-05-01', '10:00') });
        await semearAsCameras(l);
        doRoteiro('cameras · norte', await ver());
        doRoteiro('cameras · centro', await ver(l.paulo, null, l.CENTRO));
        doRoteiro('cameras · gerente', await ver(l.marina, l.CENTRO));
        doRoteiro('lista · gerente, câmeras para acertar', await l.leitura.listar(l.marina, l.CENTRO, {}, HOJE));

        doRoteiro('recusa · lugar íntimo', await recusa(mudar(l.CENTRO, 1, { cameras: [{ lugar: 'outro', nome: 'Vestiário', pegaPorta: false }] })));
        doRoteiro('recusa · endereço de câmera', await recusa(mudar(l.CENTRO, 1, { quem: [{ papel: 'instalou', nome: 'Beto, senha 1234' }] })));
        doRoteiro('recusa · câmeras mudaram', await recusa(mudar(l.CENTRO, 0)));
      });

      it('a folha: antes e depois de conferir, um ano depois, e quando uma parte dela não respondeu', async () => {
        const COPIA = noDesenho<Record<'centro' | 'norte', [string, string]>>('COPIA');
        await umServidor(l, l.T, l.CENTRO, em(...COPIA.centro));
        await umServidor(l, l.T, l.NORTE, em(...COPIA.norte));
        for (const [n, [loja, dia]] of ([[l.CENTRO, '2027-04-10'], [l.CENTRO, '2027-04-22'], [l.CENTRO, '2027-05-03'], [l.NORTE, '2027-04-15']] as const).entries()) await umaNota(l, 900 + n, loja, em(dia, '12:00'));
        await insere(l.pool, 'contador', { tenant_id: l.T, nome: 'Rita Lopes', whatsapp: '5511900000031' });
        const folha = (u = l.paulo, agora = HOJE) => l.folha.ver(u, agora);
        const antes = await folha();
        doRoteiro('folha · nunca', antes);
        doRoteiro('recusa · folha mudou', await recusa(l.folha.conferir(l.paulo, { visto: 'a'.repeat(32) }, HOJE)));
        doRoteiro('conferi da folha', await l.folha.conferir(l.paulo, { visto: antes.visto }, HOJE));
        doRoteiro('folha · conferida', await folha());
        doRoteiro('folha · um ano depois', await folha(l.paulo, em('2028-05-10', '09:00')));
        const espioes = (['lerCopias', 'lerNotas'] as const).map((f) => jest.spyOn(lida, f).mockRejectedValueOnce(Object.assign(new Error('demorou'), { code: '57014' })));
        try {
          doRoteiro('folha · sem a cópia e as notas', await folha());
        } finally {
          for (const e of espioes) e.mockRestore();
        }
        doRoteiro('recusa · só o presidente', await recusa(folha(l.marina)));
      });

      it('cada acerto, pelo primeiro da lista, até as duas ficarem certas; a pergunta que volta em 6 meses; e o que a loja muda', async () => {
        const daLoja = async (lojaId: string, agora = HOJE) => ver(l.paulo, null, lojaId, agora);
        const acertar = async (lojaId: string) => {
          const [a] = (await daLoja(lojaId)).loja!.acertar;
          const d = { lojaId, tipo: a.tipo, alvo: a.alvo ?? undefined, dias: a.dias ?? undefined, feitoEm: '2027-05-19' };
          return l.cameras.acertar(l.paulo, null, d as any, a.tipo === 'virei' ? { buffer: FOTO } : undefined, HOJE);
        };
        doRoteiro('acerto', await acertar(l.NORTE));
        doRoteiro('cameras · norte, virada', await daLoja(l.NORTE));
        for (const nome of ['norte, sem o técnico', 'norte, 30 dias', 'norte, certa']) {
          await acertar(l.NORTE);
          doRoteiro(`cameras · ${nome}`, await daLoja(l.NORTE));
        }
        await acertar(l.CENTRO);
        doRoteiro('cameras · centro, certa', await daLoja(l.CENTRO));

        const novembro = em('2027-11-20', '10:00');
        const aPerguntar = await daLoja(l.CENTRO, novembro);
        doRoteiro('cameras · centro, perguntar', aPerguntar);
        doRoteiro('conferi', await l.cameras.conferi(l.paulo, null, { lojaId: l.CENTRO, versao: aPerguntar.loja!.versao }, novembro));
        doRoteiro('cameras · centro, conferida', await daLoja(l.CENTRO, novembro));

        const versao = async (lojaId: string) => (await daLoja(lojaId)).loja!.versao;
        const aviso = (await daLoja(l.CENTRO)).loja!.opcoes.avisos[0].id;
        const tudoDito = { quem: [{ papel: 'empresa' as const, nome: 'Vigia Boa' }], placas: [{ lugar: 'entrada' as const, postaEm: '2027-05-19' }], guardaDias: 30, som: false };
        doRoteiro('mudar', await mudar(l.CENTRO, await versao(l.CENTRO), { ...tudoDito, cameras: [SALAO, { lugar: 'outro', nome: 'Depósito', pegaPorta: false }], avisoDocumentoId: aviso }));
        doRoteiro('cameras · centro, mudada', await daLoja(l.CENTRO));
        await mudar(l.CENTRO, await versao(l.CENTRO), { tem: false });
        doRoteiro('cameras · centro, sem câmera', await daLoja(l.CENTRO));
        await mudar(l.NORTE, await versao(l.NORTE), { cameras: [SALAO] });
        doRoteiro('cameras · norte, falta dizer', await daLoja(l.NORTE));

        // Na empresa em que só o presidente cuida das câmeras, o gerente recebe a recusa, e nada delas.
        await insere(l.pool, 'dados_ajuste', { tenant_id: l.T, gerente_cameras: false });
        doRoteiro('recusa · câmeras do presidente', await recusa(ver(l.marina, l.CENTRO)));
        await l.q(`delete from dados_ajuste where tenant_id = $1`, [l.T]);
      });
    });

    describe('o caso de vazamento', () => {
      const [NA_HORA, DE_MANHA] = [em('2027-05-18', '22:12'), '2027-05-19'];
      let marina: AuthUser;
      let caio: string;
      /** O id de cada caso, pelo nome que ele tem aqui; e o de cada aparelho. */
      const ids: Record<string, string> = {};
      const aparelhos: Record<string, string> = {};
      const ver = (id: string, u: AuthUser = l.paulo, unidade: string | null = null) => l.casosLeitura.ver(u, unidade, id, HOJE);
      const doPresidente = async (id: string) => (await ver(id)) as CasoDoPresidente;
      const versao = async (id: string): Promise<number> => (await oCaso(l, id)).versao;
      const v = async <D extends object>(id: string, d: D) => ({ versao: await versao(id), ...d });
      /** O caso nasce às 22:12 de 18/05, como no protótipo. */
      const abrir = async (nome: string, d: NovoCasoDto, u: AuthUser = l.paulo, unidade: string | null = null) => {
        const r = await l.casos.abrir(u, unidade, d, NA_HORA);
        await naHoraDoCaso(l, r.id, NA_HORA);
        ids[nome] = r.id;
        return r;
      };
      /** A gaveta como fica depois do passo, com o que acabou de ser gravado às 9h20 de 19/05. */
      const fica = async (nome: string, id: string, u: AuthUser = l.paulo, unidade: string | null = null) => {
        await naHoraDoCaso(l, id, HOJE);
        doRoteiro(`caso · ${nome}`, await ver(id, u, unidade));
      };
      const aparelho = async (nome: string, unidade_id: string, tipo: string): Promise<void> => {
        aparelhos[tipo] = (await insere(l.pool, 'equipamento', { tenant_id: l.T, unidade_id, tipo, nome, token: randomUUID() })).id;
      };
      const passo = async (id: string, d: Omit<PassoFeitoDto, 'versao'>, foto?: Buffer, u: AuthUser = l.paulo, unidade: string | null = null) =>
        l.casos.passo(u, unidade, id, await v(id, d), foto && { buffer: foto }, HOJE);

      beforeAll(async () => {
        marina = comPerfil(l.marina);
        caio = await l.equipe('Caio Moura', l.CENTRO);
        // Os números do protótipo: 1.204 clientes e 318 conversas, 3 delas com alergia. Nenhum telefone daqui existe.
        await l.cliente('Bruna Teles', '11900000003');
        await l.q(`insert into cliente (tenant_id, nome, telefone) select $1, 'Cliente ' || n, '1190001' || lpad(n::text, 4, '0') from generate_series(1, 1203) n`, [l.T]);
        await l.q(
          `insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto)
           select $1, '551190001' || lpad(n::text, 4, '0'), 'entrada', 'text', case when n <= 3 then 'tenho alergia a camarão' else 'oi' end from generate_series(1, 318) n`,
          [l.T],
        );
        await l.candidato('Téo Prado', '11900000032', l.NORTE);
        await l.q(`update candidato set nascimento = '2010-03-02' where tenant_id = $1`, [l.T]);
        await l.q(`update colaborador set pin_hash = 'um' where id = $1`, [l.nilo.colaboradorId]);
      });

      it('antes do primeiro: sem caso nenhum, as escolhas do diálogo, e quem ajuda a decidir', async () => {
        doRoteiro('casos · nenhum', await l.casosLeitura.listar(l.paulo, null, HOJE));
        doRoteiro('casos · gerente, nenhum', await l.casosLeitura.listar(marina, l.CENTRO, HOJE));
        doRoteiro('casos · gerente, sem loja', await l.casosLeitura.listar(marina, null, HOJE));
        doRoteiro('recusa · só da loja', await recusa(l.casosLeitura.listar(l.suporte, null, HOJE)));
        doRoteiro('recusa · caso não encontrado', await recusa(ver(randomUUID())));

        await aparelho('Celular do salão', l.NORTE, 'salao');
        await aparelho('Servidor Norte', l.NORTE, 'servidor_local');
        await aparelho('Balcão 2', l.CENTRO, 'pdv');
        doRoteiro('opcoes · norte', await l.casosLeitura.opcoes(l.paulo, null, l.NORTE, HOJE));
        doRoteiro('opcoes · centro', await l.casosLeitura.opcoes(l.paulo, null, l.CENTRO, HOJE));
        doRoteiro('opcoes · gerente', await l.casosLeitura.opcoes(marina, l.CENTRO, undefined, HOJE));
        doRoteiro('recusa · quem usava saiu', await recusa(l.casos.abrir(l.paulo, null, oCelular({ lojaId: l.NORTE, usavaId: randomUUID() }), NA_HORA)));
        doRoteiro('pin', await l.pin.pagina(l.paulo));
        doRoteiro('pin · sem PIN', await l.pin.pagina(l.sonia));
        doRoteiro('ajustes · sem advogado', await l.ajustes.ver(l.paulo, HOJE));
      });

      it('os casos abertos: o celular furtado, o WhatsApp clonado, a planilha na mesa, a lista na pessoa errada, e os dois da gerente', async () => {
        const furtado = oCelular({ lojaId: l.NORTE, usavaId: l.nilo.colaboradorId, equipamentoId: aparelhos.salao, whatsappNele: true, descricao: 'Levaram da bancada do caixa.' });
        doRoteiro('abrir', await abrir('furtado', furtado));
        doRoteiro('recusa · chave usada', await recusa(l.casos.abrir(l.paulo, null, { ...furtado, como: 'perdido' }, NA_HORA)));
        await abrir('whatsapp', semAparelho('whatsapp', { lojaId: l.NORTE, soubeHora: '21:10' }));
        await abrir('outro', semAparelho('outro', { lojaId: l.CENTRO, soubeHora: '20:30', descricao: 'Uma lista com nome e telefone ficou na mesa do salão.', dados: ['clientes'], quantas: 14 }));
        await abrir('errada', semAparelho('pessoa_errada', { lojaId: l.CENTRO, soubeHora: '19:40', dados: ['clientes', 'equipe'], quantas: 9 }));
        await abrir('do Caio', oCelular({ usavaId: caio, equipamentoId: aparelhos.pdv, como: 'perdido' }), marina, l.CENTRO);
        await abrir('dela', oCelular({ usavaId: l.marina.colaboradorId }), marina, l.CENTRO);
        await l.pedidos.criar(l.paulo, l.CENTRO, novo({ telefone: '11900000003', porOnde: 'loja' }), HOJE);

        doRoteiro('casos', await l.casosLeitura.listar(l.paulo, null, HOJE));
        doRoteiro('casos · gerente', await l.casosLeitura.listar(marina, l.CENTRO, HOJE));
        doRoteiro('lista', await l.leitura.listar(l.paulo, null, {}, HOJE));
        doRoteiro('lista · gerente', await l.leitura.listar(marina, l.CENTRO, {}, HOJE));
        for (const nome of ['whatsapp', 'outro', 'errada']) doRoteiro(`caso · ${nome}`, await ver(ids[nome]));
      });

      it('o celular furtado, do abrir ao guardado', async () => {
        const id = ids.furtado;
        doRoteiro('caso · aberto', await ver(id));
        const vazio = await l.advogado.ver(l.paulo);
        doRoteiro('advogado · vazio', vazio);
        doRoteiro('advogado', await l.advogado.salvar(l.paulo, { ...DO_ADVOGADO, visto: vazio.visto, pin: PIN }));
        doRoteiro('recusa · advogado mudou', await recusa(l.advogado.salvar(l.paulo, { ...DO_ADVOGADO, escritorio: 'Dra. Lins', visto: vazio.visto, pin: PIN })));
        await fica('aberto, com quem ajuda', id);

        doRoteiro('guardado', await l.casos.sessoes(l.paulo, null, id, await v(id, {}), HOJE));
        await fica('sem o Regem', id);
        doRoteiro('recusa · mudou', await recusa(l.casos.sessoes(l.paulo, null, id, { versao: 1 + (await versao(id)) }, HOJE)));
        await l.casos.aparelho(l.paulo, null, id, await v(id, {}), HOJE);
        await fica('aparelho desligado', id);
        doRoteiro('recusa · PIN igual', await recusa(l.casos.pins(l.paulo, null, id, await v(id, {}), HOJE)));
        await l.q(`update colaborador set pin_hash = 'dois' where id = $1`, [l.nilo.colaboradorId]);
        await l.casos.pins(l.paulo, null, id, await v(id, {}), HOJE);
        await fica('PIN trocado', id);
        await passo(id, { passo: 'whatsapp', dia: '2027-05-18', hora: '22:20' });
        await fica('WhatsApp tirado', id);
        await passo(id, { passo: 'chip', dia: DE_MANHA, hora: '08:40' });
        await fica('chip bloqueado', id);
        await l.casos.desmarcar(l.paulo, null, id, await v(id, { passo: 'chip' as const }), HOJE);
        await fica('chip desmarcado', id);
        await passo(id, { passo: 'boletim', dia: DE_MANHA, hora: '09:05', numero: '1234/2027' }, FOTO);
        await fica('boletim feito', id);
        await passo(id, { passo: 'chip', dia: DE_MANHA, hora: '08:45' });
        await passo(id, { passo: 'senhas', dia: DE_MANHA, hora: '09:10' });
        await fica('passos feitos', id);
        await l.casos.fotos(l.paulo, null, id, await v(id, { tem: true }), HOJE);
        await fica('com foto de cliente', id);

        await l.casos.responder(l.paulo, null, id, await v(id, { respostas: { prejudicar: 'sim', saude: 'sim', senha: 'nao' } as any }), HOJE);
        await fica('respondido', id);
        doRoteiro('dms · mandado', await l.casoEnvios.dms(l.paulo, null, id, await v(id, {}), HOJE));
        await fica('DMS avisada', id);
        const c = await doPresidente(id);
        const texto = { porOnde: 'email' as const, texto: c.aoAdvogado, escrito: `enviar ${c.numero}`, pin: PIN };
        doRoteiro('recusa · PIN errado', await recusa(l.casoEnvios.advogado(l.paulo, null, id, await v(id, { ...texto, pin: PIN_ERRADO }), HOJE)));
        doRoteiro('advogado · mandado', await l.casoEnvios.advogado(l.paulo, null, id, await v(id, texto), HOJE));
        await fica('com o advogado', id);
        // O que houve, o aparelho e a loja não se corrigem: o resto vai inteiro, como a tela manda.
        const { foiDia, foiHora, soubeDia, soubeHora, usavaId, equipamentoId, whatsappNele, dados, quantas } = c.fatos;
        const fatos = { foiDia, foiHora, soubeDia, soubeHora, usavaId, equipamentoId, whatsappNele, dados, quantas, descricao: 'Levaram da bancada do caixa, com a loja cheia.' };
        await l.casos.corrigir(l.paulo, null, id, await v(id, fatos), HOJE);
        await fica('corrigido', id);

        const avisei = async (d: object, foto?: Buffer) => l.casos.avisei(l.paulo, null, id, (await v(id, { pessoas: false, anpd: false, dia: DE_MANHA, ...d })) as any, foto && { buffer: foto }, HOJE);
        await avisei({ pessoas: true, receberam: 1167, porOnde: 'whatsapp' }, FOTO);
        await fica('pessoas avisadas', id);
        await avisei({ anpd: true, numero: '2027.000123' });
        await fica('ANPD avisada', id);
        await l.casos.declarei(l.paulo, null, id, await v(id, { dia: DE_MANHA }), { buffer: FOTO }, HOJE);
        await fica('declarado', id);
        await l.casos.completei(l.paulo, null, id, await v(id, { dia: DE_MANHA }), HOJE);
        await fica('guardado', id);
      });

      it('o que não saiu, o que ficou sem resposta, e a conversa que abre no WhatsApp', async () => {
        const id = ids.whatsapp;
        const { aoAdvogado: escrito, numero } = await doPresidente(id);
        const dms = async () => l.casoEnvios.dms(l.paulo, null, id, await v(id, {}), HOJE);
        const aoAdvogado = async (d: object = {}) => l.casoEnvios.advogado(l.paulo, null, id, (await v(id, { porOnde: 'email', texto: escrito, escrito: `enviar ${numero}`, pin: PIN, ...d })) as any, HOJE);
        await insere(l.pool, 'dados_caso_envio', { tenant_id: l.T, caso_id: id, para: 'dms', por_onde: 'email', texto: 'x y z', criado_em: HOJE });
        doRoteiro('recusa · envio em curso', await recusa(dms()));
        await l.semTravas(async (c) => void (await c.query(`delete from dados_caso_envio where caso_id = $1`, [id])));
        delete process.env.RESEND_API_KEY;
        doRoteiro('recusa · e-mail desligado', await recusa(dms()));
        correio.limpar();
        for (const [responde, nome] of [[401, 'não saiu'], ['cai', 'não sei']] as const) {
          correio.responde = responde;
          doRoteiro(`dms · ${nome}`, await dms());
          doRoteiro(`advogado · ${nome}`, await aoAdvogado());
          await naHoraDoCaso(l, id, HOJE);
        }
        const pelaConversa = (texto: string) => aoAdvogado({ porOnde: 'whatsapp', texto, escrito: undefined, pin: undefined });
        doRoteiro('advogado · aberto', await pelaConversa(escrito));
        doRoteiro('advogado · aberto, sem os rascunhos', await pelaConversa('ção '.repeat(600)));
        await fica('whatsapp, com os envios', id);
      });

      it('"Não vou avisar", e quem muda de ideia depois', async () => {
        const id = ids.outro;
        await l.casos.naoAvisar(l.paulo, null, id, await v(id, { motivo: 'A lista voltou na mesma hora, e ninguém de fora leu.', quemAjudou: 'Dr. Reis', pin: PIN }), HOJE);
        await fica('outro, não avisar', id);
        await l.casos.avisei(l.paulo, null, id, await v(id, { pessoas: true, anpd: false, dia: DE_MANHA, receberam: 14, porOnde: 'telefone' as const }), undefined, HOJE);
        await fica('outro, avisou depois', id);
      });

      it('o que a gerência recebe, passo a passo, e quem corta o próprio acesso', async () => {
        const [dela, doCaio] = [ids.dela, ids['do Caio']];
        await fica('gerente, é dela', dela, marina, l.CENTRO);
        doRoteiro('sessoes · quem tocou usava', await l.casos.sessoes(marina, l.CENTRO, dela, await v(dela, {}), HOJE));
        await fica('gerente', doCaio, marina, l.CENTRO);
        await l.casos.aparelho(marina, l.CENTRO, doCaio, await v(doCaio, {}), HOJE);
        await fica('gerente, aparelho desligado', doCaio, marina, l.CENTRO);
        await passo(doCaio, { passo: 'boletim', dia: DE_MANHA, hora: '09:05' }, FOTO, marina, l.CENTRO);
        await fica('gerente, boletim feito', doCaio, marina, l.CENTRO);
        await l.casos.sessoes(l.paulo, null, doCaio, await v(doCaio, {}), HOJE);
        for (const p of ['whatsapp', 'chip', 'senhas'] as const) await passo(doCaio, { passo: p, dia: DE_MANHA, hora: '09:10' }, undefined, marina, l.CENTRO);
        await fica('gerente, passos feitos', doCaio, marina, l.CENTRO);
      });

      it('no fim: as listas, e o computador do servidor, que pede o nome dele', async () => {
        doRoteiro('casos · depois', await l.casosLeitura.listar(l.paulo, null, HOJE));
        await abrir('servidor', oCelular({ lojaId: l.NORTE, aparelho: 'computador', equipamentoId: aparelhos.servidor_local }));
        doRoteiro('caso · servidor', await ver(ids.servidor));
        doRoteiro('recusa · escreva o nome', await recusa(l.casos.aparelho(l.paulo, null, ids.servidor, { versao: 1, nome: 'Servidor' }, HOJE)));
      });

      it('com o WhatsApp ligado ao Mister, a tela diz que o presidente recebe', async () => {
        await comOMister(l, [l.paulo, l.marina], '551190000004', async () => {
          doRoteiro('opcoes · gerente, o presidente recebe', await l.casosLeitura.opcoes(marina, l.CENTRO, undefined, HOJE));
          doRoteiro('ajustes', await l.ajustes.ver(l.paulo, HOJE));
        });
      });
    });
  });
}
