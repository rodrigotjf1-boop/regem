import { randomUUID } from 'node:crypto';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { em, HOJE } from './a-loja-do-fiscal.teste-spec';
import { comAPasta, EMAIL_DO_ADVOGADO, PIN, PIN_ERRADO } from './a-pasta.teste-spec';
import { recusa } from './do-roteiro-pg.teste-spec';
import type { LiberarClienteDto, MudarPastaDto, SaidaDto } from './dto/pasta.dto';
import type { Papel } from './os-seis-papeis.teste-spec';

// AS RESPOSTAS DA PASTA QUE A TELA RECEBE: a pasta de cada papel e cada passo nela, dados pelo serviço de verdade, na ordem em que a pessoa os dá. O roteiro de tela
// (`frontend/roteiros/fiscalizacao-pasta.mjs`) responde no lugar do servidor com o que está guardado aqui. Para gravar de novo, ver `common/respostas-do-roteiro.teste-spec.ts`.

export function provaDoRoteiroDaPasta(url: () => string): void {
  describe('as respostas da pasta que o roteiro de tela usa', () => {
    const doRoteiro = respostasDoRoteiro('fiscalizacao-pasta-respostas.json');
    const a = comAPasta(url);
    const ficou = async (nome: string, p: Papel): Promise<void> => doRoteiro(`pasta · ${nome}`, await a.ver(p));
    const mudar = async (p: Papel, d: Partial<MudarPastaDto>) => a.l.pasta.mudar(a.l.sergio, null, a.ids[p], { versao: (await a.ver(p)).versao, ...d }, HOJE);
    const mandar = async (p: Papel, d: Partial<SaidaDto> = {}, u = a.l.sergio) => {
      const corpo = await a.corpo(p, d);
      return a.l.noDia(HOJE, () => a.l.envio.mandar(u, null, a.ids[p], corpo, HOJE));
    };
    const gaveta = (p: Papel, qual: string) => a.l.pasta.gaveta(a.l.sergio, null, a.ids[p], qual, HOJE);
    /** O último envio, como a tela abre a cópia dele. */
    const copia = async (p: Papel) => a.l.pasta.envio(a.l.sergio, null, a.ids[p], (await a.ver(p)).envios[0].id, HOJE);

    it('a pasta de cada papel, e as três gavetas dela', async () => {
      doRoteiro('ids', a.ids);
      doRoteiro('lojas', { centro: a.l.CENTRO, norte: a.l.NORTE });
      for (const p of ['procon', 'vigi', 'trab', 'bomb', 'dez'] as const) await ficou(p, p);
      doRoteiro('gaveta · procon, vendas', await gaveta('procon', 'vendas'));
      doRoteiro('gaveta · procon, notas', await gaveta('procon', 'notas'));
      doRoteiro('gaveta · vigi, temperaturas', await gaveta('vigi', 'temperaturas'));
      doRoteiro('gaveta · vigi, notas', await gaveta('vigi', 'notas'));
      doRoteiro('recusa · sem papel', await recusa(() => a.ver('bal')));
      doRoteiro('recusa · não está na pasta', await recusa(() => gaveta('procon', 'temperaturas')));
    });

    it('tirar, pôr, mudar os dias, perguntar e escrever o texto', async () => {
      doRoteiro('mudar', await mudar('procon', { tirar: 'fornecedores' }));
      await ficou('procon, sem os fornecedores', 'procon');
      await mudar('procon', { por: 'fornecedores' });
      await ficou('procon, de volta', 'procon');
      await mudar('procon', { por: 'curso' });
      await ficou('procon, com o que não tem registro', 'procon');
      await mudar('procon', { tirar: 'curso' });
      await ficou('procon, sem ele', 'procon');
      await mudar('procon', { de: '2027-03-01', ate: '2027-03-31' });
      await ficou('procon, só março', 'procon');
      await mudar('procon', { de: null, ate: null });
      await ficou('procon, os dias do papel', 'procon');

      const compra = (await a.ver('procon')).so.find((i) => i.chave.startsWith('sem_nota:'))!.chave.slice('sem_nota:'.length);
      await mudar('procon', { perguntar: compra });
      await ficou('procon, com a pergunta', 'procon');
      doRoteiro('gaveta · procon, notas com a pergunta', await gaveta('procon', 'notas'));
      await mudar('procon', { naoPerguntar: compra });
      await ficou('procon, sem a pergunta', 'procon');

      const { texto } = await a.ver('procon');
      const daPessoa = { texto: `${texto.texto}\n\nPosso levar a pasta impressa amanhã?`, textoDe: texto.marca };
      await mudar('procon', daPessoa);
      await mudar('procon', { texto: null });
      await ficou('procon, com o texto do Regem', 'procon');
      await mudar('procon', daPessoa);
      await ficou('procon, com o texto da pessoa', 'procon');
      doRoteiro('recusa · mudou', await recusa(() => mudar('procon', { versao: 0, tirar: 'fornecedores' })));
    });

    it('mandar: o preparo, cada recusa, o que foi e o que ainda não saiu', async () => {
      const preparo = (p: Papel, para: 'pasta' | 'cliente', u = a.l.sergio) => a.l.envio.preparo(u, null, a.ids[p], para, HOJE);
      doRoteiro('preparo · procon', await preparo('procon', 'pasta'));
      doRoteiro('preparo · cliente', await preparo('procon', 'cliente'));
      const nova = await a.l.entra('Olga Pires', 'presidente', null, 'Presidente');
      doRoteiro('preparo · sem PIN', await preparo('procon', 'pasta', nova));

      doRoteiro('recusa · PIN errado', await recusa(() => mandar('procon', { pin: PIN_ERRADO }, a.l.sonia)));
      for (let i = 0; i < 3; i++) await recusa(() => mandar('procon', { pin: PIN_ERRADO }, a.l.sonia));
      doRoteiro('recusa · PIN bloqueado', await recusa(() => mandar('procon', { pin: PIN_ERRADO }, a.l.sonia)));
      doRoteiro('recusa · quem recebe mudou', await recusa(() => mandar('procon', { pessoas: [randomUUID()] })));
      doRoteiro('recusa · a pasta mudou', await recusa(() => mandar('procon', { visto: 'b'.repeat(64) })));

      doRoteiro('saida', await mandar('procon'));
      await ficou('procon, mandada', 'procon');
      doRoteiro('envio · procon, mandada', await copia('procon'));
      doRoteiro('recusa · nada novo', await recusa(() => mandar('procon')));

      doRoteiro('preparo · trab', await preparo('trab', 'pasta'));
      a.l.correio.proximos.email.push(503);
      doRoteiro('saida · não saiu', await mandar('trab'));
      await ficou('trab, não saiu', 'trab');
    });

    it('o dado de cliente liberado, o que mudou depois, e só o que é novo', async () => {
      const liberar = async (d: Partial<LiberarClienteDto> = {}) => {
        const corpo = { versao: (await a.linha('procon')).versao, campos: ['nome', 'telefone'], de: '2027-01-13', ate: '2027-01-13', motivo: 'Informar quem comprou em 13 de janeiro', pin: PIN, chave: randomUUID(), ...d };
        return a.l.envio.liberarCliente(a.l.sergio, null, a.ids.procon, corpo as LiberarClienteDto, HOJE);
      };
      doRoteiro('cliente', await liberar());
      await ficou('procon, com dado de cliente', 'procon');
      expect((await a.ver('procon')).mudouDepois.length).toBeGreaterThan(0);
      doRoteiro('saida · só o novo', await mandar('procon'));
      await ficou('procon, tudo mandado', 'procon');
      doRoteiro('envio · procon, tudo mandado', await copia('procon'));
      await mudar('procon', { tirar: 'clientes' });
      await ficou('procon, sem o dado de cliente', 'procon');
    });

    it('o que impede de mandar, o texto que ficou para trás e o papel encerrado', async () => {
      await a.l.q(`update advogado set email = null where tenant_id = $1`, [a.l.T]);
      await ficou('vigi, sem o e-mail do advogado', 'vigi');
      await a.l.q(`update advogado set email = $2 where tenant_id = $1`, [a.l.T, EMAIL_DO_ADVOGADO]);
      const [{ em: confirmou }] = await a.l.q(`select confirmado_em as em from pacote_pessoa where id = $1`, [a.contadora]);
      await a.l.q(`update pacote_pessoa set confirmado_em = null where id = $1`, [a.contadora]);
      await ficou('trab, sem quem receba', 'trab');
      await a.l.q(`update pacote_pessoa set confirmado_em = $2 where id = $1`, [a.contadora, confirmou]);
      delete process.env.PACOTE_DO_CONTADOR;
      try {
        await ficou('vigi, sem o envio ligado', 'vigi');
      } finally {
        process.env.PACOTE_DO_CONTADOR = '1';
      }

      const { texto } = await a.ver('vigi');
      await mudar('vigi', { texto: 'Dr. Reis, veja a pasta.\n\nPergunta: a visita que só orienta vale aqui?', textoDe: texto.marca });
      await a.l.noDia(HOJE, () => a.l.pontos.criar(a.l.sergio, null, a.ids.vigi, { chave: randomUUID(), texto: 'Guardar a planilha de março impressa', ate: '2027-04-12' }));
      await ficou('vigi, o texto ficou para trás', 'vigi');

      const { versao } = await a.l.caso(a.ids.dez);
      await a.l.noDia(em('2027-04-08', '10:00'), () => a.l.respostas.decisao(a.l.sergio, null, a.ids.dez, { versao, dia: '2027-04-07', como: 'aceita' }, undefined));
      await ficou('dez, encerrado', 'dez');
    });

    it('nenhum dado de cliente nem PIN está nas respostas guardadas', async () => {
      const tudo = JSON.stringify([await a.ver('procon'), await a.ver('vigi'), await copia('procon')]);
      expect(tudo).not.toMatch(/Cliente Secreto|5511970000001/);
      for (const x of [PIN, PIN_ERRADO]) expect(tudo).not.toContain(`"${x}"`);
    });
  });
}
