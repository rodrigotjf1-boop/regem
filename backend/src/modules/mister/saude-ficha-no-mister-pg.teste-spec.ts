import { MisterSaudeService } from './mister-saude.service';
import { titulos, type Dita, type MisterDaSaude, type Passo } from './mister-da-saude.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A FICHA DE QUEM SE MACHUCOU, PELA CONVERSA (chamada pela `mister-saude-pg.spec.ts`): "a bia queimou a mão na fritadeira", do WhatsApp do gerente até o caso no
// banco. O que o serviço da área confere está em `saude-trabalho/saude-pelo-mister-pg.teste-spec.ts`; aqui, a mensagem que chega, a que sai e o toque no meio.

export const VAZIO = { quem: '', dia: '', hora: '', fazia: '', onde: '', viu: '', atendida: '', atendidaOnde: '', atendidaHora: '', parte: '', equipamento: '' };
export const DA_BIA = { ...VAZIO, quem: 'Bia', hora: '21:40', fazia: 'Tirando o cesto da fritadeira nova', viu: 'Téo', atendida: 'sim', atendidaOnde: 'na UPA' };
/** A hora em que o gerente escreve, no desenho. */
export const NA_NOITE = new Date('2027-02-22T22:31:00-03:00');
export const FALA_DA_BIA = '21:40, tirando o cesto da fritadeira nova. o téo viu. levei ela na upa';
/** A mesma coisa numa mensagem só. O nome tem de vir da pessoa: sem ele na conversa, o Regem não abre (V132). */
export const TUDO_DE_UMA_VEZ = `a bia queimou a mão às ${FALA_DA_BIA}`;
export const abrir = (acidente: Partial<typeof VAZIO>, loja = ''): Passo => ({ usa: 'propor_acao', com: { acao: 'acidente_abrir', loja, acidente: { ...VAZIO, ...acidente } } });
export const anotar = (acidente: Partial<typeof VAZIO>, loja = ''): Passo => ({ usa: 'propor_acao', com: { acao: 'acidente_anotar', loja, acidente: { ...VAZIO, ...acidente } } });
export const diz = (frase: string): Passo => ({ diz: frase });
export const ditas = (l: Dita[]): string[] => l.map((d) => d.texto);
/** Do contar ao caso aberto, com o toque. */
export async function abreAFicha(mister: MisterDaSaude, u: any, fala = TUDO_DE_UMA_VEZ, acidente: Partial<typeof VAZIO> = DA_BIA): Promise<Dita[]> {
  const [, pergunta] = await mister.escreve(u, fala, abrir(acidente), diz('A ficha chega logo abaixo.'));
  return mister.toca(u, pergunta, 'Abrir a ficha');
}

export function provaDaFichaPelaConversa(mister: MisterDaSaude): void {
  const { banco } = mister;
  const { q, T, T2 } = banco;
  const casos = (tenant = T): Promise<any[]> =>
    q(
      `select c.nome as quem, u.nome as loja, a.dia::text as dia, to_char(a.hora, 'HH24:MI') as hora, a.onde, a.fazia, a.viu, a.parte, a.atendida, a.atendida_onde as onde_foi, a.equipamento, a.anotado_por_nome as por
         from sst_acidente a join colaborador c on c.id = a.colaborador_id join unidade u on u.id = a.unidade_id where a.tenant_id = $1 order by a.ordem`,
      [tenant],
    );
  const fechar = () => q(`insert into sst_ajuste (tenant_id, gerente_ve_acidentes) values ($1, false) on conflict (tenant_id) do update set gerente_ve_acidentes = false`, [T]);
  const NA_FICHA = {
    quem: expect.stringMatching(/^Bia\b/), loja: 'Loja Centro', dia: '2027-02-22', hora: '21:40', onde: null, fazia: 'Tirando o cesto da fritadeira nova', viu: 'Téo', parte: null, atendida: true,
    onde_foi: 'na UPA', equipamento: null, por: 'Gil Gerente',
  };
  const PRAZO = 'A loja tem até terça, 23/02 para comunicar. Vale mesmo que a pessoa não fique fora.';

  describe('a ficha de quem se machucou, pela conversa', () => {
    let c: Awaited<ReturnType<typeof banco.lojasDoDesenho>>;
    beforeEach(async () => {
      c = await banco.lojasDoDesenho();
      await mister.ligar(c.gerente, 'gerente');
      await mister.ligar(c.presidente, 'presidente');
      jest.setSystemTime(NA_NOITE);
    });

    it('a conversa do desenho: o 192 antes de tudo, a ficha na pergunta, e nada gravado antes do toque', async () => {
      const um = await mister.escreve(c.gerente, 'a bia queimou a mão na fritadeira', diz('Ela precisa de ajuda agora? Ligue 192.\n\nQuando ela estiver cuidada, me diga: a que horas foi, o que ela fazia e quem viu.'));
      expect(ditas(um)).toEqual([expect.stringMatching(/^Ela precisa de ajuda agora\? Ligue 192\./)]);
      expect([await banco.propostas(), await casos()]).toEqual([[], []]);

      const dois = await mister.escreve(c.gerente, FALA_DA_BIA, abrir(DA_BIA), diz('A ficha chega logo abaixo.'));
      expect(dois).toHaveLength(2);
      expect(dois[1].texto.split('\n').filter(Boolean)).toEqual([
        'Abrir a ficha de quem se machucou.', expect.stringMatching(/^Quem: Bia\b.*auxiliar de cozinha$/i), 'Loja: Loja Centro', 'Quando: hoje, às 21:40', 'O que fazia: Tirando o cesto da fritadeira nova',
        'Quem viu: Téo', 'Foi atendida: sim, na UPA', 'Abro a ficha assim? A pergunta vale por 1 hora.',
      ]);
      expect(titulos(dois[1])).toEqual(['Abrir a ficha', 'Agora não']);
      // Para a IA, o que ela precisa para continuar: nem o nome, nem o que houve.
      expect(mister.oQueAIaLeu().oQueVouFazer).toBe('Abrir a ficha de quem se machucou.\nLoja: Loja Centro\nQuando: hoje\n3 respostas da ficha');
      expect(await casos()).toEqual([]);

      const tres = await mister.toca(c.gerente, dois[1], 'Abrir a ficha');
      expect(ditas(tres)).toEqual(['Abrindo a ficha agora…', expect.stringMatching(/^✅ Feito às \d\d:\d\d\. Caso aberto\. /)]);
      for (const parte of [
        PRAZO, 'O presidente recebe o meu aviso em alguns minutos.', 'Se der, mande aqui uma foto do lugar, sem a pessoa na foto.', 'O papel do médico não precisa vir para cá: ele vai dela direto ao contador.',
        'Ainda falta saber: onde foi, a parte do corpo e se estava com o equipamento de proteção.', '/saude-trabalho?parte=acidentes&caso=',
      ])
        expect(tres[1].texto).toContain(parte);
      expect(await casos()).toEqual([NA_FICHA]);
    });

    it('dois toques abrem uma ficha só, e o que ele contou sai da pergunta assim que ela é respondida', async () => {
      const [, pergunta] = await mister.escreve(c.gerente, TUDO_DE_UMA_VEZ, abrir(DA_BIA), diz('A ficha chega logo abaixo.'));
      expect(JSON.stringify((await banco.propostas())[0].parametros)).toMatch(/fritadeira/);
      await mister.toca(c.gerente, pergunta, 'Abrir a ficha');
      expect(ditas(await mister.toca(c.gerente, pergunta, 'Abrir a ficha'))).toEqual(['Essa pergunta já foi respondida.']);
      expect(await casos()).toHaveLength(1);
      const [p] = await banco.propostas();
      expect([p.procedimento, p.situacao, 'pessoal' in p.parametros, typeof p.parametros.casoId]).toEqual(['acidente_abrir', 'feita', false, 'string']);
      expect(JSON.stringify([p.parametros, p.resultado])).not.toMatch(/bia|téo|fritadeira|upa|21:40/i);
      // A trilha diz que a ficha foi aberta, e por quem. Nunca o que houve, nem com quem.
      const [linha] = await q(`select actor_id::text as ator, detalhe from audit_log where tenant_id = $1 and acao = 'so_presidente_saude_trabalho_acidente' order by seq desc limit 1`, [T]);
      expect(linha.ator).toBe(c.gerente.colaboradorId);
      expect(JSON.stringify(linha.detalhe)).not.toMatch(/bia|téo|fritadeira|upa|21:40/i);
    });

    it('sem o nome dito pela pessoa, a ficha não se abre: a IA não escolhe de quem é', async () => {
      const r = await mister.escreve(c.gerente, FALA_DA_BIA, abrir(DA_BIA), diz('De quem é a ficha?'));
      expect(ditas(r)).toEqual([expect.stringContaining('De quem é a ficha?')]);
      expect(mister.oQueAIaLeu().erro).toBeTruthy();
      expect(await banco.propostas()).toEqual([]);
    });

    it('"Agora não": nada se abre, e o que ele contou não fica guardado', async () => {
      const [, pergunta] = await mister.escreve(c.gerente, TUDO_DE_UMA_VEZ, abrir(DA_BIA), diz('A ficha chega logo abaixo.'));
      const r = await mister.toca(c.gerente, pergunta, 'Agora não');
      expect(r).toHaveLength(1);
      expect(r[0].texto).not.toMatch(/bia|fritadeira/i);
      await mister.um(MisterSaudeService).limpar(T);
      const [p] = await banco.propostas();
      expect([p.situacao, 'pessoal' in p.parametros]).toEqual(['recusada', false]);
      expect(await casos()).toEqual([]);
    });

    it('a pergunta que ninguém respondeu vence, e a faxina de hora em hora tira dela o que foi contado', async () => {
      const [, pergunta] = await mister.escreve(c.gerente, TUDO_DE_UMA_VEZ, abrir(DA_BIA), diz('A ficha chega logo abaixo.'));
      await mister.um(MisterSaudeService).limpar(T);
      expect('pessoal' in (await banco.propostas())[0].parametros).toBe(true);
      await q(`update mister_proposta set vence_em = now() - interval '61 minutes' where tenant_id = $1`, [T]);
      await mister.um(MisterSaudeService).limpar(T);
      const [p] = await banco.propostas();
      expect('pessoal' in p.parametros).toBe(false);
      expect(JSON.stringify(p)).not.toMatch(/bia|téo|fritadeira|upa/i);
      const r = await mister.toca(c.gerente, pergunta, 'Abrir a ficha');
      expect(ditas(r).join(' ')).not.toContain('Feito');
      expect(await casos()).toEqual([]);
    });

    it('o que falta entra pela conversa: só o que foi dito agora, e o que já estava na ficha fica como estava', async () => {
      await abreAFicha(mister, c.gerente);
      const r = await mister.escreve(c.gerente, 'foi na cozinha, na mão direita, e ela estava com a luva', anotar({ quem: 'Bia', onde: 'Na cozinha', parte: 'mao_direita', equipamento: 'estava' }), diz('As respostas chegam logo abaixo.'));
      expect(r[1].texto.split('\n').filter(Boolean)).toEqual([
        'Guardar na ficha do acidente.', expect.stringMatching(/^De quem: Bia\b.*, hoje$/), 'Onde: Na cozinha', 'Parte do corpo: mão direita', 'Equipamento de proteção: estava usando',
        'Guardo assim? A pergunta vale por 1 hora.',
      ]);
      expect(titulos(r[1])).toEqual(['Guardar', 'Agora não']);
      expect(await casos()).toEqual([NA_FICHA]);
      const feito = await mister.toca(c.gerente, r[1], 'Guardar');
      expect(ditas(feito)).toEqual(['Guardando agora…', expect.stringMatching(/^✅ Feito às \d\d:\d\d\. Guardado\. Falta mandar ao contador, com o seu PIN\.\n\nPara ver e mandar ao contador: https:\/\//)]);
      expect(await casos()).toEqual([{ ...NA_FICHA, onde: 'Na cozinha', parte: 'mao_direita', equipamento: 'estava' }]);
    });

    it('o presidente pergunta do caso: a IA recebe a situação, os prazos e o que falta, nunca o que aconteceu', async () => {
      await abreAFicha(mister, c.gerente);
      const [r] = await mister.escreve(c.presidente, 'e o acidente da bia?', { usa: 'saude_e_seguranca', com: { assuntoDaSaude: 'acidentes', quemDaEquipe: 'Bia', itemDaLoja: '', loja: '' } }, diz('Falta mandar ao contador.'));
      // Quem só pergunta do caso não lê o 192 na frente.
      expect(r.texto).toMatch(/^Falta mandar ao contador\./);
      expect(r.texto).toContain('/saude-trabalho?parte=acidentes&caso=');
      const leu = mister.oQueAIaLeu();
      expect(Object.keys(leu)).toEqual(expect.arrayContaining(['quem', 'situacao', 'prazos', 'faltaResponder', 'fotosDoLugar', 'comoFalar']));
      expect(JSON.stringify(leu)).toContain('23/02');
      expect(JSON.stringify(leu)).not.toMatch(/cesto|fritadeira|upa\b|téo|mão|luva/i);
    });

    it('com "O gerente vê os acidentes" desligado: nem a pergunta, nem o toque que já esperava', async () => {
      const [, pergunta] = await mister.escreve(c.gerente, 'o rafael caiu da escada agora', abrir({ ...VAZIO, quem: 'Rafael', hora: '22:20', fazia: 'Descendo a escada' }), diz('A ficha chega logo abaixo.'));
      await fechar();
      const FECHADOS = 'o presidente deixou os acidentes só com ele. Se alguém se machucou, fale com ele agora: o prazo para comunicar é o dia útil seguinte.';
      expect(ditas(await mister.toca(c.gerente, pergunta, 'Abrir a ficha'))).toEqual(['Abrindo a ficha agora…', `Não deu: ${FECHADOS}`]);
      const r = await mister.escreve(c.gerente, 'a dora caiu da escada', abrir({ ...VAZIO, quem: 'Dora', fazia: 'Descendo a escada' }), diz('Fale com o presidente agora.'));
      expect(r).toHaveLength(1);
      expect(mister.oQueAIaLeu().erro).toMatch(/^O presidente deixou os acidentes só com ele\. Se alguém se machucou, fale com ele agora/);
      const lida = await mister.escreve(c.gerente, 'quantos acidentes temos?', { usa: 'saude_e_seguranca', com: { assuntoDaSaude: 'acidentes', quemDaEquipe: '', itemDaLoja: '', loja: '' } }, diz('Isso é com o presidente.'));
      expect(lida[0].texto).not.toContain('acidentes&caso');
      expect(JSON.stringify(mister.oQueAIaLeu())).not.toMatch(/rafael|dora|bia/i);
      expect(await casos()).toEqual([]);
    });

    it('o gerente da outra loja não abre a ficha de quem não é da equipe dele, nem lê o caso', async () => {
      await mister.ligar(c.gerenteDoNorte, 'do norte');
      await abreAFicha(mister, c.gerente);
      const r = await mister.escreve(c.gerenteDoNorte, 'a bia queimou a mão na fritadeira', abrir(DA_BIA), diz('Não achei essa pessoa na sua loja.'));
      expect(r).toHaveLength(1);
      expect(mister.oQueAIaLeu().erro).toBeTruthy();
      await mister.escreve(c.gerenteDoNorte, 'e o acidente da bia?', { usa: 'saude_e_seguranca', com: { assuntoDaSaude: 'acidentes', quemDaEquipe: 'Bia', itemDaLoja: '', loja: '' } }, diz('Não vejo esse caso.'));
      expect(JSON.stringify(mister.oQueAIaLeu())).not.toMatch(/Loja Centro|23\/02|contador recebeu/);
      expect((await banco.propostas()).filter((p) => p.procedimento === 'acidente_abrir')).toHaveLength(1);
      expect(await casos()).toHaveLength(1);
    });

    it('pela conexão por QR Code não há botão: a ficha é na tela, e nada fica esperando', async () => {
      mister.porQr = true;
      const r = await mister.escreve(c.presidente, 'a dora caiu da escada', abrir({ ...VAZIO, quem: 'Dora', fazia: 'Descendo a escada' }), diz('Abra a ficha na tela.'));
      expect(r).toHaveLength(1);
      expect(mister.oQueAIaLeu().erro).toContain('QR Code');
      expect([await banco.propostas(), await casos()]).toEqual([[], []]);
    });
  });

  it('na empresa de uma loja só, sem presidente com o Mister, a ficha abre e ele não promete aviso que ninguém recebe', async () => {
    const loja = await banco.loja(T2, 'Loja da vizinha');
    try {
      const u = await mister.ligar(await banco.usuario(T2, 'Vera Vizinha', 'gerente', loja), 'vizinha');
      await banco.pessoa(T2, 'Ivo Prado', loja, { funcao: 'Cozinheiro', nivel: 'execucao' });
      jest.setSystemTime(NA_NOITE);
      const [, feito] = await abreAFicha(mister, u, 'o ivo cortou o dedo no moedor às 21:40', { quem: 'Ivo', hora: '21:40', fazia: 'Limpando o moedor' });
      expect(feito.texto).toContain('Caso aberto.');
      expect(feito.texto).not.toContain('O presidente recebe o meu aviso');
      expect(await casos(T2)).toEqual([expect.objectContaining({ quem: expect.stringMatching(/^Ivo/), loja: 'Loja da vizinha', hora: '21:40', viu: null, atendida: null })]);
      expect(await casos()).toEqual([]);
    } finally {
      await q('update unidade set deleted_at = now() where tenant_id = $1', [T2]);
    }
  });
}
