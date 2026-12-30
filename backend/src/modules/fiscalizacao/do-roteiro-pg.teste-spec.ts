import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { pdfDeTeste } from '../vencimentos/leitor/papeis.teste-spec';
import { FOTO, HOJE, LojaDoFiscal, abrirALoja, em, insere, outraFoto, pararORelogio, soltarORelogio, umPapel } from './a-loja-do-fiscal.teste-spec';
import type { ListaDoGerente, ListaDoPresidente } from './casos-leitura.service';
import type { ListarPapeisDto } from './dto/fiscalizacao.dto';
import { ORGAOS } from './fiscalizacao.regras';
import { semearOQueALojaTem } from './o-que-a-loja-tem.teste-spec';
import { OsSeis, semearOsSeis } from './os-seis-papeis.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS QUE A TELA RECEBE: os seis papéis do protótipo, do começo ao fim, e uma visita, cada passo dado pelo serviço de verdade. O roteiro de tela
// (`frontend/roteiros/fiscalizacao.mjs`) responde no lugar do servidor com o que está guardado aqui, e nada além. A cada rodada esta prova confere que os campos
// continuam os mesmos; para gravar de novo, ver `common/respostas-do-roteiro.teste-spec.ts`.

/** O que a tela recebe quando o servidor recusa. */
export async function recusa(fazer: () => unknown): Promise<unknown> {
  const e: any = await Promise.resolve()
    .then(fazer)
    .then(() => new Error('era para recusar'), (x) => x);
  if (typeof e.getResponse !== 'function') throw e;
  const { code, message, details } = e.getResponse();
  return { status: e.getStatus(), code, message, ...(details ? { details } : {}) };
}

export function provaDoRoteiro(url: () => string): void {
  describe('as respostas que o roteiro de tela usa', () => {
    const DIA = '2027-04-08';
    const doRoteiro = respostasDoRoteiro('fiscalizacao-respostas.json');
    let l: LojaDoFiscal;
    let ids: OsSeis['ids'];
    let pontos: OsSeis['pontos'];
    beforeAll(async () => {
      pararORelogio();
      l = await abrirALoja(url());
    }, 60_000);
    afterAll(async () => {
      await l?.fechar();
      soltarORelogio();
    });

    const lista = (u: AuthUser = l.sergio, q: ListarPapeisDto = {}) => l.casos.listar(u, u.unidadeId ?? null, q);
    const abrir = (id: string) => l.casos.abrir(l.sergio, null, id);
    const versao = async (id: string): Promise<number> => (await abrir(id)).versao;
    /** O que se faz às 10h20 de 08/04, o "agora" do desenho. */
    const hoje = <R>(fn: () => Promise<R>): Promise<R> => l.noDia(HOJE, fn);
    /** A gaveta e a lista, como ficam depois do passo. */
    const ficou = async (nome: string, id: string): Promise<void> => {
      doRoteiro(`aberto · ${nome}`, await abrir(id));
      doRoteiro(`lista · ${nome}`, await lista());
    };
    const desfazer = async (id: string) => {
      const v = await versao(id);
      return hoje(() => l.respostas.desfazer(l.sergio, null, id, v));
    };
    /** O papel que espera na caixa: um só. */
    const naCaixa = async (): Promise<string> => {
      const esperando = await l.q(`select id from vencimento_mandado where tenant_id = $1 and situacao = 'esperando'`, [l.T]);
      expect(esperando).toHaveLength(1);
      return esperando[0].id;
    };

    it('a peça ligada, desligada, e sem papel nenhum', async () => {
      doRoteiro('disponivel', l.casos.disponivel(l.sergio));
      doRoteiro('disponivel · gerente', l.casos.disponivel(l.paulo));
      doRoteiro('recusa · desligada', await l.desligada(() => recusa(() => l.casos.disponivel(l.sergio))));
      doRoteiro('recusa · só da loja', await recusa(() => l.casos.disponivel(l.suporte)));
      doRoteiro('lista · nenhum papel', await lista());
      doRoteiro('lista · gerente, nada', await lista(l.paulo));
      doRoteiro('ajustes · sem o Mister', await l.ajustes.ver(l.sergio));
      await l.comMister(async () => {
        doRoteiro('ajustes', await l.ajustes.ver(l.sergio));
        await insere(l.pool, 'mister_aviso_regra', { tenant_id: l.T, tipo: 'fiscal_na_loja', ligado: false, destinos: ['presidente'] });
        await insere(l.pool, 'modulo_ativacao', { tenant_id: l.T, unidade_id: l.CENTRO, modulo: 'mister', ativo: false });
        doRoteiro('ajustes · um aviso desligado', await l.ajustes.ver(l.sergio));
      });
      doRoteiro('visitas · nenhuma', await l.visitas.ver(l.paulo, l.NORTE));
      doRoteiro('visitas · presidente, nenhuma', await l.visitas.ver(l.sergio, null));
    });

    it('os seis papéis: a lista, os filtros, cada gaveta e a parte de cada gerente', async () => {
      ({ ids, pontos } = await semearOsSeis(l));
      doRoteiro('lista', await lista());
      doRoteiro('lista · busca', await lista(l.sergio, { busca: 'camara' }));
      doRoteiro('lista · Loja Centro', await lista(l.sergio, { lojaId: l.CENTRO }));
      doRoteiro('lista · urgentes da Loja Norte', await lista(l.sergio, { situacao: 'urgente', lojaId: l.NORTE }));
      doRoteiro('lista · gerente', await lista(l.paulo));
      doRoteiro('lista · gerente do Centro', await lista(l.marina));
      for (const [nome, id] of Object.entries(ids)) doRoteiro(`aberto · ${nome}`, await abrir(id));
      doRoteiro('recusa · não encontrado', await recusa(() => abrir(l.T)));
    });

    it('"Já entreguei", com e sem o número, a multa paga sem defesa, e o desfazer', async () => {
      const entregar = async (id: string, d: Record<string, unknown>, foto?: any) => {
        const v = await versao(id);
        return hoje(() => l.respostas.protocolo(l.sergio, null, id, { versao: v, dia: DIA, ...d } as any, foto));
      };
      const doVigi = { numero: 'P-7781', quem: 'advogado' };
      const v = await versao(ids.vigi);
      doRoteiro('protocolo', await entregar(ids.vigi, doVigi, { buffer: FOTO, originalname: 'comprovante.png' }));
      await ficou('vigi, entregue', ids.vigi);
      doRoteiro('recusa · mudou', await recusa(() => l.respostas.protocolo(l.sergio, null, ids.vigi, { versao: v, dia: '2027-04-07', ...doVigi } as any, undefined)));
      doRoteiro('desfazer', await desfazer(ids.vigi));
      await ficou('vigi, de volta', ids.vigi);
      await entregar(ids.vigi, { como: 'multa' });
      await ficou('vigi, multa paga', ids.vigi);
      await desfazer(ids.vigi);
      await entregar(ids.trab, { semNumero: true, quem: 'contadora' });
      await ficou('trab, respondido', ids.trab);
      await desfazer(ids.trab);
    });

    it('a decisão: aceita, a multa que ficou e mais papéis', async () => {
      const decidir = async (nome: string, d: Record<string, unknown>) => {
        const v = await versao(ids.dez);
        const r = await hoje(() => l.respostas.decisao(l.sergio, null, ids.dez, { versao: v, dia: '2027-04-07', ...d } as any, undefined));
        await ficou(nome, ids.dez);
        await desfazer(ids.dez);
        return r;
      };
      doRoteiro('decisao', await decidir('dez, aceita', { como: 'aceita' }));
      await decidir('dez, a multa ficou', { como: 'multa', valor: 210_000, prazoComo: 'dias', prazoQuantos: 20 });
      await decidir('dez, multa sem prazo', { como: 'multa', valor: 210_000, prazoComo: 'sem' });
      await decidir('dez, mais papéis', { como: 'mais_papeis', prazoComo: 'data', prazoAte: '2027-04-30' });
      await ficou('dez, de volta', ids.dez);
    });

    it('o que a loja arruma: pôr na lista, "Já fiz", desfazer e tirar, para o presidente e para a gerência', async () => {
      const novos = { chave: randomUUID(), texto: 'Tirar do cardápio o que não tem nota\nGuardar as notas numa pasta só', ate: '2027-04-15' };
      doRoteiro('pontos', await hoje(() => l.pontos.criar(l.sergio, null, ids.procon, novos)));
      await ficou('procon, mais duas coisas', ids.procon);
      const tirado = (await l.pontosDe(ids.procon)).find((p) => p.texto.startsWith('Tirar do cardápio'));
      await hoje(() => l.pontos.tirar(l.sergio, null, tirado.id));
      await ficou('procon, uma a menos', ids.procon);
      doRoteiro('feito', await hoje(() => l.pontos.feito(l.sergio, null, pontos.nota, { dia: DIA }, outraFoto())));
      await ficou('procon, nota achada', ids.procon);
      await hoje(() => l.pontos.desfazer(l.sergio, null, pontos.nota));
      await ficou('procon, nota de novo', ids.procon);

      await hoje(() => l.pontos.feito(l.paulo, l.NORTE, pontos.procedimento, { dia: DIA }, undefined));
      doRoteiro('lista · gerente, sem a foto', await lista(l.paulo));
      doRoteiro('recusa · já feito', await recusa(() => l.pontos.feito(l.sergio, null, pontos.procedimento, { dia: DIA }, undefined)));
      await hoje(() => l.pontos.feito(l.paulo, l.NORTE, pontos.procedimento, { dia: DIA }, outraFoto()));
      doRoteiro('lista · gerente, com a foto', await lista(l.paulo));
      await hoje(() => l.pontos.desfazer(l.paulo, l.NORTE, pontos.procedimento));
    });

    it('o papel que a gerência manda e o que o presidente guarda: na caixa, conferido e descartado', async () => {
      // O texto é fixo porque o tamanho do arquivo vai na resposta gravada, e muda com o texto.
      const papel = umPapel('O papel que a gerente mandou');
      const mandar = (u: AuthUser, d: Record<string, unknown>, p = papel) => hoje(() => l.papeis.mandar(u, u.unidadeId ?? null, { recebidoDia: DIA, ...d } as any, [p]));
      doRoteiro('mandar · gerente', await mandar(l.paulo, { recebidoHora: '09:50', orgao: 'prefeitura' }));
      const chegou = await naCaixa();
      doRoteiro('mandar · gerente, já estava', await mandar(l.paulo, { recebidoHora: '09:50', orgao: 'prefeitura' }));
      await ficou('chegou', chegou);
      await l.comLeitor(async () => {
        doRoteiro('aberto · chegou, com o leitor', await abrir(chegou));
        doRoteiro('leitor · mandados', await l.leitor.mandados(l.sergio, null));
      });
      const conferido = { tipo: 'auto', numero: '88/2027', assunto: 'Mesa na calçada sem licença', prazoComo: 'dias', prazoQuantos: 15, multa: 125_050 } as const;
      const v = await versao(chegou);
      const guardado = await hoje(() => l.papeis.conferir(l.sergio, null, chegou, { versao: v, ...conferido }));
      doRoteiro('conferir', guardado);
      await ficou('chegou, conferido', guardado.id);

      const mandado = await mandar(l.sergio, { orgao: 'balanca', lojaId: l.CENTRO }, umPapel());
      doRoteiro('mandar', mandado);
      const doPresidente = await naCaixa();
      expect(mandado.id).toBe(doPresidente);
      await ficou('guardado agora', doPresidente);
      doRoteiro('descartar', await l.papeis.descartar(l.sergio, null, doPresidente, await versao(doPresidente)));
      doRoteiro('lista · sem o descartado', await lista());

      const deSaude = { buffer: pdfDeTeste([['Atestado médico', 'CID 10 A09', 'Afastamento por 3 dias']]), originalname: 'a.pdf' };
      doRoteiro('recusa · papel de saúde', await recusa(() => mandar(l.paulo, {}, deSaude)));
      doRoteiro('recusa · hora à frente', await recusa(() => mandar(l.paulo, { recebidoHora: '23:59' }, umPapel())));
      doRoteiro('recusa · não é foto', await recusa(() => l.pontos.feito(l.sergio, null, pontos.nota, { dia: DIA }, { buffer: Buffer.from('texto'), originalname: 'a.png' } as any)));
    });

    it('corrigir o papel, a visita que só orientou, e os ajustes', async () => {
      const trab = await versao(ids.trab);
      doRoteiro('corrigir', await hoje(() => l.papeis.editar(l.sergio, null, ids.trab, { versao: trab, numero: 'DET 0099', prazoComo: 'dias', prazoQuantos: 12, responde: 'advogado' })));
      await ficou('trab, corrigido', ids.trab);
      const bal = await versao(ids.bal);
      await hoje(() => l.papeis.editar(l.sergio, null, ids.bal, { versao: bal, orgao: 'outro', orgaoNome: 'Fiscal do meio ambiente', assunto: 'Lixo separado' }));
      await ficou('bal, corrigido', ids.bal);
      await l.papeis.descartar(l.sergio, null, ids.bal, await versao(ids.bal));
      doRoteiro('lista · sem a balança', await lista());

      const { versao: v } = await l.ajustes.ver(l.sergio);
      doRoteiro('ajustes · salvos', await l.comMister(() => l.ajustes.salvar(l.sergio, { versao: v, advogado: 7, gerenteVisitas: false })));
      doRoteiro('lista · gerente, sem as visitas', await lista(l.paulo));
      doRoteiro('recusa · ajustes mudaram', await recusa(() => l.ajustes.salvar(l.sergio, { versao: v, advogado: 3 })));
      await l.ajustes.salvar(l.sergio, { versao: v + 1, advogado: 5, gerenteVisitas: true });
    });

    it('"O fiscal está aqui": quem veio, o aviso ao presidente, o que se anota e como a visita acaba', async () => {
      const naHora = <R>(hora: string, fn: () => Promise<R>): Promise<R> => l.noDia(em(DIA, hora), fn);
      const ver = (u: AuthUser = l.paulo, hora = '10:20') => l.visitas.ver(u, u.unidadeId ?? null, em(DIA, hora));
      const versaoDela = async (id: string): Promise<number> => (await l.visita(id)).versao;
      await semearOQueALojaTem(l);
      for (const orgao of ORGAOS) doRoteiro(`mostrar · ${orgao}`, await l.mostrar.listar(l.paulo, l.NORTE, { orgao }));
      doRoteiro('mostrar · presidente', await l.mostrar.listar(l.sergio, null, { orgao: 'vigilancia', lojaId: l.NORTE }));
      doRoteiro('mostrar · nada guardado', await l.mostrar.listar(l.marina, l.CENTRO, { orgao: 'vigilancia' }));

      // Uma visita de ontem, que ninguém disse como acabou.
      const deOntem = await l.noDia(em('2027-04-07', '18:05'), () => l.visitas.comecar(l.paulo, l.NORTE, { chave: randomUUID(), orgao: 'procon' }));
      doRoteiro('visitas · ficou aberta', await ver());
      doRoteiro('lista · gerente, ficou aberta', await lista(l.paulo));
      doRoteiro('engano', await l.visitas.engano(l.paulo, l.NORTE, deOntem.id, 1));

      await l.ligarOMister();
      const comecou = await naHora('10:19', () => l.visitas.comecar(l.paulo, l.NORTE, { chave: randomUUID(), orgao: 'vigilancia' }));
      const { id } = comecou;
      doRoteiro('comecar', comecou);
      doRoteiro('visitas · avisando', await ver());
      doRoteiro('visitas · não saiu', await ver(l.paulo, '10:24'));
      await insere(l.pool, 'mister_aviso', {
        tenant_id: l.T, unidade_id: l.NORTE, tipo: 'fiscal_na_loja', chave: `visita:${id}`, titulo: 'x', entregas: JSON.stringify([{ destino: 'presidente', ok: true, em: em(DIA, '10:20').toISOString() }]),
      });
      doRoteiro('visitas · avisado', await ver());
      doRoteiro('lista · gerente, com a visita', await lista(l.paulo));
      doRoteiro('lista · com a visita', await lista());
      doRoteiro('comecar · já estava', await naHora('10:20', () => l.visitas.comecar(l.paulo, l.NORTE, { chave: randomUUID(), orgao: 'vigilancia' })));
      doRoteiro('visitas · presidente', await ver(l.sergio));
      const { versao: v } = await l.ajustes.ver(l.sergio);
      await l.ajustes.salvar(l.sergio, { versao: v, avisarAdvogado: true });
      doRoteiro('visitas · presidente, com o recado', await ver(l.sergio));

      doRoteiro('fiscal', await naHora('10:20', () => l.visitas.fiscal(l.paulo, l.NORTE, id, { versao: 1, nome: 'Ana Prado', matricula: 'VS-118' })));
      doRoteiro('foto da visita', await naHora('10:31', () => l.visitas.foto(l.paulo, l.NORTE, id, outraFoto())));
      doRoteiro('pergunta', await naHora('10:34', () => l.visitas.pergunta(l.paulo, l.NORTE, id, { chave: randomUUID(), texto: 'Quem fez o curso de manipulação?' })));
      doRoteiro('visitas · olhando', await ver(l.paulo, '10:36'));
      const procon = await naHora('10:37', () => l.visitas.comecar(l.paulo, l.NORTE, { chave: randomUUID(), orgao: 'procon' }));
      doRoteiro('visitas · dois fiscais', await ver(l.paulo, '10:38'));
      doRoteiro('recusa · já há uma dele', await recusa(() => l.visitas.corrigir(l.paulo, l.NORTE, procon.id, { versao: 1, orgao: 'vigilancia' })));
      doRoteiro('corrigir a visita', await naHora('10:38', async () => l.visitas.corrigir(l.paulo, l.NORTE, procon.id, { versao: 1, orgao: 'bombeiros' })));
      doRoteiro('visitas · corrigida', await ver(l.paulo, '10:39'));
      await l.visitas.engano(l.paulo, l.NORTE, procon.id, 2);

      doRoteiro('recusa · a visita mudou', await recusa(() => l.visitas.saiu(l.paulo, l.NORTE, id, { versao: 1, saiu: true })));
      const antesDeSair = await versaoDela(id);
      doRoteiro('saiu', await naHora('11:10', () => l.visitas.saiu(l.paulo, l.NORTE, id, { versao: antesDeSair, saiu: true })));
      doRoteiro('visitas · saiu', await ver(l.paulo, '11:11'));
      const naSaida = await versaoDela(id);
      doRoteiro('orientou', await naHora('11:15', () => l.visitas.orientou(l.paulo, l.NORTE, id, { versao: naSaida, texto: 'Trocar o cesto de lixo da cozinha', ate: '2027-05-08' })));
      doRoteiro('lista · gerente, depois da visita', await lista(l.paulo));
      doRoteiro('recusa · a visita acabou', await recusa(() => l.visitas.pergunta(l.paulo, l.NORTE, id, { chave: randomUUID(), texto: 'E o alvará?' })));

      // Quem abriu foi o próprio presidente: ninguém precisa avisá-lo.
      const dele = await naHora('11:30', () => l.visitas.comecar(l.sergio, null, { chave: randomUUID(), orgao: 'vigilancia', lojaId: l.CENTRO }));
      doRoteiro('visitas · o presidente abriu', await ver(l.sergio, '11:31'));
      await l.visitas.engano(l.sergio, null, dele.id, 1);
      await l.desligarOMister();
    });

    it('nada do papel do fiscal está nas respostas guardadas para a gerência', async () => {
      const [dele, dela] = [(await lista(l.paulo)) as ListaDoGerente, (await lista()) as ListaDoPresidente];
      const doPapel = dela.itens.filter((i) => i.papel !== 'sem_papel').flatMap((i) => [i.assunto, i.que]).filter(Boolean) as string[];
      expect(doPapel.length).toBeGreaterThan(5);
      for (const t of doPapel) expect(JSON.stringify(dele)).not.toContain(t);
    });
  });
}
