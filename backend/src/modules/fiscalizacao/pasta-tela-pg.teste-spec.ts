import { randomUUID } from 'node:crypto';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { codigo, em, HOJE, outraFoto } from './a-loja-do-fiscal.teste-spec';
import { comAPasta, repartir, textoDo } from './a-pasta.teste-spec';
import type { MudarPastaDto } from './dto/pasta.dto';
import type { Papel } from './os-seis-papeis.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PASTA NA TELA (QF3), com o banco: o que cada papel pede, o que a pessoa tira, põe e escreve, cada papel aberto e a pasta baixada. O que falta aparece sempre, do lado
// de quem responde, e nunca na parte do fiscal; o gerente, o suporte e a outra empresa não recebem nada, em porta nenhuma.

export function provaDaTelaDaPasta(url: () => string): void {
  describe('a pasta na tela', () => {
    const a = comAPasta(url);
    const mudar = async (p: Papel, d: Partial<MudarPastaDto>, quem = a.l.sergio) => a.l.pasta.mudar(quem, null, a.ids[p], { versao: Number((await a.linha(p))?.versao ?? 0), ...d } as MudarPastaDto, HOJE);
    const nomes = (l: readonly { nome: string }[]) => l.map((i) => i.nome);
    const semACozinha = async <R>(fn: () => Promise<R>): Promise<R> => {
      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      try {
        return await fn();
      } finally {
        process.env.SEGURANCA_DOS_ALIMENTOS = '1';
      }
    };

    it('ninguém além do presidente passa: a gerência é recusada antes de se olhar o papel, o suporte também, e a outra empresa não acha', async () => {
      const { pasta, envio, marina, paulo, suporte, vizinha } = a.l;
      const PORTAS: ((u: any, id: string) => Promise<unknown>)[] = [
        (u, id) => pasta.ver(u, null, id, HOJE), (u, id) => pasta.mudar(u, null, id, { versao: 0, tirar: 'curso' }, HOJE), (u, id) => pasta.gaveta(u, null, id, 'vendas', HOJE),
        (u, id) => pasta.papel(u, null, id, 'papel', undefined, HOJE), (u, id) => pasta.baixar(u, null, id, HOJE), (u, id) => pasta.envio(u, null, id, randomUUID(), HOJE),
        (u, id) => pasta.copia(u, null, id, randomUUID(), HOJE), (u, id) => envio.preparo(u, null, id, 'pasta', HOJE), (u, id) => envio.preparo(u, null, id, 'cliente', HOJE),
        (u, id) => envio.mandar(u, null, id, { versao: 0, visto: 'a'.repeat(64), pessoas: [randomUUID()], escrito: 'enviar 1', pin: '730951', chave: randomUUID() }, HOJE),
        (u, id) => envio.liberarCliente(u, null, id, { versao: 0, campos: ['nome'], de: '2027-01-01', ate: '2027-01-02', motivo: 'O nome de quem comprou', pin: '730951', chave: randomUUID() }, HOJE),
      ];
      for (const porta of PORTAS) {
        for (const u of [marina, paulo]) await expect(porta(u, a.ids.procon)).rejects.toMatchObject({ status: 403, ...codigo('SO_PRESIDENTE') });
        // Nem se o papel existe a gerência fica sabendo: a recusa é a mesma.
        await expect(porta(marina, randomUUID())).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
        await expect(porta(suporte, a.ids.procon)).rejects.toMatchObject({ status: 403, ...codigo('SO_DA_LOJA') });
        await expect(porta(vizinha, a.ids.procon)).rejects.toMatchObject({ status: 404, ...codigo('PAPEL_NAO_ENCONTRADO') });
        await expect(a.l.desligada(() => porta(a.l.sergio, a.ids.procon))).rejects.toMatchObject({ status: 409, ...codigo('FISCALIZACAO_INDISPONIVEL') });
      }
      // Nenhuma recusa deixou rastro.
      expect([await a.linha('procon'), await a.passos('procon')]).toEqual([undefined, []]);
    });

    it('Procon, como o desenho: os quatro papéis, o que falta à parte, o que fica de fora, e nada de cliente em lugar nenhum', async () => {
      const t = await a.ver('procon');
      expect(t).toMatchObject({
        id: a.ids.procon, versao: 0, titulo: 'Procon · Loja Centro', recebe: { quem: 'advogado', nome: 'Dr. Reis' }, dias: { de: '2027-01-01', ate: '2027-03-31', dito: 'janeiro a março', mudados: false },
        tirados: [], postos: [], liberado: null, envios: [], mudouDepois: [], historia: [],
      });
      expect(nomes(t.vai)).toEqual(['O pedido', 'Destilados vendidos', 'Notas de compra', 'Fornecedores']);
      expect(t.vai.map((i) => i.posto)).toEqual([false, false, false, false]);
      expect(t.so.map((i) => [i.nome, i.rotulo])).toEqual([['A conta do estoque', 'Ver a conta'], ['A nota de 2 garrafas de gin', 'Falta'], ['Achar a nota das 2 garrafas de gin', 'Falta']]);
      expect(t.fora).toEqual(['Nome, telefone e endereço de cliente. O papel não pede.', 'Quanto a loja ganha em cada dose.', 'Os outros produtos do cardápio.', 'As conversas da equipe.', 'As imagens das câmeras.']);
      expect(t.envio).toEqual({ impede: null, pessoas: [{ id: expect.stringMatching(/^[0-9a-f]{64}$/), nome: 'Dr. Reis' }], papeis: 4, deFora: 5, jaFoi: false });
      expect(t.pode).toEqual({ mudar: true, protocolo: true });
      expect(t.texto).toMatchObject({ editado: false, mudou: false, dica: 'Só fatos e perguntas. Nada aqui admite culpa.' });
      expect(t.texto.texto).toMatch(/^Dr\. Reis, segue a pasta\./);
      expect(JSON.stringify(t)).not.toMatch(/Cliente Secreto|5511970000001/);
      // Olhar não grava nada, e olhar duas vezes mostra a mesma pasta.
      expect(await a.linha('procon')).toBeUndefined();
      expect(await a.ver('procon')).toEqual(t);
      // O botão de sair não oferece o que já está lá, nem o dado de cliente.
      expect(t.outros.map((o) => o.chave)).toEqual(expect.arrayContaining(['temperaturas', 'ponto']));
      expect(t.outros.map((o) => o.chave)).not.toEqual(expect.arrayContaining(['vendas']));
      expect(t.outros.map((o) => o.chave)).not.toContain('clientes');
    });

    it('cada papel tem quem o recebe: a contadora no do trabalho, ninguém no dos bombeiros sem multa', async () => {
      const [t, b] = [await a.ver('trab'), await a.ver('bomb')];
      expect(t.recebe).toEqual({ quem: 'contadora', nome: 'Rita', para: 'para Rita' });
      expect(t.envio!.pessoas).toEqual([{ id: a.contadora, nome: 'Rita' }]);
      expect(t.vai.filter((i) => i.estado === 'contabilidade').map((i) => i.nome)).toEqual(['Recibos de pagamento de março', 'Registro dos empregados']);
      expect(nomes(t.so)).toEqual(expect.arrayContaining(['O ponto de Nilo Costa', 'Nilo conferir o ponto de março', 'O aviso na caixa']));
      expect([b.recebe, b.envio, b.texto.dica]).toEqual([null, null, 'Você confere, assina e entrega. O Regem não entrega.']);
      expect(b.texto.texto).toMatch(/^Aos Bombeiros,/);
    });

    it('os bombeiros com multa vão ao advogado, e a que volta a zero volta a ser da loja', async () => {
      const versao = async () => (await a.l.caso(a.ids.bomb)).versao;
      await a.l.papeis.editar(a.l.sergio, null, a.ids.bomb, { versao: await versao(), multa: 90_000 });
      expect((await a.ver('bomb')).recebe).toMatchObject({ quem: 'advogado' });
      await a.l.papeis.editar(a.l.sergio, null, a.ids.bomb, { versao: await versao(), multa: 0 });
      expect((await a.ver('bomb')).recebe).toBeNull();
    });

    it('a pasta e o texto aparecem na lista e na gaveta do papel; no papel já entregue, só para olhar', async () => {
      const lista: any = await a.l.casos.listar(a.l.sergio, null);
      const por = (id: string) => lista.pede.find((p: any) => p.id === id)?.pasta;
      expect([por(a.ids.procon), por(a.ids.trab)]).toEqual(['mandar', 'mandar']);
      const abrir = async (p: Papel) => (await a.l.casos.abrir(a.l.sergio, null, a.ids[p]) as any).pasta;
      expect([await abrir('procon'), await abrir('bomb'), await abrir('bal')]).toEqual(['mandar', 'texto', null]);
      expect(JSON.stringify(await a.l.casos.listar(a.l.marina, a.l.CENTRO))).not.toMatch(/"pasta"/);
      await expect(a.l.casos.abrir(a.l.marina, a.l.CENTRO, a.ids.procon)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    });

    it('sem papel não há pasta, e o que ainda espera na caixa pede para conferir antes', async () => {
      await expect(a.ver('bal')).rejects.toMatchObject({ status: 409, ...codigo('SEM_PAPEL') });
      const naCaixa = await a.l.noDia(em('2027-04-08', '09:30'), () => a.l.mandar(a.l.marina, { recebidoDia: '2027-04-08', orgao: 'prefeitura' }));
      await expect(a.l.pasta.ver(a.l.sergio, null, naCaixa, HOJE)).rejects.toMatchObject({ status: 409, ...codigo('FALTA_CONFERIR') });
      await expect(a.l.envio.preparo(a.l.sergio, null, naCaixa, 'cliente', HOJE)).rejects.toMatchObject(codigo('FALTA_CONFERIR'));
    });

    describe('tirar, pôr e perguntar', () => {
      it('o que se tira sai da parte do fiscal e passa a aparecer do lado de quem responde; pôr de volta desfaz', async () => {
        const antes = await a.ver('vigi');
        const r = await mudar('vigi', { tirar: 'curso' });
        expect(r).toEqual({ id: a.ids.vigi, versao: antes.versao + 1 });
        const t = await a.ver('vigi');
        expect(nomes(t.vai)).toEqual(nomes(antes.vai).filter((n) => n !== 'Curso de quem mexe com comida'));
        expect(nomes(t.tirados)).toEqual(['Curso de quem mexe com comida']);
        expect(t.so.filter((i) => i.especie === 'tirado')).toEqual([expect.objectContaining({ nome: 'Curso de quem mexe com comida', sub: '7 de 7 pessoas. Não vai na parte do fiscal' })]);
        expect(t.envio!.papeis).toBe(antes.envio!.papeis - 1);
        // O mesmo toque de novo, com a versão de antes: já está assim, e nada sobe.
        expect(await a.l.pasta.mudar(a.l.sergio, null, a.ids.vigi, { versao: antes.versao, tirar: 'curso' }, HOJE)).toEqual(r);
        await mudar('vigi', { por: 'curso' });
        expect({ ...(await a.ver('vigi')), versao: 0, historia: [] }).toEqual({ ...antes, versao: 0, historia: [] });
        expect((await a.passos('vigi')).map((p) => [p.tipo, p.detalhe, p.porNome])).toEqual([['tirou', { chave: 'curso' }, 'Sérgio Lima'], ['pos', { chave: 'curso' }, 'Sérgio Lima']]);
      });

      it('tirar o que está arrumado, um por um, sem mexer nos outros', async () => {
        const uma = (await a.ver('vigi')).vai.find((i) => i.nome === 'Etiquetar as 2 carnes')!;
        await mudar('vigi', { tirar: uma.chave });
        const t = await a.ver('vigi');
        expect(nomes(t.vai)).toContain('Trocar a borracha da porta da câmara');
        expect(nomes(t.tirados)).toEqual(['Etiquetar as 2 carnes']);
        const { doFiscal } = repartir((await a.l.pasta.baixar(a.l.sergio, null, a.ids.vigi, HOJE)).bytes);
        const arrumado = Object.keys(doFiscal).filter((n) => /carnes|borracha/.test(n));
        expect(arrumado).toEqual([expect.stringContaining('Trocar a borracha')]);
        expect(Object.entries(doFiscal).filter(([n]) => n.endsWith('.pdf')).map(([, b]) => textoDo(b)).join(' ')).not.toContain('Etiquetar as 2 carnes');
        await mudar('vigi', { por: uma.chave });
      });

      it('outro papel entra, e o que a pessoa pôs ela também tira; o que não há aparece como falta', async () => {
        await mudar('vigi', { por: 'procedimentos' });
        let t = await a.ver('vigi');
        expect(t.vai.find((i) => i.chave === 'procedimentos')).toMatchObject({ posto: true, sub: '8 de 9' });
        expect(t.outros.map((o) => o.chave)).not.toContain('procedimentos');
        expect(t.so).toEqual(expect.arrayContaining([expect.objectContaining({ nome: '2 procedimentos', rotulo: 'Falta', sub: 'Não estão assinados: Manual de boas práticas e Manutenção e termômetros' })]));
        await mudar('vigi', { tirar: 'procedimentos' });
        t = await a.ver('vigi');
        // Volta a ser "outro papel": não fica na lista do que se tirou, porque o papel do fiscal não o pediu.
        expect([t.tirados, t.postos, t.outros.some((o) => o.chave === 'procedimentos')]).toEqual([[], [], true]);
        // O procedimento sem assinar continua à vista mesmo assim: o que falta não some.
        expect(nomes(t.so)).toContain('2 procedimentos');

        await mudar('vigi', { por: 'escala' });
        t = await a.ver('vigi');
        expect([t.postos, nomes(t.vai).some((n) => n.startsWith('Escala'))]).toEqual([[{ chave: 'escala', nome: 'Escala' }], false]);
        expect(t.so.find((i) => i.nome === 'Escala')).toMatchObject({ rotulo: 'Falta', sub: 'Não achei registro de 01/03 a 06/04' });
        await mudar('vigi', { tirar: 'escala' });
      });

      it('o que não cabe é recusado sem mudar nada: o dado de cliente, o papel que não está na pasta, duas mudanças juntas', async () => {
        const antes = await a.linha('vigi');
        for (const [d, code] of [
          [{ por: 'clientes' }, 'FALTA_LIBERAR'], [{ por: 'papel' }, null], [{ tirar: `licencas:${randomUUID()}` }, 'NAO_ESTA_NA_PASTA'], [{ por: `licencas:${randomUUID()}` }, 'NAO_CABE'],
          [{ tirar: 'curso', por: 'escala' }, 'UMA_POR_VEZ'], [{}, 'UMA_POR_VEZ'], [{ tirar: 'clientes' }, 'NAO_ESTA_NA_PASTA'],
        ] as [Partial<MudarPastaDto>, string | null][]) {
          if (code) await expect(mudar('vigi', d)).rejects.toMatchObject(codigo(code));
          else await mudar('vigi', d);
        }
        expect(await a.linha('vigi')).toEqual(antes);
      });

      it('quem viu a pasta de antes não muda a de agora, e o papel encerrado não muda mais', async () => {
        const { versao } = await a.linha('vigi');
        await expect(a.l.pasta.mudar(a.l.sonia, null, a.ids.vigi, { versao: versao - 1, tirar: 'temperaturas' }, HOJE)).rejects.toMatchObject({ status: 409, ...codigo('MUDOU', { versao }) });
        const decidir = await a.l.caso(a.ids.dez);
        await a.l.noDia(em('2027-02-10', '10:00'), () => a.l.respostas.decisao(a.l.sergio, null, a.ids.dez, { versao: decidir.versao, dia: '2027-02-10', como: 'aceita' }, undefined));
        const t = await a.ver('dez');
        // Encerrado, a pasta ainda se olha e se baixa: ela só não muda nem sai mais.
        expect(t.envio!.impede).toEqual({ code: 'JA_ENCERRADO', frase: expect.any(String), onde: null });
        expect(t.pode).toEqual({ mudar: false, protocolo: false });
        expect((await a.l.pasta.baixar(a.l.sergio, null, a.ids.dez, HOJE)).nome).toBe('Pasta Vigilância Sanitária, Loja Centro, 2027-04-08.zip');
        await expect(mudar('dez', { tirar: 'curso' })).rejects.toMatchObject({ status: 409, ...codigo('JA_ENCERRADO') });
        for (const para of ['pasta', 'cliente'] as const) await expect(a.l.envio.preparo(a.l.sergio, null, a.ids.dez, para, HOJE)).rejects.toMatchObject(codigo('JA_ENCERRADO'));
      });

      it('duas pessoas mexendo ao mesmo tempo: uma muda, a outra vê que mudou, e a versão sobe uma vez', async () => {
        const { versao } = await a.linha('vigi');
        const r = await a.l.juntas<any>(
          [`select 1 from fiscalizacao_pasta where caso_id = $1 for update`, [a.ids.vigi]],
          () => a.l.pasta.mudar(a.l.sergio, null, a.ids.vigi, { versao, tirar: 'curso' }, HOJE), () => a.l.pasta.mudar(a.l.sonia, null, a.ids.vigi, { versao, tirar: 'temperaturas' }, HOJE),
        );
        expect(r.map((x) => (x.status === 'fulfilled' ? 'mudou' : (x.reason.getResponse() as any).code)).sort()).toEqual(['MUDOU', 'mudou']);
        const l = await a.linha('vigi');
        expect([l.versao, l.tirados.length]).toEqual([versao + 1, 1]);
        await mudar('vigi', { por: l.tirados[0] });
      });

      it('perguntar se dá para tirar uma compra não tira: ela fica na conta, e a pergunta vai no texto', async () => {
        const compra = (await a.ver('procon')).so.find((i) => i.chave.startsWith('sem_nota:'))!.chave.slice('sem_nota:'.length);
        const daGaveta = async () => a.l.pasta.gaveta(a.l.sergio, null, a.ids.procon, 'notas', HOJE);
        const semPergunta = await daGaveta();
        await mudar('procon', { perguntar: compra });
        const [t, g] = [await a.ver('procon'), await daGaveta()];
        expect(nomes(t.so)).toContain('A nota de 2 garrafas de gin');
        expect(t.texto.texto).toContain('A loja perguntou se dá para tirar da conta 2 garrafas de gin sem nota. A compra continua na conta. O que fazer?');
        expect(g.partes[1]).toEqual(semPergunta.partes[1]);
        expect(g.partes[0].linhas.at(-1)).toMatchObject({ id: compra, pediu: true });
        await mudar('procon', { naoPerguntar: compra });
        expect((await a.ver('procon')).texto.texto).not.toContain('A loja perguntou');
        // A que tem nota, a de outro papel e a que não existe não são perguntas.
        const comNota = semPergunta.partes[0].linhas[0].id as string;
        for (const x of [comNota, randomUUID()]) await expect(mudar('procon', { perguntar: x })).rejects.toMatchObject({ status: 404, ...codigo('COMPRA_NAO_ENCONTRADA') });
      });
    });

    describe('os dias e o texto', () => {
      it('os dias mudam o que se lê, e voltam aos do papel; dia trocado, à frente ou demais não passa', async () => {
        await mudar('procon', { de: '2027-03-01', ate: '2027-03-31' });
        const t = await a.ver('procon');
        expect(t.dias).toEqual({ de: '2027-03-01', ate: '2027-03-31', dito: 'março', mudados: true });
        expect(t.vai.find((i) => i.chave === 'vendas')!.sub).toMatch(/^De março: /);
        for (const [de, ate, code] of [['2027-03-02', '2027-03-01', 'DIAS_TROCADOS'], ['2027-03-01', '2027-04-09', 'DIA_A_FRENTE'], ['2026-04-07', '2027-04-08', 'DIAS_DEMAIS']])
          await expect(mudar('procon', { de, ate })).rejects.toMatchObject({ status: 400, ...codigo(code) });
        await expect(mudar('procon', { de: '2027-03-01' })).rejects.toMatchObject(codigo('DIAS_PELA_METADE'));
        await expect(mudar('procon', { de: '2027-03-01', ate: null })).rejects.toMatchObject(codigo('DIAS_PELA_METADE'));
        await mudar('procon', { de: null, ate: null });
        expect((await a.ver('procon')).dias).toMatchObject({ de: '2027-01-01', ate: '2027-03-31', mudados: false });
      });

      it('o texto da pessoa vai cifrado para o banco, avisa quando o do Regem mudou, e volta', async () => {
        const { texto } = await a.ver('vigi');
        await mudar('vigi', { texto: 'Dr. Reis, veja a pasta.\n\nPergunta: a visita que só orienta vale aqui?', textoDe: texto.marca });
        const linha = await a.linha('vigi');
        expect(linha.texto).not.toContain('Reis');
        expect((await a.ver('vigi')).texto).toMatchObject({ texto: 'Dr. Reis, veja a pasta.\n\nPergunta: a visita que só orienta vale aqui?', editado: true, mudou: false, marca: texto.marca });
        // Um registro novo muda o texto do Regem: o da pessoa fica, e a tela avisa.
        await mudar('vigi', { por: 'procedimentos' });
        expect((await a.ver('vigi')).texto).toMatchObject({ editado: true, mudou: true });
        await mudar('vigi', { tirar: 'procedimentos' });
        await mudar('vigi', { texto: null });
        expect((await a.ver('vigi')).texto).toEqual({ ...texto, editado: false, mudou: false });
        await expect(mudar('vigi', { texto: ' \u200b ', textoDe: texto.marca })).rejects.toMatchObject(codigo('SEM_TEXTO'));
        await expect(mudar('vigi', { texto: 'Oi, doutor.' })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
        // O que a pessoa escreveu não vai à história nem à trilha.
        expect(JSON.stringify([await a.passos('vigi'), await a.l.trilha(a.ids.vigi)])).not.toContain('veja a pasta');
      });

      it('sem a chave que cifra, o texto não se guarda, e nada fica pela metade', async () => {
        const [chave, linha, { texto }] = [process.env.SEGREDOS_CHAVE, await a.linha('vigi'), await a.ver('vigi')];
        const semChave = async (fn: () => Promise<unknown>): Promise<void> => {
          delete process.env.SEGREDOS_CHAVE;
          try {
            await expect(fn()).rejects.toMatchObject({ status: 503, ...codigo('SEM_CHAVE') });
          } finally {
            process.env.SEGREDOS_CHAVE = chave;
          }
        };
        await semChave(() => mudar('vigi', { texto: 'Dr. Reis, segue.', textoDe: texto.marca }));
        expect(await a.linha('vigi')).toEqual(linha);
        // Com o da pessoa guardado, a tela diz o motivo em vez de mostrar o do Regem no lugar dele.
        await mudar('vigi', { texto: 'Dr. Reis, segue.', textoDe: texto.marca });
        await semChave(() => a.ver('vigi'));
        await mudar('vigi', { texto: null });
      });
    });

    describe('cada papel, e a pasta baixada', () => {
      it('a gaveta e o arquivo são os da linha, e o que não está na pasta não abre', async () => {
        const de = (chave: string, peca?: string) => a.l.pasta.papel(a.l.sergio, null, a.ids.procon, chave, peca, HOJE);
        expect((await a.l.pasta.gaveta(a.l.sergio, null, a.ids.procon, 'vendas', HOJE)).topo.titulo).toBe('1.266 doses em 3 meses');
        expect([(await de('vendas')).nome, (await de('papel')).mime]).toEqual(['Destilados vendidos.xlsx', 'application/pdf']);
        for (const chave of ['curso', 'clientes', 'nada', `arrumado:${randomUUID()}`]) await expect(de(chave)).rejects.toMatchObject({ status: 404, ...codigo('NAO_ESTA_NA_PASTA') });
        await expect(de('notas', 'n99')).rejects.toMatchObject(codigo('NAO_ESTA_NA_PASTA'));
        await expect(a.l.pasta.gaveta(a.l.sergio, null, a.ids.procon, 'temperaturas', HOJE)).rejects.toMatchObject(codigo('NAO_ESTA_NA_PASTA'));
        await expect(a.l.pasta.gaveta(a.l.sergio, null, a.ids.procon, 'curso', HOJE)).rejects.toMatchObject(codigo('NAO_ESTA_NA_PASTA'));
        // Olhar um papel não entra na história: só baixar a pasta e abrir dado de cliente.
        expect((await a.passos('procon')).filter((p) => p.tipo === 'baixou')).toEqual([]);
      });

      it('a foto de uma nota abre sozinha', async () => {
        const daNota = (foto: string | null) => a.l.q(`update recebimento set nota_foto_ref = $2 where tenant_id = $1 and nota_ref = '4512'`, [a.l.T, foto]);
        await daNota('privado/nota.jpg');
        const g = await a.l.pasta.gaveta(a.l.sergio, null, a.ids.procon, 'notas', HOJE);
        const [comFoto, ...mais] = g.partes[0].linhas.filter((x) => x.peca);
        expect([comFoto.nome, mais]).toEqual([expect.stringContaining('4512'), []]);
        const so = await a.l.pasta.papel(a.l.sergio, null, a.ids.procon, 'notas', comFoto.peca as string, HOJE);
        expect([so.mime, so.nome]).toEqual(['image/png', expect.stringMatching(/^Nota 4512, 2027-\d\d-\d\d\.png$/)]);
        // A linha inteira: a lista das notas e a foto, num arquivo só.
        expect((await a.l.pasta.papel(a.l.sergio, null, a.ids.procon, 'notas', undefined, HOJE)).nome).toBe('Notas de compra.zip');
        await daNota(null);
      });

      it('a pasta baixada: o que falta e o que atrapalha só na página separada, e nunca na parte do fiscal', async () => {
        for (const p of ['procon', 'vigi', 'trab', 'bomb'] as const) {
          const t = await a.ver(p);
          const { bytes, nome, mime } = await a.l.pasta.baixar(a.l.sergio, null, a.ids[p], HOJE);
          expect([nome, mime]).toEqual([expect.stringMatching(/^(Pasta|Resposta) .*, Loja (Centro|Norte), 2027-04-08\.zip$/), 'application/zip']);
          const { doFiscal, aParte } = repartir(bytes);
          const separada = textoDo(Object.entries(aParte).find(([n]) => n.endsWith('O que falta e os cuidados.pdf'))![1]);
          const doLadoDeLa = Object.entries(doFiscal).filter(([n]) => n.endsWith('.pdf')).map(([, b]) => textoDo(b)).join(' ');
          for (const i of t.so) {
            expect(separada).toContain(i.nome.replace(/\s+/g, ' '));
            // O nome de uma pessoa aparece no ponto dela: o que não pode estar lá é a frase do que falta.
            expect(doLadoDeLa).not.toContain(`${i.nome}${i.sub ? ` ${i.sub}` : ''}`);
          }
          for (const x of t.fora) expect(separada).toContain(x);
          expect(doLadoDeLa).not.toMatch(/O que falta|só para quem responde|Só para a loja|Contra|A favor/);
          expect(Object.keys(doFiscal)).toHaveLength(new Set(Object.keys(doFiscal)).size);
        }
      });

      it('baixar fica na história e na trilha, com quem baixou; o papel do bombeiro sai com a resposta para assinar', async () => {
        const { aParte, doFiscal } = repartir((await a.l.pasta.baixar(a.l.sonia, null, a.ids.bomb, HOJE)).bytes);
        expect(Object.keys(doFiscal)[0]).toBe('Para entregar/01 A resposta.pdf');
        expect(Object.keys(aParte)).toEqual(['Só para a loja/O que falta e os cuidados.pdf']);
        expect((await a.passos('bomb')).at(-1)).toEqual({ tipo: 'baixou', porNome: 'Sônia Prado', detalhe: {} });
        expect((await a.l.trilha(a.ids.bomb)).at(-1)).toMatchObject({ actor_id: a.l.sonia.colaboradorId, unidade_id: a.l.NORTE });
        // Só o presidente lê esta linha da trilha.
        expect((await a.l.trilha(a.ids.bomb)).at(-1).acao).toMatch(/fiscalizacao_pasta_baixou$/);
        const g: any = await a.l.casos.abrir(a.l.sergio, null, a.ids.bomb);
        expect(g.historia.map((h: any) => h.texto)).toEqual(expect.arrayContaining(['Sônia baixou a pasta', 'Você baixou a pasta']));
      });

      it('o arquivo que não abriu diz qual é, e a pasta não sai pela metade', async () => {
        const antes = (await a.passos('vigi')).length;
        await a.l.q(`update recebimento set nota_foto_ref = 'privado/nota.jpg' where tenant_id = $1 and nota_ref = '8812'`, [a.l.T]);
        a.l.midia.abre = false;
        try {
          await expect(a.l.pasta.baixar(a.l.sergio, null, a.ids.vigi, HOJE)).rejects.toMatchObject({ status: 409, response: { code: 'ARQUIVO_NAO_ABRIU', message: 'Não consegui abrir a foto da nota 8812 agora. Tente de novo, ou tire da pasta.' } });
        } finally {
          a.l.midia.abre = true;
          await a.l.q(`update recebimento set nota_foto_ref = null where tenant_id = $1 and nota_ref = '8812'`, [a.l.T]);
        }
        expect((await a.passos('vigi')).length).toBe(antes);
      });

      it('a peça desligada aparece como o que falta, e a pasta sai com o resto', async () => {
        const t = await semACozinha(() => a.ver('vigi'));
        expect(t.so.find((i) => i.nome === 'Curso de quem mexe com comida')).toMatchObject({ rotulo: 'Falta', sub: 'Esta parte ainda não está ligada no Regem' });
        expect(nomes(t.vai)).toEqual(expect.arrayContaining(['Trocar a borracha da porta da câmara']));
      });

      it('uma foto nova do que a loja arrumou entra sozinha na pasta', async () => {
        const [p] = (await a.l.pontosDe(a.ids.trab)).filter((x: any) => x.texto === 'Nilo conferir o ponto de março');
        await a.l.noDia(HOJE, () => a.l.pontos.feito(a.l.marina, a.l.CENTRO, p.id, { dia: '2027-04-08' }, outraFoto()));
        const t = await a.ver('trab');
        expect(t.vai.find((i) => i.nome === 'Nilo conferir o ponto de março')).toMatchObject({ sub: 'Feito em 08/04, com foto' });
        expect(nomes(t.so)).not.toContain('Nilo conferir o ponto de março');
        // A batida que falta continua dita: conferir não a preenche.
        expect(nomes(t.so)).toContain('O ponto de Nilo Costa');
      });
    });

    it('com a separação por empresa ligada no banco, a pasta é a mesma, muda igual, e a empresa vizinha não a acha', async () => {
      const { comoNoAr, comBarreira, T, OUTRA, sergio } = a.l;
      expect(await comEmpresaNoBanco(T, () => comoNoAr.pasta.ver(sergio, null, a.ids.procon, HOJE))).toEqual(await a.ver('procon'));
      const { versao } = await a.linha('procon');
      await comEmpresaNoBanco(T, () => comoNoAr.pasta.mudar(sergio, null, a.ids.procon, { versao, tirar: 'fornecedores' }, HOJE));
      expect((await a.linha('procon')).tirados).toEqual(['fornecedores']);
      await mudar('procon', { por: 'fornecedores' });
      await expect(comEmpresaNoBanco(OUTRA, () => comBarreira.pasta.ver(sergio, null, a.ids.procon, HOJE))).rejects.toMatchObject(codigo('PAPEL_NAO_ENCONTRADO'));
    });
  });
}
