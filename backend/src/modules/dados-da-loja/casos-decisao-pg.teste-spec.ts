import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FOTO, HOJE, LojaDeTeste, PIN, PIN_ERRADO, abrirALoja, celular, codigo, em, insere } from './a-loja-de-teste.teste-spec';
import { LINHA_DO_CASO, correioDeMentira, eventosDoCaso, haPouco, oCaso, oCelular, semAparelho, semCasos } from './caso-de-teste.teste-spec';
import type { CasoDoPresidente } from './casos-leitura.service';
import type { CorrigirCasoDto, JaAviseiDto, MandarAoAdvogadoDto, NovoCasoDto, SalvarAdvogadoDto } from './dto/casos.dto';
import { semEspacos, textoDoPdf } from './texto-do-pdf.teste-spec';
import { GRUPOS, SEM_ALCANCE } from './vazamento.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SE VAZAR, com o banco (CD3), do que é só do presidente: as perguntas, a decisão, os avisos, a correção, o que sai da loja (a DMS e o advogado) e o
// registro de 5 anos. O e-mail é de mentira, e nenhum endereço daqui existe.

export function provaDaDecisao(url: () => string): void {
  describe('se vazar: a decisão, os avisos e o registro', () => {
    let l: LojaDeTeste;
    let correio: ReturnType<typeof correioDeMentira>;
    const DIRETORIA = [`a-${randomUUID()}@exemplo.test`, `b-${randomUUID()}@exemplo.test`];
    beforeAll(async () => {
      l = await abrirALoja(url());
      correio = correioDeMentira();
      for (const [email, perfil] of [[DIRETORIA[0], 'diretoria'], [DIRETORIA[1], 'diretoria'], [`c-${randomUUID()}@exemplo.test`, 'tecnico']]) {
        await insere(l.pool, 'usuario_distribuicao', { nome: 'Pessoa da DMS', email, senha_hash: 'x', perfil });
      }
    });
    afterAll(async () => {
      correio?.fechar();
      await l?.q(`delete from usuario_distribuicao where nome = 'Pessoa da DMS'`);
      await l?.fechar();
    });
    beforeEach(async () => {
      correio.limpar();
      await semCasos(l);
      await l.q(`delete from advogado where tenant_id = $1`, [l.T]);
      await l.q(`delete from governo_ajuste where tenant_id = $1`, [l.T]);
      await l.q(`update colaborador set email = null where id = $1`, [l.paulo.colaboradorId]);
    });

    const abrir = (d: Partial<NovoCasoDto> = {}, agora = HOJE) => l.casos.abrir(l.paulo, null, oCelular({ lojaId: l.CENTRO, ...d }), agora);
    /** Com a hora de verdade: o envio leva a do banco, e a repetição só vale por 10 minutos. */
    const agoraMesmo = (d: Partial<NovoCasoDto> = {}) => l.casos.abrir(l.paulo, null, haPouco({ lojaId: l.CENTRO, ...d }));
    const ver = async (id: string, agora = HOJE) => (await l.casosLeitura.ver(l.paulo, null, id, agora)) as CasoDoPresidente;
    const avisei = (id: string, versao: number, d: Partial<JaAviseiDto>, foto?: Buffer, agora = HOJE, u: AuthUser = l.paulo) =>
      l.casos.avisei(u, null, id, { versao, pessoas: false, anpd: false, dia: '2027-05-19', ...d }, foto && { buffer: foto }, agora);
    const naoAvisar = (id: string, versao: number, d: Record<string, unknown> = {}, u: AuthUser = l.paulo) =>
      l.casos.naoAvisar(u, null, id, { versao, motivo: 'O aparelho voltou no mesmo dia, com a senha dele.', pin: PIN, ...d }, HOJE);
    const daTrilha = async (id: string) => (await l.trilha(id)).at(-1);

    it('as perguntas da lei: só o que mudou entra, o nulo tira a resposta, e a mesma não vira linha nova', async () => {
      const r = await abrir({ usavaId: l.paulo.colaboradorId });
      const responder = (id: string, versao: number, respostas: Record<string, 'sim' | 'nao' | null>) => l.casos.responder(l.paulo, null, id, { versao, respostas }, HOJE);
      expect(await responder(r.id, 1, { prejudicar: 'sim', muita_gente: 'nao' })).toMatchObject({ versao: 2 });
      expect(await responder(r.id, 1, { prejudicar: 'sim', muita_gente: 'nao' })).toMatchObject({ versao: 2 });
      expect(await responder(r.id, 2, { prejudicar: 'sim' })).toMatchObject({ versao: 2 });
      expect(await responder(r.id, 2, { prejudicar: null, saude: 'sim' })).toMatchObject({ versao: 3 });
      await expect(responder(r.id, 2, { senha: 'sim' })).rejects.toMatchObject(codigo('MUDOU', { versao: 3 }));
      expect((await oCaso(l, r.id)).respostas).toEqual({ muita_gente: 'nao', saude: 'sim' });
      const c = await ver(r.id);
      expect(c.perguntas.map((p) => [p.id, p.resposta, p.marca])).toEqual(expect.arrayContaining([['muita_gente', 'nao', 'Ajuda'], ['saude', 'sim', 'Pesa'], ['prejudicar', null, 'Pesa']]));
      expect((await eventosDoCaso(l, r.id)).slice(1).map((e) => e.detalhe)).toEqual([{ respostas: { prejudicar: 'sim', muita_gente: 'nao' } }, { respostas: { prejudicar: null, saude: 'sim' } }]);
      expect(c.aconteceu.at(-1)?.texto).toMatch(/^Você respondeu\. .*Não sei\./);
      // Na trilha, que a gerência também lê, a linha leva o começo que a esconde dela, e nenhuma resposta.
      expect(await daTrilha(r.id)).toMatchObject({ acao: 'so_presidente_dados.caso_respostas', detalhe: { numero: r.numero } });
      expect(Object.keys((await daTrilha(r.id)).detalhe)).toEqual(['numero']);
      // "Alguém abriu o Regem?" só cabe quando um aparelho sumiu.
      const w = await l.casos.abrir(l.paulo, null, semAparelho('whatsapp', { lojaId: l.CENTRO }), HOJE);
      await expect(responder(w.id, 1, { abriu: 'sim' })).rejects.toMatchObject(codigo('NAO_CABE'));
    });

    describe('"Já avisei"', () => {
      it('primeiro as pessoas, depois a ANPD: decide, guarda a prova e o texto que a tela mostrava', async () => {
        await l.cliente('Bruna Teles', celular());
        const r = await abrir({ usavaId: l.paulo.colaboradorId });
        const antes = await ver(r.id);
        const pessoas = { pessoas: true, receberam: 3, porOnde: 'whatsapp' as const };
        expect(await avisei(r.id, 1, pessoas, FOTO)).toMatchObject({ versao: 2 });
        expect(await avisei(r.id, 1, pessoas, FOTO)).toMatchObject({ versao: 2 });
        expect(await oCaso(l, r.id)).toMatchObject({ decisao: 'avisar', decidido_por: l.paulo.colaboradorId, decidido_por_nome: 'Paulo Reis', receberam: 3, avisou_por: 'whatsapp', avisou_anpd_dia: null, motivo: null });
        const linhas = (await eventosDoCaso(l, r.id)).slice(1);
        expect(linhas.map((e) => e.tipo)).toEqual(['decidiu', 'avisou']);
        expect(linhas[0].detalhe).toEqual({ decisao: 'avisar' });
        // O texto guardado é o do rascunho, um para cada público, e nunca o da ANPD, que ainda não foi avisada.
        expect(linhas[1].detalhe).toEqual({ ...pessoas, anpd: false, dia: '2027-05-19', textos: antes.rascunhos.filter((x) => x.id !== 'anpd').map(({ para, texto }) => ({ para, texto })) });
        let c = await ver(r.id);
        expect([c.situacao, c.faixa.titulo]).toEqual(['avisar', 'Avise a ANPD até amanhã']);
        expect(c.prazos.map((p) => [p.id, p.marca])).toEqual([['dms', 'Falta'], ['pessoas', 'Feito'], ['anpd', 'Falta']]);
        await expect(avisei(r.id, 2, { pessoas: true })).rejects.toMatchObject(codigo('JA_AVISADO'));

        expect(await avisei(r.id, 2, { anpd: true, numero: ' 2027.000123 ' })).toMatchObject({ versao: 3 });
        c = await ver(r.id);
        expect([c.situacao, c.faixa.titulo]).toEqual(['completar', 'As pessoas e a ANPD foram avisadas no prazo']);
        expect(c.decisao).toMatchObject([
          { rotulo: 'Você decidiu', valor: 'Avisar' }, { rotulo: 'Quem recebeu', valor: '3 pessoas, pelo WhatsApp' }, { rotulo: 'Quem não recebeu' }, { rotulo: 'A ANPD', valor: 'Avisada em quarta, 19/05, número 2027.000123' },
          { rotulo: 'O registro', valor: 'Guardado até 19/05/2032' },
        ]);
        expect(c.anexos.map((a) => a.tipo)).toEqual(['aviso']);
        // Decidiu uma vez só: a segunda linha é só do aviso, e leva o texto da ANPD com o dia em que as pessoas souberam.
        const fim = (await eventosDoCaso(l, r.id)).slice(3);
        expect(fim.map((e) => e.tipo)).toEqual(['avisou']);
        expect(fim[0].detalhe.textos).toEqual([{ para: 'Para a ANPD', texto: expect.stringContaining('As pessoas foram avisadas em: quarta, 19/05.') }]);
        expect(await daTrilha(r.id)).toMatchObject({ acao: 'so_presidente_dados.caso_avisou', detalhe: { numero: r.numero, pessoas: false, anpd: true, dia: '2027-05-19', comProva: false } });
      });

      it('recusa com o motivo antes de gravar', async () => {
        const r = await abrir();
        for (const [d, code] of [
          [{}, 'AVISOU_QUEM'], [{ pessoas: true, numero: '123' }, 'NAO_CABE'], [{ anpd: true, receberam: 3 }, 'NAO_CABE'], [{ anpd: true, porOnde: 'email' }, 'NAO_CABE'],
          [{ pessoas: true, dia: '2027-05-17' }, 'DIA_INVALIDO'], [{ pessoas: true, dia: '2027-05-20' }, 'DIA_INVALIDO'],
        ] as [Partial<JaAviseiDto>, string][]) await expect(avisei(r.id, 1, d)).rejects.toMatchObject(codigo(code));
        await expect(avisei(r.id, 1, { pessoas: true }, Buffer.from('um texto'))).rejects.toMatchObject(codigo('ARQUIVO_INVALIDO'));
        await expect(avisei(r.id, 4, { pessoas: true })).rejects.toMatchObject(codigo('MUDOU', { versao: 1 }));
        expect([(await oCaso(l, r.id)).versao, (await eventosDoCaso(l, r.id)).length, (await l.q(`select 1 from dados_anexo where caso_id = $1`, [r.id])).length]).toEqual([1, 1, 0]);
      });

      it('depois do aviso: dizer à ANPD que receberam, completar, e o caso fica guardado', async () => {
        const r = await abrir();
        const [amanha, sexta] = [em('2027-05-20', '10:00'), em('2027-05-21', '10:00')];
        const declarei = (versao: number, dia: string, agora: Date, foto?: Buffer) => l.casos.declarei(l.paulo, null, r.id, { versao, dia }, foto && { buffer: foto }, agora);
        const completei = (versao: number, dia: string, agora: Date) => l.casos.completei(l.paulo, null, r.id, { versao, dia }, agora);
        await expect(declarei(1, '2027-05-19', HOJE)).rejects.toMatchObject(codigo('NAO_CABE'));
        await expect(completei(1, '2027-05-19', HOJE)).rejects.toMatchObject(codigo('NAO_CABE'));
        await avisei(r.id, 1, { pessoas: true, anpd: true, dia: '2027-05-20' }, undefined, amanha);
        await expect(declarei(2, '2027-05-19', sexta)).rejects.toMatchObject(codigo('DIA_INVALIDO'));
        await expect(declarei(2, '2027-05-22', sexta)).rejects.toMatchObject(codigo('DIA_INVALIDO'));
        expect(await declarei(2, '2027-05-21', sexta, FOTO)).toMatchObject({ versao: 3 });
        expect(await declarei(2, '2027-05-21', sexta, FOTO)).toMatchObject({ versao: 3 });
        await expect(declarei(3, '2027-05-21', sexta)).rejects.toMatchObject(codigo('NAO_CABE'));
        expect((await ver(r.id, sexta)).situacao).toBe('completar');
        expect(await completei(3, '2027-05-21', sexta)).toMatchObject({ versao: 4 });
        const c = await ver(r.id, sexta);
        expect([c.situacao, c.faixa]).toEqual(['guardado', { tom: 'ok', titulo: 'O caso está guardado', texto: 'O registro fica guardado até 21/05/2032.' }]);
        expect(c.acoes).toEqual(['registro', 'corrigir', 'dms']);
        expect(c.anexos.map((a) => a.tipo)).toEqual(['declaracao']);
        expect((await l.trilha(r.id)).slice(-2).map((t) => [t.acao, t.detalhe])).toEqual([
          ['so_presidente_dados.caso_declarou', { numero: r.numero, dia: '2027-05-21', comProva: true }], ['so_presidente_dados.caso_completou', { numero: r.numero, dia: '2027-05-21' }],
        ]);
        // Os arquivos da decisão são do presidente: para a gerência, é como se não existissem.
        const doPresidente = await l.casosLeitura.anexo(l.paulo, null, r.id, c.anexos[0].id);
        expect([doPresidente.nome, doPresidente.bytes.equals(FOTO)]).toEqual([`comprovante-anpd-caso-${r.numero}.png`, true]);
        await expect(l.casosLeitura.anexo(l.marina, l.CENTRO, r.id, c.anexos[0].id)).rejects.toMatchObject(codigo('SEM_ARQUIVO'));
        expect((await l.casosLeitura.ver(l.marina, l.CENTRO, r.id, sexta)).anexos).toEqual([]);
      });

      it('dois avisos marcados ao mesmo tempo: o segundo relê o caso', async () => {
        const r = await abrir();
        const juntos = await l.juntas(LINHA_DO_CASO(r.id), () => avisei(r.id, 1, { pessoas: true }), () => avisei(r.id, 1, { anpd: true }, undefined, HOJE, l.sonia));
        expect(juntos.map((x: any) => (x.status === 'fulfilled' ? 'ok' : x.reason.getResponse().code)).sort()).toEqual(['MUDOU', 'ok']);
        expect((await eventosDoCaso(l, r.id)).map((e) => e.tipo)).toEqual(['abriu', 'decidiu', 'avisou']);
      });
    });

    describe('"Não vou avisar"', () => {
      it('pede o motivo e o PIN; o registro diz quem decidiu, por quê e com quem', async () => {
        const r = await abrir();
        const motivo = 'O aparelho voltou no mesmo dia, com a senha dele.';
        await expect(naoAvisar(r.id, 1, { motivo: '         \n .' })).rejects.toMatchObject(codigo('FALTA_O_MOTIVO'));
        await expect(naoAvisar(r.id, 1, { pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO'));
        await expect(naoAvisar(r.id, 1, {}, l.sonia)).rejects.toMatchObject(codigo('SEM_PIN'));
        expect([(await oCaso(l, r.id)).decisao, (await eventosDoCaso(l, r.id)).length]).toEqual([null, 1]);

        expect(await naoAvisar(r.id, 1, { quemAjudou: ' Dr.  Reis ' })).toMatchObject({ versao: 2 });
        // A mesma decisão de novo, sem resposta na primeira vez: não pede o PIN outra vez, nem grava outra linha.
        expect(await naoAvisar(r.id, 1, { quemAjudou: 'Dr. Reis', pin: PIN_ERRADO })).toMatchObject({ versao: 2 });
        await expect(naoAvisar(r.id, 2)).rejects.toMatchObject(codigo('NAO_CABE'));
        expect(await oCaso(l, r.id)).toMatchObject({ decisao: 'nao_avisar', motivo, quem_ajudou: 'Dr. Reis', decidido_por_nome: 'Paulo Reis', avisou_pessoas_dia: null, avisou_anpd_dia: null });
        expect((await eventosDoCaso(l, r.id)).slice(1)).toMatchObject([{ tipo: 'decidiu', por_nome: 'Paulo Reis', detalhe: { decisao: 'nao_avisar', motivo, quemAjudou: 'Dr. Reis' } }]);
        const c = await ver(r.id);
        expect(c.faixa).toEqual({ tom: 'info', titulo: 'Você decidiu não avisar', texto: 'Foi em quarta, 19/05. O registro fica guardado até 19/05/2032.' });
        expect(c.decisao[0]).toEqual({ rotulo: 'Você decidiu', valor: 'Não avisar, com Dr. Reis', nota: motivo });
        // Nem o motivo nem o PIN vão à trilha.
        expect((await l.trilha(r.id)).at(-1)).toMatchObject({ acao: 'so_presidente_dados.caso_decidiu', detalhe: { numero: r.numero } });
        expect(JSON.stringify(await l.q(`select acao, detalhe from audit_log where tenant_id = $1`, [l.T]))).not.toMatch(new RegExp(`${PIN}|${PIN_ERRADO}|voltou`));
      });

      it('mudou de ideia: avisar depois vale, e o motivo de antes continua no registro', async () => {
        const r = await abrir();
        await naoAvisar(r.id, 1, { quemAjudou: 'Dr. Reis' });
        expect((await ver(r.id)).prazos.map((p) => p.id)).toEqual(['dms', 'avisar', 'ultimo']);
        await avisei(r.id, 2, { pessoas: true, anpd: true });
        expect(await oCaso(l, r.id)).toMatchObject({ decisao: 'avisar', motivo: null, quem_ajudou: null });
        expect((await eventosDoCaso(l, r.id)).slice(1).map((e) => [e.tipo, e.detalhe.decisao])).toEqual([['decidiu', 'nao_avisar'], ['decidiu', 'avisar'], ['avisou', undefined]]);
        const t = textoDoPdf((await l.casosLeitura.registro(l.paulo, null, r.id, HOJE)).bytes);
        expect(t).toContain(semEspacos('Paulo Reis decidiu não avisar. Quem ajudou: Dr. Reis. Por quê: O aparelho voltou no mesmo dia, com a senha dele.'));
      });
    });

    describe('corrigir', () => {
      const corrigir = async (id: string, versao: number, d: Partial<CorrigirCasoDto>, agora = HOJE) => {
        const { fatos: f } = await ver(id, agora);
        const { oQue: _, aparelho: _a, como: _c, lojaId: _l, ...fatos } = f;
        return l.casos.corrigir(l.paulo, null, id, { ...fatos, versao, ...d }, agora);
      };

      it('entram os fatos certos, o alcance é contado de novo, e o registro ganha uma linha com o antes e o agora', async () => {
        await l.cliente('Bruna Teles', celular());
        const r = await abrir();
        expect((await ver(r.id)).tinha.itens[0]).toMatchObject({ id: 'falta', botao: 'corrigir' });
        const d = { usavaId: l.paulo.colaboradorId, whatsappNele: false, soubeHora: '22:30', descricao: ' Sumiu na  troca de turno. ' };
        expect(await corrigir(r.id, 1, d)).toMatchObject({ versao: 2 });
        // De novo, com a versão de antes: já está feito. E sem mudar nada, nada muda.
        expect(await corrigir(r.id, 1, d)).toMatchObject({ versao: 2 });
        expect(await corrigir(r.id, 2, {})).toMatchObject({ versao: 2 });
        await expect(corrigir(r.id, 1, { soubeHora: '22:40' })).rejects.toMatchObject(codigo('MUDOU', { versao: 2 }));
        const c = await oCaso(l, r.id);
        expect(c).toMatchObject({ usava_nome: 'Paulo Reis', whatsapp_nele: false, descricao: 'Sumiu na troca de turno.', alcance_grupos: [...GRUPOS] });
        expect([new Date(c.soube_em), c.alcance_clientes > 0]).toEqual([em('2027-05-18', '22:30'), true]);
        const [, linha] = await eventosDoCaso(l, r.id);
        expect(linha).toMatchObject({ tipo: 'corrigiu', detalhe: { trocouQuemUsava: true } });
        expect(linha.detalhe.campos.map((x: any) => x.campo).sort()).toEqual(['descricao', 'soube', 'usava', 'whatsapp']);
        expect((await ver(r.id)).aconteceu.at(-1)?.texto).toContain('quem usava, de "sem resposta" para "Paulo Reis"');
        // Na trilha, só o nome de cada campo.
        expect((await daTrilha(r.id)).detalhe).toEqual({ numero: r.numero, campos: linha.detalhe.campos.map((x: any) => x.campo) });
      });

      it('a data de saber não passa para depois do aviso; quem já estava no caso continua, mesmo tendo saído da loja', async () => {
        const caio = await l.equipe('Caio Serra', l.CENTRO);
        const r = await abrir({ usavaId: caio });
        await avisei(r.id, 1, { pessoas: true, dia: '2027-05-18' });
        await expect(corrigir(r.id, 2, { soubeDia: '2027-05-19', soubeHora: '08:00' })).rejects.toMatchObject(codigo('HORA_INVALIDA'));
        await expect(corrigir(r.id, 2, { foiHora: '22:10' })).rejects.toMatchObject(codigo('HORA_INVALIDA'));
        await expect(corrigir(r.id, 2, { foiHora: null })).rejects.toMatchObject(codigo('FALTA_A_HORA'));
        await expect(corrigir(r.id, 2, { dados: ['clientes'] })).rejects.toMatchObject(codigo('NAO_CABE'));
        await expect(corrigir(r.id, 2, { usavaId: randomUUID() })).rejects.toMatchObject(codigo('PESSOA_NAO_ENCONTRADA'));
        await l.q(`update colaborador set status = 'desligado', deleted_at = now() where id = $1`, [caio]);
        expect(await corrigir(r.id, 2, { foiHora: '21:40' })).toMatchObject({ versao: 3 });
        expect(await oCaso(l, r.id)).toMatchObject({ usava_id: caio, usava_nome: 'Caio Serra', avisou_pessoas_dia: expect.anything() });
        // Ninguém entrava no Regem nele: sai a pessoa, e com ela o que o acesso dela mostrava.
        await corrigir(r.id, 3, { usavaId: null });
        expect(await oCaso(l, r.id)).toMatchObject({ usava_id: null, usava_nome: null, alcance_grupos: [] });
        expect((await ver(r.id)).quemUsava).toBeNull();
      });

      it('nos casos sem aparelho, o que se corrige é que dado era e de quantas pessoas', async () => {
        const r = await l.casos.abrir(l.paulo, null, semAparelho('pessoa_errada', { lojaId: l.CENTRO }), HOJE);
        await corrigir(r.id, 1, { dados: ['equipe'], quantas: 12 });
        const c = await oCaso(l, r.id);
        expect({ grupos: c.alcance_grupos, dito: c.alcance_dito, clientes: c.alcance_clientes, equipe: c.alcance_equipe }).toEqual({ grupos: ['equipe'], dito: 12, clientes: SEM_ALCANCE.clientes, equipe: null });
        expect((await ver(r.id)).fatos).toMatchObject({ oQue: 'pessoa_errada', dados: ['equipe'], quantas: 12 });
        await expect(corrigir(r.id, 2, { usavaId: l.paulo.colaboradorId })).rejects.toMatchObject(codigo('NAO_CABE'));
      });
    });

    describe('o que sai da loja', () => {
      const aDms = (r: { id: string }, u: AuthUser = l.paulo) => l.casoEnvios.dms(u, null, r.id, { versao: 1 });
      const contato = async (d: Partial<SalvarAdvogadoDto> = {}) => {
        const { visto } = await l.advogado.ver(l.paulo);
        return l.advogado.salvar(l.paulo, { escritorio: 'Dr. Reis', whatsapp: '(11) 98888-0001', email: 'reis@exemplo.test', visto, pin: PIN, ...d });
      };
      const TEXTO = 'Dr. Reis, preciso da sua ajuda até amanhã.\n\nO celular da loja foi furtado.';
      const aoAdvogado = (r: { id: string; numero: number }, d: Partial<MandarAoAdvogadoDto> = {}, u: AuthUser = l.paulo) =>
        l.casoEnvios.advogado(u, null, r.id, { versao: 1, porOnde: 'email', texto: TEXTO, escrito: `enviar ${r.numero}`, pin: PIN, ...d });
      const mandando = (id: string) => l.q(`select id from dados_caso_envio where caso_id = $1 and situacao = 'mandando'`, [id]);
      /** Espera o primeiro envio ficar no meio do caminho: a linha reservada, e o e-mail sem resposta. */
      const noMeio = async (id: string) => {
        for (let i = 0; !(await mandando(id)).length; i++) {
          if (i > 200) throw new Error('o envio não ficou esperando a resposta');
          await new Promise((ok) => setTimeout(ok, 25));
        }
      };

      it('avisar a DMS: só as linhas que a tela mostrou, à Diretoria, uma vez só', async () => {
        await l.cliente('Bruna Teles', celular());
        const r = await agoraMesmo({ usavaId: l.paulo.colaboradorId });
        const antes = await ver(r.id, new Date());
        expect(await aDms(r)).toEqual({ id: r.id, numero: r.numero, versao: 1, situacao: 'mandado' });
        expect(correio.saiu.map((c) => c.para)).toEqual([...DIRETORIA].sort());
        expect(correio.saiu[0]).toMatchObject({ assunto: `Caso de dados nº ${r.numero}, Loja Centro`, texto: antes.aDms.map((x) => `${x.rotulo}: ${x.valor}`).join('\n') });
        expect(antes.aDms.map((x) => x.rotulo)).toEqual(['Loja', 'O que houve', 'Quando', 'A loja soube', 'Quantos clientes']);
        expect(JSON.stringify(correio.saiu)).not.toMatch(/Bruna|Paulo/);
        expect(await aDms(r)).toMatchObject({ situacao: 'mandado' });
        expect(correio.saiu).toHaveLength(2);
        const depois = await ver(r.id, new Date());
        expect([depois.versao, depois.acoes.includes('dms'), depois.prazos[0].marca, depois.prazos[0].botao]).toEqual([1, false, 'Feito', null]);
        expect(depois.envios).toMatchObject([{ para: 'dms', porOnde: 'email', situacao: 'mandado' }]);
        expect(depois.aconteceu.at(-1)?.texto).toBe('Você avisou a DMS.');
        expect(await daTrilha(r.id)).toMatchObject({ acao: 'so_presidente_dados.caso_dms', detalhe: { numero: r.numero, situacao: 'mandado' } });
      });

      it('o que não saiu se manda de novo; o que ficou sem resposta aparece como "não sei", e nunca como feito', async () => {
        const r = await agoraMesmo();
        correio.responde = 401;
        expect(await aDms(r)).toMatchObject({ situacao: 'nao_saiu' });
        correio.responde = 'cai';
        expect(await aDms(r)).toMatchObject({ situacao: 'nao_sei' });
        const c = await ver(r.id, new Date());
        expect([c.prazos[0].marca, c.prazos[0].botao, c.envios.map((e) => e.situacao)]).toEqual(['Falta', 'dms', ['nao_sei', 'nao_saiu']]);
        expect(c.aconteceu.slice(1).map((x) => x.texto)).toEqual(['Você tentou avisar a DMS, e o aviso não saiu.', 'Você tentou avisar a DMS, e o Regem não sabe se saiu.']);
        correio.responde = 200;
        expect(await aDms(r)).toMatchObject({ situacao: 'mandado' });
        // Num servidor que não manda e-mail, a recusa diz isso, e nada fica pela metade.
        delete process.env.RESEND_API_KEY;
        const outro = await agoraMesmo();
        await expect(aDms(outro)).rejects.toMatchObject(codigo('EMAIL_DESLIGADO'));
        expect(await l.q(`select 1 from dados_caso_envio where caso_id = $1`, [outro.id])).toEqual([]);
      });

      it('dois toques juntos mandam um e-mail só, e o que ficou parado no meio vira "não sei"', async () => {
        const r = await agoraMesmo();
        let solta!: () => void;
        correio.segura = new Promise<void>((ok) => (solta = ok));
        const primeiro = aDms(r);
        await noMeio(r.id);
        await expect(aDms(r)).rejects.toMatchObject(codigo('ENVIO_EM_CURSO'));
        solta();
        expect(await primeiro).toMatchObject({ situacao: 'mandado' });
        expect(correio.saiu).toHaveLength(2);

        correio.limpar();
        const outro = await agoraMesmo();
        const juntos = await l.juntas(LINHA_DO_CASO(outro.id), () => aDms(outro), () => aDms(outro));
        expect(correio.saiu).toHaveLength(2);
        expect(juntos.map((x: any) => (x.status === 'fulfilled' ? x.value.situacao : x.reason.getResponse().code)).every((x) => ['mandado', 'ENVIO_EM_CURSO'].includes(x))).toBe(true);

        // O servidor caiu entre reservar e gravar como acabou: passados 2 minutos, ninguém sabe, e dá para mandar de novo.
        correio.limpar();
        const caiu = await agoraMesmo();
        await insere(l.pool, 'dados_caso_envio', { tenant_id: l.T, caso_id: caiu.id, para: 'dms', por_onde: 'email', texto: 'x y z', criado_em: new Date(Date.now() - 3 * 60_000) });
        expect((await ver(caiu.id, new Date())).envios[0].situacao).toBe('nao_sei');
        expect(await aDms(caiu)).toMatchObject({ situacao: 'mandado' });
        expect((await l.q(`select situacao from dados_caso_envio where caso_id = $1 order by criado_em`, [caiu.id])).map((x) => x.situacao)).toEqual(['nao_sei', 'mandado']);
      });

      it('ao advogado, por e-mail: a frase escrita e o PIN antes, os dois rascunhos embaixo, e a resposta vai ao presidente', async () => {
        const r = await agoraMesmo({ usavaId: l.paulo.colaboradorId });
        await expect(aoAdvogado(r)).rejects.toMatchObject(codigo('SEM_ADVOGADO'));
        await contato();
        await l.q(`update colaborador set email = 'paulo@exemplo.test' where id = $1`, [l.paulo.colaboradorId]);
        for (const escrito of ['', 'enviar', `enviar ${r.numero + 1}`, `apagar ${r.numero}`]) await expect(aoAdvogado(r, { escrito })).rejects.toMatchObject(codigo('FALTA_A_FRASE'));
        await expect(aoAdvogado(r, { pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO'));
        await expect(aoAdvogado(r, { texto: '            ' })).rejects.toMatchObject(codigo('FALTA_O_TEXTO'));
        await expect(aoAdvogado(r, { versao: 3 })).rejects.toMatchObject(codigo('MUDOU', { versao: 1 }));
        expect([correio.saiu, await l.q(`select 1 from dados_caso_envio where caso_id = $1`, [r.id])]).toEqual([[], []]);

        const { rascunhos } = await ver(r.id, new Date());
        expect(await aoAdvogado(r)).toMatchObject({ versao: 1, situacao: 'mandado' });
        const [carta] = correio.saiu;
        const [envio] = await l.q(`select id, texto, situacao from dados_caso_envio where caso_id = $1`, [r.id]);
        expect(carta).toMatchObject({ para: 'reis@exemplo.test', assunto: `Caso de dados nº ${r.numero}, Loja Centro`, responderPara: 'paulo@exemplo.test', chave: envio.id });
        expect(carta.texto).toBe(`${envio.texto}\n\nEsta mensagem saiu pelo Regem, o sistema da loja. A sua resposta vai para paulo@exemplo.test.`);
        expect(envio.texto.startsWith(`${TEXTO}\n\n\nPARA `)).toBe(true);
        for (const x of rascunhos) expect(envio.texto).toContain(`${x.para.toUpperCase()}\n\n${x.texto}`);
        // O mesmo texto de novo: a primeira resposta se perdeu, e ele não sai outra vez, nem pede o PIN.
        expect(await aoAdvogado(r, { pin: '', escrito: '' })).toMatchObject({ situacao: 'mandado' });
        expect(correio.saiu).toHaveLength(1);
        expect(await aoAdvogado(r, { texto: `${TEXTO} Mais uma coisa.` })).toMatchObject({ situacao: 'mandado' });
        expect(correio.saiu).toHaveLength(2);
        expect((await eventosDoCaso(l, r.id)).slice(1).map((e) => e.detalhe)).toEqual([0, 1].map(() => ({ situacao: 'mandado', porOnde: 'email', nome: 'Dr. Reis' })));
        // O nome dele fica no caso; na trilha, só por onde foi.
        expect((await daTrilha(r.id)).detalhe).toEqual({ numero: r.numero, situacao: 'mandado', porOnde: 'email' });
      });

      it('o mesmo toque duas vezes, um atrás do outro na porta: o segundo não manda de novo', async () => {
        const r = await agoraMesmo();
        await contato();
        const pin = (l.casoEnvios as any).pin;
        // O segundo já tinha passado pela primeira conferência quando o primeiro saiu inteiro.
        const espiao = jest.spyOn(pin, 'conferir').mockImplementationOnce(async () => {
          expect(await aoAdvogado(r)).toMatchObject({ situacao: 'mandado' });
        });
        try {
          expect(await aoAdvogado(r)).toMatchObject({ situacao: 'mandado' });
        } finally {
          espiao.mockRestore();
        }
        expect([correio.saiu.length, (await l.q(`select 1 from dados_caso_envio where caso_id = $1`, [r.id])).length]).toEqual([1, 1]);
      });

      it('ao advogado, pelo WhatsApp: só abre a conversa de quem clica, sem PIN; e o que não couber no endereço a tela manda copiar', async () => {
        const r = await agoraMesmo();
        await contato({ email: null });
        await expect(aoAdvogado(r)).rejects.toMatchObject(codigo('SEM_EMAIL'));
        const pelaConversa = (texto: string) => aoAdvogado(r, { porOnde: 'whatsapp', texto, escrito: undefined, pin: undefined });
        const aberto = await pelaConversa(TEXTO);
        expect(aberto).toMatchObject({ situacao: 'aberto', versao: 1 });
        expect(aberto.semRascunhos).toBeUndefined();
        const [endereco, texto] = aberto.link!.split('?text=');
        expect(endereco).toBe('https://wa.me/5511988880001');
        expect(decodeURIComponent(texto)).toMatch(/^Dr\. Reis, preciso[\s\S]+PARA A ANPD/);
        const comprido = await pelaConversa('ção '.repeat(600));
        expect(comprido.semRascunhos).toBe(true);
        expect(decodeURIComponent(comprido.link!)).not.toContain('PARA A ANPD');
        expect(correio.saiu).toEqual([]);
        expect((await eventosDoCaso(l, r.id)).at(-1)?.detalhe).toEqual({ situacao: 'aberto', porOnde: 'whatsapp', nome: 'Dr. Reis' });
        await contato({ whatsapp: null });
        await expect(pelaConversa(TEXTO)).rejects.toMatchObject(codigo('SEM_WHATSAPP'));
      });

      it('com o caso decidido, o pedido de ajuda não cabe mais; e o caso só da equipe não vai à DMS', async () => {
        await contato();
        const r = await agoraMesmo();
        await l.casos.naoAvisar(l.paulo, null, r.id, { versao: 1, motivo: 'O aparelho voltou no mesmo dia.', pin: PIN });
        await expect(aoAdvogado(r, { versao: 2 })).rejects.toMatchObject(codigo('NAO_CABE'));
        const daEquipe = await l.casos.abrir(l.paulo, null, { ...semAparelho('pessoa_errada', { lojaId: l.CENTRO, dados: ['equipe'] }), soubeDia: haPouco().soubeDia, soubeHora: haPouco().soubeHora });
        await expect(aDms(daEquipe)).rejects.toMatchObject(codigo('NAO_CABE'));
        expect(correio.saiu).toEqual([]);
      });

      it('o contato de quem ajuda é o mesmo de Vencimentos: muda com o PIN, e quem tinha os Ajustes de lá abertos relê', async () => {
        const vazio = await l.advogado.ver(l.paulo);
        expect(vazio).toEqual({ escritorio: null, whatsapp: null, email: null, visto: expect.stringMatching(/^[0-9a-f]{32}$/) });
        for (const [d, code] of [
          [{ whatsapp: null, email: null }, 'FALTA_O_CONTATO'], [{ whatsapp: '12345678' }, 'WHATSAPP_INVALIDO'], [{ email: 'reis@casa' }, 'EMAIL_INVALIDO'], [{ pin: PIN_ERRADO }, 'PIN_ERRADO'],
        ] as [Partial<SalvarAdvogadoDto>, string][]) await expect(contato(d)).rejects.toMatchObject(codigo(code));
        expect(await l.q(`select 1 from advogado where tenant_id = $1`, [l.T])).toEqual([]);

        await insere(l.pool, 'governo_ajuste', { tenant_id: l.T });
        const antes = (await l.q(`select versao from governo_ajuste where tenant_id = $1`, [l.T]))[0].versao;
        const salvo = await contato();
        expect(salvo).toMatchObject({ escritorio: 'Dr. Reis', whatsapp: '5511988880001', email: 'reis@exemplo.test' });
        expect(await l.advogado.ver(l.paulo)).toEqual(salvo);
        expect((await l.q(`select versao from governo_ajuste where tenant_id = $1`, [l.T]))[0].versao).toBe(antes + 1);
        // Igual ao que está: devolve como está, sem o PIN. De uma tela velha, com outra coisa escrita: relê.
        expect(await contato({ pin: '' })).toEqual(salvo);
        await expect(contato({ visto: vazio.visto, escritorio: 'Outro escritório' })).rejects.toMatchObject(codigo('MUDOU'));
        const r = await abrir();
        expect((await ver(r.id)).advogado).toEqual({ nome: 'Dr. Reis', email: true, whatsapp: true });
        // O número inteiro não fica no histórico: só o fim dele.
        const historico = JSON.stringify(await l.q(`select detalhe from governo_evento where tenant_id = $1`, [l.T]));
        expect(historico).toContain('0001');
        expect(historico).not.toMatch(/988880001|exemplo\.test/);
      });

      it('com a separação por empresa ligada, como no ar: o aviso à DMS acha a Diretoria, que é de fora da empresa', async () => {
        await contato();
        const r = await agoraMesmo();
        await comEmpresaNoBanco(l.T, async () => {
          expect(await l.comoNoAr.casoEnvios.dms(l.paulo, null, r.id, { versao: 1 })).toMatchObject({ situacao: 'mandado' });
          expect(await l.comoNoAr.casoEnvios.advogado(l.paulo, null, r.id, { versao: 1, porOnde: 'email', texto: TEXTO, escrito: `enviar ${r.numero}`, pin: PIN })).toMatchObject({ situacao: 'mandado' });
          expect((await l.comoNoAr.casosLeitura.registro(l.paulo, null, r.id)).bytes.length).toBeGreaterThan(1000);
        });
        expect(correio.saiu.map((c) => c.para)).toEqual([...[...DIRETORIA].sort(), 'reis@exemplo.test']);
      });
    });

    it('nada disto é da gerência nem do suporte: nem fazer, nem ler, nem na tela de auditoria', async () => {
      const naTela = async (ehPresidente: boolean) => (await new AuditoriaService(l.db).listar(l.T, { ehPresidente, tipo: 'lgpd' })).registros as { id: string; acao: string }[];
      const deAntes = new Set((await naTela(true)).map((x) => x.id));
      const r = await abrir();
      const d = { versao: 1 };
      const portas: Record<string, (u: AuthUser) => Promise<unknown>> = {
        responder: (u) => l.casos.responder(u, l.CENTRO, r.id, { ...d, respostas: { saude: 'sim' } }, HOJE),
        corrigir: (u) => l.casos.corrigir(u, l.CENTRO, r.id, { ...d, foiDia: null, foiHora: null, soubeDia: '2027-05-18', soubeHora: '22:00', descricao: null, usavaId: null, equipamentoId: null, whatsappNele: null, dados: [], quantas: null }, HOJE),
        avisei: (u) => l.casos.avisei(u, l.CENTRO, r.id, { ...d, pessoas: true, anpd: true, dia: '2027-05-19' }, undefined, HOJE),
        naoAvisar: (u) => l.casos.naoAvisar(u, l.CENTRO, r.id, { ...d, motivo: 'Por um motivo qualquer.', pin: PIN }, HOJE),
        declarei: (u) => l.casos.declarei(u, l.CENTRO, r.id, { ...d, dia: '2027-05-19' }, undefined, HOJE),
        completei: async (u) => l.casos.completei(u, l.CENTRO, r.id, { ...d, dia: '2027-05-19' }, HOJE),
        dms: (u) => l.casoEnvios.dms(u, l.CENTRO, r.id, d, HOJE),
        advogado: (u) => l.casoEnvios.advogado(u, l.CENTRO, r.id, { ...d, porOnde: 'whatsapp', texto: 'Um texto qualquer.' }, HOJE),
        registro: (u) => l.casosLeitura.registro(u, l.CENTRO, r.id, HOJE),
        contato: (u) => l.advogado.ver(u),
        salvarContato: (u) => l.advogado.salvar(u, { escritorio: 'Outro', whatsapp: '11988880002', email: null, visto: 'a'.repeat(32), pin: PIN }),
      };
      for (const [nome, porta] of Object.entries(portas)) {
        for (const u of [l.marina, l.suporte]) expect([nome, await porta(u).then(() => 'passou', (e: any) => e?.getResponse?.()?.code)]).toEqual([nome, 'SO_PRESIDENTE']);
      }
      expect([(await oCaso(l, r.id)).versao, correio.saiu]).toEqual([1, []]);

      await naoAvisar(r.id, 1);
      const asNovas = async (ehPresidente: boolean) => (await naTela(ehPresidente)).filter((x) => !deAntes.has(x.id)).map((x) => x.acao).sort();
      expect(await asNovas(true)).toEqual(['dados.caso_abriu', 'so_presidente_dados.caso_decidiu']);
      expect(await asNovas(false)).toEqual(['dados.caso_abriu']);
    });

    it('o registro de 5 anos, em PDF: o que houve, os passos, a decisão e o texto dos avisos, sem o nome de nenhum cliente', async () => {
      await l.cliente('Bruna Teles', celular());
      const r = await abrir({ usavaId: l.paulo.colaboradorId, whatsappNele: true });
      await l.casos.passo(l.marina, l.CENTRO, r.id, { versao: 1, passo: 'boletim', dia: '2027-05-19', hora: '09:00', numero: '1234/2027' }, { buffer: FOTO }, HOJE);
      await l.casos.responder(l.paulo, null, r.id, { versao: 2, respostas: { prejudicar: 'sim' } }, HOJE);
      await avisei(r.id, 3, { pessoas: true, anpd: true, numero: '2027.000123', receberam: 1, porOnde: 'whatsapp' });
      const papel = await l.casosLeitura.registro(l.paulo, null, r.id, HOJE);
      expect([papel.nome, papel.mime]).toEqual([`registro-caso-${r.numero}.pdf`, 'application/pdf']);
      const t = textoDoPdf(papel.bytes);
      for (const x of [
        'Registro do caso', `Caso nº ${r.numero}, Loja Centro`, 'O que houve', 'terça, 18/05/2027, às 22:05', 'O que a loja fez', 'número 1234/2027', 'A foto do boletim', 'O que estava nele', 'As perguntas da lei',
        'A decisão', '2027.000123', 'O texto dos avisos', 'Para os clientes, quarta, 19/05/2027', 'Não passe código nem senha', 'O que aconteceu', 'Marina Alves marcou: o boletim foi feito',
      ]) expect(t).toContain(semEspacos(x));
      expect(t).not.toMatch(/BrunaTeles|undefined|null|NaN/);
      // O caso que ainda corre também se baixa: é a prova de que a loja está cuidando.
      const aberto = await abrir();
      expect(textoDoPdf((await l.casosLeitura.registro(l.paulo, null, aberto.id, HOJE)).bytes)).toContain(semEspacos('Ainda sem decisão'));
    });
  });
}
