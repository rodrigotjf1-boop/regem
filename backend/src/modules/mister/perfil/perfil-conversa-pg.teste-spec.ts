import { randomInt, randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { hojeISO, somarDias } from '../../../common/data';
import { MisterAgenteService } from '../mister-agente.service';
import { MisterConversaConfigService } from '../mister-conversa-config.service';
import { MisterFerramentasService } from '../mister-ferramentas.service';
import { MisterFilaService } from '../mister-fila.service';
import { perguntaEncaminhada } from '../mister-midia.regras';
import { MisterNumeroService } from '../mister-numero.service';
import type { Resposta } from '../mister.regras';
import type { Bancada, CasaDeTeste } from '../quadro/bancada.teste-spec';
import { comTelefone, donoDe, percebida } from './perfil-pg.teste-spec';
import { MOSTRA, PREOCUPA } from './perfil.comeco';
import { botaoDaLinha, botaoDoComeco } from './perfil.conversa';
import { MisterPerfilConversaService } from './perfil.conversa.service';
import { MisterPerfilService } from './perfil.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PERFIL NA CONVERSA, da pergunta na fila até a mensagem que sai: a IA é de mentira (o que ela pede vem do roteiro de cada teste) e nada vai ao
// WhatsApp. Tudo o mais é o aplicativo inteiro com o banco: a ferramenta, o bloco, a pergunta no fim da resposta e os botões.

type Passo = { usa: Record<string, unknown> } | string;

export function provaDaConversaDoPerfil(bancada: () => Bancada): void {
  let b: Bancada;
  let agente: any;
  let numero: any;
  const antes: Record<string, any> = {};
  const saiu: { para: string; r: Resposta }[] = [];
  /** O que foi para a IA, inteiro: o que não está aqui, ela não viu. */
  const viu: string[] = [];
  let roteiro: Passo[] = [];
  let provedor = 'meta';
  const fones = new Map<string, string>();

  const ligar = async (u: AuthUser): Promise<string> => {
    const tel = await comTelefone(b, u);
    fones.set(u.colaboradorId, tel);
    return tel;
  };
  const lembrar = (usa: Record<string, unknown>): Passo => ({ usa });
  /** A pessoa fala, o Mister responde. Devolve o que saiu, e o que a ferramenta respondeu à IA. */
  const falar = async (u: AuthUser, texto: string, passos: Passo[]): Promise<{ saiu: Resposta[]; ferramenta: any[]; bloco: string }> => {
    const tel = fones.get(u.colaboradorId) ?? (await ligar(u));
    roteiro = [...passos];
    saiu.length = viu.length = 0;
    await b.peca(MisterFilaService).enfileirar({ tenantId: u.tenantId, colaboradorId: u.colaboradorId, unidadeId: u.unidadeId ?? null, nivel: u.categoria as any, telefone: tel } as any, texto, randomUUID(), null);
    await agente.esvaziar();
    expect(roteiro).toEqual([]);
    const ultimo = JSON.parse(viu[viu.length - 1]);
    const ferramenta = ultimo.messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).filter((c: any) => c.type === 'tool_result').map((c: any) => JSON.parse(c.content));
    return { saiu: saiu.filter((s) => s.para === tel).map((s) => s.r), ferramenta, bloco: viu[0] };
  };
  const linhasDe = (u: AuthUser): Promise<any[]> => b.q('select * from mister_perfil_linha where tenant_id = $1 and colaborador_id = $2 order by desde, id', [u.tenantId, u.colaboradorId]);
  const quem = (u: AuthUser, wamid: string | null = randomUUID()) => ({ telefone: fones.get(u.colaboradorId)!, vinculos: [{ tenantId: u.tenantId, colaboradorId: u.colaboradorId, unidadeId: u.unidadeId ?? null, nivel: u.categoria as any, empresa: 'Empresa' }], wamid });
  const tocar = async (u: AuthUser, botao: string, wamid?: string | null): Promise<Resposta> => {
    saiu.length = 0;
    expect(await b.peca(MisterPerfilConversaService).tocou(botao, quem(u, wamid))).toBe(true);
    return saiu[saiu.length - 1].r;
  };
  const perceber = (casa: CasaDeTeste) => b.peca(MisterConversaConfigService).salvar(casa.presidente, { perceberJeito: true } as any);
  /** Passou o tempo de uma conversa para a outra. */
  const outraConversa = (u: AuthUser) => b.q("update mister_perfil set perguntou_em = perguntou_em - interval '5 hours' where colaborador_id = $1", [u.colaboradorId]);

  beforeAll(() => {
    b = bancada();
    agente = b.peca(MisterAgenteService);
    numero = b.peca(MisterNumeroService);
    b.peca(MisterPerfilConversaService).onModuleInit();
    Object.assign(antes, { ia: agente.ia, enviar: numero.enviar, ler: numero.ler });
    agente.ia = {
      ...antes.ia,
      pedir: async (_t: string, p: any) => {
        viu.push(JSON.stringify({ system: p.system, messages: p.messages }));
        const passo = roteiro.shift();
        if (passo === undefined) throw new Error('a IA foi chamada fora do roteiro');
        const uso = { entrada: 10, saida: 5, cacheEscrita: 0, cacheLeitura: 0 };
        return typeof passo === 'string'
          ? { texto: passo, recusou: false, origem: 'empresa', uso, conteudo: [{ type: 'text', text: passo }], parou: 'end_turn' }
          : { texto: '', recusou: false, origem: 'empresa', uso, conteudo: [{ type: 'tool_use', id: `t${randomInt(1e9)}`, name: 'lembrar', input: passo.usa }], parou: 'tool_use' };
      },
    };
    numero.enviar = async (para: string, r: Resposta) => (saiu.push({ para, r }), { wamid: null });
    numero.ler = async () => ({ ligado: true, provedor, situacao: 'conectado', phoneId: '1' });
  });
  afterAll(() => {
    agente.ia = antes.ia;
    numero.enviar = antes.enviar;
    numero.ler = antes.ler;
  });

  describe('O perfil na conversa: o que a pessoa diz', () => {
    it('com assunto, vira linha dela, vale já na próxima pergunta, e ninguém mais vê', async () => {
      const casa = await b.novaCasa(1);
      const [dono, gerente] = [casa.presidente, await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id })];
      const r = await falar(dono, 'marketing, só na quarta de manhã', [lembrar({ acao: 'anotar', sobre: 'mim', assunto: 'Marketing', texto: 'Só na quarta de manhã', oque: 'hora' }), 'Combinado: marketing, só na quarta de manhã.']);
      expect(r.ferramenta).toMatchObject([{ anotado: true, vale: 'Marketing: Só na quarta de manhã' }]);
      expect(r.saiu).toHaveLength(1);
      const [linha] = await linhasDe(dono);
      expect(linha).toMatchObject({ assunto: 'Marketing', sobre: 'hora', origem: 'disse', situacao: 'ativa', limite_centavos: null });
      expect(await b.q('select onde, acao from mister_perfil_mudanca where linha_id = $1', [linha.id])).toEqual([{ onde: 'conversa', acao: 'disse' }]);
      expect((await b.q('select 1 from mister_memoria where tenant_id = $1', [casa.tenantId])).length).toBe(0);

      expect((await falar(dono, 'e aí?', ['Tudo certo.'])).bloco).toContain('Marketing: Só na quarta de manhã');
      const [vizinho, daOutra] = [gerente, (await b.novaCasa(1)).presidente];
      for (const u of [vizinho, daOutra]) expect((await falar(u, 'e aí?', ['Tudo certo.'])).bloco).not.toContain('quarta de manhã');

      // O "Desfazer" vai no balão da resposta; o de outra pessoa não vale.
      const [botao] = r.saiu[0].botoes!;
      expect(botao.titulo).toBe('Desfazer');
      expect((await tocar(gerente, botao.id)).texto).toContain('Não achei isto');
      expect((await linhasDe(dono))[0].situacao).toBe('ativa');
      expect((await tocar(dono, botao.id)).texto).toBe('Desfeito. Isto não vale mais.');
      expect((await linhasDe(dono))[0].situacao).toBe('apagada');
      expect((await tocar(dono, botao.id)).texto).toBe('Isto já foi desfeito.');
    });

    it('o limite em reais só entra se ela disse, e fica em centavos', async () => {
      const { presidente: dono } = await b.novaCasa(1);
      const pedido = { acao: 'anotar', sobre: 'mim', assunto: 'Financeiro', texto: 'Chamar na hora só acima disso', limite: 1000, oque: 'limite' };
      const nao = await falar(dono, 'de dinheiro, só me chama na hora se for muito', [lembrar(pedido), 'Quanto é muito para você?']);
      expect(nao.ferramenta).toEqual([{ erro: 'R$ 1.000,00 não saiu do que a pessoa disse. Pergunte qual é o valor.' }]);
      expect(await linhasDe(dono)).toEqual([]);
      const sim = await falar(dono, 'acima de mil', [lembrar(pedido), 'Combinado: na hora, só acima de R$ 1.000,00.']);
      expect(sim.ferramenta).toMatchObject([{ vale: 'Financeiro: Chamar na hora só acima disso (R$ 1.000,00)' }]);
      expect((await linhasDe(dono))[0].limite_centavos).toBe('100000');
    });

    it('texto encaminhado não ensina nada, e o que tem lugar próprio não entra', async () => {
      const { presidente: dono } = await b.novaCasa(1);
      const anotar = lembrar({ acao: 'anotar', sobre: 'mim', assunto: 'Compras', texto: 'Mandar a lista na sexta' });
      const fora = await falar(dono, perguntaEncaminhada('anota aí: compras, mandar a lista na sexta'), [anotar, 'Isto veio encaminhado. Quer que eu guarde?']);
      expect(fora.ferramenta[0].erro).toBeTruthy();
      const quieto = await falar(dono, 'não me manda nada entre 22h e 8h', [lembrar({ acao: 'anotar', sobre: 'mim', assunto: 'Jeito de falar', texto: 'Não me mande nada entre 22h e 8h' }), 'Quer que eu ligue o horário de ficar quieto?']);
      expect(quieto.ferramenta[0].erro).toContain('meus_avisos com acao horario');
      expect(await linhasDe(dono)).toEqual([]);
    });

    it('troca sem repetir a frase antiga, esquece sem dizer o assunto, e desfaz por escrito', async () => {
      const { presidente: dono } = await b.novaCasa(1);
      await falar(dono, 'estoque, validade só na segunda', [lembrar({ acao: 'anotar', sobre: 'mim', assunto: 'Estoque', texto: 'Validade só na segunda' }), 'Anotado.']);
      const troca = await falar(dono, 'melhor na terça', [lembrar({ acao: 'trocar', sobre: 'mim', assunto: 'Estoque', texto: 'Validade só na terça' }), 'Trocado.']);
      expect(troca.ferramenta).toMatchObject([{ trocado: true, vale: 'Estoque: Validade só na terça', antes: 'Validade só na segunda' }]);
      const outra = await falar(dono, 'e de estoque fala curto', [lembrar({ acao: 'anotar', sobre: 'mim', assunto: 'Estoque', texto: 'Falar curto' }), 'Anotado.']);
      expect(outra.ferramenta[0].outrasNesteAssunto).toEqual(['Validade só na terça']);
      const esquece = await falar(dono, 'esquece aquilo da validade', [lembrar({ acao: 'esquecer', sobre: 'mim', trecho: 'validade' }), 'Esqueci.']);
      expect(esquece.ferramenta).toMatchObject([{ esquecido: true, deixouDeValer: 'Estoque: Validade só na terça' }]);
      const volta = await falar(dono, 'desfaz', [lembrar({ acao: 'desfazer', sobre: 'mim' }), 'Voltou.']);
      expect(volta.ferramenta).toMatchObject([{ desfeito: true, frase: 'Desfeito. Voltou a valer: Estoque: Validade só na terça' }]);
      expect((await b.peca(MisterPerfilService).ativas(donoDe(dono))).map((l) => l.ordem).sort()).toEqual(['Falar curto', 'Validade só na terça']);
      // A lembrança solta continua na memória, como sempre foi.
      const solta = await falar(dono, 'lembra que o X-Tudo aqui é o "grandão"', [lembrar({ acao: 'anotar', sobre: 'mim', texto: 'O X-Tudo é o "grandão"' }), 'Anotado ✅']);
      expect(solta.ferramenta).toMatchObject([{ anotado: true, sobre: 'esta pessoa' }]);
      expect(await b.q('select texto from mister_memoria where colaborador_id = $1', [dono.colaboradorId])).toHaveLength(1);
    });

    it('com a sessão esperando o PIN, o perfil não aparece nem muda', async () => {
      const { presidente: dono } = await b.novaCasa(1);
      const perfil = b.peca(MisterPerfilService);
      await perfil.dizer(donoDe(dono), { assunto: 'Compras', ordem: 'Mandar a lista na sexta' }, 'tela');
      const ferramentas = b.peca(MisterFerramentasService);
      const e = { ...(await ferramentas.escopoDaTela(dono.tenantId, dono.colaboradorId))!, pinPendente: true };
      expect(await b.peca(MisterPerfilConversaService).noBloco(e)).toEqual([]);
      expect(await b.peca(MisterPerfilConversaService).noBloco({ ...e, pinPendente: false })).toHaveLength(2);
      for (const en of [{ acao: 'esquecer', assunto: 'Compras' }, { acao: 'desfazer' }, { acao: 'anotar', assunto: 'Compras', texto: 'Mandar a lista no sábado' }]) expect((await ferramentas.executar(e, 'lembrar', { sobre: 'mim', ...en })).ok).toBe(false);
      expect((await perfil.ativas(donoDe(dono))).map((l) => l.ordem)).toEqual(['Mandar a lista na sexta']);
    });
  });

  describe('O perfil na conversa: a pergunta no fim da resposta', () => {
    it('sai depois do assunto, com a conta e os botões, uma por conversa e duas por dia', async () => {
      const casa = await b.novaCasa(1);
      const dono = casa.presidente;
      await perceber(casa);
      const [primeira] = [await b.inserir('mister_perfil_linha', percebida(dono)), await b.inserir('mister_perfil_linha', percebida(dono, { assunto: 'Estoque', chave: 'Estoque|hora|dia', ordem: 'Validade só na segunda.' }))];
      const r = await falar(dono, 'tudo certo hoje?', ['Tudo certo.']);
      expect(r.saiu.map((x) => x.texto)).toEqual(['Tudo certo.', expect.stringContaining('Mostrar a lista de compras às 8h". Foi assim 9 de 11 vezes')]);
      expect(r.saiu[1].botoes!.map((x) => x.titulo)).toEqual(['É isso', 'Não é']);
      expect((await falar(dono, 'e a loja?', ['Aberta.'])).saiu).toHaveLength(1);

      // A pergunta ficou junto da resposta: a próxima vez, a IA sabe que perguntou, e o "é isso" escrito vale para ela.
      const sim = await falar(dono, 'é isso', [lembrar({ acao: 'e_isso', sobre: 'mim' }), 'Combinado.']);
      expect(sim.bloco).toContain('Faço sempre assim?');
      expect(sim.ferramenta).toMatchObject([{ confirmado: true, vale: 'Compras: Mostrar a lista de compras às 8h.' }]);
      expect((await b.q('select situacao from mister_perfil_linha where id = $1', [primeira.id]))[0].situacao).toBe('ativa');

      await outraConversa(dono);
      expect((await falar(dono, 'oi', ['Oi! Tudo em ordem.'])).saiu[1].texto).toContain('Estoque');
      await outraConversa(dono);
      await b.inserir('mister_perfil_linha', percebida(dono, { assunto: 'Pessoas', chave: 'Pessoas|hora|dia', ordem: 'Escala só na quinta.' }));
      expect((await falar(dono, 'oi de novo', ['Oi!'])).saiu).toHaveLength(1);
      // No dia seguinte, volta a caber.
      await b.q('update mister_perfil set perguntas_dia = $2 where colaborador_id = $1', [dono.colaboradorId, somarDias(hojeISO(), -1)]);
      expect((await falar(dono, 'bom dia', ['Bom dia!'])).saiu[1].texto).toContain('Escala só na quinta');
    });

    it('não sai com a conversa em aberto, com a consulta que falhou, nem com a parte desligada', async () => {
      const casa = await b.novaCasa(1);
      const dono = casa.presidente;
      await b.inserir('mister_perfil_linha', percebida(dono));
      expect((await falar(dono, 'oi', ['Oi!'])).saiu).toHaveLength(1);
      await perceber(casa);
      expect((await falar(dono, 'pausa o iFood', ['Por quanto tempo?'])).saiu).toHaveLength(1);
      expect((await falar(dono, 'esquece o de sexta', [lembrar({ acao: 'esquecer', sobre: 'mim', trecho: 'sexta' }), 'Não achei isso.'])).saiu).toHaveLength(1);
      expect((await falar(dono, perguntaEncaminhada('chegou a nota'), ['Recebi.'])).saiu).toHaveLength(1);
      expect((await falar(dono, 'oi', ['Oi!'])).saiu).toHaveLength(2);
    });

    it('duas respostas juntas fazem uma pergunta só, e a que não saiu volta para a fila', async () => {
      const casa = await b.novaCasa(1);
      const dono = casa.presidente;
      await perceber(casa);
      const l = await b.inserir('mister_perfil_linha', percebida(dono));
      const perfil = b.peca(MisterPerfilService);
      const pegas = await Promise.all([1, 2, 3].map(() => perfil.pegarPergunta(donoDe(dono), { perceber: true, quieto: true })));
      expect(pegas.filter(Boolean)).toHaveLength(1);
      await perfil.soltarPergunta(donoDe(dono), l.id);
      await outraConversa(dono);
      expect((await perfil.pegarPergunta(donoDe(dono), { perceber: true, quieto: true }))?.oque).toEqual({ linha: l.id });
      await outraConversa(dono);
      expect(await perfil.pegarPergunta(donoDe(dono), { perceber: false, quieto: true })).toBeNull();
    });

    it('os botões: "É isso" passa a valer, "Não é" não volta, e o de outra pessoa não faz nada', async () => {
      const casa = await b.novaCasa(1);
      const [dono, gerente] = [casa.presidente, await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id })];
      await Promise.all([dono, gerente].map(ligar));
      const [uma, duas] = [await b.inserir('mister_perfil_linha', percebida(dono)), await b.inserir('mister_perfil_linha', percebida(dono, { assunto: 'Estoque', chave: 'Estoque|hora|dia' }))];
      const situacao = async (id: string) => (await b.q('select situacao from mister_perfil_linha where id = $1', [id]))[0].situacao;
      expect((await tocar(gerente, botaoDaLinha('sim', uma.id))).texto).toContain('Não achei isto');
      expect(await situacao(uma.id)).toBe('proposta');
      const sim = await tocar(dono, botaoDaLinha('sim', uma.id));
      expect(sim).toMatchObject({ texto: 'Combinado, faço assim daqui para a frente.', botoes: [{ titulo: 'Desfazer' }] });
      expect((await tocar(dono, sim.botoes![0].id)).texto).toContain('voltou a esperar a sua resposta');
      expect((await tocar(dono, botaoDaLinha('nao', duas.id))).texto).toBe('Certo, não uso mais isso.');
      expect(await Promise.all([uma.id, duas.id].map(situacao))).toEqual(['proposta', 'recusada']);
      expect((await tocar(dono, botaoDaLinha('sim', duas.id))).texto).toContain('já mudou de outro jeito');
      // A mesma coisa pela tela do Mister, sem mensagem do WhatsApp.
      expect((await tocar(dono, botaoDaLinha('sim', uma.id), null)).texto).toContain('Combinado');
      expect(await b.peca(MisterPerfilConversaService).tocou('perfil:qualquer', quem(dono))).toBe(false);
    });

    it('o que ela disse há seis meses é conferido, com a parte ligada ou não', async () => {
      const { presidente: dono } = await b.novaCasa(1);
      const perfil = b.peca(MisterPerfilService);
      await perfil.dizer(donoDe(dono), { assunto: 'Compras', ordem: 'Mandar a lista na sexta' }, 'tela');
      await b.q('update mister_perfil_linha set rever_em = $2 where colaborador_id = $1', [dono.colaboradorId, hojeISO()]);
      const r = await falar(dono, 'oi', ['Oi!']);
      expect(r.saiu[1]).toMatchObject({ texto: expect.stringContaining('Mandar a lista na sexta". Continua assim?'), botoes: [{ titulo: 'Continua assim' }, { titulo: 'Mudou' }] });
      const [linha] = await linhasDe(dono);
      expect((await tocar(dono, r.saiu[1].botoes![1].id)).texto).toContain('Como prefere agora?');
      expect((await tocar(dono, r.saiu[1].botoes![0].id)).texto).toBe('Certo, continua assim.');
      expect((await b.q("select rever_em > current_timestamp::timestamp + interval '170 days' as longe from mister_perfil_linha where id = $1", [linha.id]))[0].longe).toBe(true);
      await outraConversa(dono);
      expect((await falar(dono, 'oi', ['Oi!'])).saiu).toHaveLength(1);
    });

    it('o começo: três perguntas, uma por conversa, respondidas por botão ou por escrito', async () => {
      const casa = await b.novaCasa(1);
      const dono = casa.presidente;
      await perceber(casa);
      const comeco = async () => (await b.q('select comeco from mister_perfil where colaborador_id = $1', [dono.colaboradorId]))[0].comeco;
      const hora = await falar(dono, 'oi', ['Oi!']);
      expect(hora.saiu[1].texto).toContain('não devo mandar mensagem');
      expect((await tocar(dono, botaoDoComeco(casa.tenantId, 'hora', 'respondi'))).texto).toContain('horário de silêncio');
      await outraConversa(dono);
      expect((await falar(dono, 'oi', ['Oi!'])).saiu[1].botoes!.map((x) => x.titulo)).toEqual(['Financeiro', 'Estoque', 'Pular']);
      await falar(dono, 'o caixa, que não fecha a conta', [lembrar({ acao: 'anotar', sobre: 'mim', assunto: 'Financeiro', texto: PREOCUPA }), 'Anotado.']);
      expect(await comeco()).toMatchObject({ hora: 'respondeu', preocupa: 'respondeu' });
      await outraConversa(dono);
      await b.q('update mister_perfil set perguntas_dia = $2 where colaborador_id = $1', [dono.colaboradorId, somarDias(hojeISO(), -1)]);
      expect((await falar(dono, 'oi', ['Oi!'])).saiu[1].texto).toContain('só o que pede a sua decisão');
      expect((await tocar(dono, botaoDoComeco(casa.tenantId, 'mostra', 'decisao'))).texto).toBe('Anotado, obrigado.');
      expect((await b.peca(MisterPerfilService).ativas(donoDe(dono))).map((l) => l.ordem)).toEqual([PREOCUPA, MOSTRA.decisao]);
      await outraConversa(dono);
      expect((await falar(dono, 'oi', ['Oi!'])).saiu).toHaveLength(1);
    });

    it('na conexão por QR Code, vai sem botão e diz como responder', async () => {
      const casa = await b.novaCasa(1);
      await perceber(casa);
      await b.inserir('mister_perfil_linha', percebida(casa.presidente));
      provedor = 'evolution';
      try {
        const r = await falar(casa.presidente, 'oi', ['Oi!']);
        expect(r.saiu[1].botoes).toBeUndefined();
        expect(r.saiu[1].texto).toContain('Responda "é isso" ou "não é".');
        const nao = await falar(casa.presidente, 'não é', [lembrar({ acao: 'nao_e', sobre: 'mim' }), 'Certo.']);
        expect(nao.ferramenta).toMatchObject([{ recusado: true, deixouDeValer: 'Compras: Mostrar a lista de compras às 8h.' }]);
      } finally {
        provedor = 'meta';
      }
    });
  });
}
