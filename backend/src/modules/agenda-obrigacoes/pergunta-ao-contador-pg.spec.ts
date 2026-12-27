import { BadRequestException, NotFoundException } from '@nestjs/common';
import { codigo, PIN, URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { montarAgenda, type EmpresaDaAgendaDeTeste } from './agenda-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PERGUNTA QUE O REGEM MANDA AO CONTADOR, com o banco de verdade e o WhatsApp da loja no lugar do de verdade: para quem vai, uma mensagem
// só por toque, e o que se diz quando ela não sai ou quando não dá para saber se saiu.

jest.setTimeout(60_000);

(URL_PG ? describe : describe.skip)('a pergunta ao contador, mandada pelo Regem (Postgres)', () => {
  const m = montarAgenda('pergunta');
  const { q, agenda, whatsapp } = m;
  const { perguntas, leitura } = agenda;
  let n: EmpresaDaAgendaDeTeste;

  beforeAll(() => m.subir(), 120_000);
  afterAll(() => m.descer(), 60_000);
  beforeEach(async () => {
    whatsapp.recusa = null;
    whatsapp.mandadas.length = 0;
    n = await m.empresaDaAgenda({ umaLojaSo: true });
  });

  const DAS = 'das.2026-11.empresa';
  const confirmar = () => q(`update obrigacao_ajuste set contador_id = $2, contador_whatsapp = '5511900000000', contador_confirmado_em = now() where tenant_id = $1`, [n.t, n.contador]);
  const mandar = async (mais: object = {}, quem = n.paulo): Promise<any> => perguntas.mandar(quem, null, DAS, mais);
  const comecouHa = (minutos: number) => q(`update obrigacao set perguntando_em = clock_timestamp() - make_interval(mins => $2) where tenant_id = $1`, [n.t, minutos]);
  const falha = (status: string, corpo = ''): Error => new BadRequestException(`Falha ao enviar (${status}): ${corpo}`);

  it('ao contato que o presidente confirmou, vai a pergunta pronta, sem nenhum valor; e a gaveta diz que ela foi mandada', async () => {
    await confirmar();
    await q(`insert into obrigacao (tenant_id, tipo, competencia, lugar, valor_centavos) values ($1, 'das', '2026-11', 'empresa', 1486235)`, [n.t]);
    const { versao }: any = await leitura.abrir(n.pedro, null, DAS);
    const r = await mandar();
    expect(r).toMatchObject({ para: 'Contábil de Teste', numero: '(11) 90000-0000', contato: 'confirmado', repetida: false, anotada: true });
    expect(whatsapp.mandadas).toEqual([{ tenantId: n.t, numero: '5511900000000', texto: r.texto }]);
    expect(r.texto).toMatch(/^Olá, Contábil de Teste! .* Sobre: DAS de novembro, que venceu segunda, 21\/12\. /);
    expect(r.texto).not.toMatch(/14\.862|R\$/);
    const depois: any = await leitura.abrir(n.pedro, null, DAS);
    expect(depois.oQueAconteceu.map((x: any) => x.texto)).toEqual([expect.stringMatching(/: a pergunta foi mandada ao contador, pelo WhatsApp da loja \(Paulo\)\.$/)]);
    expect(m.auditados.filter((a) => a.tenantId === n.t).map((a) => a.acao)).toEqual(['agenda_perguntou']);
    // Perguntar não muda a obrigação: quem estava com a gaveta aberta continua podendo gravar.
    expect(depois.versao).toBe(versao);
  });

  it('dois toques juntos, ou outro nos dois minutos seguintes, mandam uma mensagem só; depois disso, vai outra', async () => {
    await confirmar();
    const r = await m.juntos(...m.vez(n.t), [() => mandar(), () => mandar({}, n.pedro)]);
    expect(r.map((x: any) => x.value.repetida).sort()).toEqual([false, true]);
    expect(await mandar()).toMatchObject({ repetida: true, anotada: true });
    expect(whatsapp.mandadas).toHaveLength(1);
    expect(await m.eventos(n.t)).toEqual(['perguntou']);
    await comecouHa(3);
    expect(await mandar()).toMatchObject({ repetida: false });
    expect(whatsapp.mandadas).toHaveLength(2);
  });

  it('o contato que ninguém confirmou só recebe com a marca do que a pessoa viu; o que mudou não recebe', async () => {
    const recusa: any = await mandar().catch((x) => x);
    expect(recusa).toMatchObject(codigo('CONFIRA_O_CONTATO'));
    expect(recusa.response.message).toBe('Ninguém confirmou este contato ainda. Confira se é ele mesmo: Contábil de Teste, (11) 90000-0000.');
    const { marca } = await perguntas.preparar(n.paulo, null, DAS);
    expect(recusa.response.details).toEqual({ para: 'Contábil de Teste', numero: '(11) 90000-0000', marca });
    // Trocado depois que a pessoa leu: a marca é de outro.
    await q(`update contador set whatsapp = '11911111111' where id = $1`, [n.contador]);
    await expect(mandar({ contato: marca })).rejects.toMatchObject(codigo('CONFIRA_O_CONTATO'));
    expect(whatsapp.mandadas).toEqual([]);
    const deAgora = await perguntas.preparar(n.paulo, null, DAS);
    expect(await mandar({ contato: deAgora.marca, texto: ' Já saiu? ' })).toMatchObject({ repetida: false, texto: 'Já saiu?', contato: 'nao_confirmado' });
    expect(whatsapp.mandadas).toEqual([{ tenantId: n.t, numero: '5511911111111', texto: 'Já saiu?' }]);
    // Confirmado, e trocado por outra tela: nada sai, nem com a marca.
    await comecouHa(3);
    await confirmar();
    await expect(mandar({ contato: deAgora.marca })).rejects.toMatchObject(codigo('CONTATO_MUDOU'));
    expect(whatsapp.mandadas).toHaveLength(1);
  });

  it('pela tela: vai o texto que a pessoa leu e mudou, só ao contato que ela viu, e volta a gaveta de agora', async () => {
    const pelaTela = async (corpo: unknown, quem = n.paulo): Promise<any> => perguntas.pelaTela(quem, null, DAS, corpo);
    await confirmar();
    const { pergunta }: any = await leitura.abrir(n.paulo, null, DAS);
    expect(pergunta).toEqual({
      para: 'Contábil de Teste', numero: '(11) 90000-0000', contato: 'confirmado', texto: expect.stringMatching(/^Olá, Contábil de Teste! /), marca: expect.stringMatching(/^[0-9a-f]{12}$/), peloRegem: true,
    });
    const { texto, marca } = pergunta;
    for (const torto of [{ texto }, { contato: marca }, { texto, contato: 'x' }, { texto, contato: marca, numero: '11911111111' }, { texto: '   ', contato: marca }, { texto: 'a'.repeat(601), contato: marca }])
      await expect(pelaTela(torto)).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
    await expect(pelaTela({ texto, contato: marca }, n.gerson)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    expect([whatsapp.mandadas, await m.eventos(n.t)]).toEqual([[], []]);

    const r = await pelaTela({ texto: '  Já saiu a guia? ', contato: marca });
    expect(r).toEqual({ ok: true, para: 'Contábil de Teste', numero: '(11) 90000-0000', contato: 'confirmado', anotada: true, obrigacao: expect.objectContaining({ id: DAS }) });
    expect(r.obrigacao.oQueAconteceu.map((x: any) => x.texto)).toEqual([expect.stringMatching(/a pergunta foi mandada ao contador, pelo WhatsApp da loja \(você\)\.$/)]);
    expect(whatsapp.mandadas).toEqual([{ tenantId: n.t, numero: '5511900000000', texto: 'Já saiu a guia?' }]);
    expect(await pelaTela({ texto, contato: marca })).toMatchObject({ ok: true, repetido: true, anotada: true });
    expect(whatsapp.mandadas).toHaveLength(1);

    // Trocado e confirmado de novo com a tela aberta: a pessoa olha antes para quem vai.
    await comecouHa(3);
    await q(`update contador set whatsapp = '11911111111' where id = $1`, [n.contador]);
    await q(`update obrigacao_ajuste set contador_whatsapp = '5511911111111' where tenant_id = $1`, [n.t]);
    const recusa: any = await pelaTela({ texto, contato: marca }).catch((x) => x);
    expect(recusa).toMatchObject(codigo('CONFIRA_O_CONTATO'));
    expect(recusa.response.message).toBe('O contato do contador mudou depois que você abriu. Confira se é ele mesmo: Contábil de Teste, (11) 91111-1111.');
    expect(whatsapp.mandadas).toHaveLength(1);
  });

  it('trocado entre a leitura e o envio, o contato novo não recebe', async () => {
    await confirmar();
    const achar = agenda.gravacao.naVez.bind(agenda.gravacao);
    const espia = jest.spyOn(agenda.gravacao, 'naVez').mockImplementationOnce(async (...a: any[]) => {
      await q(`update contador set whatsapp = '11911111111' where id = $1`, [n.contador]);
      return (achar as any)(...a);
    });
    await expect(mandar()).rejects.toMatchObject(codigo('CONTATO_MUDOU'));
    espia.mockRestore();
    expect(whatsapp.mandadas).toEqual([]);
    expect(await m.eventos(n.t)).toEqual([]);
  });

  it('o que não saiu, com certeza, diz por que e solta a vez; o que ficou sem resposta não se repete sozinho', async () => {
    await confirmar();
    const recusas: [Error, string, RegExp][] = [
      [falha('401', 'instância desligada'), 'ENVIO_FALHOU', /^O WhatsApp da loja recusou a mensagem\. Nada foi mandado: confira em Delivery › WhatsApp/],
      [new NotFoundException('Cardápio não configurado.'), 'LOJA_SEM_WHATSAPP', /^O WhatsApp da loja não está ligado ao Regem\. Nada foi mandado/],
      [falha('400', '{"message":[{"exists":false,"number":"5511900000000"}]}'), 'NUMERO_DO_CONTADOR', /final 0000\. Nada foi mandado: confira em Financeiro › Impostos e obrigações › Ajustes\.$/],
    ];
    for (const [erro, code, frase] of recusas) {
      whatsapp.recusa = erro;
      const r: any = await mandar().catch((x) => x);
      expect([code, r?.response?.code, r?.response?.message]).toEqual([code, code, expect.stringMatching(frase)]);
      expect((await q(`select perguntando_em from obrigacao where tenant_id = $1`, [n.t]))[0].perguntando_em).toBeNull();
    }
    whatsapp.recusa = falha('sem resposta');
    await expect(mandar()).rejects.toMatchObject(codigo('ENVIO_INCERTO'));
    // Pode ter ido: por dois minutos, o segundo toque não manda outra.
    whatsapp.recusa = null;
    expect(await mandar()).toMatchObject({ repetida: true });
    expect(whatsapp.mandadas).toEqual([]);
    expect(await m.eventos(n.t)).toEqual([]);
    await comecouHa(3);
    expect(await mandar()).toMatchObject({ repetida: false });
    expect(whatsapp.mandadas).toHaveLength(1);
  });

  it('mandou e não conseguiu anotar: quem mandou fica sabendo, e a vez continua pega', async () => {
    await confirmar();
    const achar = agenda.gravacao.naVez.bind(agenda.gravacao);
    const espia = jest.spyOn(agenda.gravacao, 'naVez').mockImplementationOnce((...a: any[]) => (achar as any)(...a)).mockRejectedValueOnce(new Error('caiu'));
    expect(await mandar()).toMatchObject({ repetida: false, anotada: false });
    espia.mockRestore();
    expect(whatsapp.mandadas).toHaveLength(1);
    expect(await mandar()).toMatchObject({ repetida: true });
    expect(whatsapp.mandadas).toHaveLength(1);
  });

  it('sem o contato, com o ajuste desligado, do que já foi pago, do gerente ou com a chave desligada, nada sai', async () => {
    await confirmar();
    await q(`update obrigacao_ajuste set mister_pergunta = false where tenant_id = $1`, [n.t]);
    expect(await perguntas.preparar(n.paulo, null, DAS)).toMatchObject({ peloRegem: false, link: expect.stringContaining('wa.me/5511900000000?text=') });
    await expect(mandar()).rejects.toMatchObject(codigo('PERGUNTA_DESLIGADA'));
    await q(`update obrigacao_ajuste set mister_pergunta = true where tenant_id = $1`, [n.t]);

    const salario = `salario.2026-11.${n.centro}`;
    await agenda.obrigacoes.darBaixa(n.paulo, null, salario, { versao: '0', pagoEm: '2026-12-07', pin: PIN });
    await expect(perguntas.mandar(n.paulo, null, salario)).rejects.toMatchObject(codigo('JA_PAGA'));
    await expect(mandar({}, n.gerson)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    await expect(perguntas.preparar(n.gerson, n.centro, salario)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));

    const outra = await m.empresaDaAgenda({ umaLojaSo: true, semContador: true });
    expect(await perguntas.preparar(outra.paulo, null, DAS)).toMatchObject({ para: null, numero: null, contato: 'falta', peloRegem: false, link: expect.stringContaining('wa.me/?text=') });
    await expect(perguntas.mandar(outra.paulo, null, DAS)).rejects.toMatchObject(codigo('SEM_CONTATO'));

    process.env.AGENDA_OBRIGACOES = '';
    try {
      await expect(mandar()).rejects.toMatchObject(codigo('AGENDA_DESLIGADA'));
    } finally {
      process.env.AGENDA_OBRIGACOES = '1';
    }
    expect(whatsapp.mandadas).toEqual([]);
  });
});
