import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { comOPacoteLigado, RESPOSTAS_DO_DESENHO } from './acidente-pg.teste-spec';
import type { BancoDaSaude, CenarioDaSaude } from './banco-da-saude.teste-spec';
import { HOJE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import { CASO_DO_DESENHO, NUMERO_DO_DESENHO } from './loja-do-desenho.teste-spec';
import { envio, FOTO, frases, portaDeTeste, recusadas, rotasDe, toque, type Como, type Dita } from './porta-comum.teste-spec';
import { gravarRespostasDaLoja } from './saude-loja.respostas.teste-spec';
import { DIZ_QUEM_ESTA_APTO, falaDeSaude } from './so-datas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PELA PORTA DA API, a parte "Loja" e os acidentes (fases SS2 e SS3): quem entra em cada rota, a peça desligada, o servidor da loja, uma volta
// por todas com o corpo que a tela manda, e a varredura do que volta. O dado de saúde não tem por onde entrar, e o acidente só aparece a quem
// o vê: o gerente com o ajuste desligado recebe a mesma recusa em todas.

const L = '/saude-trabalho/loja';
const A = '/saude-trabalho/acidentes';
const DA_LOJA = rotasDe('saude-trabalho/loja');
const DO_ACIDENTE = rotasDe('saude-trabalho/acidentes');
const ROTAS = [...DA_LOJA, ...DO_ACIDENTE];
const PIN = '482913';
/** O que quem trabalha na Loja Norte teria na tela dela, e não na do gerente do Centro. */
const DA_OUTRA_LOJA = /.{0,40}(Loja Norte|Caíque|Igor|Luana|Diego|Bruna|Fábio|Paulo).{0,20}/;

export function provaDaPortaDaLoja(banco: BancoDaSaude): void {
  const { q, T } = banco;

  describe('pela porta da API, a loja e os acidentes', () => {
    const porta = portaDeTeste(banco);
    const { chamar, correio, pedir, subir } = porta;
    let c: CenarioDaSaude;

    beforeAll(porta.abrir);
    afterAll(porta.fechar);
    comOPacoteLigado(correio);

    /** As duas lojas do desenho, a Centro também com câmara fria, os PINs, a Célia no escritório e os dias que a Bia ficou fora. */
    beforeEach(async () => {
      c = await banco.lojasDoDesenho();
      for (const u of [c.presidente, c.gerente]) await banco.comPin(u, PIN);
      await banco.whatsapp('cloud');
      await banco.noEscritorio('Célia Contadora');
      await banco.aparelho(banco.centro, 'Câmara fria', 'frio');
      await banco.fora(T, c.gente.bia, '2027-02-23', 2);
    });

    /** Uma volta por todas as rotas, com o corpo que a tela manda. Quem não pode recebe a recusa, que também é resposta. */
    const umaVolta = async (u: AuthUser): Promise<Dita[]> => {
      const ditas: Dita[] = [];
      const faz = async (rota: string, como: Como = {}): Promise<any> => {
        const r = await pedir(u, rota, como);
        ditas.push(r);
        return r.corpo;
      };
      const centro = banco.centro.id;
      const { ana, bia, dora, teo } = c.gente;
      const naLoja = (oque: string, corpo: object, ...ids: string[]) => faz(`POST ${L}/:loja/${oque}`, { vai: [centro, ...ids], corpo });
      const noCaso = (oque: string, corpo: object, ...ids: string[]) => faz(`POST ${A}/:id/${oque}`, { vai: ids, corpo });
      const alvo = (loja: any, fazer: string): string =>
        [...loja.itens.flatMap((x: any) => [...x.gaveta.partes.flatMap((p: any) => p.linhas.flatMap((y: any) => y.botoes)), ...x.gaveta.pe]), ...loja.acoes.linhas.flatMap((x: any) => x.botoes)]
          .find((b: any) => b.fazer === fazer).alvo;

      // A loja, a outra e o PIN.
      const l = await faz(`GET ${L}`, { consulta: { loja: centro } });
      await faz(`GET ${L}`, { consulta: { loja: banco.norte.id } });
      await faz(`GET ${L}/pin`);

      // O programa: revisto, com o papel; a tela velha; e o engano.
      const revisto = () => envio({ feitoEm: '2027-02-22', saudeMental: 'sim', ...toque(l.versao) }, FOTO, 'programa.png');
      const { loja: comPrograma } = await naLoja('programa', revisto());
      await naLoja('programa', revisto());
      await naLoja('programa/:id/desfazer', {}, alvo(comPrograma, 'desfazer_programa'));

      // As ações: anotar, a palavra que não entra, a foto de como ficou e tirar.
      const acao = { oQue: 'Trocar o tapete da entrada', quem: teo, ate: '2027-03-10', pedido: randomUUID() };
      const { anotacao: tapete } = await naLoja('acoes', acao);
      await naLoja('acoes', { ...acao, oQue: 'Ver o atestado dela', pedido: randomUUID() });
      const feita = await naLoja('acoes/:id/feita', envio({ dia: HOJE_DO_DESENHO }, FOTO, 'tapete.png'), tapete);
      await faz(`GET ${L}/:loja/fotos/:foto`, { vai: [centro, alvo(feita.loja, 'ver_foto')] });
      const semAcao = await naLoja('acoes/:id/desfazer', {}, tapete);

      // A pessoa da prevenção: o PIN errado, o certo, o curso e o engano.
      const nomear = () => ({ pessoa: teo, de: semAcao.loja.dialogos.nomear.de, pin: PIN, ...toque(semAcao.loja.versao) });
      await naLoja('nomeacao', { ...nomear(), pin: '111111' });
      const { anotacao: nomeada } = await naLoja('nomeacao', nomear());
      await naLoja('nomeacao/:id/treino', { dia: '2027-02-20' }, nomeada);
      const semNomeada = await naLoja('nomeacao/:id/desfazer', {}, nomeada);

      // As tarefas, o mural, a câmara fria e o texto segurado.
      await naLoja('saida/foto', {});
      await naLoja('saida/todo-dia', { ligado: true });
      await naLoja('vistoria', {});
      const { anotacao: aviso } = await naLoja('mural', toque(semNomeada.loja.versao));
      await naLoja('mural/:id/lembrar', {}, aviso);
      const { anotacao: camara } = await naLoja('camara', { quem: [teo, ana], hora: '11:30', pedido: randomUUID() });
      await naLoja('camara/:id/sairam', {}, camara);
      await naLoja('textos/:id', { decisao: 'publicou' }, alvo(l, 'desistir_texto'));

      // Alguém se machucou: o caso, a ficha, a palavra que não entra, a foto e os dias parados.
      await faz(`GET ${A}/quem`, { consulta: { loja: centro } });
      const abrir = (pessoa: string) => faz(`POST ${A}`, { corpo: { loja: centro, pessoa, dia: CASO_DO_DESENHO.dia, pedido: randomUUID() } });
      const { caso: aberto } = await abrir(bia);
      const { id } = aberto;
      const { caso: comFicha } = await noCaso('ficha', { ...RESPOSTAS_DO_DESENHO, equipamento: 'estava', versao: aberto.versao }, id);
      await noCaso('ficha', { fazia: 'Está de atestado, e a culpa foi dela', versao: comFicha.versao }, id);
      const { caso: comFoto } = await noCaso('foto', envio({}, FOTO, 'fritadeira.png'), id);
      const [foto] = comFoto.ficha.fotos;
      await faz(`GET ${A}/:id/fotos/:foto`, { vai: [id, foto.id] });
      await noCaso('fotos/:foto/tirar', {}, id, foto.id);
      const { caso: comDias } = await noCaso('afastamento', { afastamento: comFoto.dialogos.afastamento[0].id, versao: comFoto.versao }, id);

      // O contador, com o PIN; a tela velha; a cópia; e o número, que fecha o caso.
      const mandar = { texto: comDias.dialogos.mandar.texto, pessoas: comDias.dialogos.mandar.pessoas.map((p: any) => p.id), pin: PIN };
      const { caso: comEle } = await noCaso('mandar', { ...mandar, ...toque(comDias.versao) }, id);
      await noCaso('mandar', { ...mandar, ...toque(aberto.versao) }, id);
      await faz(`GET ${A}/:id/papeis/:papel`, { vai: [id, comEle.papeis[0].chave] });
      const { caso: fechado } = await noCaso('numero', { numero: NUMERO_DO_DESENHO, dia: HOJE_DO_DESENHO, versao: comEle.versao }, id);
      await noCaso('causa', { oQueFalhou: 'O cesto da fritadeira nova prende na borda.', acoes: [{ oQue: 'Treinar a cozinha na fritadeira nova', quem: dora, ate: '2027-03-05' }], ...toque(fechado.versao) }, id);
      await faz(`GET ${A}/:id`, { vai: [id] });
      await noCaso('numero/desfazer', {}, id);

      // Outro, aberto por engano; e a lista.
      const { caso: engano } = await abrir(ana);
      await noCaso('desfazer', {}, engano.id);
      await faz(`GET ${A}`, { consulta: { situacao: 'com_contador', busca: 'bia', loja: centro } });
      await faz(`GET ${A}`);
      return ditas;
    };

    /** O que esta frente gravou, ao todo, aqui e nas peças em que ela entra. */
    const gravado = async (): Promise<number> => {
      const tabelas = ['sst_programa', 'sst_nomeacao', 'sst_mural', 'sst_camara', 'sst_acidente', 'sst_acao', 'sst_foto', 'sst_pin', 'pacote_avulso', 'documento_controlado', 'vencimento_papel', 'comunicado', 'tarefa_def',
        'tarefa_instancia', 'audit_log'];
      const decididos = `(select count(*) from sst_texto where tenant_id = $1 and decisao is not null)`;
      return Number((await q(`select ${[...tabelas.map((x) => `(select count(*) from ${x} where tenant_id = $1)`), decididos].join(' + ')} as n`, [T]))[0].n);
    };
    /** O bastante para o endereço de cada rota: a loja, ou um caso que não existe. */
    const endereco = (rota: string): string[] => [rota.includes(':loja') ? banco.centro.id : randomUUID(), randomUUID()];

    it('quem entra: sem sessão, 401; supervisão, execução e a gerência sem o "Gerenciamento de ponto", 403', async () => {
      expect([DA_LOJA.length, DO_ACIDENTE.length]).toEqual([19, 15]);
      const semPonto = await banco.usuario(T, 'Gerente sem o ponto', 'gerente', banco.centro);
      const perfil = await banco.novo('perfil_acesso', { tenant_id: T, nome: 'Sem o ponto', nivel: 'gerente', permissoes: JSON.stringify({ ...semPonto.permissoes, ponto_gerencial: false }) });
      await q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [semPonto.colaboradorId, perfil]);
      const quem = [null, await banco.usuario(T, 'Sara Supervisora', 'supervisao', banco.centro), await banco.usuario(T, 'Enzo Atendente', 'execucao', banco.centro), semPonto];
      const antes = await gravado();
      for (const rota of ROTAS) expect([rota, ...(await Promise.all(quem.map(async (u) => (await pedir(u, rota, { vai: endereco(rota) })).status)))]).toEqual([rota, 401, 403, 403, 403]);
      expect(await gravado()).toBe(antes);
      await q(`update colaborador set perfil_acesso_id = null where id = $1`, [semPonto.colaboradorId]);
      await q(`delete from perfil_acesso where id = $1`, [perfil]);
    });

    it('desligada, toda rota diz que não está disponível, e nada muda; no servidor da loja, elas não existem', async () => {
      const antes = await gravado();
      delete process.env.SAUDE_E_SEGURANCA;
      try {
        for (const u of [c.presidente, c.gerente])
          for (const rota of ROTAS) {
            const { status, corpo } = await pedir(u, rota, { vai: endereco(rota) });
            expect([rota, status, corpo.code]).toEqual([rota, 409, 'SAUDE_INDISPONIVEL']);
          }
      } finally {
        process.env.SAUDE_E_SEGURANCA = '1';
      }
      expect(await gravado()).toBe(antes);

      process.env.EDGE_MODE = 'true';
      const daLoja = await subir();
      try {
        for (const rota of ROTAS) {
          const { status, corpo } = await pedir(c.presidente, rota, { vai: endereco(rota) }, daLoja);
          expect([rota, status, corpo.message]).toEqual([rota, 404, 'Not Found']);
        }
      } finally {
        delete process.env.EDGE_MODE;
        await daLoja.close();
      }
    });

    it('o presidente passa por todas: só a tela velha, o PIN errado e o que não cabe são recusados, com o motivo', async () => {
      const ditas = await umaVolta(c.presidente);
      expect([...new Set(ditas.map((d) => d.rota))].sort()).toEqual([...ROTAS].sort());
      expect(recusadas(ditas)).toEqual([
        [`POST ${L}/:loja/programa`, 409, 'LOJA_MUDOU'], [`POST ${L}/:loja/acoes`, 400, 'NAO_CABE_NA_FICHA'], [`POST ${L}/:loja/nomeacao`, 403, 'PIN_ERRADO'],
        [`POST ${A}/:id/ficha`, 400, 'NAO_CABE_NA_FICHA'], [`POST ${A}/:id/mandar`, 409, 'CASO_MUDOU'],
      ]);
      // A palavra que não cabe vai só ao lado do campo: nunca na frase, que a tela também manda à telemetria.
      const naoCabe = ditas.filter((d) => d.corpo.code === 'NAO_CABE_NA_FICHA').map((d) => d.corpo);
      expect(naoCabe.map((x) => x.details.palavras)).toEqual([{ oQue: ['atestado'] }, { fazia: ['atestado', 'culpa'] }]);
      for (const x of naoCabe) expect(x.message).not.toMatch(/atestado/i);

      // Os textos: português simples, sem travessão, sem dia escrito como o banco guarda e sem nada da saúde de alguém.
      const certas = ditas.filter((d) => d.corpo.code !== 'NAO_CABE_NA_FICHA');
      const todas = [...new Set(certas.flatMap((d) => frases(typeof d.corpo === 'string' ? null : d.corpo)))];
      expect(todas.length).toBeGreaterThan(200);
      expect(todas.filter((t) => /[—–]|undefined|null|NaN|\[object|\d{4}-\d{2}-\d{2}/.test(t))).toEqual([]);
      expect(todas.filter((t) => DIZ_QUEM_ESTA_APTO.test(t))).toEqual([]);
      for (const d of certas) expect([d.rota, falaDeSaude(semSorteio(d.corpo))]).toEqual([d.rota, null]);
      // "Comunicado" só aparece com o número da comunicação.
      const doCaso = ditas.filter((d) => d.corpo.caso);
      expect(doCaso.map((d) => [/Comunicado em/.test(JSON.stringify(d.corpo)), d.corpo.caso.respostas.numero !== null])).toEqual(doCaso.map((d) => Array(2).fill(d.corpo.caso.respostas.numero !== null)));
    });

    it('a gerência passa pelas mesmas portas, só na loja dela, e não libera o texto segurado', async () => {
      const ditas = await umaVolta(c.gerente);
      expect([...new Set(ditas.map((d) => d.rota))].sort()).toEqual([...ROTAS].sort());
      expect(recusadas(ditas)).toEqual([
        [`GET ${L}`, 404, 'LOJA_NAO_ENCONTRADA'], [`POST ${L}/:loja/programa`, 409, 'LOJA_MUDOU'], [`POST ${L}/:loja/acoes`, 400, 'NAO_CABE_NA_FICHA'], [`POST ${L}/:loja/nomeacao`, 403, 'PIN_ERRADO'],
        [`POST ${L}/:loja/textos/:id`, 403, 'NIVEL'], [`POST ${A}/:id/ficha`, 400, 'NAO_CABE_NA_FICHA'], [`POST ${A}/:id/mandar`, 409, 'CASO_MUDOU'],
      ]);
      for (const d of ditas) expect([d.rota, JSON.stringify(d.corpo).match(DA_OUTRA_LOJA)]).toEqual([d.rota, null]);
    });

    it('com o ajuste desligado, o gerente recebe a mesma recusa em todas as rotas do acidente, sem o caso nem o nome', async () => {
      const { caso } = (await pedir(c.presidente, `POST ${A}`, { corpo: { loja: banco.centro.id, pessoa: c.gente.bia, dia: CASO_DO_DESENHO.dia, pedido: randomUUID() } })).corpo;
      await banco.novo('sst_ajuste', { tenant_id: T, gerente_ve_acidentes: false });
      const antes = await gravado();
      const corpos: Record<string, object> = {
        [`POST ${A}`]: { loja: banco.centro.id, pessoa: c.gente.ana, dia: CASO_DO_DESENHO.dia, pedido: randomUUID() },
        [`POST ${A}/:id/ficha`]: { hora: '21:40', versao: caso.versao }, [`POST ${A}/:id/foto`]: envio({}, FOTO),
        [`POST ${A}/:id/afastamento`]: { afastamento: null, versao: caso.versao },
        [`POST ${A}/:id/mandar`]: { texto: 'O texto conferido', pessoas: [randomUUID()], pin: PIN, ...toque(caso.versao) },
        [`POST ${A}/:id/numero`]: { numero: NUMERO_DO_DESENHO, dia: HOJE_DO_DESENHO, versao: caso.versao },
        [`POST ${A}/:id/causa`]: { oQueFalhou: 'O cesto estava solto', acoes: [], ...toque(caso.versao) },
      };
      const ditas = await Promise.all(DO_ACIDENTE.map((rota) => pedir(c.gerente, rota, { vai: [caso.id, randomUUID()], ...(rota.startsWith('POST') ? { corpo: corpos[rota] ?? {} } : {}) })));
      expect(ditas.map((d) => [d.rota, d.status, d.corpo.code])).toEqual(DO_ACIDENTE.map((rota) => [rota, 403, 'ACIDENTES_FECHADOS']));
      expect(semSorteio(JSON.stringify(ditas))).not.toMatch(/Bia|21:40|fritadeira/i);
      expect(await gravado()).toBe(antes);
      const doGerente = [await pedir(c.gerente, 'GET /saude-trabalho'), await pedir(c.gerente, `GET ${L}`)];
      expect(JSON.stringify(doGerente)).not.toMatch(/acidente:|se machucou|houve um acidente/);
    });

    it('nenhuma rota aceita um campo que a tela não manda: volta o nome dele, e nada é gravado', async () => {
      const { caso } = (await pedir(c.presidente, `POST ${A}`, { corpo: { loja: banco.centro.id, pessoa: c.gente.bia, dia: CASO_DO_DESENHO.dia, pedido: randomUUID() } })).corpo;
      const antes = await gravado();
      for (const rota of ROTAS.filter((r) => r.startsWith('POST'))) {
        const corpo = /\/(programa|feita|foto)$/.test(rota) && !rota.includes('saida') ? envio({ cid: 'M54' }, FOTO) : { cid: 'M54' };
        const { status, corpo: r } = await pedir(c.presidente, rota, { vai: rota.includes(':loja') ? endereco(rota) : [caso.id, randomUUID()], corpo });
        expect([rota, status, r.code, r.message]).toEqual([rota, 400, 'CORPO_INVALIDO', expect.stringContaining('Campo que a tela não manda: "cid".')]);
      }
      for (const rota of [`GET ${L}`, `GET ${A}`, `GET ${A}/quem`])
        expect((await pedir(c.presidente, rota, { consulta: { diagnostico: 'x' } })).corpo).toMatchObject({ code: 'CORPO_INVALIDO', message: expect.stringContaining('"diagnostico"') });
      // Junto dos campos certos, também: não há onde pôr o que o médico disse, o remédio nem a culpa.
      for (const campo of ['diagnostico', 'remedio', 'cid', 'atestado', 'culpado', 'laudo'])
        expect((await pedir(c.presidente, `POST ${A}/:id/ficha`, { vai: [caso.id], corpo: { hora: '21:40', versao: caso.versao, [campo]: 'x' } })).corpo.message).toBe(`Campo que a tela não manda: "${campo}".`);
      expect(await gravado()).toBe(antes);
    });

    it('a foto do lugar desce como arquivo, sem dizer de quem é, e a grande demais diz o que fazer', async () => {
      const { caso } = (await pedir(c.presidente, `POST ${A}`, { corpo: { loja: banco.centro.id, pessoa: c.gente.bia, dia: CASO_DO_DESENHO.dia, pedido: randomUUID() } })).corpo;
      const mandar = (bytes: Buffer) => pedir(c.presidente, `POST ${A}/:id/foto`, { vai: [caso.id], corpo: envio({}, bytes, 'IMG_0001.png') });
      expect(await mandar(Buffer.alloc(10 * 1024 * 1024 + 1))).toMatchObject({ status: 413, corpo: { code: 'VENCIMENTO_ARQUIVO_GRANDE' } });
      const [foto] = (await mandar(FOTO)).corpo.caso.ficha.fotos;
      const r = await chamar(c.presidente, `GET ${A}/:id/fotos/:foto`, { vai: [caso.id, foto.id] });
      expect(Buffer.from(await r.arrayBuffer()).equals(FOTO)).toBe(true);
      expect(['content-type', 'x-content-type-options', 'cache-control'].map((k) => r.headers.get(k))).toEqual(['image/png', 'nosniff', 'no-store']);
      expect(decodeURIComponent(r.headers.get('content-disposition')!)).not.toMatch(/bia|IMG_0001/i);
    });

    it('a trilha: a do acidente só o presidente lê, sem nome nem id da pessoa; nenhuma conta o que aconteceu com alguém', async () => {
      await umaVolta(c.presidente);
      const daqui = await q(`select acao, detalhe, entidade_id::text as de from audit_log where tenant_id = $1 and acao ~ '^(so_presidente_)?saude_trabalho_'`, [T]);
      const PREFIXO = /^(so_presidente_)?saude_trabalho_/;
      expect([...new Set(daqui.map((x) => x.acao.replace(PREFIXO, '')))].sort()).toEqual(
        expect.arrayContaining([
          'acao', 'acao_feita', 'acao_tirada', 'acidente', 'acidente_causa', 'acidente_desfeito', 'acidente_dias', 'acidente_ficha', 'acidente_foto', 'acidente_foto_tirada', 'acidente_mandado', 'acidente_numero',
          'acidente_numero_tirado', 'camara', 'camara_saida', 'foto_da_saida', 'mural', 'mural_lembrete', 'nomeacao', 'nomeacao_desfeita', 'pin_errado', 'programa', 'programa_desfeito', 'saida_todo_dia', 'texto_decidido',
          'treino_da_prevencao', 'vistoria',
        ]),
      );
      for (const { acao, detalhe, de } of daqui) {
        const doAcidente = acao.includes('acidente');
        expect([acao, acao.startsWith('so_presidente_')]).toEqual([acao, doAcidente]);
        const texto = semSorteio(detalhe);
        expect([acao, falaDeSaude(texto), DIZ_QUEM_ESTA_APTO.test(texto)]).toEqual([acao, null, false]);
        if (doAcidente) expect([acao, de, texto.match(/bia|fritadeira|queim|m[ãa]o|upa|2027\.0223/i)]).toEqual([acao, null, null]);
      }
    });

    it('as respostas que o roteiro de tela da loja e dos acidentes usa', () => gravarRespostasDaLoja(banco, porta));
  });
}
