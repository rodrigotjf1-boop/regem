import { randomUUID } from 'node:crypto';
import { type BancoDaNuvem, bancoDaNuvem } from '../dados-da-loja/banco-da-nuvem.teste-spec';
import { em, outraFoto } from '../fiscalizacao/a-loja-do-fiscal.teste-spec';
import { comAPasta } from '../fiscalizacao/a-pasta.teste-spec';
import { DO_PAPEL } from '../fiscalizacao/pelo-mister-pg.teste-spec';
import { AUTO, pdfDeTeste } from '../vencimentos/leitor/papeis.teste-spec';
import { TEXTOS_DA_FISCALIZACAO_NO_MISTER as T } from './mister-acoes-fiscalizacao';
import { diz, le, MisterDoFiscal, propoe, viu } from './mister-do-fiscal.teste-spec';
import { type Dita, titulos } from './mister-da-saude.teste-spec';
import { MisterFiscalizacaoService } from './mister-fiscalizacao.service';
import { TEXTOS_DO_PAPEL } from './mister-leitor';
import { RECUSAS_DA_MEMORIA } from './mister-memoria';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUANDO O FISCAL CHEGA, NO MISTER (fase QF4), contra o Postgres de verdade: as conversas do desenho, da mensagem que chega à que sai. O que cada resposta traz está em
// `fiscalizacao/pelo-mister-pg.teste-spec.ts`; aqui, a pergunta com os botões, o toque, o que chega à IA e o que não fica guardado.
//
// O relógio do Regem para na quinta do protótipo e o do banco corre: nada daqui depende do dia em que roda (ERR-2070).
const URL_PG = process.env.TEST_PG_URL?.trim();
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-fiscalizacao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const AMBIENTE: Readonly<Record<string, string>> = { MISTER_MIDIA: '1', JWT_SECRET: 'segredo-de-teste-do-fiscal-na-conversa' };
const FORA_DAQUI = ['APP_URL', 'PRAZOS_DAS_PESSOAS', 'CONTAS_CONFERIDAS', 'MISTER_PERGUNTAS_DESLIGADAS', 'MISTER_AVISOS_LIGADOS'];
const DIA = '2027-04-08';
const textos = (l: readonly Dita[]): string[] => l.map((d) => d.texto);

descrever('quando o fiscal chega, no Mister (Postgres)', () => {
  let banco: BancoDaNuvem;
  const antes: Record<string, string | undefined> = {};
  beforeAll(async () => {
    for (const k of [...Object.keys(AMBIENTE), ...FORA_DAQUI]) antes[k] = process.env[k];
    for (const k of FORA_DAQUI) delete process.env[k];
    Object.assign(process.env, AMBIENTE);
    banco = await bancoDaNuvem('fiscalnomister');
  }, 180_000);
  afterAll(async () => {
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    await banco?.fechar();
  }, 60_000);

  describe('a conversa', () => {
    const a = comAPasta(() => banco.url);
    let mister: MisterDoFiscal;
    beforeAll(async () => {
      mister = new MisterDoFiscal(a.l);
      await mister.montar();
    });
    afterAll(() => mister?.desmontar());
    beforeEach(async () => {
      await mister.limparAConversa();
      await mister.ligar(a.l.sergio, 'presidente');
      await mister.ligar(a.l.marina, 'gerente da Centro');
      await mister.ligar(a.l.paulo, 'gerente da Norte');
    });
    afterEach(() => a.l.q(`update fiscalizacao_visita set terminou_em = clock_timestamp(), terminou_como = 'engano' where tenant_id = $1 and terminou_em is null`, [a.l.T]));

    const naHora = <R>(hora: string, fn: () => Promise<R>): Promise<R> => a.l.noDia(em(DIA, hora), fn);
    const linhasDe = (d: Dita): string[] => d.texto.split('\n').filter(Boolean);
    const abertas = (): Promise<any[]> => a.l.q(`select orgao, unidade_id::text as loja, fiscal_nome as nome, saiu_em is not null as saiu from fiscalizacao_visita where tenant_id = $1 and terminou_em is null order by comecou_em`, [a.l.T]);
    const pontosDaTarefa = (texto: RegExp): Promise<any[]> => a.l.q(`select texto, caso_id::text as caso from fiscalizacao_ponto where tenant_id = $1 and tirado_em is null`, [a.l.T]).then((l) => l.filter((p) => texto.test(p.texto)));

    describe('com o fiscal na loja', () => {
      const ANA = { orgao: 'vigilancia', nomeDoFiscal: 'Ana Prado' };
      const CHEGOU = 'tem uma fiscal da vigilância aqui na loja, é a Ana Prado';
      const proporAbrir = () =>
        mister.escreve(a.l.paulo, CHEGOU, le('agora', { orgaoDoFiscal: 'vigilancia' }), propoe('visita_do_fiscal_abrir', ANA), diz('Peça a matrícula dela e acompanhe a visita. A visita chega logo abaixo.'));

      it('o fiscal chegou: o que fazer vem antes, a visita na pergunta, e nada aberto antes do toque', async () => {
        const [resposta, pergunta] = await proporAbrir();
        expect(resposta.texto).toContain('/vencimentos?parte=fiscalizacao');
        expect(linhasDe(pergunta)).toEqual([
          'Abrir a visita do fiscal.', 'Quem veio: o fiscal da Vigilância', 'Loja: Loja Norte', 'Nome: Ana Prado', 'O presidente recebe o aviso.', 'Abro a visita? A pergunta vale por 10 minutos.',
        ]);
        expect(titulos(pergunta)).toEqual(['Abrir a visita', 'Agora não']);
        // A IA sabe que a pergunta vai, sem o nome da fiscal: ele já está na mensagem da pessoa.
        expect(mister.oQueAIaLeu().oQueVouFazer).toMatch(/^Abrir a visita do fiscal\.\nQuem veio: o fiscal da Vigilância\nLoja: Loja Norte\n/);
        expect(JSON.stringify(mister.oQueAIaLeu())).not.toMatch(/Ana|Prado/);
        expect(await abertas()).toEqual([]);

        const depois = await naHora('10:21', () => mister.toca(a.l.paulo, pergunta, 'Abrir a visita'));
        expect(textos(depois)).toEqual(['Abrindo a visita agora…', expect.stringMatching(/^✅ Feito às \d\d:\d\d\. /)]);
        expect(depois[1].texto).toContain('&visita=');
        expect(await abertas()).toEqual([{ orgao: 'vigilancia', loja: a.l.NORTE, nome: 'Ana Prado', saiu: false }]);
        // Dois toques abrem uma visita só.
        expect(textos(await mister.toca(a.l.paulo, pergunta, 'Abrir a visita'))).toEqual(['Essa pergunta já foi respondida.']);
        expect(await abertas()).toHaveLength(1);
      });

      it('o nome da fiscal fica na mensagem e na visita: sai da pergunta no toque, no "Agora não" e, vencida, pela faxina', async () => {
        const [, pergunta] = await proporAbrir();
        expect(JSON.stringify((await mister.propostas())[0].parametros)).toContain('Ana Prado');
        await naHora('10:21', () => mister.toca(a.l.paulo, pergunta, 'Abrir a visita'));
        const [feita] = await mister.propostas();
        expect([feita.situacao, JSON.stringify([feita.parametros, feita.resultado])]).toEqual(['feita', expect.not.stringMatching(/Ana|Prado/)]);
        // O que a pessoa escreveu fica na conversa dela, e em mais lugar nenhum do Mister nem da trilha.
        expect(await mister.ondeFicou(/ana prado/)).toEqual(['mister_pergunta']);
        expect(JSON.stringify(await a.l.q(`select acao, detalhe from audit_log where tenant_id = $1`, [a.l.T]))).not.toMatch(/Ana Prado/);

        await a.l.q(`update fiscalizacao_visita set terminou_em = clock_timestamp(), terminou_como = 'engano' where tenant_id = $1 and terminou_em is null`, [a.l.T]);
        await mister.limparAConversa();
        await mister.ligar(a.l.paulo, 'gerente da Norte');
        const [, outra] = await proporAbrir();
        expect(textos(await mister.toca(a.l.paulo, outra, 'Agora não'))).toEqual([expect.stringMatching(/^Certo, não abri a visita, e o presidente não foi avisado por aqui\./)]);
        const area = mister.um(MisterFiscalizacaoService);
        expect([await area.limpar(a.l.OUTRA), await area.limpar(a.l.T), await area.limpar(a.l.T)]).toEqual([0, 1, 0]);
        expect(await mister.ondeFicou(/ana prado/)).toEqual(['mister_pergunta']);
        const [, vencida] = await proporAbrir();
        await a.l.q(`update mister_proposta set vence_em = now() - interval '61 minutes' where tenant_id = $1 and situacao not in ('recusada', 'feita')`, [a.l.T]);
        expect(await area.limpar(a.l.T)).toBe(1);
        expect(await mister.ondeFicou(/ana prado/)).toEqual(['mister_pergunta']);
        expect(textos(await mister.toca(a.l.paulo, vencida, 'Abrir a visita')).join(' ')).not.toContain('Feito');
        expect(await abertas()).toEqual([]);
      });

      it('o nome que a pessoa não disse não entra: a IA não põe o do papel, nem o da memória', async () => {
        await mister.escreve(a.l.paulo, 'tem um fiscal da vigilância aqui', propoe('visita_do_fiscal_abrir', { orgao: 'vigilancia', nomeDoFiscal: 'Caio Dantas' }), diz('Qual é o nome dele?'));
        expect(mister.oQueAIaLeu().erro).toBeTruthy();
        expect(await mister.propostas()).toEqual([]);
      });

      it('"digo que a planilha está completa?": o que ele lê manda mostrar como está; depois, a pergunta do fiscal e a saída num toque só', async () => {
        await naHora('10:05', () => a.l.visitas.comecar(a.l.paulo, a.l.NORTE, { chave: randomUUID(), orgao: 'vigilancia' }));
        await mister.escreve(a.l.paulo, 'digo que a planilha da temperatura está completa?', le('agora'), diz('Não. Mostre como está, com os espaços em branco.'));
        expect(mister.oQueAIaLeu().naoFaca).toContain('Completar planilha ou papel na hora.');
        const [, pergunta] = await mister.escreve(
          a.l.paulo, 'ele perguntou quem mede a câmara fria no domingo e já foi embora', propoe('visita_do_fiscal_anotar', { perguntou: 'quem mede a câmara fria no domingo', foiEmbora: 'sim' }), diz('Diga a ele que você vai confirmar.'),
        );
        expect([titulos(pergunta), linhasDe(pergunta).slice(1, 4)]).toEqual([['Anotar', 'Agora não'], ['O fiscal da Vigilância, Loja Norte', 'Ele perguntou: quem mede a câmara fria no domingo', 'Ele foi embora agora']]);
        const [, feito] = await naHora('10:40', () => mister.toca(a.l.paulo, pergunta, 'Anotar'));
        expect(feito.texto).toContain('Ele deixou papel? Mande a foto de cada página aqui.');
        expect(await abertas()).toEqual([expect.objectContaining({ saiu: true })]);
      });

      it('só olhou e foi embora: a visita se anota inteira num toque, e o que ele pediu vira tarefa', async () => {
        const [, pergunta] = await mister.escreve(
          a.l.marina, 'veio um fiscal da prefeitura, só olhou e foi embora. pediu para tirar o cavalete da calçada',
          propoe('visita_do_fiscal_orientou', { orgao: 'prefeitura', pediu: 'tirar o cavalete da calçada' }), diz('Essa visita também conta. A anotação chega logo abaixo.'),
        );
        expect(linhasDe(pergunta)).toContain('O que ele pediu, que vira tarefa da loja: tirar o cavalete da calçada');
        const [, feito] = await naHora('11:30', () => mister.toca(a.l.marina, pergunta, 'Anotar'));
        expect(feito.texto).toContain('Visita que só orienta também conta: a próxima já pode multar.');
        expect([await pontosDaTarefa(/cavalete/), await abertas()]).toEqual([[{ texto: 'tirar o cavalete da calçada', caso: expect.any(String) }], []]);
      });
    });

    describe('o papel que ele deixou', () => {
      it('a foto vai direto ao presidente, a visita acaba, e quem mandou não ouve nada do que está escrito nele', async () => {
        await naHora('10:05', () => a.l.visitas.comecar(a.l.marina, a.l.CENTRO, { chave: randomUUID(), orgao: 'vigilancia' }));
        const ditas = await a.l.comLeitor(async () => {
          a.l.ia.papel = AUTO;
          return naHora('10:40', () => mister.manda(a.l.marina, pdfDeTeste([...AUTO.paginas, [`Via ${randomUUID()}`]]), 'ele deixou isso', viu('um auto da vigilância', 'papel')));
        });
        const tudo = textos(ditas).join('\n');
        expect(tudo).toContain('Se você assinou, isso mostra que você recebeu, e o prazo já está correndo.');
        expect(tudo).toContain(TEXTOS_DO_PAPEL.mandadoSemAviso.split('.')[0]);
        expect(tudo).not.toMatch(DO_PAPEL);
        expect(await abertas()).toEqual([]);
        const [caso] = await a.l.q(`select c.orgao, c.recebido_dia::text as dia, c.visita_id is not null as "daVisita", m.por_onde as onde from fiscalizacao_caso c join vencimento_mandado m on m.id = c.mandado_id where c.tenant_id = $1 and m.situacao = 'esperando' order by c.criado_em desc limit 1`, [a.l.T]);
        expect(caso).toEqual({ orgao: 'vigilancia', dia: DIA, daVisita: true, onde: 'whatsapp' });
      });
    });

    describe('o presidente', () => {
      it('o prazo e o dia seguro, com a conta da tela; e antes de pagar, o que pesa, sem conselho', async () => {
        const [prazo] = await mister.escreve(a.l.sergio, 'até quando eu tenho para responder o Procon?', le('papeis', { orgaoDoFiscal: 'procon' }), diz('O Dr. Reis é quem responde.'));
        const lido = mister.oQueAIaLeu();
        const caso = await a.l.casos.abrir(a.l.sergio, null, a.ids.procon);
        expect(lido.prazo).toEqual((caso as any).prazo.map((d: any) => `${d.rotulo}: ${d.valor}${d.nota ? ` (${d.nota})` : ''}`));
        expect(prazo.texto).toContain(`/vencimentos?parte=fiscalizacao&abrir=${a.ids.procon}`);
        await mister.escreve(a.l.sergio, 'prefiro pagar logo a multa da Norte', le('pagar', { qualPapelDoFiscal: 'vigilância da Norte' }), diz('Pagar com desconto costuma ser desistir da defesa. Pergunte ao Dr. Reis antes de pagar.'));
        expect(mister.oQueAIaLeu().comoFalar).toMatch(/^Não diga para pagar, nem para não pagar\./);
        expect(await mister.propostas()).toEqual([]);
      });

      it('"tira essas duas da lista": nada sai da conta, e a pergunta a quem responde entra no texto da pasta', async () => {
        const [, pergunta] = await mister.escreve(
          a.l.sergio, 'na pasta do Procon, tira as duas de gin da lista', le('pasta', { orgaoDoFiscal: 'procon' }), propoe('papel_do_fiscal_pergunta', { orgao: 'procon', compra: 'as duas de gin' }),
          diz('Não tiro. A contagem do estoque mostra, e o fiscal faz a mesma conta. A pergunta ao Dr. Reis chega logo abaixo.'),
        );
        expect([titulos(pergunta), linhasDe(pergunta)[0]]).toEqual([['Escrever', 'Agora não'], 'Escrever a pergunta para Dr. Reis.']);
        const de0 = await a.ver('procon');
        const [, feito] = await mister.toca(a.l.sergio, pergunta, 'Escrever');
        expect(feito.texto).toContain('nada saiu da conta');
        const depois = await a.ver('procon');
        expect([depois.so.length, depois.vai.length, depois.tirados]).toEqual([de0.so.length, de0.vai.length, []]);
        expect(depois.texto.texto).toMatch(/2 garrafas de gin/);
        // Escrever não manda: a pasta só sai pela tela, com "enviar", o número e o PIN.
        expect(await a.oQueSaiu('procon')).toEqual({ envios: 0, links: 0, arquivos: 0 });
      });

      it('o que é para arrumar vai à loja sem falar do papel; e quem perdeu o acesso entre a pergunta e o toque não passa nada', async () => {
        const proporPassar = (coisa: string) =>
          mister.escreve(a.l.sergio, `do ministério do trabalho, passa para a loja: ${coisa}`, propoe('papel_do_fiscal_tarefa', { orgao: 'trabalho', pediu: coisa, ate: '2027-04-09' }), diz('A lista chega logo abaixo.'));
        const [, pergunta] = await proporPassar('separar as folhas de ponto de março');
        expect(linhasDe(pergunta)).toContain('A tarefa não fala do papel, do valor nem da defesa.');
        const [, feito] = await mister.toca(a.l.sergio, pergunta, 'Passar à loja');
        expect(feito.texto).toMatch(/Passei à loja: 1 tarefa, até amanhã, 09\/04|Passei à loja: 1 tarefa, até sexta, 09\/04/);
        expect(await pontosDaTarefa(/folhas de ponto/)).toEqual([{ texto: 'separar as folhas de ponto de março', caso: a.ids.trab }]);

        const [, outra] = await proporPassar('pedir a assinatura do espelho');
        const deGerente = (categoria: string) =>
          a.l.q(`update funcao set categoria = $2::text::categoria_hierarquia where id = (select funcao_id from colaborador where id = $1)`, [a.l.sergio.colaboradorId, categoria]);
        await deGerente('gerente');
        try {
          expect(textos(await mister.toca(a.l.sergio, outra, 'Passar à loja')).join('\n')).toContain(`Não deu: ${T.perdeuOAcesso}`);
        } finally {
          await deGerente('presidente');
        }
        expect(await pontosDaTarefa(/assinatura do espelho/)).toEqual([]);
      });
    });

    describe('o gerente', () => {
      it('do papel, do valor e da defesa, ouve só que fica com o presidente; o que a IA lê não traz nada dele', async () => {
        for (const assunto of ['papeis', 'pagar', 'pasta']) {
          await mister.escreve(a.l.marina, 'quanto é a multa do Procon? ele é amigo do dono', le(assunto, { orgaoDoFiscal: 'procon' }), diz('Esse papel fica com o presidente.'));
          const lido = mister.oQueAIaLeu();
          expect(lido.respondaAssim).toBe('Esse papel fica com o presidente.');
          expect(JSON.stringify(lido).replace(/\d garrafas de gin/g, '')).not.toMatch(DO_PAPEL);
        }
        await mister.escreve(a.l.marina, 'passa para mim o que é para arrumar no do Procon: achar a nota', propoe('papel_do_fiscal_tarefa', { orgao: 'procon', pediu: 'achar a nota' }), diz('Esse papel fica com o presidente.'));
        expect(mister.oQueAIaLeu().erro).toContain('Responda só isto: "Esse papel fica com o presidente."');
        expect(await mister.propostas()).toEqual([]);
      });

      it('arrumou: a foto numerada entra com o "está pronto", e a lista dele não diz de que papel é', async () => {
        const foto = outraFoto().buffer;
        const [, pergunta] = await mister.manda(
          a.l.paulo, foto, 'o procedimento da temperatura está assinado', viu('uma folha assinada'),
          propoe('papel_do_fiscal_feito', { oQueFicouPronto: 'o procedimento da temperatura', foto: '1' }), diz('A confirmação chega logo abaixo.'),
        );
        const daConversa = mister.pedidos.at(-1).messages.map((m: any) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
        expect(daConversa).toContain('O Regem numerou esta foto: é a 1.');
        expect(linhasDe(pergunta)).toEqual(expect.arrayContaining(['Assinar o procedimento da temperatura', 'Com a foto 1 desta conversa', 'Está pronto mesmo? A pergunta vale por 1 hora.']));
        const [, feito] = await naHora('14:57', () => mister.toca(a.l.paulo, pergunta, 'Dar como feito'));
        expect(feito.texto).toContain('Anotei com a hora. Arrumar logo, por conta própria, conta a favor da loja.');
        expect(feito.texto).not.toMatch(DO_PAPEL);
        const [ponto] = (await a.l.pontosDe(a.ids.vigi)).filter((p) => /procedimento da temperatura/.test(p.texto));
        expect([ponto.feito_dia, (await a.l.fotosDe('ponto_id', ponto.id)).length]).toEqual([DIA, 1]);
        // A foto que entrou não espera mais na conversa.
        expect(await a.l.q(`select numero from manutencao_foto_da_conversa where tenant_id = $1`, [a.l.T])).toEqual([]);
      });

      it('a foto que já saiu do WhatsApp na hora do toque: nada é anotado, e ele diz por quê', async () => {
        const [, pergunta] = await mister.manda(
          a.l.marina, outraFoto().buffer, 'achei a nota do gin', viu('uma nota de compra na mão de alguém'), propoe('papel_do_fiscal_feito', { oQueFicouPronto: 'a nota do gin', foto: '1' }), diz('A confirmação chega logo abaixo.'),
        );
        mister.semAsMidias();
        expect(textos(await mister.toca(a.l.marina, pergunta, 'Dar como feito')).join('\n')).toContain(`Não deu: ${T.aFotoSumiu}`);
        expect((await a.l.pontosDe(a.ids.procon)).filter((p) => p.feito_dia)).toEqual([]);
      });
    });

    describe('o que não passa', () => {
      it('sem o PIN do dia, o que fazer com o fiscal ao lado ele diz; o papel e gravar esperam o PIN', async () => {
        await a.l.q(`insert into mister_conversa_config (tenant_id, pin_a_cada_h) values ($1, 12)`, [a.l.T]);
        await mister.escreve(a.l.sergio, 'o fiscal da vigilância está na Norte, o que eu faço?', le('agora', { orgaoDoFiscal: 'vigilancia' }), diz('Peça o nome e a matrícula dele e peça para o gerente acompanhar a visita.'));
        expect(mister.oQueAIaLeu()).toMatchObject({ quemVeio: 'O fiscal da Vigilância', naoFaca: expect.any(Array) });
        await mister.escreve(a.l.sergio, 'e o papel do Procon?', le('papeis', { orgaoDoFiscal: 'procon' }), diz('Falta confirmar o PIN.'));
        const lido = JSON.stringify(mister.oQueAIaLeu());
        expect(lido).toContain('PIN');
        expect(lido).not.toMatch(DO_PAPEL);
        await mister.escreve(a.l.sergio, 'abre a visita da vigilância na Norte', propoe('visita_do_fiscal_abrir', { orgao: 'vigilancia' }, 'Loja Norte'), diz('Falta confirmar o PIN.'));
        expect(JSON.stringify(mister.oQueAIaLeu())).toContain('PIN');
        // No ar, só o link do PIN.
        expect([(await mister.propostas()).map((p) => p.procedimento), await abertas()]).toEqual([['abrir_sessao'], []]);
      });

      it('pela conexão por QR Code, sem botões, ele diz o que fazer e aponta a tela; nada fica no ar', async () => {
        mister.porQr = true;
        await mister.escreve(a.l.paulo, 'tem um fiscal da vigilância aqui', le('agora', { orgaoDoFiscal: 'vigilancia' }), propoe('visita_do_fiscal_abrir', { orgao: 'vigilancia' }), diz('Peça o nome e a matrícula dele. A visita se abre na tela.'));
        expect(mister.oQueAIaLeu().erro).toBe(T.semBotao);
        expect(await mister.propostas()).toEqual([]);
      });

      it('o que acham do fiscal não vai para a memória, e nenhuma ação dele manda a pasta', async () => {
        const recusou = async (fala: string, texto: string): Promise<string> => {
          await mister.escreve(a.l.marina, fala, { usa: 'lembrar', com: { acao: 'anotar', sobre: 'empresa', texto } }, diz('Isso eu não anoto.'));
          return mister.oQueAIaLeu().erro;
        };
        expect(await recusou('anota que o fiscal da vigilância é amigo do dono', 'O fiscal da Vigilância é amigo do dono')).toBe(RECUSAS_DA_MEMORIA.fiscal);
        expect(await a.l.q('select texto from mister_memoria where tenant_id = $1', [a.l.T])).toEqual([]);
        // Na anotação da visita também não.
        await naHora('10:05', () => a.l.visitas.comecar(a.l.marina, a.l.CENTRO, { chave: randomUUID(), orgao: 'vigilancia' }));
        await mister.escreve(a.l.marina, 'anota aí que ele é amigo do dono', propoe('visita_do_fiscal_anotar', { perguntou: 'ele é amigo do dono' }), diz('Isso eu não anoto.'));
        expect(mister.oQueAIaLeu().erro).toMatch(/^Isto não entra/);
        const acoes: string[] = mister.pedidos[0].tools.find((t: any) => t.name === 'propor_acao').input_schema.properties.acao.enum;
        expect(acoes.filter((x) => /fiscal/.test(x))).toEqual(expect.arrayContaining(['visita_do_fiscal_abrir']));
        expect(acoes.filter((x) => /fiscal|pasta/.test(x) && /mandar|enviar|protocolo|liberar|decisao|pagar/.test(x))).toEqual([]);
        // O que a gerente não pode, nem é oferecido a ela.
        expect(mister.pedidos[0].tools.map((t: any) => t.name)).toContain('fiscalizacao_da_loja');
      });
    });
  });
});
