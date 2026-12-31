import { randomUUID } from 'node:crypto';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { AGORA, codigos, HOJE, onde, recusou, SABADO, type BancoDoSalao, type QuemMexe } from './banco-do-salao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CURSO QUE A LEI PEDE, OS RECADOS A UM COLEGA E O SOM (fases ST4 e ST5, mig 663) contra o Postgres de verdade: quem falta, a foto do certificado,
// a hora da escala sem ninguém com o curso, e o que só sai com "enviar" e o número.

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const arquivo = (buffer = PNG): any => ({ buffer, mimetype: 'image/png', originalname: 'certificado.png', size: buffer.length });

export function provaDoCursoEDosRecados(banco: BancoDoSalao): void {
  const { q, T, T2 } = banco;
  let quem: QuemMexe;
  let ana: string, bia: string, caio: string;

  const aba = (u = quem.gerente): Promise<any> => banco.porta.oCurso(u, onde(u), {}) as any;
  const curso = (pessoaId: string, dia: string, o: object = {}, u = quem.gerente): Promise<any> =>
    banco.porta.anotarCurso(u, onde(u), pessoaId, { lojaId: banco.centro.id, id: randomUUID(), dia, ...o }) as any;
  const avisar = (pessoaId: string, o: object = {}, u = quem.gerente): Promise<any> =>
    banco.porta.avisarDoCurso(u, onde(u), pessoaId, { lojaId: banco.centro.id, id: randomUUID(), cursoId: null, texto: 'Oi. Falta o curso.', ...o }) as any;
  const preparar = (o: object, u = quem.gerente): Promise<any> => banco.porta.prepararRecado(u, onde(u), { lojaId: banco.centro.id, id: randomUUID(), noiteId: null, paraId: ana, ...o }) as any;
  const enviar = (r: any, escrito = r.frase, u = quem.gerente): Promise<any> => banco.porta.enviarRecado(u, onde(u), r.id, { lojaId: banco.centro.id, escrito }) as any;
  /** Quem abre Tarefas é a pessoa: a sessão dela. */
  const elaMesma = (id: string): any => ({ ...quem.supervisora, id, sub: id, colaboradorId: id, role: 'execucao', perfil: 'execucao', nome: 'A própria' });
  const paraMim = async (id: string): Promise<any[]> => (await banco.recados.paraMim(elaMesma(id))).recados;
  const aEscala = () => q(`select md5(coalesce(string_agg(e::text, '|' order by e.id), '')) as h from escala_alocacao e where e.tenant_id = $1`, [T]);

  beforeEach(async () => {
    quem = await banco.quemMexe();
    [ana, bia, caio] = [await banco.pessoa(T, 'Ana', banco.centro), await banco.pessoa(T, 'Bia', banco.centro), await banco.pessoa(T, 'Caio', banco.centro)];
  });

  describe('o curso que a lei pede', () => {
    it('quem nunca fez vem antes, depois o vencido, o que vence logo e o em dia; a loja do Rio não pede o curso', async () => {
      await curso(ana, '2026-09-10');
      await curso(bia, '2026-01-30');
      await curso(caio, '2025-12-10');
      const a = await aba(quem.presidente);
      expect(a.pessoas.filter((p: any) => ['Ana', 'Bia', 'Caio'].includes(p.nome)).map((p: any) => [p.nome, p.situacao, p.curso.vence])).toEqual([
        ['Caio', 'vencido', '2026-12-10'], ['Bia', 'perto', '2027-01-30'], ['Ana', 'ok', '2027-09-10'],
      ]);
      const ordem = a.pessoas.map((p: any) => ['nunca', 'vencido', 'perto', 'ok'].indexOf(p.situacao));
      expect(ordem).toEqual([...ordem].sort((x, y) => x - y));
      expect(ordem[0]).toBe(0);
      expect(a.pessoas.every((p: any) => p.loja === 'Loja Centro' && p.nome !== 'Paula Presidente')).toBe(true);
      expect(a.lojas.map((l: any) => [l.nome, !!l.regra])).toEqual([['Loja Centro', true], ['Loja Norte', false]]);
      expect(a.pessoas.find((p: any) => p.nome === 'Caio').aviso).toBe('Oi, Caio. O seu curso de ajuda à mulher em risco venceu em 10/12/2026. Vamos combinar um horário dentro do seu turno?');
      expect((await aba(quem.gerenteDoNorte)).pessoas).toEqual([]);
    });

    it('nem o curso da cozinha nem o treino da máquina valem no lugar dele', async () => {
      await q(`insert into sst_curso (tenant_id, colaborador_id, dia, horas, certificado, pedido) values ($1, $2, '2027-01-10', 8, true, $3)`, [T, ana, randomUUID()]);
      expect((await aba()).pessoas.find((p: any) => p.id === ana)).toMatchObject({ situacao: 'nunca', curso: null });
    });

    it('sem a conferência da DMS nos 180 dias, a tela diz que está conferindo, ninguém "falta" e ninguém é avisado', async () => {
      await banco.naEscala(ana, banco.centro, HOJE, '10:00', '16:00');
      await q(`update vencimento_regra set conferida_em = '2026-06-01' where tipo = 'salao_curso'`);
      const a = await aba();
      expect([a.lojas[0].regra, a.lojas[0].descobertas]).toEqual(['conferindo', []]);
      expect(new Set(a.pessoas.map((p: any) => p.situacao))).toEqual(new Set(['conferindo']));
      expect((await recusou(avisar(ana)))[1]).toBe('REGRA_EM_CONFERENCIA');
    });

    it('a foto do certificado: a da empresa entra, a nova do mesmo dia toma o lugar, e a de fora não passa', async () => {
      const id = randomUUID();
      const [um, dois] = [banco.fotoRef(), banco.fotoRef()];
      expect((await recusou(curso(ana, '2026-09-10', { fotoRef: banco.fotoRef(T2) })))[1]).toBe('FOTO_INVALIDA');
      expect((await recusou(curso(ana, '2026-09-10', { fotoRef: '' })))[1]).toBe('SEM_FOTO');
      expect((await curso(ana, '2026-09-10', { id })).curso.foto).toBeNull();
      expect((await curso(ana, '2026-09-10', { fotoRef: um })).curso).toMatchObject({ dia: '2026-09-10', foto: um });
      const deNovo = { id: randomUUID(), fotoRef: dois };
      const p = await curso(ana, '2026-09-10', deNovo);
      expect(p.curso).toMatchObject({ id: deNovo.id, foto: dois });
      expect((await curso(ana, '2026-09-10', deNovo)).curso.id).toBe(deNovo.id); // a mesma tentativa
      expect((await recusou(curso(ana, '2026-09-10', { ...deNovo, fotoRef: um })))[1]).toBe('PEDIDO_USADO');
      expect(await q(`select count(*) filter (where desfeito_em is null)::int as valem, count(*)::int as todos from salao_curso where colaborador_id = $1`, [ana])).toEqual([{ valem: 1, todos: 3 }]);
      // Só que há foto entra na trilha, nunca o endereço dela.
      expect((await banco.trilhaDaqui('curso'))[0].detalhe).toEqual({ pessoa: 'Ana', dia: '2026-09-10', foto: true });
    });

    it('o arquivo do certificado desfeito sai com a rotina; fora do ar, fica para a volta seguinte', async () => {
      const [um, dois] = [banco.fotoRef(), banco.fotoRef()];
      await curso(ana, '2026-09-10', { fotoRef: um });
      await curso(bia, '2026-09-11', { fotoRef: dois });
      const { curso: c } = (await aba()).pessoas.find((p: any) => p.id === ana);
      await banco.porta.desfazerCurso(quem.gerente, onde(quem.gerente), c.id, { lojaId: banco.centro.id });
      banco.midia.foraDoAr = true;
      expect(await banco.rotina.apagarCertificados(AGORA, T)).toBe(0);
      banco.midia.foraDoAr = false;
      expect(await banco.rotina.apagarCertificados(AGORA, T)).toBe(1);
      expect(banco.midia.removidas).toEqual([um]);
      expect(await banco.rotina.apagarCertificados(AGORA, T)).toBe(0);
      // De quem saiu há mais de cinco anos: primeiro o arquivo, depois a linha.
      await q(`update colaborador set status = 'desligado', desligamento_data = '2022-01-18' where id = $1`, [bia]);
      await banco.rotina.tirarCursosAntigos(AGORA, T);
      expect(await q(`select foto_ref as foto from salao_curso where colaborador_id = $1`, [bia])).toEqual([{ foto: dois }]);
      expect(await banco.rotina.apagarCertificados(AGORA, T)).toBe(1);
      await banco.rotina.tirarCursosAntigos(AGORA, T);
      expect(await q(`select 1 from salao_curso where colaborador_id = $1`, [bia])).toEqual([]);
    });

    it('a foto que outra anotação ainda usa fica; a última linha solta o arquivo, e quem passou do prazo não segura o de ninguém', async () => {
      const foto = banco.fotoRef();
      const enderecos = () => q(`select dia::text, foto_ref as foto from salao_curso where foto_ref is not null order by ordem`).then((r) => r.map((x: any) => [x.dia, x.foto]));
      const desfazer = (id: string) => banco.porta.desfazerCurso(quem.gerente, onde(quem.gerente), id, { lojaId: banco.centro.id });
      // Errou o dia, desfez e guardou de novo com a mesma foto: o arquivo fica, e só a linha desfeita perde o endereço.
      const errado = await curso(ana, '2026-09-10', { fotoRef: foto });
      await desfazer(errado.curso.id);
      const certo = await curso(ana, '2026-09-11', { fotoRef: foto });
      expect(await banco.rotina.apagarCertificados(AGORA, T)).toBe(0);
      expect([banco.midia.removidas, await enderecos()]).toEqual([[], [['2026-09-11', foto]]]);
      // Desfeita também a que valia, com outra desfeita ao lado: o arquivo sai uma vez, e nenhuma linha aponta para ele.
      await desfazer(certo.curso.id);
      await desfazer((await curso(ana, '2026-09-12', { fotoRef: foto })).curso.id);
      expect(await banco.rotina.apagarCertificados(AGORA, T)).toBe(1);
      expect([banco.midia.removidas, await enderecos()]).toEqual([[foto], []]);
      // Duas pessoas com a mesma foto, e uma saiu há mais de cinco anos: a de quem está fica, e a de quem saiu não segura nada.
      const outra = banco.fotoRef();
      await curso(bia, '2026-09-11', { fotoRef: outra });
      const daAna = await curso(ana, '2026-09-11', { fotoRef: outra });
      await q(`update colaborador set status = 'desligado', desligamento_data = '2022-01-18' where id = $1`, [bia]);
      expect(await banco.rotina.apagarCertificados(AGORA, T)).toBe(0);
      expect(await enderecos()).toEqual([['2026-09-11', outra]]);
      await q(`update salao_curso set foto_ref = $1 where colaborador_id = $2`, [outra, bia]);
      await desfazer(daAna.curso.id);
      expect(await banco.rotina.apagarCertificados(AGORA, T)).toBe(1);
      expect([banco.midia.removidas, await enderecos()]).toEqual([[foto, outra], []]);
    });

    it('a leitura da foto só propõe o dia: nada é gravado, e o papel de saúde ou de outro curso não propõe nada', async () => {
      const ler = (u = quem.gerente, a: any = arquivo()): Promise<any> => banco.porta.lerCertificado(u, onde(u), { lojaId: banco.centro.id }, a) as any;
      const antes = process.env.LEITOR_DE_PAPEIS;
      delete process.env.LEITOR_DE_PAPEIS;
      try {
        expect((await recusou(ler()))[1]).toBe('LEITURA_DESLIGADA');
        expect((await aba()).lerFoto).toBe(false);
        process.env.LEITOR_DE_PAPEIS = '1';
        expect((await aba()).lerFoto).toBe(true);
        banco.leitura.resposta = { texto: JSON.stringify({ especie: 'certificado', dia: '2026-12-02', curso: 'Protocolo Não se Cale' }) };
        expect(await ler()).toEqual({ especie: 'certificado', dia: '2026-12-02', aviso: 'Confira com o certificado na mão.' });
        for (const [especie, nome, sai] of [['saude', '', 'saude'], ['certificado', 'Manipulação de alimentos', 'outro_curso'], ['outro', '', 'outro']]) {
          banco.leitura.resposta = { texto: JSON.stringify({ especie, dia: '2026-12-02', curso: nome }) };
          const r = await ler();
          expect([r.especie, r.dia]).toEqual([sai, undefined]);
        }
        // O dia que ainda não chegou não é proposto.
        banco.leitura.resposta = { texto: JSON.stringify({ especie: 'certificado', dia: '2027-12-02', curso: '' }) };
        expect((await ler()).dia).toBeNull();
        banco.leitura.resposta = { motivo: 'A leitura demorou demais. Preencha os campos.' };
        expect(await ler()).toEqual({ especie: 'nao_li', aviso: 'A leitura demorou demais. Escreva o dia.' });
        const chamadas = banco.leitura.chamadas;
        expect((await recusou(ler(quem.gerente, arquivo(Buffer.from('texto solto')))))[1]).toBe('ARQUIVO_INVALIDO');
        expect((await recusou(ler(quem.gerenteDoNorte)))[0]).toBeGreaterThanOrEqual(400);
        expect(banco.leitura.chamadas).toBe(chamadas);
        expect(await q(`select 1 from salao_curso where tenant_id = $1`, [T])).toEqual([]);
      } finally {
        if (antes === undefined) delete process.env.LEITOR_DE_PAPEIS;
        else process.env.LEITOR_DE_PAPEIS = antes;
      }
    });
  });

  describe('a hora da escala sem ninguém com o curso', () => {
    const descobertas = async (): Promise<any[]> => (await aba()).lojas[0].descobertas;

    it('aparece nos próximos sete dias, com a troca que resolve, e a Escala não muda', async () => {
      await curso(ana, '2026-09-10');
      await curso(bia, '2026-09-10');
      const amanha = '2027-01-20';
      await banco.naEscala(ana, banco.centro, amanha, '11:00', '17:00');
      await banco.naEscala(bia, banco.centro, amanha, '11:00', '17:00');
      await banco.naEscala(caio, banco.centro, amanha, '17:00', '23:00');
      await banco.naEscala(caio, banco.centro, '2027-01-26', '17:00', '23:00'); // o oitavo dia: fora
      const antes = await aEscala();
      expect(await descobertas()).toEqual([
        { dia: amanha, horas: 'das 17:00 às 23:00', porque: 'Trocar Ana com Caio resolve', troca: { a: { nome: 'Ana', de: '11:00 às 17:00', para: '17:00 às 23:00' }, b: { nome: 'Caio', de: '17:00 às 23:00', para: '11:00 às 17:00' } } },
      ]);
      expect(await aEscala()).toEqual(antes);
      // Coberta por quem tem o curso, some.
      await curso(caio, '2027-01-10');
      expect(await descobertas()).toEqual([]);
    });

    it('sem quem trocar, diz só isso; de hoje, só o que ainda vem; e quem está de férias não cobre a hora', async () => {
      await curso(ana, '2026-09-10');
      await banco.naEscala(caio, banco.centro, HOJE, '08:00', '16:00');
      const [d] = await descobertas();
      expect([d.dia, d.horas, d.porque, d.troca]).toEqual([HOJE, 'das 10:40 às 16:00', 'Quem está na escala nessa hora não tem o curso em dia', null]);
      await banco.naEscala(ana, banco.centro, HOJE, '08:00', '16:00');
      expect(await descobertas()).toEqual([]);
      await q(`insert into dia_especial (id, tenant_id, colaborador_id, tipo, nome, data, data_fim) values ($1, $2, $3, 'ferias', 'Férias', '2027-01-18', '2027-01-25')`, [randomUUID(), T, ana]);
      const [semEla] = await descobertas();
      expect(semEla.horas).toBe('das 10:40 às 16:00');
      // A tela não diz de ninguém por que não está.
      expect(JSON.stringify(await aba())).not.toMatch(/f[ée]rias|folga|afasta/i);
    });

    it('com o ajuste desligado, a escala não é conferida', async () => {
      await banco.naEscala(caio, banco.centro, HOJE, '08:00', '16:00');
      expect(await descobertas()).toHaveLength(1);
      const a: any = await banco.porta.mudarAjustes(quem.presidente, null, { lojaId: banco.centro.id, versao: 0, conferirEscala: false, cursoDias: 30, avisarCobrancas: 'dia' });
      expect(a).toMatchObject({ conferirEscala: false, cursoDias: 30, avisarCobrancas: 'dia', fotoMeses: 3 });
      expect((await aba()).lojas[0]).toMatchObject({ confereAEscala: false, descobertas: [] });
    });
  });

  describe('o aviso do curso a uma pessoa', () => {
    it('chega em Tarefas só dentro do turno dela, some com o "Vi" ou com o curso anotado, e ninguém mais o vê', async () => {
      const id = randomUUID();
      const r = await avisar(ana, { id, texto: 'Oi, Ana.  Vamos marcar o curso?' });
      expect(r).toMatchObject({ id, tipo: 'curso', para: { id: ana, nome: 'Ana' }, texto: 'Oi, Ana. Vamos marcar o curso?', mandadoEm: AGORA.toISOString().replace('.000Z', '.000000Z'), visto: false });
      expect((await avisar(ana, { id, texto: 'Oi, Ana. Vamos marcar o curso?' })).numero).toBe(r.numero); // a mesma tentativa
      expect((await recusou(avisar(ana, { id, texto: 'Outro texto.' })))[1]).toBe('PEDIDO_USADO');
      expect((await aba()).pessoas.find((p: any) => p.id === ana).avisada).toMatchObject({ para: 'Ana', visto: false });
      expect(await paraMim(ana)).toEqual([]); // hoje ela não está na escala
      const turno = await banco.naEscala(ana, banco.centro, HOJE, '10:38', '16:00');
      expect(await paraMim(ana)).toEqual([]); // começou há dois minutos
      jest.setSystemTime(new Date('2027-01-19T13:43:00Z'));
      expect(await paraMim(ana)).toEqual([{ id, tipo: 'curso', titulo: 'O curso que a lei pede', loja: 'Loja Centro', de: 'Gil Gerente', em: r.mandadoEm, texto: r.texto }]);
      expect(await paraMim(bia)).toEqual([]);
      expect((await recusou(() => banco.recados.vi(elaMesma(bia), id)))[1]).toBe('RECADO_NAO_ENCONTRADO');
      // De folga hoje, ela não recebe.
      await q(`insert into dia_especial (id, tenant_id, colaborador_id, tipo, nome, data) values ($1, $2, $3, 'folga', 'Folga', $4)`, [randomUUID(), T, ana, HOJE]);
      expect(await paraMim(ana)).toEqual([]);
      await q(`delete from dia_especial where colaborador_id = $1`, [ana]);
      expect((await banco.recados.vi(elaMesma(ana), id)).recados).toEqual([]);
      expect((await aba()).pessoas.find((p: any) => p.id === ana).avisada.visto).toBe(true);
      // Outro aviso, e o curso anotado depois dele: o assunto acabou.
      await avisar(ana);
      expect(await paraMim(ana)).toHaveLength(1);
      await curso(ana, '2027-01-18');
      expect(await paraMim(ana)).toEqual([]);
      expect(turno).toBeTruthy();
    });

    it('a tela velha não avisa, nem a pessoa de fora da loja; e a trilha não guarda o texto', async () => {
      await curso(ana, '2026-01-10');
      expect((await recusou(avisar(ana)))[1]).toBe('MUDOU_NO_MEIO');
      expect((await recusou(avisar(await banco.pessoa(T, 'Nilo', banco.norte))))[1]).toBe('PESSOA_NAO_ENCONTRADA');
      expect((await recusou(avisar(await banco.pessoa(T2, 'Xica', null))))[1]).toBe('PESSOA_NAO_ENCONTRADA');
      const r = await avisar(bia, { texto: 'Um texto só meu.' });
      expect((await banco.trilhaDaqui('recado_mandado'))[0]).toMatchObject({ detalhe: { numero: r.numero, tipo: 'curso', para: 'Bia' }, loja: banco.centro.id });
      expect(await q(`select count(*)::int as n from salao_recado where tenant_id = $1`, [T])).toEqual([{ n: 1 }]);
    });
  });

  describe('a lista da noite: só com "enviar" e o número', () => {
    let noite: any;
    beforeEach(async () => {
      await banco.contar(quem.gerente, banco.centro);
      noite = await banco.show(quem.gerente, banco.centro);
    });

    it('nada sai sem a frase; com ela, chega a quem foi escolhido; duas vezes, uma só', async () => {
      const r = await preparar({ tipo: 'lista', noiteId: noite.id });
      expect(r).toMatchObject({ tipo: 'lista', frase: `enviar ${r.numero}`, mandadoEm: null, para: { nome: 'Ana' } });
      expect(r.texto).toContain('Show na Loja Centro: sábado, 23/01, das 20:00 às 23:00. A casa abre às 18:00.');
      expect(r.texto).toContain('• Placa do couvert na entrada (sem o valor avisado antes, o cliente pode não pagar).');
      expect(r.texto).toContain('• As mesas de fora entram às 00:45.');
      expect(r.texto).not.toMatch(/R\$|—/);
      expect(await paraMim(ana)).toEqual([]);
      for (const errada of ['enviar', `${r.numero}`, `enviar ${r.numero + 1}`, 'sim']) expect((await recusou(enviar(r, errada)))[1]).toBe('FRASE_ERRADA');
      expect(await paraMim(ana)).toEqual([]);
      const [a, b] = await banco.juntasNoSalao(() => enviar(r), () => enviar(r, `  ENVIAR ${r.numero} `));
      expect(codigos([a, b])).toEqual(['feito', 'feito']);
      expect(await banco.trilhaDaqui('recado_mandado')).toHaveLength(1);
      expect(await paraMim(ana)).toMatchObject([{ titulo: 'A lista da noite de show', de: 'Gil Gerente' }]);
      expect((await banco.porta.noite(quem.gerente, onde(quem.gerente), noite.id, { lojaId: banco.centro.id }) as any).lista).toMatchObject({ para: 'Ana', visto: false });
    });

    it('se mudou alguma coisa depois de abrir, volta o texto novo e nada sai; a virada do dia não é mudança', async () => {
      const r = await preparar({ tipo: 'lista', noiteId: noite.id });
      await banco.foto(quem.gerente, banco.centro, 'couvert');
      const e: any = await enviar(r).then(() => null, (x) => x);
      expect([e.getStatus(), e.getResponse().code]).toEqual([409, 'MUDOU']);
      const novo = e.getResponse().details.recado;
      expect([novo.id, novo.numero, novo.mandadoEm]).toEqual([r.id, r.numero, null]);
      expect(novo.texto).not.toContain('Placa do couvert');
      jest.setSystemTime(new Date('2027-01-22T13:00:00Z'));
      expect((await enviar(novo)).texto).toContain('Show na Loja Centro: amanhã, das 20:00');
    });

    it('volta ao celular duas horas antes de a casa abrir, com o que ainda falta agora', async () => {
      const r = await preparar({ tipo: 'lista', noiteId: noite.id });
      await enviar(r);
      await banco.recados.vi(elaMesma(ana), r.id);
      expect(await paraMim(ana)).toEqual([]);
      jest.setSystemTime(new Date('2027-01-23T18:59:00Z')); // 15:59, e a casa abre às 18:00
      expect(await paraMim(ana)).toEqual([]);
      jest.setSystemTime(new Date('2027-01-23T19:00:00Z'));
      await banco.foto(quem.gerente, banco.centro, 'couvert');
      const [deNovo] = await paraMim(ana);
      expect(deNovo.texto).toContain('Show na Loja Centro: hoje');
      expect(deNovo.texto).not.toContain('Placa do couvert');
      await banco.recados.vi(elaMesma(ana), r.id);
      expect(await paraMim(ana)).toEqual([]);
    });

    it('a noite desmarcada ou passada não manda nem fica na tela de ninguém', async () => {
      const r = await preparar({ tipo: 'lista', noiteId: noite.id });
      await enviar(r);
      const outro = await preparar({ tipo: 'lista', noiteId: noite.id, paraId: bia });
      await banco.porta.desmarcar(quem.gerente, onde(quem.gerente), noite.id, { lojaId: banco.centro.id, naoTeve: false, versao: 1 });
      expect(await paraMim(ana)).toEqual([]);
      expect((await recusou(enviar(outro)))[1]).toBe('NOITE_NAO_ENCONTRADA');
      const nova = await banco.show(quem.gerente, banco.centro, SABADO);
      jest.setSystemTime(new Date('2027-01-25T13:00:00Z'));
      expect((await recusou(preparar({ tipo: 'lista', noiteId: nova.id })))[1]).toBe('NOITE_PASSOU');
      expect((await recusou(preparar({ tipo: 'lista' })))[1]).toBe('FALTA_A_NOITE');
    });

    it('cada gerente só manda o da loja dele, também pelo número', async () => {
      const r = await preparar({ tipo: 'lista', noiteId: noite.id });
      expect((await recusou(banco.porta.enviarRecado(quem.gerenteDoNorte, onde(quem.gerenteDoNorte), r.id, { lojaId: banco.norte.id, escrito: r.frase })))[1]).toBe('RECADO_NAO_ENCONTRADO');
      expect(await banco.recados.pelosNumeros(quem.gerenteDoNorte, onde(quem.gerenteDoNorte), [r.numero])).toEqual([]);
      expect(await banco.recados.pelosNumeros(quem.gerente, onde(quem.gerente), [r.numero, r.numero + 50])).toMatchObject([{ id: r.id, lojaId: banco.centro.id }]);
      expect(await paraMim(ana)).toEqual([]);
    });

    it('ou a trilha e o recado, ou nenhum dos dois', async () => {
      const r = await preparar({ tipo: 'lista', noiteId: noite.id });
      const semTrilha = banco.semATrilha();
      await expect(semTrilha.enviarRecado(quem.gerente, onde(quem.gerente), r.id, { lojaId: banco.centro.id, escrito: r.frase })).rejects.toThrow();
      await expect(semTrilha.reclamouDoSom(quem.gerente, onde(quem.gerente), { lojaId: banco.centro.id, id: randomUUID() })).rejects.toThrow();
      expect(await q(`select (select count(*) from salao_recado where tenant_id = $1 and mandado_em is not null)::int as r, (select count(*) from salao_som where tenant_id = $1)::int as s`, [T])).toEqual([{ r: 0, s: 0 }]);
    });
  });

  describe('as cobranças para conferir e a pergunta de uma delas', () => {
    let couvert: string;
    beforeEach(async () => {
      await banco.contar(quem.gerente, banco.centro);
      couvert = await banco.novo('produto', { tenant_id: T, nome: 'Couvert artístico', tipo: 'produzido', preco_venda: 13.37 });
    });
    const marcar = () => banco.porta.marcarItens(quem.gerente, onde(quem.gerente), { lojaId: banco.centro.id, versao: 1, itens: [{ id: couvert, tipo: 'couvert' }] });

    it('as cobranças vão sem valor nenhum, e sem cobrança não há o que mandar', async () => {
      expect((await recusou(preparar({ tipo: 'cobrancas' })))[1]).toBe('NADA_A_MANDAR');
      await banco.conta({ mesa: '4', minutos: 90, linhas: [[couvert, 2, 13.37]] });
      await marcar();
      const r = await preparar({ tipo: 'cobrancas' });
      expect(r.texto).toMatch(/^Para conferir na Loja Centro: uma cobrança dos últimos 30 dias\.\n\n• Couvert em noite sem show: 1 conta\./);
      expect(semSorteio(r.texto)).not.toMatch(/R\$|13,37|26,74|1337|2674/);
      await enviar(r);
      expect(await paraMim(ana)).toMatchObject([{ titulo: 'Cobranças para conferir', texto: r.texto }]);
      const a: any = await banco.porta.asCobrancas(quem.gerente, onde(quem.gerente), {});
      expect(a.lojas[0].mandadas).toMatchObject({ para: 'Ana' });
      expect(a.lojas[0].equipe.map((p: any) => p.nome)).toEqual(expect.arrayContaining(['Ana', 'Bia', 'Caio', 'Gil Gerente']));
    });

    it('a pergunta sai pronta e a pessoa muda; o caso já resolvido não pergunta mais', async () => {
      await banco.conta({ mesa: '4', minutos: 90, linhas: [[couvert, 2, 13.37]] });
      await marcar();
      const ver = async (): Promise<any> => ((await banco.porta.asCobrancas(quem.gerente, onde(quem.gerente), {})) as any).cobrancas[0];
      const c = await ver();
      expect(c.pergunta).toBe('couvert em noite sem show: 1 conta. Você sabe o que aconteceu?');
      const perguntar = (o: object = {}): Promise<any> => banco.porta.perguntar(quem.gerente, onde(quem.gerente), { lojaId: banco.centro.id, id: randomUUID(), tipo: c.tipo, chave: c.chave, paraId: bia, texto: `Bia, ${c.pergunta}`, ...o }) as any;
      await perguntar();
      expect((await ver()).perguntada).toMatchObject({ para: 'Bia', visto: false });
      expect(await paraMim(bia)).toMatchObject([{ titulo: 'Uma pergunta para você', texto: 'Bia, couvert em noite sem show: 1 conta. Você sabe o que aconteceu?' }]);
      expect((await recusou(perguntar({ chave: '2027-01-02' })))[1]).toBe('MUDOU_NO_MEIO');
      await banco.porta.decidir(quem.gerente, onde(quem.gerente), { lojaId: banco.centro.id, id: randomUUID(), tipo: c.tipo, chave: c.chave, ate: c.ate, situacao: 'resolvida' });
      expect((await recusou(perguntar()))[1]).toBe('MUDOU_NO_MEIO');
    });
  });

  describe('o vizinho reclamou do som', () => {
    const reclamou = (o: object = {}): Promise<any> => banco.porta.reclamouDoSom(quem.gerente, onde(quem.gerente), { lojaId: banco.centro.id, id: randomUUID(), ...o }) as any;
    const toque = (qual: 'baixouOSom' | 'desfazerOSom', id: string, u = quem.gerente): Promise<any> => banco.porta[qual](u, onde(u), id, { lojaId: u.unidadeId ?? banco.centro.id }) as any;

    it('guarda a hora de cada uma e a de quando baixou, conta quantas em 30 dias, e não diz de quem é a queixa', async () => {
      jest.setSystemTime(new Date('2027-01-17T04:10:00Z')); // 01:10 de domingo: a noite de sábado
      expect(await reclamou({ hora: '22:20' })).toMatchObject([{ loja: 'Loja Centro', dia: '2027-01-16', hora: '22:20', vez: 1, baixouAs: null }]);
      jest.setSystemTime(AGORA);
      const id = randomUUID();
      expect((await reclamou({ id })).map((s: any) => [s.dia, s.hora, s.vez])).toEqual([[HOJE, '10:40', 2], ['2027-01-16', '22:20', 1]]);
      expect(await reclamou({ id })).toHaveLength(2); // a mesma tentativa
      expect((await recusou(reclamou({ hora: '11:00' })))[1]).toBe('HORA_FORA');
      jest.setSystemTime(new Date(AGORA.getTime() + 4 * 60_000));
      expect((await toque('baixouOSom', id))[0]).toMatchObject({ id, baixouAs: '10:44', porNome: 'Gil Gerente' });
      jest.setSystemTime(new Date(AGORA.getTime() + 9 * 60_000));
      expect((await toque('baixouOSom', id))[0].baixouAs).toBe('10:44');
      expect((await recusou(toque('desfazerOSom', id, quem.gerenteDoNorte)))[1]).toBe('SOM_NAO_ENCONTRADO');
      expect((await toque('desfazerOSom', id)).map((s: any) => s.vez)).toEqual([1]);
      expect(((await banco.porta.aba(quem.gerente, onde(quem.gerente), {})) as any).sons).toHaveLength(1);
      // Passados 30 dias, ela não conta mais.
      jest.setSystemTime(new Date('2027-02-20T13:00:00Z'));
      expect((await reclamou()).map((s: any) => s.vez)).toEqual([1]);
    });
  });

  describe('o prazo de guardar e a chave desligada', () => {
    it('o recado e o som de mais de um ano saem com a rotina', async () => {
      await avisar(ana);
      await avisar(bia);
      await banco.porta.reclamouDoSom(quem.gerente, onde(quem.gerente), { lojaId: banco.centro.id, id: randomUUID() });
      // O banco corre no dia de verdade: as datas são contadas dele.
      await q(`update salao_recado set mandado_em = now() - interval '13 months' where para_id = $1`, [ana]);
      await q(`update salao_recado set mandado_em = now() - interval '11 months' where para_id = $1`, [bia]);
      await q(`update salao_som set reclamou_em = now() - interval '13 months' where tenant_id = $1`, [T]);
      expect(await banco.rotina.tirarRecadosAntigos(T)).toEqual({ recados: 1, sons: 1 });
      expect(await banco.rotina.tirarRecadosAntigos(T)).toEqual({ recados: 0, sons: 0 });
    });

    it('desligada: nada é lido, nada é gravado, e Tarefas não muda para ninguém', async () => {
      await banco.naEscala(ana, banco.centro, HOJE, '08:00', '16:00');
      await avisar(ana);
      expect(await paraMim(ana)).toHaveLength(1);
      delete process.env.REGRAS_DO_SALAO;
      try {
        expect(await paraMim(ana)).toEqual([]);
        for (const pedido of [() => aba(), () => avisar(bia), () => curso(bia, '2026-09-10'), () => preparar({ tipo: 'cobrancas' }), () => banco.recados.vi(elaMesma(ana), randomUUID())])
          expect((await recusou(pedido))[1]).toBe('SALAO_INDISPONIVEL');
        expect(await q(`select count(*)::int as n from salao_recado where tenant_id = $1`, [T])).toEqual([{ n: 1 }]);
      } finally {
        process.env.REGRAS_DO_SALAO = '1';
      }
    });
  });
}
