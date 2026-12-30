import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { DocumentoService } from '../documento/documento.service';
import { pinTravadoNoDia } from '../mister/mister-aprovacao.service';
import { codigos, recusou, WhatsappDeMentira, type BancoDaSaude } from './banco-da-saude.teste-spec';
import { botoesDe, item } from './loja-pg.teste-spec';
import { MinhaSaudeService } from './minha-saude.service';
import { SaudeLojaService } from './saude-loja.service';
import { SaudeNomeacaoService } from './saude-nomeacao.service';
import { SaudePinService } from './saude-pin.service';
import { SaudeTrabalhoCelularService } from './saude-trabalho-celular.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PESSOA DA PREVENÇÃO: nomeada com o PIN, com o papel em Documentos, e é ela que confirma que leu.

const PIN = '482913';

export function provaDaNomeacao(banco: BancoDaSaude): void {
  const { q, T } = banco;
  const pin = () => new SaudePinService(banco.db, banco.auditoria);
  const servico = (trilha = banco.auditoria) => new SaudeNomeacaoService(banco.db, trilha, pin());
  const ver = (u: AuthUser) => new SaudeLojaService(banco.db).ver(u, null, { loja: banco.centro.id });
  const minha = () => new MinhaSaudeService(banco.db, banco.auditoria);
  const de = (id: string) => ({ tenantId: T, colaboradorId: id, categoria: 'execucao', nome: 'Quem entrou', permissoes: {} }) as unknown as AuthUser;
  const documentos = () => q(`select id::text as id, titulo, estado, unidade_id::text as loja, conteudo->>'texto' as texto, deleted_at is not null as saiu from documento_controlado where tenant_id = $1 order by created_at, id`, [T]);
  const nomeadas = () => q(`select to_char(de, 'YYYY-MM-DD') as de, to_char(treino_em, 'YYYY-MM-DD') as treino, confirmado_como as como from sst_nomeacao where tenant_id = $1 and unidade_id = $2 and desfeito_em is null order by de`, [T, banco.centro.id]);

  /** O desenho com o PIN da presidente, e o corpo que o diálogo manda. */
  const cenario = async () => {
    const c = await banco.lojasDoDesenho();
    await banco.comPin(c.presidente, PIN);
    const corpo = async (pessoa: string) => {
      const l = await ver(c.presidente);
      return { pessoa, de: l.dialogos!.nomear!.de, pin: PIN, versao: l.versao, pedido: randomUUID() };
    };
    return { ...c, corpo };
  };

  describe('a pessoa da prevenção', () => {
    it('renovar emenda no fim da que vale, leva o curso dela, e o papel fica em Documentos', async () => {
      const { presidente, gente, corpo } = await cenario();
      const c = await corpo(gente.teo);
      const r = await servico().nomear(presidente, null, banco.centro.id, c);
      expect(r).toMatchObject({ feito: 'Téo é a pessoa da prevenção até 01/03/2028. Falta confirmar que leu.', repetido: false });
      expect(await nomeadas()).toEqual([{ de: '2026-03-02', treino: '2025-03-15', como: 'celular' }, { de: '2027-03-02', treino: '2025-03-15', como: null }]);
      const [d] = await documentos();
      expect(d).toMatchObject({ titulo: 'Pessoa da prevenção de acidentes: Téo', estado: 'vigente', loja: banco.centro.id, saiu: false });
      expect(d.texto).toMatch(/^Loja Centro nomeia Téo \(Chapeiro\) para ajudar na prevenção de acidentes, de 02\/03\/2027 a 01\/03\/2028\.\n\nO que esta pessoa faz:\n- /);
      expect(d.texto).toContain('(NR-5, itens 5.4.13 e 5.4.14).\n\nNomeação feita por Paula Presidente, em 23/02/2027.');
      expect(botoesDe(item(r.loja, 'nomeacao').gaveta)).toEqual(['Renovar a nomeação', 'Pedir a confirmação *', 'Anotar o treino de 12 horas', 'Abrir o papel', 'Nomeei errado']);
      expect((await banco.trilha('nomeacao'))[0]).toEqual({ detalhe: { pessoa: 'Téo', de: '2027-03-02', ate: '2028-03-01' }, de: gente.teo, loja: banco.centro.id });
      // A rede que repete não gasta o PIN de novo, nem com ele errado, e não faz outro papel.
      expect(await servico().nomear(presidente, null, banco.centro.id, { ...c, pin: '000000' })).toMatchObject({ repetido: true });
      expect((await recusou(servico().nomear(presidente, null, banco.centro.id, { ...c, pessoa: gente.ana })))[1]).toBe('PEDIDO_USADO');
      expect((await documentos()).length).toBe(1);
    });

    it('é ela que confirma, no celular: a ciência do papel vai junto, e a de Documentos também vale', async () => {
      const { presidente, gente, corpo } = await cenario();
      const { anotacao } = await servico().nomear(presidente, null, banco.centro.id, await corpo(gente.teo));
      expect((await minha().emTarefas(de(gente.teo))).itens.filter((x) => x.que === 'nomeacao')).toEqual([
        {
          que: 'nomeacao', id: anotacao, titulo: 'Você é a pessoa da prevenção', texto: 'Loja Centro nomeou você, de 02/03/2027 a 01/03/2028.', licao: expect.arrayContaining([expect.stringMatching(/curso de 12 horas/)]),
          botao: 'Li e entendi',
        },
      ]);
      expect((await recusou(minha().confirmarEmTarefas(de(gente.ana), 'nomeacao', anotacao!, {})))[1]).toBe('ANOTACAO_NAO_ENCONTRADA');
      // A mensagem que chama é a mesma das outras confirmações.
      const zap = new WhatsappDeMentira();
      await banco.whatsapp('cloud', 'aprovado');
      await q(`update colaborador set telefone = '21999990001' where id = $1`, [gente.teo]);
      await banco.escreveu('5521999990001');
      const celular = new SaudeTrabalhoCelularService(banco.db, banco.auditoria, zap as any);
      const alvo = item(await ver(presidente), 'nomeacao').gaveta.pe.find((b) => b.fazer === 'pedir_nomeacao')!.alvo!;
      expect(alvo).toBe(gente.teo);
      expect(await celular.pedir(presidente, null, alvo, {})).toMatchObject({ mandou: true });
      expect(JSON.stringify(zap.saidas[0].conteudo)).toContain('nomeação da prevenção de acidentes');

      expect(await minha().confirmarEmTarefas(de(gente.teo), 'nomeacao', anotacao!, {})).toMatchObject({ feito: 'Confirmado.', repetida: false });
      expect(await minha().confirmarEmTarefas(de(gente.teo), 'nomeacao', anotacao!, {})).toMatchObject({ repetida: true });
      expect((await nomeadas())[1].como).toBe('celular');
      expect(await q('select colaborador_id::text as quem, versao from ciencia where tenant_id = $1', [T])).toEqual([{ quem: gente.teo, versao: 1 }]);
      expect((await banco.trilha('confirmou'))[0].detalhe).toMatchObject({ pessoa: 'Téo', confirmou: 'nomeação da prevenção' });

      // A seguinte, com a ciência dada direto em Documentos.
      await q(`update sst_nomeacao set desfeito_em = now() where id = $1`, [anotacao]);
      const outra = await servico().nomear(presidente, null, banco.centro.id, await corpo(gente.ana));
      const papel = (await documentos()).at(-1)!;
      await new DocumentoService(banco.db).darCiencia(T, papel.id, gente.ana);
      expect(item(await ver(presidente), 'nomeacao').gaveta.partes[0].dados[1].sub).toMatch(/^Confirmou em /);
      expect((await minha().emTarefas(de(gente.ana))).itens.filter((x) => x.que === 'nomeacao')).toEqual([]);
      expect(outra.repetido).toBe(false);
    });

    it('com o PIN errado nada é gravado; na quinta vez trava; e sem PIN criado a tentativa volta', async () => {
      const { presidente, gerente, gente, corpo } = await cenario();
      const c = await corpo(gente.teo);
      expect(await recusou(servico().nomear(presidente, null, banco.centro.id, { ...c, pin: '111111' }))).toEqual([403, 'PIN_ERRADO', 'PIN incorreto. Restam 4 tentativas.']);
      expect((await recusou(servico().nomear(presidente, null, banco.centro.id, { ...c, pin: '12' })))[1]).toBe('PIN_FORMATO');
      for (let i = 0; i < 3; i++) await recusou(servico().nomear(presidente, null, banco.centro.id, { ...c, pin: '111111' }));
      expect((await recusou(servico().nomear(presidente, null, banco.centro.id, { ...c, pin: '111111' })))[1]).toBe('PIN_BLOQUEADO');
      expect((await recusou(servico().nomear(presidente, null, banco.centro.id, c)))[1]).toBe('PIN_BLOQUEADO');
      expect([(await nomeadas()).length, (await documentos()).length]).toEqual([1, 0]);
      expect((await q(`select count(*)::int as n from audit_log where tenant_id = $1 and actor_id = $2 and acao = 'saude_trabalho_pin_errado'`, [T, presidente.colaboradorId]))[0].n).toBe(5);
      expect(await pinTravadoNoDia(banco.db, T, presidente.colaboradorId)).toBe(false);
      for (let i = 0; i < 6; i++) expect((await recusou(servico().nomear(gerente, banco.centro.id, banco.centro.id, { ...c, pedido: randomUUID() })))[1]).toBe('SEM_PIN');
      expect((await pin().pagina(gerente)).tipo).toBe('criar');
    });

    it('a pessoa é da loja, o gerente não nomeia quem é do nível dele, e o dia é o que a tela mostrou', async () => {
      const { presidente, gerente, gerenteDoNorte, gente, corpo } = await cenario();
      await banco.comPin(gerente, PIN);
      const c = await corpo(gente.teo);
      expect((await recusou(servico().nomear(presidente, null, banco.centro.id, { ...c, pessoa: gente.diego })))[1]).toBe('PESSOA_FORA_DA_LOJA');
      expect((await recusou(servico().nomear(gerenteDoNorte, banco.norte.id, banco.centro.id, c)))[1]).toBe('LOJA_NAO_ENCONTRADA');
      expect((await recusou(servico().nomear(presidente, null, banco.centro.id, { ...c, de: '2027-02-23' })))[1]).toBe('LOJA_MUDOU');
      const doNivel = (await new SaudeLojaService(banco.db).ver(gerente, banco.centro.id, {})).dialogos!.pessoas.find((x) => !x.anota)!;
      expect((await recusou(servico().nomear(gerente, banco.centro.id, banco.centro.id, { ...c, pessoa: doNivel.id })))[1]).toBe('NIVEL');
      expect(await servico().nomear(gerente, banco.centro.id, banco.centro.id, c)).toMatchObject({ repetido: false });
      expect((await recusou(servico().nomear(presidente, null, banco.centro.id, { ...c, pedido: randomUUID() })))[1]).toBe('LOJA_MUDOU');
    });

    it('ou o papel e a nomeação, ou nenhum; e dois ao mesmo tempo nomeiam uma vez', async () => {
      const { presidente, gente, corpo } = await cenario();
      const c = await corpo(gente.teo);
      await expect(servico(banco.semTrilha).nomear(presidente, null, banco.centro.id, c)).rejects.toThrow('falha de propósito');
      expect([(await nomeadas()).length, (await documentos()).length]).toEqual([1, 0]);
      const r = await banco.juntas(() => servico().nomear(presidente, null, banco.centro.id, c), () => servico().nomear(presidente, null, banco.centro.id, { ...c, pedido: randomUUID() }));
      expect(codigos(r)).toEqual(['LOJA_MUDOU', 'feito']);
      expect([(await nomeadas()).length, (await documentos()).length]).toEqual([2, 1]);
    });

    it('o curso de 12 horas troca de dia, "Nomeei errado" tira o papel, e volta a que valia', async () => {
      const { presidente, gente, corpo } = await cenario();
      const r = await servico().nomear(presidente, null, banco.centro.id, await corpo(gente.ana));
      const id = r.anotacao!;
      expect(item(r.loja, 'nomeacao').gaveta.partes[0].dados[3].valor).toBe('Falta anotar');
      for (const dia of ['2027-02-24', '2025-02-23']) expect((await recusou(servico().treino(presidente, null, banco.centro.id, id, { dia })))[1]).toBe('DIA_FORA');
      expect((await servico().treino(presidente, null, banco.centro.id, id, { dia: '2027-02-20' })).feito).toBe('Anotado. Vale até 20/02/2029.');
      expect(await servico().treino(presidente, null, banco.centro.id, id, { dia: '2027-02-20' })).toMatchObject({ repetido: true });
      expect((await servico().desfazer(presidente, null, banco.centro.id, id, {})).feito).toBe('Desfeito. O papel saiu de Documentos.');
      expect(await servico().desfazer(presidente, null, banco.centro.id, id, {})).toMatchObject({ repetido: true });
      expect((await documentos()).map((x) => x.saiu)).toEqual([true]);
      expect(item(await ver(presidente), 'nomeacao').gaveta.partes[0].dados[0].valor).toBe('Téo');
      expect((await recusou(servico().treino(presidente, null, banco.centro.id, id, { dia: '2027-02-20' })))[1]).toBe('ANOTACAO_NAO_ENCONTRADA');
    });
  });
}
