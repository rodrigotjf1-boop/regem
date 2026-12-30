import * as bcrypt from 'bcryptjs';
import { createHash, randomUUID } from 'node:crypto';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { cifrar } from '../../common/cifra-segredo';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { codigo, em, HOJE, insere } from './a-loja-do-fiscal.teste-spec';
import { comAPasta, EMAIL_DA_CONTADORA, EMAIL_DO_ADVOGADO, PIN, PIN_ERRADO, repartir, textoDo, ZAP_DO_ADVOGADO } from './a-pasta.teste-spec';
import type { LiberarClienteDto, SaidaDto } from './dto/pasta.dto';
import type { Papel } from './os-seis-papeis.teste-spec';
import { DOS } from './pasta-do-desenho.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PASTA SAI (QF3), com o banco e o caminho do pacote de verdade; o e-mail e o WhatsApp são de mentira. Só para o advogado ou a contadora, com "enviar", o número e o
// PIN; o toque repetido manda uma vez; o que é novo vai sozinho; mandar não para a conta; e o dado de cliente só entra liberado, para aquele papel.

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const MIN = (n: number): Date => new Date(HOJE.getTime() + n * 60_000);

export function provaDoEnvioDaPasta(url: () => string): void {
  describe('a pasta que sai', () => {
    const a = comAPasta(url);
    const mandar = (p: Papel, d: SaidaDto, quando = HOJE, u = a.l.sergio) => a.l.noDia(quando, () => a.l.envio.mandar(u, null, a.ids[p], d, quando));
    const historia = async (p: Papel): Promise<string[]> => ((await a.l.casos.abrir(a.l.sergio, null, a.ids[p])) as any).historia.map((h: any) => h.texto);
    const erros = async (u: any, alvo: string) => (await a.l.q(`select erros from fiscalizacao_pin where colaborador_id = $1 and alvo = $2`, [u.colaboradorId, alvo]))[0]?.erros ?? null;

    describe('o preparo', () => {
      it('dá o número e a frase secreta de quem vai digitar; o número é do papel e não muda', async () => {
        const p = await a.l.envio.preparo(a.l.sergio, null, a.ids.procon, 'pasta', HOJE);
        expect(p).toEqual({ versao: 0, numero: 1, frase: 'enviar 1', pin: { tipo: 'aprovacao', frase: 'pão na chapa' } });
        expect(await a.l.envio.preparo(a.l.sonia, null, a.ids.procon, 'pasta', HOJE)).toEqual(p);
        // Para liberar dado de cliente não há número: há o PIN.
        expect(await a.l.envio.preparo(a.l.sergio, null, a.ids.procon, 'cliente', HOJE)).toMatchObject({ numero: null, frase: null });
        // Ver o número não é mexer na pasta: nem a versão sobe, nem a história conta.
        expect([(await a.linha('procon')).versao, await a.passos('procon')]).toEqual([0, []]);
      });

      it('dois papéis preparados ao mesmo tempo não ganham o mesmo número', async () => {
        const r = await a.l.juntas<any>(
          [`select pg_advisory_xact_lock(hashtext($1), 0)`, [`fiscalizacao_pasta:${a.l.T}`]],
          () => a.l.envio.preparo(a.l.sergio, null, a.ids.vigi, 'pasta', HOJE), () => a.l.envio.preparo(a.l.sonia, null, a.ids.trab, 'pasta', HOJE),
        );
        expect(r.map((x) => (x as any).value.numero).sort()).toEqual([2, 3]);
      });

      it('o papel que a loja responde não tem "enviar"', async () => {
        await expect(a.l.envio.preparo(a.l.sergio, null, a.ids.bomb, 'pasta', HOJE)).rejects.toMatchObject({ status: 409, response: { code: 'A_LOJA_RESPONDE', message: 'Este papel é a loja que responde. Baixe a resposta, assine e entregue.' } });
      });
    });

    describe('o que não deixa mandar', () => {
      it('cada recusa diz o motivo, e nada sai: nem link, nem arquivo, nem e-mail, nem tentativa do PIN', async () => {
        const certo = await a.corpo('procon');
        const casos: [string, Partial<SaidaDto>, number][] = [
          ['FALTA_A_FRASE', { escrito: 'enviar 9' }, 400], ['FALTA_A_FRASE', { escrito: 'enviar' }, 400], ['FALTA_A_FRASE', { escrito: 'mandar 1' }, 400], ['MUDOU', { versao: 7 }, 409],
          ['QUEM_RECEBE_MUDOU', { pessoas: [randomUUID()] }, 409], ['QUEM_RECEBE_MUDOU', { pessoas: [certo.pessoas[0], randomUUID()] }, 409], ['PASTA_MUDOU', { visto: 'b'.repeat(64) }, 409], ['PIN_FORMATO', { pin: '12' }, 400],
        ];
        for (const [code, d, status] of casos) await expect(mandar('procon', { ...certo, ...d, chave: randomUUID() })).rejects.toMatchObject({ status, ...codigo(code) });
        await expect(a.l.envio.mandar(a.l.sergio, null, a.ids.bomb, certo, HOJE)).rejects.toMatchObject(codigo('A_LOJA_RESPONDE'));
        await expect(a.l.envio.mandar(a.l.sergio, null, a.ids.bal, certo, HOJE)).rejects.toMatchObject(codigo('SEM_PAPEL'));
        expect([await a.oQueSaiu('procon'), a.l.correio.tentativas, await erros(a.l.sergio, 'pasta')]).toEqual([{ envios: 0, links: 0, arquivos: 0 }, [], null]);
      });

      it('sem o caminho do pacote, a tela diz antes, e a pasta ainda se baixa', async () => {
        const certo = await a.corpo('procon');
        delete process.env.PACOTE_DO_CONTADOR;
        try {
          const t = await a.ver('procon');
          expect(t.envio!.impede).toEqual({ code: 'PACOTE_INDISPONIVEL', frase: 'O envio pelo Regem ainda não está ligado nesta conta. Você pode baixar a pasta.', onde: null });
          await expect(mandar('procon', certo)).rejects.toMatchObject({ status: 409, response: { code: 'PACOTE_INDISPONIVEL', message: 'O envio pelo Regem ainda não está ligado nesta conta. Você pode baixar a pasta.' } });
          expect((await a.l.pasta.baixar(a.l.sergio, null, a.ids.procon, HOJE)).bytes.length).toBeGreaterThan(1000);
        } finally {
          process.env.PACOTE_DO_CONTADOR = '1';
        }
      });

      it('sem o contato do advogado ou da contadora, a tela diz onde se escreve', async () => {
        await a.l.q(`update advogado set email = null where tenant_id = $1`, [a.l.T]);
        const semEmail = (await a.ver('procon')).envio!;
        await a.l.q(`update advogado set email = $2 where tenant_id = $1`, [a.l.T, EMAIL_DO_ADVOGADO]);
        expect(semEmail).toMatchObject({ pessoas: [], impede: { code: 'SEM_ADVOGADO', frase: expect.stringContaining('Falta o e-mail do advogado'), onde: { texto: expect.any(String), rota: expect.stringMatching(/^\/vencimentos\?parte=caixas/) } } });
        const [{ em: confirmou }] = await a.l.q(`select confirmado_em as em from pacote_pessoa where id = $1`, [a.contadora]);
        await a.l.q(`update pacote_pessoa set confirmado_em = null where id = $1`, [a.contadora]);
        const semRita = (await a.ver('trab')).envio!;
        await a.l.q(`update pacote_pessoa set confirmado_em = $2 where id = $1`, [a.contadora, confirmou]);
        expect(semRita).toMatchObject({ pessoas: [], impede: { code: 'SEM_QUEM_RECEBA', onde: { rota: '/financeiro?pacote=ajustes' } } });
      });

      it('o PIN errado conta e diz quantas restam; no quinto, fecha até amanhã; sem PIN criado, diz para criar', async () => {
        const d = await a.corpo('procon', { pin: PIN_ERRADO });
        const errar = () => mandar('procon', { ...d, chave: randomUUID() }, HOJE, a.l.sonia);
        for (const resta of ['Restam 4 tentativas', 'Restam 3 tentativas', 'Restam 2 tentativas', 'Resta 1 tentativa'])
          await expect(errar()).rejects.toMatchObject({ status: 403, response: { code: 'PIN_ERRADO', message: `PIN incorreto. ${resta}.` } });
        await expect(errar()).rejects.toMatchObject({ status: 403, ...codigo('PIN_BLOQUEADO') });
        // Bloqueada, nem o certo passa; e o dado de cliente tem a conta dele.
        await expect(mandar('procon', { ...d, pin: PIN }, HOJE, a.l.sonia)).rejects.toMatchObject({ status: 409, ...codigo('PIN_BLOQUEADO') });
        expect([await erros(a.l.sonia, 'pasta'), await erros(a.l.sonia, 'cliente'), await a.oQueSaiu('procon')]).toEqual([5, null, { envios: 0, links: 0, arquivos: 0 }]);
        const trilha = await a.l.q(`select acao, detalhe from audit_log where tenant_id = $1 and actor_id = $2 and acao = 'so_presidente_fiscalizacao_pin_errado' order by seq`, [a.l.T, a.l.sonia.colaboradorId]);
        expect(trilha.map((x) => x.detalhe)).toEqual([4, 3, 2, 1, 0].map((restam) => ({ em: 'pasta', restam })));
        expect(JSON.stringify(trilha)).not.toContain(PIN_ERRADO);

        const nova = await a.l.entra('Olga Pires', 'presidente', null, 'Presidente');
        expect((await a.l.envio.preparo(nova, null, a.ids.procon, 'pasta', HOJE)).pin).toEqual({ tipo: 'criar', frase: null });
        await expect(mandar('procon', { ...d, pin: PIN }, HOJE, nova)).rejects.toMatchObject({ status: 403, ...codigo('SEM_PIN') });
        expect(await erros(nova, 'pasta')).toBe(0);
      });
    });

    describe('mandar', () => {
      let foi: { envio: string; d: SaidaDto };

      it('vai por e-mail ao advogado, num arquivo só; a conta não para, e fica a cópia do que foi', async () => {
        const antes: any = await a.l.casos.abrir(a.l.sergio, null, a.ids.procon);
        const d = await a.corpo('procon');
        const t = await a.ver('procon');
        const r = await mandar('procon', d);
        foi = { envio: r.envio, d };
        expect(r).toEqual({ feito: 'Mandado para Dr. Reis. A conta só para com o protocolo.', repetido: false, pendente: false, envio: expect.any(String) });
        // Um e-mail, só com o link: nada do papel vai escrito nele.
        expect(a.l.correio.emails).toHaveLength(1);
        const email = a.l.correio.doEmail(EMAIL_DO_ADVOGADO);
        expect(`${email.assunto} ${email.texto}`).not.toMatch(/\bgin\b|garrafa|cachaça|sem nota|destilado|procon/i);
        expect(await a.oQueSaiu('procon')).toEqual({ envios: 1, links: 1, arquivos: 1 });

        // A conta continua: o prazo, a situação e o "mande a resposta" são os de antes.
        const depois: any = await a.l.casos.abrir(a.l.sergio, null, a.ids.procon);
        expect([depois.topo, depois.versao, depois.acoes]).toEqual([antes.topo, antes.versao, antes.acoes]);
        expect((await historia('procon')).at(-1)).toBe('Você mandou a pasta, com 4 papéis, para Dr. Reis');

        const tela = await a.ver('procon');
        expect(tela.envios).toEqual([expect.objectContaining({ id: r.envio, quem: 'Você', nomes: 'Dr. Reis', soONovo: false, papeis: 4, links: [expect.objectContaining({ nome: 'Dr. Reis', rotulo: 'Mandado' })] })]);
        expect([tela.mudouDepois, tela.envio!.jaFoi]).toEqual([[], true]);

        // A cópia é byte a byte o que foi, com o resumo de cada papel.
        const oQueFoi = await a.l.pasta.envio(a.l.sergio, null, a.ids.procon, r.envio, HOJE);
        const copia = await a.l.pasta.copia(a.l.sergio, null, a.ids.procon, r.envio, HOJE);
        expect(oQueFoi).toMatchObject({ nomes: 'Dr. Reis', papeis: 4, texto: t.texto.texto, arquivo: { nome: 'Pasta Procon, Loja Centro, 2027-04-08.zip', bytes: copia.bytes.length, sha256: sha(copia.bytes), abre: true } });
        const { doFiscal, aParte } = repartir(copia.bytes);
        const pecas = { ...doFiscal, ...aParte };
        expect(oQueFoi.arquivo!.pecas.map((x) => [x.nome, x.sha256])).toEqual(Object.entries(pecas).map(([nome, b]) => [nome, sha(b)]));
        expect(Object.keys(doFiscal)).toHaveLength(4);
        expect(Object.keys(aParte)).toEqual(['Só para quem responde/O que falta e os cuidados.pdf', 'Só para quem responde/O texto.pdf']);

        const [linha] = (await a.l.trilha(a.ids.procon)).filter((x) => x.acao.endsWith('fiscalizacao_pasta_mandou'));
        expect(linha).toMatchObject({ actor_id: a.l.sergio.colaboradorId, unidade_id: a.l.CENTRO, detalhe: { para: 'advogado', nomes: 'Dr. Reis', papeis: 4, soONovo: false, arquivo: sha(copia.bytes) } });
        // O texto que foi está cifrado no banco.
        const [gravado] = await a.l.q(`select texto from fiscalizacao_pasta_envio where id = $1`, [r.envio]);
        expect(gravado.texto).not.toContain('Dr. Reis');
      });

      it('o mesmo toque de novo, com o relógio andando, manda uma vez só: responde o que já foi, sem montar outro arquivo nem gastar o PIN', async () => {
        const antes = await a.oQueSaiu('procon');
        const montar = jest.spyOn(a.l.material, 'montar');
        try {
          for (const minutos of [1, 7]) {
            const r = await mandar('procon', { ...foi.d, pin: PIN_ERRADO }, MIN(minutos));
            expect(r).toEqual({ feito: 'Mandado para Dr. Reis. A conta só para com o protocolo.', repetido: true, pendente: false, envio: foi.envio });
          }
          expect(montar).not.toHaveBeenCalled();
        } finally {
          montar.mockRestore();
        }
        expect([await a.oQueSaiu('procon'), a.l.correio.tentativas, await erros(a.l.sergio, 'pasta')]).toEqual([antes, [], 0]);
        // O arquivo montado em outra hora seria outro: é por isso que a repetição se resolve antes.
        const [x, y] = [await a.l.noDia(MIN(1), () => a.l.pasta.baixar(a.l.sergio, null, a.ids.procon, MIN(1))), await a.l.noDia(MIN(9), () => a.l.pasta.baixar(a.l.sergio, null, a.ids.procon, MIN(9)))];
        expect(sha(x.bytes)).not.toBe(sha(y.bytes));
      });

      it('a chave usada de outro jeito não responde "já foi"', async () => {
        const doTrab = await a.corpo('trab', { chave: foi.d.chave });
        await expect(mandar('trab', doTrab)).rejects.toMatchObject({ status: 409, ...codigo('CHAVE_USADA') });
        await expect(mandar('procon', { ...foi.d, pessoas: [randomUUID()] })).rejects.toMatchObject(codigo('CHAVE_USADA'));
        expect(await a.oQueSaiu('trab')).toEqual({ envios: 0, links: 0, arquivos: 0 });
      });

      it('o advogado abre com o código do WhatsApp dele, vê o texto e baixa o mesmo arquivo; e a loja vê que ele abriu', async () => {
        const conta = async () => ((await a.l.casos.abrir(a.l.sergio, null, a.ids.procon)) as any).topo;
        const antes = await conta();
        await mandar('procon', await a.corpo('procon', { tudo: true }), MIN(10));
        const endereco = a.l.correio.enderecoPara(EMAIL_DO_ADVOGADO);
        expect(await a.l.avulso.ver(endereco)).not.toHaveProperty('papel');
        await a.l.avulso.codigo(endereco);
        const { sessao, papel } = await a.l.avulso.abrir(endereco, a.l.correio.codigoPara(ZAP_DO_ADVOGADO));
        expect(papel).toMatchObject({ titulo: 'Pasta para responder: Procon, Loja Centro', arquivo: { nome: 'Pasta Procon, Loja Centro, 2027-04-08.zip' } });
        const baixado = await (await a.l.avulso.arquivo(endereco, sessao, papel.arquivo!.id))!.abrir();
        const [ultimo] = (await a.ver('procon')).envios;
        expect(sha(baixado)).toBe((await a.l.pasta.envio(a.l.sergio, null, a.ids.procon, ultimo.id, HOJE)).arquivo!.sha256);
        expect(ultimo.links[0].rotulo).toBe('Abriu');
        await a.l.avulso.recebi(endereco, sessao);
        expect((await a.ver('procon')).envios[0].links[0].rotulo).toBe('Confirmou');
        // Confirmar também não para a conta.
        expect(await conta()).toEqual(antes);
      });

      it('dois toques iguais ao mesmo tempo mandam um', async () => {
        const d = await a.corpo('trab');
        const toque = () => a.l.envio.mandar(a.l.sergio, null, a.ids.trab, d, HOJE);
        const r = await a.l.juntas<any>([`select 1 from fiscalizacao_caso where id = $1 for update`, [a.ids.trab]], toque, toque);
        const v = r.map((x) => (x as any).value);
        expect(v.map((x) => x.repetido).sort()).toEqual([false, true]);
        expect(v[0].envio).toBe(v[1].envio);
        expect([await a.oQueSaiu('trab'), a.l.correio.emails.map((e) => e.para)]).toEqual([{ envios: 1, links: 1, arquivos: 1 }, [EMAIL_DA_CONTADORA]]);
        expect((await a.l.q(`select que from pacote_avulso where de_id = $1`, [v[0].envio]))[0].que).toBe('fiscalizacao_trabalho');
        expect((await a.passos('trab')).filter((p) => p.tipo === 'mandou')).toHaveLength(1);
      });

      it('o e-mail que não saiu diz isso, fica na fila, e o mesmo toque conta como ele está', async () => {
        a.l.correio.proximos.email.push(503);
        const d = await a.corpo('vigi');
        const r = await mandar('vigi', d);
        expect([r.pendente, r.repetido]).toEqual([true, false]);
        expect(r.feito).not.toMatch(/^Mandado/);
        const { envios, mudouDepois } = await a.ver('vigi');
        expect(envios[0].links[0].rotulo).toMatch(/^(Saindo|Não saiu)$/);
        expect(mudouDepois).toEqual([]);
        expect(await mandar('vigi', d, MIN(2))).toMatchObject({ repetido: true, pendente: true, envio: r.envio });
      });
    });

    describe('mudou depois', () => {
      const semNovo = async (p: Papel) => expect((await a.ver(p)).mudouDepois).toEqual([]);
      /** Quem recebe já tem tudo o que há hoje. */
      const mandado = async (p: Papel, quando: Date) => mandar(p, await a.corpo(p, { tudo: true }), quando);

      it('a medida anotada depois aparece, e vai só ela, com a página separada e o texto de agora', async () => {
        await mandado('vigi', MIN(20));
        await semNovo('vigi');
        a.l.correio.limpar();
        await expect(mandar('vigi', await a.corpo('vigi'), MIN(21))).rejects.toMatchObject({ status: 409, response: { code: 'NADA_NOVO', message: 'Quem recebe já tem tudo o que está nesta pasta. Para mandar de novo, escolha a pasta inteira.' } });

        // Alguém anota hoje a medida de um dia que estava em branco.
        const [dia] = (await a.l.pasta.gaveta(a.l.sergio, null, a.ids.vigi, 'temperaturas', HOJE)).partes[0].linhas;
        expect(dia.nome).toBe('Câmara fria, às 23:00');
        await a.r.por('cozinha_medida', { id: randomUUID(), unidade_id: a.l.NORTE, aparelho_id: a.r.camara, valor: 4, limite: 5, fora: false, medido_em: em(DOS.temp.brancos.at(-1)!, '23:00'), por: a.r.pessoas['Sofia Lopes'], por_nome: 'Sofia Lopes' });
        const t = await a.ver('vigi');
        expect(t.mudouDepois.map((m) => [m.nome, m.como])).toEqual([['Temperaturas: câmara fria', 'mudou'], ['O que falta e os cuidados', 'mudou']]);

        const r = await mandar('vigi', await a.corpo('vigi'), MIN(25));
        // Antes de baixar a cópia, que também é um passo: com a data de verdade depois de abril de 2027, ele é o último (ERR-2070).
        expect((await historia('vigi')).at(-1)).toBe('Você mandou só o que é novo na pasta, 1 papel, para Dr. Reis');
        const { bytes } = await a.l.pasta.copia(a.l.sergio, null, a.ids.vigi, r.envio, HOJE);
        const { doFiscal, aParte } = repartir(bytes);
        expect(Object.keys(doFiscal)).toEqual([expect.stringMatching(/^Para o fiscal\/01 Temperaturas.*\.pdf$/)]);
        expect(Object.keys(aParte)).toHaveLength(2);
        expect(textoDo(aParte['Só para quem responde/O que falta e os cuidados.pdf'])).toContain('2 medidas em branco');
        const [ultimo] = (await a.ver('vigi')).envios;
        expect(ultimo).toMatchObject({ id: r.envio, soONovo: true, papeis: 1 });
        // O link de antes continua abrindo: ele leva o que o novo não leva.
        const vivos = await a.l.q(`select count(*)::int as n from pacote_avulso v join fiscalizacao_pasta_envio e on e.id = v.de_id where e.caso_id = $1 and v.parado_em is null`, [a.ids.vigi]);
        expect(vivos[0].n).toBe((await a.oQueSaiu('vigi')).links);
        await semNovo('vigi');
        a.l.correio.limpar();
      });

      it('mudou só o texto: vai só ele', async () => {
        const { texto, versao } = await a.ver('vigi');
        await a.l.pasta.mudar(a.l.sergio, null, a.ids.vigi, { versao, texto: `${texto.texto}\n\nPosso levar a pasta impressa amanhã?`, textoDe: texto.marca }, HOJE);
        expect((await a.ver('vigi')).mudouDepois).toEqual([{ chave: '#texto', nome: 'O texto', como: 'mudou' }]);
        const r = await mandar('vigi', await a.corpo('vigi'), MIN(30));
        expect((await historia('vigi')).at(-1)).toBe('Você mandou só o que mudou no texto e no que falta, para Dr. Reis');
        const { doFiscal, aParte } = repartir((await a.l.pasta.copia(a.l.sergio, null, a.ids.vigi, r.envio, HOJE)).bytes);
        expect([Object.keys(doFiscal), Object.keys(aParte).length]).toEqual([[], 2]);
      });

      it('trocou o advogado: a pasta vai inteira ao novo, e o link do outro não abre mais', async () => {
        await a.l.q(`update advogado set escritorio = 'Dra. Prado', email = 'prado@advocacia.exemplo', whatsapp = '5511960000009' where tenant_id = $1`, [a.l.T]);
        try {
          const t = await a.ver('vigi');
          expect([t.recebe!.nome, t.mudouDepois, t.envio!.jaFoi, t.envios[0].links[0].rotulo]).toEqual(['Dra. Prado', [], false, 'Não abre mais']);
          const r = await mandar('vigi', await a.corpo('vigi'), MIN(35));
          expect(r.feito).toBe('Mandado para Dra. Prado. A conta só para com o protocolo.');
          expect((await a.ver('vigi')).envios[0]).toMatchObject({ nomes: 'Dra. Prado', soONovo: false });
        } finally {
          await a.l.q(`update advogado set escritorio = 'Dr. Reis', email = $2, whatsapp = $3 where tenant_id = $1`, [a.l.T, EMAIL_DO_ADVOGADO, ZAP_DO_ADVOGADO]);
        }
      });

      it('a versão mudou entre o PIN e a gravação: nada sai', async () => {
        const d = await a.corpo('vigi', { tudo: true });
        const antes = await a.oQueSaiu('vigi');
        const conferir = jest.spyOn(a.l.pinDaPasta, 'conferir').mockImplementationOnce(async () => {
          await a.l.pasta.mudar(a.l.sonia, null, a.ids.vigi, { versao: d.versao, tirar: 'curso' }, HOJE);
        });
        try {
          await expect(mandar('vigi', d, MIN(40))).rejects.toMatchObject({ status: 409, ...codigo('MUDOU') });
        } finally {
          conferir.mockRestore();
        }
        expect([await a.oQueSaiu('vigi'), a.l.correio.tentativas]).toEqual([antes, []]);
        await a.l.pasta.mudar(a.l.sonia, null, a.ids.vigi, { versao: (await a.linha('vigi')).versao, por: 'curso' }, HOJE);
      });
    });

    it('o link vale até o último dia do papel; já entregue, só os dias de sempre, e a frase não fala mais da conta', async () => {
      const [{ ate }] = await a.l.q(`select v.ate::text as ate from pacote_avulso v join fiscalizacao_pasta_envio e on e.id = v.de_id where e.caso_id = $1 limit 1`, [a.ids.vigi]);
      expect(ate).toBe('2027-04-16');
      const d = await a.corpo('dez');
      const r = await mandar('dez', d, MIN(45));
      expect(r.feito).toBe('Mandado para Dr. Reis.');
      expect((await a.l.q(`select v.ate::text as ate from pacote_avulso v where v.de_id = $1`, [r.envio]))[0].ate).toBeNull();
    });

    describe('o dado de cliente', () => {
      const pedido = (mudar: Partial<LiberarClienteDto> = {}): Omit<LiberarClienteDto, 'versao'> => ({
        campos: ['nome', 'telefone'], de: '2027-01-13', ate: '2027-01-13', motivo: 'Informar quem comprou em 13 de janeiro', pin: PIN, chave: randomUUID(), ...mudar,
      });
      const liberar = async (d: Omit<LiberarClienteDto, 'versao'>, versao?: number) => a.l.envio.liberarCliente(a.l.sergio, null, a.ids.procon, { versao: versao ?? (await a.linha('procon')).versao, ...d }, HOJE);

      it('sem o PIN, o motivo ou os dias certos, nada é liberado', async () => {
        const antes = await a.linha('procon');
        for (const [d, status, code] of [
          [{ pin: PIN_ERRADO }, 403, 'PIN_ERRADO'], [{ motivo: ' \u200b\u200b\u200b\u200b\u200b ' }, 400, 'SEM_MOTIVO'], [{ de: '2027-01-14' }, 400, 'DIAS_TROCADOS'], [{ ate: '2027-04-09' }, 400, 'DIA_A_FRENTE'],
          [{ de: '2027-01-01', ate: '2027-02-02' }, 400, 'DIAS_DEMAIS'],
        ] as [Partial<LiberarClienteDto>, number, string][]) await expect(liberar(pedido(d))).rejects.toMatchObject({ status, ...codigo(code) });
        await expect(liberar(pedido(), 99)).rejects.toMatchObject({ status: 409, ...codigo('MUDOU') });
        expect([await a.linha('procon'), (await a.ver('procon')).liberado]).toEqual([antes, null]);
      });

      it('liberado, entra só naquele papel, só com os campos marcados; quem liberou fica na história, e o motivo não', async () => {
        const d = pedido();
        const { versao } = await a.linha('procon');
        const r = await liberar(d);
        expect(r).toEqual({ id: a.ids.procon, versao: versao + 1, feito: 'Liberado só para este papel.', repetido: false });
        // O mesmo toque, com a versão de antes: já está liberado, sem gastar o PIN.
        expect(await liberar({ ...d, pin: PIN_ERRADO }, versao)).toEqual({ ...r, repetido: true });
        await expect(liberar({ ...d, campos: ['nome'] })).rejects.toMatchObject({ status: 409, ...codigo('CHAVE_USADA') });

        const t = await a.ver('procon');
        expect(t.liberado).toEqual({ campos: ['nome', 'telefone'], de: '2027-01-13', ate: '2027-01-13', pedidos: [], motivo: 'Informar quem comprou em 13 de janeiro' });
        expect(t.vai.at(-1)).toMatchObject({ chave: 'clientes', sub: '1 pedido: nome e telefone. Você liberou' });
        expect(t.fora[0]).toBe('Endereço de cliente. Você liberou só nome e telefone.');
        expect(t.texto.texto).toContain('Dados de cliente: 1 pedido: nome e telefone');
        expect(t.texto.texto).not.toMatch(/Você liberou|Cliente Secreto/);
        expect(JSON.stringify(t)).not.toContain('Cliente Secreto');
        expect(textoDo((await a.l.pasta.papel(a.l.sergio, null, a.ids.procon, 'clientes', undefined, HOJE)).bytes)).toMatch(/Cliente Secreto/);
        // Só neste papel.
        for (const p of ['vigi', 'trab', 'bomb'] as const) expect((await a.ver(p)).vai.map((i) => i.chave)).not.toContain('clientes');

        const passos = await a.passos('procon');
        expect(passos.filter((p) => p.tipo === 'liberou')).toEqual([{ tipo: 'liberou', porNome: 'Sérgio Lima', detalhe: { campos: ['nome', 'telefone'], de: '2027-01-13', ate: '2027-01-13', pedidos: 0 } }]);
        expect(passos.at(-1)).toMatchObject({ tipo: 'baixou', detalhe: { chave: 'clientes' } });
        expect(await historia('procon')).toEqual(expect.arrayContaining(['Você liberou dado de cliente só para este papel: nome e telefone', 'Você abriu na pasta: Dados de cliente']));
        expect(semSorteio([passos, await a.l.trilha(a.ids.procon)])).not.toMatch(/Cliente Secreto|quem comprou|97000/);
      });

      it('vai no arquivo do advogado, e nunca no texto nem no e-mail', async () => {
        a.l.correio.limpar();
        expect((await a.ver('procon')).mudouDepois.map((m) => m.nome)).toEqual(['Dados de cliente', 'O que falta e os cuidados', 'O texto'].slice(0, (await a.ver('procon')).mudouDepois.length));
        const r = await mandar('procon', await a.corpo('procon'), MIN(50));
        const { doFiscal, aParte } = repartir((await a.l.pasta.copia(a.l.sergio, null, a.ids.procon, r.envio, HOJE)).bytes);
        expect(Object.values(doFiscal).map(textoDo).join(' ')).toContain('Cliente Secreto');
        expect([...Object.values(aParte).map(textoDo), JSON.stringify(a.l.correio.emails)].join(' ')).not.toContain('Cliente Secreto');
      });

      it('tirado da pasta, a liberação deixa de valer; para voltar, só liberando de novo', async () => {
        const { versao } = await a.linha('procon');
        await a.l.pasta.mudar(a.l.sergio, null, a.ids.procon, { versao, tirar: 'clientes' }, HOJE);
        const t = await a.ver('procon');
        expect([t.liberado, t.vai.map((i) => i.chave).includes('clientes'), t.fora[0]]).toEqual([null, false, 'Nome, telefone e endereço de cliente. O papel não pede.']);
        await expect(a.l.pasta.papel(a.l.sergio, null, a.ids.procon, 'clientes', undefined, HOJE)).rejects.toMatchObject(codigo('NAO_ESTA_NA_PASTA'));
        await expect(a.l.pasta.mudar(a.l.sergio, null, a.ids.procon, { versao: versao + 1, por: 'clientes' }, HOJE)).rejects.toMatchObject(codigo('FALTA_LIBERAR'));
        await liberar(pedido({ campos: ['endereco'], de: '2027-01-02', ate: '2027-01-03' }));
        const outra = await a.ver('procon');
        expect([outra.liberado?.campos, outra.so.find((i) => i.nome === 'Dados de cliente')?.sub]).toEqual([['endereco'], 'Não achei pedido nos dias que você liberou']);
      });
    });

    it('apagado o papel em Vencimentos, a pasta não se vê mais, e nenhum link dela abre', async () => {
      const d = await a.corpo('trab', { tudo: true });
      await mandar('trab', d, MIN(60));
      const endereco = a.l.correio.enderecoPara(EMAIL_DA_CONTADORA);
      const estava = await a.l.avulso.ver(endereco);
      await a.l.vencimentos.apagar(a.l.sergio, null, (await a.l.caso(a.ids.trab)).papel_id);
      await expect(a.ver('trab')).rejects.toMatchObject({ status: 404, ...codigo('PAPEL_NAO_ENCONTRADO') });
      expect((await a.l.avulso.ver(endereco) as any).estado).not.toBe((estava as any).estado);
      const abertos = await a.l.q(`select id from pacote_avulso where tenant_id = $1 and que = 'fiscalizacao_trabalho' and parado_em is null`, [a.l.T]);
      expect(abertos).toEqual([]);
      await expect(a.l.avulso.codigo(endereco)).rejects.toMatchObject({ status: expect.any(Number) });
    });

    it('com a separação por empresa ligada no banco, preparar, mandar e liberar funcionam igual, e a vizinha não acha', async () => {
      const { comoNoAr, comBarreira, T, OUTRA, sergio, vizinha } = a.l;
      const id = a.ids.vigi;
      await insere(a.l.pool, 'mister_aprovacao', { tenant_id: OUTRA, colaborador_id: vizinha.colaboradorId, pin_hash: await bcrypt.hash(PIN, 4), frase: cifrar('outra frase') });
      await comEmpresaNoBanco(T, async () => {
        const { versao, frase } = await comoNoAr.envio.preparo(sergio, null, id, 'pasta', HOJE);
        const t = await comoNoAr.pasta.ver(sergio, null, id, HOJE);
        const d = { versao, visto: t.visto, pessoas: t.envio!.pessoas.map((x) => x.id), escrito: frase!, pin: PIN, chave: randomUUID(), tudo: true };
        expect(await comoNoAr.envio.mandar(sergio, null, id, d, HOJE)).toMatchObject({ feito: 'Mandado para Dr. Reis. A conta só para com o protocolo.', repetido: false });
        expect(await comoNoAr.envio.mandar(sergio, null, id, d, MIN(3))).toMatchObject({ repetido: true });
        const l = await comoNoAr.envio.liberarCliente(sergio, null, id, { versao, campos: ['nome'], de: '2027-04-01', ate: '2027-04-06', motivo: 'O nome de quem reclamou', pin: PIN, chave: randomUUID() }, HOJE);
        expect(l).toMatchObject({ versao: versao + 1, repetido: false });
        const [{ id: envio }] = (await comoNoAr.pasta.ver(sergio, null, id, HOJE)).envios;
        expect((await comoNoAr.pasta.copia(sergio, null, id, envio, HOJE)).bytes.length).toBeGreaterThan(1000);
      });
      await expect(comEmpresaNoBanco(OUTRA, () => comBarreira.envio.preparo(sergio, null, id, 'pasta', HOJE))).rejects.toMatchObject(codigo('PAPEL_NAO_ENCONTRADO'));
    });
  });
}
