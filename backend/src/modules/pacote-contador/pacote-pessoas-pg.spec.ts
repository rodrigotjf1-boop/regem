import { randomUUID } from 'node:crypto';
import { BadRequestException, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { codigo, PIN, PIN_ERRADO, recusou, URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import { montarPacote, type CasaDoPacote } from './pacote-banco.teste-spec';
import { NAO_CHEGOU, NAO_SAIU } from './pacote-whatsapp.service';
import { AJUSTES_DE_FABRICA } from './pacote-ajustes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Quem recebe o pacote, contra o Postgres e com os serviços de verdade: escolher com o PIN, os dois códigos, a troca que avisa o endereço antigo, a fila do
// que sai e os ajustes. O Resend e o WhatsApp são de mentira (`pacote-correio.teste-spec.ts`): nada sai daqui.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(180_000);

const RITA = { nome: 'Rita Moraes', cuida: 'fiscal', email: 'rita@contabilhorizonte.exemplo', whatsapp: '(21) 5555-0142' } as const;
const NUMERO = '552155550142';
const NADA = { pessoas: 0, contatos: 0, recados: 0, eventos: 0 };

comBanco('quem recebe o pacote (Postgres)', () => {
  const p = montarPacote('pacote_pessoas');
  const { q, correio, pessoas, ajustes, recados } = p;
  const logs: string[] = [];
  let casa: CasaDoPacote;
  let paulo: AuthUser;

  const nova = (x: Record<string, unknown> = {}) => ({ chave: randomUUID(), pin: PIN, ...RITA, ...x });
  const gravado = async (t = casa.t) => {
    const conta = (tabela: string) => `(select count(*) from ${tabela} where tenant_id = $1)::int`;
    return (await q(`select ${conta('pacote_pessoa')} as pessoas, ${conta('pacote_contato')} as contatos, ${conta('pacote_recado')} as recados, ${conta('pacote_evento')} as eventos`, [t]))[0];
  };
  const errosDoPin = async (u = paulo): Promise<number> => (await q('select coalesce(sum(erros), 0)::int as n from pacote_pin where tenant_id = $1 and colaborador_id = $2', [u.tenantId, u.colaboradorId]))[0].n;
  const recadosDe = (t = casa.t) => q('select canal, tipo, situacao, tentativas, erro, para, texto from pacote_recado where tenant_id = $1 order by criado_em, canal', [t]);
  const eventos = async (t = casa.t) => (await q('select acao, por_nome as por, perfil from pacote_evento where tenant_id = $1 order by ordem', [t])).map((e: any) => [e.acao, e.por, e.perfil]);
  /** A pessoa abre a página e digita os dois códigos que recebeu. */
  const confirmar = (email: string = RITA.email, numero = NUMERO) => pessoas.confirmar(correio.enderecoPara(email), correio.codigosPara(email, numero));
  const naLista = async (id: string) => (await pessoas.lista(casa.t)).find((x) => x.id === id)!;
  /** Rita na lista, com o contato conferido por ela. */
  const ritaConferida = async () => {
    const { pessoa } = await pessoas.criar(paulo, nova());
    await confirmar();
    return naLista(pessoa.id);
  };
  const naVez = (t = casa.t) => (c: any) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`pacote:${t}`]);
  /** Um link vivo dela, como o do mês passado. */
  const linkVivo = async (pessoa: { id: string; nome: string; cuida: string }, partes: string): Promise<void> => {
    const mes = await casa.por('pacote_mes', { mes: '2026-11' });
    await q(
      `insert into pacote_envio (tenant_id, mes_id, pessoa_id, tipo, nome, cuida, partes, link_hash, vale_ate, vence_em, chave)
       values ($1, $2, $3, 'mes', $4, $5, $6, $7, '2027-01-12', clock_timestamp() + interval '7 days', $8)`,
      [casa.t, mes, pessoa.id, pessoa.nome, pessoa.cuida, partes, randomUUID().replace(/-/g, '').repeat(2), randomUUID()],
    );
  };
  const linkParou = async () => (await q('select parado_porque as porque from pacote_envio where tenant_id = $1', [casa.t])).map((e: any) => e.porque);
  /** O tempo passa na fila: o que estava para depois fica na vez. */
  const passouAEspera = (t = casa.t) => q(`update pacote_recado set proxima_em = clock_timestamp() - interval '1 second' where tenant_id = $1 and situacao = 'na_fila'`, [t]);

  beforeAll(async () => {
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation((...a: unknown[]) => void logs.push(JSON.stringify(a)));
    await p.subir();
  });
  afterAll(async () => {
    await p.descer();
    jest.restoreAllMocks();
  });
  beforeEach(async () => {
    correio.limpar();
    logs.length = 0;
    casa = await p.novaEmpresa();
    paulo = casa.paulo;
  });

  describe('quem pode', () => {
    it('desligado, nenhuma porta lê, grava nem manda nada', async () => {
      delete process.env.PACOTE_DO_CONTADOR;
      try {
        const portas = [
          () => pessoas.criar(paulo, nova()), () => pessoas.mudar(paulo, randomUUID(), {}), () => pessoas.mandarCodigos(paulo, randomUUID(), {}), () => pessoas.remover(paulo, randomUUID(), {}),
          () => pessoas.conferencia('A'.repeat(32)), () => pessoas.codigoDeNovo('A'.repeat(32)), () => pessoas.confirmar('A'.repeat(32), {}), () => ajustes.ver(paulo), () => ajustes.mudar(paulo, {}), () => p.pin.pagina(paulo),
        ];
        // Nem o banco: cada porta recusa antes da primeira consulta.
        const lido = jest.spyOn(p.db, 'execute');
        for (const porta of portas) await expect(porta()).rejects.toMatchObject(codigo('PACOTE_INDISPONIVEL'));
        expect(lido).not.toHaveBeenCalled();
        lido.mockRestore();
      } finally {
        process.env.PACOTE_DO_CONTADOR = '1';
      }
      expect([await gravado(), await errosDoPin(), correio.emails.length, correio.whatsapps.length]).toEqual([NADA, 0, 0, 0]);
    });

    it('o gerente não escolhe, não muda e não vê os contatos, nem com um PIN de aprovação', async () => {
      const rita = await ritaConferida();
      const marina = await casa.pessoa('Marina', 'gerente', true, { ver_valores: true });
      const portas = [
        () => pessoas.criar(marina, nova({ email: 'outra@a.exemplo' })), () => pessoas.mudar(marina, rita.id, { versao: rita.versao, nome: 'Outra' }), () => pessoas.mandarCodigos(marina, rita.id, { versao: rita.versao }),
        () => pessoas.remover(marina, rita.id, { versao: rita.versao }), () => ajustes.ver(marina), () => ajustes.mudar(marina, { versao: 0, compra: false }),
      ];
      for (const porta of portas) await expect(porta()).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      expect([await naLista(rita.id), await errosDoPin(marina)]).toEqual([rita, 0]);
    });

    it('a pessoa de uma empresa não existe para a outra', async () => {
      const rita = await ritaConferida();
      const vizinha = await p.novaEmpresa();
      for (const porta of [() => pessoas.mudar(vizinha.paulo, rita.id, { versao: rita.versao, nome: 'Outra' }), () => pessoas.remover(vizinha.paulo, rita.id, { versao: rita.versao }), () => pessoas.mandarCodigos(vizinha.paulo, rita.id, { versao: 1 })])
        await expect(porta()).rejects.toMatchObject(codigo('PESSOA_NAO_ENCONTRADA'));
      expect([await pessoas.lista(vizinha.t), (await ajustes.ver(vizinha.paulo)).pessoas, await naLista(rita.id)]).toEqual([[], [], rita]);
      // O mesmo escritório atende as duas: o e-mail repetido só é recusado dentro da mesma empresa.
      await expect(pessoas.criar(vizinha.paulo, nova())).resolves.toMatchObject({ pessoa: { email: RITA.email } });
    });
  });

  describe('o contato novo', () => {
    it('entra com o PIN, e os dois códigos saem por caminhos diferentes; nada deles fica na resposta, no banco nem no log', async () => {
      const r = await pessoas.criar(paulo, nova());
      const { id, versao } = r.pessoa;
      expect(r).toEqual({
        antigo: null, frase: 'Códigos mandados. O contato vale quando os dois forem digitados.',
        pessoa: {
          id, nome: 'Rita Moraes', cuida: 'fiscal', recebe: 'Notas, vendas, bebida, estoque e banco', email: RITA.email, finalDoWhatsapp: '42', situacao: 'esperando', conferidoEm: null,
          esperaAte: expect.any(String), codigos: [{ canal: 'email', situacao: 'mandado', frase: null }, { canal: 'whatsapp', situacao: 'mandado', frase: null }], doCadastro: false, versao,
        },
      });
      expect([correio.emails.length, correio.whatsapps.length, correio.doWhatsapp(NUMERO).por]).toEqual([1, 1, 'qr']);
      const endereco = correio.enderecoPara(RITA.email);
      const { codigoEmail, codigoWhatsapp } = correio.codigosPara(RITA.email, NUMERO);
      const [oEmail, oWhatsapp] = [correio.doEmail(RITA.email), correio.doWhatsapp(NUMERO).texto];
      expect([oEmail.html.includes(codigoWhatsapp), oEmail.texto.includes(codigoWhatsapp), oWhatsapp.includes(endereco), oWhatsapp.includes(codigoEmail)]).toEqual([false, false, false, false]);

      const guardado = await Promise.all(['pacote_pessoa', 'pacote_contato', 'pacote_recado', 'pacote_evento', 'pacote_pin', 'audit_log'].map((t) => q(`select * from ${t} where tenant_id = $1`, [casa.t])));
      const tudo = semSorteio([r, guardado, p.auditados, logs]);
      for (const segredo of [endereco, codigoEmail, codigoWhatsapp, PIN]) expect([segredo, tudo.includes(segredo)]).toEqual([segredo, false]);
      // Na auditoria, que o gerente também lê, vai só o que foi mexido.
      expect([p.auditou(casa.t, 'pacote_contador_pessoa').map((a) => a.detalhe), JSON.stringify(p.auditados).includes(RITA.email)]).toEqual([[{ o_que: 'nova' }], false]);
      expect(await eventos()).toEqual([['pessoa_nova', 'Paulo', 'presidente']]);
    });

    it('só vale depois dos dois códigos: errar um conta e não diz qual, e o segundo toque responde como o primeiro', async () => {
      const { pessoa } = await pessoas.criar(paulo, nova());
      const [endereco, certos] = [correio.enderecoPara(RITA.email), correio.codigosPara(RITA.email, NUMERO)];
      const outro = (c: string) => String((Number(c) + 1) % 1_000_000).padStart(6, '0');
      expect(await pessoas.conferencia(endereco)).toEqual({ empresa: 'Rede de Teste', nome: 'Rita Moraes', finalDoWhatsapp: '42', valeAte: expect.any(String), restam: 5, codigo: { saiu: true, frase: null, oi: null } });
      const erros = [{ ...certos, codigoEmail: outro(certos.codigoEmail) }, { ...certos, codigoWhatsapp: outro(certos.codigoWhatsapp) }, { codigoEmail: certos.codigoWhatsapp, codigoWhatsapp: certos.codigoEmail }];
      for (const [i, c] of erros.entries())
        await expect(pessoas.confirmar(endereco, c)).rejects.toMatchObject({ response: { code: 'CODIGO_ERRADO', details: { restam: 4 - i }, message: `Um dos códigos não confere. Restam ${4 - i} tentativas.` } });
      await expect(pessoas.confirmar(endereco, { ...certos, codigoEmail: '12' })).rejects.toMatchObject(codigo('CODIGO_FORMATO'));
      expect([(await naLista(pessoa.id)).situacao, (await pessoas.conferencia(endereco))?.restam]).toEqual(['esperando', 2]);

      const feito = { confirmado: true, frase: 'Contato confirmado. O link do próximo pacote chega no seu e-mail.' };
      const comEspaco = (c: string) => `${c.slice(0, 3)} ${c.slice(3)}`;
      expect(await pessoas.confirmar(endereco, { codigoEmail: comEspaco(certos.codigoEmail), codigoWhatsapp: comEspaco(certos.codigoWhatsapp) })).toEqual(feito);
      expect(await pessoas.confirmar(endereco, certos)).toEqual(feito);
      await expect(pessoas.confirmar(endereco, erros[0])).rejects.toMatchObject(codigo('LINK_VENCIDO'));
      expect([await pessoas.conferencia(endereco), await naLista(pessoa.id)]).toEqual([null, expect.objectContaining({ situacao: 'conferido', conferidoEm: expect.any(String), codigos: [], esperaAte: null })]);
      expect(await eventos()).toEqual([['pessoa_nova', 'Paulo', 'presidente'], ['contato_conferido', 'Rita Moraes', 'escritorio']]);
    });

    it('dois toques juntos na página confirmam uma vez só', async () => {
      await pessoas.criar(paulo, nova());
      const [endereco, certos] = [correio.enderecoPara(RITA.email), correio.codigosPara(RITA.email, NUMERO)];
      const r = await p.cruzar(naVez(), [() => pessoas.confirmar(endereco, certos), () => pessoas.confirmar(endereco, certos)]);
      expect([r.map(recusou), (await eventos()).filter(([acao]) => acao === 'contato_conferido').length, p.auditou(casa.t, 'pacote_contador_contato').length]).toEqual([['passou', 'passou'], 1, 1]);
    });

    it('cinco códigos errados param o link, também quando chegam juntos, e a loja vê', async () => {
      const { pessoa } = await pessoas.criar(paulo, nova());
      const [endereco, certos] = [correio.enderecoPara(RITA.email), correio.codigosPara(RITA.email, NUMERO)];
      const errado = { ...certos, codigoEmail: String((Number(certos.codigoEmail) + 1) % 1_000_000).padStart(6, '0') };
      const r = await Promise.allSettled(Array.from({ length: 9 }, () => pessoas.confirmar(endereco, errado)));
      const motivos = r.map(recusou).sort();
      expect([motivos.filter((m) => m === 'CODIGO_ERRADO').length, motivos.filter((m) => m === 'CODIGO_PARADO').length, motivos.filter((m) => m === 'LINK_VENCIDO').length]).toEqual([4, 1, 4]);
      await expect(pessoas.confirmar(endereco, certos)).rejects.toMatchObject(codigo('LINK_VENCIDO'));
      expect([(await naLista(pessoa.id)).situacao, await pessoas.conferencia(endereco), (await eventos()).at(-1)]).toEqual(['parou', null, ['contato_parou', 'Rita Moraes', 'escritorio']]);
      expect(p.auditou(casa.t, 'pacote_contador_contato').map((a) => a.detalhe)).toEqual([{ o_que: 'parou' }]);
      // Mandar de novo dá um link e dois códigos novos; o de antes continua parado.
      await q(`update pacote_contato set criado_em = criado_em - interval '2 minutes' where tenant_id = $1`, [casa.t]);
      await pessoas.mandarCodigos(paulo, pessoa.id, { versao: pessoa.versao });
      expect([correio.enderecoPara(RITA.email) === endereco, await confirmar()]).toEqual([false, expect.objectContaining({ confirmado: true })]);
    });

    it('fora das 24 horas do WhatsApp oficial, a página dá o "oi" pronto, e o código sai quando ela pede de novo', async () => {
      await casa.peloOficial();
      await q(`update cardapio_config set wa_cloud_numero = '+55 21 5555-0100' where tenant_id = $1`, [casa.t]);
      await pessoas.criar(paulo, nova());
      const endereco = correio.enderecoPara(RITA.email);
      const oi = { numero: '(21) 5555-0100', link: 'https://wa.me/552155550100?text=Oi!%20Preciso%20do%20c%C3%B3digo%20para%20abrir%20o%20pacote%20do%20contador.' };
      const naoSaiu = { saiu: false, frase: NAO_CHEGOU.fora_da_janela, oi };
      expect([(await pessoas.conferencia(endereco))?.codigo, await pessoas.codigoDeNovo(endereco), correio.whatsapps.length]).toEqual([naoSaiu, naoSaiu, 0]);
      // Ela manda o "oi" e pede na hora: o que não saiu não faz esperar.
      await casa.por('whatsapp_mensagem', { telefone: NUMERO, direcao: 'entrada', texto: 'Oi! Preciso do código para abrir o pacote do contador.' });
      const saiu = { saiu: true, frase: null, oi: null };
      expect([await pessoas.codigoDeNovo(endereco), (await pessoas.conferencia(endereco))?.codigo, correio.whatsapps.map((w) => w.por)]).toEqual([saiu, saiu, ['oficial']]);
      await expect(pessoas.codigoDeNovo(endereco)).rejects.toMatchObject(codigo('ESPERE'));
      await confirmar();
      await expect(pessoas.codigoDeNovo(endereco)).rejects.toMatchObject(codigo('LINK_VENCIDO'));
      // Sem o número guardado, fica a frase; e a loja sem WhatsApp não manda ninguém escrever para ela.
      await q('update cardapio_config set wa_cloud_numero = null where tenant_id = $1', [casa.t]);
      expect([await p.whatsapp.oi(casa.t), await casa.semWhatsapp(), await p.whatsapp.oi(casa.t)]).toEqual([null, [], null]);
    });

    it('o código pedido de novo é o mesmo, sai uma vez por minuto, e para de sair quando já foi vezes demais', async () => {
      await pessoas.criar(paulo, nova());
      const [endereco, certos] = [correio.enderecoPara(RITA.email), correio.codigosPara(RITA.email, NUMERO)];
      await expect(pessoas.codigoDeNovo(endereco)).rejects.toMatchObject(codigo('ESPERE'));
      const passouUmMinuto = () => q(`update pacote_recado set pego_em = pego_em - interval '61 seconds' where tenant_id = $1 and canal = 'whatsapp'`, [casa.t]);
      await passouUmMinuto();
      // Três toques juntos são uma mensagem: quem não a levou lê que o código está saindo, ou que acabou de sair.
      const r = await Promise.allSettled([pessoas.codigoDeNovo(endereco), pessoas.codigoDeNovo(endereco), pessoas.codigoDeNovo(endereco)]);
      expect([r.map(recusou).includes('passou'), correio.whatsapps.length, correio.codigosPara(RITA.email, NUMERO)]).toEqual([true, 2, certos]);
      await q(`update pacote_recado set tentativas = 15 where tenant_id = $1 and canal = 'whatsapp'`, [casa.t]);
      await passouUmMinuto();
      await expect(pessoas.codigoDeNovo(endereco)).rejects.toMatchObject(codigo('MUITOS_CODIGOS'));
      expect([correio.whatsapps.length, await confirmar()]).toEqual([2, expect.objectContaining({ confirmado: true })]);
    });

    it('o endereço que não existe, o vencido e o de outra coisa têm a mesma resposta', async () => {
      await pessoas.criar(paulo, nova());
      const [endereco, certos] = [correio.enderecoPara(RITA.email), correio.codigosPara(RITA.email, NUMERO)];
      const outro = 'A'.repeat(32);
      expect([await pessoas.conferencia(outro), await pessoas.conferencia(`${endereco}/x`), await pessoas.conferencia("' or 1=1")]).toEqual([null, null, null]);
      await q(`update pacote_contato set vence_em = clock_timestamp() - interval '1 second' where tenant_id = $1`, [casa.t]);
      const respostas = await Promise.allSettled([
        pessoas.confirmar(outro, certos), pessoas.confirmar(endereco, certos), pessoas.confirmar('curto', certos), pessoas.codigoDeNovo(outro), pessoas.codigoDeNovo(endereco), pessoas.codigoDeNovo('curto'),
      ]);
      expect(new Set(respostas.map((r: any) => JSON.stringify(r.reason.response))).size).toBe(1);
      expect([await pessoas.conferencia(endereco), (await pessoas.lista(casa.t))[0].situacao]).toEqual([null, 'venceu']);
    });
  });

  describe('o que se recusa antes do PIN', () => {
    it('o PIN errado conta a tentativa, e nada entra nem sai', async () => {
      await expect(pessoas.criar(paulo, nova({ pin: PIN_ERRADO }))).rejects.toMatchObject(codigo('PIN_ERRADO', { restam: 4 }));
      await expect(pessoas.criar(paulo, nova({ pin: '12' }))).rejects.toMatchObject(codigo('PIN_FORMATO'));
      expect([await gravado(), await errosDoPin(), correio.emails.length, correio.whatsapps.length]).toEqual([NADA, 1, 0, 0]);
      for (let i = 0; i < 3; i++) await expect(pessoas.criar(paulo, nova({ pin: PIN_ERRADO }))).rejects.toMatchObject(codigo('PIN_ERRADO'));
      await expect(pessoas.criar(paulo, nova({ pin: PIN_ERRADO }))).rejects.toMatchObject(codigo('PIN_BLOQUEADO'));
      // Passou do teto: nem o certo entra hoje.
      expect(recusou((await Promise.allSettled([pessoas.criar(paulo, nova())]))[0])).toMatch(/^PIN_(BLOQUEADO|TRAVADO)$/);
      expect([await gravado(), semSorteio(logs).includes(PIN_ERRADO)]).toEqual([NADA, false]);
    });

    it('quem ainda não tem PIN de aprovação é avisado, e não gasta tentativa', async () => {
      const socio = await casa.pessoa('Sócio', 'presidente', false);
      await expect(pessoas.criar(socio, nova())).rejects.toMatchObject(codigo('SEM_PIN'));
      expect([await errosDoPin(socio), await gravado()]).toEqual([0, NADA]);
    });

    it('a sexta pessoa e o e-mail repetido são recusados sem gastar o PIN', async () => {
      await casa.recebe('Rita Moraes', 'fiscal');
      const [{ email }] = await pessoas.lista(casa.t);
      await expect(pessoas.criar(paulo, nova({ email: email.toUpperCase(), pin: PIN_ERRADO }))).rejects.toMatchObject(codigo('EMAIL_REPETIDO'));
      for (const nome of ['Paulo Siqueira', 'Bia Alves', 'Caio Reis', 'Duda Melo']) await casa.recebe(nome, 'folha');
      await expect(pessoas.criar(paulo, nova({ pin: PIN_ERRADO }))).rejects.toMatchObject(codigo('PESSOAS_NO_MAXIMO'));
      expect([await errosDoPin(), (await gravado()).pessoas]).toEqual([0, 5]);
    });

    it('sem e-mail neste servidor ou sem WhatsApp na loja, nada começa', async () => {
      const chave = process.env.RESEND_API_KEY;
      delete process.env.RESEND_API_KEY;
      await expect(pessoas.criar(paulo, nova({ pin: PIN_ERRADO }))).rejects.toMatchObject(codigo('SEM_EMAIL'));
      process.env.RESEND_API_KEY = chave;
      await casa.semWhatsapp();
      await expect(pessoas.criar(paulo, nova({ pin: PIN_ERRADO }))).rejects.toMatchObject(codigo('SEM_WHATSAPP'));
      expect([await gravado(), await errosDoPin(), (await ajustes.ver(paulo)).canais]).toEqual([NADA, 0, { email: true, whatsapp: 'sem_whatsapp' }]);
    });

    it('sem a chave que cifra o pacote, o serviço diz e não começa', async () => {
      const chave = process.env.SEGREDOS_CHAVE;
      delete process.env.SEGREDOS_CHAVE;
      try {
        await expect(pessoas.criar(paulo, nova())).rejects.toMatchObject(codigo('SEM_CHAVE'));
      } finally {
        process.env.SEGREDOS_CHAVE = chave;
      }
      expect(await gravado()).toEqual(NADA);
    });
  });

  describe('a mesma tentativa', () => {
    it('repetida, ou duas ao mesmo tempo, é uma pessoa e um par de códigos', async () => {
      const corpo = nova();
      const r = await p.cruzar(naVez(), [() => pessoas.criar(paulo, corpo), () => pessoas.criar(paulo, corpo)]);
      expect(r.map(recusou)).toEqual(['passou', 'passou']);
      const [um, dois] = r.map((x: any) => x.value.pessoa.id);
      const depois = await pessoas.criar(paulo, { ...corpo, pin: PIN_ERRADO });
      expect([um === dois, depois.pessoa.id === um, await gravado(), correio.emails.length, correio.whatsapps.length, p.auditou(casa.t, 'pacote_contador_pessoa').length]).toEqual([true, true, { pessoas: 1, contatos: 1, recados: 2, eventos: 1 }, 1, 1, 1]);
      await expect(pessoas.criar(paulo, { ...corpo, cuida: 'tudo' })).rejects.toMatchObject(codigo('CHAVE_USADA'));
    });

    it('duas pessoas diferentes ao mesmo tempo, na última vaga: entra uma', async () => {
      for (const nome of ['Paulo Siqueira', 'Bia Alves', 'Caio Reis', 'Duda Melo']) await casa.recebe(nome, 'folha');
      const r = await p.cruzar(naVez(), [() => pessoas.criar(paulo, nova()), () => pessoas.criar(paulo, nova({ email: 'outra@a.exemplo', whatsapp: '21 5555-0188' }))]);
      expect([r.map(recusou).sort(), (await gravado()).pessoas]).toEqual([['PESSOAS_NO_MAXIMO', 'passou'], 5]);
    });
  });

  describe('mudar e tirar', () => {
    it('o nome se corrige sem PIN, e o contato conferido continua valendo', async () => {
      const rita = await ritaConferida();
      correio.limpar();
      const r = await pessoas.mudar(paulo, rita.id, { versao: rita.versao, nome: 'Rita M. Moraes' });
      expect(r).toMatchObject({ frase: 'Salvo.', antigo: null, pessoa: { nome: 'Rita M. Moraes', situacao: 'conferido', versao: rita.versao + 1 } });
      expect([correio.emails.length, correio.whatsapps.length, await errosDoPin()]).toEqual([0, 0, 0]);
      // Nada mudou: nem versão nova.
      expect((await pessoas.mudar(paulo, rita.id, { versao: 1, nome: ' Rita  M. Moraes ' })).pessoa.versao).toBe(rita.versao + 1);
    });

    it('trocar o contato pede o PIN, avisa o endereço antigo, para o link dele e só vale depois dos códigos novos', async () => {
      const rita = await ritaConferida();
      await linkVivo(rita, '{vendas}');
      correio.limpar();
      const troca = { versao: rita.versao, email: 'rita.nova@a.exemplo', whatsapp: '21 5555-0177' };
      await expect(pessoas.mudar(paulo, rita.id, troca)).rejects.toMatchObject(codigo('PIN_FORMATO'));
      await expect(pessoas.mudar(paulo, rita.id, { ...troca, pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO'));
      expect([await naLista(rita.id), correio.emails.length, correio.whatsapps.length]).toEqual([rita, 0, 0]);

      const r = await pessoas.mudar(paulo, rita.id, { ...troca, pin: PIN });
      expect(r).toMatchObject({ frase: 'Códigos mandados ao contato novo. O antigo foi avisado.', antigo: 'avisado', pessoa: { email: 'rita.nova@a.exemplo', finalDoWhatsapp: '77', situacao: 'esperando', conferidoEm: null } });
      const [doAntigo, noAntigo] = [correio.doEmail(RITA.email).texto, correio.doWhatsapp(NUMERO).texto];
      for (const aviso of [doAntigo, noAntigo]) {
        expect(aviso).toMatch(/Rede de Teste trocou, em [a-zç]+, \d\d\/\d\d(\/\d{4})?, às \d\d:\d\d, o contato que recebe o pacote do contador\./);
        expect(aviso).not.toMatch(/rita\.nova|0177|\b77\b|\b\d{6}\b/);
      }
      expect(await linkParou()).toEqual(['contato']);
      // O endereço de antes não fica na fila depois do aviso.
      expect((await recadosDe()).filter((x: any) => x.tipo === 'contato_mudou').map((x: any) => [x.canal, x.situacao, x.para])).toEqual([['email', 'mandado', null], ['whatsapp', 'mandado', null]]);
      await confirmar('rita.nova@a.exemplo', '552155550177');
      expect((await naLista(rita.id)).situacao).toBe('conferido');
    });

    it('só o e-mail mudou: o aviso vai ao e-mail antigo, e o WhatsApp, que é o mesmo, recebe o código novo', async () => {
      const rita = await ritaConferida();
      correio.limpar();
      await pessoas.mudar(paulo, rita.id, { versao: rita.versao, email: 'rita.nova@a.exemplo', pin: PIN });
      expect([correio.emails.map((e) => e.para).sort(), correio.whatsapps.map((w) => /é o código/.test(w.texto))]).toEqual([[RITA.email, 'rita.nova@a.exemplo'].sort(), [true]]);
    });

    it('o contato que nunca foi conferido troca sem aviso, e o link antigo para', async () => {
      const { pessoa } = await pessoas.criar(paulo, nova());
      const [antigo, codigos] = [correio.enderecoPara(RITA.email), correio.codigosPara(RITA.email, NUMERO)];
      correio.limpar();
      const r = await pessoas.mudar(paulo, pessoa.id, { versao: pessoa.versao, email: 'certo@a.exemplo', pin: PIN });
      expect([r.antigo, r.frase, correio.emails.map((e) => e.para)]).toEqual([null, 'Códigos mandados. O contato vale quando os dois forem digitados.', ['certo@a.exemplo']]);
      await expect(pessoas.confirmar(antigo, codigos)).rejects.toMatchObject(codigo('LINK_VENCIDO'));
    });

    it('o que cuida muda com o PIN; deixou de ver uma parte, o link que tem para', async () => {
      const { id } = await casa.recebe('Duda Melo', 'tudo');
      const [{ versao }] = await pessoas.lista(casa.t);
      await linkVivo({ id, nome: 'Duda Melo', cuida: 'tudo' }, '{vendas,ponto}');
      await expect(pessoas.mudar(paulo, id, { versao, cuida: 'fiscal' })).rejects.toMatchObject(codigo('PIN_FORMATO'));
      const r = await pessoas.mudar(paulo, id, { versao, cuida: 'fiscal', pin: PIN });
      expect([r.pessoa.situacao, r.pessoa.recebe, await linkParou()]).toEqual(['conferido', 'Notas, vendas, bebida, estoque e banco', ['cuida']]);
      expect([correio.emails.length, correio.whatsapps.length]).toEqual([0, 0]);
    });

    it('a versão que a tela mostrou manda: quem mexe depois recebe o estado de agora, e o PIN não se gasta', async () => {
      const rita = await ritaConferida();
      await pessoas.mudar(paulo, rita.id, { versao: rita.versao, nome: 'Rita M. Moraes' });
      const mudou = { response: expect.objectContaining({ code: 'MUDOU', details: { agora: expect.objectContaining({ nome: 'Rita M. Moraes' }) } }) };
      await expect(pessoas.mudar(paulo, rita.id, { versao: rita.versao, email: 'x@a.exemplo', pin: PIN_ERRADO })).rejects.toMatchObject(mudou);
      await expect(pessoas.remover(paulo, rita.id, { versao: rita.versao })).rejects.toMatchObject(mudou);
      expect(await errosDoPin()).toBe(0);
      // As duas trocas juntas, com a mesma versão: vale uma.
      const v = rita.versao + 1;
      const r = await p.cruzar(naVez(), [() => pessoas.mudar(paulo, rita.id, { versao: v, cuida: 'folha', pin: PIN }), () => pessoas.mudar(paulo, rita.id, { versao: v, cuida: 'tudo', pin: PIN })]);
      expect(r.map(recusou).sort()).toEqual(['MUDOU', 'passou']);
    });

    it('tirar da lista apaga o contato, para tudo o que era dele e avisa; de novo, responde o mesmo', async () => {
      const rita = await ritaConferida();
      correio.limpar();
      expect(await pessoas.remover(paulo, rita.id, { versao: rita.versao })).toEqual({ removida: true });
      expect(await pessoas.remover(paulo, rita.id, { versao: rita.versao })).toEqual({ removida: true });
      expect([correio.emails.map((e) => e.para), correio.whatsapps.map((w) => w.numero), correio.emails[0].texto.includes('tirou você')]).toEqual([[RITA.email], [NUMERO], true]);
      expect(await pessoas.lista(casa.t)).toEqual([]);
      expect(await q('select nome, email, whatsapp, removida_por_nome as por from pacote_pessoa where tenant_id = $1', [casa.t])).toEqual([{ nome: 'Rita Moraes', email: null, whatsapp: null, por: 'Paulo' }]);
      expect((await eventos()).at(-1)).toEqual(['pessoa_saiu', 'Paulo', 'presidente']);
      // O e-mail ficou livre para outra pessoa.
      await expect(pessoas.criar(paulo, nova())).resolves.toMatchObject({ pessoa: { situacao: 'esperando' } });
    });
  });

  describe('mandar os códigos de novo', () => {
    it('sem PIN, uma vez por minuto e até cinco por dia; os de antes param', async () => {
      const { pessoa } = await pessoas.criar(paulo, nova());
      const [antigo, codigos] = [correio.enderecoPara(RITA.email), correio.codigosPara(RITA.email, NUMERO)];
      const outra = () => pessoas.mandarCodigos(paulo, pessoa.id, { versao: pessoa.versao });
      const passaUmMinuto = () => q(`update pacote_contato set criado_em = criado_em - interval '61 seconds' where tenant_id = $1`, [casa.t]);
      await expect(outra()).rejects.toMatchObject(codigo('ESPERE'));
      for (let i = 0; i < 4; i++) {
        await passaUmMinuto();
        await outra();
      }
      await passaUmMinuto();
      await expect(outra()).rejects.toMatchObject(codigo('MUITOS_CODIGOS'));
      await expect(pessoas.confirmar(antigo, codigos)).rejects.toMatchObject(codigo('LINK_VENCIDO'));
      await confirmar();
      await expect(pessoas.mandarCodigos(paulo, pessoa.id, { versao: pessoa.versao + 1 })).rejects.toMatchObject(codigo('JA_CONFERIDO'));
    });
  });

  describe('o contador que a loja já tem no cadastro', () => {
    it('aparece para aproveitar, com o que falta nele; entra com o PIN e os dois códigos, como qualquer um', async () => {
      await casa.contador('Rita Moraes', null);
      const s = (await ajustes.ver(paulo)).sugestao!;
      expect(s).toEqual({ nome: 'Rita Moraes', email: null, finalDoWhatsapp: '00', falta: ['email'], marca: expect.stringMatching(/^[0-9a-f]{12}$/) });
      const corpo = { chave: randomUUID(), cuida: 'tudo', cadastro: s.marca, pin: PIN };
      await expect(pessoas.criar(paulo, corpo)).rejects.toMatchObject(codigo('EMAIL_INVALIDO'));
      await expect(pessoas.criar(paulo, { ...corpo, email: RITA.email, whatsapp: '21 5555-0199' })).rejects.toMatchObject(codigo('CADASTRO_JA_TEM'));
      const r = await pessoas.criar(paulo, { ...corpo, email: RITA.email });
      expect(r.pessoa).toMatchObject({ nome: 'Rita Moraes', email: RITA.email, finalDoWhatsapp: '00', doCadastro: true, situacao: 'esperando' });
      expect([correio.whatsapps[0].numero, (await ajustes.ver(paulo)).sugestao]).toEqual(['5511990000000', null]);
    });

    it('mudou no cadastro depois que a tela mostrou: nada sai, e volta o de agora', async () => {
      await casa.contador('Rita Moraes', RITA.email);
      const s = (await pessoas.sugestao(casa.t))!;
      await q(`update contador set whatsapp = '11988887777' where tenant_id = $1`, [casa.t]);
      await expect(pessoas.criar(paulo, { chave: randomUUID(), cuida: 'tudo', cadastro: s.marca, pin: PIN_ERRADO })).rejects.toMatchObject({ response: { code: 'MUDOU', details: { agora: { finalDoWhatsapp: '77' } } } });
      await q('update contador set ativo = false where tenant_id = $1', [casa.t]);
      await expect(pessoas.criar(paulo, { chave: randomUUID(), cuida: 'tudo', cadastro: s.marca, pin: PIN_ERRADO })).rejects.toMatchObject(codigo('SEM_CADASTRO'));
      expect([await gravado(), await errosDoPin(), await pessoas.sugestao(casa.t)]).toEqual([NADA, 0, null]);
    });
  });

  describe('a fila do que sai', () => {
    it('o e-mail recusado volta depois da espera, e a tela diz que não saiu', async () => {
      correio.proximos.email.push(422);
      const r = await pessoas.criar(paulo, nova());
      expect([r.frase, correio.emails.length]).toEqual(['O e-mail ainda não saiu. O Regem tenta de novo sozinho.', 0]);
      // Antes da hora, a rotina não insiste.
      expect(await recados.levarOsQueFicaram(10, casa.t)).toBe(0);
      await passouAEspera();
      expect([await recados.levarOsQueFicaram(10, casa.t), correio.emails.length, correio.tentativas.length]).toEqual([1, 1, 2]);
      await confirmar();
      expect((await pessoas.lista(casa.t))[0].situacao).toBe('conferido');
    });

    it('sem resposta do Resend, a mesma chave vai de novo, e a pessoa recebe um e-mail só', async () => {
      correio.proximos.email.push('perdeu_a_resposta');
      await pessoas.criar(paulo, nova());
      await passouAEspera();
      await recados.levarOsQueFicaram(10, casa.t);
      expect([new Set(correio.tentativas).size, correio.tentativas.length, correio.emails.length, (await recadosDe()).map((x: any) => x.situacao)]).toEqual([1, 2, 1, ['mandado', 'mandado']]);
    });

    it('o e-mail que não sai desiste na quinta vez', async () => {
      correio.proximos.email.push(422, 422, 'nao_abriu', 500, 422);
      const { pessoa } = await pessoas.criar(paulo, nova());
      for (let i = 0; i < 6; i++) {
        await passouAEspera();
        await recados.levarOsQueFicaram(10, casa.t);
      }
      expect([(await recadosDe()).find((x: any) => x.canal === 'email'), correio.tentativas.length]).toEqual([expect.objectContaining({ situacao: 'desistiu', tentativas: 5, erro: 'recusado' }), 5]);
      expect((await naLista(pessoa.id)).codigos[0].frase).toBe('O e-mail não saiu. Confira o endereço e mande de novo.');
    });

    it('o WhatsApp que pode ter saído não sai outra vez sozinho; o número errado desiste na hora', async () => {
      correio.proximos.whatsapp.push(new BadRequestException('Falha ao enviar (504): '));
      const r = await pessoas.criar(paulo, nova());
      expect([r.frase, (await recadosDe()).find((x: any) => x.canal === 'whatsapp').situacao]).toEqual([NAO_SAIU.nao_respondeu, 'nao_se_sabe']);
      await passouAEspera();
      expect([await recados.levarOsQueFicaram(10, casa.t), correio.whatsapps.length]).toEqual([0, 0]);

      const outra = await p.novaEmpresa();
      correio.proximos.whatsapp.push(new BadRequestException('Falha ao enviar (400): {"exists":false,"number":"552155550142"}'));
      const s = await pessoas.criar(outra.paulo, nova());
      expect([s.frase, (await recadosDe(outra.t)).find((x: any) => x.canal === 'whatsapp').situacao]).toEqual([NAO_SAIU.numero, 'desistiu']);
      // O log diz por que não saiu, sem o número da pessoa.
      expect([logs.length > 0, logs.join('\n').includes(NUMERO)]).toEqual([true, false]);
    });

    it('pela API oficial, só na conversa das últimas 24 horas; fora dela, a tela diz o que fazer', async () => {
      await casa.peloOficial();
      const r = await pessoas.criar(paulo, nova());
      expect([r.frase, correio.whatsapps.length, (await ajustes.ver(paulo)).canais.whatsapp]).toEqual([NAO_SAIU.fora_da_janela, 0, 'cloud']);
      await casa.por('whatsapp_mensagem', { telefone: NUMERO, direcao: 'entrada', texto: 'oi' });
      await passouAEspera();
      expect([await recados.levarOsQueFicaram(10, casa.t), correio.doWhatsapp(NUMERO).por]).toEqual([1, 'oficial']);
      await confirmar();
    });

    it('quem caiu no meio: o e-mail volta com a mesma chave, e o WhatsApp fecha como "não se sabe"', async () => {
      correio.proximos.email.push(422);
      correio.proximos.whatsapp.push(new BadRequestException('Falha ao enviar (401): x'));
      await pessoas.criar(paulo, nova());
      await q(`update pacote_recado set situacao = 'mandando', pego_em = clock_timestamp() - interval '11 minutes' where tenant_id = $1`, [casa.t]);
      await recados.levarOsQueFicaram(10, casa.t);
      expect([(await recadosDe()).map((x: any) => [x.canal, x.situacao]), new Set(correio.tentativas).size, correio.whatsapps.length]).toEqual([[['email', 'mandado'], ['whatsapp', 'nao_se_sabe']], 1, 0]);
    });

    it('o que deixou de valer enquanto esperava fecha sem sair', async () => {
      correio.proximos.email.push(422);
      const { pessoa } = await pessoas.criar(paulo, nova());
      await pessoas.remover(paulo, pessoa.id, { versao: pessoa.versao });
      await passouAEspera();
      await recados.levarOsQueFicaram(10, casa.t);
      expect([correio.emails.length, (await recadosDe()).find((x: any) => x.canal === 'email')]).toEqual([0, expect.objectContaining({ situacao: 'desistiu', erro: 'nao_precisa' })]);
    });
  });

  describe('os ajustes', () => {
    it('sem nada gravado valem os de fábrica; mudar grava só o que mudou, com quem e quando', async () => {
      const antes = await ajustes.ver(paulo);
      expect([antes.ajustes, antes.pessoas, antes.sugestao, antes.mudou, antes.canais]).toEqual([{ ...AJUSTES_DE_FABRICA, versao: 0 }, [], null, null, { email: true, whatsapp: 'qr' }]);
      const depois = await ajustes.mudar(paulo, { versao: 0, cobranca: 'nunca', ponto: true, compra: true });
      expect(depois).toEqual({ ...AJUSTES_DE_FABRICA, cobranca: 'nunca', ponto: true, versao: 1 });
      const lido = await ajustes.ver(paulo);
      expect([lido.ajustes, lido.mudou]).toEqual([depois, { por: 'Paulo', em: expect.any(String) }]);
      expect(p.auditou(casa.t, 'pacote_contador_ajustes').map((a) => a.detalhe.mudou)).toEqual([AJUSTES_DE_FABRICA.ponto ? ['cobranca'] : ['cobranca', 'ponto']]);
      // O mesmo de novo não anda a versão; com a versão velha, volta o estado de agora.
      expect((await ajustes.mudar(paulo, { versao: 0, cobranca: 'nunca' })).versao).toBe(1);
      await expect(ajustes.mudar(paulo, { versao: 0, validade: 15 })).rejects.toMatchObject({ response: { code: 'MUDOU', details: { agora: { cobranca: 'nunca', versao: 1 } } } });
      await expect(ajustes.mudar(paulo, { versao: 1, validade: null })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
    });

    it('duas pessoas mudando juntas pela primeira vez: vale uma, e a outra recebe o estado de agora', async () => {
      const r = await p.cruzar(naVez(), [() => ajustes.mudar(paulo, { versao: 0, validade: 3 }), () => ajustes.mudar(paulo, { versao: 0, validade: 15 })]);
      expect([r.map(recusou).sort(), (await q('select versao from pacote_ajuste where tenant_id = $1', [casa.t]))[0].versao]).toEqual([['MUDOU', 'passou'], 1]);
    });
  });
});
