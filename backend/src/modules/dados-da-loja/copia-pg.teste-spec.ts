import { createHash, randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { ESCOLHAS } from '../perfil-cliente/escolhas-do-cliente';
import { cifrar } from '../../common/cifra-segredo';
import { hojeISO } from '../../common/data';
import { chaveTelefone } from '../../common/telefone-chave';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { acharAPessoa } from './a-pessoa';
import { FOTO, HOJE, LojaDeTeste, PIN, PIN_ERRADO, abrirALoja, celular, codigo, em, insere, novo } from './a-loja-de-teste.teste-spec';
import { CHAVES_DO_QUE_CONTOU, ESCOLHAS_COM_NOME, lerACopia } from './copia';
import type { Secao } from './copia-blocos';
import { lerACopiaDaEquipe } from './copia-da-equipe';
import { TEXTOS } from './dados.comum';
import * as f from './dados.frases';
import type { EntregarCopiaDto } from './dto/dados-da-loja.dto';
import { CHAVES_DA_CONTAGEM, CONTAGEM_VAZIA, contarDaEquipe, contarDaPessoa } from './o-que-tem';
import { conferirPeloCodigo, quemTrabalhou } from './os-seis-pedidos.teste-spec';
import { pedidaPelaGerencia, umPedido } from './pedido-lido';
import type { PedidoNovo } from './pedidos.service';
import { Gente, marcasDe, novaPessoa, semearAPessoa } from './semear-a-pessoa.teste-spec';
import { semEspacos, textoDoPdf } from './texto-do-pdf.teste-spec';
import { VoltaDosDadosService } from './volta-dos-dados.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CÓPIA DOS DADOS, com o banco: o que vai no papel, os dois jeitos de entregar, a página que a pessoa abre e o fim do prazo.

const UM_DIA = 24 * 3600;

export function provaDaCopia(url: () => string): void {
  describe('a cópia dos dados', () => {
    let l: LojaDeTeste;
    beforeAll(async () => {
      l = await abrirALoja(url());
      await l.ligarWhatsapp('cloud');
    });
    afterAll(() => l?.fechar());
    afterEach(() => l.limpar());

    /** Quem tem cadastro pede a cópia, e alguém confere quem é. */
    const pronto = async (o: { prova?: 'codigo' | 'documento' | null; pedido?: Partial<PedidoNovo> } = {}) => {
      const telefone = celular();
      const clienteId = await l.cliente('Bruna Teles', telefone);
      await insere(l.pool, 'cliente_endereco', { tenant_id: l.T, cliente_id: clienteId, apelido: 'Casa', logradouro: 'Rua Inventada 1', numero: '10', bairro: 'Centro', cidade: 'São Paulo', cep: '01000000' });
      await insere(l.pool, 'cashback_saldo', { tenant_id: l.T, telefone, cliente_id: clienteId, tipo: 'valor', saldo: 8.4 });
      const { id, numero, versao } = await l.pedidos.criar(l.paulo, l.CENTRO, novo({ telefone, quer: 'copia', ...o.pedido }), HOJE);
      if (o.prova === 'documento') await l.pedidos.documento(l.marina, l.CENTRO, id, { versao, ehEla: true, dia: '2027-05-19' }, HOJE);
      else if (o.prova !== null) await conferirPeloCodigo(l, id, HOJE);
      l.mandadas.length = 0;
      return { id, numero, telefone, clienteId };
    };
    const aGaveta = (id: string) => l.leitura.abrir(l.paulo, null, id, HOJE);
    /** O que a tela manda: o jeito, a frase, o PIN e a versão que está na gaveta. */
    const corpo = async (id: string, como: EntregarCopiaDto['como'], mais: Partial<EntregarCopiaDto> = {}): Promise<EntregarCopiaDto> => {
      const p = await l.pedido(id);
      return { como, escrito: `entregar ${p.numero}`, pin: PIN, versao: p.versao, ...mais } as EntregarCopiaDto;
    };
    const entregar = (id: string, d: EntregarCopiaDto, u: AuthUser = l.paulo, unidade: string | null = null) => l.copia.entregar(u, unidade, id, d, HOJE);
    const arquivos = (id: string): Promise<any[]> => l.q(`select *, extract(epoch from vence_em - criado_em)::int as dura from dados_arquivo where pedido_id = $1 order by criado_em`, [id]);
    const feitos = async (id: string) => (await l.eventos(id)).map((e) => [e.tipo, e.detalhe]);
    const venceu = (id: string) => l.q(`update dados_arquivo set vence_em = now() - interval '1 minute' where pedido_id = $1`, [id]);
    const LINHA = (id: string): [string, unknown[]] => ['select 1 from dados_pedido where id = $1 for update', [id]];
    const enderecoDe = (u: string) => u.split('/d/')[1];

    // ── o que vai no papel ───────────────────────────────────────────────────────────────────────
    describe('o que vai no papel', () => {
      const linhasDe = (s: Secao[], chave: string) => s.flatMap((x) => x.blocos).filter((b) => b.chave === chave);
      const tudo = (s: Secao[]) => JSON.stringify(s);

      /** A pessoa com uma linha em cada tabela, e o que falta para nenhuma contagem ser zero. */
      const completa = async (): Promise<Gente & { clienteId: string; candidatoId: string }> => {
        const g = await semearAPessoa(l.q, novaPessoa(l.T, l.CENTRO));
        await l.q(`update cashback_saldo set saldo = 30, expira_em = null where tenant_id = $1 and cliente_id = $2 and tipo = 'pontos'`, [l.T, g.clienteId]);
        await l.q(`update cashback_saldo set expira_em = null where tenant_id = $1 and cliente_id = $2`, [l.T, g.clienteId]);
        await l.q(`update clube_direito set valido_ate = $3::date + 30, revogado_em = null where tenant_id = $1 and cliente_id = $2`, [l.T, g.clienteId, hojeISO()]);
        await l.q(`update candidato set comunicacao_aceita_em = now(), comunicacao_cancelada_em = null where id = $1`, [g.candidatoId]);
        await l.q(`update candidato_decisao set decisao = 'nao_seguir', motivo = 'horario', decidido_por_nome = 'Quem Decidiu' where candidato_id = $1`, [g.candidatoId]);
        await l.q(`update retirada_nao_buscada set por_nome = 'Quem Decidiu' where tenant_id = $1 and telefone_chave = $2`, [l.T, chaveTelefone(g.telefone)]);
        await l.q(`update retirada_cliente set por_nome = 'Quem Decidiu' where tenant_id = $1 and telefone_chave = $2`, [l.T, chaveTelefone(g.telefone)]);
        return g;
      };
      const ler = async (g: { clienteId: string }, daVagaPrimeiro = false) => {
        const p = (await acharAPessoa(l.db as any, l.T, { clienteId: g.clienteId }, { comVaga: true }))!;
        const contagem = await contarDaPessoa(l.db as any, p);
        return { contagem, secoes: await lerACopia(l.db as any, p, { fuso: 'America/Sao_Paulo', daVagaPrimeiro, temConversa: contagem.conversas > 0 }) };
      };

      it('tudo o que a tela conta está nele, com o mesmo número; e nada do que é de outra pessoa', async () => {
        const [ela, outra] = [await completa(), await completa()];
        const { contagem, secoes } = await ler(ela);
        // Nenhuma contagem pode ser zero aqui: a chave que ficasse de fora passaria sem ser olhada.
        expect(CHAVES_DA_CONTAGEM.filter((k) => !contagem[k])).toEqual([]);
        for (const k of ['cadastros', 'fichas'] as const) expect([k, linhasDe(secoes, k).length]).toEqual([k, contagem[k]]);
        for (const k of ['enderecos', 'pedidos', 'notas', 'premios', 'avaliacoes', 'casos', 'naoBuscadas', 'decisaoRetirada', 'decisoes'] as const) {
          expect([k, linhasDe(secoes, k).flatMap((b) => b.linhas ?? []).length]).toEqual([k, contagem[k]]);
        }
        for (const k of ['conversas', 'cashback', 'pontos', 'semPromocao', 'entrevistas', 'talentos'] as const) expect([k, linhasDe(secoes, k).flatMap((b) => b.linhas ?? []).length > 0]).toEqual([k, true]);
        expect(JSON.stringify(linhasDe(secoes, 'cashback'))).toContain(f.reais(contagem.cashback));

        const papel = tudo(secoes);
        expect(papel).toContain(ela.nome);
        expect(papel).toContain(ela.rua);
        const dela = marcasDe(outra);
        for (const x of [...dela.palavras, dela.fim]) expect(papel).not.toContain(x);
        // Quem decidiu a vaga, quem decidiu sobre a retirada e quem atende não são dado dela.
        expect(papel).not.toContain('Quem Decidiu');
        expect(papel).not.toMatch(/undefined|null|NaN|\[object/);
      });

      it('sem nada além do cadastro, o papel é só o cadastro; o que está zerado não vira linha', async () => {
        const clienteId = await l.cliente('Lia Campos', celular());
        const { contagem, secoes } = await ler({ clienteId });
        expect(contagem).toEqual({ ...CONTAGEM_VAZIA, cadastros: 1 });
        expect(secoes.map((s) => s.titulo)).toEqual(['Cadastro']);
        expect(secoes[0].blocos).toEqual([{ chave: 'cadastros', campos: expect.arrayContaining([['Nome', 'Lia Campos']]) }]);
      });

      it('a retirada que ela não buscou e o que a loja decidiu por isso: o dia, a loja e o motivo, sem quem decidiu', async () => {
        const telefone = celular();
        const clienteId = await l.cliente('Lia Campos', telefone);
        const da = { tenant_id: l.T, telefone_chave: chaveTelefone(telefone), por_nome: 'Quem Decidiu' };
        await insere(l.pool, 'retirada_nao_buscada', { ...da, id: randomUUID(), unidade_id: l.CENTRO, numero: '57', total: 42.5, canal: 'cardapio', em: em('2027-05-10', '23:30') });
        await insere(l.pool, 'retirada_cliente', { ...da, id: randomUUID(), unidade_id: l.CENTRO, situacao: 'bloqueado', motivo: 'deixou o pedido pronto', em: em('2027-05-11', '10:00') });
        await insere(l.pool, 'retirada_cliente', { ...da, id: randomUUID(), unidade_id: l.NORTE, situacao: 'liberado', motivo: 'ligou e explicou', em: em('2027-05-12', '10:00') });
        const { contagem, secoes } = await ler({ clienteId });
        expect([contagem.naoBuscadas, contagem.decisaoRetirada]).toEqual([1, 2]);
        expect(linhasDe(secoes, 'naoBuscadas')[0].linhas).toEqual([{ forte: '10/05/2027, pedido 57, Loja Centro', texto: 'O pedido ficou pronto e não foi buscado. Total: R$ 42,50.' }]);
        expect(linhasDe(secoes, 'naoBuscadas')[0].nota).toBe('Por esta conta, a loja pode bloquear a retirada neste cadastro.');
        expect(linhasDe(secoes, 'decisaoRetirada')[0].linhas).toEqual([
          { forte: '12/05/2027, Loja Norte', texto: 'A loja liberou a retirada neste cadastro. Motivo: ligou e explicou.' },
          { forte: '11/05/2027, Loja Centro', texto: 'A loja bloqueou a retirada neste cadastro. Motivo: deixou o pedido pronto.' },
        ]);
        expect(tudo(secoes)).not.toContain('Quem Decidiu');
      });

      it('a parte da vaga vem primeiro quando o pedido é de quem mandou a ficha', async () => {
        const g = await completa();
        const primeiras = async (daVaga: boolean) => (await ler(g, daVaga)).secoes[0].titulo;
        expect([await primeiras(true), await primeiras(false)]).toEqual(['Ficha da vaga', 'Cadastro']);
      });

      it('a conversa vai na ordem em que aconteceu, com quem falou, e a mesma fala não sai duas vezes', async () => {
        const fone = celular();
        const clienteId = await l.cliente('Lia Campos', fone);
        const fala = (direcao: string, texto: string | null, hora: string, tipo = 'text') =>
          insere(l.pool, 'whatsapp_mensagem', { tenant_id: l.T, telefone: `55${fone}`, direcao, tipo, texto, criado_em: em('2027-05-10', hora) });
        await fala('entrada', 'Vocês abrem hoje?', '18:00');
        await fala('saida', 'Abrimos às 18h.', '18:01');
        await fala('entrada', null, '18:02', 'image');
        const turno = (pergunta: string, resposta: string, dia: string) =>
          insere(l.pool, 'atendente_turno', { tenant_id: l.T, conversa: `${l.T}:55${fone}:pedido`, pergunta, resposta, criado_em: em(dia, '18:01') });
        await turno('Vocês abrem hoje?', 'Abrimos às 18h.', '2027-05-10');
        await turno('Tem lanche sem carne?', 'Tem três.', '2027-04-02');
        const { secoes } = await ler({ clienteId });
        expect(linhasDe(secoes, 'conversas')[0].linhas).toEqual([
          { forte: 'Você, 02/04/2027 às 18:01', texto: 'Tem lanche sem carne?' }, { forte: 'A loja, 02/04/2027 às 18:01', texto: 'Tem três.' },
          { forte: 'Você, 10/05/2027 às 18:00', texto: 'Vocês abrem hoje?' }, { forte: 'A loja, 10/05/2027 às 18:01', texto: 'Abrimos às 18h.' }, { forte: 'Você, 10/05/2027 às 18:02', texto: '(foto)' },
        ]);
      });

      it('cada escolha e cada coisa que a pessoa contou tem nome em português', () => {
        expect([...ESCOLHAS_COM_NOME].sort()).toEqual([...ESCOLHAS].sort());
        expect([...CHAVES_DO_QUE_CONTOU].sort()).toEqual(['alergia', 'apelido', 'gostaria', 'nao_gosta', 'prefere_audio', 'respostas_curtas', 'time']);
      });
    });

    // ── impressa ─────────────────────────────────────────────────────────────────────────────────
    it('impressa: o papel fica um dia para baixar, cifrado, e ninguém recebe mensagem', async () => {
      const p = await pronto();
      const antes = await aGaveta(p.id);
      expect(antes.acoes).toContain('copia');
      expect(await entregar(p.id, await corpo(p.id, 'impressa'))).toEqual({ id: p.id, numero: p.numero, versao: antes.versao + 1, link: null });
      expect(l.mandadas).toEqual([]);

      const papel = await l.papeis.impressa(l.paulo, null, p.id);
      expect(papel).toMatchObject({ nome: `copia-dos-dados-pedido-${p.numero}.pdf`, mime: 'application/pdf' });
      const texto = textoDoPdf(papel.bytes);
      for (const x of ['Cópia dos seus dados', 'Loja Centro', `Pedido nº ${p.numero}, de 19/05/2027. Feita em 19/05/2027.`, f.DE_ONDE_VEM, 'Bruna Teles', 'Rua Inventada 1, 10, Centro, São Paulo, CEP 01000-000', 'R$ 8,40', 'Página 1 de 1.']) {
        expect(texto).toContain(semEspacos(x));
      }

      const [a] = await arquivos(p.id);
      expect(a).toMatchObject({
        tenant_id: l.T, tipo: 'copia', cliente_id: p.clienteId, candidato_id: null, colaborador_id: null, mime: 'application/pdf', bytes: papel.bytes.length, dura: UM_DIA,
        sha256: createHash('sha256').update(papel.bytes).digest('hex'), endereco_hash: null, codigo_hash: null, saiu_em: null, criado_por: l.paulo.colaboradorId, criado_por_nome: 'Paulo Reis',
      });
      expect(a.conteudo.includes('%PDF')).toBe(false);

      expect((await feitos(p.id)).slice(-2)).toEqual([['copia_pronta', { como: 'impressa' }], ['fechou', { como: 'copia_impressa' }]]);
      const trilha = await l.trilha(p.id);
      expect(trilha[trilha.length - 1]).toMatchObject({
        acao: 'dados.copia', tipo: 'lgpd', actor_id: l.paulo.colaboradorId, unidade_id: l.CENTRO, detalhe: { numero: p.numero, como: 'copia_impressa', contagem: { ...CONTAGEM_VAZIA, cadastros: 1, enderecos: 1, cashback: 840 } },
      });
      const escrito = JSON.stringify([trilha, await l.eventos(p.id)]);
      for (const x of ['Bruna', 'Teles', 'Inventada', p.telefone.slice(-8)]) expect(escrito).not.toContain(x);

      const g = await aGaveta(p.id);
      expect(g).toMatchObject({ situacao: 'feito', acoes: ['prova'], copia: { link: false, aberta: null, saiu: false, travada: false } });
      expect(g.tem.itens.map((i) => [i.titulo, i.detalhe, i.destino])).toEqual([['Cadastro', '1 endereço', 'Foi'], ['Benefícios', 'R$ 8,40 de cashback', 'Foi']]);

      // Só quem entrega baixa; e, no dia seguinte, o papel não está mais aqui.
      await expect(l.papeis.impressa(l.marina, l.CENTRO, p.id)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(l.papeis.impressa(l.suporte, null, p.id)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(l.papeis.impressa(l.vizinho, null, p.id)).rejects.toMatchObject(codigo('PEDIDO_NAO_ENCONTRADO'));
      await venceu(p.id);
      await expect(l.papeis.impressa(l.paulo, null, p.id)).rejects.toMatchObject(codigo('COPIA_SAIU'));
    });

    // ── por link ─────────────────────────────────────────────────────────────────────────────────
    it('por link: a página mostra a loja e o prazo; os dados só com o código, e a primeira abertura fica anotada', async () => {
      const p = await pronto();
      const { link, ...feito } = await entregar(p.id, await corpo(p.id, 'link'));
      expect(feito).toMatchObject({ id: p.id, numero: p.numero });
      expect(link!.codigo).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
      const endereco = enderecoDe(link!.url);
      expect(endereco).toMatch(/^[\w-]{32}$/);
      // A mensagem pronta leva o link e nunca o código; e nada foi mandado a ninguém.
      expect(link!.texto).toBe(f.textoDoLink('Bruna Teles', link!.url, link!.ate, 'Paulo, Loja Centro'));
      expect(link!.texto).not.toContain(link!.codigo);
      expect(l.mandadas).toEqual([]);

      const [a] = await arquivos(p.id);
      expect(a).toMatchObject({ tipo: 'copia', dura: 7 * UM_DIA, aberturas: 0, erros: 0, aberto_em: null });
      const guardado = JSON.stringify([{ ...a, conteudo: null }, await l.pedido(p.id), await l.eventos(p.id), await l.trilha(p.id)]);
      for (const x of [endereco, link!.codigo, link!.codigo.replace('-', '')]) expect(guardado).not.toContain(x);

      expect(await l.copiaPublica.ver(endereco, HOJE)).toEqual({ loja: 'Loja Centro', ate: link!.ate });
      expect((await aGaveta(p.id)).copia).toMatchObject({ link: true, aberta: null, saiu: false });
      // Em minúscula e com espaço no lugar do traço, o código é o mesmo.
      const pdf = await l.copiaPublica.abrir(endereco, { codigo: ` ${link!.codigo.toLowerCase().replace('-', ' ')} ` });
      expect(textoDoPdf(pdf)).toContain(semEspacos('Rua Inventada 1, 10, Centro'));
      await l.copiaPublica.abrir(endereco, { codigo: link!.codigo });
      expect((await arquivos(p.id))[0]).toMatchObject({ aberturas: 2, erros: 0, aberto_em: expect.any(String) });
      expect((await feitos(p.id)).slice(-3).map((e) => e[0])).toEqual(['copia_pronta', 'fechou', 'copia_aberta']);
      expect((await aGaveta(p.id)).copia).toMatchObject({ link: true, aberta: expect.any(String) });
      // A do link é da pessoa: ninguém da loja a baixa por aqui.
      await expect(l.papeis.impressa(l.paulo, null, p.id)).rejects.toMatchObject(codigo('COPIA_SAIU'));
    });

    it('cinco códigos errados fecham, e o arquivo sai na hora; o que não tem a forma de um código não conta', async () => {
      const p = await pronto();
      const link = (await entregar(p.id, await corpo(p.id, 'link'))).link!;
      const endereco = enderecoDe(link.url);
      const errado = `${link.codigo[0] === 'A' ? 'B' : 'A'}${link.codigo.slice(1)}`;
      const tentar = (c: unknown) => l.copiaPublica.abrir(endereco, { codigo: c });
      for (const c of ['', 'ABC', 'O0IL-1111']) await expect(tentar(c)).rejects.toMatchObject(codigo('CODIGO_INVALIDO'));
      for (const c of [undefined, 12345678, 'A'.repeat(21)]) await expect(tentar(c)).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
      expect((await arquivos(p.id))[0].erros).toBe(0);

      for (const restam of ['Restam 4 tentativas', 'Restam 3 tentativas', 'Restam 2 tentativas', 'Resta 1 tentativa']) {
        await expect(tentar(errado)).rejects.toMatchObject({ response: { code: 'CODIGO_ERRADO', message: `O código não bate. ${restam}.` } });
      }
      await expect(tentar(errado)).rejects.toMatchObject({ response: { code: 'CODIGO_FECHOU', message: TEXTOS.copiaFechou } });
      await expect(tentar(link.codigo)).rejects.toMatchObject(codigo('LINK_NAO_ABRE'));
      expect((await arquivos(p.id))[0]).toMatchObject({ conteudo: null, saiu_em: expect.any(String), erros: 5, aberturas: 0 });
      expect((await feitos(p.id)).slice(-1)).toEqual([['copia_venceu', { como: 'erros' }]]);
      expect((await aGaveta(p.id)).copia).toMatchObject({ saiu: true, travada: true });
    });

    it('cinco erros ao mesmo tempo contam cinco, e não um', async () => {
      const p = await pronto();
      const link = (await entregar(p.id, await corpo(p.id, 'link'))).link!;
      const errado = `${link.codigo[0] === 'A' ? 'B' : 'A'}${link.codigo.slice(1)}`;
      const tentar = () => l.copiaPublica.abrir(enderecoDe(link.url), { codigo: errado });
      const r = await l.juntas(['select 1 from dados_arquivo where pedido_id = $1 for update', [p.id]], tentar, tentar, tentar, tentar, tentar, tentar);
      const codigos = r.map((x) => (x as any).reason.response.code).sort();
      expect(codigos).toEqual(['CODIGO_ERRADO', 'CODIGO_ERRADO', 'CODIGO_ERRADO', 'CODIGO_ERRADO', 'CODIGO_FECHOU', 'LINK_NAO_ABRE']);
      expect((await arquivos(p.id))[0]).toMatchObject({ conteudo: null, erros: 5 });
    });

    it('o link torto, o que nunca existiu e o vencido respondem a mesma coisa', async () => {
      const p = await pronto();
      const link = (await entregar(p.id, await corpo(p.id, 'link'))).link!;
      await venceu(p.id);
      const respostas: any[] = [];
      for (const e of ['x', `${'a'.repeat(31)}/`, 'a'.repeat(32), enderecoDe(link.url)]) {
        respostas.push(await l.copiaPublica.ver(e, HOJE).catch((x) => [x.status, x.response]), await l.copiaPublica.abrir(e, { codigo: link.codigo }).catch((x) => [x.status, x.response]));
      }
      expect(new Set(respostas.map((r) => JSON.stringify(r))).size).toBe(1);
      expect(respostas[0]).toEqual([404, expect.objectContaining({ code: 'LINK_NAO_ABRE', message: TEXTOS.linkNaoAbre })]);
    });

    // ── de novo, ao mesmo tempo, e quem não pode ─────────────────────────────────────────────────
    it('o mesmo toque de novo devolve o mesmo link e o mesmo código, com o PIN; o de outra pessoa, não', async () => {
      const p = await pronto();
      const d = await corpo(p.id, 'link');
      const primeira = await entregar(p.id, d);
      expect(await entregar(p.id, d)).toEqual(primeira);
      await expect(entregar(p.id, { ...d, pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO'));
      await expect(entregar(p.id, { ...d, como: 'impressa' })).rejects.toMatchObject(codigo('MUDOU', { versao: primeira.versao }));
      await expect(entregar(p.id, d, l.sonia)).rejects.toMatchObject(codigo('MUDOU', { versao: primeira.versao }));
      await expect(entregar(p.id, { ...d, versao: primeira.versao })).rejects.toMatchObject(codigo('JA_FEITO'));
      expect(await arquivos(p.id)).toHaveLength(1);
      // Vencida, a repetição diz que foi feito e não devolve link nenhum.
      await venceu(p.id);
      expect(await entregar(p.id, d)).toEqual({ ...primeira, link: null });
    });

    it('dois ao mesmo tempo valem um: um arquivo, um link e uma prova', async () => {
      const p = await pronto();
      const d = await corpo(p.id, 'link');
      const r = await l.juntas(LINHA(p.id), () => entregar(p.id, d), () => entregar(p.id, d));
      expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled']);
      const [a, b] = r.map((x) => (x as PromiseFulfilledResult<any>).value);
      expect(a).toEqual(b);
      expect(await arquivos(p.id)).toHaveLength(1);
      expect((await feitos(p.id)).map((e) => e[0]).filter((t) => t === 'copia_pronta' || t === 'fechou')).toEqual(['copia_pronta', 'fechou']);
      expect(textoDoPdf(await l.copiaPublica.abrir(enderecoDe(a.link.url), { codigo: a.link.codigo }))).toContain('BrunaTeles');
    });

    it('quem não pode, a frase errada, o PIN errado, a versão velha e quem falta conferir: nada muda', async () => {
      const p = await pronto();
      const d = await corpo(p.id, 'link');
      const recusa = async (tentativa: Promise<unknown>, code: string, details?: Record<string, unknown>) => {
        await expect(tentativa).rejects.toMatchObject(codigo(code, details));
        expect(await l.pedido(p.id)).toMatchObject({ versao: d.versao, desfecho: null });
        expect(await arquivos(p.id)).toEqual([]);
      };
      await recusa(entregar(p.id, d, l.marina, l.CENTRO), 'SO_PRESIDENTE');
      await recusa(entregar(p.id, d, l.suporte), 'SO_PRESIDENTE');
      await recusa(entregar(p.id, d, l.vizinho), 'PEDIDO_NAO_ENCONTRADO');
      await recusa(entregar(p.id, d, l.paulo, l.NORTE), 'PEDIDO_NAO_ENCONTRADO');
      await recusa(entregar(p.id, { ...d, versao: d.versao - 1 }), 'MUDOU', { versao: d.versao });
      for (const escrito of [`entregar ${p.numero + 1}`, `apagar ${p.numero}`, 'sim']) await recusa(entregar(p.id, { ...d, escrito }), 'FALTA_A_FRASE');
      await recusa(entregar(p.id, d, l.sonia), 'SEM_PIN');
      await recusa(entregar(p.id, { ...d, pin: PIN_ERRADO }), 'PIN_ERRADO');

      const semProva = await pronto({ prova: null });
      await expect(entregar(semProva.id, await corpo(semProva.id, 'impressa'))).rejects.toMatchObject(codigo('FALTA_CONFERIR'));
      const paraApagar = await pronto({ pedido: { quer: 'apagar' } });
      await expect(entregar(paraApagar.id, await corpo(paraApagar.id, 'impressa'))).rejects.toMatchObject(codigo('NAO_CABE'));
      expect([...(await arquivos(semProva.id)), ...(await arquivos(paraApagar.id))]).toEqual([]);
    });

    it('o que mudou depois do PIN: a gravação confere de novo por dentro, e nenhum arquivo fica', async () => {
      const p = await pronto();
      const d = await corpo(p.id, 'link');
      const [r] = await l.juntas([`update dados_pedido set versao = versao + 1 where id = $1`, [p.id]], () => entregar(p.id, d));
      expect(r).toMatchObject({ status: 'rejected', reason: codigo('MUDOU', { versao: d.versao + 1 }) });
      expect(await arquivos(p.id)).toEqual([]);
    });

    // ── quem trabalhou na loja ───────────────────────────────────────────────────────────────────
    describe('quem trabalhou na loja', () => {
      const PIX = 'caio@exemplo.com.br';
      /** Cada pessoa da empresa tem o seu CPF: o banco não aceita repetido. */
      const CPFS = ['52998224725', '11144477735', '39053344705', '86288366757', '12345678909', '98765432100'];
      /** Caio, com o cadastro da admissão, o contrato com os textos, os prazos, o ponto com quatro fotos e um colega no mesmo turno. `anotou`: quem abriu o pedido. */
      const oCaio = async (fotosGuardadas: number, anotou = l.paulo) => {
        const telefone = celular();
        const caio = await l.equipe('Caio Moura', l.CENTRO, { funcao: 'Chapeiro', telefone, saiu: true });
        const colega = await l.equipe('Colega Sigiloso', l.CENTRO, { funcao: 'Copeiro' });
        await quemTrabalhou(l, caio);
        await l.semTravas(async (c) => {
          await insere(c, 'colaborador_dados_pessoais', {
            colaborador_id: caio, tenant_id: l.T, cpf: CPFS.shift(), nome_civil: 'Caio Moura da Silva', data_nascimento: '2001-08-03', end_logradouro: 'Rua Inventada 9', end_numero: '90', end_bairro: 'Centro',
            end_cidade: 'São Paulo', end_uf: 'SP', end_cep: '01000000', dependentes: JSON.stringify([{ nome: 'Lia Moura', nascimento: '2024-02-10' }]), pix_tipo: 'email', pix_chave_cifrada: cifrar(PIX),
          });
          await c.query(`update contrato_envelope set conteudo = $2 where colaborador_id = $1`, [
            caio, JSON.stringify({ documentos: [{ titulo: 'Contrato de trabalho', abertura: 'A loja contrata.', clausulas: [{ titulo: 'Horário', texto: 'Das 9h às 17h20.' }, { titulo: 'Salário', texto: 'R$ 2.345,67 por mês.' }], aceite: 'Li e aceito.' }] }),
          ]);
          await insere(c, 'prazo_pessoa_dados', {
            tenant_id: l.T, colaborador_id: caio, admissao: '2026-08-02', admissao_origem: 'planilha', contrato: 'experiencia', contrato_origem: 'informado', salario_centavos: 234_567, salario_origem: 'informado',
            nunca_tirou: true, ferias_origem: 'informado', protegida_ate: '2027-09-30', licenca_prevista: '2027-02-08', licenca_certa: '2027-02-09', licenca_anotada_em: '2027-01-10',
          });
          await insere(c, 'dia_especial', { tenant_id: l.T, unidade_id: l.CENTRO, colaborador_id: caio, nome: 'Férias', tipo: 'ferias', data: '2027-08-02', data_fim: '2027-08-31' });
          await insere(c, 'dia_especial', { tenant_id: l.T, unidade_id: l.CENTRO, colaborador_id: colega, nome: 'Férias do Sigiloso', tipo: 'ferias', data: '2027-06-01', data_fim: '2027-06-30' });
          await insere(c, 'prazo_pessoa_comprovante', {
            tenant_id: l.T, colaborador_id: caio, chave: `rescisao:${caio}`, arquivo: FOTO, arquivo_nome: 'comprovante-secreto.png', arquivo_mime: 'image/png', arquivo_bytes: FOTO.length, arquivo_sha256: 'a'.repeat(64),
          });
          const turno = randomUUID();
          await insere(c, 'turno', { id: turno, tenant_id: l.T, unidade_id: l.CENTRO, nome: 'Manhã', hora_inicio: '09:00', hora_fim: '17:20' });
          for (const colaborador_id of [caio, colega]) {
            await insere(c, 'escala_alocacao', { tenant_id: l.T, unidade_id: l.CENTRO, colaborador_id, data: '2027-04-12', turno_id: turno, etiqueta_id: randomUUID() });
          }
          await insere(c, 'ponto_ajuste', { tenant_id: l.T, colaborador_id: caio, data: '2027-03-11', tipo: 'abono', minutos: 30, justificativa: 'Cobriu o Colega Sigiloso' });
          await insere(c, 'ponto_afastamento', { tenant_id: l.T, unidade_id: l.CENTRO, colaborador_id: caio, primeiro_dia: '2027-02-02', dias: 3, dias_abonados: 3 });
        });
        for (const n of [15, 16, 17, 18].slice(0, fotosGuardadas)) l.fotos.guardadas.set(`foto-${n}`, { buffer: FOTO, mime: 'image/png' });
        const { id, numero, versao } = await l.pedidos.criar(anotou, l.CENTRO, novo({ nome: 'Caio Moura', quem: 'equipe', quer: 'copia', porOnde: 'loja', dia: '2027-05-06', telefone }), HOJE);
        await l.pedidos.documento(l.marina, l.CENTRO, id, { versao, ehEla: true, dia: '2027-05-19' }, HOJE);
        return { id, numero, caio };
      };

      it('vai o que é dele, do cadastro às fotos; o nome do colega e o motivo de um ajuste, não', async () => {
        const p = await oCaio(3);
        await entregar(p.id, await corpo(p.id, 'impressa'));
        const { bytes } = await l.papeis.impressa(l.paulo, null, p.id);
        const texto = textoDoPdf(bytes);
        for (const x of [
          f.DE_ONDE_VEM_DA_EQUIPE, 'Caio Moura da Silva', '529.982.247-25', 'Rua Inventada 9, 90, Centro, São Paulo/SP, CEP 01000-000', 'Lia Moura', `${PIX} (e-mail)`, 'Contrato de trabalho', 'Das 9h às 17h20.', 'Li e aceito.',
          '10/08/2026', 'Entrada 09:00, saída 17:20.', 'Abono. 30 min.', '3 dias. O Regem não guarda o motivo.', 'Recebeu R$ 111,00.', 'Manhã, das 09:00 às 17:20.', '10/04/2027 às 09:00',
          'Vão 3 fotos, de 4. As outras, peça para ver na loja.', 'O Regem não guarda. Estão com Rita: peça lá.',
          // Dos prazos das pessoas: a experiência acabou com 90 dias de casa, e o contrato de hoje é CLT.
          'Entrou em', '02/08/2026', 'Salário por mês', 'R$ 2.345,67', 'Tem proteção no emprego até', '30/09/2027', 'Você ainda não tirou.', 'De 02/08/2027 a 31/08/2027.', 'A partir de 09/02/2027.',
          'O comprovante do pagamento está guardado na loja. Para ver, peça lá.',
        ]) expect(texto).toContain(semEspacos(x));
        expect(texto).toContain(semEspacos('Contrato CLT'));
        expect(texto).not.toMatch(/Sigiloso|undefined|null|NaN|naexperiência|Oquenãoestáaqui|01\/06\/2027|comprovante-secreto/);
        expect(bytes.toString('latin1').match(/\/Subtype \/Image/g)?.length).toBeGreaterThanOrEqual(1);
        expect((await l.pedido(p.id)).resultado).toEqual({
          contador: 'Rita', equipe: { contratos: 1, marcacoes: 18, pontoDe: '2026-08', pontoAte: '2027-04', recibos: 9, fotos: 4, escalas: 2, ferias: 3, comprovantes: 1, semValores: false },
        });
        expect((await arquivos(p.id))[0]).toMatchObject({ colaborador_id: p.caio, cliente_id: null, candidato_id: null });
        const trilha = JSON.stringify(await l.trilha(p.id));
        for (const x of ['Caio', 'Rita', 'Sigiloso']) expect(trilha).not.toContain(x);
      });

      it('pedida pela gerência, a cópia sai sem o salário, sem a proteção e sem o texto do contrato, e diz quem entrega; o dia do exame e o treino vão', async () => {
        const p = await oCaio(4, l.marina);
        const anotado = { tenant_id: l.T, colaborador_id: p.caio, anotado_por_nome: 'Quem Anotou' };
        await insere(l.pool, 'sst_exame', { ...anotado, pedido: randomUUID(), dia: '2027-02-08', tipo: 'volta', pode: true });
        await insere(l.pool, 'sst_treino', { ...anotado, pedido: randomUUID(), treino: 'moedor', como: 'pratica', dia: '2027-03-05', ensinou: 'Sofia' });
        const naTela = await aGaveta(p.id);
        expect(naTela.tem.itens.map((x: any) => [x.titulo, x.destino])).toEqual(
          expect.arrayContaining([['Salário e proteção', 'Fica de fora'], ['Férias e licença', 'Vai'], ['Comprovante da rescisão', 'Na loja'], ['Exames', 'Vai'], ['Treinos e equipamento de proteção', 'Vai']]),
        );
        await entregar(p.id, await corpo(p.id, 'impressa'));
        const texto = textoDoPdf((await l.papeis.impressa(l.paulo, null, p.id)).bytes);
        for (const x of [
          'O salário, a data de proteção no emprego e o texto do que você assinou não estão nesta cópia. Quem entrega é o presidente da empresa: peça a ele.',
          'Entrou em', '02/08/2026', 'De 02/08/2027 a 31/08/2027.', 'A partir de 09/02/2027.', 'Recebeu R$ 111,00.', 'O comprovante do pagamento está guardado na loja.',
          'Exame da volta. No papel: pode trabalhar na função.', 'Moedor de carne. Falta você confirmar.',
        ]) expect(texto).toContain(semEspacos(x));
        for (const x of ['2.345,67', '30/09/2027', 'Das 9h às 17h20.', 'Salário por mês', 'Tem proteção no emprego até']) expect(texto).not.toContain(semEspacos(x));
        expect((await l.pedido(p.id)).resultado.equipe).toMatchObject({ ferias: 3, comprovantes: 1, semValores: true, exames: 1, treinos: 1 });
        // Entregue, a gaveta continua dizendo o que ficou de fora.
        expect((await aGaveta(p.id)).tem.itens.map((x: any) => x.titulo)).toEqual(naTela.tem.itens.map((x: any) => x.titulo));
      });

      it('o acidente segue a régua do salário: na cópia que a gerência pediu, o papel e a conta são os mesmos havendo um ou não', async () => {
        const { caio } = await oCaio(0, l.marina);
        const o = { fuso: 'America/Sao_Paulo', contador: 'Rita', hoje: '2027-05-19' };
        const sai = async (comValores: boolean) => ({
          papel: (await lerACopiaDaEquipe(l.db, l.T, caio, { ...o, comValores }))!, conta: await contarDaEquipe(l.db, l.T, caio, { fuso: o.fuso, comValores }),
        });
        const oQueFalta = (papel: Secao[]) => papel.flatMap((s) => s.blocos).flatMap((b) => b.linhas ?? []).find((x) => x.forte === 'O que não está aqui')?.texto;
        const umCaso = () => insere(l.pool, 'sst_acidente', { tenant_id: l.T, unidade_id: l.CENTRO, colaborador_id: caio, dia: '2027-02-02', hora: '20:15', onde: 'Cozinha', pedido: randomUUID() });
        const chave = process.env.SAUDE_E_SEGURANCA;
        try {
          delete process.env.SAUDE_E_SEGURANCA;
          expect(JSON.stringify(await sai(false))).not.toMatch(/acidente/i);
          process.env.SAUDE_E_SEGURANCA = '1';
          const semNenhum = await sai(false);
          expect(oQueFalta(semNenhum.papel)).toBe(
            'O salário, a data de proteção no emprego, o texto do que você assinou e o registro de acidente de trabalho, se houver, não estão nesta cópia. Quem entrega é o presidente da empresa: peça a ele.',
          );
          expect(semNenhum.conta).toMatchObject({ semValores: true, semAcidentes: true });
          await umCaso();
          expect(await sai(false)).toEqual(semNenhum);

          const doPresidente = await sai(true);
          expect(doPresidente.conta).toMatchObject({ acidentes: 1, semValores: false });
          expect(doPresidente.conta).not.toHaveProperty('semAcidentes');
          expect(oQueFalta(doPresidente.papel)).toBeUndefined();
          expect(doPresidente.papel[doPresidente.papel.length - 1]).toEqual({
            titulo: 'Acidentes de trabalho',
            blocos: [{
              chave: 'acidentes', linhas: [{ forte: '02/02/2027', texto: 'Loja Centro, às 20:15. Onde: Cozinha. A loja ainda não tem o número da comunicação.' }],
              nota: 'O que o médico escreveu não está aqui: o Regem não guarda.',
            }],
          });
        } finally {
          if (chave === undefined) delete process.env.SAUDE_E_SEGURANCA;
          else process.env.SAUDE_E_SEGURANCA = chave;
        }
      });

      it('vale o nível de hoje de quem anotou; o que não está mais no cadastro não é o presidente', async () => {
        const { id } = await oCaio(4, l.marina);
        const p = await umPedido(l.db, l.paulo, null, id);
        expect(await pedidaPelaGerencia(l.db, p)).toBe(true);
        for (const [quem, dela] of [[l.paulo, false], [l.sonia, false], [l.nilo, true], [l.vizinho, true]] as const) {
          expect([quem.nome, await pedidaPelaGerencia(l.db, { ...p, criadoPor: quem.colaboradorId })]).toEqual([quem.nome, dela]);
        }
        expect(await pedidaPelaGerencia(l.db, { ...p, criadoPor: null })).toBe(false);
        expect(await pedidaPelaGerencia(l.db, { ...p, criadoPor: randomUUID() })).toBe(true);
      });

      it('vão também o dia de cada exame, os treinos, o equipamento, a nomeação e o acidente, ditos a ele, e a tela conta o mesmo; o que foi desfeito, não', async () => {
        const p = await oCaio(3);
        const dele = { tenant_id: l.T, colaborador_id: p.caio };
        const anotado = () => ({ ...dele, pedido: randomUUID(), anotado_por_nome: 'Quem Anotou' });
        const confirmado = { confirmado_em: em('2027-03-05', '22:30'), confirmado_como: 'celular' };
        const treino = await insere(l.pool, 'sst_treino', { ...anotado(), treino: 'moedor', como: 'pratica', dia: '2027-03-05', ensinou: 'Sofia', ...confirmado });
        await insere(l.pool, 'sst_papel', { tenant_id: l.T, treino_id: treino.id, arquivo: FOTO, arquivo_mime: 'image/png', arquivo_bytes: FOTO.length, arquivo_sha256: 'x' });
        await insere(l.pool, 'sst_exame', { ...anotado(), dia: '2026-08-04', tipo: null, pode: null });
        await insere(l.pool, 'sst_exame', { ...anotado(), dia: '2027-02-08', tipo: 'volta', pode: true });
        await insere(l.pool, 'sst_exame', { ...anotado(), dia: '2027-02-27', tipo: 'rotina', pode: false, desfeito_em: new Date(), desfeito_por_nome: 'Quem Anotou' });
        await insere(l.pool, 'sst_entrega', { ...anotado(), peca: 'Luva de aço', peca_chave: 'luva de aco', protecao: true, ca: '12345', dia: '2027-03-06', quantidade: 2 });
        await insere(l.pool, 'sst_marcacao', { ...dele, numero: 1, unidade_id: l.CENTRO, exame: 'rotina', para_o_dia: '2027-04-07', clinica: 'Clínica da Praça', por_onde: 'whatsapp', pedido: randomUUID(), mandado_em: em('2027-04-01', '21:30') });
        // O que a cozinha tem dele: o curso conta com os treinos, e o dia fora da comida vai sem o motivo, que o Regem não guarda.
        const naCozinha = { ...dele, unidade_id: l.CENTRO };
        await insere(l.pool, 'sst_curso', { ...anotado(), dia: '2027-03-07', horas: 8, certificado: true, escola: 'Escola de Teste' });
        await insere(l.pool, 'alimentos_fora_da_comida', { ...naCozinha, dia: '2027-03-08', pedido: randomUUID(), tirado_por_nome: 'Quem Anotou' });
        await insere(l.pool, 'alimentos_mandado', { ...naCozinha, o_que: 'curso', prazo: '2027-04-30', para_o_dia: '2027-03-06', pedido: randomUUID(), mandado_por_nome: 'Quem Anotou', mandado_em: em('2027-03-04', '21:30') });
        const naLoja = () => ({ ...anotado(), unidade_id: l.CENTRO });
        const tirado = { desfeito_em: new Date(), desfeito_por_nome: 'Quem Anotou' };
        // O curso que a lei pede para o salão também conta com os treinos.
        await insere(l.pool, 'salao_curso', { ...dele, id: randomUUID(), dia: '2027-02-15', por_nome: 'Quem Anotou' });
        await insere(l.pool, 'salao_curso', { ...dele, id: randomUUID(), dia: '2027-02-16', por_nome: 'Quem Anotou', ...tirado });
        // As aulas de 2 minutos: a que ele fez vai; a que ele ainda não fez, não.
        const [versao, mandada] = [em('2027-02-10', '09:00'), em('2027-02-11', '09:00')];
        for (const [procedimento, feito_em] of [['Conferência da sacola', em('2027-02-17', '18:10')], ['Fechamento da conta', null]] as const) {
          const aula = await insere(l.pool, 'treino_aula', {
            id: randomUUID(), tenant_id: l.T, unidade_id: l.CENTRO, origem: 'guia', procedimento_id: randomUUID(), procedimento, procedimento_marca: 'x', versao_em: versao, motivo: 'pedido', nome: `${procedimento}, em 2 minutos`,
            passos: ['Leia a via em voz baixa'], passo_certo: 0, pergunta: 'Como se lê a via?', certa: 'Em voz baixa', erradas: ['Em voz alta', 'De longe'], escrita_por: 'pessoa', mandada_em: mandada, mandada_por_nome: 'Quem Anotou',
          });
          await insere(l.pool, 'treino_quem', { ...dele, aula_id: aula.id, feito_em });
        }
        await insere(l.pool, 'sst_nomeacao', { ...naLoja(), de: '2026-09-10', treino_em: '2026-09-20', confirmado_em: em('2026-09-11', '09:00'), confirmado_como: 'papel' });
        await insere(l.pool, 'sst_nomeacao', { ...naLoja(), de: '2026-10-27', ...tirado });
        await insere(l.pool, 'sst_acidente', {
          ...naLoja(), dia: '2027-02-01', hora: '21:40', onde: 'Cozinha.', fazia: 'Tirando o cesto da fritadeira', viu: 'Téo Testemunha', parte: 'mao_direita', atendida: true, atendida_onde: 'UPA', atendida_hora: '22:10',
          equipamento: 'sem', numero: '2027.0202.0091', comunicado_em: '2027-02-02', numero_em: em('2027-02-02', '10:00'), numero_por_nome: 'Quem Anotou',
          o_que_falhou: 'A luva estava longe', entendido_em: em('2027-02-03', '10:00'), entendido_por_nome: 'Quem Anotou',
        });
        await insere(l.pool, 'sst_acidente', { ...naLoja(), dia: '2027-03-19', atendida: false, equipamento: 'nao_sei' });
        await insere(l.pool, 'sst_acidente', { ...naLoja(), dia: '2027-03-20', onde: 'Aberto por engano', ...tirado });
        const conta = { exames: 2, treinos: 4, entregas: 1, nomeacoes: 1, acidentes: 2 };
        const naTela = (await l.leitura.abrir(l.paulo, null, p.id, HOJE)) as any;
        expect(JSON.stringify(naTela)).toContain('O dia e o tipo. O papel de cada um está com Rita');
        expect(JSON.stringify(naTela)).toContain('O que a loja anotou. O papel do médico não está no Regem');

        await entregar(p.id, await corpo(p.id, 'impressa'));
        const texto = textoDoPdf((await l.papeis.impressa(l.paulo, null, p.id)).bytes);
        for (const x of [
          '04/08/2026', 'Exame.', '08/02/2027', 'Exame da volta. No papel: pode trabalhar na função.', 'O papel de cada um está com Rita: peça lá.', '01/04/2027', 'Horário pedido à Clínica da Praça, para 07/04/2027.',
          'Treinos e equipamento de proteção', 'Moedor de carne. Você confirmou em 05/03/2027.', 'Luva de aço, 2 unidades. CA 12345. Falta você confirmar.', 'A foto do papel que você assinou também está guardada.',
          'Curso de manipulação de alimentos, 8 horas. Com o certificado, Escola de Teste.', '15/02/2027', 'Curso para ajudar a mulher em risco. Vale por 12 meses.', '17/02/2027', 'Aula de 2 minutos: Conferência da sacola, em 2 minutos.', '08/03/2027', 'Fora da comida neste dia. O Regem não guarda o motivo.', '04/03/2027', 'O curso, para terminar até 30/04/2027.',
          'Pessoa da prevenção de acidentes, Loja Centro, até 10/09/2027. Curso de 12 horas em 20/09/2026. Você assinou no papel, guardado em 11/09/2026.', 'Acidentes de trabalho',
          'Loja Centro, às 21:40. Onde: Cozinha. O que você fazia: Tirando o cesto da fritadeira. Parte do corpo: mão direita. Atendimento: UPA, às 22:10. Estava sem o equipamento de proteção.',
          'Número da comunicação: 2027.0202.0091, de 02/02/2027.', 'Loja Centro. Sem atendimento. A loja não sabe se estava com o equipamento de proteção. A loja ainda não tem o número da comunicação.',
          'O que o médico escreveu não está aqui: o Regem não guarda.',
        ]) expect(texto).toContain(semEspacos(x));
        // "No cadastro desde" é o dia em que o teste roda, e ele pode ser um destes.
        const semODiaDeHoje = texto.replace(/Nocadastrodesde\d{2}\/\d{2}\/\d{4}/, '');
        for (const x of ['16/02/2027', '27/02/2027', 'não pode trabalhar', 'O Regem não guarda. Estão', 'Quem Anotou', 'Sofia', '27/10/2026', 'Testemunha', 'A luva estava longe', 'engano', '20/03/2027', 'Fechamento da conta', 'Em voz']) {
          expect(semODiaDeHoje).not.toContain(semEspacos(x));
        }
        expect((await l.pedido(p.id)).resultado.equipe).toMatchObject(conta);
      });

      it('sem rede para buscar as fotos, a entrega para antes de qualquer efeito; depois, a mesma tela serve', async () => {
        const p = await oCaio(4);
        const d = await corpo(p.id, 'link');
        l.fotos.semRede = true;
        await expect(entregar(p.id, d)).rejects.toMatchObject({ status: 503 });
        expect(await l.pedido(p.id)).toMatchObject({ versao: d.versao, desfecho: null });
        expect(await arquivos(p.id)).toEqual([]);
        l.fotos.semRede = false;
        const { link } = await entregar(p.id, d);
        expect(textoDoPdf(await l.copiaPublica.abrir(enderecoDe(link!.url), { codigo: link!.codigo }))).not.toContain(semEspacos('As outras, peça'));
      });
    });

    // ── o fim ────────────────────────────────────────────────────────────────────────────────────
    it('quando a pessoa pede para apagar, a cópia dela sai junto, e o link para de abrir', async () => {
      const p = await pronto();
      const link = (await entregar(p.id, await corpo(p.id, 'link'))).link!;
      const outro = await l.pedidos.criar(l.paulo, l.CENTRO, novo({ telefone: p.telefone, quer: 'apagar' }), HOJE);
      await conferirPeloCodigo(l, outro.id, HOJE);
      const g = await aGaveta(outro.id);
      await l.apagar.apagar(l.paulo, null, outro.id, { visto: g.contagem as any, versao: g.versao, escrito: `apagar ${g.numero}`, pin: PIN }, HOJE);
      expect(await arquivos(p.id)).toEqual([]);
      await expect(l.copiaPublica.ver(enderecoDe(link.url), HOJE)).rejects.toMatchObject(codigo('LINK_NAO_ABRE'));
      expect(await l.pedido(p.id)).toMatchObject({ nome: null, desfecho: 'copia_link' });
    });

    it('a volta tira as vencidas, uma a uma: a que falha não segura a seguinte, e a que ainda vale fica', async () => {
      await l.volta.tirarAsVencidas(l.T); // as que os outros testes deixaram vencer
      const [aberta, fechada, impressa, valendo] = [await pronto(), await pronto(), await pronto(), await pronto()];
      const doLink = async (id: string) => (await entregar(id, await corpo(id, 'link'))).link!;
      const [a] = [await doLink(aberta.id), await doLink(fechada.id), await entregar(impressa.id, await corpo(impressa.id, 'impressa')), await doLink(valendo.id)] as any[];
      await l.copiaPublica.abrir(enderecoDe(a.url), { codigo: a.codigo });
      for (const p of [aberta, fechada, impressa]) await venceu(p.id);

      let vez = 0;
      const banco = { execute: (l.db as any).execute.bind(l.db), transaction: (fn: any) => (++vez === 1 ? Promise.reject(Object.assign(new Error('caiu'), { code: '57P01' })) : (l.db as any).transaction(fn)) };
      const calado = jest.spyOn((new VoltaDosDadosService(l.db as any) as any).log.constructor.prototype, 'warn').mockImplementation(() => undefined);
      expect(await new VoltaDosDadosService(banco as any).tirarAsVencidas(l.T)).toEqual({ sairam: 2, falharam: 1 });
      calado.mockRestore();
      expect(await l.volta.tirarAsVencidas(l.T)).toEqual({ sairam: 1, falharam: 0 });
      expect(await l.volta.tirarAsVencidas(l.T)).toEqual({ sairam: 0, falharam: 0 });

      for (const p of [aberta, fechada, impressa]) expect((await arquivos(p.id))[0]).toMatchObject({ conteudo: null, saiu_em: expect.any(String) });
      expect((await arquivos(valendo.id))[0]).toMatchObject({ conteudo: expect.any(Buffer), saiu_em: null });
      const venceram = async (id: string) => (await feitos(id)).filter((e) => e[0] === 'copia_venceu').map((e) => e[1]);
      expect(await venceram(aberta.id)).toEqual([{ como: 'prazo', aberta: true }]);
      expect(await venceram(fechada.id)).toEqual([{ como: 'prazo', aberta: false }]);
      expect(await venceram(impressa.id)).toEqual([]);
      expect(l.mandadas).toEqual([]);
    });

    it('com a separação por empresa ligada no banco: entregar pelo link, a página do link, o papel impresso e a volta', async () => {
      const [p, q] = [await pronto(), await pronto()];
      const b = l.comoNoAr;
      const [dP, dQ] = [await corpo(p.id, 'link'), await corpo(q.id, 'impressa')];
      const link = (await comEmpresaNoBanco(l.T, () => b.copia.entregar(l.paulo, null, p.id, dP, HOJE))).link!;
      // Quem abre o link não tem empresa no pedido: é o endereço que diz de quem é a cópia, como na página da admissão.
      expect(await b.copiaPublica.ver(enderecoDe(link.url), HOJE)).toMatchObject({ loja: expect.any(String), ate: expect.any(String) });
      expect(textoDoPdf(await b.copiaPublica.abrir(enderecoDe(link.url), { codigo: link.codigo }))).toContain('BrunaTeles');
      await comEmpresaNoBanco(l.T, async () => {
        await b.copia.entregar(l.paulo, null, q.id, dQ, HOJE);
        expect(textoDoPdf((await b.papeis.impressa(l.paulo, null, q.id)).bytes)).toContain('BrunaTeles');
      });
      // A separação está mesmo valendo: no banco de outra empresa, o pedido não existe.
      await expect(comEmpresaNoBanco(l.OUTRA, () => b.papeis.impressa(l.paulo, null, q.id))).rejects.toMatchObject(codigo('PEDIDO_NAO_ENCONTRADO'));
      // A volta também roda sem empresa: tira as que venceram, e a página não abre mais.
      await l.q(`update dados_arquivo set vence_em = now() - interval '1 minute' where pedido_id = any($1::uuid[])`, [[p.id, q.id]]);
      expect(await b.volta.tirarAsVencidas(l.T)).toEqual({ sairam: 2, falharam: 0 });
      await expect(b.copiaPublica.ver(enderecoDe(link.url))).rejects.toMatchObject(codigo('LINK_NAO_ABRE'));
    });
  });
}
