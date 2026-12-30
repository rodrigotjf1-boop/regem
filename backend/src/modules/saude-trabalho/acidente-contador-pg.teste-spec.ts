import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import type { CasoNaTela } from './acidente-na-tela';
import { comOPacoteLigado, comoSeLe, RESPOSTAS_DO_DESENHO, servicosDoAcidente } from './acidente-pg.teste-spec';
import { codigos, recusou, type BancoDaSaude } from './banco-da-saude.teste-spec';
import { prazosDoAcidente } from './contas-do-acidente';
import { diaBr } from './frases-da-saude';
import { NUMERO_DO_DESENHO } from './loja-do-desenho.teste-spec';
import { comoFoiOEnvio } from './saude-acidente-contador.service';
import { SaudeAcidentesRotina } from './saude-acidentes.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ACIDENTE E O CONTADOR, contra o Postgres: o texto que sai com o PIN, o que não sai, o número que fecha o caso e a pergunta das 15:00. Só o
// Resend e o WhatsApp são de mentira. O link vale pelo relógio do banco, e por isso o caso daqui é de ontem, no dia em que a prova roda.

const PIN = '482913';
const FUSO = 'America/Sao_Paulo';

export function provaDoContador(banco: BancoDaSaude): void {
  const { q, T } = banco;
  const { acidentes, contador, avulso, casos, correio } = servicosDoAcidente(banco);
  const CELIA = 'celia@escritorio.exemplo';
  const papeis = () => q(`select v.nome, v.parado_porque as parado from pacote_avulso v where v.tenant_id = $1 order by v.criado_em, v.nome`, [T]);
  const errosDePin = async (): Promise<number> => (await q(`select coalesce(sum(erros), 0)::int as n from sst_pin where tenant_id = $1`, [T]))[0].n;

  /** O caso de ontem com a ficha pronta, e a Célia no escritório. */
  const pronto = async (o: { semEscritorio?: boolean } = {}) => {
    const agora = await banco.noRelogioDoBanco();
    const c = await banco.equipeDoDesenho();
    for (const u of [c.presidente, c.gerente]) await banco.comPin(u, PIN);
    await banco.whatsapp('cloud');
    const celia = o.semEscritorio ? null : await banco.noEscritorio('Célia Contadora');
    const dia = somarDias(dataNoFusoDaLoja(agora, FUSO), -1);
    const abrir = async (pessoa: string) => (await acidentes().abrir(c.presidente, null, { loja: banco.centro.id, pessoa, dia, pedido: randomUUID() }, agora)).caso!;
    const aberto = await abrir(c.gente.bia);
    const caso = (await acidentes().ficha(c.presidente, null, aberto.id, { ...RESPOSTAS_DO_DESENHO, equipamento: 'estava', versao: aberto.versao }, agora)).caso!;
    return { ...c, agora, dia, celia, abrir, caso, ate: prazosDoAcidente(dia, null, []).comunicar };
  };
  const envio = (c: CasoNaTela, muda: Record<string, unknown> = {}) => ({
    texto: c.dialogos.mandar!.texto, pessoas: c.dialogos.mandar!.pessoas.map((p) => p.id), pin: PIN, versao: c.versao, pedido: randomUUID(), ...muda,
  });
  const mandado = async () => {
    const c = await pronto();
    return { ...c, caso: (await contador().mandar(c.presidente, null, c.caso.id, envio(c.caso), c.agora)).caso! };
  };

  describe('o acidente e o contador', () => {
    comOPacoteLigado(correio);

    it('sai com o PIN, e "mandado" é com a entrega registrada; o e-mail não diz de quem é nem o que houve', async () => {
      const { presidente, caso, ate, agora } = await pronto();
      const texto = `${caso.dialogos.mandar!.texto}\n\nO telefone da loja é o de sempre.`;
      const r = await contador().mandar(presidente, null, caso.id, envio(caso, { texto }), agora);
      expect(r).toMatchObject({ feito: 'Mandado ao contador. Conto o prazo até o número voltar.', repetido: false, pendente: false, caso: { momento: 'com_contador', faixa: { tom: 'ok' } } });
      expect(r.caso!.faixa.titulo).toMatch(/^Mandado ao contador /);
      expect(comoSeLe(r.caso!.fazer)[0]).toEqual(['Guardar o número da comunicação', 'O contador manda', '*Anotar']);
      expect(correio.emails.map((e) => e.para)).toEqual([CELIA]);
      expect(JSON.stringify(correio.emails)).not.toMatch(/bia\b|acidente|queim|m[ãa]o direita|UPA/i);
      expect((await banco.trilhaDoAcidente('_mandado'))[0]).toEqual({ detalhe: { ate }, de: null, loja: banco.centro.id });
      // A cópia da loja é o que ele lê, palavra por palavra.
      const [papel] = r.caso!.papeis;
      expect([papel.titulo, papel.selo?.texto, ...papel.botoes.map((b) => b.rotulo)]).toEqual(['Para Célia Contadora', 'Chegou', 'Ver a cópia']);
      expect(await contador().papel(presidente, null, caso.id, papel.chave)).toEqual({ titulo: `Acidente de trabalho para comunicar até ${diaBr(ate)}`, texto });
      expect((await recusou(contador().papel(presidente, null, caso.id, randomUUID())))[1]).toBe('PAPEL_NAO_ENCONTRADO');

      const onde = correio.enderecoPara(CELIA);
      const [{ whatsapp }] = await q('select whatsapp from pacote_pessoa where tenant_id = $1', [T]);
      // Pela via oficial o código sai a quem escreveu nas últimas 24 horas.
      await banco.escreveu(whatsapp);
      expect(await avulso().codigo(onde)).toMatchObject({ saiu: true });
      const aberto = await avulso().abrir(onde, correio.codigoPara(whatsapp));
      expect(aberto.papel).toMatchObject({ titulo: `Acidente de trabalho para comunicar até ${diaBr(ate)}`, texto });
      await avulso().recebi(onde, aberto.sessao);
      expect((await acidentes().ver(presidente, null, caso.id, agora)).papeis[0].selo).toEqual({ tom: 'ok', texto: 'Recebeu' });
    });

    it('o toque que a rede repete não gasta o PIN nem manda outro, e duas telas juntas mandam um só', async () => {
      const { gerente, presidente, caso, agora } = await pronto();
      const toques = [{ u: presidente, unidade: null, d: envio(caso) }, { u: gerente, unidade: banco.centro.id, d: envio(caso) }];
      const r = await banco.juntas(...toques.map(({ u, unidade, d }) => () => contador().mandar(u, unidade, caso.id, d, agora)));
      expect(codigos(r)).toEqual(['CASO_MUDOU', 'feito']);
      expect(correio.emails.length).toBe(1);
      const { u, unidade, d } = toques[r.findIndex((x) => x.status === 'fulfilled')];
      expect(await contador().mandar(u, unidade, caso.id, { ...d, pin: '000000' }, agora)).toMatchObject({ repetido: true, pendente: false });
      expect((await recusou(contador().mandar(u, unidade, caso.id, { ...d, texto: 'Outro texto' }, agora)))[1]).toBe('CHAVE_USADA');
      expect([correio.emails.length, (await papeis()).length, await errosDePin()]).toEqual([1, 1, 0]);
    });

    it('com o PIN errado, com a palavra que não entra ou com a tela velha, nada sai', async () => {
      const { presidente, caso, agora } = await pronto();
      const recusa = (muda: Record<string, unknown>) => contador().mandar(presidente, null, caso.id, envio(caso, muda), agora).then(() => null, (e) => [e.getResponse().code, e.getResponse().details]);
      expect(await recusa({ texto: `${caso.dialogos.mandar!.texto}\nTeve fratura.` })).toEqual(['NAO_CABE_NA_FICHA', { palavras: { texto: ['fratura'] } }]);
      expect(await recusa({ texto: 'Está de atestado, e a culpa foi dela' })).toEqual(['NAO_CABE_NA_FICHA', { palavras: { texto: ['atestado', 'culpa'] } }]);
      expect((await recusa({ versao: 'a'.repeat(caso.versao.length) }))![0]).toBe('CASO_MUDOU');
      expect(await errosDePin()).toBe(0);
      expect((await recusa({ pin: '111111' }))![0]).toBe('PIN_ERRADO');
      expect(await errosDePin()).toBe(1);
      expect([correio.emails.length, (await papeis()).length]).toEqual([0, 0]);
      // Ou a trilha e o papel, ou nenhum dos dois.
      await expect(contador(banco.semTrilha).mandar(presidente, null, caso.id, envio(caso), agora)).rejects.toThrow('falha de propósito');
      expect([correio.emails.length, (await papeis()).length]).toEqual([0, 0]);
    });

    it('o nome da função ou da loja não segura o texto que já vem escrito', async () => {
      const { presidente, gente, abrir, agora } = await pronto();
      await q(`update colaborador set funcao_id = $2 where id = $1`, [gente.teo, await banco.funcao(T, 'Atendente PCD')]);
      const caso = await abrir(gente.teo);
      expect(caso.dialogos.mandar!.texto).toContain('atendente PCD');
      expect(await contador().mandar(presidente, null, caso.id, envio(caso), agora)).toMatchObject({ pendente: false, caso: { momento: 'com_contador' } });
    });

    it('sem ninguém no escritório, a tela diz o que falta, o texto continua lá, e o número volta por fora', async () => {
      const { presidente, gerente, caso, agora } = await pronto({ semEscritorio: true });
      const frase = 'Falta escolher quem recebe no escritório do contador.';
      expect(comoSeLe(caso.fazer)[0]).toEqual(['Mandar ao contador', frase, '*Ver o texto']);
      expect(caso.dialogos.mandar).toMatchObject({ pessoas: [], impede: { frase, onde: { rota: '/financeiro?pacote=ajustes' } } });
      expect((await acidentes().ver(gerente, banco.centro.id, caso.id, agora)).dialogos.mandar!.impede).toEqual({ frase, onde: null });
      expect((await recusou(contador().mandar(presidente, null, caso.id, envio(caso, { pessoas: [randomUUID()] }), agora)))[1]).toBe('SEM_QUEM_RECEBA');
      expect(await errosDePin()).toBe(0);
      expect(comoSeLe(caso.fazer).at(-1)).toEqual(['Guardar o número da comunicação', 'O contador manda', 'Anotar']);
      const hoje = dataNoFusoDaLoja(agora, FUSO);
      expect(await contador().numero(presidente, null, caso.id, { numero: NUMERO_DO_DESENHO, dia: hoje, versao: caso.versao }, agora)).toMatchObject({ caso: { momento: 'comunicado' } });
    });

    it('o que não saiu não vira "mandado", e mandar de novo troca o link', async () => {
      const { presidente, caso, agora } = await pronto();
      correio.proximos.email.push('nao_abriu');
      const um = await contador().mandar(presidente, null, caso.id, envio(caso), agora);
      expect(um).toMatchObject({ feito: 'O e-mail ainda não saiu. O Regem tenta de novo sozinho.', pendente: true, caso: { momento: 'comunicar' } });
      expect(comoSeLe(um.caso!.fazer)[0]).toEqual(['Mandar ao contador', 'Para Célia Contadora: o e-mail ainda não saiu. O Regem tenta de novo sozinho', 'Mandar de novo']);
      const dois = await contador().mandar(presidente, null, caso.id, envio(um.caso!), agora);
      expect(dois).toMatchObject({ pendente: false, caso: { momento: 'com_contador' } });
      expect(await papeis()).toEqual([{ nome: 'Célia Contadora', parado: 'outro' }, { nome: 'Célia Contadora', parado: null }]);
      expect(correio.emails.length).toBe(1);
      // Um chegou e o outro não: a frase diz os dois.
      expect(comoFoiOEnvio([{ nome: 'Célia', situacao: 'mandado', frase: null }, { nome: 'Ivo', situacao: 'nao_saiu', frase: 'O e-mail não saiu. Confira o endereço e mande de novo.' }])).toEqual({
        feito: 'Mandado para Célia. Falta Ivo: o e-mail não saiu. Confira o endereço e mande de novo.', pendente: true,
      });
    });

    it('a ficha que muda depois de mandada pede para mandar de novo; saber só do equipamento, não', async () => {
      const { presidente, caso, agora } = await mandado();
      const deNovo = (c: CasoNaTela) => c.fazer.find((l) => l.chave === 'de_novo')?.titulo ?? null;
      expect(deNovo(caso)).toBeNull();
      const um = (await acidentes().ficha(presidente, null, caso.id, { equipamento: 'sem', versao: caso.versao }, agora)).caso!;
      expect(deNovo(um)).toBeNull();
      const dois = (await acidentes().ficha(presidente, null, caso.id, { viu: 'Ana', versao: um.versao }, agora)).caso!;
      expect(deNovo(dois)).toBe('Mandar a ficha corrigida');
      expect(deNovo((await contador().mandar(presidente, null, caso.id, envio(dois), agora)).caso!)).toBeNull();
    });

    it('só o número fecha o caso; ele não se repete em outro, e "Anotei errado" volta a contar', async () => {
      const { presidente, gerente, gente, caso, dia, abrir, agora } = await mandado();
      const hoje = dataNoFusoDaLoja(agora, FUSO);
      const anotar = (u: AuthUser, unidade: string | null, c: CasoNaTela, muda: Record<string, unknown> = {}) =>
        contador().numero(u, unidade, c.id, { numero: NUMERO_DO_DESENHO, dia: hoje, versao: c.versao, ...muda }, agora);
      expect(JSON.stringify(caso)).not.toMatch(/(?:foi|já) comunicad|Comunicado em/i);
      for (const d of [somarDias(dia, -1), somarDias(hoje, 1)]) expect((await recusou(anotar(presidente, null, caso, { dia: d })))[1]).toBe('DIA_FORA');
      expect((await recusou(anotar(presidente, null, caso, { numero: 'pendente' })))[0]).toBe(400);
      const r = await anotar(gerente, banco.centro.id, caso);
      expect(r).toMatchObject({ feito: 'Guardado. As cópias estão prontas.', repetido: false, caso: { momento: 'comunicado', faixa: { tom: 'ok' } } });
      expect(Object.keys(r.caso!.dialogos.recados).sort()).toEqual(expect.arrayContaining(['copia', 'papel', 'sindicato']));
      expect(r.caso!.dialogos.recados.sindicato!.texto).toContain(NUMERO_DO_DESENHO);
      expect(JSON.stringify((await banco.trilhaDoAcidente('_numero'))[0])).not.toContain(NUMERO_DO_DESENHO);
      expect(await anotar(presidente, null, caso)).toMatchObject({ feito: 'Já estava anotado.', repetido: true });
      const outro = await abrir(gente.teo);
      expect(await recusou(anotar(presidente, null, outro, { numero: NUMERO_DO_DESENHO.replace(/\./g, '-') }))).toEqual([
        409, 'NUMERO_DE_OUTRO_CASO', 'Este número já está em outro caso da empresa. Confira com o contador.',
      ]);
      expect((await recusou(contador().mandar(presidente, null, caso.id, { ...envio(outro), versao: r.caso!.versao }, agora)))[1]).toBe('JA_COMUNICADO');
      expect((await recusou(acidentes().desfazer(presidente, null, caso.id, {}, agora)))[1]).toBe('JA_COMUNICADO');
      expect((await acidentes().lista(presidente, null, {}, agora)).contagem).toMatchObject({ comunicado: 1, comunicar: 1 });

      expect((await anotar(presidente, null, r.caso!, { numero: '2027-9999' })).feito).toBe('Número corrigido. As cópias já usam o novo.');
      expect(await contador().desfazerNumero(presidente, null, caso.id, {}, agora)).toMatchObject({ feito: 'O número saiu. O caso volta a contar o prazo.', caso: { momento: 'com_contador' } });
      expect(await contador().desfazerNumero(presidente, null, caso.id, {}, agora)).toMatchObject({ repetido: true });
    });

    it('"Abri errado" depois de mandar: o link para, e o contador fica sabendo', async () => {
      const { gerente, caso, agora } = await mandado();
      const onde = correio.enderecoPara(CELIA);
      expect(await acidentes().desfazer(gerente, banco.centro.id, caso.id, {}, agora)).toMatchObject({ feito: 'O caso saiu da lista. O contador recebe o aviso de que não precisa comunicar.', caso: null });
      expect(correio.emails.length).toBe(2);
      expect(correio.doEmail(CELIA).assunto).toMatch(/cancelou o papel que mandou$/);
      expect(await avulso().ver(onde)).toMatchObject({ estado: 'desfeito' });
      expect(await acidentes().desfazer(gerente, banco.centro.id, caso.id, {}, agora)).toMatchObject({ repetido: true });
      expect(correio.emails.length).toBe(2);
    });

    it('às 15:00 do dia do prazo, a pergunta ao contador: uma por link, e nenhuma depois do número', async () => {
      const { presidente, caso, agora } = await mandado();
      const rotina = new SaudeAcidentesRotina(banco.db, avulso());
      const quando = async (): Promise<Date> => (await casos().ler(banco.db, presidente, null, caso.id, agora)).x.pergunto!.em;
      const em = await quando();
      expect(await rotina.perguntarPeloNumero(new Date(em.getTime() - 1000), T)).toBe(0);
      expect(correio.emails.length).toBe(1);
      expect(await rotina.perguntarPeloNumero(em, T)).toBe(1);
      expect(correio.emails.length).toBe(2);
      expect(correio.doEmail(CELIA).assunto).toMatch(/espera a sua resposta/);
      expect(await rotina.perguntarPeloNumero(new Date(em.getTime() + 60_000), T)).toBe(0);
      // A ficha mandada de novo pergunta outra vez. Com o número, não há o que perguntar.
      const de_novo = (await contador().mandar(presidente, null, caso.id, envio(await acidentes().ver(presidente, null, caso.id, agora)), agora)).caso!;
      expect(await rotina.perguntarPeloNumero(await quando(), T)).toBe(1);
      await contador().mandar(presidente, null, caso.id, envio(de_novo), agora);
      const depois = await quando();
      await contador().numero(presidente, null, caso.id, { numero: NUMERO_DO_DESENHO, dia: dataNoFusoDaLoja(agora, FUSO), versao: (await acidentes().ver(presidente, null, caso.id, agora)).versao }, agora);
      expect(await rotina.perguntarPeloNumero(depois, T)).toBe(0);
    });

    it('o recado à pessoa leva o telefone do contador do cadastro, e fica sem ele se o contato mudou depois de confirmado', async () => {
      const { presidente, caso, agora } = await pronto();
      const recado = async (): Promise<string> => (await acidentes().ver(presidente, null, caso.id, agora)).dialogos.recados.papel!.texto;
      expect(await recado()).toBe('Bia, melhoras. Mande a foto do papel do médico direto para o contador.\n\nNão precisa mandar para a loja.');
      const id = await banco.novo('contador', { tenant_id: T, nome: 'Escritório da Célia', whatsapp: '21955550100', ativo: true });
      expect(await recado()).toContain('direto para o contador, neste número: (21) 95555-0100.');
      await banco.novo('obrigacao_ajuste', { tenant_id: T, comecou_em: '2026-01-02', contador_id: id, contador_whatsapp: '5521955550100', contador_confirmado_em: '2026-01-02T12:00:00Z' });
      expect(await recado()).toContain('(21) 95555-0100');
      await q(`update contador set whatsapp = '21955559999' where id = $1`, [id]);
      expect(await recado()).not.toMatch(/\d{4}/);
    });
  });
}
